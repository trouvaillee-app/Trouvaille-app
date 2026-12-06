import UIKit
import Capacitor
import AuthenticationServices
import CoreImage
import ImageIO
import WebKit

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        let fileContexts = connectionOptions.urlContexts.filter { $0.url.isFileURL }
        let nonFileContexts = connectionOptions.urlContexts.subtracting(fileContexts)

        // Register SceneDelegateProxy before makeKeyAndVisible() so cold-launch widget URLs
        // cannot miss the initial .capacitorViewDidAppear delivery once plugins have loaded.
        if fileContexts.isEmpty {
            SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
        }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = TrouvailleBridgeViewController()
        window?.makeKeyAndVisible()

        if !fileContexts.isEmpty {
            if !nonFileContexts.isEmpty {
                SceneDelegateProxy.shared.scene(scene, openURLContexts: nonFileContexts)
            }
            for ctx in fileContexts {
                Self.handleSharedImageFileURL(ctx.url)
            }
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        let fileContexts = URLContexts.filter { $0.url.isFileURL }
        let otherContexts = URLContexts.subtracting(fileContexts)
        if !otherContexts.isEmpty {
            SceneDelegateProxy.shared.scene(scene, openURLContexts: otherContexts)
        }
        for ctx in fileContexts {
            Self.handleSharedImageFileURL(ctx.url)
        }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }

    private static func handleSharedImageFileURL(_ fileURL: URL) {
        let accessed = fileURL.startAccessingSecurityScopedResource()
        let rawData: Data?
        do {
            rawData = try Data(contentsOf: fileURL)
        } catch {
            rawData = nil
        }
        if accessed {
            fileURL.stopAccessingSecurityScopedResource()
        }
        if fileURL.path.contains("/Documents/Inbox/") {
            try? FileManager.default.removeItem(at: fileURL)
        }
        guard let data = rawData, !data.isEmpty,
              let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
            return
        }

        let photosDir = docs.appendingPathComponent("photos", isDirectory: true)
        try? FileManager.default.createDirectory(at: photosDir, withIntermediateDirectories: true)

        let rawExt = fileURL.pathExtension.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let ext: String
        switch rawExt {
        case "heic", "heif": ext = "heic"
        case "png": ext = "png"
        case "dng": ext = "dng"
        default: ext = "jpg"
        }

        let importId = "share-\(UUID().uuidString.lowercased())"
        let masterName = "\(importId)-master.\(ext)"
        let masterURL = photosDir.appendingPathComponent(masterName)
        do {
            try data.write(to: masterURL, options: .atomic)
        } catch {
            return
        }

        var previewWebPath = "trouvaille-cam://media/photos/\(masterName)"
        if let src = CGImageSourceCreateWithData(data as CFData, nil) {
            let thumbOpts: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceThumbnailMaxPixelSize: 1440,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceShouldCacheImmediately: true,
            ]
            if let thumbCG = CGImageSourceCreateThumbnailAtIndex(src, 0, thumbOpts as CFDictionary) {
                let p3 = CGColorSpace(name: CGColorSpace.displayP3)
                    ?? CGColorSpace(name: CGColorSpace.sRGB)
                    ?? CGColorSpaceCreateDeviceRGB()
                let ctx = CIContext(options: [.workingColorSpace: p3, .outputColorSpace: p3, .cacheIntermediates: false])
                if let jpeg = ctx.jpegRepresentation(
                    of: CIImage(cgImage: thumbCG),
                    colorSpace: p3,
                    options: [CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.86]
                ) {
                    let previewName = "\(importId)-preview.jpg"
                    let previewURL = photosDir.appendingPathComponent(previewName)
                    if (try? jpeg.write(to: previewURL, options: .atomic)) != nil {
                        previewWebPath = "trouvaille-cam://media/photos/\(previewName)"
                    }
                }
                ctx.clearCaches()
            }
        }

        var comps = URLComponents()
        comps.scheme = "trouvaille"
        comps.host = "import-file"
        comps.queryItems = [
            URLQueryItem(name: "master", value: masterURL.absoluteString),
            URLQueryItem(name: "preview", value: previewWebPath),
            URLQueryItem(name: "name", value: fileURL.deletingPathExtension().lastPathComponent),
        ]
        if let deepLink = comps.url {
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: deepLink, options: [:])
        }
    }
}

private class TrouvailleBridgeViewController: CAPBridgeViewController {
    override func webViewConfiguration(for instanceConfiguration: InstanceConfiguration) -> WKWebViewConfiguration {
        let config = super.webViewConfiguration(for: instanceConfiguration)
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.setURLSchemeHandler(TrouvailleCameraFrameSchemeHandler(), forURLScheme: "trouvaille-cam")
        return config
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        if let scrollView = webView?.scrollView {
            scrollView.isScrollEnabled = false
            scrollView.bounces = false
            scrollView.minimumZoomScale = 1.0
            scrollView.maximumZoomScale = 1.0
            scrollView.contentInsetAdjustmentBehavior = .never
        }
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleKeyboardHide(_:)),
            name: UIResponder.keyboardWillHideNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleKeyboardHide(_:)),
            name: UIResponder.keyboardDidHideNotification,
            object: nil
        )
        bridge?.registerPluginInstance(TrouvailleAppleAccountPlugin())
        bridge?.registerPluginInstance(TrouvailleCameraPlugin())
        bridge?.registerPluginInstance(TrouvailleVideoExportPlugin())
    }

    @objc private func handleKeyboardHide(_ notification: Notification) {
        guard let scrollView = webView?.scrollView else { return }
        scrollView.setZoomScale(1.0, animated: false)
        scrollView.setContentOffset(.zero, animated: false)
    }
}

@objc(TrouvailleAppleAccountPlugin)
class TrouvailleAppleAccountPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "TrouvailleAppleAccountPlugin"
    let jsName = "TrouvailleAppleAccount"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "checkCredential", returnType: CAPPluginReturnPromise)
    ]

    override func load() {
        NotificationCenter.default.addObserver(
            self, selector: #selector(credentialWasRevoked(_:)),
            name: ASAuthorizationAppleIDProvider.credentialRevokedNotification, object: nil
        )
    }

    @objc private func credentialWasRevoked(_ notification: Notification) {
        DispatchQueue.main.async { [weak self] in
            self?.notifyListeners("credentialsRevoked", data: nil)
        }
    }

    @objc func checkCredential(_ call: CAPPluginCall) {
        guard let subject = call.getString("subject"), !subject.isEmpty else {
            call.reject("Missing Apple user identifier.")
            return
        }
        ASAuthorizationAppleIDProvider().getCredentialState(forUserID: subject) { state, error in
            if error != nil {
                call.reject("Couldn’t check Apple credentials.")
                return
            }
            switch state {
            case .revoked, .notFound:
                call.resolve(["revoked": true])
            default:
                call.resolve(["revoked": false])
            }
        }
    }
}
