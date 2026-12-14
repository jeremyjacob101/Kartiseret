import SwiftUI

struct CinemathequesView: View {
    @Environment(\.locale) private var locale
    @State private var showingCityPicker = false
    let isActive: Bool
    var search: CinemathequeSearchRoute? = nil
    @State private var resolvedSearch = false
    @State private var jumped = false
    @State private var highlighted: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize

    @Environment(AppStore.self) private var app
    @Environment(AccountStore.self) private var account
    @State private var snapshot: CinemathequeSnapshot?
    @State private var error: String?
    @State private var isLoading = false
    @State private var selectedDate: String?

    private var dateRange: (start: String, end: String) {
        (app.today.isoDate, app.today.addingDays(13).isoDate)
    }

    private var schedule: [CinemaScheduleSection] {
        guard let snapshot else { return [] }
        let movies = Dictionary(snapshot.data.movies.compactMap { movie -> (String, Movie)? in
            guard let displayed = account.displayedMovie(movie) else { return nil }
            return (displayed.tmdbId, displayed)
        }, uniquingKeysWith: { _, new in new })
        let now = app.currentInstant
        let upcoming = snapshot.data.showtimes.filter { $0.isUpcoming(at: now) }
        let days = Dictionary(grouping: upcoming, by: \.dateOfShowing)
        return days.keys.sorted().filter { selectedDate == nil || selectedDate == $0 }.flatMap { date in
            sections(date: date, visibleShowtimes: days[date] ?? [], movies: movies)
        }
    }

    private func sections(date: String, visibleShowtimes: [Showtime], movies: [String: Movie]) -> [CinemaScheduleSection] {
        let byCinema = Dictionary(grouping: visibleShowtimes.compactMap { showtime -> (String, Movie, Showtime)? in
            guard let movie = movies[showtime.tmdbId] else { return nil }
            return (showtime.cinema, movie, showtime)
        }, by: { $0.0 })
        return byCinema.keys.sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }.compactMap { cinema -> CinemaScheduleSection? in
            guard let entries = byCinema[cinema] else { return nil }
            let byMovie = Dictionary(grouping: entries, by: { $0.1.tmdbId })
            let movieRows = byMovie.values.compactMap { rows -> CinemaFilmSchedule? in
                guard let movie = rows.first?.1 else { return nil }
                let showtimes = rows.map { $0.2 }.sorted { $0.showtime < $1.showtime }
                return CinemaFilmSchedule(movie: movie, showtimes: showtimes)
            }.sorted { $0.showtimes.first?.showtime == $1.showtimes.first?.showtime ? $0.movie.title < $1.movie.title : ($0.showtimes.first?.showtime ?? "") < ($1.showtimes.first?.showtime ?? "") }
            return CinemaScheduleSection(date: date, cinema: cinema, movies: movieRows)
        }
    }

    private var dates: [String] {
        (0..<14).map { app.today.addingDays($0).isoDate }
    }

    var body: some View {
        let sections = schedule
        let target = search.flatMap { route in
            sections.first { section in section.movies.contains { $0.id == route.movie.id } }
                .map { $0.id + "|" + route.movie.id }
        }
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    cityPicker
                    datePicker
                    screenings(sections)
                    if let error, snapshot != nil { InlineError(message: error) { Task { await load(force: true) } } }
                }
                .padding(16)
                .padding(.bottom, 24)
            }
            .task(id: target) {
                guard let target, !jumped else { return }
                do {
                    try await Task.sleep(for: .milliseconds(100))
                    withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.4)) {
                        proxy.scrollTo(target, anchor: .center)
                    }
                    if !reduceMotion { try await Task.sleep(for: .milliseconds(400)) }
                    jumped = true
                    highlighted = target
                    defer { highlighted = nil }
                    try await Task.sleep(for: .seconds(2))
                } catch {}
            }
        }
        .background(BrandStyle.background)
        .navigationTitle("Cinematheques")
        .navigationBarTitleDisplayMode(.large)
        .task(id: "\(isActive)-\(app.selectedCity)-\(dateRange.start)") {
            guard isActive else { return }
            snapshot = nil
            error = nil
            selectedDate = nil
            if let search, !resolvedSearch {
                await app.loadCities()
                guard !Task.isCancelled else { return }
                resolvedSearch = true
                let neighbors = app.cities.first { $0.name == app.selectedCity }?.neighboringCities ?? []
                let available = search.showtimes.filter { $0.isUpcoming(at: app.currentInstant) }.map(\.screeningCity)
                if let city = CinemathequeSearchRoute.destination(current: app.selectedCity, neighbors: neighbors, available: available),
                   city != app.selectedCity {
                    app.selectCity(city)
                    return
                }
            }
            await load(force: true)
        }
        .refreshable { await load(force: true) }
    }

    @ViewBuilder
    private func screenings(_ sections: [CinemaScheduleSection]) -> some View {
        if isLoading && snapshot == nil {
            LoadingState(message: "Loading cinematheque screenings…")
        } else if let error, snapshot == nil {
            ErrorState(message: error) { Task { await load(force: true) } }
        } else if sections.isEmpty {
            EmptyState(title: "No screenings listed", message: "Try another day or city, or check back for the next programme.")
        } else {
            ForEach(sections) { section in
                if sections.first(where: { $0.date == section.date })?.id == section.id {
                    HStack {
                        dayLabel(section.date)
                        Text(section.date.suffix(5).replacingOccurrences(of: "-", with: "/"))
                            .foregroundStyle(BrandStyle.secondary)
                    }.font(.title2.bold())
                }
                cinemaHeader(section.cinema)
                LazyVGrid(columns: [GridItem(.adaptive(minimum: typeSize.isAccessibilitySize ? 200 : 130), spacing: 12, alignment: .top)], spacing: 18) {
                    ForEach(section.movies) { entry in
                        let key = section.id + "|" + entry.id
                        CinemathequeMovieRow(movie: entry.movie, showtimes: entry.showtimes, highlighted: highlighted == key)
                            .id(key)
                    }
                }
            }
        }
    }

    private var cityPicker: some View {
        HStack {
            Label("City", systemImage: "mappin.and.ellipse").foregroundStyle(BrandStyle.secondary)
            Spacer()
            Button { showingCityPicker = true } label: {
                HStack(spacing: 6) {
                    Text(app.cityName(app.selectedCity, in: locale)).fontWeight(.semibold)
                    Image(systemName: "chevron.down").font(.caption.bold())
                }
                    .foregroundStyle(.white)
                    .padding(.horizontal, 13).padding(.vertical, 9)
                    .background(BrandStyle.raised, in: Capsule())
            }
            .accessibilityIdentifier("cinematheques.city")
            .sheet(isPresented: $showingCityPicker) { CityPickerSheet() }
        }
    }

    private var datePicker: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                Button("All") { selectedDate = nil }
                    .buttonStyle(.bordered)
                    .tint(selectedDate == nil ? BrandStyle.accent : BrandStyle.secondary)
                    .accessibilityAddTraits(selectedDate == nil ? .isSelected : [])
                ForEach(dates, id: \.self) { date in
                    Button {
                        selectedDate = date
                    } label: {
                        VStack(spacing: 4) {
                            dayLabel(date).font(.caption.weight(.semibold))
                            Text(String(date.suffix(5)).replacingOccurrences(of: "-", with: "/"))
                                .font(.caption2.monospacedDigit())
                        }
                        .foregroundStyle(selectedDate == date ? BrandStyle.background : BrandStyle.secondary)
                        .padding(.horizontal, 12).padding(.vertical, 9)
                        .background(selectedDate == date ? BrandStyle.accent : BrandStyle.surface, in: RoundedRectangle(cornerRadius: 12))
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selectedDate == date ? .isSelected : [])
                    .accessibilityIdentifier("cinematheques.date.\(date)")
                }
            }
            .padding(.vertical, 2)
        }
        .scrollIndicators(.hidden)
        .accessibilityLabel("Choose screening date")
    }

    @ViewBuilder
    private func cinemaHeader(_ cinema: String) -> some View {
        if let identity = CinemaIdentity.forScreening(city: app.selectedCity, cinema: cinema) {
            NavigationLink(value: CinemaRoute(cinemaID: identity.id)) {
                HStack {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(identity.displayName).font(.headline).foregroundStyle(.white)
                        Text("Cinematheque · \(identity.city)").font(.caption).foregroundStyle(BrandStyle.secondary)
                    }
                    Spacer()
                    Image(systemName: "arrow.up.right").font(.caption.bold()).foregroundStyle(BrandStyle.accent)
                }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("cinematheques.cinema.\(identity.id)")
        } else {
            Text(cinema).font(.headline).foregroundStyle(.white)
        }
    }

    private func load(force: Bool) async {
        guard force || snapshot == nil else { return }
        isLoading = true
        error = nil
        defer { isLoading = false }
        do {
            let loaded = try await app.api.loadCinematheques(city: app.selectedCity, startDate: dateRange.start, endDate: dateRange.end, publicationRevision: nil)
            try Task.checkCancellation()
            snapshot = loaded
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func dayLabel(_ value: String) -> Text {
        if value == app.today.isoDate { return Text("Today") }
        if value == app.today.addingDays(1).isoDate { return Text("Tomorrow") }
        guard let day = CinemaDay(isoDate: value) else { return Text(value) }
        let weekday = DateFormatter()
        weekday.locale = locale
        weekday.timeZone = CinemaDay.timeZone
        weekday.dateFormat = "EEE"
        return Text(weekday.string(from: day.date))
    }
}

private struct CinemathequeMovieRow: View {
    @Environment(\.locale) private var locale
    @Environment(\.dynamicTypeSize) private var typeSize
    var ticketMetrics = ShowtimeTicketMetrics()
    let movie: Movie
    let showtimes: [Showtime]
    @Environment(AppStore.self) private var app
    @Environment(\.openURL) private var openURL

    let highlighted: Bool
    @Environment(AccountStore.self) private var account
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            NavigationLink(value: MovieRoute(mode: .nowPlaying, movieID: movie.tmdbId, movie: movie)) {
                VStack(alignment: .leading, spacing: 6) {
                    Color.clear.aspectRatio(2.0 / 3.0, contentMode: .fit)
                        .overlay {
                            GeometryReader { size in
                                MovieArtwork(movie: movie, width: size.size.width, height: size.size.height)
                            }
                        }
                        .overlay {
                            RoundedRectangle(cornerRadius: 12)
                                .trim(from: 0, to: highlighted ? 1 : 0)
                                .stroke(Color(hexString: account.preferences.siteColor) ?? BrandStyle.accent, lineWidth: 4)
                                .animation(reduceMotion ? nil : .easeOut(duration: highlighted ? 0.6 : 0.2), value: highlighted)
                        }
                    Text(movie.title(in: locale)).font(.subheadline.bold()).lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                    Text([String(movie.year), movie.runtime > 0 ? "\(movie.runtime) min" : nil, movie.genres.first].compactMap { $0 }.joined(separator: " · "))
                        .font(.caption).foregroundStyle(BrandStyle.secondary)
                }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("cinematheques.movie.\(movie.tmdbId)")
            LazyVGrid(columns: ticketMetrics.columns, alignment: .leading, spacing: 7) {
                ForEach(showtimes) { showtime in
                    if let url = showtime.bookingURL(in: locale) {
                        Button {
                            let click = TicketLinkClickRequest(
                                showtime: showtime,
                                title: movie.title,
                                city: app.selectedCity,
                                cinema: showtime.cinema
                            )
                            Task { await app.api.recordTicketLinkClick(click) }
                            openURL(url)
                        } label: {
                            ShowtimeTicketCell(showtime: showtime, theme: .forCinema(showtime.cinema, city: showtime.screeningCity))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(ShowtimeLogic.ticketAccessibilityLabel(
                            for: showtime,
                            cinemaName: showtime.cinema,
                            movieTitle: movie.title(in: locale),
                            isBookable: true,
                            locale: locale
                        ))
                    } else {
                        ShowtimeTicketCell(showtime: showtime, theme: .forCinema(showtime.cinema, city: showtime.screeningCity))
                            .accessibilityLabel(ShowtimeLogic.ticketAccessibilityLabel(
                                for: showtime,
                                cinemaName: showtime.cinema,
                                isBookable: false,
                                locale: locale
                            ))
                    }
                }
            }
        }

    }
}

struct CinemaPageView: View {
    let cinemaID: String

    @Environment(AppStore.self) private var app
    @Environment(AccountStore.self) private var account
    @Environment(\.openURL) private var openURL
    @State private var snapshot: CinemaPageSnapshot?
    @State private var error: String?
    @State private var temporaryFilters: AccountPreferences.Showtime?
    @State private var showingFilters = false

    private var identity: CinemaIdentity? { CinemaIdentity.byID(cinemaID) }
    private var screenings: [CinemaScreening] {
        (snapshot?.data.screenings ?? []).filter { entry in
            let prefs = temporaryFilters ?? account.preferences.showtimePreferences
            guard ShowtimeLogic.matchesSavedFilters(entry.screening, state: prefs.screeningFilters) else { return false }
            guard let movie = account.displayedMovie(entry.movie) else { return false }
            return !account.preferences.hideReReleases || ShowtimeLogic.releaseCategory(for: movie) == .newReleases
        }
    }

    var body: some View {
        List {
            if let data = snapshot?.data {
                Section {
                    Text(data.address.isEmpty ? data.city : data.address).foregroundStyle(.secondary)
                    Link(destination: data.mapUrl) { Label("View on map", systemImage: "map") }
                }
                Section {
                    if screenings.isEmpty { ContentUnavailableView("No matching screenings", systemImage: "line.3.horizontal.decrease.circle", description: Text("Try showing more formats, languages, or release types.")) }
                    ForEach(screenings, id: \.screening.id) { entry in
                        CinemaScreeningRow(entry: entry, displayedMovie: account.displayedMovie(entry.movie))
                    }
                } header: {
                    HStack {
                        Text("Upcoming showtimes")
                        Spacer()
                        Button { showingFilters = true } label: { Image(systemName: "line.3.horizontal.decrease.circle") }
                            .accessibilityLabel("Showtime filters")
                    }
                }
            } else if let error {
                Section { Text(error).foregroundStyle(.red); Button("Try again") { Task { await load() } } }
            } else {
                Section { ProgressView("Loading cinema…") }
            }
        }
        .scrollContentBackground(.hidden)
        .background(BrandStyle.background)
        .navigationTitle(snapshot?.data.displayName ?? identity?.displayName ?? "Cinema")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $showingFilters) {
            NavigationStack { ShowtimePreferencesView(override: $temporaryFilters, showCinemas: false) }
        }
        .task(id: cinemaID) { await load() }
    }

    private func load() async {
        do { snapshot = try await app.api.loadCinemaPage(id: cinemaID, publicationRevision: nil) }
        catch { self.error = error.localizedDescription }
    }
}

private struct CinemaFilmSchedule: Identifiable {
    let movie: Movie
    let showtimes: [Showtime]
    var id: String { movie.tmdbId }
}

private struct CinemaScheduleSection: Identifiable {
    let date: String
    let cinema: String
    let movies: [CinemaFilmSchedule]
    var id: String { date + "|" + cinema }
}

private struct CinemaScreeningRow: View {
    @Environment(\.locale) private var locale
    @Environment(\.dynamicTypeSize) private var typeSize
    let entry: CinemaScreening
    let displayedMovie: Movie?
    @Environment(AppStore.self) private var app
    @Environment(\.openURL) private var openURL

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
            : AnyLayout(HStackLayout(spacing: 12))

        layout {
            HStack(spacing: 12) {
                MovieArtwork(movie: displayedMovie, width: 48, height: 70)
                VStack(alignment: .leading, spacing: 5) {
                    Text(displayedMovie?.title(in: locale) ?? entry.movie.title(in: locale))
                        .font(.headline)
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                    Text(entry.screening.dateOfShowing)
                        .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                }
            }
            if !typeSize.isAccessibilitySize { Spacer() }
            if let url = entry.screening.bookingURL(in: locale) {
                Button {
                    let click = TicketLinkClickRequest(
                        showtime: entry.screening,
                        title: entry.movie.title,
                        city: entry.screening.screeningCity,
                        cinema: entry.screening.cinema
                    )
                    Task { await app.api.recordTicketLinkClick(click) }
                    openURL(url)
                } label: {
                    ShowtimeTicketCell(showtime: entry.screening, theme: ShowtimeTheme.forCinema(entry.screening.cinema, city: entry.screening.screeningCity))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(ShowtimeLogic.ticketAccessibilityLabel(
                    for: entry.screening,
                    cinemaName: entry.screening.cinema,
                    movieTitle: entry.movie.title(in: locale),
                    isBookable: true,
                    locale: locale
                ))
            } else {
                ShowtimeTicketCell(showtime: entry.screening, theme: ShowtimeTheme.forCinema(entry.screening.cinema, city: entry.screening.screeningCity))
                    .accessibilityLabel(ShowtimeLogic.ticketAccessibilityLabel(
                        for: entry.screening,
                        cinemaName: entry.screening.cinema,
                        movieTitle: entry.movie.title(in: locale),
                        isBookable: false,
                        locale: locale
                    ))
            }
        }
        .padding(.vertical, 4)
    }
}


struct CinemathequeSearchRoute: Hashable {
    let movie: Movie
    let showtimes: [Showtime]
}

extension Showtime {
    func isUpcoming(at instant: Date) -> Bool {
        guard let day = CinemaDay(isoDate: dateOfShowing) else { return false }
        return ShowtimeLogic.shouldInclude(self, for: day, at: instant)
    }
}

extension CinemathequeSearchRoute {
    static func destination(current: String, neighbors: [String], available: [String]) -> String? {
        ([current] + neighbors).first(where: available.contains) ?? available.first
    }
}
