import SwiftUI

struct HelpView: View {
    @Environment(\.locale) private var locale

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("For help using Kartiseret or information about privacy, use these links.")
                    .font(.subheadline)
                    .foregroundStyle(BrandStyle.secondary)
                    .padding(.bottom, 4)

                helpLink("Support", path: "/support", symbol: "questionmark.circle", id: "support")
                helpLink("Privacy Policy", path: "/privacy", symbol: "hand.raised", id: "privacyPolicy")
                helpLink("Accessibility", path: "/accessibility", symbol: "accessibility", id: "accessibility")
                helpLink("Terms of Use", path: "/terms", symbol: "doc.text", id: "terms")
                helpLink("Credits", path: "/attribution", symbol: "info.circle", id: "credits")
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 24)
            .frame(maxWidth: 680, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(BrandStyle.background)
        .navigationTitle("Help")
        .navigationBarTitleDisplayMode(.large)
    }

    private func helpLink(_ title: LocalizedStringKey, path: String, symbol: String, id: String) -> some View {
        let prefix = locale.kartiseretIsHebrew ? "/he" : ""
        return Link(destination: URL(string: "https://seret.site" + prefix + path)!) {
            HelpLinkRow(title: title, detail: "Visit seret.site", symbol: symbol)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("help.\(id)")
    }
}

private struct HelpLinkRow: View {
    let title: LocalizedStringKey
    let detail: LocalizedStringKey
    let symbol: String

    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: symbol)
                .font(.title3)
                .foregroundStyle(BrandStyle.accent)
                .frame(width: 28)

            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(.headline)
                    .foregroundStyle(.white)
                Text(detail)
                    .font(.caption)
                    .foregroundStyle(BrandStyle.secondary)
            }

            Spacer(minLength: 8)

            Image(systemName: "arrow.up.right")
                .font(.caption.weight(.semibold))
                .foregroundStyle(BrandStyle.secondary)
        }
        .padding(16)
        .background(BrandStyle.surface, in: RoundedRectangle(cornerRadius: 16))
        .contentShape(RoundedRectangle(cornerRadius: 16))
    }
}
