import SwiftUI

struct DiscoverView: View {
    @Environment(\.locale) private var locale
    @Environment(\.scenePhase) private var scenePhase
    let isActive: Bool
    @Environment(AppStore.self) private var store
    @Environment(AccountStore.self) private var account
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .largeTitle) private var introductionTitleSize: CGFloat = 32
    @State private var showingSearch = false
    @State private var giveaway = GiveawayPageState()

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
                    .navigationDestination(for: CinemathequeSearchRoute.self) { CinemathequeSearchProgramme(route: $0) }
            }
        }
        .task(id: shouldPollGiveaway) {
            if shouldPollGiveaway { await giveaway.watch(api: store.api) }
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
        if shouldPollGiveaway, giveaway.showsAnnouncement {
            NavigationLink(value: GiveawayRoute(isHebrew: locale.kartiseretIsHebrew)) {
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
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
            : AnyLayout(HStackLayout(spacing: 10))

        return VStack(alignment: .leading, spacing: 10) {
            Text("ISRAELI CINEMA, ALL IN ONE PLACE")
                .font(.caption.weight(.bold)).tracking(1.2).foregroundStyle(BrandStyle.accent)
            Text("Find your next\nnight at the movies.")
                .font(.system(size: introductionTitleSize, weight: .bold, design: .rounded))
                .foregroundStyle(.white)
                .fixedSize(horizontal: false, vertical: true)
            layout {
                Label(store.selectedCity, systemImage: "mappin.and.ellipse")
                if !typeSize.isAccessibilitySize { Text("·").foregroundStyle(BrandStyle.secondary) }
                Text("Showtimes, films, and local cinemas")
            }
            .font(.subheadline).foregroundStyle(BrandStyle.secondary)
            layout {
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

struct GiveawayRoute: Hashable, Sendable {
    let isHebrew: Bool
}

@MainActor
@Observable
private final class GiveawayPageState {
    private(set) var campaign: GiveawayCampaign?
    private(set) var status: GiveawayCampaign.Status?
    private(set) var failed = false
    private(set) var submitting = false
    private(set) var entryResult: GiveawayEntryResult?
    private(set) var entryFailed = false
    private var deadline: ContinuousClock.Instant?
    private var revision = 0

    var acceptsEntries: Bool { !failed && status == .active && deadline.map { $0 > .now } == true }
    var showsAnnouncement: Bool { acceptsEntries && campaign?.announcementEnabled == true }

    func watch(api: any KartiseretAPI) async {
        let clock = ContinuousClock()
        while !Task.isCancelled {
            let started = clock.now
            let requestedRevision = revision
            do {
                let loaded = try await api.loadGiveawayCampaign()
                guard !Task.isCancelled else { return }
                if requestedRevision == revision, !submitting {
                    campaign = loaded
                    status = loaded?.status
                    failed = loaded == nil
                    deadline = loaded?.entryDuration.map { started.advanced(by: .seconds($0)) }
                    closeExpiredCampaign(at: clock.now)
                }
            } catch {
                guard !Task.isCancelled else { return }
                if requestedRevision == revision, !submitting { failed = true }
            }

            let nextPoll = clock.now.advanced(by: .seconds(30))
            let wake = deadline.map { $0 > clock.now ? min($0, nextPoll) : nextPoll } ?? nextPoll
            do { try await clock.sleep(until: wake) }
            catch { return }
            closeExpiredCampaign(at: clock.now)
        }
    }

    func submit(email: String, api: any KartiseretAPI) async {
        guard acceptsEntries, !submitting, entryResult != .accepted else { return }
        submitting = true
        revision += 1
        entryResult = nil
        entryFailed = false
        defer { submitting = false }
        do {
            let result = try await api.enterGiveaway(email: email)
            entryResult = result
            if case .unavailable(let remoteStatus) = result {
                status = remoteStatus
                deadline = nil
            }
        } catch {
            entryFailed = true
        }
    }

    private func closeExpiredCampaign(at instant: ContinuousClock.Instant) {
        if status == .active, let deadline, deadline <= instant {
            status = .closed
            self.deadline = nil
        }
    }
}

struct GiveawayPage: View {
    @Environment(AppStore.self) private var store
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss
    @State private var giveaway = GiveawayPageState()
    @State private var isHebrew: Bool
    @State private var email = ""
    @FocusState private var emailFocused: Bool

    init(route: GiveawayRoute) {
        _isHebrew = State(initialValue: route.isHebrew)
    }

    private var locale: Locale { Locale(identifier: isHebrew ? "he-IL" : "en-IL") }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Label("Win two movie tickets", systemImage: "gift")
                    .font(.title.bold())
                Text("To celebrate Kartiseret’s launch, one winner will receive two movie tickets.")
                    .foregroundStyle(.secondary)
                if let endsAt = giveaway.campaign?.endsAt {
                    Text("Entries close \(formattedDeadline(endsAt)) (Israel time)")
                }
                if giveaway.acceptsEntries, giveaway.entryResult != .accepted {
                    entryForm
                }
                if let message {
                    Text(message)
                        .accessibilityIdentifier("giveaway.status")
                }
                if giveaway.entryResult == .accepted {
                    Button("Explore Kartiseret") { dismiss() }
                }
                DisclosureGroup("Giveaway terms and privacy") {
                    Text("The winner will be drawn at random after entries close and contacted by email. We use your email only to administer the giveaway.")
                        .foregroundStyle(.secondary)
                        .padding(.top, 8)
                }
            }
            .frame(maxWidth: 560, alignment: .leading)
            .padding(20)
            .frame(maxWidth: .infinity)
        }
        .background(BrandStyle.background)
        .navigationTitle("Launch giveaway")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button(isHebrew ? "English" : "עברית") { isHebrew.toggle() }
                    .accessibilityIdentifier("giveaway.language")
            }
        }
        .environment(\.locale, locale)
        .environment(\.layoutDirection, isHebrew ? .rightToLeft : .leftToRight)
        .task(id: scenePhase) {
            if scenePhase == .active { await giveaway.watch(api: store.api) }
        }
    }

    private var entryForm: some View {
        VStack(alignment: .leading, spacing: 10) {
            TextField("Email address", text: $email)
                .textContentType(.emailAddress)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .textFieldStyle(.roundedBorder)
                .focused($emailFocused)
                .accessibilityIdentifier("giveaway.email")
            Button {
                emailFocused = false
                Task {
                    await giveaway.submit(email: email, api: store.api)
                    if giveaway.entryResult == .accepted { email = "" }
                }
            } label: {
                if giveaway.submitting { ProgressView() }
                else { Text("Enter the giveaway") }
            }
            .buttonStyle(.borderedProminent)
            .disabled(giveaway.submitting || email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .accessibilityIdentifier("giveaway.submit")
        }
    }

    private var message: LocalizedStringKey? {
        if giveaway.entryResult == .accepted { return "You’re entered. Good luck!" }
        if giveaway.failed { return "Something went wrong. Please try again." }
        switch giveaway.status {
        case .upcoming: return "Entries open soon."
        case .closed: return "Entries are closed."
        case .completed: return "The launch giveaway has ended. Thanks for taking part!"
        case .active:
            if giveaway.entryFailed { return "Something went wrong. Please try again." }
            if giveaway.entryResult == .invalid { return "Enter a valid email address." }
            if giveaway.entryResult == .limited { return "Too many attempts. Try again in a minute." }
            return nil
        case nil: return "Loading…"
        }
    }

    private func formattedDeadline(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = locale
        formatter.timeZone = CinemaDay.timeZone
        formatter.dateStyle = .long
        formatter.timeStyle = .short
        return formatter.string(from: date)
    }
}

private struct MovieShelf: View {
    @Environment(\.locale) private var locale
    @Environment(\.dynamicTypeSize) private var typeSize
    let title: String
    let subtitle: String
    let movies: [Movie]
    let mode: CatalogMode

    var body: some View {
        let header = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(alignment: .lastTextBaseline))

        VStack(alignment: .leading, spacing: 14) {
            header {
                VStack(alignment: .leading, spacing: 3) {
                    Text(subtitle.uppercased()).font(.caption.weight(.bold)).tracking(1).foregroundStyle(BrandStyle.accent)
                    Text(title).font(.title2.weight(.bold)).foregroundStyle(.white)
                }
                if !typeSize.isAccessibilitySize { Spacer() }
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
                                MovieTileTitle(title: movie.title(in: locale), movieID: movie.tmdbId)
                                    .frame(width: typeSize.isAccessibilitySize ? 220 : 132, alignment: .leading)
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
    @Environment(\.locale) private var locale
    @State private var query = ""
    @State private var cinemathequeMovies: [Movie] = []
    @State private var cinemathequeShowtimes: [Showtime] = []
    @State private var cinemathequeUnavailable = false

    private var results: [CatalogSearchResult] {
        let normalized = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !normalized.isEmpty else { return [] }
        let catalogs = [CatalogMode.nowPlaying, .comingSoon].flatMap { mode in
            account.displayedMovies(store.catalogs[mode]?.data.movies ?? [], mode: mode)
                .map { CatalogSearchResult(movie: $0, mode: mode, cinematheque: false) }
        }
        let programme = cinemathequeMovies.compactMap(account.displayedMovie)
            .map { CatalogSearchResult(movie: $0, mode: .nowPlaying, cinematheque: true) }
        var seen = Set<String>()
        return (catalogs + programme).compactMap { result -> (result: CatalogSearchResult, score: Int)? in
            let score = result.movie.searchScore(normalized)
            guard score > 0, seen.insert(result.id).inserted else { return nil }
            return (result, score)
        }.sorted {
            if $0.score != $1.score { return $0.score > $1.score }
            if $0.result.movie.year != $1.result.movie.year { return $0.result.movie.year > $1.result.movie.year }
            if $0.result.movie.title != $1.result.movie.title {
                return $0.result.movie.title.localizedCaseInsensitiveCompare($1.result.movie.title) == .orderedAscending
            }
            return !$0.result.cinematheque && $1.result.cinematheque
        }.prefix(20).map(\.result)
    }

    var body: some View {
        List {
            if query.trimmingCharacters(in: .whitespaces).isEmpty {
                ContentUnavailableView("Search movies", systemImage: "magnifyingglass", description: Text("Search movies and cinematheque titles in English or Hebrew."))
            } else if results.isEmpty {
                ContentUnavailableView.search(text: query)
            } else {
                ForEach(results) { result in
                    if result.cinematheque {
                        NavigationLink(value: CinemathequeSearchRoute(
                            movie: result.movie, showtimes: cinemathequeShowtimes.filter { $0.tmdbId == result.movie.id }
                        )) { searchRow(result) }
                        .accessibilityIdentifier("search.cinematheque.\(result.movie.id)")
                    } else {
                        NavigationLink(value: MovieRoute(mode: result.mode, movieID: result.movie.id)) { searchRow(result) }
                            .accessibilityIdentifier("search.result.\(result.movie.id)")
                    }
                }
            }
            if cinemathequeUnavailable { Text("Cinematheque search is temporarily unavailable.") }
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
        .task {
            do {
                let today = store.today
                let programme = try await store.api.loadCinematheques(
                    city: nil, startDate: today.isoDate, endDate: today.addingDays(13).isoDate, publicationRevision: nil
                )
                if !Task.isCancelled {
                    cinemathequeMovies = programme.data.movies
                    cinemathequeShowtimes = programme.data.showtimes
                }
            } catch {
                if !Task.isCancelled { cinemathequeUnavailable = true }
            }
        }
    }

    private func searchRow(_ result: CatalogSearchResult) -> some View {
        HStack(spacing: 12) {
            MovieArtwork(movie: result.movie, width: 48, height: 72)
            VStack(alignment: .leading, spacing: 4) {
                Text(result.movie.title(in: locale)).font(.headline)
                Text(result.cinematheque ? "Cinematheques" : LocalizedStringKey(result.mode.title))
                    .font(.caption).foregroundStyle(.secondary)
                Text(String(result.movie.year)).font(.caption).foregroundStyle(.secondary)
                MovieRatingsView(movie: result.movie, sources: account.preferences.ratingSources, linksEnabled: false)
            }
        }
    }
}

private struct CatalogSearchResult: Identifiable {
    let movie: Movie
    let mode: CatalogMode
    let cinematheque: Bool
    var id: String { (cinematheque ? "cinematheque-" : "catalog-") + movie.tmdbId }
}
