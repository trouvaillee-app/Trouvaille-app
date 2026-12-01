import UIKit
import Capacitor
import AuthenticationServices
import WebKit

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = TrouvailleBridgeViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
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
