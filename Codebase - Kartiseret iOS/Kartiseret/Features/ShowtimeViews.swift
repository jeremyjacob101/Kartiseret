import SwiftUI

struct ShowtimeSections: View {
    let cinemas: [CinemaShowtimes]
    let city: String
    let movie: Movie

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            ForEach(cinemas) { cinema in
                let theme = ShowtimeTheme.forCinema(cinema.name)
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 10) {
                        Circle()
                            .fill(Color(hex: theme.accentHex))
                            .frame(width: 10, height: 10)
                            .shadow(color: Color(hex: theme.accentHex).opacity(0.72), radius: 9)

                        if let identity = CinemaIdentity.forScreening(city: city, cinema: cinema.name) {
                            NavigationLink(value: CinemaRoute(cinemaID: identity.id)) {
                                Text(identity.displayName)
                                    .font(.system(size: 16, weight: .bold))
                                    .foregroundStyle(.white)
                            }
                            .buttonStyle(.plain)
                        } else {
                            Text(cinema.name)
                                .font(.system(size: 16, weight: .bold))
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

    private let columns = [GridItem(.adaptive(minimum: 74, maximum: 74), spacing: 7, alignment: .bottom)]

    var body: some View {
        LazyVGrid(columns: columns, alignment: .leading, spacing: 7) {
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
                        isBookable: true
                    ))
                    .accessibilityIdentifier("booking.\(showtime.tmdbId).\(showtime.displayTime.replacingOccurrences(of: ":", with: ""))")
                } else {
                    ShowtimeTicketCell(showtime: showtime, theme: theme)
                        .accessibilityLabel(ShowtimeLogic.ticketAccessibilityLabel(
                            for: showtime,
                            cinemaName: cinemaName,
                            isBookable: false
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
    @State private var selectedCategory: ShowtimeLogic.ReleaseCategory = .newReleases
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
        return ShowtimeLogic.group(rows, movies: visibleMovies, city: request.city, day: request.day, at: store.currentInstant, preferences: account.preferences.showtimePreferences)
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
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
        .navigationTitle("All Showtimes")
        .navigationBarTitleDisplayMode(.large)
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
            NavigationStack { ShowtimePreferencesView() }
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
            let groups = ShowtimeLogic.group(rows, movies: visibleMovies, city: request.city, day: request.day, at: store.currentInstant, preferences: account.preferences.showtimePreferences)
            if groups.isEmpty {
                EmptyState(title: "No showtimes found", message: "Try another city, day, or screening filter.")
                ShowtimeAlternatives(request: request, movies: visibleMovies,
                                     preferences: account.preferences.showtimePreferences) { city, day in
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
            Picker("Release category", selection: $selectedCategory) {
                ForEach(ShowtimeLogic.ReleaseCategory.allCases) { category in
                    Text(category.title).tag(category)
                }
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("showtimes.releaseCategory")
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
    @State private var nearby: [String] = []
    @State private var nextDay: CinemaDay?

    private struct Lookup: Equatable {
        let request: ShowtimeRequest
        let movies: [String]
        let preferences: AccountPreferences.Showtime
        let neighbors: [String]
    }

    private var neighbors: [String] {
        let known = Set(store.cities.map(\.name))
        let given = store.cities.first { $0.name == request.city }?.neighboringCities ?? []
        var seen = Set([request.city])
        return Array(given.filter { known.contains($0) && seen.insert($0).inserted }.prefix(5))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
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
                ForEach(nearby, id: \.self) { city in
                    Button(store.cityName(city, in: locale)) { onSelect(city, request.day) }
                        .buttonStyle(.bordered)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .task(id: Lookup(request: request, movies: movies.map(\.id), preferences: preferences, neighbors: neighbors)) {
            nearby = []
            nextDay = nil
            let instant = store.currentInstant
            let api = store.api
            let ids = Set(movies.map(\.id))
            guard !ids.isEmpty else { return }
            async let alternatives = Self.availableCities(
                neighbors, request: request, ids: ids, preferences: preferences, instant: instant, api: api
            )
            if let movieID = request.movieID, request.day < store.lastSelectableDay,
               let rows = try? await api.loadShowtimeRange(
                   city: request.city, from: request.day.addingDays(1), through: store.lastSelectableDay, movieID: movieID
               ), !Task.isCancelled {
                nextDay = rows.compactMap { row -> CinemaDay? in
                    guard let day = CinemaDay(isoDate: row.dateOfShowing), day > request.day,
                          Self.matches(row, city: request.city, day: day, ids: ids, preferences: preferences, instant: instant)
                    else { return nil }
                    return day
                }.min()
            }
            let available = await alternatives
            if !Task.isCancelled { nearby = available }
        }
    }

    private nonisolated static func availableCities(
        _ cities: [String], request: ShowtimeRequest, ids: Set<String>,
        preferences: AccountPreferences.Showtime, instant: Date, api: any KartiseretAPI
    ) async -> [String] {
        let available = await withTaskGroup(of: String?.self, returning: Set<String>.self) { group in
            for city in cities {
                group.addTask {
                    let rows = try? await api.loadShowtimeRange(
                        city: city, from: request.day, through: request.day, movieID: request.movieID
                    )
                    return rows?.contains {
                        matches($0, city: city, day: request.day, ids: ids, preferences: preferences, instant: instant)
                    } == true ? city : nil
                }
            }
            var result = Set<String>()
            for await city in group { if let city { result.insert(city) } }
            return result
        }
        return cities.filter(available.contains)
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
