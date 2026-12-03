import SwiftUI

struct MovieArtwork: View {
    @Environment(\.locale) private var locale
    @Environment(\.displayScale) private var displayScale
    var movie: Movie? = nil
    var width: CGFloat = 94
    var height: CGFloat = 138
    var useBackdropFallback = false

    var body: some View {
        let sources = MoviePosterSources(
            movie: movie, locale: locale, pixelWidth: width * displayScale,
            useBackdropFallback: useBackdropFallback
        )
        ZStack {
            RoundedRectangle(cornerRadius: 11).fill(BrandStyle.raised)
            if let localized = sources.hebrew {
                AsyncImage(url: localized) { phase in
                    if let image = phase.image {
                        image.resizable().scaledToFill()
                    } else if phase.error != nil {
                        standardArtwork(sources.standard)
                    } else {
                        fallback
                    }
                }
                .frame(width: width, height: height)
                .id(localized)
            } else {
                standardArtwork(sources.standard)
            }
        }
        .frame(width: width, height: height)
        .clipShape(RoundedRectangle(cornerRadius: 11))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(movie?.title(in: locale) ?? "Kartiseret movie card")
    }

    @ViewBuilder
    private func standardArtwork(_ url: URL?) -> some View {
        if let url {
            AsyncImage(url: url) { phase in
                if let image = phase.image {
                    image.resizable().scaledToFill()
                } else {
                    fallback
                }
            }
            .frame(width: width, height: height)
            .id(url)
        } else {
            fallback
        }
    }

    private var fallback: some View {
        ZStack {
            LinearGradient(colors: [BrandStyle.accent, BrandStyle.raised], startPoint: .topLeading, endPoint: .bottomTrailing)
            VStack(spacing: 8) {
                Image(systemName: "film").font(.system(size: min(width, height) * 0.20, weight: .semibold))
                Text(movie?.title(in: locale) ?? "KARTISERET")
                    .font(.system(size: min(width * 0.14, 12), weight: .bold, design: .rounded))
                    .multilineTextAlignment(.center).lineLimit(4).minimumScaleFactor(0.65)
            }
            .foregroundStyle(.white)
            .padding(.horizontal, max(4, width * 0.06))
        }
    }
}

struct MoviePosterSources {
    let hebrew: URL?
    let standard: URL?

    init(movie: Movie?, locale: Locale, pixelWidth: CGFloat, useBackdropFallback: Bool = false) {
        standard = Self.posterURL(movie?.imageSrc, srcSet: movie?.imageSrcSet, pixelWidth: pixelWidth)
            ?? (useBackdropFallback ? Self.posterURL(movie?.backdropSrc, srcSet: nil, pixelWidth: pixelWidth) : nil)
        let localized = locale.kartiseretIsHebrew
            ? Self.posterURL(movie?.hebrewPosterSrc, srcSet: movie?.hebrewPosterSrcSet, pixelWidth: pixelWidth)
            : nil
        hebrew = localized == standard ? nil : localized
    }

    private static func posterURL(_ source: String?, srcSet: String?, pixelWidth: CGFloat) -> URL? {
        // A source set belongs to its base poster. An empty source may represent a hidden poster.
        guard let baseURL = imageURL(source) else { return nil }
        let candidates = (srcSet ?? "").split(separator: ",").compactMap { entry -> (url: URL, width: Int)? in
            let parts = entry.split(whereSeparator: { $0.isWhitespace })
            guard parts.count == 2, parts[1].last == "w",
                  let width = Int(parts[1].dropLast()), width > 0,
                  let url = imageURL(String(parts[0])) else { return nil }
            return (url, width)
        }.sorted { $0.width < $1.width }
        return candidates.first { CGFloat($0.width) >= pixelWidth }?.url ?? candidates.last?.url ?? baseURL
    }

    private static func imageURL(_ source: String?) -> URL? {
        guard let value = source?.trimmingCharacters(in: .whitespacesAndNewlines),
              let url = AppConfiguration.imageURL(value),
              let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http",
              url.host != nil, url.user == nil, url.password == nil else { return nil }
        return url
    }
}

struct MovieRatingsView: View {
    let movie: Movie
    let sources: [String]
    var maxWidth: CGFloat? = nil
    var linksEnabled = true

    private var ratings: [MovieRatingBadge] { MovieRatingLogic.badges(for: movie, sources: sources) }

    var body: some View {
        if !ratings.isEmpty {
            Group {
                if let maxWidth {
                    ratingRow.frame(width: maxWidth, alignment: .leading)
                } else {
                    ratingRow.frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .accessibilityLabel("Movie ratings")
        }
    }

    private var ratingRow: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 7) {
                ForEach(ratings) { rating in
                    if linksEnabled, let url = rating.destination {
                        Link(destination: url) { badge(rating) }
                            .buttonStyle(.plain)
                    } else {
                        badge(rating)
                    }
                }
            }
            .padding(.vertical, 2)
        }
        .scrollIndicators(.hidden)
        .fixedSize(horizontal: false, vertical: true)
    }

    private func badge(_ rating: MovieRatingBadge) -> some View {
        HStack(spacing: 5) {
            Image(rating.logoName)
                .resizable()
                .scaledToFit()
                .frame(width: logoSize(for: rating.logoName).width, height: logoSize(for: rating.logoName).height)
            Text(rating.value)
                .foregroundStyle(.white)
                .font(.caption2.weight(.bold))
                .monospacedDigit()
        }
        .padding(.horizontal, 8).padding(.vertical, 6)
        .background(BrandStyle.raised, in: Capsule())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(rating.accessibilityLabel)
    }

    private func logoSize(for name: String) -> CGSize {
        switch name {
        case "RatingIMDb", "RatingTMDb": CGSize(width: 25, height: 14)
        case "RatingLetterboxd": CGSize(width: 17, height: 17)
        default: CGSize(width: 17, height: 19)
        }
    }
}

struct ShowtimeTicketMetrics: DynamicProperty {
    @ScaledMetric(relativeTo: .body) private var scale: CGFloat = 1

    var width: CGFloat { min(74 * max(scale, 1), 230) }
    var height: CGFloat { 39 * max(scale, 1) }
    var timeSize: CGFloat { 16 * scale }
    var badgeSize: CGFloat { 9 * scale }
    var bannerHeight: CGFloat { 22 * max(scale, 1) }
    var columns: [GridItem] {
        [GridItem(.adaptive(minimum: width, maximum: width), spacing: 7, alignment: .bottom)]
    }
}

struct ShowtimeTicket: View {
    let time: String
    let theme: ShowtimeTheme
    var screeningType: String? = nil
    var dubLanguage: String? = nil

    private var metrics = ShowtimeTicketMetrics()

    init(time: String, theme: ShowtimeTheme, screeningType: String?, dubLanguage: String?) {
        self.time = time
        self.theme = theme
        self.screeningType = screeningType
        self.dubLanguage = dubLanguage
    }

    var body: some View {
        ZStack {
            LinearGradient(
                colors: [Color(hex: theme.startHex), Color(hex: theme.endHex)],
                startPoint: .leading,
                endPoint: .trailing
            )
            .mask { Image("ShowtimeTicketMask").resizable() }

            Image("ShowtimeTicketOutline")
                .resizable()
                .renderingMode(.template)
                .foregroundStyle(.black.opacity(0.55))

            Text(time)
                .font(.system(size: metrics.timeSize, weight: .bold))
                .lineLimit(1)
                .minimumScaleFactor(0.85)
                .tracking(-0.32)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .foregroundStyle(.white)

            if let flagName = ShowtimeLogic.dubFlagAssetName(dubLanguage),
               ShowtimeLogic.dubbingBadge(dubLanguage) != nil {
                Image(flagName)
                    .resizable()
                    .scaledToFill()
                    .frame(width: 17, height: 13)
                    .clipShape(RoundedRectangle(cornerRadius: 2))
                    .background(.white, in: RoundedRectangle(cornerRadius: 2))
                    .overlay(RoundedRectangle(cornerRadius: 2).stroke(.black.opacity(0.85), lineWidth: 1))
                    .shadow(color: .black.opacity(0.22), radius: 3, y: 2)
                    .offset(x: 7 - metrics.width / 2, y: 3.5 - metrics.height / 2)
                    .accessibilityHidden(true)
            }

            if ShowtimeLogic.screeningTypeBadge(screeningType ?? "") != nil {
                Image(systemName: "star")
                    .font(.system(size: 9, weight: .semibold))
                    .foregroundStyle(BrandStyle.accent)
                    .frame(width: 17, height: 13)
                    .background(Color(hex: 0x0C0B14).opacity(0.9), in: Capsule())
                    .overlay(Capsule().stroke(.black.opacity(0.85), lineWidth: 1))
                    .shadow(color: .black.opacity(0.22), radius: 3, y: 2)
                    .offset(x: metrics.width / 2 - 7, y: 3.5 - metrics.height / 2)
                    .accessibilityHidden(true)
            }
        }
        .frame(width: metrics.width, height: metrics.height)
        .shadow(color: Color(hex: theme.accentHex).opacity(0.28), radius: 4, y: 2)
        .accessibilityHidden(true)
    }
}

struct ShowtimeTicketCell: View {
    let showtime: Showtime
    let theme: ShowtimeTheme

    private var metrics = ShowtimeTicketMetrics()

    init(showtime: Showtime, theme: ShowtimeTheme) {
        self.showtime = showtime
        self.theme = theme
    }

    private var technology: String? { ShowtimeLogic.technologyBadge(showtime.screeningTech) }

    var body: some View {
        VStack(spacing: -4) {
            if let technology {
                Text(technology)
                    .font(.system(size: metrics.badgeSize, weight: .medium).italic())
                    .tracking(-0.15)
                    .foregroundStyle(Color(hex: 0xECE7EA))
                    .lineLimit(1)
                    .truncationMode(.tail)
                    .padding(.horizontal, 5)
                    .padding(.top, 3)
                    .frame(width: metrics.width - 4, height: metrics.bannerHeight, alignment: .top)
                    .background(
                        LinearGradient(colors: [Color(hex: 0x756F73), Color(hex: 0x6B6468)], startPoint: .top, endPoint: .bottom),
                        in: UnevenRoundedRectangle(topLeadingRadius: 12, topTrailingRadius: 12)
                    )
                    .accessibilityHidden(true)
            }
            ShowtimeTicket(
                time: showtime.displayTime,
                theme: theme,
                screeningType: showtime.screeningType,
                dubLanguage: showtime.dubLanguage
            )
        }
        .frame(width: metrics.width, height: metrics.height + (technology == nil ? 0 : metrics.bannerHeight - 9), alignment: .bottom)
        .accessibilityHidden(true)
    }
}

struct MovieTileTitle: View {
    let title: String
    let movieID: String

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Group {
            if typeSize.isAccessibilitySize {
                label.fixedSize(horizontal: false, vertical: true)
            } else {
                label.lineLimit(2, reservesSpace: true)
            }
        }
        .accessibilityIdentifier("movie.title.\(movieID)")
    }

    private var label: some View {
        Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(.white)
    }
}

struct LoadingState: View {
    let message: String

    var body: some View {
        VStack(spacing: 12) {
            ProgressView().tint(BrandStyle.accent)
            Text(message).font(.subheadline).foregroundStyle(BrandStyle.secondary)
        }
        .frame(maxWidth: .infinity, minHeight: 170)
        .accessibilityElement(children: .combine)
    }
}

struct EmptyState: View {
    let title: String
    let message: String

    var body: some View {
        VStack(spacing: 8) {
            Image(systemName: "film.stack")
                .font(.title2)
                .foregroundStyle(BrandStyle.accent)
            Text(title).font(.headline).foregroundStyle(.white)
            Text(message).font(.subheadline).foregroundStyle(BrandStyle.secondary).multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity, minHeight: 170)
        .padding(20)
        .background(BrandStyle.surface, in: RoundedRectangle(cornerRadius: 18))
    }
}

struct ErrorState: View {
    let message: String
    let retry: () -> Void

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: "wifi.exclamationmark")
                .font(.title2)
                .foregroundStyle(BrandStyle.accent)
            Text("Couldn’t load this right now")
                .font(.headline)
                .foregroundStyle(.white)
            Text(message)
                .font(.subheadline)
                .foregroundStyle(BrandStyle.secondary)
                .multilineTextAlignment(.center)
            Button("Try again", action: retry)
                .buttonStyle(.borderedProminent)
                .tint(BrandStyle.accent)
                .accessibilityIdentifier("retryButton")
        }
        .frame(maxWidth: .infinity, minHeight: 210)
        .padding(20)
        .background(BrandStyle.surface, in: RoundedRectangle(cornerRadius: 18))
    }
}

struct InlineError: View {
    let message: String
    let retry: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundStyle(BrandStyle.accent)
            Text(message)
                .font(.caption)
                .foregroundStyle(BrandStyle.secondary)
                .lineLimit(2)
            Spacer(minLength: 0)
            Button("Retry", action: retry).font(.caption.weight(.semibold))
        }
        .padding(12)
        .background(BrandStyle.surface, in: RoundedRectangle(cornerRadius: 12))
    }
}

struct ReleaseCategoryPicker: View {
    @Binding var selection: ShowtimeLogic.ReleaseCategory
    let identifier: String

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Group {
            if typeSize.isAccessibilitySize {
                VStack(spacing: 8) {
                    ForEach(ShowtimeLogic.ReleaseCategory.allCases) { category in
                        let isSelected = selection == category
                        Button {
                            selection = category
                        } label: {
                            HStack(spacing: 12) {
                                Text(LocalizedStringKey(category.title))
                                    .font(.body.weight(.semibold))
                                    .fixedSize(horizontal: false, vertical: true)
                                Spacer(minLength: 0)
                                if isSelected {
                                    Image(systemName: "checkmark")
                                        .accessibilityHidden(true)
                                }
                            }
                            .padding(.horizontal, 14)
                            .padding(.vertical, 10)
                            .frame(minHeight: 44, alignment: .leading)
                            .foregroundStyle(.white)
                            .background(
                                isSelected ? BrandStyle.raised : BrandStyle.surface,
                                in: RoundedRectangle(cornerRadius: 12)
                            )
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(isSelected ? .isSelected : [])
                        .accessibilityIdentifier("\(identifier).\(category.rawValue)")
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Release category")
            } else {
                Picker("Release category", selection: $selection) {
                    ForEach(ShowtimeLogic.ReleaseCategory.allCases) { category in
                        Text(LocalizedStringKey(category.title)).tag(category)
                    }
                }
                .pickerStyle(.segmented)
            }
        }
        .accessibilityIdentifier(identifier)
    }
}
