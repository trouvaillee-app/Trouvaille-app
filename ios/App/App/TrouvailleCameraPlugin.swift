import AVFoundation
import Capacitor
import CoreImage
import CoreMedia
import CoreMotion
import Foundation
import ImageIO
import Metal
import MetalKit
import Photos
import PhotosUI
import UIKit
import UniformTypeIdentifiers
import Vision
import WebKit

final class MetalPreviewView: UIView {
  override class var layerClass: AnyClass { CAMetalLayer.self }
  var metalLayer: CAMetalLayer { layer as! CAMetalLayer }
}

private final class CameraFrameBufferStore {
  static let shared = CameraFrameBufferStore()

  private let lock = NSLock()
  private var latestJpeg: Data?
  private var latestSeq = 0
  private var latestWidth = 0
  private var latestHeight = 0
  private var latestZoom: Double = 1.0
  private var latestFront = false
  private var photos: [String: Data] = [:]
  private var photoOrder: [String] = []

  func updateFrame(jpeg: Data, width: Int, height: Int, zoom: Double, front: Bool) {
    lock.lock()
    defer { lock.unlock() }
    latestJpeg = jpeg
    latestSeq &+= 1
    latestWidth = width
    latestHeight = height
    latestZoom = zoom
    latestFront = front
  }

  func resetFrames() {
    lock.lock()
    defer { lock.unlock() }
    latestJpeg = nil
    latestSeq &+= 1
    latestWidth = 0
    latestHeight = 0
  }

  func readLatestFrame(afterSeq: Int) -> (data: Data, seq: Int, width: Int, height: Int, zoom: Double, front: Bool)? {
    lock.lock()
    defer { lock.unlock() }
    guard let jpeg = latestJpeg, latestSeq > afterSeq else { return nil }
    return (jpeg, latestSeq, latestWidth, latestHeight, latestZoom, latestFront)
  }

  func currentSeq() -> Int {
    lock.lock()
    defer { lock.unlock() }
    return latestSeq
  }

  func storePhoto(data: Data) -> String {
    let id = UUID().uuidString.lowercased()
    lock.lock()
    defer { lock.unlock() }
    photos[id] = data
    photoOrder.append(id)
    while photoOrder.count > 6 {
      let oldest = photoOrder.removeFirst()
      photos.removeValue(forKey: oldest)
    }
    return id
  }

  func takePhoto(id: String) -> Data? {
    lock.lock()
    defer { lock.unlock() }
    return photos[id]
  }
}

final class TrouvailleCameraFrameSchemeHandler: NSObject, WKURLSchemeHandler {
  func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
    guard let url = urlSchemeTask.request.url else {
      urlSchemeTask.didFailWithError(URLError(.badURL))
      return
    }

    if urlSchemeTask.request.httpMethod?.uppercased() == "OPTIONS" {
      let headers = [
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "If-None-Match",
      ]
      if let resp = HTTPURLResponse(url: url, statusCode: 204, httpVersion: "HTTP/1.1", headerFields: headers) {
        urlSchemeTask.didReceive(resp)
        urlSchemeTask.didFinish()
      } else {
        urlSchemeTask.didFailWithError(URLError(.unknown))
      }
      return
    }

    if url.host == "photo" {
      let id = url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
      guard let data = CameraFrameBufferStore.shared.takePhoto(id: id) else {
        if let resp = HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: ["Access-Control-Allow-Origin": "*"]) {
          urlSchemeTask.didReceive(resp)
          urlSchemeTask.didFinish()
        } else {
          urlSchemeTask.didFailWithError(URLError(.fileDoesNotExist))
        }
        return
      }
      let headers = [
        "Content-Type": "image/jpeg",
        "Content-Length": String(data.count),
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
      ]
      if let resp = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers) {
        urlSchemeTask.didReceive(resp)
        urlSchemeTask.didReceive(data)
        urlSchemeTask.didFinish()
      }
      return
    }

    let components = URLComponents(url: url, resolvingAgainstBaseURL: false)
    let afterQuery = components?.queryItems?.first(where: { $0.name == "after" })?.value.flatMap(Int.init) ?? 0
    let ifNoneMatch = urlSchemeTask.request.value(forHTTPHeaderField: "If-None-Match").flatMap(Int.init) ?? 0
    let after = max(afterQuery, ifNoneMatch)

    guard let frame = CameraFrameBufferStore.shared.readLatestFrame(afterSeq: after) else {
      let seq = CameraFrameBufferStore.shared.currentSeq()
      let headers = [
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Expose-Headers": "X-Frame-Seq",
        "X-Frame-Seq": String(seq),
      ]
      if let resp = HTTPURLResponse(url: url, statusCode: 204, httpVersion: "HTTP/1.1", headerFields: headers) {
        urlSchemeTask.didReceive(resp)
        urlSchemeTask.didFinish()
      }
      return
    }

    let headers = [
      "Content-Type": "image/jpeg",
      "Content-Length": String(frame.data.count),
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Expose-Headers": "X-Frame-Seq, X-Frame-Width, X-Frame-Height, X-Zoom, X-Front",
      "X-Frame-Seq": String(frame.seq),
      "X-Frame-Width": String(frame.width),
      "X-Frame-Height": String(frame.height),
      "X-Zoom": String(format: "%.2f", frame.zoom),
      "X-Front": frame.front ? "1" : "0",
    ]
    if let resp = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers) {
      urlSchemeTask.didReceive(resp)
      urlSchemeTask.didReceive(frame.data)
      urlSchemeTask.didFinish()
    }
  }

  func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
    // Synchronous in-memory responses finish immediately.
  }
}

@objc(TrouvailleCameraPlugin)
class TrouvailleCameraPlugin: CAPPlugin, CAPBridgedPlugin, AVCaptureVideoDataOutputSampleBufferDelegate, AVCaptureAudioDataOutputSampleBufferDelegate, AVCapturePhotoCaptureDelegate, PHPickerViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
  let identifier = "TrouvailleCameraPlugin"
  let jsName = "TrouvailleCamera"
  let pluginMethods: [CAPPluginMethod] = [
    CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setZoom", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setFocusPoint", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setExposureBias", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "capturePhoto", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "segmentImage", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setNativePreview", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setNativePreviewLook", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "saveImageToLibrary", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setVideoEffects", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "startVideoRecording", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "stopVideoRecording", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setTorch", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "pickVideo", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "saveVideoToLibrary", returnType: CAPPluginReturnPromise),
  ]

  private let sessionQueue = DispatchQueue(label: "com.syntheticae.trouvaille.camera")
  private let processingQueue = DispatchQueue(label: "com.syntheticae.trouvaille.processing", qos: .userInitiated)
  private let audioQueue = DispatchQueue(label: "com.syntheticae.trouvaille.audio", qos: .userInitiated)
  private let writerQueue = DispatchQueue(label: "com.syntheticae.trouvaille.videowriter", qos: .userInitiated)
  private let motionManager = CMMotionManager()
  private let motionQueue: OperationQueue = {
    let q = OperationQueue()
    q.name = "com.syntheticae.trouvaille.motion"
    q.maxConcurrentOperationCount = 1
    return q
  }()
  private let gravityLock = NSLock()
  private var latestGravity = CMAcceleration(x: 0, y: -1, z: 0)
  private let ciContext = CIContext(options: [.useSoftwareRenderer: false])
  private lazy var metalDevice: MTLDevice? = MTLCreateSystemDefaultDevice()
  private lazy var metalQueue: MTLCommandQueue? = metalDevice?.makeCommandQueue()
  private lazy var metalCIContext: CIContext? = metalDevice.map { CIContext(mtlDevice: $0) }
  private var nativePreviewView: MetalPreviewView?
  private let previewLock = NSLock()
  private var previewLayer: CAMetalLayer?
  private var previewPixelSize: CGSize = .zero
  private var previewMirror = false
  private var previewZoom: CGFloat = 1.0
  private var previewCube: Data?
  private var previewVignette: Double = 0.0
  private var previewHalation: Double = 0.0
  private var previewBloom: Double = 0.0
  private var previewGrain: Double = 0.0
  private var previewGateWeave = false
  private var previewShutterFlicker = false
  private var previewFrameCounter: UInt64 = 0
  private var captureSession: AVCaptureSession?
  private var videoInput: AVCaptureDeviceInput?
  private var videoOutput: AVCaptureVideoDataOutput?
  private var audioInput: AVCaptureDeviceInput?
  private var audioOutput: AVCaptureAudioDataOutput?
  private var photoOutput: AVCapturePhotoOutput?
  private var currentDevice: AVCaptureDevice?
  private var isFrontCamera = false
  private var wantsRawCapture = false
  private var rawPixelFormat: OSType?
  private var baseWideZoomFactor: CGFloat = 1.0
  private var uiZoomFactor: CGFloat = 1.0
  private var lastEncodedTime: CFTimeInterval = 0

  // Native video recording state (writer properties owned exclusively on writerQueue)
  private let recordingStateLock = NSLock()
  private var isRecordingActive = false
  private var videoFrameWriteInFlight = false
  private var assetWriter: AVAssetWriter?
  private var videoWriterInput: AVAssetWriterInput?
  private var videoWriterAdaptor: AVAssetWriterInputPixelBufferAdaptor?
  private var audioWriterInput: AVAssetWriterInput?
  private var recordingOutputURL: URL?
  private var recordingTargetWidth = 1080
  private var recordingTargetHeight = 1920
  private var recordingTargetFps = 24
  private var recordingMirrored = false
  private var recordingHasAudio = false
  private var recordingNeedsSoftwarePacing = false
  private var recordingSessionStarted = false
  private var recordingStartPTS: CMTime = .invalid
  private var recordingWrittenFrames: Int64 = 0
  private var recordingPosterDataUrl: String?

  // Native video picker call (owned on main queue)
  private var pendingVideoPickCall: CAPPluginCall?

  private var pendingPhotoCall: CAPPluginCall?
  private var pendingPhotoID: Int64?
  private var pendingPhotoProcessing = false
  private var pendingMaxEdge: CGFloat = 2560
  private var pendingQuality: CGFloat = 0.92
  private var pendingCropRect: CGRect?
  private var pendingMirror = false
  private var pendingRotation = 0
  private var pendingWasRawCapture = false
  private var pendingScreenFlashFired = false
  private var pendingLockedFlashExposure = false
  private var priorFlashExposureMode: AVCaptureDevice.ExposureMode?
  private var priorFlashWhiteBalanceMode: AVCaptureDevice.WhiteBalanceMode?
  private var isFocusExposureLocked = false
  private var screenFlashView: UIView?
  private weak var flashScreen: UIScreen?
  private var previousBrightness: CGFloat?

  override func load() {
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleSessionInterrupted(_:)),
      name: AVCaptureSession.wasInterruptedNotification,
      object: nil
    )
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleSessionInterruptionEnded(_:)),
      name: AVCaptureSession.interruptionEndedNotification,
      object: nil
    )
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleSubjectAreaDidChange(_:)),
      name: AVCaptureDevice.subjectAreaDidChangeNotification,
      object: nil
    )
  }

  deinit {
    NotificationCenter.default.removeObserver(self)
  }

  @objc private func handleSubjectAreaDidChange(_ notification: Notification) {
    sessionQueue.async { [weak self] in
      guard let self, !self.isFocusExposureLocked, let device = self.currentDevice else { return }
      if let notifiedDevice = notification.object as? AVCaptureDevice, notifiedDevice !== device { return }
      do {
        try device.lockForConfiguration()
        let center = CGPoint(x: 0.5, y: 0.5)
        if device.isFocusPointOfInterestSupported {
          device.focusPointOfInterest = center
          if device.isFocusModeSupported(.continuousAutoFocus) {
            device.focusMode = .continuousAutoFocus
          }
        }
        if device.isExposurePointOfInterestSupported {
          device.exposurePointOfInterest = center
          if device.isExposureModeSupported(.continuousAutoExposure) {
            device.exposureMode = .continuousAutoExposure
          }
        }
        device.isSubjectAreaChangeMonitoringEnabled = false
        device.unlockForConfiguration()
      } catch {
        // Best-effort AF/AE center restore when scene changes.
      }
    }
  }

  @objc private func handleSessionInterrupted(_ notification: Notification) {
    sessionQueue.async { [weak self] in
      guard let self, let session = self.captureSession,
            let interruptedSession = notification.object as? AVCaptureSession,
            interruptedSession === session else { return }
      self.cancelPendingCapture(reason: "CAMERA_INTERRUPTED")
      self.abortActiveVideoRecordingOnSessionQueue()
      DispatchQueue.main.async {
        self.notifyListeners("cameraInterrupted", data: ["interrupted": true])
      }
    }
  }

  @objc private func handleSessionInterruptionEnded(_ notification: Notification) {
    sessionQueue.async { [weak self] in
      guard let self, let session = self.captureSession,
            let interruptedSession = notification.object as? AVCaptureSession,
            interruptedSession === session else { return }
      if !session.isRunning {
        session.startRunning()
      }
      guard session.isRunning else { return }
      DispatchQueue.main.async {
        self.notifyListeners("cameraInterrupted", data: ["interrupted": false])
      }
    }
  }

  @objc func start(_ call: CAPPluginCall) {
    let facing = call.getString("facing") ?? "environment"
    let captureProfile = call.getString("captureProfile") ?? "natural"
    let wantsRaw = captureProfile == "raw"
    let status = AVCaptureDevice.authorizationStatus(for: .video)
    if status == .denied || status == .restricted {
      call.reject("CAMERA_DENIED")
      return
    }
    let proceed = {
      self.sessionQueue.async {
        self.configureAndStartSession(facing: facing, wantsRaw: wantsRaw, call: call)
      }
    }
    if status == .notDetermined {
      AVCaptureDevice.requestAccess(for: .video) { granted in
        if granted {
          proceed()
        } else {
          call.reject("CAMERA_DENIED")
        }
      }
      return
    }
    proceed()
  }

  @objc func stop(_ call: CAPPluginCall) {
    sessionQueue.async { [weak self] in
      guard let self else {
        call.resolve()
        return
      }
      self.cancelPendingCapture(reason: "CAMERA_STOPPED")
      self.abortActiveVideoRecordingOnSessionQueue()
      self.isFocusExposureLocked = false
      self.stopMotionTracking()
      self.captureSession?.stopRunning()
      self.captureSession = nil
      self.videoInput = nil
      self.videoOutput = nil
      self.audioInput = nil
      self.audioOutput = nil
      self.photoOutput = nil
      self.currentDevice = nil
      self.previewLock.lock()
      self.previewHalation = 0.0
      self.previewBloom = 0.0
      self.previewGrain = 0.0
      self.previewGateWeave = false
      self.previewShutterFlicker = false
      self.previewLock.unlock()
      CameraFrameBufferStore.shared.resetFrames()
      DispatchQueue.main.async {
        self.teardownNativePreview()
      }
      call.resolve()
    }
  }

  private func teardownNativePreview() {
    previewLock.lock()
    previewLayer = nil
    previewPixelSize = .zero
    previewLock.unlock()

    nativePreviewView?.removeFromSuperview()
    nativePreviewView = nil

    if let webView = bridge?.webView {
      let darkBg = UIColor(red: 11.0 / 255.0, green: 11.0 / 255.0, blue: 12.0 / 255.0, alpha: 1.0)
      webView.isOpaque = true
      webView.backgroundColor = darkBg
      webView.scrollView.backgroundColor = darkBg
    }
  }

  @objc func setNativePreview(_ call: CAPPluginCall) {
    let enabled = call.getBool("enabled") ?? false
    let x = CGFloat(call.getDouble("x") ?? 0)
    let y = CGFloat(call.getDouble("y") ?? 0)
    let width = CGFloat(call.getDouble("width") ?? 0)
    let height = CGFloat(call.getDouble("height") ?? 0)
    let mirror = call.getBool("mirror") ?? false
    let zoom = CGFloat(max(1.0, call.getDouble("zoom") ?? 1.0))

    DispatchQueue.main.async { [weak self] in
      guard let self else {
        call.resolve(["active": false])
        return
      }
      if !enabled {
        self.teardownNativePreview()
        call.resolve(["active": false])
        return
      }
      guard let device = self.metalDevice,
            self.metalQueue != nil,
            self.metalCIContext != nil,
            let webView = self.bridge?.webView,
            let host = webView.superview else {
        call.reject("NATIVE_PREVIEW_UNAVAILABLE")
        return
      }
      let view: MetalPreviewView
      if let existing = self.nativePreviewView {
        view = existing
        if view.superview !== host {
          view.removeFromSuperview()
          host.insertSubview(view, belowSubview: webView)
        }
      } else {
        let v = MetalPreviewView(frame: .zero)
        v.isUserInteractionEnabled = false
        v.backgroundColor = .black
        v.metalLayer.device = device
        v.metalLayer.pixelFormat = .bgra8Unorm
        v.metalLayer.framebufferOnly = false
        v.metalLayer.contentsScale = UIScreen.main.scale
        host.insertSubview(v, belowSubview: webView)
        self.nativePreviewView = v
        view = v
      }

      let targetRect = CGRect(x: x, y: y, width: max(1, width), height: max(1, height))
      let frameInHost = webView.convert(targetRect, to: host)
      let scale = webView.window?.screen.scale ?? UIScreen.main.scale
      view.frame = frameInHost
      view.metalLayer.contentsScale = scale
      let pixelSize = CGSize(
        width: max(1, round(frameInHost.width * scale)),
        height: max(1, round(frameInHost.height * scale))
      )
      view.metalLayer.drawableSize = pixelSize

      webView.isOpaque = false
      webView.backgroundColor = .clear
      webView.scrollView.backgroundColor = .clear

      self.previewLock.lock()
      self.previewLayer = view.metalLayer
      self.previewPixelSize = pixelSize
      self.previewMirror = mirror
      self.previewZoom = zoom
      self.previewLock.unlock()

      call.resolve(["active": true])
    }
  }

  @objc func setNativePreviewLook(_ call: CAPPluginCall) {
    let cubeBase64 = call.getString("cubeBase64") ?? ""
    let vignette = max(0.0, min(1.0, call.getDouble("vignette") ?? 0.0))
    processingQueue.async { [weak self] in
      guard let self else {
        call.resolve()
        return
      }
      guard let raw = Data(base64Encoded: cubeBase64), raw.count == 33 * 33 * 33 * 4 else {
        call.reject("BAD_CUBE")
        return
      }
      let size = 33
      var floats = [Float](repeating: 0, count: size * size * size * 4)
      raw.withUnsafeBytes { buf in
        guard let src = buf.bindMemory(to: UInt8.self).baseAddress else { return }
        let inv255: Float = 1.0 / 255.0
        for b in 0..<size {
          for g in 0..<size {
            for r in 0..<size {
              let srcIdx = ((g * size + b) * size + r) * 4
              let dstIdx = ((b * size + g) * size + r) * 4
              floats[dstIdx] = Float(src[srcIdx]) * inv255
              floats[dstIdx + 1] = Float(src[srcIdx + 1]) * inv255
              floats[dstIdx + 2] = Float(src[srcIdx + 2]) * inv255
              floats[dstIdx + 3] = 1.0
            }
          }
        }
      }
      let cubeData = floats.withUnsafeBufferPointer { Data(buffer: $0) }
      self.previewLock.lock()
      self.previewCube = cubeData
      self.previewVignette = vignette
      self.previewLock.unlock()
      call.resolve()
    }
  }

  @objc func setVideoEffects(_ call: CAPPluginCall) {
    let halation = call.getDouble("halation")
    let bloom = call.getDouble("bloom")
    let grain = call.getDouble("grain")
    let gateWeave = call.getBool("gateWeave")
    let shutterFlicker = call.getBool("shutterFlicker")

    previewLock.lock()
    if let halation { previewHalation = max(0.0, min(1.0, halation)) }
    if let bloom { previewBloom = max(0.0, min(1.0, bloom)) }
    if let grain { previewGrain = max(0.0, min(1.0, grain)) }
    if let gateWeave { previewGateWeave = gateWeave }
    if let shutterFlicker { previewShutterFlicker = shutterFlicker }
    previewLock.unlock()

    call.resolve()
  }

  private func startMotionTracking() {
    gravityLock.lock()
    latestGravity = CMAcceleration(x: 0, y: -1, z: 0)
    gravityLock.unlock()

    if motionManager.isDeviceMotionAvailable {
      motionManager.deviceMotionUpdateInterval = 0.1
      motionManager.startDeviceMotionUpdates(to: motionQueue) { [weak self] motion, _ in
        guard let self, let g = motion?.gravity else { return }
        self.gravityLock.lock()
        self.latestGravity = g
        self.gravityLock.unlock()
      }
    } else if motionManager.isAccelerometerAvailable {
      motionManager.accelerometerUpdateInterval = 0.1
      motionManager.startAccelerometerUpdates(to: motionQueue) { [weak self] data, _ in
        guard let self, let a = data?.acceleration else { return }
        self.gravityLock.lock()
        self.latestGravity = a
        self.gravityLock.unlock()
      }
    }
  }

  private func stopMotionTracking() {
    motionManager.stopDeviceMotionUpdates()
    motionManager.stopAccelerometerUpdates()
  }

  private func currentCaptureRotationDegrees() -> Int {
    gravityLock.lock()
    let g = latestGravity
    gravityLock.unlock()
    if g.x < -0.7 { return 90 }
    if g.x > 0.7 { return 270 }
    if g.y > 0.7 { return 180 }
    return 0
  }

  @objc func setZoom(_ call: CAPPluginCall) {
    let requested = CGFloat(call.getDouble("zoom") ?? 1.0)
    sessionQueue.async { [weak self] in
      guard let self, let device = self.currentDevice else {
        call.reject("CAMERA_UNAVAILABLE")
        return
      }
      let targetFactor = requested * self.baseWideZoomFactor
      let clamped = min(
        min(device.maxAvailableVideoZoomFactor, 5.0 * self.baseWideZoomFactor),
        max(device.minAvailableVideoZoomFactor, targetFactor)
      )
      do {
        try device.lockForConfiguration()
        device.videoZoomFactor = clamped
        device.unlockForConfiguration()
        self.uiZoomFactor = clamped / max(self.baseWideZoomFactor, 0.01)
        call.resolve(["zoom": Double(self.uiZoomFactor)])
      } catch {
        call.reject("Couldn’t update camera zoom.")
      }
    }
  }

  @objc func setFocusPoint(_ call: CAPPluginCall) {
    let x = CGFloat(min(1.0, max(0.0, call.getDouble("x") ?? 0.5)))
    let y = CGFloat(min(1.0, max(0.0, call.getDouble("y") ?? 0.5)))
    let lock = call.getBool("lock") ?? false
    let explicitReset = call.getBool("reset") ?? false

    sessionQueue.async { [weak self] in
      guard let self, let device = self.currentDevice else {
        call.resolve(["focused": false])
        return
      }
      let unlocking = !lock && (self.isFocusExposureLocked || explicitReset)
      let sensorPoint = unlocking
        ? CGPoint(x: 0.5, y: 0.5)
        : CGPoint(x: y, y: self.isFrontCamera ? x : (1.0 - x))
      var didFocus = false
      var didExpose = false
      do {
        try device.lockForConfiguration()
        if device.isFocusPointOfInterestSupported {
          device.focusPointOfInterest = sensorPoint
          if lock && device.isFocusModeSupported(.autoFocus) {
            device.focusMode = .autoFocus
            didFocus = true
          } else if device.isFocusModeSupported(.continuousAutoFocus) {
            device.focusMode = .continuousAutoFocus
            didFocus = true
          } else if device.isFocusModeSupported(.autoFocus) {
            device.focusMode = .autoFocus
            didFocus = true
          }
        }
        if device.isExposurePointOfInterestSupported {
          device.exposurePointOfInterest = sensorPoint
          if lock && device.isExposureModeSupported(.autoExpose) {
            device.exposureMode = .autoExpose
            didExpose = true
          } else if device.isExposureModeSupported(.continuousAutoExposure) {
            device.exposureMode = .continuousAutoExposure
            didExpose = true
          } else if device.isExposureModeSupported(.autoExpose) {
            device.exposureMode = .autoExpose
            didExpose = true
          }
        }
        if lock {
          device.isSubjectAreaChangeMonitoringEnabled = false
          self.isFocusExposureLocked = true
        } else {
          device.isSubjectAreaChangeMonitoringEnabled = true
          self.isFocusExposureLocked = false
        }
        device.unlockForConfiguration()
        call.resolve(["focused": didFocus || didExpose])
      } catch {
        call.resolve(["focused": false])
      }
    }
  }

  @objc func setExposureBias(_ call: CAPPluginCall) {
    let ev = Float(call.getDouble("ev") ?? 0.0)
    sessionQueue.async { [weak self] in
      guard let self, let device = self.currentDevice else {
        call.resolve(["ev": 0])
        return
      }
      let clamped = min(device.maxExposureTargetBias, max(device.minExposureTargetBias, ev))
      do {
        try device.lockForConfiguration()
        device.setExposureTargetBias(clamped, completionHandler: nil)
        device.unlockForConfiguration()
        call.resolve(["ev": Double(clamped)])
      } catch {
        call.resolve(["ev": 0])
      }
    }
  }

  @objc func capturePhoto(_ call: CAPPluginCall) {
    let flashMode = call.getString("flashMode") ?? "off"
    let maxEdge = CGFloat(call.getDouble("maxEdge") ?? 2560)
    let quality = CGFloat(min(1.0, max(0.5, call.getDouble("quality") ?? 0.92)))
    let mirror = call.getBool("mirror") ?? false
    var cropRect: CGRect?
    if let cropObj = call.getObject("crop"),
       let cx = cropObj["x"] as? Double,
       let cy = cropObj["y"] as? Double,
       let cw = cropObj["width"] as? Double,
       let ch = cropObj["height"] as? Double,
       cw > 0.001, ch > 0.001 {
      cropRect = CGRect(x: cx, y: cy, width: cw, height: ch)
    }

    sessionQueue.async { [weak self] in
      guard let self, let photoOutput = self.photoOutput, self.captureSession?.isRunning == true else {
        call.reject("CAMERA_UNAVAILABLE")
        return
      }
      if self.pendingPhotoCall != nil {
        call.reject("CAPTURE_BUSY")
        return
      }

      self.pendingPhotoCall = call
      self.pendingPhotoID = nil
      self.pendingPhotoProcessing = false
      self.sessionQueue.asyncAfter(deadline: .now() + 30) { [weak self] in
        guard let self, self.pendingPhotoCall === call else { return }
        self.cancelPendingCapture(reason: "CAPTURE_TIMEOUT")
      }
      self.pendingMaxEdge = maxEdge
      self.pendingQuality = quality
      self.pendingCropRect = cropRect
      self.pendingMirror = mirror
      self.pendingRotation = self.currentCaptureRotationDegrees()
      self.pendingScreenFlashFired = false
      self.pendingLockedFlashExposure = false

      let wantsFlash = flashMode == "on"
      if self.isFrontCamera && wantsFlash {
        if photoOutput.supportedFlashModes.contains(.on) {
          self.pendingScreenFlashFired = false
          self.fireNativePhotoOutput(photoOutput: photoOutput, flashMode: "on")
          return
        }
        let overlayColor = self.computeTrueToneFlashColor()
        DispatchQueue.main.async {
          self.presentRetinaFlashOverlay(color: overlayColor) { illuminated in
            self.sessionQueue.async {
              guard self.pendingPhotoCall === call else { return }
              self.pendingScreenFlashFired = illuminated
              self.waitForFrontFlashExposureAndFire(call: call, photoOutput: photoOutput, startedAt: CACurrentMediaTime(), settledCount: 0)
            }
          }
        }
        return
      }

      self.fireNativePhotoOutput(photoOutput: photoOutput, flashMode: self.isFrontCamera ? "off" : flashMode)
    }
  }

  private func computeTrueToneFlashColor() -> UIColor {
    var kelvin: Float = 4800
    if let device = currentDevice {
      let gains = device.deviceWhiteBalanceGains
      let maxGain = max(1.0, device.maxWhiteBalanceGain)
      let safeGains = AVCaptureDevice.WhiteBalanceGains(
        redGain: max(1.0, min(maxGain, gains.redGain)),
        greenGain: max(1.0, min(maxGain, gains.greenGain)),
        blueGain: max(1.0, min(maxGain, gains.blueGain))
      )
      let tt = device.temperatureAndTintValues(for: safeGains)
      if tt.temperature.isFinite {
        kelvin = max(2800, min(6500, tt.temperature))
      }
    }
    let r: CGFloat
    let g: CGFloat
    let b: CGFloat
    if kelvin <= 4500 {
      let t = CGFloat((kelvin - 2800) / (4500 - 2800))
      r = 1.00
      g = 0.86 + (0.95 - 0.86) * t
      b = 0.70 + (0.88 - 0.70) * t
    } else {
      let t = CGFloat((kelvin - 4500) / (6500 - 4500))
      r = 1.00 + (0.96 - 1.00) * t
      g = 0.95 + (0.98 - 0.95) * t
      b = 0.88 + (1.00 - 0.88) * t
    }
    let rb = r + (1.0 - r) * 0.6
    let gb = g + (1.0 - g) * 0.6
    let bb = b + (1.0 - b) * 0.6
    return UIColor(red: rb, green: gb, blue: bb, alpha: 1.0)
  }

  private func waitForFrontFlashExposureAndFire(
    call: CAPPluginCall,
    photoOutput: AVCapturePhotoOutput,
    startedAt: CFTimeInterval,
    settledCount: Int
  ) {
    guard pendingPhotoCall === call else { return }
    let elapsed = CACurrentMediaTime() - startedAt
    let isAdjusting = currentDevice?.isAdjustingExposure ?? false
    let nextSettled = (elapsed >= 0.35 && !isAdjusting) ? (settledCount + 1) : 0
    if (elapsed >= 0.35 && nextSettled >= 2) || elapsed >= 1.0 {
      if let device = currentDevice {
        do {
          try device.lockForConfiguration()
          priorFlashExposureMode = device.exposureMode
          priorFlashWhiteBalanceMode = device.whiteBalanceMode
          if device.isExposureModeSupported(.locked) {
            device.exposureMode = .locked
          }
          if device.isWhiteBalanceModeSupported(.locked) {
            device.whiteBalanceMode = .locked
          }
          device.unlockForConfiguration()
          pendingLockedFlashExposure = true
        } catch {
          // Proceed without AE/AWB lock if configuration lock fails.
        }
      }
      fireNativePhotoOutput(photoOutput: photoOutput, flashMode: "off")
      return
    }
    sessionQueue.asyncAfter(deadline: .now() + 0.03) { [weak self] in
      self?.waitForFrontFlashExposureAndFire(call: call, photoOutput: photoOutput, startedAt: startedAt, settledCount: nextSettled)
    }
  }

  private func restoreContinuousExposureIfNeeded() {
    guard pendingLockedFlashExposure else { return }
    pendingLockedFlashExposure = false
    guard let device = currentDevice else {
      priorFlashExposureMode = nil
      priorFlashWhiteBalanceMode = nil
      return
    }
    do {
      try device.lockForConfiguration()
      if let prior = priorFlashExposureMode, device.isExposureModeSupported(prior) {
        device.exposureMode = prior
      } else if device.isExposureModeSupported(.continuousAutoExposure) {
        device.exposureMode = .continuousAutoExposure
      }
      if let prior = priorFlashWhiteBalanceMode, device.isWhiteBalanceModeSupported(prior) {
        device.whiteBalanceMode = prior
      } else if device.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance) {
        device.whiteBalanceMode = .continuousAutoWhiteBalance
      }
      device.unlockForConfiguration()
    } catch {
      // Best-effort restore.
    }
    priorFlashExposureMode = nil
    priorFlashWhiteBalanceMode = nil
  }

  private func fireNativePhotoOutput(photoOutput: AVCapturePhotoOutput, flashMode: String) {
    let settings: AVCapturePhotoSettings
    let isRaw: Bool
    if wantsRawCapture,
       let fmt = rawPixelFormat,
       photoOutput.availableRawPhotoPixelFormatTypes.contains(fmt) {
      settings = AVCapturePhotoSettings(rawPixelFormatType: fmt)
      isRaw = true
      if AVCapturePhotoOutput.isAppleProRAWPixelFormat(fmt) {
        settings.photoQualityPrioritization = .quality
      }
    } else {
      settings = AVCapturePhotoSettings()
      isRaw = false
      settings.photoQualityPrioritization = .quality
    }
    pendingWasRawCapture = isRaw
    if #available(iOS 16.0, *) {
      settings.maxPhotoDimensions = photoOutput.maxPhotoDimensions
    } else if !isRaw {
      settings.isHighResolutionPhotoEnabled = true
    }
    let desired: AVCaptureDevice.FlashMode = flashMode == "on" ? .on : flashMode == "auto" ? .auto : .off
    if photoOutput.supportedFlashModes.contains(desired) {
      settings.flashMode = desired
    } else if photoOutput.supportedFlashModes.contains(.off) {
      settings.flashMode = .off
    }
    if !isRaw && !isFrontCamera && (desired == .on || desired == .auto) && photoOutput.isAutoRedEyeReductionSupported {
      settings.isAutoRedEyeReductionEnabled = true
    }
    if let conn = photoOutput.connection(with: .video) {
      if #available(iOS 17.0, *) {
        if conn.isVideoRotationAngleSupported(90) { conn.videoRotationAngle = 90 }
      } else {
        if conn.isVideoOrientationSupported { conn.videoOrientation = .portrait }
      }
      if conn.isVideoMirroringSupported {
        conn.automaticallyAdjustsVideoMirroring = false
        conn.isVideoMirrored = false
      }
    }
    pendingPhotoID = settings.uniqueID
    photoOutput.capturePhoto(with: settings, delegate: self)
  }

  private func configureAndStartSession(facing: String, wantsRaw: Bool, call: CAPPluginCall) {
    cancelPendingCapture(reason: "CAMERA_RECONFIGURED")
    abortActiveVideoRecordingOnSessionQueue()
    isFocusExposureLocked = false
    captureSession?.stopRunning()
    CameraFrameBufferStore.shared.resetFrames()

    let isFront = facing == "user"
    guard let device = selectCameraDevice(front: isFront) else {
      call.reject("CAMERA_UNAVAILABLE")
      return
    }

    let session = AVCaptureSession()
    session.beginConfiguration()
    session.sessionPreset = .photo

    do {
      let input = try AVCaptureDeviceInput(device: device)
      guard session.canAddInput(input) else {
        session.commitConfiguration()
        call.reject("CAMERA_UNAVAILABLE")
        return
      }
      session.addInput(input)

      let vOut = AVCaptureVideoDataOutput()
      vOut.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
      vOut.alwaysDiscardsLateVideoFrames = true
      vOut.setSampleBufferDelegate(self, queue: sessionQueue)
      guard session.canAddOutput(vOut) else {
        session.commitConfiguration()
        call.reject("CAMERA_UNAVAILABLE")
        return
      }
      session.addOutput(vOut)

      if let conn = vOut.connection(with: .video) {
        if #available(iOS 17.0, *) {
          if conn.isVideoRotationAngleSupported(90) { conn.videoRotationAngle = 90 }
        } else {
          if conn.isVideoOrientationSupported { conn.videoOrientation = .portrait }
        }
        if conn.isVideoMirroringSupported {
          conn.automaticallyAdjustsVideoMirroring = false
          conn.isVideoMirrored = false
        }
      }

      let pOut = AVCapturePhotoOutput()
      guard session.canAddOutput(pOut) else {
        session.commitConfiguration()
        call.reject("CAMERA_UNAVAILABLE")
        return
      }
      session.addOutput(pOut)
      pOut.maxPhotoQualityPrioritization = .quality
      if wantsRaw && pOut.isAppleProRAWSupported {
        pOut.isAppleProRAWEnabled = true
      }
      var photoPortraitW = 0
      var photoPortraitH = 0
      if #available(iOS 16.0, *) {
        let supported = device.activeFormat.supportedMaxPhotoDimensions
        let capped = supported
          .filter { Int64($0.width) * Int64($0.height) <= 12_600_000 }
          .max { Int64($0.width) * Int64($0.height) < Int64($1.width) * Int64($1.height) }
        if let best = capped ?? supported.min(by: { Int64($0.width) * Int64($0.height) < Int64($1.width) * Int64($1.height) }) {
          pOut.maxPhotoDimensions = best
          photoPortraitW = min(Int(best.width), Int(best.height))
          photoPortraitH = max(Int(best.width), Int(best.height))
        }
      } else {
        pOut.isHighResolutionCaptureEnabled = true
        let hiDims = device.activeFormat.highResolutionStillImageDimensions
        if hiDims.width > 0 && hiDims.height > 0 {
          photoPortraitW = min(Int(hiDims.width), Int(hiDims.height))
          photoPortraitH = max(Int(hiDims.width), Int(hiDims.height))
        }
      }
      if #available(iOS 17.0, *) {
        if pOut.isZeroShutterLagSupported {
          pOut.isZeroShutterLagEnabled = true
        }
        if pOut.isResponsiveCaptureSupported {
          pOut.isResponsiveCaptureEnabled = true
        }
      }
      session.commitConfiguration()

      let hasUltraWide = !isFront && (device.deviceType == .builtInTripleCamera || device.deviceType == .builtInDualWideCamera)
      let wideBase: CGFloat = hasUltraWide
        ? CGFloat(device.virtualDeviceSwitchOverVideoZoomFactors.first?.doubleValue ?? 2.0)
        : 1.0

      try device.lockForConfiguration()
      let clampedWide = min(device.maxAvailableVideoZoomFactor, max(device.minAvailableVideoZoomFactor, wideBase))
      device.videoZoomFactor = clampedWide
      if device.isFocusModeSupported(.continuousAutoFocus) {
        device.focusMode = .continuousAutoFocus
      }
      if device.isExposureModeSupported(.continuousAutoExposure) {
        device.exposureMode = .continuousAutoExposure
      }
      if device.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance) {
        device.whiteBalanceMode = .continuousAutoWhiteBalance
      }
      if device.isLowLightBoostSupported {
        device.automaticallyEnablesLowLightBoostWhenAvailable = true
      }
      device.unlockForConfiguration()

      self.captureSession = session
      self.videoInput = input
      self.videoOutput = vOut
      self.photoOutput = pOut
      self.currentDevice = device
      self.isFrontCamera = isFront
      self.baseWideZoomFactor = wideBase
      self.uiZoomFactor = 1.0

      self.startMotionTracking()
      session.startRunning()

      let maxUiZoom = min(5.0, Double(device.maxAvailableVideoZoomFactor / max(wideBase, 0.01)))
      let dims = CMVideoFormatDescriptionGetDimensions(device.activeFormat.formatDescription)
      let portraitW = min(Int(dims.width), Int(dims.height))
      let portraitH = max(Int(dims.width), Int(dims.height))
      if photoPortraitW <= 0 || photoPortraitH <= 0 {
        photoPortraitW = portraitW
        photoPortraitH = portraitH
      }
      let availableRaw = pOut.availableRawPhotoPixelFormatTypes
      let proRawFmt = availableRaw.first { AVCapturePhotoOutput.isAppleProRAWPixelFormat($0) }
      let bayerFmt = availableRaw.first { AVCapturePhotoOutput.isBayerRAWPixelFormat($0) }
      let chosenRawFmt = wantsRaw ? (proRawFmt ?? bayerFmt) : nil
      self.wantsRawCapture = wantsRaw && chosenRawFmt != nil
      self.rawPixelFormat = chosenRawFmt
      let rawAvailable = pOut.isAppleProRAWSupported || proRawFmt != nil || bayerFmt != nil

      call.resolve([
        "ultraWideAvailable": hasUltraWide,
        "maxZoom": maxUiZoom,
        "hasFlash": device.hasFlash || isFront,
        "hasTorch": device.hasTorch,
        "frontCamera": isFront,
        "width": portraitW,
        "height": portraitH,
        "photoWidth": photoPortraitW,
        "photoHeight": photoPortraitH,
        "rawAvailable": rawAvailable,
        "lowLightBoostSupported": device.isLowLightBoostSupported,
        "continuousFocusSupported": device.isFocusModeSupported(.continuousAutoFocus),
        "continuousExposureSupported": device.isExposureModeSupported(.continuousAutoExposure),
        "continuousWhiteBalanceSupported": device.isWhiteBalanceModeSupported(.continuousAutoWhiteBalance),
      ])
    } catch {
      session.commitConfiguration()
      call.reject("CAMERA_UNAVAILABLE")
    }
  }

  private func selectCameraDevice(front: Bool) -> AVCaptureDevice? {
    if front {
      let frontTypes: [AVCaptureDevice.DeviceType] = [
        .builtInTrueDepthCamera,
        .builtInWideAngleCamera,
      ]
      let discovery = AVCaptureDevice.DiscoverySession(deviceTypes: frontTypes, mediaType: .video, position: .front)
      return discovery.devices.first ?? AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front)
    }
    let types: [AVCaptureDevice.DeviceType] = [
      .builtInTripleCamera,
      .builtInDualWideCamera,
      .builtInDualCamera,
      .builtInWideAngleCamera,
    ]
    let discovery = AVCaptureDevice.DiscoverySession(deviceTypes: types, mediaType: .video, position: .back)
    return discovery.devices.first
  }

  func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
    if output is AVCaptureAudioDataOutput {
      recordingStateLock.lock()
      let active = isRecordingActive
      recordingStateLock.unlock()
      guard active else { return }
      writerQueue.async { [weak self] in
        self?.appendAudioSampleBufferOnWriterQueue(sampleBuffer)
      }
      return
    }

    recordingStateLock.lock()
    let shouldWriteVideo = isRecordingActive && !videoFrameWriteInFlight
    if shouldWriteVideo {
      videoFrameWriteInFlight = true
    }
    recordingStateLock.unlock()

    if shouldWriteVideo {
      if let pb = CMSampleBufferGetImageBuffer(sampleBuffer) {
        let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        writerQueue.async { [weak self] in
          guard let self else { return }
          defer {
            self.recordingStateLock.lock()
            self.videoFrameWriteInFlight = false
            self.recordingStateLock.unlock()
          }
          self.appendVideoPixelBufferOnWriterQueue(pb, pts: pts)
        }
      } else {
        recordingStateLock.lock()
        videoFrameWriteInFlight = false
        recordingStateLock.unlock()
      }
    }

    previewLock.lock()
    let layer = previewLayer
    let pixelSize = previewPixelSize
    let mirror = previewMirror
    let zoom = previewZoom
    let cubeData = previewCube
    let vignette = previewVignette
    let halation = previewHalation
    let bloom = previewBloom
    let grain = previewGrain
    let gateWeave = previewGateWeave
    let shutterFlicker = previewShutterFlicker
    previewFrameCounter &+= 1
    let frameIdx = previewFrameCounter
    previewLock.unlock()

    if let layer, pixelSize.width > 1, pixelSize.height > 1 {
      guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer),
            let metalQueue = self.metalQueue,
            let metalCIContext = self.metalCIContext else { return }
      let W = pixelSize.width
      let H = pixelSize.height
      let targetBounds = CGRect(x: 0, y: 0, width: W, height: H)

      var img = CIImage(cvPixelBuffer: pixelBuffer)
      let iw = img.extent.width
      let ih = img.extent.height
      guard iw > 1, ih > 1 else { return }

      if img.extent.origin != .zero {
        img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
      }
      let s = max(W / iw, H / ih) * max(1.0, zoom)
      let scaledW = iw * s
      let scaledH = ih * s
      let tx = (W - scaledW) * 0.5
      let ty = (H - scaledH) * 0.5
      img = img.transformed(by: CGAffineTransform(scaleX: s, y: s).concatenating(CGAffineTransform(translationX: tx, y: ty)))
      img = img.cropped(to: targetBounds)

      if mirror {
        img = img.transformed(by: CGAffineTransform(scaleX: -1, y: 1).translatedBy(x: -W, y: 0))
      }

      if gateWeave {
        let t = Double(frameIdx)
        let dx = CGFloat(sin(t * 0.73) * 0.8 + cos(t * 1.91) * 0.45)
        let dy = CGFloat(cos(t * 0.61) * 0.8 + sin(t * 1.47) * 0.45)
        img = img.clampedToExtent()
          .transformed(by: CGAffineTransform(translationX: dx, y: dy))
          .cropped(to: targetBounds)
      }

      if shutterFlicker, let expFilter = CIFilter(name: "CIExposureAdjust") {
        let t = Double(frameIdx)
        let ev = (sin(t * 2.37) * 0.6 + cos(t * 5.13) * 0.4) * 0.022
        expFilter.setValue(img, forKey: kCIInputImageKey)
        expFilter.setValue(ev, forKey: "inputEV")
        if let out = expFilter.outputImage {
          img = out.cropped(to: targetBounds)
        }
      }

      let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
      if let cubeData, let cubeFilter = CIFilter(name: "CIColorCubeWithColorSpace") {
        cubeFilter.setValue(img, forKey: kCIInputImageKey)
        cubeFilter.setValue(33, forKey: "inputCubeDimension")
        cubeFilter.setValue(cubeData, forKey: "inputCubeData")
        cubeFilter.setValue(colorSpace, forKey: "inputColorSpace")
        if let out = cubeFilter.outputImage {
          img = out
        }
      }

      if halation > 0.01 {
        let smallBounds = CGRect(x: 0, y: 0, width: max(1, W * 0.25), height: max(1, H * 0.25))
        let quarter = img
          .transformed(by: CGAffineTransform(scaleX: 0.25, y: 0.25))
          .cropped(to: smallBounds)
        let hs = CGFloat(min(1.0, halation) * 0.55)
        if let mat = CIFilter(name: "CIColorMatrix"),
           let clamp = CIFilter(name: "CIColorClamp"),
           let blur = CIFilter(name: "CIGaussianBlur"),
           let add = CIFilter(name: "CIAdditionCompositing") {
          mat.setValue(quarter, forKey: kCIInputImageKey)
          mat.setValue(CIVector(x: 2.8 * hs, y: 0.5 * hs, z: 0.0, w: 0.0), forKey: "inputRVector")
          mat.setValue(CIVector(x: 0.7 * hs, y: 0.35 * hs, z: 0.0, w: 0.0), forKey: "inputGVector")
          mat.setValue(CIVector(x: 0.12 * hs, y: 0.05 * hs, z: 0.0, w: 0.0), forKey: "inputBVector")
          mat.setValue(CIVector(x: 0.0, y: 0.0, z: 0.0, w: 1.0), forKey: "inputAVector")
          mat.setValue(CIVector(x: -2.35 * hs, y: -0.78 * hs, z: -0.14 * hs, w: 0.0), forKey: "inputBiasVector")
          if let hi = mat.outputImage {
            clamp.setValue(hi, forKey: kCIInputImageKey)
            clamp.setValue(CIVector(x: 0, y: 0, z: 0, w: 0), forKey: "inputMinComponents")
            clamp.setValue(CIVector(x: 1, y: 1, z: 1, w: 1), forKey: "inputMaxComponents")
            if let clamped = clamp.outputImage {
              blur.setValue(clamped.clampedToExtent(), forKey: kCIInputImageKey)
              blur.setValue(6.0, forKey: kCIInputRadiusKey)
              if let blurred = blur.outputImage {
                let halo = blurred
                  .cropped(to: smallBounds)
                  .transformed(by: CGAffineTransform(scaleX: 4.0, y: 4.0))
                  .cropped(to: targetBounds)
                add.setValue(halo, forKey: kCIInputImageKey)
                add.setValue(img, forKey: kCIInputBackgroundImageKey)
                if let out = add.outputImage {
                  img = out.cropped(to: targetBounds)
                }
              }
            }
          }
        }
      }

      if bloom > 0.01 {
        let smallBounds = CGRect(x: 0, y: 0, width: max(1, W * 0.125), height: max(1, H * 0.125))
        let eighth = img
          .transformed(by: CGAffineTransform(scaleX: 0.125, y: 0.125))
          .cropped(to: smallBounds)
        let bs = CGFloat(min(1.0, bloom) * 0.42)
        if let mat = CIFilter(name: "CIColorMatrix"),
           let clamp = CIFilter(name: "CIColorClamp"),
           let blur = CIFilter(name: "CIGaussianBlur"),
           let screen = CIFilter(name: "CIScreenBlendMode") {
          mat.setValue(eighth, forKey: kCIInputImageKey)
          mat.setValue(CIVector(x: 1.8 * bs, y: 0.0, z: 0.0, w: 0.0), forKey: "inputRVector")
          mat.setValue(CIVector(x: 0.0, y: 1.8 * bs, z: 0.0, w: 0.0), forKey: "inputGVector")
          mat.setValue(CIVector(x: 0.0, y: 0.0, z: 1.8 * bs, w: 0.0), forKey: "inputBVector")
          mat.setValue(CIVector(x: 0.0, y: 0.0, z: 0.0, w: 1.0), forKey: "inputAVector")
          mat.setValue(CIVector(x: -1.12 * bs, y: -1.12 * bs, z: -1.12 * bs, w: 0.0), forKey: "inputBiasVector")
          if let hi = mat.outputImage {
            clamp.setValue(hi, forKey: kCIInputImageKey)
            clamp.setValue(CIVector(x: 0, y: 0, z: 0, w: 0), forKey: "inputMinComponents")
            clamp.setValue(CIVector(x: 1, y: 1, z: 1, w: 1), forKey: "inputMaxComponents")
            if let clamped = clamp.outputImage {
              blur.setValue(clamped.clampedToExtent(), forKey: kCIInputImageKey)
              blur.setValue(5.0, forKey: kCIInputRadiusKey)
              if let blurred = blur.outputImage {
                let glow = blurred
                  .cropped(to: smallBounds)
                  .transformed(by: CGAffineTransform(scaleX: 8.0, y: 8.0))
                  .cropped(to: targetBounds)
                screen.setValue(glow, forKey: kCIInputImageKey)
                screen.setValue(img, forKey: kCIInputBackgroundImageKey)
                if let out = screen.outputImage {
                  img = out.cropped(to: targetBounds)
                }
              }
            }
          }
        }
      }

      if vignette > 0.001, let vigFilter = CIFilter(name: "CIVignette") {
        vigFilter.setValue(img, forKey: kCIInputImageKey)
        vigFilter.setValue(vignette * 0.9, forKey: kCIInputIntensityKey)
        vigFilter.setValue(1.6, forKey: kCIInputRadiusKey)
        if let out = vigFilter.outputImage {
          img = out.cropped(to: targetBounds)
        }
      }

      if grain > 0.01,
         let noise = CIFilter(name: "CIRandomGenerator")?.outputImage,
         let mat = CIFilter(name: "CIColorMatrix"),
         let softLight = CIFilter(name: "CISoftLightBlendMode") {
        let ox = CGFloat((frameIdx &* 397) % 4096)
        let oy = CGFloat((frameIdx &* 613) % 4096)
        let translated = noise
          .transformed(by: CGAffineTransform(translationX: -ox, y: -oy))
          .cropped(to: targetBounds)
        let alpha = CGFloat(min(0.28, grain * 0.24))
        let c = alpha / 3.0
        mat.setValue(translated, forKey: kCIInputImageKey)
        mat.setValue(CIVector(x: c, y: c, z: c, w: 0), forKey: "inputRVector")
        mat.setValue(CIVector(x: c, y: c, z: c, w: 0), forKey: "inputGVector")
        mat.setValue(CIVector(x: c, y: c, z: c, w: 0), forKey: "inputBVector")
        mat.setValue(CIVector(x: 0, y: 0, z: 0, w: 0), forKey: "inputAVector")
        mat.setValue(CIVector(x: 0, y: 0, z: 0, w: alpha), forKey: "inputBiasVector")
        if let grainImg = mat.outputImage {
          softLight.setValue(grainImg, forKey: kCIInputImageKey)
          softLight.setValue(img, forKey: kCIInputBackgroundImageKey)
          if let out = softLight.outputImage {
            img = out.cropped(to: targetBounds)
          }
        }
      }

      guard let drawable = layer.nextDrawable(),
            let cb = metalQueue.makeCommandBuffer() else { return }
      metalCIContext.render(
        img,
        to: drawable.texture,
        commandBuffer: cb,
        bounds: targetBounds,
        colorSpace: colorSpace
      )
      cb.present(drawable)
      cb.commit()
      return
    }

    let now = CACurrentMediaTime()
    if now - lastEncodedTime < (1.0 / 30.0) { return }
    guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
    lastEncodedTime = now

    var ciImage = CIImage(cvPixelBuffer: pixelBuffer)
    let w = ciImage.extent.width
    let h = ciImage.extent.height
    let maxDim = max(w, h)
    if maxDim > 1600 {
      let scale = 1600.0 / maxDim
      ciImage = ciImage.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
    }
    let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
    guard let jpeg = ciContext.jpegRepresentation(
      of: ciImage,
      colorSpace: colorSpace,
      options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.80]
    ) else { return }

    CameraFrameBufferStore.shared.updateFrame(
      jpeg: jpeg,
      width: Int(ciImage.extent.width),
      height: Int(ciImage.extent.height),
      zoom: Double(uiZoomFactor),
      front: isFrontCamera
    )
  }

  // All pending capture ownership is managed on sessionQueue. The photo ID
  // prevents an old delegate callback from completing a newer request.
  private func cancelPendingCapture(reason: String) {
    restoreContinuousExposureIfNeeded()
    let call = pendingPhotoCall
    pendingPhotoCall = nil
    pendingPhotoID = nil
    pendingPhotoProcessing = false
    pendingCropRect = nil
    pendingMirror = false
    pendingRotation = 0
    pendingWasRawCapture = false
    pendingScreenFlashFired = false
    DispatchQueue.main.async { self.dismissRetinaFlashOverlay() }
    call?.reject(reason)
  }

  private func finishCapture(_ call: CAPPluginCall, payload: [String: Any]? = nil, error: String? = nil) {
    sessionQueue.async { [weak self] in
      guard let self, self.pendingPhotoCall === call else { return }
      self.pendingPhotoCall = nil
      self.pendingPhotoID = nil
      self.pendingPhotoProcessing = false
      self.pendingCropRect = nil
      self.pendingMirror = false
      self.pendingRotation = 0
      self.pendingWasRawCapture = false
      self.pendingScreenFlashFired = false
      if let error {
        call.reject(error)
      } else if let payload {
        call.resolve(payload)
      } else {
        call.reject("CAPTURE_FAILED")
      }
    }
  }

  func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
    sessionQueue.async { [weak self] in
      guard let self, let call = self.pendingPhotoCall,
            self.pendingPhotoID == photo.resolvedSettings.uniqueID,
            !self.pendingPhotoProcessing else { return }
      self.pendingPhotoProcessing = true
      DispatchQueue.main.async {
        self.dismissRetinaFlashOverlay()
      }
      self.restoreContinuousExposureIfNeeded()
      let flashFired = self.pendingScreenFlashFired || photo.resolvedSettings.isFlashEnabled
      let frontCam = self.isFrontCamera
      let crop = self.pendingCropRect
      let mirror = self.pendingMirror
      let rotation = self.pendingRotation
      let maxEdge = self.pendingMaxEdge
      let quality = self.pendingQuality
      let wasRaw = self.pendingWasRawCapture || photo.isRawPhoto

      if let error {
        self.finishCapture(call, error: error.localizedDescription)
        return
      }
      guard let rawData = photo.fileDataRepresentation() else {
        self.finishCapture(call, error: "Couldn’t decode captured photo.")
        return
      }

      self.processingQueue.async { [weak self] in
        guard let self else { return }
        let decodedImg: CIImage?
        if wasRaw {
          if let rawFilter = CIRAWFilter(imageData: rawData, identifierHint: "com.adobe.raw-image") {
            rawFilter.boostAmount = 0.3
            rawFilter.sharpnessAmount = 0.15
            rawFilter.luminanceNoiseReductionAmount = 0.35
            rawFilter.colorNoiseReductionAmount = 0.6
            rawFilter.isLensCorrectionEnabled = true
            rawFilter.extendedDynamicRangeAmount = 0.0
            if rawFilter.isLocalToneMapSupported {
              rawFilter.localToneMapAmount = 0.0
            }
            decodedImg = rawFilter.outputImage
          } else {
            decodedImg = CIImage(data: rawData, options: [.applyOrientationProperty: true])
          }
        } else {
          decodedImg = CIImage(data: rawData, options: [.applyOrientationProperty: true])
        }
        guard var img = decodedImg else {
          self.finishCapture(call, error: "Couldn’t decode captured photo.")
          return
        }
        if let c = crop, c.width > 0.001, c.height > 0.001 {
          let e = img.extent
          let cx = max(0.0, min(1.0, c.origin.x))
          let cy = max(0.0, min(1.0, c.origin.y))
          let cw = max(0.001, min(1.0 - cx, c.size.width))
          let ch = max(0.001, min(1.0 - cy, c.size.height))
          let rect = CGRect(
            x: e.minX + cx * e.width,
            y: e.minY + (1.0 - cy - ch) * e.height,
            width: cw * e.width,
            height: ch * e.height
          ).integral.intersection(e)
          if !rect.isEmpty {
            img = img.cropped(to: rect)
          }
        }
        if rotation != 0 {
          img = img.transformed(by: CGAffineTransform(rotationAngle: CGFloat(rotation) * .pi / 180.0))
        }
        if mirror {
          img = img.transformed(by: CGAffineTransform(scaleX: -1, y: 1))
        }
        img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
        let preScaleImg = img

        let longest = max(img.extent.width, img.extent.height)
        if maxEdge > 0 && longest > maxEdge {
          let scale = maxEdge / longest
          if let lanczos = CIFilter(name: "CILanczosScaleTransform") {
            lanczos.setValue(img, forKey: kCIInputImageKey)
            lanczos.setValue(scale, forKey: kCIInputScaleKey)
            lanczos.setValue(1.0, forKey: kCIInputAspectRatioKey)
            if let scaled = lanczos.outputImage {
              img = scaled.transformed(by: CGAffineTransform(translationX: -scaled.extent.minX, y: -scaled.extent.minY))
            }
          } else {
            img = img.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
            img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
          }
        }

        let outW = Int(round(img.extent.width))
        let outH = Int(round(img.extent.height))
        let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
        guard let jpeg = self.ciContext.jpegRepresentation(
          of: img,
          colorSpace: colorSpace,
          options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): quality]
        ) else {
          self.finishCapture(call, error: "Couldn’t encode captured photo.")
          return
        }
        let photoId = CameraFrameBufferStore.shared.storePhoto(data: jpeg)
        var payload: [String: Any] = [
          "photoUrl": "trouvaille-cam://photo/\(photoId)",
          "width": outW,
          "height": outH,
          "flashFired": flashFired,
          "frontCamera": frontCam,
          "rotation": rotation,
        ]
        if let seg = self.generateSubjectMask(for: preScaleImg, outputWidth: outW, outputHeight: outH) {
          let maskId = CameraFrameBufferStore.shared.storePhoto(data: seg.jpeg)
          payload["maskUrl"] = "trouvaille-cam://photo/\(maskId)"
          payload["faceCount"] = seg.faceCount
        }
        self.finishCapture(call, payload: payload)
      }
    }
  }

  @objc func segmentImage(_ call: CAPPluginCall) {
    let rawInput = call.getString("base64Jpeg") ?? ""
    if rawInput.isEmpty {
      call.resolve(["faceCount": 0])
      return
    }
    processingQueue.async { [weak self] in
      guard let self else {
        call.resolve(["faceCount": 0])
        return
      }
      let base64Payload: String
      if let commaIdx = rawInput.firstIndex(of: ",") {
        base64Payload = String(rawInput[rawInput.index(after: commaIdx)...])
      } else {
        base64Payload = rawInput
      }
      guard let data = Data(base64Encoded: base64Payload, options: .ignoreUnknownCharacters),
            let img = CIImage(data: data, options: [.applyOrientationProperty: true]) else {
        call.resolve(["faceCount": 0])
        return
      }
      let normalized = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
      let outW = max(64, Int(round(normalized.extent.width)))
      let outH = max(64, Int(round(normalized.extent.height)))
      if let seg = self.generateSubjectMask(for: normalized, outputWidth: outW, outputHeight: outH) {
        call.resolve([
          "maskBase64": "data:image/jpeg;base64,\(seg.jpeg.base64EncodedString())",
          "faceCount": seg.faceCount,
        ])
      } else {
        call.resolve(["faceCount": 0])
      }
    }
  }

  private func generateSubjectMask(for img: CIImage, outputWidth: Int, outputHeight: Int) -> (jpeg: Data, faceCount: Int)? {
    do {
      let srcW = img.extent.width
      let srcH = img.extent.height
      guard srcW > 16, srcH > 16 else { return nil }
      let maxDim = max(srcW, srcH)
      let segInput: CIImage
      if maxDim > 768 {
        let s = 768.0 / maxDim
        let scaled = img.transformed(by: CGAffineTransform(scaleX: s, y: s))
        segInput = scaled.transformed(by: CGAffineTransform(translationX: -scaled.extent.minX, y: -scaled.extent.minY))
      } else {
        segInput = img
      }

      let segReq = VNGeneratePersonSegmentationRequest()
      segReq.qualityLevel = .balanced
      segReq.outputPixelFormat = kCVPixelFormatType_OneComponent8
      let faceReq = VNDetectFaceRectanglesRequest()
      let handler = VNImageRequestHandler(ciImage: segInput, options: [:])
      try handler.perform([segReq, faceReq])

      let faceCount = faceReq.results?.count ?? 0
      guard let maskBuffer = segReq.results?.first?.pixelBuffer else { return nil }
      var maskCI = CIImage(cvPixelBuffer: maskBuffer)

      // Check average coverage using CIAreaAverage so empty scenes skip mask storage
      var avgCoverage: Double = 0
      if let avgFilter = CIFilter(name: "CIAreaAverage") {
        avgFilter.setValue(maskCI, forKey: kCIInputImageKey)
        avgFilter.setValue(CIVector(cgRect: maskCI.extent), forKey: kCIInputExtentKey)
        if let avgImg = avgFilter.outputImage {
          var pixel = [UInt8](repeating: 0, count: 4)
          let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
          ciContext.render(
            avgImg,
            toBitmap: &pixel,
            rowBytes: 4,
            bounds: CGRect(x: 0, y: 0, width: 1, height: 1),
            format: .RGBA8,
            colorSpace: colorSpace
          )
          avgCoverage = Double(pixel[0]) / 255.0
        }
      }
      if avgCoverage < 0.01 && faceCount == 0 {
        return nil
      }

      let targetW = CGFloat(max(32, outputWidth / 4))
      let targetH = CGFloat(max(32, outputHeight / 4))
      let sx = targetW / max(1.0, maskCI.extent.width)
      let sy = targetH / max(1.0, maskCI.extent.height)
      maskCI = maskCI.transformed(by: CGAffineTransform(scaleX: sx, y: sy))
      maskCI = maskCI.transformed(by: CGAffineTransform(translationX: -maskCI.extent.minX, y: -maskCI.extent.minY))

      let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
      guard let jpeg = ciContext.jpegRepresentation(
        of: maskCI,
        colorSpace: colorSpace,
        options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.85]
      ) else {
        return nil
      }
      return (jpeg, faceCount)
    } catch {
      return nil
    }
  }

  private func presentRetinaFlashOverlay(color: UIColor, completion: @escaping (Bool) -> Void) {
    let window = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap { $0.windows }
      .first { $0.isKeyWindow }
    guard let window else {
      completion(false)
      return
    }
    if let screen = window.windowScene?.screen {
      previousBrightness = screen.brightness
      flashScreen = screen
      screen.brightness = 1.0
    }
    let overlay = UIView(frame: window.bounds)
    overlay.backgroundColor = color
    overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    window.addSubview(overlay)
    CATransaction.flush()
    screenFlashView = overlay
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.06) {
      completion(overlay.window != nil)
    }
  }

  private func dismissRetinaFlashOverlay() {
    screenFlashView?.removeFromSuperview()
    screenFlashView = nil
    if let prev = previousBrightness {
      flashScreen?.brightness = prev
      previousBrightness = nil
    }
    flashScreen = nil
  }

  @objc func saveImageToLibrary(_ call: CAPPluginCall) {
    guard let raw = call.getString("base64Jpeg"), !raw.isEmpty else {
      call.reject("Missing base64Jpeg", "INVALID_IMAGE")
      return
    }
    let payload: String
    if let comma = raw.firstIndex(of: ",") {
      payload = String(raw[raw.index(after: comma)...])
    } else {
      payload = raw
    }
    guard let data = Data(base64Encoded: payload, options: .ignoreUnknownCharacters), !data.isEmpty else {
      call.reject("Could not decode image data", "INVALID_IMAGE")
      return
    }

    let performSave = {
      PHPhotoLibrary.shared().performChanges({
        let request = PHAssetCreationRequest.forAsset()
        let options = PHAssetResourceCreationOptions()
        options.uniformTypeIdentifier = "public.jpeg"
        request.addResource(with: .photo, data: data, options: options)
      }) { success, error in
        if success {
          call.resolve(["saved": true])
        } else {
          call.reject(error?.localizedDescription ?? "Failed to save image to Photos", "SAVE_FAILED")
        }
      }
    }

    let handleStatus: (PHAuthorizationStatus) -> Void = { status in
      switch status {
      case .authorized, .limited:
        performSave()
      default:
        call.reject("Photos library add permission was denied", "PERMISSION_DENIED")
      }
    }

    if #available(iOS 14, *) {
      let current = PHPhotoLibrary.authorizationStatus(for: .addOnly)
      if current == .notDetermined {
        PHPhotoLibrary.requestAuthorization(for: .addOnly, handler: handleStatus)
      } else {
        handleStatus(current)
      }
    } else {
      let current = PHPhotoLibrary.authorizationStatus()
      if current == .notDetermined {
        PHPhotoLibrary.requestAuthorization(handleStatus)
      } else {
        handleStatus(current)
      }
    }
  }

  // MARK: - Native Stabilized Video Recording

  @objc func startVideoRecording(_ call: CAPPluginCall) {
    let rawFps = call.getInt("fps") ?? Int(call.getDouble("fps") ?? 24)
    let fps = trouvailleSnapCadenceFps(Double(rawFps))
    let withAudio = call.getBool("withAudio") ?? true
    let aspect = call.getString("aspect")
    let mirrored = call.getBool("mirrored") ?? false

    if withAudio {
      let audioStatus = AVCaptureDevice.authorizationStatus(for: .audio)
      if audioStatus == .notDetermined {
        AVCaptureDevice.requestAccess(for: .audio) { [weak self] granted in
          self?.sessionQueue.async {
            self?.beginVideoRecordingOnSessionQueue(
              fps: fps,
              withAudio: granted,
              aspect: aspect,
              mirrored: mirrored,
              call: call
            )
          }
        }
        return
      }
      let canRecordAudio = (audioStatus == .authorized)
      sessionQueue.async { [weak self] in
        self?.beginVideoRecordingOnSessionQueue(
          fps: fps,
          withAudio: canRecordAudio,
          aspect: aspect,
          mirrored: mirrored,
          call: call
        )
      }
    } else {
      sessionQueue.async { [weak self] in
        self?.beginVideoRecordingOnSessionQueue(
          fps: fps,
          withAudio: false,
          aspect: aspect,
          mirrored: mirrored,
          call: call
        )
      }
    }
  }

  private func beginVideoRecordingOnSessionQueue(
    fps: Int,
    withAudio: Bool,
    aspect: String?,
    mirrored: Bool,
    call: CAPPluginCall
  ) {
    guard let session = captureSession, session.isRunning, let device = currentDevice else {
      call.reject("CAMERA_UNAVAILABLE")
      return
    }

    recordingStateLock.lock()
    let alreadyRecording = isRecordingActive
    recordingStateLock.unlock()
    if alreadyRecording {
      call.reject("ALREADY_RECORDING")
      return
    }

    let dims = targetVideoDimensions(for: aspect)
    let targetW = max(2, (dims.width / 2) * 2)
    let targetH = max(2, (dims.height / 2) * 2)

    // Configure smooth autofocus and locked cadence FPS when supported by the sensor.
    var needsSoftwarePacing = false
    do {
      try device.lockForConfiguration()
      if device.isSmoothAutoFocusSupported {
        device.isSmoothAutoFocusEnabled = true
      }
      let targetFpsDouble = Double(fps)
      let supportsFps = device.activeFormat.videoSupportedFrameRateRanges.contains { range in
        targetFpsDouble >= range.minFrameRate - 0.01 && targetFpsDouble <= range.maxFrameRate + 0.01
      }
      if supportsFps {
        let frameDuration = CMTime(value: 1, timescale: CMTimeScale(fps))
        device.activeVideoMinFrameDuration = frameDuration
        device.activeVideoMaxFrameDuration = frameDuration
      } else {
        needsSoftwarePacing = true
      }
      device.unlockForConfiguration()
    } catch {
      needsSoftwarePacing = true
    }

    if let conn = videoOutput?.connection(with: .video), conn.isVideoStabilizationSupported {
      conn.preferredVideoStabilizationMode = .cinematic
      if conn.activeVideoStabilizationMode == .off {
        conn.preferredVideoStabilizationMode = .auto
      }
    }

    // Attach optional audio capture gracefully (never fail recording if audio setup fails).
    var actualHasAudio = false
    if withAudio {
      do {
        let audioSession = AVAudioSession.sharedInstance()
        try audioSession.setCategory(
          .playAndRecord,
          mode: .videoRecording,
          options: [.defaultToSpeaker, .allowBluetoothA2DP]
        )
        try audioSession.setActive(true)

        if let mic = AVCaptureDevice.default(for: .audio) {
          let aIn = try AVCaptureDeviceInput(device: mic)
          let aOut = AVCaptureAudioDataOutput()
          aOut.setSampleBufferDelegate(self, queue: audioQueue)
          session.beginConfiguration()
          if session.canAddInput(aIn) && session.canAddOutput(aOut) {
            session.addInput(aIn)
            session.addOutput(aOut)
            audioInput = aIn
            audioOutput = aOut
            actualHasAudio = true
          }
          session.commitConfiguration()
        }
      } catch {
        actualHasAudio = false
      }
    }

    let outputURL: URL
    do {
      let dir = try trouvailleDocumentsSubdir("videos")
      outputURL = dir.appendingPathComponent("\(UUID().uuidString.lowercased()).mp4")
      if FileManager.default.fileExists(atPath: outputURL.path) {
        try? FileManager.default.removeItem(at: outputURL)
      }
    } catch {
      restoreCameraAfterVideoRecordingOnSessionQueue()
      call.reject("STORAGE_UNAVAILABLE")
      return
    }

    let writer: AVAssetWriter
    do {
      writer = try AVAssetWriter(outputURL: outputURL, fileType: .mp4)
      writer.shouldOptimizeForNetworkUse = true
    } catch {
      restoreCameraAfterVideoRecordingOnSessionQueue()
      call.reject(error.localizedDescription, "WRITER_INIT_FAILED")
      return
    }

    let videoSettings: [String: Any] = [
      AVVideoCodecKey: AVVideoCodecType.h264,
      AVVideoWidthKey: targetW,
      AVVideoHeightKey: targetH,
      AVVideoCompressionPropertiesKey: [
        AVVideoAverageBitRateKey: 16_000_000,
        AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
        AVVideoMaxKeyFrameIntervalKey: fps,
      ],
    ]
    let vInput = AVAssetWriterInput(mediaType: .video, outputSettings: videoSettings)
    vInput.expectsMediaDataInRealTime = true

    let pixelAttrs: [String: Any] = [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
      kCVPixelBufferWidthKey as String: targetW,
      kCVPixelBufferHeightKey as String: targetH,
      kCVPixelBufferMetalCompatibilityKey as String: true,
    ]
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(
      assetWriterInput: vInput,
      sourcePixelBufferAttributes: pixelAttrs
    )

    guard writer.canAdd(vInput) else {
      restoreCameraAfterVideoRecordingOnSessionQueue()
      call.reject("VIDEO_WRITER_UNSUPPORTED")
      return
    }
    writer.add(vInput)

    var aInput: AVAssetWriterInput?
    if actualHasAudio {
      let audioSettings: [String: Any] = [
        AVFormatIDKey: kAudioFormatMPEG4AAC,
        AVNumberOfChannelsKey: 1,
        AVSampleRateKey: 48_000,
        AVEncoderBitRateKey: 128_000,
      ]
      let candidateAudio = AVAssetWriterInput(mediaType: .audio, outputSettings: audioSettings)
      candidateAudio.expectsMediaDataInRealTime = true
      if writer.canAdd(candidateAudio) {
        writer.add(candidateAudio)
        aInput = candidateAudio
      } else {
        actualHasAudio = false
      }
    }

    guard writer.startWriting() else {
      restoreCameraAfterVideoRecordingOnSessionQueue()
      call.reject(writer.error?.localizedDescription ?? "WRITER_START_FAILED")
      return
    }

    writerQueue.sync {
      self.assetWriter = writer
      self.videoWriterInput = vInput
      self.videoWriterAdaptor = adaptor
      self.audioWriterInput = aInput
      self.recordingOutputURL = outputURL
      self.recordingTargetWidth = targetW
      self.recordingTargetHeight = targetH
      self.recordingTargetFps = fps
      self.recordingMirrored = mirrored
      self.recordingHasAudio = actualHasAudio
      self.recordingNeedsSoftwarePacing = needsSoftwarePacing
      self.recordingSessionStarted = false
      self.recordingStartPTS = .invalid
      self.recordingWrittenFrames = 0
      self.recordingPosterDataUrl = nil
    }

    recordingStateLock.lock()
    videoFrameWriteInFlight = false
    isRecordingActive = true
    recordingStateLock.unlock()

    call.resolve(["started": true])
  }

  @objc func stopVideoRecording(_ call: CAPPluginCall) {
    sessionQueue.async { [weak self] in
      guard let self else {
        call.reject("CAMERA_UNAVAILABLE")
        return
      }
      self.recordingStateLock.lock()
      let wasRecording = self.isRecordingActive
      self.isRecordingActive = false
      self.recordingStateLock.unlock()

      guard wasRecording else {
        call.reject("NOT_RECORDING")
        return
      }

      self.restoreCameraAfterVideoRecordingOnSessionQueue()

      self.writerQueue.async { [weak self] in
        guard let self else {
          call.reject("CAMERA_UNAVAILABLE")
          return
        }
        guard let writer = self.assetWriter,
              let vInput = self.videoWriterInput,
              let outputURL = self.recordingOutputURL else {
          call.reject("NOT_RECORDING")
          return
        }

        let aInput = self.audioWriterInput
        let width = self.recordingTargetWidth
        let height = self.recordingTargetHeight
        let fps = self.recordingTargetFps
        let hasAudio = self.recordingHasAudio
        let sessionStarted = self.recordingSessionStarted
        let capturedPoster = self.recordingPosterDataUrl

        self.assetWriter = nil
        self.videoWriterInput = nil
        self.videoWriterAdaptor = nil
        self.audioWriterInput = nil
        self.recordingOutputURL = nil
        self.recordingSessionStarted = false
        self.recordingStartPTS = .invalid
        self.recordingWrittenFrames = 0
        self.recordingPosterDataUrl = nil

        if !sessionStarted {
          writer.cancelWriting()
          try? FileManager.default.removeItem(at: outputURL)
          call.reject("NO_FRAMES_RECORDED")
          return
        }

        vInput.markAsFinished()
        aInput?.markAsFinished()

        writer.finishWriting { [weak self] in
          guard let self else { return }
          if writer.status != .completed {
            try? FileManager.default.removeItem(at: outputURL)
            call.reject(writer.error?.localizedDescription ?? "VIDEO_WRITE_FAILED")
            return
          }

          self.processingQueue.async { [weak self] in
            guard let self else { return }
            let asset = AVURLAsset(url: outputURL)
            let rawDuration = CMTimeGetSeconds(asset.duration)
            let durationSec = rawDuration.isFinite && rawDuration > 0 ? rawDuration : 0.0
            let posterDataUrl = capturedPoster ?? self.generateVideoPosterDataUrl(for: outputURL) ?? ""
            let webPath = self.bridge?.portablePath(fromLocalURL: outputURL)?.absoluteString ?? outputURL.absoluteString
            call.resolve([
              "filePath": outputURL.path,
              "webPath": webPath,
              "posterDataUrl": posterDataUrl,
              "durationSec": durationSec,
              "width": width,
              "height": height,
              "fps": fps,
              "hasAudio": hasAudio,
            ])
          }
        }
      }
    }
  }

  private func abortActiveVideoRecordingOnSessionQueue() {
    recordingStateLock.lock()
    let wasRecording = isRecordingActive
    isRecordingActive = false
    videoFrameWriteInFlight = false
    recordingStateLock.unlock()

    guard wasRecording else { return }
    restoreCameraAfterVideoRecordingOnSessionQueue()

    writerQueue.async { [weak self] in
      guard let self else { return }
      self.assetWriter?.cancelWriting()
      if let url = self.recordingOutputURL {
        try? FileManager.default.removeItem(at: url)
      }
      self.assetWriter = nil
      self.videoWriterInput = nil
      self.videoWriterAdaptor = nil
      self.audioWriterInput = nil
      self.recordingOutputURL = nil
      self.recordingSessionStarted = false
      self.recordingStartPTS = .invalid
      self.recordingWrittenFrames = 0
      self.recordingPosterDataUrl = nil
    }
  }

  private func restoreCameraAfterVideoRecordingOnSessionQueue() {
    if let session = captureSession, (audioInput != nil || audioOutput != nil) {
      session.beginConfiguration()
      if let aIn = audioInput, session.inputs.contains(aIn) {
        session.removeInput(aIn)
      }
      if let aOut = audioOutput {
        aOut.setSampleBufferDelegate(nil, queue: nil)
        if session.outputs.contains(aOut) {
          session.removeOutput(aOut)
        }
      }
      session.commitConfiguration()
    }
    audioInput = nil
    audioOutput = nil

    if let device = currentDevice {
      do {
        try device.lockForConfiguration()
        device.activeVideoMinFrameDuration = .invalid
        device.activeVideoMaxFrameDuration = .invalid
        if device.isSmoothAutoFocusSupported {
          device.isSmoothAutoFocusEnabled = false
        }
        device.unlockForConfiguration()
      } catch {
        // Best-effort restore after video recording.
      }
    }

    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  private func appendVideoPixelBufferOnWriterQueue(_ pixelBuffer: CVPixelBuffer, pts: CMTime) {
    guard let writer = assetWriter,
          let vInput = videoWriterInput,
          let adaptor = videoWriterAdaptor,
          writer.status == .writing else { return }

    if !recordingSessionStarted {
      writer.startSession(atSourceTime: pts)
      recordingSessionStarted = true
      recordingStartPTS = pts
      recordingWrittenFrames = 0
    } else if recordingNeedsSoftwarePacing && recordingWrittenFrames > 0 {
      let targetDelta = CMTime(value: recordingWrittenFrames, timescale: CMTimeScale(recordingTargetFps))
      let nextTargetPTS = CMTimeAdd(recordingStartPTS, targetDelta)
      let diff = CMTimeGetSeconds(CMTimeSubtract(pts, nextTargetPTS))
      if diff < -0.004 {
        return
      }
    }

    guard vInput.isReadyForMoreMediaData, let pool = adaptor.pixelBufferPool else { return }

    autoreleasepool {
      var dstBuffer: CVPixelBuffer?
      let status = CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &dstBuffer)
      guard status == kCVReturnSuccess, let outputBuffer = dstBuffer else { return }

      var img = CIImage(cvPixelBuffer: pixelBuffer)
      let iw = img.extent.width
      let ih = img.extent.height
      guard iw > 1, ih > 1 else { return }
      if img.extent.origin != .zero {
        img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
      }

      let targetW = CGFloat(recordingTargetWidth)
      let targetH = CGFloat(recordingTargetHeight)
      let targetBounds = CGRect(x: 0, y: 0, width: targetW, height: targetH)
      let s = max(targetW / iw, targetH / ih)
      let tx = (targetW - iw * s) * 0.5
      let ty = (targetH - ih * s) * 0.5
      img = img
        .transformed(by: CGAffineTransform(scaleX: s, y: s).concatenating(CGAffineTransform(translationX: tx, y: ty)))
        .cropped(to: targetBounds)

      if recordingMirrored {
        img = img.transformed(by: CGAffineTransform(scaleX: -1, y: 1).translatedBy(x: -targetW, y: 0))
      }

      let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
      ciContext.render(img, to: outputBuffer, bounds: targetBounds, colorSpace: colorSpace)

      if recordingPosterDataUrl == nil {
        recordingPosterDataUrl = encodePosterDataUrl(from: img)
      }

      if adaptor.append(outputBuffer, withPresentationTime: pts) {
        recordingWrittenFrames += 1
      }
    }
  }

  private func appendAudioSampleBufferOnWriterQueue(_ sampleBuffer: CMSampleBuffer) {
    guard recordingSessionStarted,
          let writer = assetWriter,
          let aInput = audioWriterInput,
          writer.status == .writing,
          aInput.isReadyForMoreMediaData else { return }
    let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
    guard recordingStartPTS.isValid, CMTimeCompare(pts, recordingStartPTS) >= 0 else { return }
    aInput.append(sampleBuffer)
  }

  private func targetVideoDimensions(for aspect: String?) -> (width: Int, height: Int) {
    switch aspect {
    case "16:9":
      return (1920, 1080)
    case "2.39:1", "2.39":
      return (1920, 804)
    case "9:16":
      return (1080, 1920)
    case "4:5":
      return (1080, 1350)
    case "3:4":
      return (1080, 1440)
    case "1:1":
      return (1080, 1080)
    case "4:3":
      return (1440, 1080)
    case "3:2":
      return (1620, 1080)
    case "2:3":
      return (1080, 1620)
    default:
      if let aspect, aspect.contains(":") {
        let parts = aspect.split(separator: ":").compactMap { Double($0) }
        if parts.count == 2, parts[0] > 0, parts[1] > 0 {
          let ratio = parts[0] / parts[1]
          if ratio >= 1.0 {
            let w = 1920
            let h = max(2, Int((Double(w) / ratio / 2.0).rounded()) * 2)
            return (w, h)
          } else {
            let w = 1080
            let h = max(2, min(1920, Int((Double(w) / ratio / 2.0).rounded()) * 2))
            return (w, h)
          }
        }
      }
      return (1080, 1920)
    }
  }

  private func encodePosterDataUrl(from image: CIImage) -> String? {
    var img = image
    if img.extent.origin != .zero {
      img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
    }
    let longest = max(img.extent.width, img.extent.height)
    if longest > 960 {
      let scale = 960.0 / longest
      img = img.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
      img = img.transformed(by: CGAffineTransform(translationX: -img.extent.minX, y: -img.extent.minY))
    }
    let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
    guard let jpeg = ciContext.jpegRepresentation(
      of: img,
      colorSpace: colorSpace,
      options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.82]
    ) else { return nil }
    return "data:image/jpeg;base64,\(jpeg.base64EncodedString())"
  }

  private func generateVideoPosterDataUrl(for url: URL) -> String? {
    let asset = AVURLAsset(url: url)
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: 960, height: 960)
    let targetTime = CMTime(seconds: 0.05, preferredTimescale: 600)
    let cgImage = (try? generator.copyCGImage(at: targetTime, actualTime: nil))
      ?? (try? generator.copyCGImage(at: .zero, actualTime: nil))
    guard let cgImage else { return nil }
    let uiImage = UIImage(cgImage: cgImage)
    guard let jpeg = uiImage.jpegData(compressionQuality: 0.82) else { return nil }
    return "data:image/jpeg;base64,\(jpeg.base64EncodedString())"
  }

  // MARK: - Torch, Native Video Picker & Direct Video Save

  @objc func setTorch(_ call: CAPPluginCall) {
    let enabled = call.getBool("enabled") ?? false
    sessionQueue.async { [weak self] in
      guard let self, let device = self.currentDevice, device.hasTorch, device.isTorchAvailable else {
        call.resolve(["enabled": false])
        return
      }
      do {
        try device.lockForConfiguration()
        let desired: AVCaptureDevice.TorchMode = enabled ? .on : .off
        if device.isTorchModeSupported(desired) {
          device.torchMode = desired
        }
        let actual = (device.torchMode == .on)
        device.unlockForConfiguration()
        call.resolve(["enabled": actual])
      } catch {
        call.resolve(["enabled": false])
      }
    }
  }

  @objc func pickVideo(_ call: CAPPluginCall) {
    DispatchQueue.main.async { [weak self] in
      guard let self else {
        call.reject("UNAVAILABLE")
        return
      }
      if self.pendingVideoPickCall != nil {
        call.reject("PICKER_BUSY")
        return
      }
      guard let vc = self.bridge?.viewController else {
        call.reject("VIEW_CONTROLLER_UNAVAILABLE")
        return
      }

      var config = PHPickerConfiguration()
      config.filter = .videos
      config.selectionLimit = 1
      config.preferredAssetRepresentationMode = .current
      let picker = PHPickerViewController(configuration: config)
      picker.delegate = self
      picker.presentationController?.delegate = self
      self.pendingVideoPickCall = call
      vc.present(picker, animated: true)
    }
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    guard let call = pendingVideoPickCall else { return }
    pendingVideoPickCall = nil
    call.resolve(["cancelled": true])
  }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true)
    guard let call = pendingVideoPickCall else { return }
    pendingVideoPickCall = nil

    guard let result = results.first else {
      call.resolve(["cancelled": true])
      return
    }
    let provider = result.itemProvider
    let movieTypeId = UTType.movie.identifier
    guard provider.hasItemConformingToTypeIdentifier(movieTypeId) else {
      call.reject("UNSUPPORTED_VIDEO")
      return
    }

    provider.loadFileRepresentation(forTypeIdentifier: movieTypeId) { [weak self] tempUrl, error in
      guard let self else { return }
      if let error {
        call.reject(error.localizedDescription, "LOAD_FAILED")
        return
      }
      guard let tempUrl else {
        call.reject("Could not load selected video.", "LOAD_FAILED")
        return
      }
      do {
        let ext = tempUrl.pathExtension.isEmpty ? "mov" : tempUrl.pathExtension
        let stagingUrl = FileManager.default.temporaryDirectory
          .appendingPathComponent("trouvaille-import-\(UUID().uuidString.lowercased()).\(ext)")
        if FileManager.default.fileExists(atPath: stagingUrl.path) {
          try? FileManager.default.removeItem(at: stagingUrl)
        }
        try FileManager.default.copyItem(at: tempUrl, to: stagingUrl)
        self.processingQueue.async {
          self.finalizePickedVideo(stagingUrl: stagingUrl, call: call)
        }
      } catch {
        call.reject(error.localizedDescription, "COPY_FAILED")
      }
    }
  }

  private func finalizePickedVideo(stagingUrl: URL, call: CAPPluginCall) {
    let destUrl: URL
    do {
      let dir = try trouvailleDocumentsSubdir("videos")
      destUrl = dir.appendingPathComponent("\(UUID().uuidString.lowercased()).mp4")
      if FileManager.default.fileExists(atPath: destUrl.path) {
        try? FileManager.default.removeItem(at: destUrl)
      }
    } catch {
      try? FileManager.default.removeItem(at: stagingUrl)
      call.reject("STORAGE_UNAVAILABLE")
      return
    }

    let asset = AVURLAsset(url: stagingUrl)
    let videoTrack = asset.tracks(withMediaType: .video).first
    var displayW = 1080
    var displayH = 1920
    var isH264 = false
    if let vt = videoTrack {
      let transformed = vt.naturalSize.applying(vt.preferredTransform)
      displayW = max(2, Int(round(abs(transformed.width))))
      displayH = max(2, Int(round(abs(transformed.height))))
      if let rawDesc = vt.formatDescriptions.first {
        let cfDesc = rawDesc as AnyObject
        if CFGetTypeID(cfDesc) == CMFormatDescriptionGetTypeID() {
          let fmtDesc = cfDesc as! CMFormatDescription
          isH264 = (CMFormatDescriptionGetMediaSubType(fmtDesc) == kCMVideoCodecType_H264)
        }
      }
    }

    let finishWithFinalURL: (URL) -> Void = { [weak self] finalUrl in
      guard let self else { return }
      let finalAsset = AVURLAsset(url: finalUrl)
      let rawDuration = CMTimeGetSeconds(finalAsset.duration)
      let durationSec = rawDuration.isFinite && rawDuration > 0 ? rawDuration : 0.0
      var width = displayW
      var height = displayH
      var fps = 24
      if let vt = finalAsset.tracks(withMediaType: .video).first {
        let transformed = vt.naturalSize.applying(vt.preferredTransform)
        width = max(2, Int(round(abs(transformed.width))))
        height = max(2, Int(round(abs(transformed.height))))
        if vt.nominalFrameRate > 0 {
          fps = trouvailleSnapCadenceFps(Double(vt.nominalFrameRate))
        }
      }
      let hasAudio = !finalAsset.tracks(withMediaType: .audio).isEmpty
      let posterDataUrl = self.generateVideoPosterDataUrl(for: finalUrl) ?? ""
      let webPath = self.bridge?.portablePath(fromLocalURL: finalUrl)?.absoluteString ?? finalUrl.absoluteString
      call.resolve([
        "cancelled": false,
        "filePath": finalUrl.path,
        "webPath": webPath,
        "posterDataUrl": posterDataUrl,
        "durationSec": durationSec,
        "width": width,
        "height": height,
        "fps": fps,
        "hasAudio": hasAudio,
      ])
    }

    let alreadyMp4Compatible = stagingUrl.pathExtension.lowercased() == "mp4" && isH264 && max(displayW, displayH) <= 1920
    if alreadyMp4Compatible {
      do {
        try FileManager.default.moveItem(at: stagingUrl, to: destUrl)
        finishWithFinalURL(destUrl)
        return
      } catch {
        // Fall through to AVAssetExportSession transcode.
      }
    }

    let preset = max(displayW, displayH) > 1920 ? AVAssetExportPreset1920x1080 : AVAssetExportPresetHighestQuality
    guard let exporter = AVAssetExportSession(asset: asset, presetName: preset)
      ?? AVAssetExportSession(asset: asset, presetName: AVAssetExportPreset1920x1080)
      ?? AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetMediumQuality) else {
      try? FileManager.default.removeItem(at: stagingUrl)
      call.reject("EXPORT_SESSION_UNAVAILABLE")
      return
    }
    exporter.outputURL = destUrl
    exporter.outputFileType = .mp4
    exporter.shouldOptimizeForNetworkUse = true
    exporter.exportAsynchronously { [weak self] in
      try? FileManager.default.removeItem(at: stagingUrl)
      guard self != nil else { return }
      if exporter.status == .completed {
        finishWithFinalURL(destUrl)
      } else {
        try? FileManager.default.removeItem(at: destUrl)
        call.reject(exporter.error?.localizedDescription ?? "VIDEO_TRANSCODE_FAILED")
      }
    }
  }

  @objc func saveVideoToLibrary(_ call: CAPPluginCall) {
    guard let rawPath = call.getString("filePath"),
          let fileURL = trouvailleResolveLocalFileURL(rawPath),
          FileManager.default.fileExists(atPath: fileURL.path) else {
      call.reject("Video file not found.", "INVALID_VIDEO")
      return
    }
    trouvailleSaveVideoFileToPhotos(fileURL) { saved, errorMessage in
      if saved {
        call.resolve(["saved": true])
      } else {
        call.reject(errorMessage ?? "Failed to save video to Photos", "SAVE_FAILED")
      }
    }
  }
}

// MARK: - Shared Native Video Utilities

private func trouvailleDocumentsSubdir(_ name: String) throws -> URL {
  guard let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
    throw NSError(domain: "Trouvaille", code: -1, userInfo: [NSLocalizedDescriptionKey: "Documents directory unavailable"])
  }
  let dir = docs.appendingPathComponent(name, isDirectory: true)
  if !FileManager.default.fileExists(atPath: dir.path) {
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
  }
  return dir
}

private func trouvailleResolveLocalFileURL(_ raw: String) -> URL? {
  let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
  guard !trimmed.isEmpty else { return nil }
  if let range = trimmed.range(of: "/_capacitor_file_") {
    let encodedPath = String(trimmed[range.upperBound...])
    let decoded = encodedPath.removingPercentEncoding ?? encodedPath
    return URL(fileURLWithPath: decoded)
  }
  if trimmed.hasPrefix("file://"), let url = URL(string: trimmed) {
    return url
  }
  return URL(fileURLWithPath: trimmed)
}

private func trouvailleSnapCadenceFps(_ rawFps: Double) -> Int {
  if rawFps <= 20.5 { return 18 }
  if rawFps <= 26.5 { return 24 }
  return 30
}

private func trouvailleJsDouble(_ obj: JSObject, _ key: String, default fallback: Double) -> Double {
  if let d = obj[key] as? Double { return d }
  if let i = obj[key] as? Int { return Double(i) }
  if let f = obj[key] as? Float { return Double(f) }
  if let n = obj[key] as? NSNumber { return n.doubleValue }
  return fallback
}

private func trouvailleJsBool(_ obj: JSObject, _ key: String, default fallback: Bool) -> Bool {
  if let b = obj[key] as? Bool { return b }
  if let n = obj[key] as? NSNumber { return n.boolValue }
  return fallback
}

private func trouvailleSaveVideoFileToPhotos(_ fileURL: URL, completion: @escaping (Bool, String?) -> Void) {
  let performSave = {
    PHPhotoLibrary.shared().performChanges({
      PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: fileURL)
    }) { success, error in
      completion(success, error?.localizedDescription)
    }
  }

  let handleStatus: (PHAuthorizationStatus) -> Void = { status in
    switch status {
    case .authorized, .limited:
      performSave()
    default:
      completion(false, "Photos library add permission was denied")
    }
  }

  if #available(iOS 14, *) {
    let current = PHPhotoLibrary.authorizationStatus(for: .addOnly)
    if current == .notDetermined {
      PHPhotoLibrary.requestAuthorization(for: .addOnly, handler: handleStatus)
    } else {
      handleStatus(current)
    }
  } else {
    let current = PHPhotoLibrary.authorizationStatus()
    if current == .notDetermined {
      PHPhotoLibrary.requestAuthorization(handleStatus)
    } else {
      handleStatus(current)
    }
  }
}

// MARK: - Deterministic Native Video Export Bridge

@objc(TrouvailleVideoExportPlugin)
class TrouvailleVideoExportPlugin: CAPPlugin, CAPBridgedPlugin {
  let identifier = "TrouvailleVideoExportPlugin"
  let jsName = "TrouvailleVideoExport"
  let pluginMethods: [CAPPluginMethod] = [
    CAPPluginMethod(name: "beginExport", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "appendFrame", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "finishExport", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "cancelExport", returnType: CAPPluginReturnPromise),
  ]

  private final class ExportJob {
    let id: String
    let width: Int
    let height: Int
    let fps: Int
    let outputName: String?
    let tempURL: URL
    let writer: AVAssetWriter
    let videoInput: AVAssetWriterInput
    let adaptor: AVAssetWriterInputPixelBufferAdaptor
    var frameCount: Int = 0
    var cancelled: Bool = false

    init(
      id: String,
      width: Int,
      height: Int,
      fps: Int,
      outputName: String?,
      tempURL: URL,
      writer: AVAssetWriter,
      videoInput: AVAssetWriterInput,
      adaptor: AVAssetWriterInputPixelBufferAdaptor
    ) {
      self.id = id
      self.width = width
      self.height = height
      self.fps = fps
      self.outputName = outputName
      self.tempURL = tempURL
      self.writer = writer
      self.videoInput = videoInput
      self.adaptor = adaptor
    }
  }

  private let exportQueue = DispatchQueue(label: "com.syntheticae.trouvaille.videoexport", qos: .userInitiated)
  private let jobsLock = NSLock()
  private var jobs: [String: ExportJob] = [:]

  deinit {
    jobsLock.lock()
    let remaining = Array(jobs.values)
    jobs.removeAll()
    jobsLock.unlock()
    for job in remaining {
      job.cancelled = true
      job.writer.cancelWriting()
      try? FileManager.default.removeItem(at: job.tempURL)
    }
  }

  @objc func beginExport(_ call: CAPPluginCall) {
    let rawW = call.getInt("width") ?? Int(call.getDouble("width") ?? 1080)
    let rawH = call.getInt("height") ?? Int(call.getDouble("height") ?? 1350)
    let width = max(2, (rawW / 2) * 2)
    let height = max(2, (rawH / 2) * 2)
    let fps = max(1, min(60, call.getInt("fps") ?? Int(call.getDouble("fps") ?? 24)))
    let bitrate = max(1_000_000, call.getInt("bitrate") ?? Int(call.getDouble("bitrate") ?? 12_000_000))
    let outputName = call.getString("outputName")

    exportQueue.async { [weak self] in
      guard let self else {
        call.reject("EXPORT_UNAVAILABLE")
        return
      }
      let jobId = UUID().uuidString.lowercased()
      let tempURL = FileManager.default.temporaryDirectory
        .appendingPathComponent("trouvaille-export-\(jobId).mp4")
      if FileManager.default.fileExists(atPath: tempURL.path) {
        try? FileManager.default.removeItem(at: tempURL)
      }

      let writer: AVAssetWriter
      do {
        writer = try AVAssetWriter(outputURL: tempURL, fileType: .mp4)
        writer.shouldOptimizeForNetworkUse = true
      } catch {
        call.reject(error.localizedDescription, "WRITER_INIT_FAILED")
        return
      }

      let videoSettings: [String: Any] = [
        AVVideoCodecKey: AVVideoCodecType.h264,
        AVVideoWidthKey: width,
        AVVideoHeightKey: height,
        AVVideoCompressionPropertiesKey: [
          AVVideoAverageBitRateKey: bitrate,
          AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
          AVVideoMaxKeyFrameIntervalKey: fps,
        ],
      ]
      let vInput = AVAssetWriterInput(mediaType: .video, outputSettings: videoSettings)
      vInput.expectsMediaDataInRealTime = false

      let pixelAttrs: [String: Any] = [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
        kCVPixelBufferWidthKey as String: width,
        kCVPixelBufferHeightKey as String: height,
        kCVPixelBufferCGImageCompatibilityKey as String: true,
        kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
      ]
      let adaptor = AVAssetWriterInputPixelBufferAdaptor(
        assetWriterInput: vInput,
        sourcePixelBufferAttributes: pixelAttrs
      )

      guard writer.canAdd(vInput) else {
        call.reject("WRITER_INPUT_UNSUPPORTED")
        return
      }
      writer.add(vInput)

      guard writer.startWriting() else {
        call.reject(writer.error?.localizedDescription ?? "WRITER_START_FAILED")
        return
      }
      writer.startSession(atSourceTime: .zero)

      let job = ExportJob(
        id: jobId,
        width: width,
        height: height,
        fps: fps,
        outputName: outputName,
        tempURL: tempURL,
        writer: writer,
        videoInput: vInput,
        adaptor: adaptor
      )
      self.jobsLock.lock()
      self.jobs[jobId] = job
      self.jobsLock.unlock()

      call.resolve(["jobId": jobId])
    }
  }

  @objc func appendFrame(_ call: CAPPluginCall) {
    guard let jobId = call.getString("jobId"), !jobId.isEmpty else {
      call.reject("MISSING_JOB_ID")
      return
    }
    let frameIndex = call.getInt("frameIndex") ?? Int(call.getDouble("frameIndex") ?? -1)
    guard frameIndex >= 0 else {
      call.reject("INVALID_FRAME_INDEX")
      return
    }
    guard let rawBase64 = call.getString("jpegBase64"), !rawBase64.isEmpty else {
      call.reject("MISSING_FRAME_DATA")
      return
    }

    exportQueue.async { [weak self] in
      guard let self else {
        call.reject("EXPORT_UNAVAILABLE")
        return
      }
      self.jobsLock.lock()
      let job = self.jobs[jobId]
      self.jobsLock.unlock()

      guard let job, !job.cancelled else {
        call.reject("JOB_NOT_FOUND")
        return
      }

      var appendError: String?
      autoreleasepool {
        let payload: String
        if let comma = rawBase64.firstIndex(of: ",") {
          payload = String(rawBase64[rawBase64.index(after: comma)...])
        } else {
          payload = rawBase64
        }
        guard let jpegData = Data(base64Encoded: payload, options: .ignoreUnknownCharacters),
              let src = CGImageSourceCreateWithData(jpegData as CFData, nil),
              let cgImage = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
          appendError = "INVALID_FRAME_JPEG"
          return
        }

        let deadline = CACurrentMediaTime() + 10.0
        while !job.videoInput.isReadyForMoreMediaData {
          if job.cancelled || job.writer.status == .failed || job.writer.status == .cancelled {
            appendError = "EXPORT_CANCELLED"
            return
          }
          if CACurrentMediaTime() > deadline {
            appendError = "WRITER_BACKPRESSURE_TIMEOUT"
            return
          }
          Thread.sleep(forTimeInterval: 0.005)
        }

        var pxBuffer: CVPixelBuffer?
        if let pool = job.adaptor.pixelBufferPool {
          CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &pxBuffer)
        } else {
          let attrs: [String: Any] = [
            kCVPixelBufferCGImageCompatibilityKey as String: true,
            kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
          ]
          CVPixelBufferCreate(
            kCFAllocatorDefault,
            job.width,
            job.height,
            kCVPixelFormatType_32BGRA,
            attrs as CFDictionary,
            &pxBuffer
          )
        }
        guard let pixelBuffer = pxBuffer else {
          appendError = "PIXEL_BUFFER_ALLOC_FAILED"
          return
        }

        CVPixelBufferLockBaseAddress(pixelBuffer, [])
        defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, []) }

        guard let baseAddr = CVPixelBufferGetBaseAddress(pixelBuffer) else {
          appendError = "PIXEL_BUFFER_LOCK_FAILED"
          return
        }
        let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
        let bitmapInfo = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue
        guard let ctx = CGContext(
          data: baseAddr,
          width: job.width,
          height: job.height,
          bitsPerComponent: 8,
          bytesPerRow: CVPixelBufferGetBytesPerRow(pixelBuffer),
          space: colorSpace,
          bitmapInfo: bitmapInfo
        ) else {
          appendError = "CGCONTEXT_CREATE_FAILED"
          return
        }

        let rect = CGRect(x: 0, y: 0, width: job.width, height: job.height)
        ctx.setFillColor(red: 0, green: 0, blue: 0, alpha: 1)
        ctx.fill(rect)
        ctx.interpolationQuality = .high
        ctx.draw(cgImage, in: rect)

        let pts = CMTime(value: CMTimeValue(frameIndex), timescale: CMTimeScale(job.fps))
        if job.adaptor.append(pixelBuffer, withPresentationTime: pts) {
          job.frameCount = max(job.frameCount, frameIndex + 1)
        } else {
          appendError = job.writer.error?.localizedDescription ?? "FRAME_APPEND_FAILED"
        }
      }

      if let appendError {
        call.reject(appendError)
      } else {
        call.resolve()
      }
    }
  }

  @objc func finishExport(_ call: CAPPluginCall) {
    guard let jobId = call.getString("jobId"), !jobId.isEmpty else {
      call.reject("MISSING_JOB_ID")
      return
    }
    let requestedDuration = call.getDouble("totalDurationSec") ?? 0.0
    let saveToPhotos = call.getBool("saveToPhotos") ?? false
    let rawAudioSources = call.getArray("audioSources") ?? []
    let audioSources: [JSObject] = rawAudioSources.compactMap { $0 as? JSObject }

    exportQueue.async { [weak self] in
      guard let self else {
        call.reject("EXPORT_UNAVAILABLE")
        return
      }
      self.jobsLock.lock()
      let job = self.jobs.removeValue(forKey: jobId)
      self.jobsLock.unlock()

      guard let job, !job.cancelled else {
        call.reject("JOB_NOT_FOUND")
        return
      }

      if job.frameCount <= 0 {
        job.writer.cancelWriting()
        try? FileManager.default.removeItem(at: job.tempURL)
        call.reject("NO_FRAMES_EXPORTED")
        return
      }

      job.videoInput.markAsFinished()
      job.writer.finishWriting { [weak self] in
        guard let self else { return }
        self.exportQueue.async {
          if job.writer.status != .completed {
            try? FileManager.default.removeItem(at: job.tempURL)
            call.reject(job.writer.error?.localizedDescription ?? "VIDEO_FINISH_FAILED")
            return
          }

          let fallbackDur = Double(job.frameCount) / Double(max(1, job.fps))
          let totalDurationSec = requestedDuration > 0.05 ? requestedDuration : fallbackDur

          let finalURL: URL
          do {
            let dir = try trouvailleDocumentsSubdir("pieces")
            let filename = self.sanitizedOutputFilename(job.outputName)
            finalURL = dir.appendingPathComponent(filename)
            if FileManager.default.fileExists(atPath: finalURL.path) {
              try? FileManager.default.removeItem(at: finalURL)
            }
          } catch {
            try? FileManager.default.removeItem(at: job.tempURL)
            call.reject("STORAGE_UNAVAILABLE")
            return
          }

          self.muxAndFinalizeExport(
            tempVideoURL: job.tempURL,
            finalURL: finalURL,
            totalDurationSec: totalDurationSec,
            audioSources: audioSources
          ) { muxError in
            try? FileManager.default.removeItem(at: job.tempURL)
            if let muxError {
              try? FileManager.default.removeItem(at: finalURL)
              call.reject(muxError)
              return
            }

            let resolveResult: (Bool) -> Void = { saved in
              let webPath = self.bridge?.portablePath(fromLocalURL: finalURL)?.absoluteString ?? finalURL.absoluteString
              call.resolve([
                "filePath": finalURL.path,
                "webPath": webPath,
                "durationSec": totalDurationSec,
                "savedToPhotos": saved,
              ])
            }

            if saveToPhotos {
              trouvailleSaveVideoFileToPhotos(finalURL) { saved, _ in
                resolveResult(saved)
              }
            } else {
              resolveResult(false)
            }
          }
        }
      }
    }
  }

  @objc func cancelExport(_ call: CAPPluginCall) {
    guard let jobId = call.getString("jobId"), !jobId.isEmpty else {
      call.resolve()
      return
    }
    exportQueue.async { [weak self] in
      guard let self else {
        call.resolve()
        return
      }
      self.jobsLock.lock()
      let job = self.jobs.removeValue(forKey: jobId)
      self.jobsLock.unlock()

      if let job {
        job.cancelled = true
        job.writer.cancelWriting()
        try? FileManager.default.removeItem(at: job.tempURL)
      }
      call.resolve()
    }
  }

  private func sanitizedOutputFilename(_ requested: String?) -> String {
    guard let raw = requested?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
      return "\(UUID().uuidString.lowercased()).mp4"
    }
    let lastComponent = URL(fileURLWithPath: raw).lastPathComponent
    let cleaned = lastComponent.replacingOccurrences(of: "..", with: "")
    guard !cleaned.isEmpty else { return "\(UUID().uuidString.lowercased()).mp4" }
    return cleaned.lowercased().hasSuffix(".mp4") ? cleaned : "\(cleaned).mp4"
  }

  private func muxAndFinalizeExport(
    tempVideoURL: URL,
    finalURL: URL,
    totalDurationSec: Double,
    audioSources: [JSObject],
    completion: @escaping (String?) -> Void
  ) {
    let videoAsset = AVURLAsset(url: tempVideoURL)
    let rawVideoDuration = videoAsset.duration
    let videoDurSec = CMTimeGetSeconds(rawVideoDuration)
    let clipDurationSec = (videoDurSec.isFinite && videoDurSec > 0.05) ? videoDurSec : max(0.1, totalDurationSec)
    let clipDuration = CMTime(seconds: clipDurationSec, preferredTimescale: 600)

    if !audioSources.isEmpty, let srcVideoTrack = videoAsset.tracks(withMediaType: .video).first {
      let composition = AVMutableComposition()
      var videoInserted = false
      if let compVideoTrack = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) {
        let insertDuration = (rawVideoDuration.isNumeric && videoDurSec > 0.05)
          ? CMTimeMinimum(clipDuration, rawVideoDuration)
          : clipDuration
        let videoRange = CMTimeRange(start: .zero, duration: insertDuration)
        do {
          try compVideoTrack.insertTimeRange(videoRange, of: srcVideoTrack, at: .zero)
          compVideoTrack.preferredTransform = srcVideoTrack.preferredTransform
          videoInserted = true
        } catch {
          videoInserted = false
        }
      }

      var audioMixParams: [AVMutableAudioMixInputParameters] = []
      for srcObj in (videoInserted ? audioSources : []) {
        let rawPath = (srcObj["filePath"] as? String)
          ?? (srcObj["path"] as? String)
          ?? (srcObj["uri"] as? String)
          ?? ""
        guard let audioURL = trouvailleResolveLocalFileURL(rawPath),
              FileManager.default.fileExists(atPath: audioURL.path) else { continue }

        let volume = Float(max(0.0, min(1.0, trouvailleJsDouble(srcObj, "volume", default: trouvailleJsDouble(srcObj, "gain", default: 1.0)))))
        if volume <= 0.001 { continue }

        let audioAsset = AVURLAsset(url: audioURL)
        guard let srcAudioTrack = audioAsset.tracks(withMediaType: .audio).first else { continue }
        let srcTotalSec = CMTimeGetSeconds(audioAsset.duration)
        guard srcTotalSec.isFinite && srcTotalSec > 0.05 else { continue }

        let trimStart = max(0.0, min(trouvailleJsDouble(srcObj, "trimStart", default: 0.0), srcTotalSec - 0.05))
        let requestedEnd = srcObj["trimEnd"] != nil
          ? trouvailleJsDouble(srcObj, "trimEnd", default: srcTotalSec)
          : srcTotalSec
        let trimEnd = requestedEnd > trimStart + 0.05 ? min(requestedEnd, srcTotalSec) : srcTotalSec
        let segDur = max(0.05, trimEnd - trimStart)
        let shouldLoop = trouvailleJsBool(srcObj, "loop", default: true)

        guard let compAudioTrack = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else {
          continue
        }

        var cursorSec = 0.0
        var insertedAny = false
        var guardIterations = 0
        while cursorSec < clipDurationSec - 0.02 && guardIterations < 200 {
          guardIterations += 1
          let chunkSec = min(segDur, clipDurationSec - cursorSec)
          if chunkSec <= 0.01 { break }
          let srcRange = CMTimeRange(
            start: CMTime(seconds: trimStart, preferredTimescale: 600),
            duration: CMTime(seconds: chunkSec, preferredTimescale: 600)
          )
          let insertAt = CMTime(seconds: cursorSec, preferredTimescale: 600)
          if (try? compAudioTrack.insertTimeRange(srcRange, of: srcAudioTrack, at: insertAt)) != nil {
            insertedAny = true
          }
          cursorSec += chunkSec
          if !shouldLoop { break }
        }

        if insertedAny {
          let params = AVMutableAudioMixInputParameters(track: compAudioTrack)
          params.setVolume(volume, at: .zero)
          audioMixParams.append(params)
        } else {
          composition.removeTrack(compAudioTrack)
        }
      }

      if videoInserted && !audioMixParams.isEmpty,
         let exporter = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetHighestQuality) {
        exporter.outputURL = finalURL
        exporter.outputFileType = .mp4
        exporter.shouldOptimizeForNetworkUse = true
        let mix = AVMutableAudioMix()
        mix.inputParameters = audioMixParams
        exporter.audioMix = mix
        exporter.exportAsynchronously {
          if exporter.status == .completed {
            completion(nil)
          } else {
            completion(exporter.error?.localizedDescription ?? "AUDIO_MUX_FAILED")
          }
        }
        return
      }
    }

    // No valid audio tracks: fast passthrough remux for moov fast-start, fallback to direct move.
    if let passthrough = AVAssetExportSession(asset: videoAsset, presetName: AVAssetExportPresetPassthrough) {
      passthrough.outputURL = finalURL
      passthrough.outputFileType = .mp4
      passthrough.shouldOptimizeForNetworkUse = true
      passthrough.exportAsynchronously {
        if passthrough.status == .completed {
          completion(nil)
        } else {
          try? FileManager.default.removeItem(at: finalURL)
          do {
            try FileManager.default.moveItem(at: tempVideoURL, to: finalURL)
            completion(nil)
          } catch {
            completion(error.localizedDescription)
          }
        }
      }
      return
    }

    do {
      try FileManager.default.moveItem(at: tempVideoURL, to: finalURL)
      completion(nil)
    } catch {
      completion(error.localizedDescription)
    }
  }
}
