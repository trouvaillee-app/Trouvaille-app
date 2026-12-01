import AVFoundation
import Capacitor
import CoreImage
import CoreMotion
import ImageIO
import Metal
import Photos
import UIKit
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
    CAPPluginMethod(name: "segmentImage", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setNativePreview", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "setNativePreviewLook", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "saveImageToLibrary", returnType: CAPPluginReturnPromise),
  ]

  private let sessionQueue = DispatchQueue(label: "com.syntheticae.trouvaille.camera")
  private let processingQueue = DispatchQueue(label: "com.syntheticae.trouvaille.processing", qos: .userInitiated)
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
  private var captureSession: AVCaptureSession?
  private var videoInput: AVCaptureDeviceInput?
  private var videoOutput: AVCaptureVideoDataOutput?
  private var photoOutput: AVCapturePhotoOutput?
  private var currentDevice: AVCaptureDevice?
  private var isFrontCamera = false
  private var wantsRawCapture = false
  private var rawPixelFormat: OSType?
  private var baseWideZoomFactor: CGFloat = 1.0
  private var uiZoomFactor: CGFloat = 1.0
  private var lastEncodedTime: CFTimeInterval = 0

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
      self.isFocusExposureLocked = false
      self.stopMotionTracking()
      self.captureSession?.stopRunning()
      self.captureSession = nil
      self.videoInput = nil
      self.videoOutput = nil
      self.photoOutput = nil
      self.currentDevice = nil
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
    previewLock.lock()
    let layer = previewLayer
    let pixelSize = previewPixelSize
    let mirror = previewMirror
    let zoom = previewZoom
    let cubeData = previewCube
    let vignette = previewVignette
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

      if vignette > 0.001, let vigFilter = CIFilter(name: "CIVignette") {
        vigFilter.setValue(img, forKey: kCIInputImageKey)
        vigFilter.setValue(vignette * 0.9, forKey: kCIInputIntensityKey)
        vigFilter.setValue(1.6, forKey: kCIInputRadiusKey)
        if let out = vigFilter.outputImage {
          img = out.cropped(to: targetBounds)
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
}
