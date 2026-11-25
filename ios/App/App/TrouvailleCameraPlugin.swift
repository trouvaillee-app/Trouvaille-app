import AVFoundation
import Capacitor
import CoreImage
import ImageIO
import UIKit
import WebKit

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
class TrouvailleCameraPlugin: CAPPlugin, CAPBridgedPlugin, AVCaptureVideoDataOutputSampleBufferDelegate, AVCapturePhotoCaptureDelegate {
  let identifier = "TrouvailleCameraPlugin"
  let jsName = "TrouvailleCamera"
  let pluginMethods: [CAPPluginMethod] = [
    CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setZoom", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setFocusPoint", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setExposureBias", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "capturePhoto", returnType: CAPPluginReturnPromise),
  ]

  private let sessionQueue = DispatchQueue(label: "com.syntheticae.trouvaille.camera")
  private let ciContext = CIContext(options: [.useSoftwareRenderer: false])
  private var captureSession: AVCaptureSession?
  private var videoInput: AVCaptureDeviceInput?
  private var videoOutput: AVCaptureVideoDataOutput?
  private var photoOutput: AVCapturePhotoOutput?
  private var currentDevice: AVCaptureDevice?
  private var isFrontCamera = false
  private var baseWideZoomFactor: CGFloat = 1.0
  private var uiZoomFactor: CGFloat = 1.0
  private var lastEncodedTime: CFTimeInterval = 0

  private var pendingPhotoCall: CAPPluginCall?
  private var pendingMaxEdge: CGFloat = 1920
  private var pendingQuality: CGFloat = 0.92
  private var pendingScreenFlashFired = false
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
  }

  deinit {
    NotificationCenter.default.removeObserver(self)
  }

  @objc private func handleSessionInterrupted(_ notification: Notification) {
    DispatchQueue.main.async { [weak self] in
      self?.notifyListeners("cameraInterrupted", data: ["interrupted": true])
    }
  }

  @objc private func handleSessionInterruptionEnded(_ notification: Notification) {
    sessionQueue.async { [weak self] in
      guard let self, let session = self.captureSession, !session.isRunning else { return }
      session.startRunning()
      DispatchQueue.main.async {
        self.notifyListeners("cameraInterrupted", data: ["interrupted": false])
      }
    }
  }

  @objc func start(_ call: CAPPluginCall) {
    let facing = call.getString("facing") ?? "environment"
    let status = AVCaptureDevice.authorizationStatus(for: .video)
    if status == .denied || status == .restricted {
      call.reject("CAMERA_DENIED")
      return
    }
    let proceed = {
      self.sessionQueue.async {
        self.configureAndStartSession(facing: facing, call: call)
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
      self.captureSession?.stopRunning()
      self.captureSession = nil
      self.videoInput = nil
      self.videoOutput = nil
      self.photoOutput = nil
      self.currentDevice = nil
      CameraFrameBufferStore.shared.resetFrames()
      call.resolve()
    }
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

    sessionQueue.async { [weak self] in
      guard let self, let device = self.currentDevice else {
        call.resolve(["focused": false])
        return
      }
      let sensorPoint = CGPoint(x: y, y: self.isFrontCamera ? x : (1.0 - x))
      do {
        try device.lockForConfiguration()
        if device.isFocusPointOfInterestSupported {
          device.focusPointOfInterest = sensorPoint
          if lock && device.isFocusModeSupported(.autoFocus) {
            device.focusMode = .autoFocus
          } else if device.isFocusModeSupported(.continuousAutoFocus) {
            device.focusMode = .continuousAutoFocus
          } else if device.isFocusModeSupported(.autoFocus) {
            device.focusMode = .autoFocus
          }
        }
        if device.isExposurePointOfInterestSupported {
          device.exposurePointOfInterest = sensorPoint
          if lock && device.isExposureModeSupported(.autoExpose) {
            device.exposureMode = .autoExpose
          } else if device.isExposureModeSupported(.continuousAutoExposure) {
            device.exposureMode = .continuousAutoExposure
          }
        }
        device.unlockForConfiguration()
        call.resolve(["focused": true])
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
    let maxEdge = CGFloat(call.getDouble("maxEdge") ?? 1920)
    let quality = CGFloat(min(1.0, max(0.5, call.getDouble("quality") ?? 0.92)))

    sessionQueue.async { [weak self] in
      guard let self, let photoOutput = self.photoOutput else {
        call.reject("CAMERA_UNAVAILABLE")
        return
      }
      if self.pendingPhotoCall != nil {
        call.reject("CAPTURE_BUSY")
        return
      }

      self.pendingPhotoCall = call
      self.pendingMaxEdge = maxEdge
      self.pendingQuality = quality
      self.pendingScreenFlashFired = false

      let wantsFlash = flashMode == "on"
      if self.isFrontCamera && wantsFlash {
        DispatchQueue.main.async {
          self.presentRetinaFlashOverlay { illuminated in
            self.sessionQueue.async {
              self.pendingScreenFlashFired = illuminated
              self.fireNativePhotoOutput(photoOutput: photoOutput, flashMode: "off")
            }
          }
        }
        return
      }

      self.fireNativePhotoOutput(photoOutput: photoOutput, flashMode: flashMode)
    }
  }

  private func fireNativePhotoOutput(photoOutput: AVCapturePhotoOutput, flashMode: String) {
    let settings = AVCapturePhotoSettings()
    settings.photoQualityPrioritization = photoOutput.maxPhotoQualityPrioritization
    let desired: AVCaptureDevice.FlashMode = flashMode == "on" ? .on : flashMode == "auto" ? .auto : .off
    if photoOutput.supportedFlashModes.contains(desired) {
      settings.flashMode = desired
    } else if photoOutput.supportedFlashModes.contains(.off) {
      settings.flashMode = .off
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
    photoOutput.capturePhoto(with: settings, delegate: self)
  }

  private func configureAndStartSession(facing: String, call: CAPPluginCall) {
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
      pOut.isHighResolutionCaptureEnabled = true
      guard session.canAddOutput(pOut) else {
        session.commitConfiguration()
        call.reject("CAMERA_UNAVAILABLE")
        return
      }
      session.addOutput(pOut)
      pOut.maxPhotoQualityPrioritization = .quality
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
      device.unlockForConfiguration()

      self.captureSession = session
      self.videoInput = input
      self.videoOutput = vOut
      self.photoOutput = pOut
      self.currentDevice = device
      self.isFrontCamera = isFront
      self.baseWideZoomFactor = wideBase
      self.uiZoomFactor = 1.0

      session.startRunning()

      let maxUiZoom = min(5.0, Double(device.maxAvailableVideoZoomFactor / max(wideBase, 0.01)))
      let dims = CMVideoFormatDescriptionGetDimensions(device.activeFormat.formatDescription)
      let portraitW = min(Int(dims.width), Int(dims.height))
      let portraitH = max(Int(dims.width), Int(dims.height))

      call.resolve([
        "ultraWideAvailable": hasUltraWide,
        "maxZoom": maxUiZoom,
        "hasFlash": device.hasFlash || isFront,
        "hasTorch": device.hasTorch,
        "frontCamera": isFront,
        "width": portraitW,
        "height": portraitH,
      ])
    } catch {
      session.commitConfiguration()
      call.reject("CAMERA_UNAVAILABLE")
    }
  }

  private func selectCameraDevice(front: Bool) -> AVCaptureDevice? {
    if front {
      return AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front)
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
    let now = CACurrentMediaTime()
    if now - lastEncodedTime < (1.0 / 32.0) { return }
    guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
    lastEncodedTime = now

    var ciImage = CIImage(cvPixelBuffer: pixelBuffer)
    let w = ciImage.extent.width
    let h = ciImage.extent.height
    let maxDim = max(w, h)
    if maxDim > 960 {
      let scale = 960.0 / maxDim
      ciImage = ciImage.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
    }
    let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
    guard let jpeg = ciContext.jpegRepresentation(
      of: ciImage,
      colorSpace: colorSpace,
      options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.78]
    ) else { return }

    CameraFrameBufferStore.shared.updateFrame(
      jpeg: jpeg,
      width: Int(ciImage.extent.width),
      height: Int(ciImage.extent.height),
      zoom: Double(uiZoomFactor),
      front: isFrontCamera
    )
  }

  func photoOutput(_ output: AVCapturePhotoOutput, didFinishProcessingPhoto photo: AVCapturePhoto, error: Error?) {
    DispatchQueue.main.async {
      self.dismissRetinaFlashOverlay()
    }
    guard let call = pendingPhotoCall else { return }
    let flashFired = pendingScreenFlashFired || photo.resolvedSettings.isFlashEnabled
    pendingPhotoCall = nil

    if let error {
      call.reject(error.localizedDescription)
      return
    }
    guard let rawData = photo.fileDataRepresentation(), let rawImage = UIImage(data: rawData) else {
      call.reject("Couldn’t decode captured photo.")
      return
    }

    let normalized = normalizeImage(rawImage, maxEdge: pendingMaxEdge)
    guard let jpeg = normalized.jpegData(compressionQuality: pendingQuality) else {
      call.reject("Couldn’t encode captured photo.")
      return
    }
    let photoId = CameraFrameBufferStore.shared.storePhoto(data: jpeg)
    call.resolve([
      "photoUrl": "trouvaille-cam://photo/\(photoId)",
      "width": Int(normalized.size.width * normalized.scale),
      "height": Int(normalized.size.height * normalized.scale),
      "flashFired": flashFired,
      "frontCamera": isFrontCamera,
    ])
  }

  private func normalizeImage(_ image: UIImage, maxEdge: CGFloat) -> UIImage {
    let origSize = image.size
    let longest = max(origSize.width, origSize.height)
    let scale = longest > maxEdge && maxEdge > 0 ? (maxEdge / longest) : 1.0
    let targetSize = CGSize(width: round(origSize.width * scale), height: round(origSize.height * scale))
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1.0
    format.opaque = true
    let renderer = UIGraphicsImageRenderer(size: targetSize, format: format)
    return renderer.image { _ in
      image.draw(in: CGRect(origin: .zero, size: targetSize))
    }
  }

  private func presentRetinaFlashOverlay(completion: @escaping (Bool) -> Void) {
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
    overlay.backgroundColor = UIColor(red: 1.0, green: 0.98, blue: 0.95, alpha: 1.0)
    overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    window.addSubview(overlay)
    screenFlashView = overlay
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.26) {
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
}
