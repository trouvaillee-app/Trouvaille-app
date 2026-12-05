import AppIntents
import Foundation
import UIKit

@available(iOS 16.0, *)
enum TrouvailleQuickStock: String, AppEnum {
    case current = "current"
    case meraki = "cine-2383"
    case nemesis = "dramatic-neutral"
    case mirage = "teal-200"
    case solace = "eterna-3513"
    case aurelia = "portra-atelier"
    case voidMono = "mono-dramatic"

    static var typeDisplayRepresentation = TypeDisplayRepresentation(name: "Film Stock")

    static var caseDisplayRepresentations: [TrouvailleQuickStock: DisplayRepresentation] = [
        .current: DisplayRepresentation(title: "Current Stock"),
        .meraki: DisplayRepresentation(title: "Meraki (Cinema)"),
        .nemesis: DisplayRepresentation(title: "Nemesis (Dramatic)"),
        .mirage: DisplayRepresentation(title: "Mirage (Golden Dusk)"),
        .solace: DisplayRepresentation(title: "Solace (Soft Cinema)"),
        .aurelia: DisplayRepresentation(title: "Aurelia (Pastel Film)"),
        .voidMono: DisplayRepresentation(title: "Void (B&W)"),
    ]
}

@available(iOS 16.0, *)
struct OpenTrouvailleCameraIntent: AppIntent {
    static var title: LocalizedStringResource = "Shoot with Trouvaille"
    static var description = IntentDescription("Launch directly into Trouvaille's 35mm film viewfinder with an optional film stock.")
    static var openAppWhenRun: Bool = true

    @Parameter(title: "Film Stock", default: .current)
    var stock: TrouvailleQuickStock

    static var parameterSummary: some ParameterSummary {
        Summary("Shoot \(\.$stock) in Trouvaille")
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        let urlString = stock == .current
            ? "trouvaille://camera"
            : "trouvaille://camera?stock=\(stock.rawValue)"
        if let url = URL(string: urlString) {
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
                "Shoot \(\.$stock) in \(.applicationName)",
            ],
            shortTitle: "Quick Shoot",
            systemImageName: "camera.aperture"
        )
    }
}
