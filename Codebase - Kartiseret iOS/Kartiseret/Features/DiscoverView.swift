import SafariServices
import SwiftUI

struct DiscoverView: View {
    @Environment(\.locale) private var locale
    @Environment(\.scenePhase) private var scenePhase
    let isActive: Bool
    @Environment(AppStore.self) private var store
    @Environment(AccountStore.self) private var account
    @State private var showingSearch = false
    @State private var showingGiveaway = false
    @State private var giveawayDeadline: ContinuousClock.Instant?

    private var shouldPollGiveaway: Bool { isActive && scenePhase == .active }
    @State private var homepageFeatured: HomepageFeaturedData?
    @State private var featuredRequest = 0

    private var nowPlaying: [Movie] { account.displayedMovies(store.catalogs[.nowPlaying]?.data.movies ?? [], mode: .nowPlaying) }
    private var comingSoon: [Movie] { account.displayedMovies(store.catalogs[.comingSoon]?.data.movies ?? [], mode: .comingSoon) }
    private var newReleases: [Movie] { ShowtimeLogic.movies(nowPlaying, category: .newReleases) }
    private var reReleases: [Movie] { ShowtimeLogic.movies(nowPlaying, category: .reReleases) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                giveawayAnnouncement
                introduction
                catalogError
                featuredCarousel
                if !newReleases.isEmpty {
                    MovieShelf(title: "New Releases", subtitle: "Now Playing", movies: newReleases, mode: .nowPlaying)
                } else if store.catalogLoading.contains(.nowPlaying) {
                    LoadingState(message: "Finding what’s playing…")
                }
                if !comingSoon.isEmpty {
                    MovieShelf(title: "Coming Soon", subtitle: "On the horizon", movies: comingSoon, mode: .comingSoon)
                } else if store.catalogLoading.contains(.comingSoon) {
                    LoadingState(message: "Loading upcoming films…")
                }
                if !account.preferences.hideReReleases, !reReleases.isEmpty {
                    MovieShelf(title: "Re-Releases", subtitle: "Back on the big screen", movies: reReleases, mode: .nowPlaying)
                }
                if nowPlaying.isEmpty && comingSoon.isEmpty && !store.catalogLoading.contains(.nowPlaying) && !store.catalogLoading.contains(.comingSoon) {
                    EmptyState(title: "No movies available", message: "Pull down to refresh the catalogs.")
                }
            }
            .padding(.top, 12)
            .padding(.bottom, 28)
        }
        .background(BrandStyle.background)
        .navigationTitle("Kartiseret")
        .navigationBarTitleDisplayMode(.large)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { showingSearch = true } label: {
                    Image(systemName: "magnifyingglass").font(.headline)
                }
                .accessibilityLabel("Search movies")
                .accessibilityIdentifier("discover.search")
            }
        }
        .sheet(isPresented: $showingSearch) {
            NavigationStack {
                CatalogSearchView()
                    .navigationDestination(for: MovieRoute.self) { MovieDetailView(route: $0) }
            }
        }
        .sheet(isPresented: $showingGiveaway) {
            if let url = GiveawayCampaign.pageURL(in: locale) {
                GiveawayWebPage(url: url)
            }
        }
        .task(id: shouldPollGiveaway) {
            giveawayDeadline = nil
            if shouldPollGiveaway { await watchGiveaway() }
        }
        .task(id: isActive) {
            guard isActive else { return }
            async let featured: () = loadHomepageFeatured()
            await store.loadCatalog(.nowPlaying)
            guard !Task.isCancelled else { return }
            await store.loadCatalog(.comingSoon)
            await featured
        }
        .refreshable {
            async let featured: () = loadHomepageFeatured()
            await store.loadCatalog(.nowPlaying, forceRefresh: true)
            await store.loadCatalog(.comingSoon, forceRefresh: true)
            await featured
        }
    }

    @ViewBuilder
    private var giveawayAnnouncement: some View {
        if shouldPollGiveaway, let giveawayDeadline, giveawayDeadline > .now {
            Button {
                showingGiveaway = true
            } label: {
                Label("Win 2 movie tickets! Enter our launch giveaway", systemImage: "gift")
                    .font(.subheadline.weight(.semibold))
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(14)
                    .background(BrandStyle.surface, in: RoundedRectangle(cornerRadius: 12))
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 18)
            .accessibilityIdentifier("discover.giveaway")
        }
    }

    @MainActor
    private func watchGiveaway() async {
        let clock = ContinuousClock()
        while !Task.isCancelled {
            let started = clock.now
            let campaign = try? await store.api.loadGiveawayCampaign()
            guard !Task.isCancelled else { return }
            let deadline = campaign?.announcementDuration.map { started.advanced(by: .seconds($0)) }
            giveawayDeadline = deadline.flatMap { $0 > clock.now ? $0 : nil }
            let nextPoll = clock.now.advanced(by: .seconds(30))
            let wake = giveawayDeadline.map { min($0, nextPoll) } ?? nextPoll
            do {
                try await clock.sleep(until: wake)
            } catch {
                return
            }
            if let giveawayDeadline, giveawayDeadline <= .now {
                self.giveawayDeadline = nil
            }
        }
    }

    @MainActor
    private func loadHomepageFeatured() async {
        featuredRequest += 1
        let request = featuredRequest
        do {
            let featured = try await store.api.loadHomepageFeatured()
            if !Task.isCancelled, request == featuredRequest { homepageFeatured = featured }
        } catch {
            // Catalog shelves remain available when featured content cannot be loaded.
        }
    }

    @ViewBuilder
    private var featuredCarousel: some View {
        let upcoming = ShowtimeLogic.movies(comingSoon, category: .newReleases)
        let slides = homepageFeatured?.slides(nowPlaying: newReleases, comingSoon: upcoming, today: store.today) ?? []
        if !slides.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text("Featured").font(.title2.bold()).padding(.horizontal, 18)
                TabView {
                    ForEach(slides.indices, id: \.self) { index in
                        featuredCard(slides[index])
                            .padding(.horizontal, 18)
                            .padding(.bottom, 30)
                    }
                }
                .tabViewStyle(.page(indexDisplayMode: slides.count > 1 ? .always : .never))
                .frame(height: 260)
            }
            .accessibilityIdentifier("discover.featured")
        }
    }

    @ViewBuilder
    private func featuredCard(_ slide: HomepageFeaturedData.Slide) -> some View {
        switch slide {
        case .movie(let entry):
            NavigationLink(value: MovieRoute(mode: entry.mode, movieID: entry.movie.id, movie: entry.movie)) {
                HStack(alignment: .center, spacing: 16) {
                    MovieArtwork(movie: entry.movie, width: 104, height: 156, useBackdropFallback: true)
                    VStack(alignment: .leading, spacing: 8) {
                        Text(entry.movie.title(in: locale)).font(.title3.bold())
                        if let label = entry.label {
                            Text(label == "sci-fi" ? "Sci-Fi" : label.capitalized).font(.caption.bold())
                        }
                        Text(entry.ticketsOnSale ? "Tickets on sale" : "Coming Soon").font(.subheadline)
                    }
                    Spacer(minLength: 0)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .buttonStyle(.plain)
            .padding(14)
            .background(BrandStyle.surface, in: RoundedRectangle(cornerRadius: 16))
        case .promotion(let promotion):
            VStack(alignment: .leading, spacing: 10) {
                Text(promotion.title).font(.title3.bold())
                Text(promotion.body).font(.subheadline)
                if let label = promotion.ctaLabel, let destination = promotion.destination {
                    Link(label, destination: destination)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .background(BrandStyle.surface, in: RoundedRectangle(cornerRadius: 16))
        }
    }

    private var introduction: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("ISRAELI CINEMA, ALL IN ONE PLACE")
                .font(.caption.weight(.bold)).tracking(1.2).foregroundStyle(BrandStyle.accent)
            Text("Find your next\nnight at the movies.")
                .font(.system(size: 32, weight: .bold, design: .rounded))
                .foregroundStyle(.white)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 10) {
                Label(store.selectedCity, systemImage: "mappin.and.ellipse")
                Text("·").foregroundStyle(BrandStyle.secondary)
                Text("Showtimes, films, and local cinemas")
            }
            .font(.subheadline).foregroundStyle(BrandStyle.secondary)
            HStack(spacing: 10) {
                NavigationLink(value: CatalogMode.nowPlaying) {
                    Label("Now Playing", systemImage: "film")
                }
                .accessibilityIdentifier("discover.nowPlaying")
                NavigationLink(value: CatalogMode.comingSoon) {
                    Label("Coming Soon", systemImage: "calendar")
                }
                .accessibilityIdentifier("discover.comingSoon")
            }
            .buttonStyle(.bordered)
            .tint(BrandStyle.accent)
            .padding(.top, 3)
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 22)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background {
            LinearGradient(colors: [BrandStyle.raised, BrandStyle.background], startPoint: .topLeading, endPoint: .bottomTrailing)
        }
    }

    @ViewBuilder
    private var catalogError: some View {
        if let error = store.catalogErrors[.nowPlaying] ?? store.catalogErrors[.comingSoon] {
            InlineError(message: error) {
                Task {
                    await store.loadCatalog(.nowPlaying, forceRefresh: true)
                    await store.loadCatalog(.comingSoon, forceRefresh: true)
                }
            }
            .padding(.horizontal, 16)
        }
    }
}

private struct GiveawayWebPage: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> SFSafariViewController {
        SFSafariViewController(url: url)
    }

    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}

private struct MovieShelf: View {
    @Environment(\.locale) private var locale
    let title: String
    let subtitle: String
    let movies: [Movie]
    let mode: CatalogMode

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .lastTextBaseline) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(subtitle.uppercased()).font(.caption.weight(.bold)).tracking(1).foregroundStyle(BrandStyle.accent)
                    Text(title).font(.title2.weight(.bold)).foregroundStyle(.white)
                }
                Spacer()
                NavigationLink(value: mode) {
                    HStack(spacing: 4) { Text("See all"); Image(systemName: "chevron.right") }
                        .font(.subheadline.weight(.semibold))
                }
            }
            .padding(.horizontal, 18)
            ScrollView(.horizontal) {
                LazyHStack(alignment: .top, spacing: 14) {
                    ForEach(movies.prefix(12)) { movie in
                        NavigationLink(value: MovieRoute(mode: mode, movieID: movie.tmdbId)) {
                            VStack(alignment: .leading, spacing: 8) {
                                MovieArtwork(movie: movie, width: 132, height: 198)
                                    .overlay(alignment: .bottomLeading) {
                                        if movie.year > 0 {
                                            Text(String(movie.year))
                                                .font(.caption2.weight(.bold)).padding(.horizontal, 7).padding(.vertical, 4)
                                                .background(.black.opacity(0.7), in: Capsule()).padding(7)
                                        }
                                    }
                                Text(movie.title(in: locale)).font(.subheadline.weight(.semibold)).foregroundStyle(.white)
                                    .lineLimit(2, reservesSpace: true)
                                    .frame(width: 132, alignment: .leading)
                                    .accessibilityIdentifier("movie.title.\(movie.tmdbId)")
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("movie.\(movie.tmdbId)")
                    }
                }
                .padding(.horizontal, 18)
                .padding(.vertical, 2)
            }
            .scrollIndicators(.hidden)
        }
    }
}

private struct CatalogSearchView: View {
    @Environment(AppStore.self) private var store
    @Environment(AccountStore.self) private var account
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    private var results: [CatalogSearchResult] {
        let normalized = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard normalized.count >= 2 else { return [] }
        let candidates = [
            (account.displayedMovies(store.catalogs[.nowPlaying]?.data.movies ?? [], mode: .nowPlaying), CatalogMode.nowPlaying),
            (account.displayedMovies(store.catalogs[.comingSoon]?.data.movies ?? [], mode: .comingSoon), CatalogMode.comingSoon),
        ].flatMap { movies, mode in movies.map { ($0, mode) } }
        var seen = Set<String>()
        return candidates.compactMap { movie, mode -> (movie: Movie, mode: CatalogMode, score: Int)? in
            guard seen.insert(movie.tmdbId).inserted else { return nil }
            let title = movie.title.lowercased()
            let year = String(movie.year)
            let score: Int
            if title == normalized { score = 500 }
            else if title.hasPrefix(normalized) { score = 400 }
            else if title.contains(" \(normalized)") { score = 320 }
            else if title.contains(normalized) { score = 240 }
            else if year == normalized { score = 180 }
            else if "\(title) \(year)".contains(normalized) { score = 120 }
            else { score = 0 }
            return score > 0 ? (movie, mode, score) : nil
        }
        .sorted { $0.score == $1.score ? $0.movie.title < $1.movie.title : $0.score > $1.score }
        .prefix(20)
        .map { CatalogSearchResult(movie: $0.movie, mode: $0.mode) }
    }

    var body: some View {
        List {
            if query.trimmingCharacters(in: .whitespaces).count < 2 {
                ContentUnavailableView("Search movies", systemImage: "magnifyingglass", description: Text("Search Now Playing and Coming Soon by title or year."))
            } else if results.isEmpty {
                ContentUnavailableView.search(text: query)
            } else {
                ForEach(results) { result in
                    NavigationLink(value: MovieRoute(mode: result.mode, movieID: result.movie.tmdbId)) {
                        HStack(spacing: 12) {
                            MovieArtwork(movie: result.movie, width: 48, height: 72)
                            VStack(alignment: .leading, spacing: 4) {
                                Text(result.movie.title).font(.headline)
                                Text("\(result.mode.title) · \(result.movie.year)").font(.caption).foregroundStyle(.secondary)
                                MovieRatingsView(movie: result.movie, sources: account.preferences.ratingSources, linksEnabled: false)
                            }
                        }
                    }
                    .accessibilityIdentifier("search.result.\(result.movie.tmdbId)")
                }
            }
        }
        .searchable(text: $query, prompt: "Movie title or year")
        .scrollContentBackground(.hidden)
        .background(BrandStyle.background)
        .navigationTitle("Search")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        .task {
            await store.loadCatalog(.nowPlaying)
            await store.loadCatalog(.comingSoon)
        }
    }
}

private struct CatalogSearchResult: Identifiable {
    let movie: Movie
    let mode: CatalogMode
    var id: String { movie.tmdbId }
}
