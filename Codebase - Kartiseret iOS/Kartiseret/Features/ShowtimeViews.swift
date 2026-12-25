import SwiftUI

struct ShowtimeSections: View {
    let cinemas: [CinemaShowtimes]
    let city: String
    let movie: Movie

    @ScaledMetric(relativeTo: .headline) private var cinemaTitleSize: CGFloat = 16

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            ForEach(cinemas) { cinema in
                let theme = ShowtimeTheme.forCinema(cinema.name, city: city)
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 10) {
                        Circle()
                            .fill(Color(hex: theme.accentHex))
                            .frame(width: 10, height: 10)
                            .shadow(color: Color(hex: theme.accentHex).opacity(0.72), radius: 9)

                        if let identity = CinemaIdentity.forScreening(city: city, cinema: cinema.name) {
                            NavigationLink(value: CinemaRoute(cinemaID: identity.id)) {
                                Text(identity.displayName)
                                    .font(.system(size: cinemaTitleSize, weight: .bold))
                                    .foregroundStyle(.white)
                            }
                            .buttonStyle(.plain)
                        } else {
                            Text(cinema.name)
                                .font(.system(size: cinemaTitleSize, weight: .bold))
                                .foregroundStyle(.white)
                        }
                    }
                    ShowtimeRow(showtimes: cinema.showtimes, cinemaName: cinema.name, city: city, movie: movie, theme: theme)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }
}

private struct ShowtimeRow: View {
    @Environment(\.locale) private var locale
    let showtimes: [Showtime]
    let cinemaName: String
    let city: String
    let movie: Movie
    let theme: ShowtimeTheme
    @Environment(AppStore.self) private var store
    @Environment(AccountStore.self) private var account
    @Environment(\.openURL) private var openURL

    private var ticketMetrics = ShowtimeTicketMetrics()

    init(showtimes: [Showtime], cinemaName: String, city: String, movie: Movie, theme: ShowtimeTheme) {
        self.showtimes = showtimes
        self.cinemaName = cinemaName
        self.city = city
        self.movie = movie
        self.theme = theme
    }

    var body: some View {
        LazyVGrid(columns: ticketMetrics.columns, alignment: .leading, spacing: 7) {
            ForEach(showtimes) { showtime in
                if let url = showtime.bookingURL(in: locale) {
                    Button {
                        let clickedAt = Date.now
                        let click = TicketLinkClickRequest(
                            showtime: showtime,
                            title: movie.title,
                            city: city,
                            cinema: cinemaName
                        )
                        store.captureFixtureBookingURL(url)
                        Task { await store.api.recordTicketLinkClick(click) }
                        openURL(url)
                        Task { await rememberShowtimeClick(showtime, clickedAt: clickedAt) }
                    } label: {
                        ShowtimeTicketCell(showtime: showtime, theme: theme)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(ShowtimeLogic.ticketAccessibilityLabel(
                        for: showtime,
                        cinemaName: cinemaName,
                        isBookable: true,
                        locale: locale
                    ))
                    .accessibilityIdentifier("booking.\(showtime.tmdbId).\(showtime.displayTime.replacingOccurrences(of: ":", with: ""))")
                } else {
                    ShowtimeTicketCell(showtime: showtime, theme: theme)
                        .accessibilityLabel(ShowtimeLogic.ticketAccessibilityLabel(
                            for: showtime,
                            cinemaName: cinemaName,
                            isBookable: false,
                            locale: locale
                        ))
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 8)
    }

    private func rememberShowtimeClick(_ showtime: Showtime, clickedAt: Date) async {
        guard account.state == .signedIn else { return }
        let timestamp = ISO8601DateFormatter()
        timestamp.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let payload: [String: Any] = [
            "clickedAt": timestamp.string(from: clickedAt),
            "tmdbId": showtime.tmdbId,
            "title": movie.title,
            "city": city,
            "cinema": cinemaName,
            "screeningDate": showtime.dateOfShowing,
            "screeningTime": showtime.displayTime,
        ]
        guard let body = try? JSONSerialization.data(withJSONObject: payload) else { return }
        _ = try? await account.requestPrivate(
            path: "/api/v1/ticket-passes/recent-click",
            method: "POST",
            body: body
        )
    }
}

struct MovieShowtimeCard: View {
    let group: MovieShowtimes
    let city: String

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            NavigationLink(value: MovieRoute(mode: .nowPlaying, movieID: group.movie.tmdbId)) {
                HStack(spacing: 12) {
                    MovieArtwork(movie: group.movie, width: 54, height: 78)
                    VStack(alignment: .leading, spacing: 5) {
                        Text(group.movie.title)
                            .font(.headline)
                            .foregroundStyle(.white)
                            .multilineTextAlignment(.leading)
                        Text(String(group.movie.year))
                            .font(.caption)
                            .foregroundStyle(BrandStyle.secondary)
                    }
                    Spacer()
                    Image(systemName: "chevron.right")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(BrandStyle.secondary)
                }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("showtimes.movie.link.\(group.movie.tmdbId)")
            ShowtimeSections(cinemas: group.cinemas, city: city, movie: group.movie)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(BrandStyle.surface, in: RoundedRectangle(cornerRadius: 18))
    }
}

struct ShowtimesView: View {
    let isActive: Bool
    @Environment(AppStore.self) private var store
    @Environment(AccountStore.self) private var account
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var selectedCategory: ShowtimeLogic.ReleaseCategory = .newReleases
    @State private var temporaryFilters: AccountPreferences.Showtime?
    @State private var showingFilters = false

    private var request: ShowtimeRequest {
        store.makeShowtimeRequest(mode: .nowPlaying, movieID: nil)
    }

    private var movieData: MovieCatalogData? { store.catalogs[.nowPlaying]?.data }
    private var visibleMovies: [Movie] {
        let movies = account.displayedMovies(movieData?.movies ?? [], mode: .nowPlaying)
        return ShowtimeLogic.movies(movies, category: selectedCategory)
    }
    private var rows: [Showtime]? { store.showtimes[request] }
    private var groups: [MovieShowtimes] {
        guard let rows else { return [] }
        return ShowtimeLogic.group(rows, movies: visibleMovies, city: request.city, day: request.day, at: store.currentInstant, preferences: temporaryFilters ?? account.preferences.showtimePreferences)
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                if typeSize.isAccessibilitySize {
                    Text("All Showtimes")
                        .font(.largeTitle.bold())
                        .foregroundStyle(.white)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityAddTraits(.isHeader)
                }
                SelectionControls()
                releaseCategoryPicker
                content
                if store.fixtureMode, store.lastOpenedBookingURL != nil {
                    Text("Booking link opened")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(BrandStyle.accent)
                        .accessibilityIdentifier("booking.opened")
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 10)
            .padding(.bottom, 24)
        }
        .background(BrandStyle.background)
        .navigationTitle(typeSize.isAccessibilitySize ? "" : "All Showtimes")
        .navigationBarTitleDisplayMode(typeSize.isAccessibilitySize ? .inline : .large)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { showingFilters = true } label: {
                    Image(systemName: "line.3.horizontal.decrease.circle")
                }
                .accessibilityLabel("Showtime filters")
                .accessibilityIdentifier("showtimes.filters")
            }
        }
        .sheet(isPresented: $showingFilters) {
            NavigationStack { ShowtimePreferencesView(override: $temporaryFilters) }
        }
        .onChange(of: account.preferences.hideReReleases) { _, hidden in
            if hidden { selectedCategory = .newReleases }
        }
        .task(id: isActive) {
            guard isActive else { return }
            await store.loadCatalog(.nowPlaying)
            await store.loadCities()
        }
        .task(id: request) {
            guard isActive else { return }
            if movieData == nil { await store.loadCatalog(.nowPlaying) }
            guard !Task.isCancelled else { return }
            await store.loadShowtimes(request)
        }
        .refreshable {
            await store.loadCatalog(.nowPlaying, forceRefresh: true)
            let updatedRequest = store.makeShowtimeRequest(mode: .nowPlaying, movieID: nil)
            await store.loadShowtimes(updatedRequest, forceRefresh: true)
        }
    }

    @ViewBuilder
    private var content: some View {
        if movieData == nil, store.catalogLoading.contains(.nowPlaying) {
            LoadingState(message: "Loading movies…")
        } else if let error = store.catalogErrors[.nowPlaying], movieData == nil {
            ErrorState(message: error) {
                Task { await store.loadCatalog(.nowPlaying, forceRefresh: true) }
            }
        } else if let error = store.showtimeErrors[request], rows == nil {
            ErrorState(message: error) {
                Task { await store.loadShowtimes(request, forceRefresh: true) }
            }
        } else if store.showtimeLoading.contains(request), rows == nil {
            LoadingState(message: "Loading showtimes…")
        } else if let rows {
            let groups = ShowtimeLogic.group(rows, movies: visibleMovies, city: request.city, day: request.day, at: store.currentInstant, preferences: temporaryFilters ?? account.preferences.showtimePreferences)
            if groups.isEmpty {
                EmptyState(title: "No showtimes found", message: "Try another city, day, or screening filter.")
                ShowtimeAlternatives(request: request, movies: visibleMovies,
                                     preferences: temporaryFilters ?? account.preferences.showtimePreferences) { city, day in
                    store.selectCity(city)
                    store.selectDay(day)
                }
            } else {
                LazyVStack(spacing: 14) {
                    ForEach(groups) { group in MovieShowtimeCard(group: group, city: request.city) }
                }
            }
        } else {
            LoadingState(message: "Loading showtimes…")
        }
    }

    @ViewBuilder
    private var releaseCategoryPicker: some View {
        if !account.preferences.hideReReleases {
            ReleaseCategoryPicker(selection: $selectedCategory, identifier: "showtimes.releaseCategory")
        }
    }
}


struct ShowtimeAlternatives: View {
    @Environment(AppStore.self) private var store
    @Environment(\.locale) private var locale
    let request: ShowtimeRequest
    let movies: [Movie]
    let preferences: AccountPreferences.Showtime
    let onSelect: (String, CinemaDay) -> Void
    @State private var nearby: [Alternative] = []
    @State private var nextDay: CinemaDay?
    @State private var retry = 0
    @State private var lookupFailed = false

    private struct Alternative: Sendable {
        let city: String
        let day: CinemaDay
    }

    private struct Lookup: Equatable {
        let request: ShowtimeRequest
        let movies: [String]
        let preferences: AccountPreferences.Showtime
        let neighbors: [String]
        let otherCities: [String]
        let firstDay: CinemaDay
        let lastDay: CinemaDay
        let retry: Int
    }

    private var neighbors: [String] {
        let known = Set(store.cities.map(\.name))
        let given = store.cities.first { $0.name == request.city }?.neighboringCities ?? []
        var seen = Set([request.city])
        return given.filter { known.contains($0) && seen.insert($0).inserted }
    }

    private var lookup: Lookup {
        let neighbors = neighbors
        let excluded = Set(neighbors + [request.city])
        return Lookup(request: request, movies: movies.map(\.id), preferences: preferences,
                      neighbors: neighbors, otherCities: request.movieID == nil ? [] : store.cities.map(\.name).filter { !excluded.contains($0) },
                      firstDay: request.movieID == nil ? request.day : store.today,
                      lastDay: request.movieID == nil ? request.day : store.lastSelectableDay, retry: retry)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if lookupFailed {
                Button(locale.language.languageCode?.identifier == "he" ? "ניסיון נוסף למציאת הקרנות" : "Retry finding showtimes") {
                    retry += 1
                }
                .accessibilityIdentifier("showtimes.retryAlternatives")
            }
            if let nextDay {
                Button {
                    onSelect(request.city, nextDay)
                } label: {
                    Label("Next showing: \(nextDay.displayName(in: locale))", systemImage: "calendar")
                }
                .buttonStyle(.bordered)
                .accessibilityIdentifier("showtimes.nextShowing")
            }
            if !nearby.isEmpty {
                Text("Try a nearby city").font(.subheadline.bold())
                ForEach(nearby, id: \.city) { alternative in
                    let name = store.cityName(alternative.city, in: locale)
                    Button {
                        onSelect(alternative.city, alternative.day)
                    } label: {
                        if alternative.day == request.day {
                            Text(name)
                        } else {
                            Text("\(name) · \(alternative.day.displayName(in: locale))")
                        }
                    }
                    .buttonStyle(.bordered)
                    .accessibilityIdentifier("showtimes.nearby.\(alternative.city)")
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .task(id: lookup) {
            nearby = []
            nextDay = nil
            lookupFailed = false
            let instant = store.currentInstant
            let api = store.api
            let lookup = lookup
            let ids = Set(lookup.movies)
            guard !ids.isEmpty else { return }
            do {
                if request.movieID != nil {
                    let input = MovieAlternativesRequest(request: request, today: lookup.firstDay, preferences: preferences)
                    if let choices = try await api.movieAlternatives(input) {
                        try Task.checkCancellation()
                        nextDay = choices[request.city]
                        nearby = input.ranked(choices, neighbors: lookup.neighbors, others: lookup.otherCities)
                            .map { Alternative(city: $0.0, day: $0.1) }
                        return
                    }
                }
                try Task.checkCancellation()
                async let alternatives = Self.availableCities(lookup, ids: ids, instant: instant, api: api)
                if request.movieID != nil, request.day < lookup.lastDay {
                    let next = try await Self.firstScreening(
                        in: request.city, from: max(lookup.firstDay, request.day.addingDays(1)), lookup: lookup, ids: ids, instant: instant, api: api
                    )
                    if !Task.isCancelled { nextDay = next?.day }
                }
                let available = try await alternatives
                if !Task.isCancelled { nearby = available }
            } catch {
                guard !Task.isCancelled, request.movieID != nil else { return }
                if (error as? APIClientError)?.code == "publication_changed" {
                    await store.loadCatalog(request.mode, forceRefresh: true)
                }
                if !Task.isCancelled { lookupFailed = true }
            }
        }
    }

    private nonisolated static func availableCities(
        _ lookup: Lookup, ids: Set<String>, instant: Date, api: any KartiseretAPI
    ) async throws -> [Alternative] {
        for cities in [lookup.neighbors, lookup.otherCities] {
            var available: [Alternative] = []
            for start in stride(from: 0, to: cities.count, by: 5) {
                guard !Task.isCancelled else { return [] }
                let batch = cities[start..<min(start + 5, cities.count)]
                let matches = try await withThrowingTaskGroup(of: Alternative?.self, returning: [String: Alternative].self) { group in
                    for city in batch {
                        group.addTask {
                            try await firstScreening(in: city, from: lookup.firstDay, preferredDay: lookup.request.day, lookup: lookup, ids: ids, instant: instant, api: api)
                        }
                    }
                    var result: [String: Alternative] = [:]
                    for try await match in group {
                        if let match { result[match.city] = match }
                    }
                    return result
                }
                available += batch.compactMap { matches[$0] }
                if available.count >= 5 || lookup.request.movieID == nil { break }
            }
            if !available.isEmpty { return Array(available.prefix(5)) }
        }
        return []
    }

    private nonisolated static func firstScreening(
        in city: String, from start: CinemaDay, preferredDay: CinemaDay? = nil, lookup: Lookup, ids: Set<String>, instant: Date, api: any KartiseretAPI
    ) async throws -> Alternative? {
        let rows: [Showtime]
        do {
            if let id = lookup.request.movieID {
                rows = try await api.legacyAlternatives(city: city, from: start, through: lookup.lastDay,
                                                        movieID: id, revision: lookup.request.publicationRevision)
            } else {
                rows = try await api.loadShowtimeRange(city: city, from: start, through: lookup.lastDay, movieID: nil)
            }
        } catch {
            if lookup.request.movieID == nil { return nil }
            throw error
        }
        let days = rows.compactMap { row -> CinemaDay? in
            guard let day = CinemaDay(isoDate: row.dateOfShowing), day >= start, day <= lookup.lastDay,
                  matches(row, city: city, day: day, ids: ids, preferences: lookup.preferences, instant: instant)
            else { return nil }
            return day
        }
        if let preferredDay, days.contains(preferredDay) { return Alternative(city: city, day: preferredDay) }
        return days.min().map { Alternative(city: city, day: $0) }
    }

    private nonisolated static func matches(
        _ row: Showtime, city: String, day: CinemaDay, ids: Set<String>,
        preferences: AccountPreferences.Showtime, instant: Date
    ) -> Bool {
        row.screeningCity == city && row.dateOfShowing == day.isoDate && ids.contains(row.tmdbId) &&
            ShowtimeLogic.shouldInclude(row, for: day, at: instant) &&
            ShowtimeLogic.matchesSavedFilters(row, state: preferences.screeningFilters) &&
            !ShowtimeLogic.isExcluded(row, city: city, excludedCinemaIDs: preferences.excludedCinemaIds)
    }
}
