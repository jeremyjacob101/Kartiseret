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
            let (data, response) = try await session.data(for: urlRequest)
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

struct GiveawayCampaign: Decodable, Sendable {
    enum Status: String, Decodable, Sendable {
        case upcoming, active, closed, completed
    }

    let status: Status
    let endsAt: Date?
    let announcementEnabled: Bool
    let serverNow: Date

    var announcementDuration: TimeInterval? { announcementEnabled ? entryDuration : nil }

    var entryDuration: TimeInterval? {
        guard status == .active, let endsAt else { return nil }
        let remaining = endsAt.timeIntervalSince(serverNow)
        return remaining > 0 ? remaining : nil
    }
}

enum GiveawayEntryResult: Equatable, Sendable {
    case accepted, invalid, limited
    case unavailable(GiveawayCampaign.Status)
}

protocol KartiseretAPI: Sendable {
    func loadGiveawayCampaign() async throws -> GiveawayCampaign?
    func enterGiveaway(email: String) async throws -> GiveawayEntryResult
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
    func loadGiveawayCampaign() async throws -> GiveawayCampaign? { nil }
    func enterGiveaway(email: String) async throws -> GiveawayEntryResult { throw APIClientError.unsupported }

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

    init(baseURL: URL, transport: any APITransport = URLSessionAPITransport()) {
        self.baseURL = baseURL
        self.transport = transport
    }

    func loadGiveawayCampaign() async throws -> GiveawayCampaign? {
        guard let url = URL(string: "/api/v1/giveaway", relativeTo: baseURL)?.absoluteURL else {
            throw APIClientError.invalidURL
        }
        let response = try await transport.send(APIHTTPRequest(
            url: url, headers: ["Cache-Control": "no-cache"], timeoutInterval: 15
        ))
        guard (200..<300).contains(response.statusCode) else {
            throw APIClientError.http(statusCode: response.statusCode)
        }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { value in
            let text = try value.singleValueContainer().decode(String.self)
            let formatter = ISO8601DateFormatter()
            formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            if let date = formatter.date(from: text) { return date }
            formatter.formatOptions = [.withInternetDateTime]
            if let date = formatter.date(from: text) { return date }
            throw APIClientError.invalidResponse
        }
        return try decoder.decode(GiveawayCampaign.self, from: response.body)
    }

    func enterGiveaway(email: String) async throws -> GiveawayEntryResult {
        struct Entry: Encodable { let email: String }
        struct Result: Decodable { let status: String }

        guard let url = URL(string: "/api/v1/giveaway/entries", relativeTo: baseURL)?.absoluteURL else {
            throw APIClientError.invalidURL
        }
        let body = try JSONEncoder().encode(Entry(email: email))
        let response = try await transport.send(APIHTTPRequest(
            url: url, headers: ["Content-Type": "application/json"], method: "POST",
            body: body, timeoutInterval: 15
        ))
        if response.statusCode == 429 { return .limited }
        guard [200, 400, 409].contains(response.statusCode) else {
            throw APIClientError.http(statusCode: response.statusCode)
        }
        let result = try JSONDecoder().decode(Result.self, from: response.body)
        switch (response.statusCode, result.status) {
        case (200, "accepted"): return .accepted
        case (400, "invalid"): return .invalid
        case (409, let rawStatus):
            if let status = GiveawayCampaign.Status(rawValue: rawStatus), status != .active {
                return .unavailable(status)
            }
            fallthrough
        default: throw APIClientError.invalidResponse
        }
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

    func loadTicketAvailability(movieID: String, from day: CinemaDay) async throws -> [Showtime] {
        guard var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else {
            throw APIClientError.invalidURL
        }
        components.path = "/api/v1/ticket-availability"
        components.queryItems = [
            URLQueryItem(name: "tmdbId", value: movieID),
            URLQueryItem(name: "fromDate", value: day.isoDate),
        ]
        guard let url = components.url else { throw APIClientError.invalidURL }
        let (data, _) = try await get(TicketAvailabilityData.self, url: url, headers: [:])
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
        let response = try await transport.send(APIHTTPRequest(url: url, headers: headers))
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
