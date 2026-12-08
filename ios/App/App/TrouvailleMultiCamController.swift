import AVFoundation
import CoreImage
import Metal
import QuartzCore
import UIKit

struct TrouvailleMultiCamUniforms {
  var outSize: SIMD2<Float>
  var rearSize: SIMD2<Float>
  var frontSize: SIMD2<Float>
  var lutAndFlags: SIMD4<Float>
  var layoutParams: SIMD4<Float>
  var pipRect: SIMD4<Float>
  var tonePad: SIMD4<Float>
}

enum TrouvailleMultiCamError: LocalizedError {
  case unsupported
  case camerasUnavailable
  case metalUnavailable
  case busyRecording
  case notRecording
  case writerFailed(String)

  var errorDescription: String? {
    switch self {
    case .unsupported:
      return "Dual Camera is not supported on this device."
    case .camerasUnavailable:
      return "Could not access rear and front cameras simultaneously."
    case .metalUnavailable:
      return "Metal pipeline is unavailable."
    case .busyRecording:
      return "Dual recording is already active."
    case .notRecording:
      return "Dual recording is not active."
    case .writerFailed(let msg):
      return msg
    }
  }
}

final class TrouvailleMultiCamController: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate, AVCaptureAudioDataOutputSampleBufferDelegate {
  private let device: MTLDevice
  private let commandQueue: MTLCommandQueue
  private let composePSO: MTLComputePipelineState
  private let fallbackLutTexture: MTLTexture
  private var textureCache: CVMetalTextureCache?
  private var writerTextureCache: CVMetalTextureCache?
  private lazy var posterCIContext: CIContext = CIContext(mtlDevice: device, options: [.cacheIntermediates: false])

  private let sessionQueue = DispatchQueue(label: "com.syntheticae.trouvaille.multicam.session")
  private let rearDataQueue = DispatchQueue(label: "com.syntheticae.trouvaille.multicam.rear", qos: .userInteractive)
  private let frontDataQueue = DispatchQueue(label: "com.syntheticae.trouvaille.multicam.front", qos: .userInteractive)
  private let audioDataQueue = DispatchQueue(label: "com.syntheticae.trouvaille.multicam.audio", qos: .userInteractive)
  private let writerQueue = DispatchQueue(label: "com.syntheticae.trouvaille.multicam.writer", qos: .userInitiated)

  private var multiCamSession: AVCaptureMultiCamSession?
  private var rearOutput: AVCaptureVideoDataOutput?
  private var frontOutput: AVCaptureVideoDataOutput?
  private var audioOutput: AVCaptureAudioDataOutput?
  private var isAudioConnected = false

  // Only keep the latest front frame (< 10 MB live memory footprint)
  private let frontLock = NSLock()
  private var latestFrontBuffer: CVPixelBuffer?

  // Config & Look state protected by stateLock
  private let stateLock = NSLock()
  private var previewLayer: CAMetalLayer?
  private var previewPixelSize: CGSize = CGSize(width: 1080, height: 1920)
  private var layoutMode: Float = 3.0   // 0=pip, 1=circle, 2=split, 3=square
  private var customPipX: Float?
  private var customPipY: Float?
  private var isDraggingPip: Bool = false
  private var isSwapped: Bool = false
  private var lutTexture: MTLTexture?
  private var lutSize: Int = 33
  private var vignetteAmount: Float = 0.0
  private var wideColor: Bool = false
  private var tonePad: SIMD4<Float> = .zero
  private var frameCounter: UInt32 = 0

  // Recording state owned primarily on writerQueue (mirrored under recLock for low-overhead checks)
  private let recLock = NSLock()
  private var isRecording = false
  private var isPaused = false
  private var frameWriteInFlight = false
  private var pendingSnapshotCompletion: ((Result<[String: Any], Error>) -> Void)?
  private var assetWriter: AVAssetWriter?
  private var videoWriterInput: AVAssetWriterInput?
  private var videoAdaptor: AVAssetWriterInputPixelBufferAdaptor?
  private var audioWriterInput: AVAssetWriterInput?
  private var recordingURL: URL?
  private var recordingStarted = false
  private var recordingStartPTS: CMTime = .invalid
  private var pauseTimeOffset: CMTime = .zero
  private var lastRawVideoPTS: CMTime = .invalid
  private var lastAdjustedVideoPTS: CMTime = .invalid
  private var lastAdjustedAudioPTS: CMTime = .invalid
  private var needsPauseAdjust = false
  private var recordingHasAudio = false
  private var recordingCodec: String = "hevc"
  private var recordingPosterDataUrl: String?
  private var recordingWidth = 1080
  private var recordingHeight = 1920

  init?(device: MTLDevice, commandQueue: MTLCommandQueue, fallbackLutTexture: MTLTexture) {
    self.device = device
    self.commandQueue = commandQueue
    self.fallbackLutTexture = fallbackLutTexture
    guard let library = device.makeDefaultLibrary(),
          let fn = library.makeFunction(name: "multicam_compose_grade"),
          let pso = try? device.makeComputePipelineState(function: fn) else {
      return nil
    }
    self.composePSO = pso
    var cache: CVMetalTextureCache?
    CVMetalTextureCacheCreate(kCFAllocatorDefault, nil, device, nil, &cache)
    self.textureCache = cache
    var wCache: CVMetalTextureCache?
    CVMetalTextureCacheCreate(kCFAllocatorDefault, nil, device, nil, &wCache)
    self.writerTextureCache = wCache
    super.init()
  }

  deinit {
    stopSyncIfNeeded()
  }

  private static func parseLayout(_ raw: String?) -> Float {
    switch (raw ?? "square").lowercased() {
    case "pip": return 0.0
    case "circle": return 1.0
    case "split": return 2.0
    default: return 3.0 // "square" rounded 1:1
    }
  }

  private static func clampedPipRect(
    layout: Float,
    customX: Float?,
    customY: Float?,
    outW: Int,
    outH: Int
  ) -> (rect: SIMD4<Float>, cornerRadiusPx: Float) {
    let fw = max(Float(outW), 2.0)
    let fh = max(Float(outH), 2.0)
    let aspect = fw / fh
    let bw: Float
    let bh: Float
    let radiusRatio: Float
    if layout == 1.0 {
      bw = 0.34
      bh = bw * aspect
      radiusRatio = 0.5
    } else if layout == 0.0 {
      bw = 0.29
      bh = bw * (4.0 / 3.0) * aspect
      radiusRatio = 0.16
    } else {
      bw = 0.34
      bh = bw * aspect
      radiusRatio = 0.21
    }

    let marginX: Float = 0.04
    let marginY: Float = 0.028
    let defaultMarginY: Float = marginY
    let minX = marginX + bw * 0.5
    let maxX = max(minX, 1.0 - marginX - bw * 0.5)
    let minY = marginY + bh * 0.5
    let maxY = max(minY, 1.0 - marginY - bh * 0.5)
    let defaultY = min(maxY, max(minY, defaultMarginY + bh * 0.5))

    let cx = min(maxX, max(minX, customX ?? maxX))
    let cy = min(maxY, max(minY, customY ?? defaultY))
    let cornerPx = max(6.0, (bw * fw) * radiusRatio)
    return (SIMD4<Float>(cx, cy, bw, bh), cornerPx)
  }

  func updatePreviewLayer(_ layer: CAMetalLayer?, pixelSize: CGSize) {
    stateLock.lock()
    previewLayer = layer
    if pixelSize.width > 1, pixelSize.height > 1 {
      previewPixelSize = pixelSize
    }
    stateLock.unlock()
  }

  func updateLook(lutTexture: MTLTexture?, lutSize: Int, vignette: Float, wideColor: Bool) {
    stateLock.lock()
    self.lutTexture = lutTexture
    self.lutSize = max(2, lutSize)
    self.vignetteAmount = max(0.0, min(1.0, vignette))
    self.wideColor = wideColor
    stateLock.unlock()
  }

  func updateTonePad(_ value: SIMD4<Float>) {
    stateLock.lock()
    tonePad = value
    stateLock.unlock()
  }

  func updateConfig(
    layout: String?,
    pipX: Float?,
    pipY: Float?,
    swapped: Bool?,
    dragging: Bool?
  ) {
    stateLock.lock()
    if let layout { layoutMode = Self.parseLayout(layout) }
    if let pipX, pipX.isFinite { customPipX = pipX }
    if let pipY, pipY.isFinite { customPipY = pipY }
    if let swapped { isSwapped = swapped }
    if let dragging { isDraggingPip = dragging }
    stateLock.unlock()
  }

  func flushCaches() {
    frontLock.lock()
    latestFrontBuffer = nil
    frontLock.unlock()
    if let cache = textureCache {
      CVMetalTextureCacheFlush(cache, 0)
    }
    if let wCache = writerTextureCache {
      CVMetalTextureCacheFlush(wCache, 0)
    }
  }

  func start(
    layout: String?,
    pipX: Float?,
    pipY: Float?,
    swapped: Bool?,
    completion: @escaping (Result<[String: Any], Error>) -> Void
  ) {
    guard AVCaptureMultiCamSession.isMultiCamSupported else {
      completion(.failure(TrouvailleMultiCamError.unsupported))
      return
    }
    stateLock.lock()
    customPipX = nil
    customPipY = nil
    isDraggingPip = false
    stateLock.unlock()
    updateConfig(layout: layout, pipX: pipX, pipY: pipY, swapped: swapped, dragging: false)

    sessionQueue.async { [weak self] in
      guard let self else {
        completion(.failure(TrouvailleMultiCamError.camerasUnavailable))
        return
      }
      self.teardownSessionOnSessionQueue()

      guard let rearDevice = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
            let frontDevice = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front) else {
        completion(.failure(TrouvailleMultiCamError.camerasUnavailable))
        return
      }

      let session = AVCaptureMultiCamSession()
      session.beginConfiguration()

      var configured = false
      defer {
        if !configured {
          session.commitConfiguration()
        }
      }

      guard let rearInput = try? AVCaptureDeviceInput(device: rearDevice),
            let frontInput = try? AVCaptureDeviceInput(device: frontDevice),
            session.canAddInput(rearInput),
            session.canAddInput(frontInput) else {
        completion(.failure(TrouvailleMultiCamError.camerasUnavailable))
        return
      }

      session.addInputWithNoConnections(rearInput)
      session.addInputWithNoConnections(frontInput)

      let rOut = AVCaptureVideoDataOutput()
      rOut.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32BGRA)]
      rOut.alwaysDiscardsLateVideoFrames = true
      rOut.setSampleBufferDelegate(self, queue: self.rearDataQueue)

      let fOut = AVCaptureVideoDataOutput()
      fOut.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32BGRA)]
      fOut.alwaysDiscardsLateVideoFrames = true
      fOut.setSampleBufferDelegate(self, queue: self.frontDataQueue)

      guard session.canAddOutput(rOut), session.canAddOutput(fOut) else {
        completion(.failure(TrouvailleMultiCamError.camerasUnavailable))
        return
      }
      session.addOutputWithNoConnections(rOut)
      session.addOutputWithNoConnections(fOut)

      guard let rearPort = rearInput.ports(for: .video, sourceDeviceType: rearDevice.deviceType, sourceDevicePosition: .back).first
              ?? rearInput.ports(for: .video, sourceDeviceType: nil, sourceDevicePosition: .unspecified).first,
            let frontPort = frontInput.ports(for: .video, sourceDeviceType: frontDevice.deviceType, sourceDevicePosition: .front).first
              ?? frontInput.ports(for: .video, sourceDeviceType: nil, sourceDevicePosition: .unspecified).first else {
        completion(.failure(TrouvailleMultiCamError.camerasUnavailable))
        return
      }

      let rearConn = AVCaptureConnection(inputPorts: [rearPort], output: rOut)
      let frontConn = AVCaptureConnection(inputPorts: [frontPort], output: fOut)
      guard session.canAddConnection(rearConn), session.canAddConnection(frontConn) else {
        completion(.failure(TrouvailleMultiCamError.camerasUnavailable))
        return
      }

      Self.configureVideoConnection(rearConn, mirrored: false)
      Self.configureVideoConnection(frontConn, mirrored: true)
      session.addConnection(rearConn)
      session.addConnection(frontConn)

      // Optional microphone input for synced vlog audio (fail-soft if denied/unavailable)
      var connectedAudioOut: AVCaptureAudioDataOutput?
      let audioAuth = AVCaptureDevice.authorizationStatus(for: .audio)
      if audioAuth == .authorized {
        let audioSession = AVAudioSession.sharedInstance()
        try? audioSession.setCategory(
          .playAndRecord,
          mode: .videoRecording,
          options: [.mixWithOthers, .defaultToSpeaker, .allowBluetoothA2DP]
        )
        try? audioSession.setActive(true)
      }
      if audioAuth == .authorized,
         let micDevice = AVCaptureDevice.default(.builtInMicrophone, for: .audio, position: .unspecified) ?? AVCaptureDevice.default(for: .audio),
         let micInput = try? AVCaptureDeviceInput(device: micDevice),
         session.canAddInput(micInput) {
        session.addInputWithNoConnections(micInput)
        let aOut = AVCaptureAudioDataOutput()
        aOut.setSampleBufferDelegate(self, queue: self.audioDataQueue)
        if session.canAddOutput(aOut) {
          session.addOutputWithNoConnections(aOut)
          if let audioPort = micInput.ports(for: .audio, sourceDeviceType: micDevice.deviceType, sourceDevicePosition: .unspecified).first
              ?? micInput.ports(for: .audio, sourceDeviceType: nil, sourceDevicePosition: .unspecified).first {
            let aConn = AVCaptureConnection(inputPorts: [audioPort], output: aOut)
            if session.canAddConnection(aConn) {
              session.addConnection(aConn)
              connectedAudioOut = aOut
            }
          }
        }
      }

      // Select conservative MultiCam-safe formats (1080p30 rear, 720p30 front) before committing.
      _ = Self.applyMultiCamFormat(device: rearDevice, targetWidth: 1920, targetHeight: 1080, fps: 30)
      _ = Self.applyMultiCamFormat(device: frontDevice, targetWidth: 1280, targetHeight: 720, fps: 30)

      session.commitConfiguration()
      configured = true

      // Enforce Apple hardware & system pressure budgets (<= 1.0) with automatic step-down.
      if session.hardwareCost > 1.0 || session.systemPressureCost > 1.0 {
        session.beginConfiguration()
        _ = Self.applyMultiCamFormat(device: frontDevice, targetWidth: 960, targetHeight: 540, fps: 30)
        if session.hardwareCost > 1.0 || session.systemPressureCost > 1.0 {
          _ = Self.applyMultiCamFormat(device: rearDevice, targetWidth: 1280, targetHeight: 720, fps: 30)
        }
        session.commitConfiguration()
      }

      self.multiCamSession = session
      self.rearOutput = rOut
      self.frontOutput = fOut
      self.audioOutput = connectedAudioOut
      self.isAudioConnected = (connectedAudioOut != nil)

      session.startRunning()

      let rearDims = CMVideoFormatDescriptionGetDimensions(rearDevice.activeFormat.formatDescription)
      let frontDims = CMVideoFormatDescriptionGetDimensions(frontDevice.activeFormat.formatDescription)

      completion(.success([
        "active": true,
        "multiCam": true,
        "hasAudio": self.isAudioConnected,
        "rearWidth": Int(rearDims.width),
        "rearHeight": Int(rearDims.height),
        "frontWidth": Int(frontDims.width),
        "frontHeight": Int(frontDims.height),
        "hardwareCost": Double(session.hardwareCost),
        "systemPressureCost": Double(session.systemPressureCost),
      ]))
    }
  }

  func stop(completion: (() -> Void)? = nil) {
    sessionQueue.async { [weak self] in
      self?.teardownSessionOnSessionQueue()
      completion?()
    }
  }

  func handleInterruption(started: Bool, session: AVCaptureSession) -> Bool {
    var matched = false
    sessionQueue.sync {
      guard let mcSession = self.multiCamSession, mcSession === session else { return }
      matched = true
      if started {
        self.abortRecordingIfNeeded()
      } else if !mcSession.isRunning {
        mcSession.startRunning()
      }
    }
    return matched
  }

  private func stopSyncIfNeeded() {
    let hadAudio = isAudioConnected
    abortRecordingIfNeeded()
    frontLock.lock()
    latestFrontBuffer = nil
    frontLock.unlock()
    multiCamSession?.stopRunning()
    multiCamSession = nil
    rearOutput = nil
    frontOutput = nil
    audioOutput = nil
    isAudioConnected = false
    if hadAudio {
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
    if let cache = textureCache {
      CVMetalTextureCacheFlush(cache, 0)
    }
    if let wCache = writerTextureCache {
      CVMetalTextureCacheFlush(wCache, 0)
    }
  }

  private func teardownSessionOnSessionQueue() {
    stopSyncIfNeeded()
  }

  private static func configureVideoConnection(_ conn: AVCaptureConnection, mirrored: Bool) {
    if #available(iOS 17.0, *) {
      if conn.isVideoRotationAngleSupported(90) {
        conn.videoRotationAngle = 90
      }
    } else if conn.isVideoOrientationSupported {
      conn.videoOrientation = .portrait
    }
    if conn.isVideoMirroringSupported {
      conn.automaticallyAdjustsVideoMirroring = false
      conn.isVideoMirrored = mirrored
    }
  }

  private static func applyMultiCamFormat(
    device: AVCaptureDevice,
    targetWidth: Int32,
    targetHeight: Int32,
    fps: Int
  ) -> Bool {
    let candidates = device.formats.filter { fmt in
      guard fmt.isMultiCamSupported else { return false }
      let dims = CMVideoFormatDescriptionGetDimensions(fmt.formatDescription)
      let matchesDims = (dims.width <= targetWidth && dims.height <= targetHeight)
      let supportsFps = fmt.videoSupportedFrameRateRanges.contains { r in
        r.minFrameRate <= Double(fps) + 0.1 && r.maxFrameRate >= Double(fps) - 0.1
      }
      return matchesDims && supportsFps
    }

    let sorted = candidates.sorted { a, b in
      let da = CMVideoFormatDescriptionGetDimensions(a.formatDescription)
      let db = CMVideoFormatDescriptionGetDimensions(b.formatDescription)
      let pa = Int(da.width) * Int(da.height)
      let pb = Int(db.width) * Int(db.height)
      if pa != pb { return pa > pb }
      return !a.isVideoBinned && b.isVideoBinned
    }

    guard let chosen = sorted.first ?? device.formats.first(where: { $0.isMultiCamSupported }) else {
      return false
    }

    do {
      try device.lockForConfiguration()
      device.activeFormat = chosen
      let frameDur = CMTime(value: 1, timescale: CMTimeScale(fps))
      if chosen.videoSupportedFrameRateRanges.contains(where: {
        $0.minFrameRate <= Double(fps) + 0.1 && $0.maxFrameRate >= Double(fps) - 0.1
      }) {
        device.activeVideoMinFrameDuration = frameDur
        device.activeVideoMaxFrameDuration = frameDur
      }
      device.unlockForConfiguration()
      return true
    } catch {
      return false
    }
  }

  // MARK: - Dual Cam Recording

  func startRecording(withAudio: Bool, completion: @escaping (Result<[String: Any], Error>) -> Void) {
    sessionQueue.async { [weak self] in
      guard let self else {
        completion(.failure(TrouvailleMultiCamError.camerasUnavailable))
        return
      }
      self.recLock.lock()
      let already = self.isRecording
      self.recLock.unlock()
      if already {
        completion(.failure(TrouvailleMultiCamError.busyRecording))
        return
      }
      guard self.multiCamSession?.isRunning == true else {
        completion(.failure(TrouvailleMultiCamError.camerasUnavailable))
        return
      }

      let outW = 1080
      let outH = 1920
      let fps = 30
      let bitrate = trouvailleRecommendedVideoBitrate(width: outW, height: outH, fps: fps)

      let outputURL: URL
      do {
        let dir = try trouvailleDocumentsSubdir("videos")
        outputURL = dir.appendingPathComponent("trouvaille-dual-\(UUID().uuidString.lowercased()).mp4")
        if FileManager.default.fileExists(atPath: outputURL.path) {
          try? FileManager.default.removeItem(at: outputURL)
        }
      } catch {
        completion(.failure(TrouvailleMultiCamError.writerFailed("VIDEO_STORAGE_UNAVAILABLE")))
        return
      }

      let writer: AVAssetWriter
      do {
        writer = try AVAssetWriter(outputURL: outputURL, fileType: .mp4)
      } catch {
        completion(.failure(error))
        return
      }

      var vInput: AVAssetWriterInput?
      var chosenCodec = "hevc"

      let hevcSettings: [String: Any] = [
        AVVideoCodecKey: AVVideoCodecType.hevc,
        AVVideoWidthKey: outW,
        AVVideoHeightKey: outH,
        AVVideoCompressionPropertiesKey: [
          AVVideoAverageBitRateKey: bitrate,
          AVVideoMaxKeyFrameIntervalKey: fps,
        ],
        AVVideoColorPropertiesKey: [
          AVVideoColorPrimariesKey: AVVideoColorPrimaries_P3_D65,
          AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
          AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
        ],
      ]
      let hevcCandidate = AVAssetWriterInput(mediaType: .video, outputSettings: hevcSettings)
      hevcCandidate.expectsMediaDataInRealTime = true
      hevcCandidate.transform = trouvailleVideoRotationTransform(degrees: 0)
      if writer.canAdd(hevcCandidate) {
        writer.add(hevcCandidate)
        vInput = hevcCandidate
      }

      if vInput == nil {
        let h264Settings: [String: Any] = [
          AVVideoCodecKey: AVVideoCodecType.h264,
          AVVideoWidthKey: outW,
          AVVideoHeightKey: outH,
          AVVideoCompressionPropertiesKey: [
            AVVideoAverageBitRateKey: bitrate,
            AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
            AVVideoMaxKeyFrameIntervalKey: fps,
          ],
          AVVideoColorPropertiesKey: [
            AVVideoColorPrimariesKey: AVVideoColorPrimaries_P3_D65,
            AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
            AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
          ],
        ]
        let h264Candidate = AVAssetWriterInput(mediaType: .video, outputSettings: h264Settings)
        h264Candidate.expectsMediaDataInRealTime = true
        h264Candidate.transform = trouvailleVideoRotationTransform(degrees: 0)
        if writer.canAdd(h264Candidate) {
          writer.add(h264Candidate)
          vInput = h264Candidate
          chosenCodec = "h264"
        }
      }

      guard let finalVideoInput = vInput else {
        completion(.failure(TrouvailleMultiCamError.writerFailed("VIDEO_WRITER_UNSUPPORTED")))
        return
      }

      let adaptor = AVAssetWriterInputPixelBufferAdaptor(
        assetWriterInput: finalVideoInput,
        sourcePixelBufferAttributes: [
          kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
          kCVPixelBufferWidthKey as String: outW,
          kCVPixelBufferHeightKey as String: outH,
          kCVPixelBufferMetalCompatibilityKey as String: true,
        ]
      )

      var aInput: AVAssetWriterInput?
      let actualHasAudio = withAudio && self.isAudioConnected
      if actualHasAudio {
        let audioSettings: [String: Any] = [
          AVFormatIDKey: kAudioFormatMPEG4AAC,
          AVNumberOfChannelsKey: 2,
          AVSampleRateKey: 48_000,
          AVEncoderBitRateKey: 192_000,
        ]
        let candidateAudio = AVAssetWriterInput(mediaType: .audio, outputSettings: audioSettings)
        candidateAudio.expectsMediaDataInRealTime = true
        if writer.canAdd(candidateAudio) {
          writer.add(candidateAudio)
          aInput = candidateAudio
        }
      }

      guard writer.startWriting() else {
        completion(.failure(writer.error ?? TrouvailleMultiCamError.writerFailed("WRITER_START_FAILED")))
        return
      }

      self.writerQueue.sync {
        self.assetWriter = writer
        self.videoWriterInput = finalVideoInput
        self.videoAdaptor = adaptor
        self.audioWriterInput = aInput
        self.recordingURL = outputURL
        self.recordingStarted = false
        self.recordingStartPTS = .invalid
        self.pauseTimeOffset = .zero
        self.lastRawVideoPTS = .invalid
        self.lastAdjustedVideoPTS = .invalid
        self.lastAdjustedAudioPTS = .invalid
        self.needsPauseAdjust = false
        self.recordingHasAudio = (aInput != nil)
        self.recordingCodec = chosenCodec
        self.recordingPosterDataUrl = nil
        self.recordingWidth = outW
        self.recordingHeight = outH
      }

      self.recLock.lock()
      self.frameWriteInFlight = false
      self.isPaused = false
      self.pendingSnapshotCompletion = nil
      self.isRecording = true
      self.recLock.unlock()

      completion(.success(["started": true, "hasAudio": (aInput != nil), "codec": chosenCodec]))
    }
  }

  func setRecordingPaused(_ paused: Bool) -> Bool {
    recLock.lock()
    let active = isRecording
    let wasPaused = isPaused
    if active {
      isPaused = paused
    }
    let result = isPaused
    recLock.unlock()
    guard active else { return false }
    if wasPaused && !paused {
      writerQueue.async { [weak self] in
        self?.needsPauseAdjust = true
      }
    }
    return result
  }

  func captureSnapshot(completion: @escaping (Result<[String: Any], Error>) -> Void) {
    recLock.lock()
    let busy = (pendingSnapshotCompletion != nil)
    if !busy {
      pendingSnapshotCompletion = completion
    }
    recLock.unlock()
    if busy {
      completion(.failure(TrouvailleMultiCamError.writerFailed("SNAPSHOT_BUSY")))
    }
  }

  func stopRecording(completion: @escaping (Result<[String: Any], Error>) -> Void) {
    sessionQueue.async { [weak self] in
      guard let self else {
        completion(.failure(TrouvailleMultiCamError.notRecording))
        return
      }
      self.recLock.lock()
      let wasRecording = self.isRecording
      self.isRecording = false
      self.isPaused = false
      let staleSnap = self.pendingSnapshotCompletion
      self.pendingSnapshotCompletion = nil
      self.recLock.unlock()
      staleSnap?(.failure(TrouvailleMultiCamError.writerFailed("RECORDING_STOPPED")))

      guard wasRecording else {
        completion(.failure(TrouvailleMultiCamError.notRecording))
        return
      }

      self.writerQueue.async { [weak self] in
        guard let self else {
          completion(.failure(TrouvailleMultiCamError.notRecording))
          return
        }
        guard let writer = self.assetWriter,
              let vInput = self.videoWriterInput,
              let outURL = self.recordingURL else {
          completion(.failure(TrouvailleMultiCamError.notRecording))
          return
        }

        let aInput = self.audioWriterInput
        let started = self.recordingStarted
        let hasAudio = self.recordingHasAudio
        let codec = self.recordingCodec
        let width = self.recordingWidth
        let height = self.recordingHeight
        let poster = self.recordingPosterDataUrl

        self.assetWriter = nil
        self.videoWriterInput = nil
        self.videoAdaptor = nil
        self.audioWriterInput = nil
        self.recordingURL = nil
        self.recordingStarted = false
        self.recordingStartPTS = .invalid
        self.pauseTimeOffset = .zero
        self.lastRawVideoPTS = .invalid
        self.lastAdjustedVideoPTS = .invalid
        self.lastAdjustedAudioPTS = .invalid
        self.needsPauseAdjust = false
        self.recordingPosterDataUrl = nil

        if !started {
          writer.cancelWriting()
          try? FileManager.default.removeItem(at: outURL)
          completion(.failure(TrouvailleMultiCamError.writerFailed("NO_FRAMES_RECORDED")))
          return
        }

        vInput.markAsFinished()
        aInput?.markAsFinished()

        writer.finishWriting { [weak self] in
          guard writer.status == .completed else {
            try? FileManager.default.removeItem(at: outURL)
            completion(.failure(writer.error ?? TrouvailleMultiCamError.writerFailed("VIDEO_WRITE_FAILED")))
            return
          }
          let asset = AVURLAsset(url: outURL)
          let rawDur = CMTimeGetSeconds(asset.duration)
          let durationSec = rawDur.isFinite && rawDur > 0 ? rawDur : 0.0
          let resolvedPoster = poster ?? self?.extractFallbackPoster(url: outURL) ?? ""
          completion(.success([
            "fileURL": outURL,
            "filePath": outURL.path,
            "posterDataUrl": resolvedPoster,
            "durationSec": durationSec,
            "width": width,
            "height": height,
            "fps": 30,
            "hasAudio": hasAudio,
            "codec": codec,
          ]))
        }
      }
    }
  }

  private func abortRecordingIfNeeded() {
    recLock.lock()
    let was = isRecording
    isRecording = false
    isPaused = false
    frameWriteInFlight = false
    let staleSnap = pendingSnapshotCompletion
    pendingSnapshotCompletion = nil
    recLock.unlock()
    staleSnap?(.failure(TrouvailleMultiCamError.writerFailed("RECORDING_STOPPED")))
    guard was else { return }

    writerQueue.async { [weak self] in
      guard let self else { return }
      self.assetWriter?.cancelWriting()
      if let url = self.recordingURL {
        try? FileManager.default.removeItem(at: url)
      }
      self.assetWriter = nil
      self.videoWriterInput = nil
      self.videoAdaptor = nil
      self.audioWriterInput = nil
      self.recordingURL = nil
      self.recordingStarted = false
      self.recordingStartPTS = .invalid
      self.pauseTimeOffset = .zero
      self.lastRawVideoPTS = .invalid
      self.lastAdjustedVideoPTS = .invalid
      self.lastAdjustedAudioPTS = .invalid
      self.needsPauseAdjust = false
      self.recordingPosterDataUrl = nil
    }
  }

  private func extractFallbackPoster(url: URL) -> String? {
    let asset = AVURLAsset(url: url)
    let gen = AVAssetImageGenerator(asset: asset)
    gen.appliesPreferredTrackTransform = true
    gen.maximumSize = CGSize(width: 540, height: 960)
    guard let cgImg = try? gen.copyCGImage(at: .zero, actualTime: nil) else { return nil }
    let img = UIImage(cgImage: cgImg)
    guard let data = img.jpegData(compressionQuality: 0.78) else { return nil }
    return "data:image/jpeg;base64,\(data.base64EncodedString())"
  }

  // MARK: - AVCaptureVideoDataOutputSampleBufferDelegate & Audio Delegate

  func captureOutput(
    _ output: AVCaptureOutput,
    didOutput sampleBuffer: CMSampleBuffer,
    from connection: AVCaptureConnection
  ) {
    if output === audioOutput {
      handleAudioSample(sampleBuffer)
      return
    }
    guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }

    if output === frontOutput {
      frontLock.lock()
      latestFrontBuffer = pixelBuffer
      frontLock.unlock()
      return
    }
    guard output === rearOutput else { return }

    frontLock.lock()
    let frontBuffer = latestFrontBuffer ?? pixelBuffer
    frontLock.unlock()

    let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
    composeFrame(rearBuffer: pixelBuffer, frontBuffer: frontBuffer, pts: pts)
  }

  private func handleAudioSample(_ sampleBuffer: CMSampleBuffer) {
    recLock.lock()
    let active = isRecording && !isPaused
    recLock.unlock()
    guard active else { return }

    writerQueue.async { [weak self] in
      guard let self,
            !self.needsPauseAdjust,
            let writer = self.assetWriter,
            let aInput = self.audioWriterInput,
            writer.status == .writing,
            self.recordingStarted,
            aInput.isReadyForMoreMediaData else { return }
      let rawPTS = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
      let adjPTS = CMTimeSubtract(rawPTS, self.pauseTimeOffset)
      guard self.recordingStartPTS.isValid,
            adjPTS.isValid,
            CMTimeCompare(adjPTS, self.recordingStartPTS) >= 0,
            (!self.lastAdjustedAudioPTS.isValid || CMTimeCompare(adjPTS, self.lastAdjustedAudioPTS) > 0),
            let adjusted = trouvailleOffsetSampleBuffer(sampleBuffer, by: self.pauseTimeOffset) else { return }
      if aInput.append(adjusted) {
        self.lastAdjustedAudioPTS = adjPTS
      }
    }
  }

  private func makeZeroCopyBGRA(_ pixelBuffer: CVPixelBuffer, from cache: CVMetalTextureCache?) -> (cvTex: CVMetalTexture, tex: MTLTexture)? {
    guard let cache else { return nil }
    let w = CVPixelBufferGetWidth(pixelBuffer)
    let h = CVPixelBufferGetHeight(pixelBuffer)
    guard w > 0, h > 0 else { return nil }
    var cvTexOut: CVMetalTexture?
    let status = CVMetalTextureCacheCreateTextureFromImage(
      kCFAllocatorDefault,
      cache,
      pixelBuffer,
      nil,
      .bgra8Unorm,
      w,
      h,
      0,
      &cvTexOut
    )
    guard status == kCVReturnSuccess,
          let cvTex = cvTexOut,
          let tex = CVMetalTextureGetTexture(cvTex) else {
      return nil
    }
    return (cvTex, tex)
  }

  private func makeUniforms(
    outW: Int,
    outH: Int,
    rearTex: MTLTexture,
    frontTex: MTLTexture,
    hasLut: Bool,
    lutSize: Int,
    wideColor: Bool,
    swapped: Bool,
    layout: Float,
    pipX: Float?,
    pipY: Float?,
    dragging: Bool,
    vignette: Float,
    tonePad: SIMD4<Float>
  ) -> TrouvailleMultiCamUniforms {
    let minEdge = Float(min(outW, outH))
    let pip = Self.clampedPipRect(
      layout: layout,
      customX: pipX,
      customY: pipY,
      outW: outW,
      outH: outH
    )
    return TrouvailleMultiCamUniforms(
      outSize: SIMD2<Float>(Float(outW), Float(outH)),
      rearSize: SIMD2<Float>(Float(rearTex.width), Float(rearTex.height)),
      frontSize: SIMD2<Float>(Float(frontTex.width), Float(frontTex.height)),
      lutAndFlags: SIMD4<Float>(hasLut ? 1.0 : 0.0, Float(lutSize), wideColor ? 1.0 : 0.0, swapped ? 1.0 : 0.0),
      layoutParams: SIMD4<Float>(layout, max(2.0, minEdge * 0.004), pip.cornerRadiusPx, dragging ? 1.0 : 0.0),
      pipRect: pip.rect,
      tonePad: SIMD4<Float>(tonePad.x, tonePad.y, tonePad.z, vignette)
    )
  }

  private func encodeCompose(
    cb: MTLCommandBuffer,
    rearTex: MTLTexture,
    frontTex: MTLTexture,
    lutTex: MTLTexture,
    dstTex: MTLTexture,
    uniforms: TrouvailleMultiCamUniforms
  ) {
    guard let enc = cb.makeComputeCommandEncoder() else { return }
    var u = uniforms
    enc.setComputePipelineState(composePSO)
    enc.setTexture(rearTex, index: 0)
    enc.setTexture(frontTex, index: 1)
    enc.setTexture(lutTex, index: 2)
    enc.setTexture(dstTex, index: 3)
    enc.setBytes(&u, length: MemoryLayout<TrouvailleMultiCamUniforms>.stride, index: 0)

    let tw = max(1, composePSO.threadExecutionWidth)
    let th = max(1, composePSO.maxTotalThreadsPerThreadgroup / tw)
    let tgSize = MTLSize(width: tw, height: th, depth: 1)
    let groups = MTLSize(
      width: (dstTex.width + tw - 1) / tw,
      height: (dstTex.height + th - 1) / th,
      depth: 1
    )
    enc.dispatchThreadgroups(groups, threadsPerThreadgroup: tgSize)
    enc.endEncoding()
  }

  private func composeFrame(rearBuffer: CVPixelBuffer, frontBuffer: CVPixelBuffer, pts: CMTime) {
    stateLock.lock()
    frameCounter &+= 1
    let shouldFlush = (frameCounter % 30) == 0
    let layer = previewLayer
    let activeLut = lutTexture
    let activeLutSize = lutSize
    let activeVignette = vignetteAmount
    let activeWide = wideColor
    let activeSwapped = isSwapped
    let activeLayout = layoutMode
    let activePipX = customPipX
    let activePipY = customPipY
    let activeDragging = isDraggingPip
    let activeTonePad = tonePad
    stateLock.unlock()

    if shouldFlush, let cache = textureCache {
      CVMetalTextureCacheFlush(cache, 0)
    }

    guard let rearWrap = makeZeroCopyBGRA(rearBuffer, from: textureCache),
          let frontWrap = makeZeroCopyBGRA(frontBuffer, from: textureCache) else {
      return
    }
    let boundLut = activeLut ?? fallbackLutTexture
    let hasLut = (activeLut != nil)

    // 1. Live 30fps Metal preview
    if let layer, let drawable = layer.nextDrawable() {
      let dstTex = drawable.texture
      let uniforms = makeUniforms(
        outW: dstTex.width,
        outH: dstTex.height,
        rearTex: rearWrap.tex,
        frontTex: frontWrap.tex,
        hasLut: hasLut,
        lutSize: activeLutSize,
        wideColor: activeWide,
        swapped: activeSwapped,
        layout: activeLayout,
        pipX: activePipX,
        pipY: activePipY,
        dragging: activeDragging,
        vignette: activeVignette,
        tonePad: activeTonePad
      )
      if let cb = commandQueue.makeCommandBuffer() {
        encodeCompose(
          cb: cb,
          rearTex: rearWrap.tex,
          frontTex: frontWrap.tex,
          lutTex: boundLut,
          dstTex: dstTex,
          uniforms: uniforms
        )
        cb.present(drawable)
        let rRef = rearWrap.cvTex
        let fRef = frontWrap.cvTex
        cb.addCompletedHandler { _ in
          _ = rRef
          _ = fRef
        }
        cb.commit()
      }
    }

    // 2. One-shot instant photo snapshot (works while recording OR paused)
    recLock.lock()
    let snapCompletion = pendingSnapshotCompletion
    if snapCompletion != nil {
      pendingSnapshotCompletion = nil
    }
    let recordingNow = isRecording && !isPaused
    let writeBusy = frameWriteInFlight
    if recordingNow && !writeBusy {
      frameWriteInFlight = true
    }
    recLock.unlock()

    if let snapCompletion {
      let snapRear = rearBuffer
      let snapFront = frontBuffer
      writerQueue.async { [weak self] in
        guard let self else {
          snapCompletion(.failure(TrouvailleMultiCamError.writerFailed("MULTICAM_UNAVAILABLE")))
          return
        }
        var snapBufOut: CVPixelBuffer?
        let attrs: [String: Any] = [
          kCVPixelBufferMetalCompatibilityKey as String: true,
          kCVPixelBufferIOSurfacePropertiesKey as String: [:],
        ]
        guard CVPixelBufferCreate(
          kCFAllocatorDefault,
          self.recordingWidth,
          self.recordingHeight,
          kCVPixelFormatType_32BGRA,
          attrs as CFDictionary,
          &snapBufOut
        ) == kCVReturnSuccess,
              let snapBuf = snapBufOut,
              let recRearWrap = self.makeZeroCopyBGRA(snapRear, from: self.writerTextureCache),
              let recFrontWrap = self.makeZeroCopyBGRA(snapFront, from: self.writerTextureCache),
              let dstWrap = self.makeZeroCopyBGRA(snapBuf, from: self.writerTextureCache),
              let cb = self.commandQueue.makeCommandBuffer() else {
          snapCompletion(.failure(TrouvailleMultiCamError.writerFailed("SNAPSHOT_RENDER_FAILED")))
          return
        }
        let uniforms = self.makeUniforms(
          outW: CVPixelBufferGetWidth(snapBuf),
          outH: CVPixelBufferGetHeight(snapBuf),
          rearTex: recRearWrap.tex,
          frontTex: recFrontWrap.tex,
          hasLut: hasLut,
          lutSize: activeLutSize,
          wideColor: activeWide,
          swapped: activeSwapped,
          layout: activeLayout,
          pipX: activePipX,
          pipY: activePipY,
          dragging: false,
          vignette: activeVignette,
          tonePad: activeTonePad
        )
        self.encodeCompose(
          cb: cb,
          rearTex: recRearWrap.tex,
          frontTex: recFrontWrap.tex,
          lutTex: boundLut,
          dstTex: dstWrap.tex,
          uniforms: uniforms
        )
        cb.commit()
        cb.waitUntilCompleted()
        trouvailleAttachDisplayP3ColorMetadata(to: snapBuf)
        DispatchQueue.global(qos: .userInitiated).async {
          do {
            let payload = try trouvailleWriteVideoSnapshot(
              from: snapBuf,
              rotationDegrees: 0,
              ciContext: self.posterCIContext
            )
            snapCompletion(.success(payload))
          } catch {
            snapCompletion(.failure(error))
          }
        }
      }
    }

    // 3. Simultaneous 1080p30 composed recording (bounded in-flight = 1)
    guard recordingNow && !writeBusy else { return }

    let rBufRetained = rearBuffer
    let fBufRetained = frontBuffer
    writerQueue.async { [weak self] in
      guard let self else { return }
      defer {
        self.recLock.lock()
        self.frameWriteInFlight = false
        self.recLock.unlock()
      }
      self.recLock.lock()
      let stillRecording = self.isRecording && !self.isPaused
      self.recLock.unlock()
      guard stillRecording,
            let writer = self.assetWriter,
            let vInput = self.videoWriterInput,
            let adaptor = self.videoAdaptor,
            writer.status == .writing else {
        return
      }

      if self.needsPauseAdjust {
        if self.lastRawVideoPTS.isValid {
          let frameStep = CMTime(value: 1, timescale: 30)
          let rawGap = CMTimeSubtract(pts, self.lastRawVideoPTS)
          let gap = CMTimeSubtract(rawGap, frameStep)
          if CMTimeCompare(gap, .zero) > 0 {
            self.pauseTimeOffset = CMTimeAdd(self.pauseTimeOffset, gap)
          }
        }
        self.needsPauseAdjust = false
      }

      let adjustedPTS = CMTimeSubtract(pts, self.pauseTimeOffset)
      guard adjustedPTS.isValid else { return }

      autoreleasepool {
        if !self.recordingStarted {
          writer.startSession(atSourceTime: adjustedPTS)
          self.recordingStarted = true
          self.recordingStartPTS = adjustedPTS
        } else if self.lastAdjustedVideoPTS.isValid && CMTimeCompare(adjustedPTS, self.lastAdjustedVideoPTS) <= 0 {
          return
        }
        guard vInput.isReadyForMoreMediaData, let pool = adaptor.pixelBufferPool else { return }

        var dstBufOut: CVPixelBuffer?
        guard CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &dstBufOut) == kCVReturnSuccess,
              let dstBuf = dstBufOut,
              let recRearWrap = self.makeZeroCopyBGRA(rBufRetained, from: self.writerTextureCache),
              let recFrontWrap = self.makeZeroCopyBGRA(fBufRetained, from: self.writerTextureCache),
              let dstWrap = self.makeZeroCopyBGRA(dstBuf, from: self.writerTextureCache),
              let cb = self.commandQueue.makeCommandBuffer() else {
          return
        }

        let outW = CVPixelBufferGetWidth(dstBuf)
        let outH = CVPixelBufferGetHeight(dstBuf)
        let uniforms = self.makeUniforms(
          outW: outW,
          outH: outH,
          rearTex: recRearWrap.tex,
          frontTex: recFrontWrap.tex,
          hasLut: hasLut,
          lutSize: activeLutSize,
          wideColor: activeWide,
          swapped: activeSwapped,
          layout: activeLayout,
          pipX: activePipX,
          pipY: activePipY,
          dragging: false,
          vignette: activeVignette,
          tonePad: activeTonePad
        )
        self.encodeCompose(
          cb: cb,
          rearTex: recRearWrap.tex,
          frontTex: recFrontWrap.tex,
          lutTex: boundLut,
          dstTex: dstWrap.tex,
          uniforms: uniforms
        )
        cb.commit()
        cb.waitUntilCompleted()

        trouvailleAttachDisplayP3ColorMetadata(to: dstBuf)
        if adaptor.append(dstBuf, withPresentationTime: adjustedPTS) {
          self.lastRawVideoPTS = pts
          self.lastAdjustedVideoPTS = adjustedPTS
          if self.recordingPosterDataUrl == nil {
            let ciImg = CIImage(cvPixelBuffer: dstBuf)
            if let cg = self.posterCIContext.createCGImage(ciImg, from: ciImg.extent) {
              let thumb = UIImage(cgImage: cg)
              if let jpg = thumb.jpegData(compressionQuality: 0.72) {
                self.recordingPosterDataUrl = "data:image/jpeg;base64,\(jpg.base64EncodedString())"
              }
            }
          }
        }
        if let wCache = self.writerTextureCache, shouldFlush {
          CVMetalTextureCacheFlush(wCache, 0)
        }
      }
    }
  }
}
