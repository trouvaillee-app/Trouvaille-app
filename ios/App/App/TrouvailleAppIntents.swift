import AppIntents
import Foundation
import UIKit

@available(iOS 16.0, *)
struct OpenTrouvailleCameraIntent: AppIntent {
    static var title: LocalizedStringResource = "Open Trouvaille Camera"
    static var description = IntentDescription("Launch directly into Trouvaille's 35mm film viewfinder.")
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult {
        if let url = URL(string: "trouvaille://camera") {
            _ = await UIApplication.shared.open(url, options: [:])
        }
        return .result()
    }
}

@available(iOS 16.4, *)
struct TrouvailleAppShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: OpenTrouvailleCameraIntent(),
            phrases: [
                "Open \(.applicationName) camera",
                "Shoot 35mm in \(.applicationName)",
            ],
            shortTitle: "35mm Camera",
            systemImageName: "camera.aperture"
        )
    }
}
