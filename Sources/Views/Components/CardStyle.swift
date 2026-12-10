// Usage: Apply a Studio theme at the scene root and use card() for rounded surfaces.
import SwiftUI

enum StudioTheme: String, CaseIterable, Identifiable {
    case riceCake, sweetPotatoBalls = "eggplant" // Keep the saved selection from earlier releases.
    case mangoIce, friedStinkyTofu, bubbleTea, herbRiceCake, threeColorBeans

    static let preferenceKey = "studio.appearance.theme"
    static let toppingsKey = "studio.appearance.toppings"
    // Keep the white ice and brown sugar from the original palettes by default.
    static let defaultToppings = StudioTheme.mangoIce.toppingMask | StudioTheme.bubbleTea.toppingMask
    var id: String { rawValue }

    var title: String {
        switch self {
        case .riceCake: return "豬血糕"
        case .mangoIce: return "芒果冰"
        case .bubbleTea: return "珍奶"
        case .friedStinkyTofu: return "炸臭豆腐"
        case .herbRiceCake: return "草子粿"
        case .threeColorBeans: return "三色豆"
        case .sweetPotatoBalls: return "地瓜球"
        }
    }

    func subtitle(toppings: Int) -> String {
        let hasTopping = toppingEnabled(in: toppings)
        switch self {
        case .riceCake:
            return hasTopping ? tr("Dark plum and cilantro green", "深梅色與香菜綠")
                              : tr("Dark plum and peanut", "深梅色與花生暖色")
        case .mangoIce:
            return hasTopping ? tr("Mango gold and snow ice", "芒果金與雪花白")
                              : tr("Warm mango gold", "暖芒果金")
        case .bubbleTea:
            return hasTopping ? tr("Milk tea and brown sugar", "奶茶色與黑糖棕")
                              : tr("Light milk tea and soft tea brown", "淺奶茶色與柔和茶棕")
        case .sweetPotatoBalls:
            return tr("Toasted brown and amber", "焦糖棕與金黃")
        case .threeColorBeans: return tr("Pea green, sweet corn and carrot", "青豆綠、玉米黃與紅蘿蔔橘")
        case .herbRiceCake:
            return hasTopping ? tr("Herb green and toasted radish", "草葉綠與菜舖金棕") : tr("Herb green and red bean", "草葉綠與紅豆色")
        case .friedStinkyTofu:
            return hasTopping ? tr("Crispy gold with chili-red accents", "酥炸金黃配辣椒紅")
                              : tr("Fried stinky tofu · crispy gold", "酥炸金與豆腐奶油色")
        }
    }

    var toppingMask: Int {
        switch self {
        case .riceCake: return 1 << 0
        case .mangoIce: return 1 << 1
        case .bubbleTea: return 1 << 2
        case .friedStinkyTofu: return 1 << 3
        case .herbRiceCake: return 1 << 4
        case .threeColorBeans: return 0
        case .sweetPotatoBalls: return 0
        }
    }

    func toppingEnabled(in toppings: Int) -> Bool {
        toppings & toppingMask != 0
    }

    var toppingTitle: String? {
        switch self {
        case .riceCake: return tr("Add cilantro · 香菜", "加香菜")
        case .mangoIce: return tr("Add snow ice · 雪花", "加雪花")
        case .bubbleTea: return tr("Add pearls · 珍珠", "加珍珠")
        case .herbRiceCake, .threeColorBeans, .sweetPotatoBalls: return nil
        case .friedStinkyTofu: return tr("Make it spicy · 加辣", "加辣")
        }
    }

    func palette(toppings: Int) -> StudioPalette {
        let hasTopping = toppingEnabled(in: toppings)
        let colors: (background: UInt32, surface: UInt32, ink: UInt32, accent: UInt32)
        switch self {
        case .riceCake:
            colors = (0x21171C, 0x34242B, 0xFAEEE8, hasTopping ? 0xB8D698 : 0xF0B99A)
        case .mangoIce:
            colors = hasTopping ? (0xFFF0CF, 0xFFFAEF, 0x342712, 0x985000)
                                : (0xF4D995, 0xFDE6B4, 0x342712, 0x874600)
        case .bubbleTea:
            colors = hasTopping ? (0xEEE0D3, 0xFAF2E8, 0x31221D, 0x79452F)
                                : (0xF3E8DD, 0xFBF2E7, 0x35261F, 0x855840)
        case .sweetPotatoBalls:
            colors = (0x211710, 0x37281D, 0xFFF3DC, 0xFFBE5B)
        case .threeColorBeans:
            colors = (0xC4DEA0, 0xFFF0A9, 0x24351F, 0x973D0D)
        case .herbRiceCake:
            colors = (0xC3D397, 0xEEF2D9, 0x23331D, hasTopping ? 0x704313 : 0x792F46)
        case .friedStinkyTofu:
            colors = (0xFFD44F, 0xFFF1AE, 0x382B13, hasTopping ? 0xA42220 : 0x745000)
        }
        return StudioPalette(background: color(colors.background), surface: color(colors.surface),
                             ink: color(colors.ink), accent: color(colors.accent),
                             scheme: self == .riceCake || self == .sweetPotatoBalls ? .dark : .light)
    }

    private func color(_ hex: UInt32) -> Color {
        Color(red: Double((hex >> 16) & 255) / 255,
              green: Double((hex >> 8) & 255) / 255,
              blue: Double(hex & 255) / 255)
    }
}

struct StudioPalette {
    let background: Color
    let surface: Color
    let ink: Color
    let accent: Color
    let scheme: ColorScheme
}

private struct StudioThemeKey: EnvironmentKey {
    static let defaultValue = StudioTheme.riceCake.palette(toppings: StudioTheme.defaultToppings)
}

extension EnvironmentValues {
    var studioTheme: StudioPalette {
        get { self[StudioThemeKey.self] }
        set { self[StudioThemeKey.self] = newValue }
    }
}

struct CardStyle: ViewModifier {
    @Environment(\.studioTheme) private var theme
    var padding: CGFloat = 14

    func body(content: Content) -> some View {
        content
            .padding(padding)
            .background {
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .fill(theme.surface)
                    .overlay {
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .strokeBorder(theme.ink.opacity(0.11))
                    }
            }
    }
}

struct StudioProminentButtonStyle: ButtonStyle {
    @Environment(\.studioTheme) private var theme
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.callout.weight(.semibold))
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .foregroundStyle(enabled ? theme.background : theme.ink.opacity(0.65))
            .background(enabled ? theme.accent : theme.ink.opacity(0.12),
                        in: RoundedRectangle(cornerRadius: 10))
            .opacity(configuration.isPressed && enabled ? 0.82 : 1)
    }
}

extension View {
    func card(padding: CGFloat = 14) -> some View {
        modifier(CardStyle(padding: padding))
    }

    func studioAppearance(_ theme: StudioPalette) -> some View {
        environment(\.studioTheme, theme)
            .preferredColorScheme(theme.scheme)
            .tint(theme.accent)
            .accentColor(theme.accent)
    }
}

/// A simple left-aligned flow layout for the parameter chips.
struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 320
        var x: CGFloat = 0, y: CGFloat = 0, rowHeight: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width {
                x = 0
                y += rowHeight + spacing
                rowHeight = 0
            }
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
        }
        return CGSize(width: width, height: y + rowHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, rowHeight: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > bounds.minX, x + size.width > bounds.maxX {
                x = bounds.minX
                y += rowHeight + spacing
                rowHeight = 0
            }
            subview.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
        }
    }
}
