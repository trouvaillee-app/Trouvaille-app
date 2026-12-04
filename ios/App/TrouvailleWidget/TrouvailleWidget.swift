import AppIntents
import SwiftUI
import WidgetKit

private struct TrouvailleWidgetEntry: TimelineEntry {
    let date: Date
}

private struct TrouvailleWidgetProvider: TimelineProvider {
    func placeholder(in context: Context) -> TrouvailleWidgetEntry {
        TrouvailleWidgetEntry(date: Date())
    }

    func getSnapshot(in context: Context, completion: @escaping (TrouvailleWidgetEntry) -> Void) {
        completion(TrouvailleWidgetEntry(date: Date()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<TrouvailleWidgetEntry>) -> Void) {
        completion(Timeline(entries: [TrouvailleWidgetEntry(date: Date())], policy: .never))
    }
}

private struct StockShortcut: Identifiable {
    let id: String
    let name: String
    let iso: String
    let tintA: Color
    let tintB: Color
}

private let featuredStocks: [StockShortcut] = [
    StockShortcut(
        id: "aster-400",
        name: "Reverie",
        iso: "ISO 400",
        tintA: Color(red: 0.28, green: 0.56, blue: 0.69),
        tintB: Color(red: 0.88, green: 0.72, blue: 0.46)
    ),
    StockShortcut(
        id: "dramatic-warm",
        name: "Metanoia",
        iso: "ISO 200",
        tintA: Color(red: 0.78, green: 0.46, blue: 0.24),
        tintB: Color(red: 0.94, green: 0.76, blue: 0.45)
    ),
    StockShortcut(
        id: "mono-dramatic",
        name: "Void",
        iso: "B&W 100",
        tintA: Color(red: 0.38, green: 0.40, blue: 0.44),
        tintB: Color(red: 0.88, green: 0.87, blue: 0.84)
    ),
]

private extension View {
    @ViewBuilder
    func accessoryClearBackground() -> some View {
        if #available(iOS 17.0, *) {
            self.containerBackground(for: .widget) { Color.clear }
        } else {
            self
        }
    }

    @ViewBuilder
    func widgetGlassBackground() -> some View {
        let bg = LinearGradient(
            colors: [
                Color(red: 0.16, green: 0.17, blue: 0.21),
                Color(red: 0.07, green: 0.08, blue: 0.10),
            ],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
        if #available(iOS 17.0, *) {
            self.containerBackground(for: .widget) { bg }
        } else {
            self.background(bg)
        }
    }
}

private struct TrouvailleWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: TrouvailleWidgetEntry

    var body: some View {
        switch family {
        case .accessoryCircular:
            ZStack {
                Circle()
                    .strokeBorder(Color.primary.opacity(0.35), lineWidth: 1.5)
                Image(systemName: "camera.aperture")
                    .font(.system(size: 24, weight: .regular))
            }
            .accessoryClearBackground()
            .widgetURL(URL(string: "trouvaille://camera"))

        case .accessoryRectangular:
            HStack(spacing: 8) {
                Image(systemName: "camera.aperture")
                    .font(.system(size: 20, weight: .medium))
                VStack(alignment: .leading, spacing: 1) {
                    Text("Trouvaille")
                        .font(.system(size: 14, weight: .semibold))
                    Text("35mm Camera")
                        .font(.system(size: 11, design: .monospaced))
                        .opacity(0.75)
                }
                Spacer(minLength: 0)
            }
            .accessoryClearBackground()
            .widgetURL(URL(string: "trouvaille://camera"))

        case .systemMedium:
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    HStack(spacing: 6) {
                        Image(systemName: "camera.aperture")
                            .font(.system(size: 13, weight: .medium))
                        Text("Trouvaille")
                            .font(.custom("Georgia-Italic", size: 17))
                    }
                    Spacer()
                    Text("35MM QUICK SHOOT")
                        .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                        .tracking(1.1)
                        .foregroundColor(Color.white.opacity(0.58))
                }
                .foregroundColor(Color.white)

                HStack(spacing: 8) {
                    ForEach(featuredStocks) { stock in
                        if let dest = URL(string: "trouvaille://camera?stock=\(stock.id)") {
                            Link(destination: dest) {
                                VStack(alignment: .leading, spacing: 6) {
                                    HStack {
                                        Circle()
                                            .fill(
                                                LinearGradient(
                                                    colors: [stock.tintA, stock.tintB],
                                                    startPoint: .topLeading,
                                                    endPoint: .bottomTrailing
                                                )
                                            )
                                            .frame(width: 14, height: 14)
                                        Spacer()
                                        Image(systemName: "arrow.up.right")
                                            .font(.system(size: 9, weight: .semibold))
                                            .foregroundColor(Color.white.opacity(0.5))
                                    }
                                    Spacer(minLength: 0)
                                    Text(stock.name)
                                        .font(.system(size: 13.5, weight: .semibold))
                                        .foregroundColor(Color.white)
                                        .lineLimit(1)
                                    Text(stock.iso)
                                        .font(.system(size: 9.5, weight: .medium, design: .monospaced))
                                        .foregroundColor(Color.white.opacity(0.6))
                                }
                                .padding(10)
                                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                                .background(
                                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                                        .fill(Color.white.opacity(0.08))
                                        .overlay(
                                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                                                .strokeBorder(Color.white.opacity(0.16), lineWidth: 1)
                                        )
                                )
                            }
                        }
                    }
                }
            }
            .padding(2)
            .widgetGlassBackground()
            .widgetURL(URL(string: "trouvaille://camera"))

        default:
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Image(systemName: "camera.aperture")
                        .font(.system(size: 22, weight: .regular))
                        .foregroundColor(Color.white)
                    Spacer()
                    Text("35MM")
                        .font(.system(size: 9.5, weight: .semibold, design: .monospaced))
                        .tracking(1.2)
                        .foregroundColor(Color.white.opacity(0.58))
                }
                Spacer()
                Text("Trouvaille")
                    .font(.custom("Georgia-Italic", size: 22))
                    .foregroundColor(Color.white)
                Text("Tap to shoot")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundColor(Color.white.opacity(0.65))
            }
            .padding(2)
            .widgetGlassBackground()
            .widgetURL(URL(string: "trouvaille://camera"))
        }
    }
}

struct TrouvailleCameraWidget: Widget {
    let kind: String = "TrouvailleCameraWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: TrouvailleWidgetProvider()) { entry in
            TrouvailleWidgetView(entry: entry)
        }
        .configurationDisplayName("Trouvaille 35mm")
        .description("Launch directly into Trouvaille's 35mm film camera or jump straight to a film stock.")
        .supportedFamilies([.accessoryCircular, .accessoryRectangular, .systemSmall, .systemMedium])
    }
}

@available(iOS 18.0, *)
struct LaunchTrouvailleControlIntent: AppIntent {
    static var title: LocalizedStringResource = "Open Trouvaille Camera"
    static var openAppWhenRun: Bool = true

    func perform() async throws -> some IntentResult {
        .result()
    }
}

@available(iOS 18.0, *)
struct TrouvailleCameraControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "com.syntheticae.trouvaille.control.camera") {
            ControlWidgetButton(action: LaunchTrouvailleControlIntent()) {
                Label("Trouvaille", systemImage: "camera.aperture")
            }
        }
        .displayName("Trouvaille Camera")
        .description("Open the 35mm film viewfinder immediately.")
    }
}

@main
struct TrouvailleWidgetBundle: WidgetBundle {
    var body: some Widget {
        TrouvailleCameraWidget()
        if #available(iOS 18.0, *) {
            TrouvailleCameraControl()
        }
    }
}
