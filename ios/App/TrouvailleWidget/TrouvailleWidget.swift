import AppIntents
import SwiftUI
import WidgetKit

// MARK: - Shared Timeline & Film Stock Model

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

enum TrouvailleWidgetStock: String, AppEnum, Identifiable {
    case meraki = "cine-2383"
    case nemesis = "dramatic-neutral"
    case mirage = "teal-200"
    case solace = "eterna-3513"
    case aurelia = "portra-atelier"
    case voidMono = "mono-dramatic"

    var id: String { rawValue }

    static var typeDisplayRepresentation = TypeDisplayRepresentation(name: "Film Stock")

    static var caseDisplayRepresentations: [TrouvailleWidgetStock: DisplayRepresentation] = [
        .meraki: DisplayRepresentation(title: "Meraki (250D Cinema)"),
        .nemesis: DisplayRepresentation(title: "Nemesis (200 Dramatic)"),
        .mirage: DisplayRepresentation(title: "Mirage (200 Golden Dusk)"),
        .solace: DisplayRepresentation(title: "Solace (250 Soft Cinema)"),
        .aurelia: DisplayRepresentation(title: "Aurelia (400 Portrait)"),
        .voidMono: DisplayRepresentation(title: "Void (100 Mono B&W)"),
    ]

    static let featuredBlades: [TrouvailleWidgetStock] = [.meraki, .nemesis, .voidMono]

    var displayName: String {
        switch self {
        case .meraki: return "Meraki"
        case .nemesis: return "Nemesis"
        case .mirage: return "Mirage"
        case .solace: return "Solace"
        case .aurelia: return "Aurelia"
        case .voidMono: return "Void"
        }
    }

    var isoCode: String {
        switch self {
        case .meraki: return "250D"
        case .nemesis: return "200"
        case .mirage: return "200"
        case .solace: return "250"
        case .aurelia: return "400"
        case .voidMono: return "100"
        }
    }

    var rowCode: String {
        switch self {
        case .voidMono: return "B&W"
        default: return isoCode
        }
    }

    var categoryTag: String {
        switch self {
        case .meraki: return "Cinema"
        case .nemesis: return "Dramatic"
        case .mirage: return "Golden Dusk"
        case .solace: return "Soft Cinema"
        case .aurelia: return "Portrait"
        case .voidMono: return "Mono B&W"
        }
    }

    var shortTag: String {
        switch self {
        case .meraki: return "Cine"
        case .nemesis: return "Drama"
        case .mirage: return "Dusk"
        case .solace: return "Soft"
        case .aurelia: return "Film"
        case .voidMono: return "Mono"
        }
    }

    var gradTop: Color {
        switch self {
        case .meraki: return Color(red: 0.075, green: 0.235, blue: 0.224)
        case .nemesis: return Color(red: 0.118, green: 0.129, blue: 0.157)
        case .mirage: return Color(red: 0.102, green: 0.231, blue: 0.239)
        case .solace: return Color(red: 0.114, green: 0.173, blue: 0.169)
        case .aurelia: return Color(red: 0.231, green: 0.180, blue: 0.169)
        case .voidMono: return Color(red: 0.071, green: 0.075, blue: 0.086)
        }
    }

    var gradMid: Color {
        switch self {
        case .meraki: return Color(red: 0.227, green: 0.439, blue: 0.392)
        case .nemesis: return Color(red: 0.322, green: 0.337, blue: 0.376)
        case .mirage: return Color(red: 0.298, green: 0.478, blue: 0.447)
        case .solace: return Color(red: 0.322, green: 0.447, blue: 0.431)
        case .aurelia: return Color(red: 0.541, green: 0.427, blue: 0.388)
        case .voidMono: return Color(red: 0.267, green: 0.278, blue: 0.306)
        }
    }

    var gradBottom: Color {
        switch self {
        case .meraki: return Color(red: 0.698, green: 0.741, blue: 0.588)
        case .nemesis: return Color(red: 0.714, green: 0.694, blue: 0.651)
        case .mirage: return Color(red: 0.886, green: 0.706, blue: 0.514)
        case .solace: return Color(red: 0.824, green: 0.796, blue: 0.722)
        case .aurelia: return Color(red: 0.890, green: 0.796, blue: 0.722)
        case .voidMono: return Color(red: 0.812, green: 0.808, blue: 0.788)
        }
    }

    var barTop: Color {
        switch self {
        case .meraki: return Color(red: 0.780, green: 0.800, blue: 0.639)
        case .nemesis: return Color(red: 0.847, green: 0.827, blue: 0.788)
        case .mirage: return Color(red: 0.886, green: 0.706, blue: 0.514)
        case .solace: return Color(red: 0.824, green: 0.796, blue: 0.722)
        case .aurelia: return Color(red: 0.890, green: 0.796, blue: 0.722)
        case .voidMono: return Color(red: 0.953, green: 0.949, blue: 0.933)
        }
    }

    var barBottom: Color {
        switch self {
        case .meraki: return Color(red: 0.141, green: 0.361, blue: 0.341)
        case .nemesis: return Color(red: 0.275, green: 0.286, blue: 0.322)
        case .mirage: return Color(red: 0.176, green: 0.404, blue: 0.388)
        case .solace: return Color(red: 0.255, green: 0.388, blue: 0.373)
        case .aurelia: return Color(red: 0.478, green: 0.369, blue: 0.329)
        case .voidMono: return Color(red: 0.333, green: 0.353, blue: 0.392)
        }
    }

    var gradientColors: [Color] {
        [gradTop, gradMid, gradBottom]
    }

    var deepLinkURL: URL {
        URL(string: "trouvaille://camera?stock=\(rawValue)") ?? Self.cameraURL
    }

    static let cameraURL: URL = URL(string: "trouvaille://camera")!
}

// MARK: - Reusable Surfaces & Optical / Chromatic Primitives

private struct OpticalGlassSurface: View {
    var body: some View {
        ZStack {
            LinearGradient(
                colors: [
                    Color(red: 0.11, green: 0.13, blue: 0.18),
                    Color(red: 0.08, green: 0.09, blue: 0.13),
                    Color(red: 0.05, green: 0.06, blue: 0.09),
                ],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            RadialGradient(
                colors: [Color.white.opacity(0.18), Color.clear],
                center: .topLeading,
                startRadius: 4,
                endRadius: 150
            )
            RadialGradient(
                colors: [Color(red: 0.31, green: 0.60, blue: 0.56).opacity(0.24), Color.clear],
                center: .bottomTrailing,
                startRadius: 4,
                endRadius: 150
            )
        }
    }
}

private struct OpticalLensBarrel: View {
    @Environment(\.widgetRenderingMode) private var renderingMode
    let size: CGFloat
    let iconSize: CGFloat

    var body: some View {
        let isFullColor = renderingMode == .fullColor
        ZStack {
            if isFullColor {
                Circle()
                    .fill(
                        LinearGradient(
                            colors: [
                                Color(red: 0.15, green: 0.17, blue: 0.22),
                                Color(red: 0.05, green: 0.06, blue: 0.08),
                            ],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )

                Circle()
                    .fill(
                        RadialGradient(
                            colors: [
                                Color(red: 0.45, green: 0.84, blue: 0.78).opacity(0.34),
                                Color(red: 0.84, green: 0.69, blue: 0.46).opacity(0.16),
                                Color(red: 0.04, green: 0.05, blue: 0.07).opacity(0.92),
                            ],
                            center: UnitPoint(x: 0.35, y: 0.30),
                            startRadius: 2,
                            endRadius: size * 0.52
                        )
                    )
            } else {
                // Lock Screen .vibrant/.accented: solid sculpted frosted luminance layers
                Circle()
                    .fill(
                        LinearGradient(
                            colors: [
                                Color.primary.opacity(0.34),
                                Color.primary.opacity(0.14),
                            ],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )

                Circle()
                    .fill(
                        RadialGradient(
                            colors: [
                                Color.primary.opacity(0.36),
                                Color.clear,
                            ],
                            center: UnitPoint(x: 0.34, y: 0.28),
                            startRadius: 1,
                            endRadius: size * 0.48
                        )
                    )
                    .padding(size * 0.09)
            }

            Circle()
                .stroke(
                    isFullColor ? Color.white.opacity(0.22) : Color.primary.opacity(0.42),
                    style: StrokeStyle(lineWidth: 1, dash: [2, 4.5])
                )
                .padding(2.5)

            Circle()
                .strokeBorder(
                    isFullColor ? Color.white.opacity(0.26) : Color.primary.opacity(0.40),
                    lineWidth: 1
                )
                .padding(size * 0.12)

            Circle()
                .trim(from: 0.60, to: 0.88)
                .stroke(
                    isFullColor ? Color(red: 0.65, green: 0.89, blue: 0.84).opacity(0.76) : Color.primary,
                    style: StrokeStyle(lineWidth: 1.6, lineCap: .round)
                )
                .padding(size * 0.12)
                .widgetAccentable()

            Circle()
                .strokeBorder(
                    LinearGradient(
                        colors: [
                            (isFullColor ? Color.white : Color.primary).opacity(0.38),
                            (isFullColor ? Color.white : Color.primary).opacity(0.08),
                        ],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    ),
                    lineWidth: 1
                )

            Image(systemName: "camera.aperture")
                .font(.system(size: iconSize, weight: isFullColor ? .regular : .medium))
                .foregroundColor(isFullColor ? Color.white.opacity(0.94) : Color.primary)
        }
        .frame(width: size, height: size)
        .shadow(color: isFullColor ? Color.black.opacity(0.42) : .clear, radius: 8, x: 0, y: 4)
    }
}

private struct ChromaticBladeCard: View {
    let stock: TrouvailleWidgetStock
    let compact: Bool

    var body: some View {
        let radius: CGFloat = compact ? 16 : 20
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 3) {
                Image(systemName: "camera.aperture")
                    .font(.system(size: compact ? 10.5 : 12.5, weight: .medium))
                    .foregroundColor(Color.white.opacity(0.86))
                Spacer(minLength: 2)
                Text(stock.isoCode)
                    .font(.system(size: compact ? 8.5 : 9.5, weight: .semibold, design: .monospaced))
                    .monospacedDigit()
                    .foregroundColor(Color.white.opacity(0.80))
                    .lineLimit(1)
            }

            Spacer(minLength: 0)

            VStack(alignment: .leading, spacing: 1.5) {
                Text(stock.displayName)
                    .font(.system(size: compact ? 12.5 : 14.5, weight: .bold))
                    .foregroundColor(.white)
                    .lineLimit(1)
                    .minimumScaleFactor(0.78)
                Text(compact ? stock.shortTag : stock.categoryTag)
                    .font(.system(size: compact ? 9 : 10, weight: .medium))
                    .foregroundColor(Color.white.opacity(0.78))
                    .lineLimit(1)
            }
        }
        .padding(compact ? 9 : 11)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .background(
            LinearGradient(
                colors: stock.gradientColors,
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
        )
        .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: radius, style: .continuous)
                .strokeBorder(
                    LinearGradient(
                        colors: [Color.white.opacity(0.28), Color.white.opacity(0.08)],
                        startPoint: .top,
                        endPoint: .bottom
                    ),
                    lineWidth: 0.9
                )
        )
    }
}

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
    func opticalGlassWidgetBackground() -> some View {
        if #available(iOS 17.0, *) {
            self.containerBackground(for: .widget) { OpticalGlassSurface() }
        } else {
            self.background(OpticalGlassSurface())
        }
    }

    @ViewBuilder
    func chromaticWidgetBackground(colors: [Color]) -> some View {
        let bg = LinearGradient(colors: colors, startPoint: .topLeading, endPoint: .bottomTrailing)
        if #available(iOS 17.0, *) {
            self.containerBackground(for: .widget) { bg }
        } else {
            self.background(bg)
        }
    }

    @ViewBuilder
    func obsidianShellWidgetBackground() -> some View {
        let bg = Color(red: 0.055, green: 0.062, blue: 0.080)
        if #available(iOS 17.0, *) {
            self.containerBackground(for: .widget) { bg }
        } else {
            self.background(bg)
        }
    }
}

// MARK: - 1. Optical Glass Widget (Home Small/Medium + Lock Circular/Rectangular)

private struct TrouvailleOpticalGlassView: View {
    @Environment(\.widgetFamily) private var family
    let entry: TrouvailleWidgetEntry

    var body: some View {
        switch family {
        case .accessoryCircular:
            OpticalLensBarrel(size: 52, iconSize: 21)
                .accessoryClearBackground()
                .widgetURL(TrouvailleWidgetStock.cameraURL)

        case .accessoryRectangular:
            HStack(spacing: 9) {
                OpticalLensBarrel(size: 38, iconSize: 16)

                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 5) {
                        Text("Trouvaille")
                            .font(.system(size: 14, weight: .semibold))
                            .lineLimit(1)
                        Text("35MM")
                            .font(.system(size: 8.5, weight: .bold, design: .monospaced))
                            .padding(.horizontal, 4.5)
                            .padding(.vertical, 1.5)
                            .background(Capsule().fill(Color.primary.opacity(0.16)))
                            .widgetAccentable()
                    }
                    Text("f/2.0 · Tap to shoot")
                        .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                        .opacity(0.72)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .accessoryClearBackground()
            .widgetURL(TrouvailleWidgetStock.cameraURL)

        case .systemMedium:
            HStack(spacing: 10) {
                Link(destination: TrouvailleWidgetStock.cameraURL) {
                    VStack(spacing: 6) {
                        Spacer(minLength: 0)
                        OpticalLensBarrel(size: 64, iconSize: 21)
                        Spacer(minLength: 0)
                        VStack(spacing: 1) {
                            Text("Trouvaille")
                                .font(.system(size: 12.5, weight: .semibold))
                                .foregroundColor(.white)
                                .lineLimit(1)
                            Text("35MM · LIVE")
                                .font(.system(size: 8.5, weight: .semibold, design: .monospaced))
                                .tracking(0.6)
                                .foregroundColor(Color.white.opacity(0.58))
                                .lineLimit(1)
                        }
                    }
                    .padding(.vertical, 8)
                    .padding(.horizontal, 8)
                    .frame(width: 106)
                    .frame(maxHeight: .infinity)
                    .background(
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .fill(Color.white.opacity(0.06))
                            .overlay(
                                RoundedRectangle(cornerRadius: 18, style: .continuous)
                                    .strokeBorder(Color.white.opacity(0.14), lineWidth: 1)
                            )
                    )
                }

                VStack(spacing: 6) {
                    ForEach(TrouvailleWidgetStock.featuredBlades) { stock in
                        Link(destination: stock.deepLinkURL) {
                            HStack(spacing: 8) {
                                Capsule()
                                    .fill(
                                        LinearGradient(
                                            colors: [stock.barTop, stock.barBottom],
                                            startPoint: .top,
                                            endPoint: .bottom
                                        )
                                    )
                                    .frame(width: 4, height: 21)

                                Text(stock.displayName)
                                    .font(.system(size: 13, weight: .semibold))
                                    .foregroundColor(.white)
                                    .lineLimit(1)

                                Spacer(minLength: 4)

                                Text(stock.rowCode)
                                    .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                                    .monospacedDigit()
                                    .foregroundColor(Color.white.opacity(0.62))

                                Image(systemName: "chevron.right")
                                    .font(.system(size: 10, weight: .semibold))
                                    .foregroundColor(Color.white.opacity(0.45))
                            }
                            .padding(.horizontal, 10)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .background(
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .fill(Color.white.opacity(0.09))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                                            .strokeBorder(Color.white.opacity(0.14), lineWidth: 1)
                                    )
                            )
                        }
                    }
                }
            }
            .opticalGlassWidgetBackground()
            .widgetURL(TrouvailleWidgetStock.cameraURL)

        default:
            VStack(spacing: 0) {
                Spacer(minLength: 0)
                OpticalLensBarrel(size: 80, iconSize: 24)
                Spacer(minLength: 6)
                HStack(alignment: .center) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text("35mm")
                            .font(.system(size: 14, weight: .semibold))
                            .foregroundColor(.white)
                        Text("f/2.0")
                            .font(.system(size: 10, weight: .medium, design: .monospaced))
                            .monospacedDigit()
                            .foregroundColor(Color.white.opacity(0.58))
                    }
                    Spacer(minLength: 4)
                    Text("Shoot")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundColor(Color(red: 0.055, green: 0.063, blue: 0.082))
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(Capsule().fill(Color.white.opacity(0.92)))
                }
            }
            .opticalGlassWidgetBackground()
            .widgetURL(TrouvailleWidgetStock.cameraURL)
        }
    }
}

struct TrouvailleCameraWidget: Widget {
    let kind: String = "TrouvailleCameraWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: TrouvailleWidgetProvider()) { entry in
            TrouvailleOpticalGlassView(entry: entry)
        }
        .configurationDisplayName("Optical Glass")
        .description("Liquid Glass 35mm concentric lens with quick film stock rows for Home & Lock Screen.")
        .supportedFamilies([.accessoryCircular, .accessoryRectangular, .systemSmall, .systemMedium])
    }
}

// MARK: - 2. Chromatic Film Blades Widget (iOS 17+ Configurable Home + Lock Screen)

@available(iOS 17.0, *)
struct TrouvailleChromaticConfig: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Chromatic Film Stock"
    static var description = IntentDescription("Choose which Engine v5 film stock opens when you tap the widget.")

    @Parameter(title: "Film Stock", default: .meraki)
    var stock: TrouvailleWidgetStock
}

@available(iOS 17.0, *)
private struct TrouvailleChromaticEntry: TimelineEntry {
    let date: Date
    let stock: TrouvailleWidgetStock
}

@available(iOS 17.0, *)
private struct TrouvailleChromaticProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> TrouvailleChromaticEntry {
        TrouvailleChromaticEntry(date: Date(), stock: .meraki)
    }

    func snapshot(for configuration: TrouvailleChromaticConfig, in context: Context) async -> TrouvailleChromaticEntry {
        TrouvailleChromaticEntry(date: Date(), stock: configuration.stock)
    }

    func timeline(for configuration: TrouvailleChromaticConfig, in context: Context) async -> Timeline<TrouvailleChromaticEntry> {
        Timeline(entries: [TrouvailleChromaticEntry(date: Date(), stock: configuration.stock)], policy: .never)
    }
}

@available(iOS 17.0, *)
private struct TrouvailleChromaticView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.widgetRenderingMode) private var renderingMode
    let entry: TrouvailleChromaticEntry

    var body: some View {
        let isFullColor = renderingMode == .fullColor
        switch family {
        case .accessoryCircular:
            ZStack {
                if isFullColor {
                    LinearGradient(
                        colors: entry.stock.gradientColors,
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                } else {
                    AccessoryWidgetBackground()
                    LinearGradient(
                        colors: [
                            Color.primary.opacity(0.28),
                            Color.primary.opacity(0.06),
                        ],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                }

                OpticalLensBarrel(size: 46, iconSize: 18)
            }
            .clipShape(Circle())
            .accessoryClearBackground()
            .widgetURL(entry.stock.deepLinkURL)

        case .accessoryRectangular:
            ZStack(alignment: .leading) {
                if isFullColor {
                    LinearGradient(
                        colors: entry.stock.gradientColors,
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                } else {
                    AccessoryWidgetBackground()
                    LinearGradient(
                        colors: [
                            Color.primary.opacity(0.30),
                            Color.primary.opacity(0.12),
                            Color.primary.opacity(0.04),
                        ],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                }

                HStack(spacing: 8) {
                    OpticalLensBarrel(size: 36, iconSize: 15)

                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 4) {
                            Text("Trouvaille")
                                .font(.system(size: 13.5, weight: .semibold))
                                .lineLimit(1)
                            Text("35MM")
                                .font(.system(size: 8, weight: .bold, design: .monospaced))
                                .padding(.horizontal, 4)
                                .padding(.vertical, 1.5)
                                .background(
                                    Capsule().fill(
                                        (isFullColor ? Color.white : Color.primary).opacity(0.18)
                                    )
                                )
                            Spacer(minLength: 2)
                            Text(entry.stock.displayName)
                                .font(.system(size: 8.5, weight: .bold, design: .monospaced))
                                .lineLimit(1)
                                .widgetAccentable()
                        }
                        Text("f/2.0 · Tap to shoot")
                            .font(.system(size: 10, weight: .medium, design: .monospaced))
                            .opacity(0.78)
                            .lineLimit(1)
                    }
                    .foregroundColor(isFullColor ? .white : .primary)
                }
                .padding(.horizontal, 9)
                .padding(.vertical, 6)
            }
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(
                        (isFullColor ? Color.white : Color.primary).opacity(0.22),
                        lineWidth: 0.8
                    )
            )
            .accessoryClearBackground()
            .widgetURL(entry.stock.deepLinkURL)

        case .systemMedium:
            HStack(spacing: 6) {
                ForEach(TrouvailleWidgetStock.featuredBlades) { stock in
                    Link(destination: stock.deepLinkURL) {
                        ChromaticBladeCard(stock: stock, compact: false)
                    }
                }
            }
            .padding(6)
            .obsidianShellWidgetBackground()
            .widgetURL(TrouvailleWidgetStock.cameraURL)

        default:
            ZStack(alignment: .topTrailing) {
                Text("35")
                    .font(.system(size: 72, weight: .bold, design: .rounded))
                    .foregroundColor(Color.white.opacity(0.13))
                    .offset(x: 6, y: -14)

                VStack(alignment: .leading, spacing: 0) {
                    HStack {
                        ZStack {
                            Circle()
                                .fill(Color.white.opacity(0.18))
                            Image(systemName: "camera.aperture")
                                .font(.system(size: 15, weight: .medium))
                                .foregroundColor(.white)
                        }
                        .frame(width: 30, height: 30)

                        Spacer()

                        Text(entry.stock.isoCode)
                            .font(.system(size: 10, weight: .semibold, design: .monospaced))
                            .monospacedDigit()
                            .foregroundColor(Color.white.opacity(0.84))
                    }

                    Spacer(minLength: 0)

                    Text(entry.stock.displayName)
                        .font(.system(size: 20, weight: .bold))
                        .foregroundColor(.white)
                        .lineLimit(1)
                        .minimumScaleFactor(0.85)
                    Text("Tap to shoot · 35mm")
                        .font(.system(size: 10.5, weight: .medium))
                        .foregroundColor(Color.white.opacity(0.82))
                        .lineLimit(1)
                }
                .padding(14)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            }
            .chromaticWidgetBackground(colors: entry.stock.gradientColors)
            .widgetURL(entry.stock.deepLinkURL)
        }
    }
}

@available(iOS 17.0, *)
struct TrouvailleChromaticWidget: Widget {
    let kind: String = "TrouvailleChromaticWidget"

    var body: some WidgetConfiguration {
        AppIntentConfiguration(
            kind: kind,
            intent: TrouvailleChromaticConfig.self,
            provider: TrouvailleChromaticProvider()
        ) { entry in
            TrouvailleChromaticView(entry: entry)
        }
        .configurationDisplayName("Chromatic Film")
        .description("Full-bleed film emulsion gradients and 3 edge-to-edge preset blades. Edit widget to choose your stock.")
        .supportedFamilies([.accessoryCircular, .accessoryRectangular, .systemSmall, .systemMedium])
        .contentMarginsDisabled()
    }
}

// MARK: - 3. Optical + Blades Blend Widget (systemMedium)

@available(iOS 17.0, *)
private struct TrouvailleOpticalBladesView: View {
    let entry: TrouvailleWidgetEntry

    var body: some View {
        HStack(spacing: 6) {
            Link(destination: TrouvailleWidgetStock.cameraURL) {
                VStack(spacing: 5) {
                    Spacer(minLength: 0)
                    OpticalLensBarrel(size: 74, iconSize: 24)
                    Spacer(minLength: 0)
                    VStack(spacing: 1) {
                        Text("Trouvaille")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundColor(.white)
                            .lineLimit(1)
                        Text("35MM")
                            .font(.system(size: 9, weight: .semibold, design: .monospaced))
                            .tracking(0.8)
                            .foregroundColor(Color.white.opacity(0.62))
                    }
                }
                .padding(.vertical, 10)
                .padding(.horizontal, 8)
                .frame(width: 112)
                .frame(maxHeight: .infinity)
                .background(OpticalGlassSurface())
                .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 20, style: .continuous)
                        .strokeBorder(
                            LinearGradient(
                                colors: [Color.white.opacity(0.28), Color.white.opacity(0.08)],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            ),
                            lineWidth: 1
                        )
                )
            }

            HStack(spacing: 5) {
                ForEach(TrouvailleWidgetStock.featuredBlades) { stock in
                    Link(destination: stock.deepLinkURL) {
                        ChromaticBladeCard(stock: stock, compact: true)
                    }
                }
            }
        }
        .padding(6)
        .obsidianShellWidgetBackground()
        .widgetURL(TrouvailleWidgetStock.cameraURL)
    }
}

@available(iOS 17.0, *)
struct TrouvailleOpticalBladesWidget: Widget {
    let kind: String = "TrouvailleOpticalBladesWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: TrouvailleWidgetProvider()) { entry in
            TrouvailleOpticalBladesView(entry: entry)
        }
        .configurationDisplayName("Optical + Blades")
        .description("Big Apple Optical Glass 35mm lens paired with 3 edge-to-edge Chromatic Film Blades.")
        .supportedFamilies([.systemMedium])
        .contentMarginsDisabled()
    }
}

// MARK: - 4. iOS 18 Control Center & Lock Screen Corner Control

@available(iOS 18.0, *)
enum TrouvailleControlStock: String, AppEnum {
    case current = "current"
    case meraki = "cine-2383"
    case nemesis = "dramatic-neutral"
    case mirage = "teal-200"
    case solace = "eterna-3513"
    case aurelia = "portra-atelier"
    case voidMono = "mono-dramatic"

    static var typeDisplayRepresentation = TypeDisplayRepresentation(name: "Film Stock")

    static var caseDisplayRepresentations: [TrouvailleControlStock: DisplayRepresentation] = [
        .current: DisplayRepresentation(title: "Current Stock"),
        .meraki: DisplayRepresentation(title: "Meraki"),
        .nemesis: DisplayRepresentation(title: "Nemesis"),
        .mirage: DisplayRepresentation(title: "Mirage"),
        .solace: DisplayRepresentation(title: "Solace"),
        .aurelia: DisplayRepresentation(title: "Aurelia"),
        .voidMono: DisplayRepresentation(title: "Void"),
    ]

    var shortLabel: String {
        switch self {
        case .current: return "Trouvaille"
        case .meraki: return "Meraki"
        case .nemesis: return "Nemesis"
        case .mirage: return "Mirage"
        case .solace: return "Solace"
        case .aurelia: return "Aurelia"
        case .voidMono: return "Void"
        }
    }
}

@available(iOS 18.0, *)
struct TrouvailleControlConfig: ControlConfigurationIntent {
    static var title: LocalizedStringResource = "Quick Shoot Stock"

    @Parameter(title: "Film Stock", default: .current)
    var stock: TrouvailleControlStock
}

@available(iOS 18.0, *)
struct LaunchTrouvailleControlIntent: AppIntent {
    static var title: LocalizedStringResource = "Open Trouvaille Camera"
    static var openAppWhenRun: Bool = true

    @Parameter(title: "Film Stock", default: .current)
    var stock: TrouvailleControlStock

    init() {
        self.stock = .current
    }

    init(stock: TrouvailleControlStock) {
        self.stock = stock
    }

    func perform() async throws -> some IntentResult & OpensIntent {
        let urlString = stock == .current
            ? "trouvaille://camera"
            : "trouvaille://camera?stock=\(stock.rawValue)"
        let target = URL(string: urlString) ?? TrouvailleWidgetStock.cameraURL
        return .result(opensIntent: OpenURLIntent(target))
    }
}

@available(iOS 18.0, *)
struct TrouvailleControlProvider: AppIntentControlValueProvider {
    func previewValue(configuration: TrouvailleControlConfig) -> TrouvailleControlStock {
        configuration.stock
    }

    func currentValue(configuration: TrouvailleControlConfig) async throws -> TrouvailleControlStock {
        configuration.stock
    }
}

@available(iOS 18.0, *)
struct TrouvailleCameraControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        AppIntentControlConfiguration(
            kind: "com.syntheticae.trouvaille.control.camera",
            provider: TrouvailleControlProvider()
        ) { selectedStock in
            ControlWidgetButton(action: LaunchTrouvailleControlIntent(stock: selectedStock)) {
                Label(selectedStock.shortLabel, systemImage: "camera.aperture")
            }
        }
        .displayName("Trouvaille Camera")
        .description("Launch directly into Trouvaille's 35mm viewfinder or a chosen Engine v5 film stock.")
    }
}

// MARK: - Widget Bundle

@main
struct TrouvailleWidgetBundle: WidgetBundle {
    var body: some Widget {
        TrouvailleCameraWidget()
        if #available(iOS 17.0, *) {
            TrouvailleChromaticWidget()
        }
        if #available(iOS 17.0, *) {
            TrouvailleOpticalBladesWidget()
        }
        if #available(iOS 18.0, *) {
            TrouvailleCameraControl()
        }
    }
}
