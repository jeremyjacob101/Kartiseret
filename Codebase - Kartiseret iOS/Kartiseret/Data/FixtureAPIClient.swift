import Foundation

actor FixtureAPIClient: KartiseretAPI {
    func createPublicRouteShare(_ request: PublicRouteShareRequest) async throws -> String {
        if ProcessInfo.processInfo.arguments.contains("-FixtureShareDelay") {
            try await Task.sleep(for: .seconds(3))
        }
        if ProcessInfo.processInfo.arguments.contains("-FixtureShareFailure") { throw APIClientError.unsupported }
        return "/abcd1234"
    }
    static let referenceInstant = ISO8601DateFormatter().date(from: "2026-11-04T12:00:00Z") ?? .now

    private let nowPlaying = MovieCatalogData(
        mode: .nowPlaying,
        movies: [
            Movie(
                tmdbId: "9100001",
                title: "Fixture Feature",
                hebrewTitle: "סרט לדוגמה",
                year: 2026,
                releaseDate: "2026-10-30",
                genres: ["Drama", "Mystery"],
                runtime: 112,
                movieCode: "A7z",
                imageSrc: ProcessInfo.processInfo.arguments.contains("-FixtureFeatured") ? "data:," : nil,
                trailerKey: ProcessInfo.processInfo.arguments.contains("-FixtureTrailer") ? "M7lc1UVf-VE" : nil,
                imdbRating: 8.1,
                rtAudienceRating: 93,
                rtAudienceVotes: 650,
                rtCriticRating: 82,
                rtCriticVotes: 110,
                lbRating: 4.1,
                tmdbRating: 7.9,
                imdbId: "tt0000001",
                rtId: "/m/fixture_feature",
                lbId: "fixture-feature"
            ),
            Movie(
                tmdbId: "9100002",
                title: "Another Screening",
                year: 2025,
                releaseDate: nil,
                genres: ["Comedy"],
                runtime: 94,
                imdbRating: 6.2,
                rtAudienceRating: 48,
                rtAudienceVotes: 120,
                rtCriticRating: 52,
                rtCriticVotes: 34,
                tmdbRating: 6.3
            ),
        ],
        movieCodesStatus: "ready"
    )

    private let comingSoon = MovieCatalogData(
        mode: .comingSoon,
        movies: [
            Movie(
                tmdbId: "9100101",
                title: "Future Feature",
                year: 2027,
                releaseDate: "2027-02-12",
                genres: ["Adventure"],
                runtime: 105
            ),
        ],
        movieCodesStatus: "ready"
    )

    func loadHomepageFeatured() async throws -> HomepageFeaturedData? {
        guard ProcessInfo.processInfo.arguments.contains("-FixtureFeatured") else { return nil }
        return HomepageFeaturedData(
            highlights: [],
            promotions: [
                .init(title: "Fixture cinema offer", body: "A second featured item.", priority: 1, ctaLabel: nil, ctaHref: nil)
            ],
            ranking: nil
        )
    }

    func loadGiveawayCampaign() async throws -> GiveawayCampaign? {
        guard ProcessInfo.processInfo.arguments.contains("-FixtureActiveGiveaway") else { return nil }
        return GiveawayCampaign(status: .active, endsAt: Self.referenceInstant.addingTimeInterval(3600),
                                announcementEnabled: true, serverNow: Self.referenceInstant)
    }

    func enterGiveaway(email: String) async throws -> GiveawayEntryResult {
        guard ProcessInfo.processInfo.arguments.contains("-FixtureActiveGiveaway") else {
            throw APIClientError.unsupported
        }
        return email == "test@example.com" ? .accepted : .invalid
    }

    func loadCatalog(_ mode: CatalogMode) async throws -> CatalogSnapshot {
        let data = mode == .nowPlaying ? nowPlaying : comingSoon
        return CatalogSnapshot(data: data, publicationRevision: "fixture-1")
    }

    func loadCities() async throws -> [City] {
        [City(name: "Jerusalem", latitude: 31.77, longitude: 35.22, neighboringCities: ["Tel Aviv"]),
         City(name: "Haifa", latitude: 32.81, longitude: 34.99),
         City(name: "Tel Aviv", latitude: 32.08, longitude: 34.78)]
    }

    func loadTheaterData() async throws -> TheaterData {
        let cities = try await loadCities()
        let theater = Theater(city: cities.first, chain: "Fixture Cinema",
                              address: "Jerusalem", theaterName: "Fixture Cinema",
                              lat: 31.77, lng: 35.22)
        return TheaterData(cities: cities, theaters: [theater])
    }

    func loadTicketAvailability(movieID: String, from day: CinemaDay) async throws -> [Showtime] {
        var rows: [Showtime] = []
        let target = ProcessInfo.processInfo.arguments.contains("-FixtureFutureAlertShowtimes") ? day.addingDays(2) : day
        for city in try await loadCities() {
            rows += try await loadShowtimes(city: city.name, day: target, movieID: movieID, publicationRevision: nil).showtimes
        }
        return rows
    }

    func loadShowtimeRange(city: String, from: CinemaDay, through: CinemaDay, movieID: String?) async throws -> [Showtime] {
        var rows: [Showtime] = []
        var day = from
        while day <= through {
            rows += try await loadShowtimes(city: city, day: day, movieID: movieID, publicationRevision: nil).showtimes
            day = day.addingDays(1)
        }
        return rows
    }

    func loadShowtimes(
        city: String,
        day: CinemaDay,
        movieID: String?,
        publicationRevision: String?
    ) async throws -> ShowtimesSnapshot {
        let selectedMovies = movieID.map { [$0] } ?? nowPlaying.movies.map(\.tmdbId)
        let fixtures: [(String, String, String, String, String?, String, String, String?)] = [
            ("9100001", "Jerusalem", "Cinema City Jerusalem", "18:30", "https://tickets.example/feature", "IMAX", "Regular", nil),
            ("9100001", "Jerusalem", "Cinema City Jerusalem", "19:15", "https://tickets.example/feature", "2D", "VIP Light", "Hebrew"),
            ("9100001", "Jerusalem", "Cinema City Jerusalem", "20:45", "https://tickets.example/feature", "2D / 4DX", "Regular", "French"),
            ("9100001", "Jerusalem", "Cinema City Jerusalem", "21:30", "https://tickets.example/feature", "2D", "Regular", nil),
            ("9100001", "Tel Aviv", "Tel Aviv Screens", "20:15", "https://tickets.example/tel-aviv", "Standard", "Regular", nil),
            ("9100002", "Jerusalem", "Downtown Cinema", "00:30", nil, "Standard", "Regular", nil),
            ("9100101", "Jerusalem", "Future Cinema", "17:30", "https://tickets.example/future", "Standard", "Regular", nil),
        ]
        let rows = fixtures.compactMap { item -> Showtime? in
            guard item.1 == city, selectedMovies.contains(item.0) else { return nil }
            if ProcessInfo.processInfo.arguments.contains("-FixtureShowtimeAlternatives"),
               day < CinemaDay.current(at: Self.referenceInstant).addingDays(city == "Tel Aviv" ? 2 : 1) {
                return nil
            }
            if ProcessInfo.processInfo.arguments.contains("-FixtureEarlierNearbyScreening"),
               city != "Tel Aviv" || day != CinemaDay.current(at: Self.referenceInstant).addingDays(2) {
                return nil
            }
            return Showtime(
                tmdbId: item.0,
                screeningCity: item.1,
                dateOfShowing: day.isoDate,
                cinema: item.2,
                showtime: item.3,
                englishHref: item.4,
                hebrewHref: nil,
                screeningTech: item.5,
                screeningType: item.6,
                dubLanguage: item.7
            )
        }
        return ShowtimesSnapshot(showtimes: rows, publicationRevision: publicationRevision ?? "fixture-1")
    }

    func loadCinematheques(
        city: String?,
        startDate: String,
        endDate: String,
        publicationRevision: String?
    ) async throws -> CinemathequeSnapshot {
        let programmeOnly = Movie(tmdbId: "9100201", title: "Archive Film", hebrewTitle: "סרט ארכיון",
                                  year: 2020, releaseDate: nil, genres: ["Drama"], runtime: 90)
        let movies = city == nil || city == "Jerusalem" ? nowPlaying.movies + [programmeOnly] : nowPlaying.movies
        let screenings: [Showtime] = city == nil || city == "Jerusalem" ? [
            Showtime(tmdbId: "9100001", screeningCity: city ?? "Jerusalem", dateOfShowing: startDate, cinema: "Jerusalem Cinematheque", showtime: "19:00", englishHref: "https://tickets.example/cinematheque", hebrewHref: nil, screeningTech: "35mm", screeningType: "Film", dubLanguage: nil)
        ] : []
        let archiveScreening = Showtime(tmdbId: programmeOnly.id, screeningCity: "Jerusalem", dateOfShowing: startDate,
                                        cinema: "Jerusalem Cinematheque", showtime: "20:00",
                                        englishHref: "https://tickets.example/archive", hebrewHref: nil,
                                        screeningTech: "35mm", screeningType: "Film", dubLanguage: nil)
        return CinemathequeSnapshot(
            data: CinemathequeData(movies: movies, movieCodesStatus: "ready", showtimes: city == nil || city == "Jerusalem" ? screenings + [archiveScreening] : screenings),
            publicationRevision: publicationRevision ?? "fixture-1"
        )
    }

    func loadCinemaPage(id: String, publicationRevision: String?) async throws -> CinemaPageSnapshot {
        guard id == "smBcm2HtRvQA" else { throw APIClientError.http(statusCode: 404) }
        let movie = nowPlaying.movies[0]
        let screening = Showtime(tmdbId: movie.tmdbId, screeningCity: "Jerusalem", dateOfShowing: CinemaDay.current(at: Self.referenceInstant).isoDate, cinema: "Jerusalem Cinematheque", showtime: "19:00", englishHref: "https://tickets.example/cinematheque", hebrewHref: nil, screeningTech: "35mm", screeningType: "Film", dubLanguage: nil)
        return CinemaPageSnapshot(
            data: CinemaPageData(
                id: id,
                displayName: "Jerusalem Cinematheque",
                city: "Jerusalem",
                address: "11 Hebron Road, Jerusalem",
                mapUrl: URL(string: "https://maps.app.goo.gl/jDuGeP2hZhQiWYbG7")!,
                latitude: 31.7683,
                longitude: 35.2137,
                screenings: [CinemaScreening(movie: movie, screening: screening)]
            ),
            publicationRevision: publicationRevision ?? "fixture-1"
        )
    }
}
