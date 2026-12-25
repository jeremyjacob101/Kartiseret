import Foundation

struct APIHTTPRequest: Sendable {
    let url: URL
    let headers: [String: String]
    var method: String = "GET"
    var body: Data? = nil
    var timeoutInterval: TimeInterval? = nil
}

struct APIHTTPResponse: Sendable {
    let statusCode: Int
    let headers: [String: String]
    let body: Data

    func header(_ name: String) -> String? {
        headers.first { $0.key.caseInsensitiveCompare(name) == .orderedSame }?.value
    }
}

protocol APITransport: Sendable {
    func send(_ request: APIHTTPRequest) async throws -> APIHTTPResponse
}

// Do not forward a private ticket query body to a redirect destination.
private final class TicketRequestDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

actor URLSessionAPITransport: APITransport {
    private let session: URLSession

    init(session: URLSession = .shared) {
        self.session = session
    }

    func send(_ request: APIHTTPRequest) async throws -> APIHTTPResponse {
        var urlRequest = URLRequest(url: request.url)
        urlRequest.httpMethod = request.method
        if let timeoutInterval = request.timeoutInterval {
            urlRequest.timeoutInterval = timeoutInterval
        }
        // Native authentication uses bearer tokens; never attach browser session cookies.
        urlRequest.httpShouldHandleCookies = false
        urlRequest.setValue("application/json", forHTTPHeaderField: "Accept")
        request.headers.forEach { urlRequest.setValue($1, forHTTPHeaderField: $0) }
        urlRequest.httpBody = request.body

        do {
            let ticketQuery = request.url.path == "/api/v2/ticket-availability" || request.url.path == "/api/v2/ticket-availability/discover"
            if ticketQuery { urlRequest.cachePolicy = .reloadIgnoringLocalCacheData }
            let (data, response) = try await session.data(
                for: urlRequest, delegate: ticketQuery ? TicketRequestDelegate() : nil
            )
            guard let response = response as? HTTPURLResponse else {
                throw APIClientError.invalidResponse
            }
            var headers: [String: String] = [:]
            for (key, value) in response.allHeaderFields {
                if let key = key as? String { headers[key] = String(describing: value) }
            }
            return APIHTTPResponse(statusCode: response.statusCode, headers: headers, body: data)
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as APIClientError {
            throw error
        } catch {
            throw APIClientError.transport(error.localizedDescription)
        }
    }
}

struct HomepageFeaturedData: Decodable, Sendable {
    struct Highlight: Decodable, Sendable {
        let tmdbId: String
        let startsOn: String
        let endsOn: String
        let priority: Int
        let label: String?
        let enabled: Bool
    }

    struct Promotion: Decodable, Sendable {
        let title: String
        let body: String
        let priority: Int
        let ctaLabel: String?
        let ctaHref: String?

        var destination: URL? {
            guard let ctaHref, !ctaHref.hasPrefix("//"), !ctaHref.contains("\\"),
                  let url = URL(string: ctaHref, relativeTo: URL(string: "https://seret.site"))?.absoluteURL,
                  url.scheme == "https", url.host != nil, url.user == nil, url.password == nil else { return nil }
            return url
        }
    }

    struct Ranking: Decodable, Sendable {
        let asOf: String
        let localReleaseDates: [String: String]
        let ticketedUpcomingIds: [String]
    }

    let highlights: [Highlight]
    let promotions: [Promotion]
    let ranking: Ranking?

    struct MovieSlide: Sendable {
        let movie: Movie
        let mode: CatalogMode
        let label: String?
        let ticketsOnSale: Bool
    }

    enum Slide: Sendable {
        case movie(MovieSlide)
        case promotion(Promotion)
    }

    func slides(nowPlaying: [Movie], comingSoon: [Movie], today: CinemaDay) -> [Slide] {
        let asOf = ranking?.asOf ?? today.isoDate
        let rankingDate = CinemaDay(isoDate: asOf)?.date ?? today.date
        let now = Dictionary(nowPlaying.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
        let soon = Dictionary(comingSoon.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
        let ticketed = Set(ranking?.ticketedUpcomingIds ?? [])
        let active = highlights.filter { $0.enabled && $0.startsOn <= asOf && $0.endsOn >= asOf }
        let scheduled = Dictionary(active.map { ($0.tmdbId, $0) }, uniquingKeysWith: { _, last in last })
        let candidates = Set(now.keys).union(soon.keys).compactMap { id -> (slide: MovieSlide, score: Double, scheduled: Bool)? in
            let releaseDate = soon[id]?.releaseDate ?? ranking?.localReleaseDates[id] ?? now[id]?.releaseDate
            let days = releaseDate.flatMap(CinemaDay.init(isoDate:)).flatMap {
                CinemaDay.calendar.dateComponents([.day], from: rankingDate, to: $0.date).day
            }
            guard (days ?? 0) <= 180, now[id] != nil || (days ?? 0) >= 0 else { return nil }
            let mode: CatalogMode = now[id] != nil && (days ?? 0) <= 0 ? .nowPlaying : .comingSoon
            let preferred = mode == .nowPlaying ? now[id] : soon[id]
            let alternate = mode == .nowPlaying ? soon[id] : now[id]
            guard let movie = Self.eligibleMovie(preferred) ?? Self.eligibleMovie(alternate) else { return nil }

            let highlight = scheduled[id]
            let ticketsOnSale = mode == .nowPlaying || ticketed.contains(id)
            let popularity = max(0, movie.popularity ?? 0)
            let rating = Double(min(10, max(0, highlight?.priority ?? 5)))
            let score = (rating + 2 * popularity / (popularity + 30))
                * Self.timingWeight(mode: mode, days: days, ticketsOnSale: ticketsOnSale)
            let slide = MovieSlide(movie: movie, mode: mode, label: highlight?.label, ticketsOnSale: ticketsOnSale)
            return (slide, score, highlight != nil)
        }.sorted {
            if $0.score != $1.score { return $0.score > $1.score }
            return (Int($0.slide.movie.id) ?? 0) < (Int($1.slide.movie.id) ?? 0)
        }

        let limit = 6
        var chosen = Set(candidates.filter(\.scheduled).prefix(limit).map { $0.slide.movie.id })
        for candidate in candidates {
            if chosen.count >= limit { break }
            chosen.insert(candidate.slide.movie.id)
        }
        var slides = candidates.filter { chosen.contains($0.slide.movie.id) }.map { Slide.movie($0.slide) }
        if let promotion = promotions.max(by: { $0.priority < $1.priority }) {
            slides.insert(.promotion(promotion), at: min(1, slides.count))
        }
        return slides
    }

    private static func eligibleMovie(_ movie: Movie?) -> Movie? {
        guard let movie, let code = movie.movieCode, !code.isEmpty else { return nil }
        let hasBackdrop = !(movie.backdropSrc ?? "").isEmpty
        let hasPoster = !(movie.imageSrc ?? "").isEmpty
        return hasBackdrop || hasPoster ? movie : nil
    }

    private static func timingWeight(mode: CatalogMode, days: Int?, ticketsOnSale: Bool) -> Double {
        if mode == .nowPlaying {
            return 0.8 + (days.map { 0.2 * pow(2, Double($0) / 21) } ?? 0)
        }
        let proximity = days.map { pow(2, -Double($0) / 30) } ?? 0
        return ticketsOnSale ? 0.52 + 0.38 * proximity : 0.25 + 0.35 * proximity
    }
}

struct TicketStatusRequest: Sendable {
    let movieID: String
    let day: CinemaDay
    let revision: String?
    let defaults: TicketAlertPreferences
    let preferredCity: String
    let instant: Date

    func status(subscription: TicketAlertSubscription?, api: any KartiseretAPI) async throws -> TicketAlertMovieStatus {
        try Task.checkCancellation()
        if let subscription {
            return .resolve(subscription: subscription, defaults: defaults, preferredCity: preferredCity,
                            screenings: [], at: instant)
        }
        return try await api.loadTicketStatus(self)
    }

    func resolve(_ screenings: [Showtime]) -> TicketAlertMovieStatus {
        TicketAlertMovieStatus.resolve(subscription: nil, defaults: defaults, preferredCity: preferredCity,
                                       screenings: screenings, at: instant)
    }
}

struct MovieAlternativesRequest: Sendable {
    let request: ShowtimeRequest
    let today: CinemaDay
    let preferences: AccountPreferences.Showtime

    func ranked(_ choices: [String: CinemaDay], neighbors: [String], others: [String]) -> [(String, CinemaDay)] {
        for group in [neighbors, others] {
            let matches = group.compactMap { city in choices[city].map { (city, $0) } }
            if !matches.isEmpty { return Array(matches.prefix(5)) }
        }
        return []
    }
}

protocol KartiseretAPI: Sendable {
    // nil means only the legacy range reader is supported. [:] is a successful empty result.
    func movieAlternatives(_ input: MovieAlternativesRequest) async throws -> [String: CinemaDay]?
    func legacyAlternatives(city: String, from: CinemaDay, through: CinemaDay, movieID: String, revision: String?) async throws -> [Showtime]
    func loadTicketStatus(_ input: TicketStatusRequest) async throws -> TicketAlertMovieStatus
    func loadHomepageFeatured() async throws -> HomepageFeaturedData?
    func loadCatalog(_ mode: CatalogMode) async throws -> CatalogSnapshot
    func loadCities() async throws -> [City]
    func loadTheaterData() async throws -> TheaterData
    func loadShowtimes(
        city: String,
        day: CinemaDay,
        movieID: String?,
        publicationRevision: String?
    ) async throws -> ShowtimesSnapshot
    func loadShowtimeRange(city: String, from: CinemaDay, through: CinemaDay, movieID: String?) async throws -> [Showtime]
    func loadTicketAvailability(movieID: String, from day: CinemaDay) async throws -> [Showtime]
    func loadCinematheques(
        city: String?,
        startDate: String,
        endDate: String,
        publicationRevision: String?
    ) async throws -> CinemathequeSnapshot
    func loadCinemaPage(id: String, publicationRevision: String?) async throws -> CinemaPageSnapshot
    func resolvePublicRouteRenderPath(code: String) async throws -> String
    func createPublicRouteShare(_ request: PublicRouteShareRequest) async throws -> String
    func recordTicketLinkClick(_ request: TicketLinkClickRequest) async
}

extension KartiseretAPI {
    func legacyAlternatives(city: String, from: CinemaDay, through: CinemaDay, movieID: String, revision: String?) async throws -> [Showtime] {
        try await loadShowtimeRange(city: city, from: from, through: through, movieID: movieID)
    }
    func movieAlternatives(_ input: MovieAlternativesRequest) async throws -> [String: CinemaDay]? { nil }
    func loadTicketStatus(_ input: TicketStatusRequest) async throws -> TicketAlertMovieStatus {
        let rows = try await loadTicketAvailability(movieID: input.movieID, from: input.day)
        try Task.checkCancellation()
        return input.resolve(rows)
    }


    func loadTheaterData() async throws -> TheaterData {
        TheaterData(cities: try await loadCities())
    }

    func loadHomepageFeatured() async throws -> HomepageFeaturedData? { nil }

    func loadShowtimeRange(city: String, from: CinemaDay, through: CinemaDay, movieID: String?) async throws -> [Showtime] {
        guard from == through else { throw APIClientError.unsupported }
        return try await loadShowtimes(city: city, day: from, movieID: movieID, publicationRevision: nil).showtimes
    }

    func loadTicketAvailability(movieID: String, from day: CinemaDay) async throws -> [Showtime] {
        throw APIClientError.unsupported
    }

    func loadCinematheques(
        city: String?,
        startDate: String,
        endDate: String,
        publicationRevision: String?
    ) async throws -> CinemathequeSnapshot {
        throw APIClientError.unsupported
    }

    func loadCinemaPage(id: String, publicationRevision: String?) async throws -> CinemaPageSnapshot {
        throw APIClientError.unsupported
    }

    func resolvePublicRouteRenderPath(code: String) async throws -> String {
        throw APIClientError.unsupported
    }

    func createPublicRouteShare(_ request: PublicRouteShareRequest) async throws -> String {
        throw APIClientError.unsupported
    }

    func recordTicketLinkClick(_ request: TicketLinkClickRequest) async {}
}

struct PublicRouteShareRequest: Codable, Hashable, Sendable {
    let movieCode: String
    let tmdbId: String
    let city: String
    let date: String
    let filterMask: Int
    let excludedCinemaIds: [String]
}

struct TicketLinkClickRequest: Encodable, Sendable {
    let tmdbId: String?
    let title: String
    let city: String
    let cinema: String
    let screeningDate: String
    let screeningTime: String
    let screeningTech: String
    let screeningType: String
    let dubLanguage: String?

    init(showtime: Showtime, title: String, city: String, cinema: String) {
        tmdbId = showtime.tmdbId
        self.title = title
        self.city = city
        self.cinema = cinema
        screeningDate = showtime.dateOfShowing
        screeningTime = showtime.displayTime
        screeningTech = showtime.screeningTech
        screeningType = showtime.screeningType
        dubLanguage = showtime.dubLanguage
    }
}

struct URLSessionKartiseretAPI: KartiseretAPI {
    let baseURL: URL
    private let transport: any APITransport
    private let useTicketSummary: Bool

    init(baseURL: URL, transport: any APITransport = URLSessionAPITransport(), useTicketSummary: Bool = true) {
        self.useTicketSummary = useTicketSummary
        self.baseURL = baseURL
        self.transport = transport
    }

    func loadHomepageFeatured() async throws -> HomepageFeaturedData? {
        let (data, _) = try await get(HomepageFeaturedData.self, path: "/api/v1/homepage/featured")
        return data
    }

    func loadCatalog(_ mode: CatalogMode) async throws -> CatalogSnapshot {
        let (data, response) = try await get(MovieCatalogData.self, path: mode.endpoint)
        guard data.mode == mode else { throw APIClientError.invalidResponse }
        return CatalogSnapshot(data: data, publicationRevision: response.header("X-Kartiseret-Publication"))
    }

    func loadCities() async throws -> [City] {
        try await loadTheaterData().cities
    }

    func loadTheaterData() async throws -> TheaterData {
        let (data, _) = try await get(TheaterData.self, path: "/api/v1/theaters")
        return data
    }

    func loadShowtimes(
        city: String,
        day: CinemaDay,
        movieID: String?,
        publicationRevision: String?
    ) async throws -> ShowtimesSnapshot {
        let url = try Self.showtimesURL(baseURL: baseURL, city: city, day: day, movieID: movieID)
        var headers: [String: String] = [:]
        if let publicationRevision {
            headers["X-Kartiseret-Publication"] = publicationRevision
        }
        let (data, response) = try await get(ShowtimesData.self, url: url, headers: headers)
        return ShowtimesSnapshot(showtimes: data.showtimes, publicationRevision: response.header("X-Kartiseret-Publication"))
    }

    func loadShowtimeRange(city: String, from: CinemaDay, through: CinemaDay, movieID: String?) async throws -> [Showtime] {
        let url = try Self.showtimesURL(baseURL: baseURL, city: city, day: from, movieID: movieID, through: through)
        let (data, _) = try await get(ShowtimesData.self, url: url, headers: [:])
        return data.showtimes
    }

    func legacyAlternatives(city: String, from: CinemaDay, through: CinemaDay, movieID: String, revision: String?) async throws -> [Showtime] {
        let url = try Self.showtimesURL(baseURL: baseURL, city: city, day: from, movieID: movieID, through: through)
        var headers: [String: String] = [:]
        headers["X-Kartiseret-Publication"] = revision
        let (data, response) = try await get(ShowtimesData.self, url: url, headers: headers)
        if revision != nil { try validateTicketRevision(response, expected: revision) }
        return data.showtimes
    }

    func movieAlternatives(_ input: MovieAlternativesRequest) async throws -> [String: CinemaDay]? {
        struct Body: Encodable {
            let client = "ios"
            let kind = "alternatives"
            let tmdbId, city, date, fromDate: String
            let filters: AccountPreferences.FilterExclusions
            let excludedCinemaIds: [String]
        }
        struct Choices: Decodable {
            struct Choice: Decodable { let city, date: String }
            let version: Int
            let alternatives: [Choice]
        }
        guard useTicketSummary else { return nil }
        try Task.checkCancellation()
        let lookup = input.request
        guard let id = lookup.movieID,
              let url = URL(string: "/api/v2/ticket-availability/discover", relativeTo: baseURL)?.absoluteURL
        else { throw APIClientError.invalidURL }
        let body = Body(tmdbId: id, city: lookup.city, date: lookup.day.isoDate, fromDate: input.today.isoDate,
                        filters: input.preferences.screeningFilters.unchecked, excludedCinemaIds: input.preferences.excludedCinemaIds)
        var headers = ["Content-Type": "application/json", "Cache-Control": "no-store"]
        headers["X-Kartiseret-Publication"] = lookup.publicationRevision
        do {
            let request = APIHTTPRequest(url: url, headers: headers, method: "POST", body: try JSONEncoder().encode(body))
            let (reply, response) = try await send(Choices.self, request: request)
            try Task.checkCancellation()
            try validateTicketRevision(response, expected: lookup.publicationRevision)
            guard reply.version == 2 else { throw APIClientError.invalidResponse }
            var days: [String: CinemaDay] = [:]
            for choice in reply.alternatives {
                guard !choice.city.isEmpty, days[choice.city] == nil, let day = CinemaDay(isoDate: choice.date),
                      day >= input.today, day <= input.today.addingDays(ShowtimeLogic.maximumDayOffset),
                      choice.city != lookup.city || day > lookup.day else { throw APIClientError.invalidResponse }
                days[choice.city] = day
            }
            return days
        } catch APIClientError.remote(code: "not_found", message: "The requested API route was not found.", statusCode: 404) {
            try Task.checkCancellation()
            return nil
        } catch APIClientError.remote(code: "unsupported_version", message: _, statusCode: 501) {
            try Task.checkCancellation()
            return nil
        }
    }

    private func validateTicketRevision(_ response: APIHTTPResponse, expected: String?) throws {
        guard let actual = response.header("X-Kartiseret-Publication"),
              actual.range(of: #"^(0|[1-9][0-9]{0,18})$"#, options: .regularExpression) != nil,
              expected == nil || expected == actual else { throw APIClientError.invalidResponse }
    }

    private struct TicketSummaryBody: Encodable {
        let client = "ios"
        let tmdbId: String
        let fromDate: String
        let alert: TicketAlertPreferences
    }

    private struct TicketSummary: Decodable {
        struct Target: Decodable {
            let city: String
            let date: String
            let showtime: String
            let cinema: String
        }

        let version: Int
        let covered: Bool
        let first: Target?

        func status(for input: TicketStatusRequest) throws -> TicketAlertMovieStatus {
            guard version == 2 else { throw APIClientError.invalidResponse }
            let cities = input.defaults.cities ?? [input.preferredCity]
            guard covered else {
                guard first == nil else { throw APIClientError.invalidResponse }
                return .eligible
            }
            if cities.isEmpty && input.defaults.notificationMode == "first_per_city" && first == nil {
                return .available(nil)
            }
            guard let first, cities.contains(first.city), let day = CinemaDay(isoDate: first.date),
                  day >= input.day, !first.cinema.isEmpty,
                  ShowtimeLogic.shouldInclude(time: first.showtime, for: day, at: input.instant)
            else { throw APIClientError.invalidResponse }
            return .available(SharedShowtimeLinkContext(
                city: first.city, day: day,
                filterMask: SharedShowtimeLinkContext.filterMask(from: .init(unchecked: input.defaults.filters)),
                excludedCinemaIDs: []
            ))
        }
    }

    func loadTicketStatus(_ input: TicketStatusRequest) async throws -> TicketAlertMovieStatus {
        try Task.checkCancellation()
        if useTicketSummary {
            guard let url = URL(string: "/api/v2/ticket-availability", relativeTo: baseURL)?.absoluteURL else {
                throw APIClientError.invalidURL
            }
            var criteria = input.defaults
            criteria.cities = criteria.cities ?? [input.preferredCity]
            let payload = TicketSummaryBody(tmdbId: input.movieID, fromDate: input.day.isoDate, alert: criteria)
            var headers = ["Content-Type": "application/json", "Cache-Control": "no-store"]
            headers["X-Kartiseret-Publication"] = input.revision
            let request = APIHTTPRequest(url: url, headers: headers, method: "POST", body: try JSONEncoder().encode(payload))
            do {
                let (summary, response) = try await send(TicketSummary.self, request: request)
                try Task.checkCancellation()
                try validateTicketRevision(response, expected: input.revision)
                return try summary.status(for: input)
            } catch APIClientError.remote(code: "not_found", message: "The requested API route was not found.", statusCode: 404) {
                // Only the known legacy router or an explicit version error can fall back.
            } catch APIClientError.remote(code: "unsupported_version", message: _, statusCode: 501) {
            }
        }
        try Task.checkCancellation()
        let rows = try await ticketRows(movieID: input.movieID, from: input.day, revision: input.revision)
        try Task.checkCancellation()
        return input.resolve(rows)
    }

    func loadTicketAvailability(movieID: String, from day: CinemaDay) async throws -> [Showtime] {
        try await ticketRows(movieID: movieID, from: day, revision: nil)
    }

    private func ticketRows(movieID: String, from day: CinemaDay, revision: String?) async throws -> [Showtime] {
        guard var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else {
            throw APIClientError.invalidURL
        }
        components.path = "/api/v1/ticket-availability"
        components.queryItems = [
            URLQueryItem(name: "tmdbId", value: movieID),
            URLQueryItem(name: "fromDate", value: day.isoDate),
        ]
        guard let url = components.url else { throw APIClientError.invalidURL }
        var headers: [String: String] = [:]
        headers["X-Kartiseret-Publication"] = revision
        let (data, response) = try await get(TicketAvailabilityData.self, url: url, headers: headers)
        if let revision, response.header("X-Kartiseret-Publication") != revision { throw APIClientError.invalidResponse }
        return data.showtimes.map {
            Showtime(tmdbId: movieID, screeningCity: $0.screeningCity, dateOfShowing: $0.dateOfShowing,
                     cinema: $0.cinema, showtime: $0.showtime, englishHref: $0.englishHref, hebrewHref: $0.hebrewHref,
                     screeningTech: $0.screeningTech, screeningType: $0.screeningType, dubLanguage: $0.dubLanguage)
        }
    }

    private struct TicketAvailabilityData: Decodable {
        struct Screening: Decodable {
            let screeningCity: String
            let dateOfShowing: String
            let cinema: String
            let showtime: String
            let englishHref: String?
            let hebrewHref: String?
            let screeningTech: String
            let screeningType: String
            let dubLanguage: String?
        }

        let showtimes: [Screening]
    }

    func loadCinematheques(
        city: String?,
        startDate: String,
        endDate: String,
        publicationRevision: String?
    ) async throws -> CinemathequeSnapshot {
        guard var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else {
            throw APIClientError.invalidURL
        }
        components.path = "/api/v1/cinematheques"
        components.queryItems = [
            URLQueryItem(name: "startDate", value: startDate),
            URLQueryItem(name: "endDate", value: endDate),
        ]
        if let city { components.queryItems?.append(URLQueryItem(name: "city", value: city)) }
        guard let url = components.url else { throw APIClientError.invalidURL }
        var headers: [String: String] = [:]
        if let publicationRevision { headers["X-Kartiseret-Publication"] = publicationRevision }
        let (data, response) = try await get(CinemathequeData.self, url: url, headers: headers)
        return CinemathequeSnapshot(data: data, publicationRevision: response.header("X-Kartiseret-Publication"))
    }

    func loadCinemaPage(id: String, publicationRevision: String?) async throws -> CinemaPageSnapshot {
        guard CinemaIdentity.byID(id) != nil,
              let escapedID = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: "/api/v1/cinemas/\(escapedID)", relativeTo: baseURL)?.absoluteURL else {
            throw APIClientError.invalidURL
        }
        var headers: [String: String] = [:]
        if let publicationRevision { headers["X-Kartiseret-Publication"] = publicationRevision }
        let (data, response) = try await get(CinemaPageData.self, url: url, headers: headers)
        return CinemaPageSnapshot(data: data, publicationRevision: response.header("X-Kartiseret-Publication"))
    }

    func resolvePublicRouteRenderPath(code: String) async throws -> String {
        guard code.utf8.count == 8,
              code.utf8.allSatisfy({ (48...57).contains($0) || (97...122).contains($0) }) else {
            throw APIClientError.invalidURL
        }
        let (data, _) = try await get(PublicRouteResolutionData.self, path: "/api/v1/public-routes/\(code)")
        guard Self.isSafePublicRouteRenderPath(data.renderPath) else { throw APIClientError.invalidResponse }
        return data.renderPath
    }

    func createPublicRouteShare(_ request: PublicRouteShareRequest) async throws -> String {
        let body: Data
        do {
            body = try JSONEncoder().encode(request)
        } catch {
            throw APIClientError.invalidResponse
        }
        guard let url = URL(string: "/api/v1/public-routes/shares", relativeTo: baseURL)?.absoluteURL else {
            throw APIClientError.invalidURL
        }
        let response = try await transport.send(APIHTTPRequest(
            url: url,
            headers: ["Content-Type": "application/json"],
            method: "POST",
            body: body
        ))
        let decoder = JSONDecoder()
        guard (200..<300).contains(response.statusCode) else {
            if let envelope = try? decoder.decode(APIEnvelope<PublicRoutePathData>.self, from: response.body),
               let error = envelope.error {
                throw APIClientError.remote(code: error.code, message: error.message, statusCode: response.statusCode)
            }
            throw APIClientError.http(statusCode: response.statusCode)
        }
        let envelope: APIEnvelope<PublicRoutePathData>
        do {
            envelope = try decoder.decode(APIEnvelope<PublicRoutePathData>.self, from: response.body)
        } catch {
            throw APIClientError.invalidResponse
        }
        if let error = envelope.error {
            throw APIClientError.remote(code: error.code, message: error.message, statusCode: response.statusCode)
        }
        guard let data = envelope.data, Self.isOpaquePublicPath(data.path) else {
            throw APIClientError.invalidResponse
        }
        return data.path
    }

    func recordTicketLinkClick(_ request: TicketLinkClickRequest) async {
        guard let url = URL(string: "/api/v1/ticket-link-clicks", relativeTo: baseURL)?.absoluteURL,
              let body = try? JSONEncoder().encode(request) else { return }
        _ = try? await transport.send(APIHTTPRequest(
            url: url,
            headers: ["Content-Type": "application/json"],
            method: "POST",
            body: body,
            timeoutInterval: 2
        ))
    }

    private static func isOpaquePublicPath(_ path: String) -> Bool {
        path.utf8.count == 9 && path.hasPrefix("/") &&
            path.utf8.dropFirst().allSatisfy { (48...57).contains($0) || (97...122).contains($0) }
    }

    private static func isSafePublicRouteRenderPath(_ path: String) -> Bool {
        guard path.utf8.count <= 2_048,
              path.hasPrefix("/"),
              !path.hasPrefix("//"),
              !path.contains("#"),
              !path.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains),
              let components = URLComponents(string: path),
              components.scheme == nil,
              components.host == nil else { return false }
        return true
    }

    static func showtimesURL(baseURL: URL, city: String, day: CinemaDay, movieID: String?, through: CinemaDay? = nil) throws -> URL {
        guard var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else {
            throw APIClientError.invalidURL
        }
        components.path = "/api/v1/showtimes"
        var queryItems = [
            URLQueryItem(name: "city", value: city),
            URLQueryItem(name: "startDate", value: day.isoDate),
            URLQueryItem(name: "endDate", value: (through ?? day).isoDate),
        ]
        if let movieID { queryItems.append(URLQueryItem(name: "tmdbId", value: movieID)) }
        components.queryItems = queryItems
        guard let url = components.url else { throw APIClientError.invalidURL }
        return url
    }

    private func get<Response: Decodable>(
        _ type: Response.Type,
        path: String,
        headers: [String: String] = [:]
    ) async throws -> (Response, APIHTTPResponse) {
        guard let url = URL(string: path, relativeTo: baseURL)?.absoluteURL else {
            throw APIClientError.invalidURL
        }
        return try await get(type, url: url, headers: headers)
    }

    private func get<Response: Decodable>(
        _ type: Response.Type,
        url: URL,
        headers: [String: String]
    ) async throws -> (Response, APIHTTPResponse) {
        try await send(type, request: APIHTTPRequest(url: url, headers: headers))
    }

    private func send<Response: Decodable>(
        _ type: Response.Type, request: APIHTTPRequest
    ) async throws -> (Response, APIHTTPResponse) {
        let response = try await transport.send(request)
        let decoder = JSONDecoder()
        guard (200..<300).contains(response.statusCode) else {
            if let envelope = try? decoder.decode(APIEnvelope<Response>.self, from: response.body),
               let error = envelope.error {
                throw APIClientError.remote(code: error.code, message: error.message, statusCode: response.statusCode)
            }
            throw APIClientError.http(statusCode: response.statusCode)
        }
        let envelope: APIEnvelope<Response>
        do {
            envelope = try decoder.decode(APIEnvelope<Response>.self, from: response.body)
        } catch {
            throw APIClientError.invalidResponse
        }
        if let error = envelope.error {
            throw APIClientError.remote(code: error.code, message: error.message, statusCode: response.statusCode)
        }
        guard let data = envelope.data else { throw APIClientError.invalidResponse }
        return (data, response)
    }
}

private struct PublicRouteResolutionData: Decodable {
    let renderPath: String
}

private struct PublicRoutePathData: Decodable {
    let path: String
}

struct APIEnvelope<Response: Decodable>: Decodable {
    let data: Response?
    let error: RemoteAPIError?
}

struct RemoteAPIError: Decodable, Sendable {
    let code: String
    let message: String
}

enum APIClientError: Error, LocalizedError, Sendable {
    case invalidURL
    case invalidResponse
    case http(statusCode: Int)
    case remote(code: String, message: String, statusCode: Int)
    case transport(String)
    case unauthorized
    case invalidCredentials
    case unsupported

    var code: String? {
        if case let .remote(code, _, _) = self { return code }
        return nil
    }

    var errorDescription: String? {
        switch self {
        case .invalidURL, .invalidResponse:
            "The server returned an unexpected response."
        case let .http(statusCode):
            "The request failed (\(statusCode)). Please try again."
        case let .remote(_, message, _):
            message
        case let .transport(message):
            message.isEmpty ? "Could not connect. Check your connection and try again." : message
        case .unauthorized:
            "Your session has expired. Sign in again to continue."
        case .invalidCredentials:
            "The email or password is incorrect. Check your details and try again."
        case .unsupported:
            "This feature is unavailable in the current data source."
        }
    }
}
