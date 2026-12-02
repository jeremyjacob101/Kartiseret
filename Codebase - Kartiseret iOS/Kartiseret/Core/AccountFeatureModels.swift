import Foundation

struct TicketAlertSubscription: Decodable, Identifiable, Sendable {
    let tmdbId: String
    let createdAt: String
    let notifiedAt: String?
    let deliveryTitle: String?
    let deliveryDate: String?
    let completedCities: [String]
    var criteriaOverrides: TicketAlertCriteriaOverride?
    var id: String { tmdbId }
}

struct TicketAlertCriteriaOverride: Codable, Equatable, Sendable {
    struct FilterOverrides: Codable, Equatable, Sendable {
        var showType: [String]?
        var screenFormat: [String]?
        var screeningTech: [String]?
        var dubLanguage: [String]?
    }

    var cities: [String]?
    var notificationMode: String?
    var filters: FilterOverrides?
    var followsPreferredCity = false

    private enum CodingKeys: String, CodingKey { case cities, notificationMode, filters }

    init() {}

    init(from decoder: Decoder) throws {
        let fields = try decoder.container(keyedBy: CodingKeys.self)
        cities = try fields.decodeIfPresent([String].self, forKey: .cities)
        followsPreferredCity = fields.contains(.cities) && cities == nil
        notificationMode = try fields.decodeIfPresent(String.self, forKey: .notificationMode)
        filters = try fields.decodeIfPresent(FilterOverrides.self, forKey: .filters)
    }

    func encode(to encoder: Encoder) throws {
        var fields = encoder.container(keyedBy: CodingKeys.self)
        if followsPreferredCity && cities == nil { try fields.encodeNil(forKey: .cities) }
        else { try fields.encodeIfPresent(cities, forKey: .cities) }
        try fields.encodeIfPresent(notificationMode, forKey: .notificationMode)
        try fields.encodeIfPresent(filters, forKey: .filters)
    }
}

struct TicketAlertPage: Decodable, Sendable {
    let subscriptions: [TicketAlertSubscription]
    let nextOffset: Int?
}

struct ComingSoonWatch: Decodable, Identifiable, Sendable {
    let tmdbId: String
    let title: String
    let releaseYear: Int?
    let notifiedAt: String?
    let comingSoonDate: String?
    var id: String { tmdbId }
}

struct ComingSoonWatchPage: Decodable, Sendable { let watches: [ComingSoonWatch] }

struct LetterboxdSource: Decodable, Identifiable, Sendable {
    let id: String
    let sourceUrl: String
    let sourceType: String
    let lastSyncAttemptAt: String?
    let lastSuccessfulSyncAt: String?
    let lastSyncError: String?
    let filmCount: Int
    let matchedFilmCount: Int
}

struct LetterboxdSourcePage: Decodable, Sendable { let sources: [LetterboxdSource] }

struct WalletTicket: Codable, Identifiable, Equatable, Sendable {
    let id: String
    let tmdbId: String?
    let title: String
    let city: String
    let cinema: String
    let screeningDate: String
    let screeningTime: String
    let reminderEnabled: Bool
    let createdAt: String
    let updatedAt: String
}

struct WalletTicketQRCode: Codable, Identifiable, Equatable, Sendable {
    let id: String
    let qrMessage: String
}

struct WalletTicketDetail: Codable, Identifiable, Equatable, Sendable {
    let id: String
    let tmdbId: String?
    let title: String
    let city: String
    let cinema: String
    let screeningDate: String
    let screeningTime: String
    let reminderEnabled: Bool
    let createdAt: String
    let updatedAt: String
    let qrMessage: String
    let qrCodes: [WalletTicketQRCode]

    private enum CodingKeys: String, CodingKey {
        case id, tmdbId, title, city, cinema, screeningDate, screeningTime
        case reminderEnabled, createdAt, updatedAt, qrMessage, qrCodes
    }

    init(
        id: String,
        tmdbId: String?,
        title: String,
        city: String,
        cinema: String,
        screeningDate: String,
        screeningTime: String,
        reminderEnabled: Bool,
        createdAt: String,
        updatedAt: String,
        qrMessage: String,
        qrCodes: [WalletTicketQRCode]? = nil
    ) {
        self.id = id
        self.tmdbId = tmdbId
        self.title = title
        self.city = city
        self.cinema = cinema
        self.screeningDate = screeningDate
        self.screeningTime = screeningTime
        self.reminderEnabled = reminderEnabled
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.qrMessage = qrMessage
        self.qrCodes = qrCodes ?? [WalletTicketQRCode(id: id, qrMessage: qrMessage)]
    }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        id = try values.decode(String.self, forKey: .id)
        tmdbId = try values.decodeIfPresent(String.self, forKey: .tmdbId)
        title = try values.decode(String.self, forKey: .title)
        city = try values.decode(String.self, forKey: .city)
        cinema = try values.decode(String.self, forKey: .cinema)
        screeningDate = try values.decode(String.self, forKey: .screeningDate)
        screeningTime = try values.decode(String.self, forKey: .screeningTime)
        reminderEnabled = try values.decode(Bool.self, forKey: .reminderEnabled)
        createdAt = try values.decode(String.self, forKey: .createdAt)
        updatedAt = try values.decode(String.self, forKey: .updatedAt)
        qrMessage = try values.decode(String.self, forKey: .qrMessage)
        qrCodes = try values.decodeIfPresent([WalletTicketQRCode].self, forKey: .qrCodes)
            ?? [WalletTicketQRCode(id: id, qrMessage: qrMessage)]
    }

    func encode(to encoder: Encoder) throws {
        var values = encoder.container(keyedBy: CodingKeys.self)
        try values.encode(id, forKey: .id)
        try values.encodeIfPresent(tmdbId, forKey: .tmdbId)
        try values.encode(title, forKey: .title)
        try values.encode(city, forKey: .city)
        try values.encode(cinema, forKey: .cinema)
        try values.encode(screeningDate, forKey: .screeningDate)
        try values.encode(screeningTime, forKey: .screeningTime)
        try values.encode(reminderEnabled, forKey: .reminderEnabled)
        try values.encode(createdAt, forKey: .createdAt)
        try values.encode(updatedAt, forKey: .updatedAt)
        try values.encode(qrMessage, forKey: .qrMessage)
        try values.encode(qrCodes, forKey: .qrCodes)
    }
}

struct WalletTicketDetailsPage: Decodable, Sendable {
    let tickets: [WalletTicketDetail]
}

struct WalletTicketScreening: Codable, Equatable, Sendable {
    var tmdbId: String?
    var title: String
    var city: String
    var cinema: String
    var screeningDate: String
    var screeningTime: String
}

struct WalletTicketList: Decodable, Sendable { let tickets: [WalletTicket] }
struct WalletTicketDetailPage: Decodable, Sendable { let ticket: WalletTicketDetail }
struct WalletTicketChangePage: Decodable, Sendable { let ticket: WalletTicket }
struct WalletTicketRecentScreeningPage: Decodable, Sendable { let screening: WalletTicketScreening? }

struct TicketPassRoute: Hashable, Sendable {
    let ticketID: String?
}

struct MovieDisplayRule: Codable, Identifiable, Sendable {
    let tmdbId: String
    let title: String
    let releaseYear: Int?
    var treatment: String
    var hideBackdrop: Bool
    var id: String { tmdbId }
}

struct MovieDisplayRulePage: Decodable, Sendable {
    let preferences: [MovieDisplayRule]
    let nextCursor: String?
}

struct TicketAlertPreferences: Codable, Equatable, Sendable {
    var cities: [String]?
    var notificationMode = "first_any_city"
    var filters = AccountPreferences.FilterExclusions()
}

struct TicketAlertPreferencesData: Decodable, Sendable { let preferences: TicketAlertPreferences }


enum TicketAlertMovieStatus: Equatable {
    case eligible
    case available(SharedShowtimeLinkContext?)
    case watching
    case sent

    static func resolve(
        subscription: TicketAlertSubscription?,
        defaults: TicketAlertPreferences,
        preferredCity: String,
        screenings: [Showtime],
        at instant: Date
    ) -> Self {
        let overrides = subscription?.criteriaOverrides
        let cities = overrides?.cities ?? (overrides?.followsPreferredCity == true ? nil : defaults.cities) ?? [preferredCity]
        let perCity = (overrides?.notificationMode ?? defaults.notificationMode) == "first_per_city"

        if let subscription {
            let completed = Set(subscription.completedCities)
            let sent = perCity ? cities.allSatisfy(completed.contains) : !completed.isEmpty || subscription.notifiedAt != nil
            return sent ? .sent : .watching
        }

        let matching = screenings.filter { screening in
            guard cities.contains(screening.screeningCity), screening.bookingURL != nil,
                  let day = CinemaDay(isoDate: screening.dateOfShowing) else { return false }
            return ShowtimeLogic.shouldInclude(screening, for: day, at: instant) &&
                ShowtimeLogic.matchesAlertFilters(screening, exclusions: defaults.filters)
        }
        let available = Set(matching.map(\.screeningCity))
        let covered = perCity ? cities.allSatisfy(available.contains) : !available.isEmpty
        guard covered else { return .eligible }
        let first = matching.min { lhs, rhs in
            (lhs.dateOfShowing, ShowtimeLogic.sortValue(lhs.showtime), lhs.screeningCity, lhs.cinema) <
                (rhs.dateOfShowing, ShowtimeLogic.sortValue(rhs.showtime), rhs.screeningCity, rhs.cinema)
        }
        guard let first, let day = CinemaDay(isoDate: first.dateOfShowing) else { return .available(nil) }
        return .available(SharedShowtimeLinkContext(
            city: first.screeningCity, day: day,
            filterMask: SharedShowtimeLinkContext.filterMask(from: .init(unchecked: defaults.filters)),
            excludedCinemaIDs: []
        ))
    }
}
