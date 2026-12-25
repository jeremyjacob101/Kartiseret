import UIKit
import CoreGraphics
import Foundation
import XCTest
@testable import Kartiseret

final class CoreAndAPITests: XCTestCase {
    @MainActor
    func testScreeningGrid() {
        XCTAssertEqual(TicketAlertFilterGroup.allCases.map(\.rawValue), ["showType", "screeningTech", "screenFormat", "dubLanguage"])
        XCTAssertEqual(ScreeningGrid.toggling("VIP", in: ["Regular"]), ["Regular", "VIP"])
        XCTAssertEqual(ScreeningGrid.toggling("VIP", in: ["VIP", "Prime"]), ["Prime"])
    }

    func testInlineTrailersUseOnlyValidatedYouTubeIDs() throws {
        let sources = [
            "M7lc1UVf-VE",
            "https://www.youtube.com/watch?v=M7lc1UVf-VE",
            "https://youtu.be/M7lc1UVf-VE?t=4",
            "https://www.youtube.com/shorts/M7lc1UVf-VE",
        ]
        for source in sources {
            let trailer = try XCTUnwrap(YouTubeTrailer(source))
            XCTAssertEqual(trailer.watchURL.absoluteString, "https://www.youtube.com/watch?v=M7lc1UVf-VE")
            XCTAssertEqual(trailer.embedURL.absoluteString, "https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?playsinline=1")
        }
        XCTAssertNil(YouTubeTrailer("https://youtube.com.example.org/watch?v=M7lc1UVf-VE"))
        XCTAssertNil(YouTubeTrailer("M7lc1UVf-VE&autoplay=1"))
        XCTAssertNil(YouTubeTrailer("invalid"))
    }

    func testSavedTicketQRIsAnOpaqueBitmapWithVisibleModules() throws {
        let image = try XCTUnwrap(TicketQRCodeRenderer.makeBitmap("TEST-TICKET-00704"))
        let width = image.width
        XCTAssertEqual(width, image.height)
        let context = try XCTUnwrap(CGContext(
            data: nil, width: width, height: width, bitsPerComponent: 8,
            bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(),
            bitmapInfo: CGImageAlphaInfo.none.rawValue
        ))
        context.setFillColor(gray: 1, alpha: 1)
        let bounds = CGRect(x: 0, y: 0, width: width, height: width)
        context.fill(bounds)
        context.draw(image, in: bounds)
        let pixels = try XCTUnwrap(context.data).assumingMemoryBound(to: UInt8.self)
        XCTAssertTrue((0..<(width * width)).contains { pixels[$0] == 0 })
        XCTAssertTrue((0..<(width * 32)).allSatisfy { pixels[$0] == 255 })
        XCTAssertTrue((0..<width).allSatisfy { row in
            (0..<32).allSatisfy { pixels[row * width + $0] == 255 }
        })
        XCTAssertNil(TicketQRCodeRenderer.makeBitmap(""))
    }

    func testTicketQRValidatesCompactAndMixedSegments() {
        // Synthetic QR segments with the same modes as the cinema screenshots.
        let alpha = qrCodewords([(2, 4), (3, 9), (10 * 45 + 11, 11), (12, 6), (0, 4)])
        XCTAssertEqual(TicketQRPayload.validatedText("ABC", codewords: alpha, version: 2), "ABC")

        let mixed = qrCodewords([
            (1, 4), (5, 10), (7, 10), (4, 7), // "00704"
            (4, 4), (2, 8), (45, 8), (97, 8), // "-a"
            (0, 4)
        ])
        XCTAssertEqual(TicketQRPayload.validatedText("00704-a", codewords: mixed, version: 2), "00704-a")
        XCTAssertNil(TicketQRPayload.validatedText("00704-b", codewords: mixed, version: 2))
        XCTAssertNil(TicketQRPayload.validatedText("00704-a", codewords: Data(mixed.prefix(4)), version: 2))
    }

    func testTicketQRRequiresExactUTF8AndRejectsUnsupportedModes() {
        let utf8 = qrCodewords([(7, 4), (26, 8), (4, 4), (2, 8), (195, 8), (169, 8), (0, 4)])
        XCTAssertEqual(TicketQRPayload.validatedText("é", codewords: utf8, version: 1), "é")
        XCTAssertNil(TicketQRPayload.validatedText("e\u{0301}", codewords: utf8, version: 1))
        let latin1 = qrCodewords([(4, 4), (1, 8), (233, 8), (0, 4)])
        XCTAssertNil(TicketQRPayload.validatedText("é", codewords: latin1, version: 1))
        XCTAssertNil(TicketQRPayload.validatedText("A", codewords: Data([0x50]), version: 1))
    }

    private func qrCodewords(_ fields: [(Int, Int)]) -> Data {
        var bits: [Int] = []
        for (value, width) in fields {
            for shift in (0..<width).reversed() { bits.append((value >> shift) & 1) }
        }
        while bits.count % 8 != 0 { bits.append(0) }
        return Data(stride(from: 0, to: bits.count, by: 8).map { offset in
            bits[offset..<(offset + 8)].reduce(UInt8(0)) { ($0 << 1) | UInt8($1) }
        })
    }

    func testUserPreferenceCategoriesMirrorTheWebsiteSections() {
        XCTAssertEqual(
            UserPreferenceCategory.allCases.map(\.title),
            ["Showtimes", "Discovery", "Appearance", "Notifications", "Account"]
        )
        XCTAssertEqual(Set(UserPreferenceCategory.allCases.map(\.id)).count, 5)
        XCTAssertTrue(UserPreferenceCategory.allCases.allSatisfy { !$0.summary.isEmpty && !$0.systemImage.isEmpty })
    }

    func testCinemaPreferenceCountOnlyCountsKnownIncludedCinemas() {
        XCTAssertEqual(CinemaIdentity.includedCount(excluding: []), CinemaIdentity.all.count)

        let excluded = Set([CinemaIdentity.all[0].id, "stale-cinema-id"])
        XCTAssertEqual(CinemaIdentity.includedCount(excluding: excluded), CinemaIdentity.all.count - 1)
        XCTAssertGreaterThanOrEqual(CinemaIdentity.includedCount(excluding: Set(["stale-cinema-id"])), 0)
    }

    func testUniversalLinkParserRoutesSupportedWebsiteDestinations() throws {
        XCTAssertEqual(UniversalLinkDestination.parse(URL(string: "https://seret.site/")!), .discover)
        XCTAssertEqual(UniversalLinkDestination.parse(URL(string: "https://seret.site/movies")!), .catalog(.nowPlaying))
        XCTAssertEqual(UniversalLinkDestination.parse(URL(string: "https://seret.site/soons/")!), .catalog(.comingSoon))
        XCTAssertEqual(UniversalLinkDestination.parse(URL(string: "https://seret.site/showtimes")!), .showtimes)
        XCTAssertEqual(UniversalLinkDestination.parse(URL(string: "https://seret.site/a1b2c3d4")!), .publicRouteCode("a1b2c3d4"))
        XCTAssertNil(UniversalLinkDestination.parse(URL(string: "https://seret.site/c/smBcm2HtRvQA")!))
        XCTAssertEqual(UniversalLinkDestination.parse(URL(string: "https://seret.site/Ab1")!), .movie(UniversalMovieLink(routeCode: "Ab1", explicitDate: nil, excludedCinemaIDs: nil)))
        XCTAssertEqual(UniversalLinkDestination.parse(URL(string: "https://seret.site/reset-password?token=secret")!), nil)
    }

    func testUniversalLinksRouteHebrewPagesAndSavedTickets() {
        XCTAssertEqual(UniversalLinkDestination.parse(URL(string: "https://seret.site/he")!), .discover)
        XCTAssertEqual(UniversalLinkDestination.parse(URL(string: "https://seret.site/he/cinemas/jerusalem-cinematheque")!), .cinema(id: "smBcm2HtRvQA"))
        XCTAssertNil(UniversalLinkDestination.parse(URL(string: "https://seret.site/cinemas/unknown")!))
        XCTAssertEqual(UniversalLinkDestination.parse(URL(string: "https://seret.site/he/showtimes/haifa")!), .city(slug: "haifa"))
        XCTAssertEqual(UniversalLinkDestination.parse(URL(string: "https://seret.site/user?tab=tickets")!), .tickets)
        XCTAssertEqual(UniversalLinkDestination.parse(URL(string: "https://seret.site/he/user?tab=tickets")!), .tickets)
        XCTAssertEqual(UniversalLinkDestination.parse(URL(string: "https://seret.site/user?tab=tickets&tab=security")!), .account)
        XCTAssertNil(UniversalLinkDestination.parse(URL(string: "https://seret.site/he/user?tab=tickets#no_universal_links")!))
    }

    func testUniversalLinkParserRejectsUntrustedOriginsAndMalformedMoviePaths() {
        for value in [
            "http://seret.site/Ab1",
            "https://www.seret.site/Ab1",
            "https://seret.site.attacker.example/Ab1",
            "https://user@seret.site/Ab1",
            "https://seret.site:8443/Ab1",
            "https://seret.site/Ab12",
            "https://seret.site/A7zlb1i",
            "https://seret.site/Ab1?fallback=1#no_universal_links",
            "https://seret.site/c/unknown-cinema",
        ] {
            XCTAssertNil(UniversalLinkDestination.parse(URL(string: value)! ), value)
        }
    }

    func testStructuredWebShowtimeLinkUsesExactDateCityAndFilterMask() throws {
        let url = URL(string: "https://seret.site/he/A7z2319Rgu")!
        guard case .movie(let link) = UniversalLinkDestination.parse(url) else { return XCTFail("Expected structured share") }
        let today = try XCTUnwrap(CinemaDay(isoDate: "2026-11-04"))
        let context = try XCTUnwrap(link.sharedContext(fallbackCity: "Jerusalem", today: today))
        XCTAssertEqual(link.movieCode, "A7z")
        XCTAssertEqual(context.city, "Tel Aviv")
        XCTAssertEqual(context.day.isoDate, "2027-01-15")
        XCTAssertEqual(context.filterMask, 2_097_151)
        XCTAssertNil(UniversalLinkDestination.parse(URL(string: "https://seret.site/A7z2319Rgi")!))
        XCTAssertNil(UniversalLinkDestination.parse(URL(string: "https://seret.site/A7z99WWWWW")!))
    }

    func testSharedMovieShowtimeLinkPreservesItsContext() throws {
        let link = try XCTUnwrap(UniversalLinkDestination.parse(URL(string: "https://seret.site/A7zlb1fHK?date=2027-01-15")!))
        guard case .movie(let movieLink) = link else { return XCTFail("Expected a movie link") }
        let today = try XCTUnwrap(CinemaDay(isoDate: "2027-01-15"))
        let context = try XCTUnwrap(movieLink.sharedContext(fallbackCity: "Jerusalem", today: today))

        XCTAssertEqual(movieLink.movieCode, "A7z")
        XCTAssertEqual(context.city, "Tel Aviv")
        XCTAssertEqual(context.day.isoDate, "2027-01-15")
        XCTAssertEqual(context.filterMask, 45_120)
        XCTAssertEqual(context.filterState.unchecked.showType, ["VIP"])
        XCTAssertEqual(context.filterState.unchecked.screenFormat, ["3D"])
        XCTAssertEqual(context.filterState.unchecked.screeningTech, ["IMAX"])
        XCTAssertEqual(context.filterState.unchecked.dubLanguage, ["French"])

        let routeOnlyLink = try XCTUnwrap(UniversalLinkDestination.parse(URL(string: "https://seret.site/A7zlb1fHK")!))
        guard case .movie(let routeOnlyMovieLink) = routeOnlyLink else { return XCTFail("Expected a movie link") }
        XCTAssertEqual(routeOnlyMovieLink.sharedContext(fallbackCity: "Jerusalem", today: today)?.day.isoDate, "2027-01-15")

    }

    func testCompletedTicketAlertsUseNotificationModeAndExplicitPreferredCity() throws {
        let response = #"{"tmdbId":"101","createdAt":"2026-11-04","notifiedAt":"2026-11-06","completedCities":["Haifa"],"criteriaOverrides":{"notificationMode":"first_per_city","cities":null}}"#
        let subscription = try JSONDecoder().decode(TicketAlertSubscription.self, from: Data(response.utf8))
        func status(_ preferredCity: String, _ subscription: TicketAlertSubscription) -> TicketAlertMovieStatus {
            TicketAlertMovieStatus.resolve(subscription: subscription, defaults: .init(cities: ["Jerusalem", "Haifa"]),
                                           preferredCity: preferredCity, screenings: [], at: .now)
        }
        XCTAssertEqual(status("Haifa", subscription), .sent)
        XCTAssertEqual(status("Jerusalem", subscription), .watching)
        var anyCity = subscription
        anyCity.criteriaOverrides?.notificationMode = "first_any_city"
        XCTAssertEqual(status("Jerusalem", anyCity), .sent)
        let encoded = try JSONEncoder().encode(XCTUnwrap(subscription.criteriaOverrides))
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: encoded) as? [String: Any])
        XCTAssertTrue(fields["cities"] is NSNull)
    }

    func testExpiredSharedShowtimeLinkKeepsExactDate() throws {
        let expiredURL = try XCTUnwrap(URL(string: "https://seret.site/A7zlb1fHK?date=2027-01-14"))
        guard case .movie(let link) = try XCTUnwrap(UniversalLinkDestination.parse(expiredURL)) else {
            return XCTFail("Expected a movie link")
        }
        let today = try XCTUnwrap(CinemaDay(isoDate: "2027-01-15"))

        let context = try XCTUnwrap(link.sharedContext(fallbackCity: "Jerusalem", today: today))

        XCTAssertEqual(context.day.isoDate, "2027-01-14")
    }

    func testInfinityVisionShowtimeLinkDecodesItsFilters() throws {
        let url = try XCTUnwrap(URL(string: "https://seret.site/A7zlbI6Og?date=2027-01-15"))
        guard case .movie(let movieLink) = try XCTUnwrap(UniversalLinkDestination.parse(url)) else {
            return XCTFail("Expected a movie link")
        }
        let today = try XCTUnwrap(CinemaDay(isoDate: "2027-01-15"))
        let context = try XCTUnwrap(movieLink.sharedContext(fallbackCity: "Jerusalem", today: today))
        XCTAssertEqual(context.filterState.unchecked.screeningTech, ["Infinity Vision"])
    }

    func testInfinityVisionParticipatesInNativeShowtimeFiltering() {
        let screening = Showtime(
            tmdbId: "101", screeningCity: "Tel Aviv", dateOfShowing: "2027-01-15",
            cinema: "Planet Cinema", showtime: "19:30", englishHref: nil, hebrewHref: nil,
            screeningTech: "2D ScreenX Infinity Vision", screeningType: "Regular", dubLanguage: nil
        )
        var state = AccountPreferences.Showtime.FilterState()
        state.unchecked.screeningTech = ["ScreenX"]
        XCTAssertTrue(ShowtimeLogic.matchesSavedFilters(screening, state: state))

        state.unchecked.screeningTech.append("Infinity Vision")
        XCTAssertFalse(ShowtimeLogic.matchesSavedFilters(screening, state: state))
    }

    @MainActor
    func testMovieLinkResolutionPreservesCaseAndSavedSelection() async throws {
        let body = #"{"data":{"mode":"nowPlaying","movies":[{"tmdbId":"1","title":"Uppercase","year":2026,"genres":[],"runtime":90,"movieCode":"Ab1"},{"tmdbId":"2","title":"Lowercase","year":2026,"genres":[],"runtime":90,"movieCode":"ab1"}],"movieCodesStatus":"ready"},"error":null}"#
        let transport = StubTransport(responses: [httpResponse(body)])
        let defaults = try XCTUnwrap(UserDefaults(suiteName: UUID().uuidString))
        let store = AppStore(api: URLSessionKartiseretAPI(baseURL: URL(string: "https://seret.site")!, transport: transport), defaults: defaults)
        let originalCity = store.selectedCity
        let originalDay = store.selectedDay
        let resolution = await store.resolveMovieLink(UniversalMovieLink(routeCode: "ab1", explicitDate: nil, excludedCinemaIDs: nil), fallbackCity: "Tel Aviv")
        guard case .route(let route) = resolution else { return XCTFail("Expected a movie route") }
        XCTAssertEqual(route.movieID, "2")
        XCTAssertEqual(store.selectedCity, originalCity)
        XCTAssertEqual(store.selectedDay, originalDay)
    }

    func testTicketAvailabilityPreservesMetadataForCriteriaAndFutureDates() async throws {
        let transport = StubTransport(responses: [
            httpResponse(#"{"data":{"showtimes":[{"screeningCity":"Haifa","dateOfShowing":"2026-11-15","showtime":"19:30","cinema":"Fixture Theater","englishHref":"https://example.test/ticket","screeningTech":"IMAX","screeningType":"Regular"}]},"error":null}"#),
            httpResponse(#"{"data":{"showtimes":[{"screeningCity":"Haifa","dateOfShowing":"2026-11-04","showtime":"08:00","cinema":"Fixture Theater","englishHref":"https://example.test/ticket","screeningTech":"IMAX","screeningType":"Regular"}]},"error":null}"#),
        ])
        let api = URLSessionKartiseretAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)
        let instant = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-11-04T12:00:00Z"))

        let day = CinemaDay.current(at: instant)
        let future = try await api.loadTicketAvailability(movieID: "101", from: day)
        let elapsed = try await api.loadTicketAvailability(movieID: "101", from: day)
        func status(_ rows: [Showtime], _ criteria: TicketAlertPreferences) -> TicketAlertMovieStatus {
            TicketAlertMovieStatus.resolve(subscription: nil, defaults: criteria, preferredCity: "Jerusalem",
                                           screenings: rows, at: instant)
        }
        XCTAssertEqual(status(future, .init()), .eligible)
        var criteria = TicketAlertPreferences(cities: ["Haifa"])
        guard case .available(let target?) = status(future, criteria) else { return XCTFail("Expected matching showtime") }
        XCTAssertEqual(target.city, "Haifa")
        XCTAssertEqual(target.day.isoDate, "2026-11-15")
        XCTAssertEqual(status(elapsed, criteria), .eligible)
        criteria.filters.screeningTech = ["IMAX"]
        XCTAssertEqual(status(future, criteria), .eligible)
        criteria.filters.screeningTech = []
        criteria.notificationMode = "first_per_city"
        criteria.cities = ["Haifa", "Jerusalem"]
        XCTAssertEqual(status(future, criteria), .eligible)
        criteria.cities = ["Haifa"]
        criteria.filters.screenFormat = ["3D"]
        guard case .available(let filteredTarget?) = status(future, criteria) else { return XCTFail("Expected matching showtime") }
        XCTAssertEqual(filteredTarget.filterState.unchecked.screenFormat, ["3D"])
        let requests = await transport.capturedRequests()
        let request = try XCTUnwrap(requests.last)
        let components = try XCTUnwrap(URLComponents(url: request.url, resolvingAgainstBaseURL: false))
        XCTAssertEqual(components.path, "/api/v1/ticket-availability")
        XCTAssertEqual(components.queryItems, [
            URLQueryItem(name: "tmdbId", value: "101"),
            URLQueryItem(name: "fromDate", value: "2026-11-04"),
        ])
    }

    func testCinemaDayUsesJerusalemOneOhFiveCutoff() throws {
        let before = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-11-04T23:04:00Z"))
        let atCutoff = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-11-04T23:05:00Z"))

        XCTAssertEqual(CinemaDay.current(at: before).isoDate, "2026-11-04")
        XCTAssertEqual(CinemaDay.current(at: atCutoff).isoDate, "2026-11-05")
    }

    func testScreeningGracePeriodAndPostMidnightSort() throws {
        let day = try XCTUnwrap(CinemaDay(isoDate: "2026-11-04"))
        let screening = makeShowtime(time: "00:30", date: day.isoDate)
        let withinGrace = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-11-04T22:45:00Z"))
        let outsideGrace = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-11-04T22:46:00Z"))

        XCTAssertTrue(ShowtimeLogic.shouldInclude(screening, for: day, at: withinGrace))
        XCTAssertFalse(ShowtimeLogic.shouldInclude(screening, for: day, at: outsideGrace))
        XCTAssertGreaterThan(ShowtimeLogic.sortValue("00:30"), ShowtimeLogic.sortValue("23:00"))
    }

    func testDateRangeIsLimitedTo180DaysIncludingToday() throws {
        let today = try XCTUnwrap(CinemaDay(isoDate: "2026-11-04"))
        XCTAssertTrue(ShowtimeLogic.isWithinSelectableRange(today, today: today))
        XCTAssertTrue(ShowtimeLogic.isWithinSelectableRange(today.addingDays(179), today: today))
        XCTAssertFalse(ShowtimeLogic.isWithinSelectableRange(today.addingDays(180), today: today))
        XCTAssertFalse(ShowtimeLogic.isWithinSelectableRange(today.addingDays(-1), today: today))
    }

    func testGroupingFiltersCityAndMovieDeduplicatesAndSorts() throws {
        let day = try XCTUnwrap(CinemaDay(isoDate: "2026-11-04"))
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-11-04T12:00:00Z"))
        let first = makeMovie(id: "1", title: "First")
        let second = makeMovie(id: "2", title: "Second")
        let rows = [
            makeShowtime(id: "1", cinema: "Zeta", time: "00:30", date: day.isoDate),
            makeShowtime(id: "1", cinema: "Zeta", time: "23:00", date: day.isoDate),
            makeShowtime(id: "1", cinema: "Zeta", time: "23:00", date: day.isoDate),
            makeShowtime(id: "2", cinema: "Alpha", time: "18:00", date: day.isoDate),
            makeShowtime(id: "1", city: "Haifa", cinema: "Other", time: "19:00", date: day.isoDate),
        ]

        let groups = ShowtimeLogic.group(rows, movies: [first, second], city: "Jerusalem", day: day, at: now)

        XCTAssertEqual(groups.map(\.movie.tmdbId), ["1", "2"])
        XCTAssertEqual(groups[0].cinemas.map(\.name), ["Zeta"])
        XCTAssertEqual(groups[0].cinemas[0].showtimes.map(\.displayTime), ["23:00", "00:30"])
        XCTAssertEqual(groups[0].cinemas[0].showtimes.count, 2)
    }

    func testGroupingReturnsEmptyForNoMatchingShowtimes() throws {
        let day = try XCTUnwrap(CinemaDay(isoDate: "2026-11-04"))
        let instant = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-11-04T12:00:00Z"))

        XCTAssertTrue(ShowtimeLogic.group([], movies: [makeMovie()], city: "Jerusalem", day: day, at: instant).isEmpty)
    }

    func testBookingURLPrefersEnglishAndFallsBackToHebrew() {
        let english = makeShowtime(english: "https://tickets.example/en", hebrew: "https://tickets.example/he")
        let fallback = makeShowtime(english: nil, hebrew: "https://tickets.example/he")
        let invalid = makeShowtime(english: "javascript:alert(1)", hebrew: nil)

        XCTAssertEqual(english.bookingURL?.absoluteString, "https://tickets.example/en")
        XCTAssertEqual(english.bookingURL(in: Locale(identifier: "he-IL"))?.absoluteString, "https://tickets.example/he")
        let hebrewFallback = makeShowtime(english: "https://tickets.example/en", hebrew: nil)
        XCTAssertEqual(hebrewFallback.bookingURL(in: Locale(identifier: "he"))?.absoluteString, "https://tickets.example/en")
        XCTAssertEqual(fallback.bookingURL?.absoluteString, "https://tickets.example/he")
        XCTAssertNil(invalid.bookingURL)
    }

    func testReleaseCategoryUsesTheWebThreeYearBoundary() {
        XCTAssertEqual(ShowtimeLogic.releaseCategory(for: makeMovie(id: "2023", title: "Older", year: 2023), currentYear: 2026), .reReleases)
        XCTAssertEqual(ShowtimeLogic.releaseCategory(for: makeMovie(id: "2024", title: "Current", year: 2024), currentYear: 2026), .newReleases)
        XCTAssertEqual(ShowtimeLogic.releaseCategory(for: makeMovie(id: "0", title: "Unknown", year: 0), currentYear: 2026), .newReleases)
    }

    func testHebrewCatalogLabelsFallBackToEnglish() throws {
        let cityJSON = #"{"name":"Haifa","hebrewName":"חיפה"}"#
        let city = try JSONDecoder().decode(City.self, from: Data(cityJSON.utf8))
        let he = Locale(identifier: "he")
        XCTAssertEqual(city.name(in: he), "חיפה")
        XCTAssertEqual(city.name(in: Locale(identifier: "en")), "Haifa")
        XCTAssertEqual(makeMovie().title(in: he), makeMovie().title)
        var movie = makeMovie()
        movie.hebrewTitle = "סרט"
        XCTAssertEqual(movie.title(in: he), "סרט")
        XCTAssertEqual(movie.searchScore("סרט"), 500)
        XCTAssertGreaterThan(movie.searchScore("סר"), 0)
    }

    func testSavedShowtimeFiltersMatchWebCanonicalGroups() {
        var screening = makeShowtime(city: "Jerusalem", cinema: "Jerusalem Cinematheque")
        screening = Showtime(tmdbId: screening.tmdbId, screeningCity: screening.screeningCity, dateOfShowing: screening.dateOfShowing, cinema: screening.cinema, showtime: screening.showtime, englishHref: screening.englishHref, hebrewHref: screening.hebrewHref, screeningTech: "3D + IMAX + Atmos", screeningType: "Business Light", dubLanguage: "Hebrew")
        var state = AccountPreferences.Showtime.FilterState()

        XCTAssertTrue(ShowtimeLogic.matchesSavedFilters(screening, state: state))
        state.unchecked.screeningTech = ["IMAX", "Atmos"]
        XCTAssertFalse(ShowtimeLogic.matchesSavedFilters(screening, state: state))

        state.unchecked.screeningTech = ["IMAX"]
        state.unchecked.showType = ["VIP Light"]
        XCTAssertTrue(ShowtimeLogic.matchesSavedFilters(screening, state: state))
        state.unchecked.showType.append("VIP")
        XCTAssertFalse(ShowtimeLogic.matchesSavedFilters(screening, state: state))
    }

    func testCinemaIdentityResolvesOnlyUnambiguousSharedCanonicalNames() {
        XCTAssertEqual(CinemaIdentity.forScreening(city: "Jerusalem", cinema: "Jerusalem Cinematheque")?.id, "smBcm2HtRvQA")
        XCTAssertNil(CinemaIdentity.forScreening(city: "Jerusalem", cinema: "Unknown Cinema"))
        XCTAssertNil(CinemaIdentity.forScreening(city: "Ｊｅｒｕｓａｌｅｍ", cinema: "Ｃｉｎｅｍａｔｈｅｑｕｅ"))
    }

    func testCatalogEnvelopeAndPublicationRevisionDecode() async throws {
        let body = #"{"data":{"mode":"nowPlaying","movieCodesStatus":"ready","movies":[{"tmdbId":"123","title":"Sample","year":2026,"genres":["Drama"],"imageSrc":"https://img.example/poster.jpg","runtime":95,"altOptions":[],"popularity":1,"imdbRating":null,"lbRating":null,"lbVotes":null,"tmdbRating":null,"tmdbVotes":null,"rtCriticRating":null,"rtCriticVotes":null,"rtAudienceRating":null,"rtAudienceVotes":null} ]},"error":null}"#
        let transport = StubTransport(responses: [httpResponse(body, headers: ["X-Kartiseret-Publication": "17"])])
        let api = URLSessionKartiseretAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)

        let snapshot = try await api.loadCatalog(.nowPlaying)

        XCTAssertEqual(snapshot.publicationRevision, "17")
        XCTAssertEqual(snapshot.data.movies.first?.title, "Sample")
    }

    func testPosterSourcesUseOnlyTheSelectedLanguagesResponsiveArtwork() throws {
        let json = #"{"tmdbId":"123","title":"Sample","year":2026,"genres":[],"runtime":95,"imageSrc":"/standard.webp","imageSrcSet":"/standard-small.webp 160w, /standard-large.webp 320w","hebrewPosterSrc":"/hebrew.webp","hebrewPosterSrcSet":"/hebrew-large.webp 320w, /hebrew-small.webp 160w"}"#
        let movie = try JSONDecoder().decode(Movie.self, from: Data(json.utf8))
        let hebrew = MoviePosterSources(movie: movie, locale: Locale(identifier: "he-IL"), pixelWidth: 220)
        let english = MoviePosterSources(movie: movie, locale: Locale(identifier: "en"), pixelWidth: 120)

        XCTAssertEqual(hebrew.hebrew?.path, "/hebrew-large.webp")
        XCTAssertEqual(hebrew.standard?.path, "/standard-large.webp")
        XCTAssertNil(english.hebrew)
        XCTAssertEqual(english.standard?.path, "/standard-small.webp")
    }

    func testPosterSourcesFallBackForLegacyAndIncompleteCatalogEntries() {
        let he = Locale(identifier: "he")
        var movie = makeMovie()
        movie.imageSrc = "/standard.webp"
        movie.hebrewPosterSrc = " "
        movie.hebrewPosterSrcSet = "/unused.webp 320w"
        var sources = MoviePosterSources(movie: movie, locale: he, pixelWidth: 300)
        XCTAssertNil(sources.hebrew)
        XCTAssertEqual(sources.standard?.path, "/standard.webp")

        movie.hebrewPosterSrc = "/hebrew.webp"
        movie.hebrewPosterSrcSet = "invalid 0w"
        movie.imageSrc = ""
        movie.imageSrcSet = "/hidden.webp 320w"
        movie.backdropSrc = "/backdrop.webp"
        sources = MoviePosterSources(movie: movie, locale: he, pixelWidth: 300)
        XCTAssertEqual(sources.hebrew?.path, "/hebrew.webp")
        XCTAssertNil(sources.standard)

        sources = MoviePosterSources(movie: movie, locale: he, pixelWidth: 300, useBackdropFallback: true)
        XCTAssertEqual(sources.standard?.path, "/backdrop.webp")
    }

    func testNativeShowtimeSharingRequestsAnOpaqueOneSegmentCode() async throws {
        let transport = StubTransport(responses: [
            httpResponse(#"{"data":{"path":"/abcde123"},"error":null}"#, statusCode: 201)
        ])
        let api = URLSessionKartiseretAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)
        let path = try await api.createPublicRouteShare(PublicRouteShareRequest(
            movieCode: "Ab1",
            tmdbId: "9100001",
            city: "Jerusalem",
            date: "2027-01-15",
            filterMask: 0,
            excludedCinemaIds: []
        ))

        XCTAssertEqual(path, "/abcde123")
        let requests = await transport.capturedRequests()
        let request = try XCTUnwrap(requests.first)
        XCTAssertEqual(request.url.path, "/api/v1/public-routes/shares")
        XCTAssertEqual(request.method, "POST")
        XCTAssertEqual(request.headers["Content-Type"], "application/json")
        let body = try XCTUnwrap(request.body)
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: Any])
        XCTAssertEqual(json["movieCode"] as? String, "Ab1")
        XCTAssertEqual(json["tmdbId"] as? String, "9100001")
        XCTAssertEqual(json["city"] as? String, "Jerusalem")
        XCTAssertEqual(json["date"] as? String, "2027-01-15")
    }

    func testOpaqueRouteResolutionReturnsTheValidatedInternalRenderPath() async throws {
        let renderPath = "/__cinema/smBcm2HtRvQA"
        let transport = StubTransport(responses: [
            httpResponse(#"{"data":{"route":{},"renderPath":"/__cinema/smBcm2HtRvQA"},"error":null}"#)
        ])
        let api = URLSessionKartiseretAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)

        let resolved = try await api.resolvePublicRouteRenderPath(code: "abcde123")

        XCTAssertEqual(resolved, renderPath)
        let requests = await transport.capturedRequests()
        XCTAssertEqual(requests.first?.url.path, "/api/v1/public-routes/abcde123")
    }

    func testOpaqueRouteResolutionRejectsExternalRenderPaths() async throws {
        let transport = StubTransport(responses: [
            httpResponse(#"{"data":{"route":{},"renderPath":"//evil.example/path"},"error":null}"#)
        ])
        let api = URLSessionKartiseretAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)

        do {
            _ = try await api.resolvePublicRouteRenderPath(code: "abcde123")
            XCTFail("Expected an unsafe render path to be rejected")
        } catch APIClientError.invalidResponse {
            // The API response must contain a same-origin internal path.
        } catch {
            XCTFail("Expected an invalid response, got \(error)")
        }
    }

    func testRetiredCampaignLinksReturnToDiscover() throws {
        for path in ["/giveaway", "/giveaway/", "/he/giveaway", "/he/giveaway/"] {
            let url = try XCTUnwrap(URL(string: "https://seret.site" + path))
            XCTAssertEqual(UniversalLinkDestination.parse(url), .discover)
        }
    }

    func testHomepageFeaturedRanksMoviesWithoutWeeklyLineupAndInsertsPromotion() async throws {
        let body = #"{"data":{"lineup":null,"highlights":[{"tmdbId":"2","enabled":true,"startsOn":"2026-11-01","endsOn":"2026-12-31","priority":10,"label":"kids"}],"promotions":[{"title":"Festival","body":"See the lineup","priority":4,"ctaLabel":"Browse","ctaHref":"/movies"}],"ranking":{"asOf":"2026-12-01","localReleaseDates":{},"ticketedUpcomingIds":["3"]}},"error":null}"#
        let transport = StubTransport(responses: [httpResponse(body)])
        let api = URLSessionKartiseretAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)
        let featured = try await api.loadHomepageFeatured()
        let data = try XCTUnwrap(featured)
        let today = try XCTUnwrap(CinemaDay(isoDate: "2026-12-01"))
        let now = [
            Movie(tmdbId: "1", title: "Older", year: 2026, releaseDate: "2026-11-01", genres: [], runtime: 90, movieCode: "A11", imageSrc: "/old.jpg"),
            Movie(tmdbId: "2", title: "Featured", year: 2026, releaseDate: "2026-12-01", genres: [], runtime: 90, movieCode: "A22", imageSrc: "/new.jpg"),
        ]
        let soon = [Movie(tmdbId: "3", title: "Upcoming", year: 2026, releaseDate: "2026-12-02", genres: [], runtime: 90, movieCode: "A33", imageSrc: "/soon.jpg")]
        let slides = data.slides(nowPlaying: now, comingSoon: soon, today: today)

        XCTAssertEqual(slides.count, 4)
        guard case .movie(let lead)? = slides.first,
              case .promotion(let promotion)? = slides.dropFirst().first else { return XCTFail("Expected a featured film and promotion") }
        XCTAssertEqual(lead.movie.id, "2")
        XCTAssertEqual(lead.label, "kids")
        XCTAssertEqual(promotion.destination?.absoluteString, "https://seret.site/movies")
        let upcoming = slides.compactMap { slide -> HomepageFeaturedData.MovieSlide? in
            if case .movie(let entry) = slide, entry.movie.id == "3" { return entry }
            return nil
        }.first
        XCTAssertEqual(upcoming?.mode, .comingSoon)
        XCTAssertEqual(upcoming?.ticketsOnSale, true)
        let requests = await transport.capturedRequests()
        XCTAssertEqual(requests.first?.url.path, "/api/v1/homepage/featured")
    }

    func testTheatersEnvelopeDecodesCitiesAndBuildsEndpoint() async throws {
        let body = #"{"data":{"cities":[{"name":"Jerusalem"},{"name":"Tel Aviv"}]},"error":null}"#
        let transport = StubTransport(responses: [httpResponse(body)])
        let api = URLSessionKartiseretAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)

        let cities = try await api.loadCities()

        XCTAssertEqual(cities.map(\.name), ["Jerusalem", "Tel Aviv"])
        let requests = await transport.capturedRequests()
        let request = try XCTUnwrap(requests.first)
        XCTAssertEqual(request.url.path, "/api/v1/theaters")
    }

    func testShowtimesRequestEncodesCityDateMovieAndPublicationHeader() async throws {
        let body = #"{"data":{"showtimes":[]},"error":null}"#
        let transport = StubTransport(responses: [httpResponse(body, headers: ["X-Kartiseret-Publication": "21"])])
        let api = URLSessionKartiseretAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)
        let day = try XCTUnwrap(CinemaDay(isoDate: "2026-11-04"))

        _ = try await api.loadShowtimes(city: "Tel Aviv", day: day, movieID: "123", publicationRevision: "21")

        let capturedRequests = await transport.capturedRequests()
        let request = try XCTUnwrap(capturedRequests.first)
        let components = try XCTUnwrap(URLComponents(url: request.url, resolvingAgainstBaseURL: false))
        let values = Dictionary(uniqueKeysWithValues: (components.queryItems ?? []).compactMap { item in
            item.value.map { (item.name, $0) }
        })
        XCTAssertEqual(components.path, "/api/v1/showtimes")
        XCTAssertEqual(values["city"], "Tel Aviv")
        XCTAssertEqual(values["startDate"], day.isoDate)
        XCTAssertEqual(values["endDate"], day.isoDate)
        XCTAssertEqual(values["tmdbId"], "123")
        XCTAssertEqual(request.headers["X-Kartiseret-Publication"], "21")
    }

    func testCinemathequeRequestUsesCityDateRangeAndPublicationHeader() async throws {
        let body = #"{"data":{"movies":[],"movieCodesStatus":"ready","showtimes":[]},"error":null}"#
        let transport = StubTransport(responses: [httpResponse(body, headers: ["X-Kartiseret-Publication": "35"])])
        let api = URLSessionKartiseretAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)

        let snapshot = try await api.loadCinematheques(city: "Tel Aviv", startDate: "2026-11-04", endDate: "2026-11-17", publicationRevision: "35")

        XCTAssertEqual(snapshot.publicationRevision, "35")
        let requests = await transport.capturedRequests()
        let request = try XCTUnwrap(requests.first)
        let components = try XCTUnwrap(URLComponents(url: request.url, resolvingAgainstBaseURL: false))
        let values = Dictionary(uniqueKeysWithValues: (components.queryItems ?? []).compactMap { item in
            item.value.map { (item.name, $0) }
        })
        XCTAssertEqual(components.path, "/api/v1/cinematheques")
        XCTAssertEqual(values["city"], "Tel Aviv")
        XCTAssertEqual(values["startDate"], "2026-11-04")
        XCTAssertEqual(values["endDate"], "2026-11-17")
        XCTAssertEqual(request.headers["X-Kartiseret-Publication"], "35")
    }

    func testTicketClickRequestSendsOnlyAnonymousShowtimeDetails() async throws {
        let transport = StubTransport(responses: [httpResponse("", statusCode: 204)])
        let api = URLSessionKartiseretAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)
        let showtime = makeShowtime(
            id: "550",
            city: "Jerusalem",
            cinema: "Lev Cinema",
            time: "20:15",
            date: "2026-11-30",
            english: "https://tickets.example/booking"
        )

        await api.recordTicketLinkClick(TicketLinkClickRequest(
            showtime: showtime,
            title: "Drive My Car",
            city: "Jerusalem",
            cinema: "Lev Cinema"
        ))

        let requests = await transport.capturedRequests()
        let request = try XCTUnwrap(requests.first)
        XCTAssertEqual(request.url.path, "/api/v1/ticket-link-clicks")
        XCTAssertEqual(request.method, "POST")
        XCTAssertEqual(request.headers, ["Content-Type": "application/json"])
        XCTAssertEqual(request.timeoutInterval, 2)
        let body = try XCTUnwrap(request.body)
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: Any])
        XCTAssertEqual(json["tmdbId"] as? String, "550")
        XCTAssertEqual(json["title"] as? String, "Drive My Car")
        XCTAssertEqual(json["cinema"] as? String, "Lev Cinema")
        XCTAssertEqual(json["screeningDate"] as? String, "2026-11-30")
        XCTAssertEqual(json["screeningTime"] as? String, "20:15")
        XCTAssertNil(json["userId"])
        XCTAssertNil(json["href"])
    }

    func testCinemaPageRequestUsesAValidatedIdentityRoute() async throws {
        let body = #"{"data":{"id":"smBcm2HtRvQA","displayName":"Jerusalem Cinematheque","city":"Jerusalem","address":"11 Hebron Road","mapUrl":"https://maps.example/cinema","latitude":31.77,"longitude":35.21,"screenings":[]},"error":null}"#
        let transport = StubTransport(responses: [httpResponse(body)])
        let api = URLSessionKartiseretAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)

        let page = try await api.loadCinemaPage(id: "smBcm2HtRvQA", publicationRevision: nil)

        XCTAssertEqual(page.data.displayName, "Jerusalem Cinematheque")
        let requests = await transport.capturedRequests()
        let request = try XCTUnwrap(requests.first)
        XCTAssertEqual(request.url.path, "/api/v1/cinemas/smBcm2HtRvQA")
        do {
            _ = try await api.loadCinemaPage(id: "bad", publicationRevision: nil)
            XCTFail("Expected unknown cinema identities to be rejected before sending")
        } catch let error as APIClientError {
            XCTAssertEqual(error.localizedDescription, APIClientError.invalidURL.localizedDescription)
        }
    }

    func testNativeEmailSignInReadsBetterAuthBearerTokenHeader() async throws {
        let response = #"{"token":null,"user":{"id":"user-1","email":"person@example.com"}}"#
        let transport = StubTransport(responses: [httpResponse(response, headers: ["set-auth-token": "opaque-session-token"])])
        let api = NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)

        let token = try await api.signIn(email: "person@example.com", password: "passphrase")

        XCTAssertEqual(token, "opaque-session-token")
        let requests = await transport.capturedRequests()
        let request = try XCTUnwrap(requests.first)
        XCTAssertEqual(request.url.path, "/api/auth/sign-in/email")
        XCTAssertEqual(request.method, "POST")
        XCTAssertEqual(request.headers["Origin"], "https://seret.site")
        let payload = try XCTUnwrap(try JSONSerialization.jsonObject(with: request.body ?? Data()) as? [String: String])
        XCTAssertEqual(payload["email"], "person@example.com")
        XCTAssertEqual(payload["password"], "passphrase")
    }

    func testNativeGoogleSignInSendsIDAndAccessTokensToBetterAuth() async throws {
        let response = #"{"token":null,"user":{"id":"user-1","email":"person@example.com"}}"#
        let transport = StubTransport(responses: [httpResponse(response, headers: ["set-auth-token": "google-session-token"])])
        let api = NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)

        let token = try await api.signInWithGoogle(identityToken: "signed-id-token", accessToken: "google-access-token")

        XCTAssertEqual(token, "google-session-token")
        let requests = await transport.capturedRequests()
        let request = try XCTUnwrap(requests.first)
        XCTAssertEqual(request.url.path, "/api/auth/sign-in/social")
        let payload = try XCTUnwrap(try JSONSerialization.jsonObject(with: request.body ?? Data()) as? [String: Any])
        XCTAssertEqual(payload["provider"] as? String, "google")
        let idToken = try XCTUnwrap(payload["idToken"] as? [String: String])
        XCTAssertEqual(idToken["token"], "signed-id-token")
        XCTAssertEqual(idToken["accessToken"], "google-access-token")
    }

    func testNativeSocialSignInExplainsHowToLinkAnExistingAccount() async throws {
        let body = #"{"code":"OAUTH_LINK_ERROR","message":"account not linked"}"#
        let transport = StubTransport(responses: [httpResponse(body, statusCode: 401)])
        let api = NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)

        do {
            _ = try await api.signInWithApple(identityToken: "signed-id-token", nonce: "nonce", authorizationCode: "apple-code")
            XCTFail("Expected the unlinked provider to be rejected")
        } catch let error as APIClientError {
            XCTAssertEqual(error.code, "account_not_linked")
            XCTAssertTrue(error.localizedDescription.contains("Account Security"))
        }
        let requests = await transport.capturedRequests()
        let request = try XCTUnwrap(requests.first)
        let payload = try XCTUnwrap(try JSONSerialization.jsonObject(with: request.body ?? Data()) as? [String: Any])
        XCTAssertEqual(payload["additionalData"] as? [String: String], ["appleAuthorizationCode": "apple-code"])
    }

    func testCurrentSecureEmailLinksOpenTheDedicatedNativeActions() throws {
        let reset = String(repeating: "R", count: 16)
        let deletion = String(repeating: "D", count: 16)
        let verify = String(repeating: "V", count: 25) + ".signature"
        for (path, expected) in [
            ("/r" + reset, UniversalLinkDestination.secureEmail(.reset(token: reset))),
            ("/d" + deletion, .confirmAccountDeletion(token: deletion)),
            ("/e" + verify, .secureEmail(.verify(token: verify))),
        ] {
            let url = try XCTUnwrap(URL(string: "https://seret.site" + path))
            XCTAssertEqual(UniversalLinkDestination.parse(url), expected)
            XCTAssertNil(UniversalLinkDestination.parse(URL(string: url.absoluteString + "?other=1")!))
            XCTAssertNil(UniversalLinkDestination.parse(URL(string: url.absoluteString + "#no_universal_links")!))
        }
    }

    func testNativeSecurityUsesExplicitLinkUnlinkAndPasswordSessionRotation() async throws {
        let transport = StubTransport(responses: [
            httpResponse(#"[{"id":"account-1","providerId":"credential"}]"#),
            httpResponse(#"{"status":true,"redirect":false,"url":""}"#),
            httpResponse(#"{"status":true}"#),
            httpResponse(#"{"token":"raw","user":{"id":"member"}}"#, headers: ["set-auth-token": "replacement-session"]),
        ])
        let api = NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)
        let methods = try await api.linkedSignInMethods(token: "session")
        XCTAssertEqual(methods.map(\.providerId), ["credential"])
        try await api.linkSignInMethod(.init(provider: "apple", identityToken: "identity", nonce: "nonce",
                                             appleAuthorizationCode: "code"), token: "session")
        try await api.unlinkSignInMethod(id: "account-2", token: "session")
        let replacement = try await api.changePassword(current: "old-password", new: "new-password", token: "session")
        XCTAssertEqual(replacement, "replacement-session")
        let requests = await transport.capturedRequests()
        XCTAssertEqual(requests.map { $0.url.lastPathComponent }, ["list-accounts", "link-social", "unlink-account", "change-password"])
        XCTAssertTrue(requests.allSatisfy { $0.headers["Authorization"] == "Bearer session" })
        let link = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(requests[1].body)) as? [String: Any])
        XCTAssertEqual(link["additionalData"] as? [String: String], ["appleAuthorizationCode": "code"])
        let change = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(requests[3].body)) as? [String: Any])
        XCTAssertEqual(change["revokeOtherSessions"] as? Bool, true)
    }

    func testNativeVerificationAndPasswordResetUseTheSharedPublicAuthEndpoints() async throws {
        let transport = StubTransport(responses: Array(repeating: httpResponse(#"{"status":true}"#), count: 3))
        let api = NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)
        try await api.requestPasswordReset(email: "member@example.test")
        try await api.verifyEmail(confirmationToken: "part-a.part_b")
        try await api.resetPassword(new: "new-password", confirmationToken: "reset-token")
        let requests = await transport.capturedRequests()
        XCTAssertEqual(requests.map { $0.url.lastPathComponent }, ["request-password-reset", "verify-email", "reset-password"])
        XCTAssertEqual(URLComponents(url: requests[1].url, resolvingAgainstBaseURL: false)?.queryItems,
                       [URLQueryItem(name: "token", value: "part-a.part_b")])
        XCTAssertTrue(requests.allSatisfy { $0.headers["Authorization"] == nil })
    }

    @MainActor
    func testNativePasswordResetClearsOnlyARevokedCurrentSession() async throws {
        let preferences = ##"{"data":{"ratingSources":["imdbRating"],"location":"Jerusalem","siteColor":"#a66ae3","hideReReleases":false,"notificationDelivery":"email","showtimePreferences":{"screeningFilters":{"version":3,"unchecked":{"showType":[],"screenFormat":[],"screeningTech":[],"dubLanguage":[]}},"excludedCinemaIds":[]}},"error":null}"##
        let identity = #"{"data":{"user":{"id":"member","email":"member@example.test"},"isAdmin":false},"error":null}"#
        let transport = StubTransport(responses: [
            httpResponse(#"{"token":null,"user":{"id":"member","email":"member@example.test"}}"#, headers: ["set-auth-token": "session"]),
            httpResponse(identity),
            httpResponse(preferences),
            httpResponse(#"{"data":{"preferences":[],"nextCursor":null},"error":null}"#),
            httpResponse(#"{"status":true}"#),
            httpResponse(identity),
            httpResponse(#"{"status":true}"#),
            httpResponse("", statusCode: 401),
        ])
        let credentials = MemorySessionCredentialStore()
        let store = AccountStore(
            api: NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport),
            credentials: credentials
        )
        try await store.signIn(email: "member@example.test", password: "password", fallbackLocation: "Jerusalem")
        try await store.resetPassword(new: "replacement", confirmationToken: "other-account-token")
        XCTAssertEqual(store.state, .signedIn)
        XCTAssertEqual(credentials.read(), "session")
        try await store.resetPassword(new: "replacement", confirmationToken: "current-account-token")
        XCTAssertEqual(store.state, .guest)
        XCTAssertNil(credentials.read())
    }

    @MainActor
    func testAlertPreferencesRejectLateResultsAfterLogout() async throws {
        let transport = StubTransport(responses: [
            httpResponse(#"{"data":{"user":{"id":"member","email":"member@example.test"},"isAdmin":false},"error":null}"#),
            httpResponse(##"{"data":{"ratingSources":["imdbRating"],"location":"Jerusalem","siteColor":"#a66ae3","hideReReleases":false,"notificationDelivery":"email","showtimePreferences":{"screeningFilters":{"version":3,"unchecked":{"showType":[],"screenFormat":[],"screeningTech":[],"dubLanguage":[]}},"excludedCinemaIds":[]}},"error":null}"##),
            httpResponse(#"{"data":{"preferences":[],"nextCursor":null},"error":null}"#),
            httpResponse(#"{"data":{"preferences":{"cities":["Haifa"],"notificationMode":"first_any_city","filters":{"showType":[],"screenFormat":[],"screeningTech":[],"dubLanguage":[]}}},"error":null}"#),
            httpResponse(#"{"data":{},"error":null}"#),
            httpResponse(#"{"token":null,"user":{"id":"second","email":"second@example.test"}}"#, headers: ["set-auth-token": "second-session"]),
            httpResponse(#"{"data":{"user":{"id":"second","email":"second@example.test"},"isAdmin":false},"error":null}"#),
            httpResponse(##"{"data":{"ratingSources":["imdbRating"],"location":"Jerusalem","siteColor":"#a66ae3","hideReReleases":false,"notificationDelivery":"email","showtimePreferences":{"screeningFilters":{"version":3,"unchecked":{"showType":[],"screenFormat":[],"screeningTech":[],"dubLanguage":[]}},"excludedCinemaIds":[]}},"error":null}"##),
            httpResponse(#"{"data":{"preferences":[],"nextCursor":null},"error":null}"#),
            httpResponse(#"{"data":{"preferences":{"cities":["Tel Aviv"],"notificationMode":"first_any_city","filters":{"showType":[],"screenFormat":[],"screeningTech":[],"dubLanguage":[]}}},"error":null}"#),
            httpResponse(#"{"data":null,"error":{"code":"unavailable","message":"Offline"}}"#, statusCode: 503),
            httpResponse(#"{"data":{"preferences":{"cities":["Jerusalem"],"notificationMode":"first_any_city","filters":{"showType":[],"screenFormat":[],"screeningTech":[],"dubLanguage":[]}}},"error":null}"#),
        ], slowPreferences: true)
        let credentials = MemorySessionCredentialStore()
        try credentials.save("stored-session-token")
        let store = AccountStore(
            api: NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport),
            credentials: credentials
        )
        await store.restore(fallbackLocation: "Jerusalem")
        let pending = Task { try await store.alertPreferences() }
        for _ in 0..<500 where await transport.capturedRequests().count < 4 {
            try await Task.sleep(for: .milliseconds(2))
        }
        await store.signOut()
        let count = await transport.capturedRequests().count
        do { _ = try await store.alertPreferences(); XCTFail("guest preferences") } catch {}
        let finalCount = await transport.capturedRequests().count
        XCTAssertEqual(count, finalCount)
        try await store.signIn(email: "second@example.test", password: "password", fallbackLocation: "Jerusalem")
        let second = try await store.alertPreferences()
        do { _ = try await pending.value; XCTFail("stale preferences") } catch {}
        XCTAssertEqual(second.preferences.cities, ["Tel Aviv"])
        do {
            _ = try await store.alertPreferences(saving: Data(#"{"cities":["Jerusalem"]}"#.utf8))
            XCTFail("failed save must surface")
        } catch {}
        let recovered = try await store.alertPreferences()
        XCTAssertEqual(recovered.preferences.cities, ["Jerusalem"])
        let calls = await transport.capturedRequests()
        XCTAssertEqual(calls.suffix(3).map(\.method), ["GET", "PATCH", "GET"])
    }

    @MainActor
    func testScopedSubscriptionAndSharedPreferences() async throws {
        let transport = StubTransport(responses: [
            httpResponse(#"{"data":{"user":{"id":"member","email":"member@example.test"},"isAdmin":false},"error":null}"#),
            httpResponse(##"{"data":{"ratingSources":["imdbRating"],"location":"Jerusalem","siteColor":"#a66ae3","hideReReleases":false,"notificationDelivery":"email","showtimePreferences":{"screeningFilters":{"version":3,"unchecked":{"showType":[],"screenFormat":[],"screeningTech":[],"dubLanguage":[]}},"excludedCinemaIds":[]}},"error":null}"##),
            httpResponse(#"{"data":{"preferences":[],"nextCursor":null},"error":null}"#),
            httpResponse(#"{"data":{"subscription":{"tmdbId":"101","createdAt":"2026-11-04T12:00:00Z","completedCities":[]}},"error":null}"#),
            httpResponse(#"{"data":{"preferences":{"cities":["Haifa"],"notificationMode":"first_any_city","filters":{"showType":[],"screenFormat":[],"screeningTech":[],"dubLanguage":[]}}},"error":null}"#),
            httpResponse(#"{"data":{},"error":null}"#),
            httpResponse(#"{"data":null,"error":{"code":"unavailable","message":"Offline"}}"#, statusCode: 503),
        ])
        let credentials = MemorySessionCredentialStore()
        try credentials.save("stored-session-token")
        let store = AccountStore(
            api: NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport),
            credentials: credentials
        )
        await store.restore(fallbackLocation: "Jerusalem")
        let alert = try await store.ticketAlert(movieID: "101")
        XCTAssertEqual(alert?.tmdbId, "101")
        async let first = store.alertPreferences()
        async let second = store.alertPreferences()
        let both = try await (first, second)
        XCTAssertEqual(both.0.preferences, both.1.preferences)
        let third = try await store.alertPreferences()
        XCTAssertEqual(third.preferences.cities, ["Haifa"])
        for id in ["102","103","bad"] {
            do { _ = try await store.ticketAlert(movieID: id); XCTFail("Expected failed lookup") } catch {}
        }
        let requests = await transport.capturedRequests()
        XCTAssertEqual(requests.count, 7)
        XCTAssertEqual(requests[3].url.path, "/api/v1/ticket-alerts/101")
        XCTAssertEqual(requests[4].url.path, "/api/v1/ticket-alerts/preferences")
        XCTAssertFalse(requests.contains { $0.url.query?.contains("offset") == true })
    }

    @MainActor
    func testMovieTicketAlertFindsStoredSubscriptionAndCancelsByMovieID() async throws {
        let transport = StubTransport(responses: [
            httpResponse(#"{"data":{"user":{"id":"member","email":"member@example.test"},"isAdmin":false},"error":null}"#),
            httpResponse(##"{"data":{"ratingSources":["imdbRating"],"location":"Jerusalem","siteColor":"#a66ae3","hideReReleases":false,"notificationDelivery":"email","showtimePreferences":{"screeningFilters":{"version":3,"unchecked":{"showType":[],"screenFormat":[],"screeningTech":[],"dubLanguage":[]}},"excludedCinemaIds":[]}},"error":null}"##),
            httpResponse(#"{"data":{"preferences":[],"nextCursor":null},"error":null}"#),
            httpResponse(#"{"data":null,"error":{"code":"not_found","message":"The requested API route was not found."}}"#, statusCode: 404),
            httpResponse(#"{"data":{"subscriptions":[],"nextOffset":20},"error":null}"#),
            httpResponse(#"{"data":{"subscriptions":[{"tmdbId":"101","createdAt":"2026-11-04T12:00:00Z","completedCities":[]}],"nextOffset":null},"error":null}"#),
            httpResponse(#"{"data":{"kind":"account","subscription":null},"error":null}"#),
            httpResponse(#"{"data":{"subscription":null},"error":null}"#),
        ])
        let credentials = MemorySessionCredentialStore()
        try credentials.save("stored-session-token")
        let store = AccountStore(
            api: NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport),
            credentials: credentials
        )
        await store.restore(fallbackLocation: "Jerusalem")
        let before = try await store.ticketAlert(movieID: "101")
        XCTAssertEqual(before?.tmdbId, "101")
        try await store.cancelTicketAlert(movieID: "101")
        let after = try await store.ticketAlert(movieID: "101")
        XCTAssertNil(after)
        let requests = await transport.capturedRequests()
        XCTAssertEqual(requests[3].url.path, "/api/v1/ticket-alerts/101")
        XCTAssertEqual(requests[7].url.path, "/api/v1/ticket-alerts/101")
        XCTAssertEqual(requests.count, 8)
        XCTAssertEqual(requests[5].url.query, "offset=20")
        XCTAssertEqual(requests[6].method, "DELETE")
        XCTAssertEqual(requests[6].url.path, "/api/v1/ticket-alerts/101")
    }

    func testCitySearchAndNearestCityUseLocalizedNamesAndRealCoordinates() {
        let jerusalem = City(name: "Jerusalem", hebrewName: "ירושלים", latitude: 31.78, longitude: 35.22)
        let telAviv = City(name: "Tel Aviv", hebrewName: "תל אביב", altSpellings: ["Tel-Aviv"], latitude: 32.09, longitude: 34.78)
        XCTAssertTrue(jerusalem.matchesSearch("ירוש"))
        XCTAssertTrue(telAviv.matchesSearch("Tel-Aviv"))
        XCTAssertEqual(City.nearest(to: .init(latitude: 32.08, longitude: 34.78), in: [City(name: "Unmapped"), jerusalem, telAviv])?.name, "Tel Aviv")
    }

    func testShowtimeRangeAndNationwideProgrammeUseTheExistingPublicRoutes() async throws {
        let showtimes = #"{"data":{"showtimes":[]},"error":null}"#
        let programme = #"{"data":{"movies":[],"showtimes":[],"movieCodesStatus":"ready"},"error":null}"#
        let transport = StubTransport(responses: [httpResponse(showtimes), httpResponse(programme)])
        let api = URLSessionKartiseretAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)
        let day = try XCTUnwrap(CinemaDay(isoDate: "2026-11-04"))
        _ = try await api.loadShowtimeRange(city: "Tel Aviv", from: day, through: day.addingDays(10), movieID: "123")
        _ = try await api.loadCinematheques(city: nil, startDate: day.isoDate, endDate: day.addingDays(13).isoDate, publicationRevision: nil)
        let requests = await transport.capturedRequests()
        let showtimeQuery = URLComponents(url: requests[0].url, resolvingAgainstBaseURL: false)?.queryItems
        XCTAssertTrue(showtimeQuery?.contains(.init(name: "endDate", value: "2026-11-14")) == true)
        XCTAssertTrue(showtimeQuery?.contains(.init(name: "tmdbId", value: "123")) == true)
        let programmeQuery = URLComponents(url: requests[1].url, resolvingAgainstBaseURL: false)?.queryItems
        XCTAssertFalse(programmeQuery?.contains(where: { $0.name == "city" }) == true)
    }

    func testDeletionConfirmationLinkRequiresAValidFragmentToken() {
        XCTAssertEqual(UniversalLinkDestination.parse(URL(string: "https://seret.site/confirm-account-deletion#token=abc123")!), .confirmAccountDeletion(token: "abc123"))
        for url in ["https://seret.site/confirm-account-deletion", "https://seret.site/confirm-account-deletion#token=", "https://seret.site/confirm-account-deletion#token=a&token=b"] {
            XCTAssertNil(UniversalLinkDestination.parse(URL(string: url)!))
        }
    }

    func testNativeDeletionConfirmationSendsTokenWithSession() async throws {
        let transport = StubTransport(responses: [httpResponse(#"{"success":true}"#)])
        let api = NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)
        let needsManualAppleRevocation = try await api.confirmAccountDeletion(sessionToken: "session-token", confirmationToken: "email-token")
        XCTAssertFalse(needsManualAppleRevocation)
        let requests = await transport.capturedRequests()
        let request = try XCTUnwrap(requests.first)
        XCTAssertEqual(request.url.path, "/api/auth/delete-user")
        XCTAssertEqual(request.headers["Authorization"], "Bearer session-token")
        let payload = try XCTUnwrap(try JSONSerialization.jsonObject(with: request.body ?? Data()) as? [String: String])
        XCTAssertEqual(payload, ["token": "email-token"])
    }

    func testNativeDeletionConfirmationRecognizesLegacyAppleFallback() async throws {
        let transport = StubTransport(responses: [
            httpResponse(#"{"success":true}"#, headers: ["X-Kartiseret-Apple-Revocation": "manual"]),
        ])
        let api = NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)
        let needsManualAppleRevocation = try await api.confirmAccountDeletion(sessionToken: "session-token", confirmationToken: "email-token")
        XCTAssertTrue(needsManualAppleRevocation)
    }

    func testNativeDeletionRequestsConfirmationEmailWithBearerSession() async throws {
        let transport = StubTransport(responses: [httpResponse(#"{"success":true,"message":"Verification email sent"}"#)])
        let api = NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)
        try await api.requestAccountDeletion(token: "session-token")
        let requests = await transport.capturedRequests()
        let request = try XCTUnwrap(requests.first)
        XCTAssertEqual(request.url.path, "/api/auth/delete-user")
        XCTAssertEqual(request.method, "POST")
        XCTAssertEqual(request.headers["Authorization"], "Bearer session-token")
        let payload = try XCTUnwrap(try JSONSerialization.jsonObject(with: request.body ?? Data()) as? [String: String])
        XCTAssertTrue(payload.isEmpty, "Initiating deletion must not submit a confirmation token")
    }

    func testNativeDeletionExplainsFreshSignInRequirement() async throws {
        let transport = StubTransport(responses: [httpResponse(#"{"code":"SESSION_EXPIRED","message":"Session expired"}"#, statusCode: 400)])
        let api = NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)
        do {
            try await api.requestAccountDeletion(token: "session-token")
            XCTFail("Expected fresh sign-in requirement")
        } catch {
            XCTAssertTrue(error.localizedDescription.contains("Sign out and sign back in"))
        }
    }

    func testNativePrivateRequestsAttachBearerAndAccountIdentity() async throws {
        let body = ##"{"data":{"ratingSources":["imdbRating"],"location":"Tel Aviv","siteColor":"#ed4c57","hideReReleases":true,"notificationDelivery":"both","showtimePreferences":{"screeningFilters":{"version":3,"unchecked":{"showType":["VIP"],"screenFormat":[],"screeningTech":[],"dubLanguage":[]}},"excludedCinemaIds":["cinema-1"]}},"error":null}"##
        let transport = StubTransport(responses: [httpResponse(body)])
        let api = NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)

        let preferences = try await api.loadPreferences(token: "opaque-session-token", accountID: "user-1", fallbackLocation: "Jerusalem")

        XCTAssertEqual(preferences.location, "Tel Aviv")
        XCTAssertEqual(preferences.siteColor, "#ed4c57")
        XCTAssertTrue(preferences.hideReReleases)
        XCTAssertEqual(preferences.notificationDelivery, .both)
        XCTAssertEqual(preferences.showtimePreferences.screeningFilters.unchecked.showType, ["VIP"])
        XCTAssertEqual(preferences.showtimePreferences.excludedCinemaIds, ["cinema-1"])
        let requests = await transport.capturedRequests()
        let request = try XCTUnwrap(requests.first)
        XCTAssertEqual(request.headers["Authorization"], "Bearer opaque-session-token")
        XCTAssertEqual(request.headers["X-Kartiseret-Account-Id"], "user-1")
        XCTAssertEqual(request.url.path, "/api/v1/preferences/initialize")
    }

    func testNativeLanguageRefreshUsesTheProtectedPreferencesContract() async throws {
        let body = ##"{"data":{"ratingSources":["imdbRating"],"location":"Jerusalem","siteColor":"#a66ae3","language":"he","hideReReleases":false,"notificationDelivery":"email","showtimePreferences":{"screeningFilters":{"version":3,"unchecked":{"showType":[],"screenFormat":[],"screeningTech":[],"dubLanguage":[]}},"excludedCinemaIds":[]}},"error":null}"##
        let transport = StubTransport(responses: [httpResponse(body)])
        let api = NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)
        let language = try await api.loadLanguage(token: "fixture-session", accountID: "user-1")
        XCTAssertEqual(language, "he")
        let requests = await transport.capturedRequests()
        XCTAssertEqual(requests.first?.url.path, "/api/v1/preferences")
        XCTAssertEqual(requests.first?.headers["X-Kartiseret-Account-Id"], "user-1")
    }

    @MainActor
    func testOfflineRestoreOnlyUsesIdentityForTheMatchingStoredSession() async throws {
        let identityKey = "kartiseret.account.offlineIdentity"
        let previousIdentity = UserDefaults.standard.data(forKey: identityKey)
        let colorKey = "kartiseret.account.siteColor"
        let previousColor = UserDefaults.standard.string(forKey: colorKey)
        let deviceTokenKey = PushNotificationRegistration.deviceTokenKey
        let previousDeviceToken = UserDefaults.standard.string(forKey: deviceTokenKey)
        UserDefaults.standard.removeObject(forKey: deviceTokenKey)
        defer {
            if let previousIdentity { UserDefaults.standard.set(previousIdentity, forKey: identityKey) }
            else { UserDefaults.standard.removeObject(forKey: identityKey) }
            if let previousColor { UserDefaults.standard.set(previousColor, forKey: colorKey) }
            else { UserDefaults.standard.removeObject(forKey: colorKey) }
            if let previousDeviceToken { UserDefaults.standard.set(previousDeviceToken, forKey: deviceTokenKey) }
            else { UserDefaults.standard.removeObject(forKey: deviceTokenKey) }
        }

        let preferences = ##"{"data":{"ratingSources":["imdbRating"],"location":"Jerusalem","siteColor":"#a66ae3","hideReReleases":false,"notificationDelivery":"email","showtimePreferences":{"screeningFilters":{"version":3,"unchecked":{"showType":[],"screenFormat":[],"screeningTech":[],"dubLanguage":[]}},"excludedCinemaIds":[]}},"error":null}"##
        let credentials = MemorySessionCredentialStore()
        let onlineTransport = StubTransport(responses: [
            httpResponse(#"{"token":null,"user":{"id":"user-1","email":"person@example.com"}}"#, headers: ["set-auth-token": "opaque-session-token"]),
            httpResponse(#"{"data":{"user":{"id":"user-1","email":"person@example.com"},"isAdmin":false},"error":null}"#),
            httpResponse(preferences),
            httpResponse(#"{"data":{"preferences":[],"nextCursor":null},"error":null}"#),
        ])
        let onlineStore = AccountStore(
            api: NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: onlineTransport),
            credentials: credentials
        )
        try await onlineStore.signIn(
            email: "person@example.com",
            password: "passphrase",
            fallbackLocation: "Jerusalem"
        )

        let offlineStore = AccountStore(
            api: NativeAccountAPI(
                baseURL: URL(string: "https://seret.site")!,
                transport: StubTransport(responses: [])
            ),
            credentials: credentials
        )
        await offlineStore.restore(fallbackLocation: "Jerusalem")
        XCTAssertEqual(offlineStore.identity, AccountIdentity(id: "user-1", email: "person@example.com"))
        if case .unavailable = offlineStore.state {} else { XCTFail("Expected offline account restoration") }

        let differentCredentials = MemorySessionCredentialStore()
        try differentCredentials.save("a-different-session-token")
        let differentSessionStore = AccountStore(
            api: NativeAccountAPI(
                baseURL: URL(string: "https://seret.site")!,
                transport: StubTransport(responses: [])
            ),
            credentials: differentCredentials
        )
        await differentSessionStore.restore(fallbackLocation: "Jerusalem")
        XCTAssertNil(differentSessionStore.identity)
    }

    func testOfflineTicketCacheKeepsAndRemovesAccountScopedQRData() async {
        let cache = WalletTicketOfflineCache.shared
        let accountID = "cache-\(UUID().uuidString)"
        let ticket = WalletTicket(
            id: UUID().uuidString,
            tmdbId: "123",
            title: "Cache Test Movie",
            city: "Jerusalem",
            cinema: "Test Cinema",
            screeningDate: "2026-12-01",
            screeningTime: "19:30",
            reminderEnabled: false,
            createdAt: "2026-11-26T10:00:00.000Z",
            updatedAt: "2026-11-26T10:00:00.000Z"
        )
        let detail = WalletTicketDetail(
            id: ticket.id,
            tmdbId: ticket.tmdbId,
            title: ticket.title,
            city: ticket.city,
            cinema: ticket.cinema,
            screeningDate: ticket.screeningDate,
            screeningTime: ticket.screeningTime,
            reminderEnabled: ticket.reminderEnabled,
            createdAt: ticket.createdAt,
            updatedAt: ticket.updatedAt,
            qrMessage: "private-offline-qr",
            qrCodes: [
                WalletTicketQRCode(id: ticket.id, qrMessage: "private-offline-qr"),
                WalletTicketQRCode(
                    id: "00000000-0000-4000-8000-000000000002",
                    qrMessage: "private-offline-qr-2"
                )
            ]
        )

        await cache.storeTickets([ticket], accountID: accountID)
        await cache.storeDetails([detail], accountID: accountID)
        let cachedTickets = await cache.loadTickets(accountID: accountID)
        let cachedDetail = await cache.loadDetail(ticketID: ticket.id, accountID: accountID)
        XCTAssertEqual(cachedTickets, [ticket])
        XCTAssertEqual(cachedDetail, detail)
        let cacheURL = FileManager.default.urls(
            for: .applicationSupportDirectory,
            in: .userDomainMask
        )[0]
            .appendingPathComponent("KartiseretWalletTickets", isDirectory: true)
            .appendingPathComponent("\(accountID).json", isDirectory: false)
        XCTAssertTrue(
            try cacheURL.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup ?? false
        )

        await cache.remove(ticketID: ticket.id, accountID: accountID)
        let removedTickets = await cache.loadTickets(accountID: accountID)
        let removedDetail = await cache.loadDetail(ticketID: ticket.id, accountID: accountID)
        XCTAssertEqual(removedTickets, [])
        XCTAssertNil(removedDetail)

        await cache.clear(accountID: accountID)
        let clearedTickets = await cache.loadTickets(accountID: accountID)
        XCTAssertNil(clearedTickets)
    }

    func testLegacyTicketDetailsDecodeWithOneQrAndFamilyTicketsDecodeAllQrs() throws {
        let legacyJSON = """
        {
          "id":"00000000-0000-4000-8000-000000000001",
          "tmdbId":null,
          "title":"Movie",
          "city":"Jerusalem",
          "cinema":"Cinema",
          "screeningDate":"2026-12-01",
          "screeningTime":"19:30",
          "reminderEnabled":false,
          "createdAt":"2026-11-26T10:00:00.000Z",
          "updatedAt":"2026-11-26T10:00:00.000Z",
          "qrMessage":"first-qr"
        }
        """.data(using: .utf8)!
        let legacy = try JSONDecoder().decode(WalletTicketDetail.self, from: legacyJSON)
        XCTAssertEqual(legacy.qrCodes, [WalletTicketQRCode(id: legacy.id, qrMessage: "first-qr")])

        let familyJSON = """
        {
          "id":"00000000-0000-4000-8000-000000000001",
          "tmdbId":null,
          "title":"Movie",
          "city":"Jerusalem",
          "cinema":"Cinema",
          "screeningDate":"2026-12-01",
          "screeningTime":"19:30",
          "reminderEnabled":false,
          "createdAt":"2026-11-26T10:00:00.000Z",
          "updatedAt":"2026-11-26T10:00:00.000Z",
          "qrMessage":"first-qr",
          "qrCodes":[
            {"id":"00000000-0000-4000-8000-000000000001","qrMessage":"first-qr"},
            {"id":"00000000-0000-4000-8000-000000000002","qrMessage":"second-qr"}
          ]
        }
        """.data(using: .utf8)!
        let family = try JSONDecoder().decode(WalletTicketDetail.self, from: familyJSON)
        XCTAssertEqual(family.qrCodes.map(\.qrMessage), ["first-qr", "second-qr"])
    }

    @MainActor
    func testPendingTicketReminderIsConsumedOnlyOnce() {
        let key = "kartiseret.ticket.pendingReminderTicketID"
        let previousValue = UserDefaults.standard.string(forKey: key)
        defer {
            if let previousValue {
                UserDefaults.standard.set(previousValue, forKey: key)
            } else {
                UserDefaults.standard.removeObject(forKey: key)
            }
        }

        let ticketID = UUID().uuidString
        UserDefaults.standard.removeObject(forKey: key)
        XCTAssertNil(TicketReminderManager.takePendingTappedTicketID())

        TicketReminderManager.rememberTappedTicket(ticketID)
        XCTAssertEqual(TicketReminderManager.takePendingTappedTicketID(), ticketID)
        XCTAssertNil(TicketReminderManager.takePendingTappedTicketID())

        TicketReminderManager.rememberTappedTicket("not-a-ticket-id")
        XCTAssertNil(TicketReminderManager.takePendingTappedTicketID())
    }

    @MainActor
    func testExpiredAccountSessionClearsPrivatePreferencesAndStoredCredential() async throws {
        let previousColor = UserDefaults.standard.string(forKey: "kartiseret.account.siteColor")
        defer {
            if let previousColor { UserDefaults.standard.set(previousColor, forKey: "kartiseret.account.siteColor") }
            else { UserDefaults.standard.removeObject(forKey: "kartiseret.account.siteColor") }
        }
        let preferences = ##"{"data":{"ratingSources":["tmdbRating"],"location":"Tel Aviv","siteColor":"#ed4c57","hideReReleases":true,"notificationDelivery":"email","showtimePreferences":{"screeningFilters":{"version":3,"unchecked":{"showType":[],"screenFormat":[],"screeningTech":[],"dubLanguage":[]}},"excludedCinemaIds":["cinema-1"]}},"error":null}"##
        let transport = StubTransport(responses: [
            httpResponse(#"{"token":null,"user":{"id":"user-1","email":"person@example.com"}}"#, headers: ["set-auth-token": "opaque-session-token"]),
            httpResponse(#"{"data":{"user":{"id":"user-1","email":"person@example.com"},"isAdmin":false},"error":null}"#),
            httpResponse(preferences),
            httpResponse(#"{"data":{"preferences":[],"nextCursor":null},"error":null}"#),
            httpResponse("", statusCode: 401),
        ])
        let credentials = MemorySessionCredentialStore()
        let store = AccountStore(
            api: NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport),
            credentials: credentials
        )

        try await store.signIn(email: "person@example.com", password: "passphrase", fallbackLocation: "Jerusalem")
        XCTAssertEqual(store.preferences.location, "Tel Aviv")
        XCTAssertEqual(UserDefaults.standard.string(forKey: "kartiseret.account.siteColor"), "#ed4c57")

        do {
            _ = try await store.requestPrivate(path: "/api/v1/account", method: "GET", as: AccountData.self)
            XCTFail("Expected the expired bearer session to be rejected")
        } catch let error as APIClientError {
            XCTAssertEqual(error.localizedDescription, APIClientError.unauthorized.localizedDescription)
        }

        XCTAssertEqual(store.state, .guest)
        XCTAssertNil(store.identity)
        XCTAssertNil(credentials.read())
        XCTAssertEqual(store.preferences.location, AccountPreferences().location)
        XCTAssertEqual(store.preferences.ratingSources, AccountPreferences().ratingSources)
        XCTAssertFalse(store.preferences.hideReReleases)
        XCTAssertNil(UserDefaults.standard.string(forKey: "kartiseret.account.siteColor"))
    }

    @MainActor
    func testSignOutKeepsSessionUntilPushDeviceIsRemoved() async throws {
        let key = PushNotificationRegistration.deviceTokenKey
        let previous = UserDefaults.standard.string(forKey: key)
        UserDefaults.standard.removeObject(forKey: key)
        defer { UserDefaults.standard.set(previous, forKey: key) }

        let preferences = String(decoding: try JSONEncoder().encode(AccountPreferences()), as: UTF8.self)
        let transport = StubTransport(responses: [
            httpResponse(#"{"token":null,"user":{"id":"user-1","email":"person@example.com"}}"#, headers: ["set-auth-token": "session-token"]),
            httpResponse(#"{"data":{"user":{"id":"user-1","email":"person@example.com"},"isAdmin":false},"error":null}"#),
            httpResponse("{\"data\":\(preferences),\"error\":null}"),
            httpResponse(#"{"data":{"preferences":[],"nextCursor":null},"error":null}"#),
            httpResponse("", statusCode: 503),
            httpResponse(#"{"data":{"registered":false},"error":null}"#),
            httpResponse("{}"),
        ])
        let credentials = MemorySessionCredentialStore()
        let store = AccountStore(
            api: NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport),
            credentials: credentials
        )
        try await store.signIn(email: "person@example.com", password: "passphrase", fallbackLocation: "Jerusalem")
        UserDefaults.standard.set(String(repeating: "ab", count: 32), forKey: key)

        await store.signOut()
        XCTAssertEqual(store.state, .signedIn)
        XCTAssertEqual(credentials.read(), "session-token")
        XCTAssertNotNil(store.signOutError)
        let failedRequests = await transport.capturedRequests()
        XCTAssertEqual(failedRequests.last?.url.path, "/api/v1/push/devices/current")

        await store.signOut()
        XCTAssertEqual(store.state, .guest)
        XCTAssertNil(credentials.read())
        let completedRequests = await transport.capturedRequests()
        XCTAssertEqual(completedRequests.last?.url.path, "/api/auth/sign-out")
    }

    @MainActor
    func testPreferenceSaveShowsServerErrorAndRollsBackOptimisticValue() async throws {
        let previousColor = UserDefaults.standard.string(forKey: "kartiseret.account.siteColor")
        defer {
            if let previousColor { UserDefaults.standard.set(previousColor, forKey: "kartiseret.account.siteColor") }
            else { UserDefaults.standard.removeObject(forKey: "kartiseret.account.siteColor") }
        }
        let preferences = ##"{"data":{"ratingSources":["imdbRating"],"location":"Jerusalem","siteColor":"#a66ae3","hideReReleases":false,"notificationDelivery":"email","showtimePreferences":{"screeningFilters":{"version":3,"unchecked":{"showType":[],"screenFormat":[],"screeningTech":[],"dubLanguage":[]}},"excludedCinemaIds":[]}},"error":null}"##
        let transport = StubTransport(responses: [
            httpResponse(#"{"token":null,"user":{"id":"user-1","email":"person@example.com"}}"#, headers: ["set-auth-token": "opaque-session-token"]),
            httpResponse(#"{"data":{"user":{"id":"user-1","email":"person@example.com"},"isAdmin":false},"error":null}"#),
            httpResponse(preferences),
            httpResponse(#"{"data":{"preferences":[],"nextCursor":null},"error":null}"#),
            httpResponse(#"{"data":null,"error":{"code":"invalid_request","message":"The preference payload was rejected."}}"#, statusCode: 400),
        ])
        let credentials = MemorySessionCredentialStore()
        let store = AccountStore(
            api: NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport),
            credentials: credentials
        )

        try await store.signIn(email: "person@example.com", password: "passphrase", fallbackLocation: "Jerusalem")
        await store.saveSiteColor("#ed4c57")

        XCTAssertEqual(store.preferences.siteColor, "#a66ae3")
        XCTAssertEqual(store.feedback, "Couldn’t save this preference. The preference payload was rejected.")
        let requests = await transport.capturedRequests()
        let request = try XCTUnwrap(requests.last)
        XCTAssertEqual(request.url.path, "/api/v1/preferences")
        XCTAssertEqual(request.method, "PATCH")
        XCTAssertEqual(request.headers["Authorization"], "Bearer opaque-session-token")
        XCTAssertEqual(request.headers["X-Kartiseret-Account-Id"], "user-1")
        XCTAssertEqual(
            try JSONSerialization.jsonObject(with: request.body ?? Data()) as? [String: String],
            ["siteColor": "#ed4c57"]
        )
    }

    @MainActor
    func testBooleanPreferenceIsWrappedAndSentInAuthenticatedPatch() async throws {
        let previousColor = UserDefaults.standard.string(forKey: "kartiseret.account.siteColor")
        defer {
            if let previousColor { UserDefaults.standard.set(previousColor, forKey: "kartiseret.account.siteColor") }
            else { UserDefaults.standard.removeObject(forKey: "kartiseret.account.siteColor") }
        }
        let initialPreferences = ##"{"data":{"ratingSources":["imdbRating"],"location":"Jerusalem","siteColor":"#a66ae3","hideReReleases":false,"notificationDelivery":"email","showtimePreferences":{"screeningFilters":{"version":3,"unchecked":{"showType":[],"screenFormat":[],"screeningTech":[],"dubLanguage":[]}},"excludedCinemaIds":[]}},"error":null}"##
        let savedPreferences = ##"{"data":{"ratingSources":["imdbRating"],"location":"Jerusalem","siteColor":"#a66ae3","hideReReleases":true,"notificationDelivery":"email","showtimePreferences":{"screeningFilters":{"version":3,"unchecked":{"showType":[],"screenFormat":[],"screeningTech":[],"dubLanguage":[]}},"excludedCinemaIds":[]}},"error":null}"##
        let transport = StubTransport(responses: [
            httpResponse(#"{"token":null,"user":{"id":"user-1","email":"person@example.com"}}"#, headers: ["set-auth-token": "opaque-session-token"]),
            httpResponse(#"{"data":{"user":{"id":"user-1","email":"person@example.com"},"isAdmin":false},"error":null}"#),
            httpResponse(initialPreferences),
            httpResponse(#"{"data":{"preferences":[],"nextCursor":null},"error":null}"#),
            httpResponse(savedPreferences),
        ])
        let store = AccountStore(
            api: NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport),
            credentials: MemorySessionCredentialStore()
        )

        try await store.signIn(email: "person@example.com", password: "passphrase", fallbackLocation: "Jerusalem")
        await store.saveHideReReleases(true)

        XCTAssertTrue(store.preferences.hideReReleases)
        let requests = await transport.capturedRequests()
        let request = try XCTUnwrap(requests.last)
        XCTAssertEqual(request.url.path, "/api/v1/preferences")
        XCTAssertEqual(request.method, "PATCH")
        XCTAssertEqual(request.headers["Authorization"], "Bearer opaque-session-token")
        XCTAssertEqual(
            try JSONSerialization.jsonObject(with: request.body ?? Data()) as? [String: Bool],
            ["hideReReleases": true]
        )
    }

    @MainActor
    func testUnauthorizedPreferenceSaveExpiresSessionAndExplainsSignIn() async throws {
        let previousColor = UserDefaults.standard.string(forKey: "kartiseret.account.siteColor")
        defer {
            if let previousColor { UserDefaults.standard.set(previousColor, forKey: "kartiseret.account.siteColor") }
            else { UserDefaults.standard.removeObject(forKey: "kartiseret.account.siteColor") }
        }
        let preferences = ##"{"data":{"ratingSources":["imdbRating"],"location":"Jerusalem","siteColor":"#a66ae3","hideReReleases":false,"notificationDelivery":"email","showtimePreferences":{"screeningFilters":{"version":3,"unchecked":{"showType":[],"screenFormat":[],"screeningTech":[],"dubLanguage":[]}},"excludedCinemaIds":[]}},"error":null}"##
        let transport = StubTransport(responses: [
            httpResponse(#"{"token":null,"user":{"id":"user-1","email":"person@example.com"}}"#, headers: ["set-auth-token": "opaque-session-token"]),
            httpResponse(#"{"data":{"user":{"id":"user-1","email":"person@example.com"},"isAdmin":false},"error":null}"#),
            httpResponse(preferences),
            httpResponse(#"{"data":{"preferences":[],"nextCursor":null},"error":null}"#),
            httpResponse("", statusCode: 401),
        ])
        let credentials = MemorySessionCredentialStore()
        let store = AccountStore(
            api: NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport),
            credentials: credentials
        )

        try await store.signIn(email: "person@example.com", password: "passphrase", fallbackLocation: "Jerusalem")
        await store.saveSiteColor("#ed4c57")

        XCTAssertEqual(store.state, .guest)
        XCTAssertNil(store.identity)
        XCTAssertNil(credentials.read())
        XCTAssertEqual(store.feedback, "Your session expired. Sign in again to save preferences.")
    }

    @MainActor
    func testUnavailableStoredSessionCanBeRetried() async throws {
        let previousColor = UserDefaults.standard.string(forKey: "kartiseret.account.siteColor")
        defer {
            if let previousColor { UserDefaults.standard.set(previousColor, forKey: "kartiseret.account.siteColor") }
            else { UserDefaults.standard.removeObject(forKey: "kartiseret.account.siteColor") }
        }
        let preferences = ##"{"data":{"ratingSources":["imdbRating"],"location":"Jerusalem","siteColor":"#a66ae3","hideReReleases":false,"notificationDelivery":"email","showtimePreferences":{"screeningFilters":{"version":3,"unchecked":{"showType":[],"screenFormat":[],"screeningTech":[],"dubLanguage":[]}},"excludedCinemaIds":[]}},"error":null}"##
        let transport = StubTransport(responses: [
            httpResponse("", statusCode: 503),
            httpResponse(#"{"data":{"user":{"id":"user-1","email":"person@example.com"},"isAdmin":false},"error":null}"#),
            httpResponse(preferences),
            httpResponse(#"{"data":{"preferences":[],"nextCursor":null},"error":null}"#),
        ])
        let credentials = MemorySessionCredentialStore()
        try credentials.save("stored-session-token")
        let store = AccountStore(
            api: NativeAccountAPI(baseURL: URL(string: "https://seret.site")!, transport: transport),
            credentials: credentials
        )

        await store.restore(fallbackLocation: "Jerusalem")
        guard case .unavailable = store.state else { return XCTFail("Expected a recoverable network error") }
        await store.restore(fallbackLocation: "Jerusalem")

        XCTAssertEqual(store.state, .signedIn)
        XCTAssertEqual(store.identity?.id, "user-1")
        XCTAssertEqual(store.preferences.location, "Jerusalem")
    }

    func testPublicationChangedIsReturnedAsTypedRemoteError() async throws {
        let body = #"{"data":null,"error":{"code":"publication_changed","message":"Reload the catalog."}}"#
        let transport = StubTransport(responses: [httpResponse(body, statusCode: 409)])
        let api = URLSessionKartiseretAPI(baseURL: URL(string: "https://seret.site")!, transport: transport)

        do {
            _ = try await api.loadCatalog(.nowPlaying)
            XCTFail("Expected a publication error")
        } catch let error as APIClientError {
            XCTAssertEqual(error.code, "publication_changed")
        }
    }
}

private actor StubTransport: APITransport {
    private var responses: [APIHTTPResponse]
    private var requests: [APIHTTPRequest] = []

    private let slowPreferences: Bool
    init(responses: [APIHTTPResponse], slowPreferences: Bool = false) {
        self.slowPreferences = slowPreferences
        self.responses = responses
    }

    func send(_ request: APIHTTPRequest) async throws -> APIHTTPResponse {
        requests.append(request)
        guard !responses.isEmpty else { throw APIClientError.transport("No response queued") }
        let response = responses.removeFirst()
        if slowPreferences && request.url.path.hasSuffix("/ticket-alerts/preferences") {
            try? await Task.sleep(for: .milliseconds(250))
        }
        return response
    }

    func capturedRequests() -> [APIHTTPRequest] { requests }
}

private final class MemorySessionCredentialStore: SessionCredentialStore, @unchecked Sendable {
    private let lock = NSLock()
    private var credential: String?

    func read() -> String? {
        lock.lock()
        defer { lock.unlock() }
        return credential
    }

    func save(_ credential: String) throws {
        lock.lock()
        defer { lock.unlock() }
        self.credential = credential
    }

    func clear() {
        lock.lock()
        defer { lock.unlock() }
        credential = nil
    }
}

private func httpResponse(_ string: String, statusCode: Int = 200, headers: [String: String] = [:]) -> APIHTTPResponse {
    APIHTTPResponse(statusCode: statusCode, headers: headers, body: Data(string.utf8))
}

private func makeMovie(id: String = "1", title: String = "Sample", year: Int = 2026) -> Movie {
    Movie(tmdbId: id, title: title, year: year, releaseDate: nil, genres: [], runtime: 90)
}

private func makeShowtime(
    id: String = "1",
    city: String = "Jerusalem",
    cinema: String = "Cinema",
    time: String = "18:00",
    date: String = "2026-11-04",
    english: String? = nil,
    hebrew: String? = nil
) -> Showtime {
    Showtime(
        tmdbId: id,
        screeningCity: city,
        dateOfShowing: date,
        cinema: cinema,
        showtime: time,
        englishHref: english,
        hebrewHref: hebrew,
        screeningTech: "Standard",
        screeningType: "Regular",
        dubLanguage: nil
    )
}

extension CoreAndAPITests {
    private func statusInput(_ revision: String? = "7") throws -> TicketStatusRequest {
        let instant = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-11-06T08:00:00Z"))
        var defaults = TicketAlertPreferences()
        defaults.filters.screenFormat = ["3D"]
        return TicketStatusRequest(movieID: "101", day: .current(at: instant), revision: revision,
                                   defaults: defaults, preferredCity: "Jerusalem", instant: instant)
    }

    func testPrivateTicketSummaryUsesResolvedCityAndNoNationwideRequest() async throws {
        let transport = StubTransport(responses: [httpResponse(
            #"{"data":{"version":2,"covered":true,"first":{"city":"Jerusalem","date":"2027-12-31","showtime":"00:35","cinema":"Cinema City"},"showtimes":[],"alternatives":[]},"error":null}"#,
            headers: ["x-kartiseret-publication":"7"])])
        let api = URLSessionKartiseretAPI(baseURL: URL(string: "https://example.test")!, transport: transport)
        let status = try await api.loadTicketStatus(statusInput())
        guard case .available(let target?) = status else { return XCTFail("Expected a ticket target") }
        XCTAssertEqual(target.day.isoDate, "2027-12-31")
        XCTAssertEqual(target.city, "Jerusalem")
        XCTAssertEqual(target.filterState.unchecked.screenFormat, ["3D"])
        let calls = await transport.capturedRequests()
        XCTAssertEqual(calls.count, 1)
        let call = try XCTUnwrap(calls.first)
        XCTAssertEqual(call.url.path, "/api/v2/ticket-availability")
        XCTAssertNil(call.url.query)
        XCTAssertNil(call.headers["Authorization"])
        XCTAssertEqual(call.headers["Cache-Control"], "no-store")
        XCTAssertEqual(call.headers["X-Kartiseret-Publication"], "7")
        XCTAssertEqual(call.method, "POST")
        let body = try JSONSerialization.jsonObject(with: XCTUnwrap(call.body)) as? [String: Any]
        let alert = try XCTUnwrap(body?["alert"] as? [String: Any])
        XCTAssertEqual(alert["cities"] as? [String], ["Jerusalem"])
        XCTAssertEqual(body?["client"] as? String, "ios")
    }

    func testMovieAlternativesAreOnePrivatePinnedRequestWithLocalRanking() async throws {
        let first = try XCTUnwrap(CinemaDay(isoDate: "2026-11-06"))
        let request = ShowtimeRequest(mode: .nowPlaying, city: "Jerusalem", day: first,
                                      movieID: "101", publicationRevision: "7")
        var options = AccountPreferences.Showtime()
        options.excludedCinemaIds = ["hidden"]
        options.screeningFilters.unchecked.showType = ["VIP"]
        let input = MovieAlternativesRequest(request: request, today: first, preferences: options)
        let transport = StubTransport(responses: [httpResponse(
            #"{"data":{"version":2,"alternatives":[{"city":"Jerusalem","date":"2026-11-07"},{"city":"A","date":"2026-11-06"},{"city":"B","date":"2026-11-08"}]},"error":null}"#,
            headers: ["X-Kartiseret-Publication":"7"])])
        let api = URLSessionKartiseretAPI(baseURL: URL(string: "https://example.test")!, transport: transport)
        let result = try await api.movieAlternatives(input)
        let choices = try XCTUnwrap(result)
        XCTAssertEqual(choices["Jerusalem"], first.addingDays(1))
        XCTAssertEqual(input.ranked(choices, neighbors: ["B"], others: ["A"]).map { $0.0 }, ["B"])
        XCTAssertEqual(input.ranked(choices, neighbors: ["Missing"], others: ["B","A"]).map { $0.0 }, ["B","A"])
        let calls = await transport.capturedRequests()
        XCTAssertEqual(calls.count, 1)
        XCTAssertNil(calls[0].url.query)
        XCTAssertEqual(calls[0].method, "POST")
        XCTAssertEqual(calls[0].headers["X-Kartiseret-Publication"], "7")
        let body = String(decoding: try XCTUnwrap(calls[0].body), as: UTF8.self)
        XCTAssertTrue(body.contains("hidden") && body.contains("VIP"))
    }

    func testAlternativeEmptyUnsupportedMismatchAndRetryAreDistinct() async throws {
        let day = try XCTUnwrap(CinemaDay(isoDate: "2026-11-06"))
        let input = MovieAlternativesRequest(request: .init(mode: .comingSoon, city: "Haifa", day: day,
                                                           movieID: "101", publicationRevision: "7"), today: day, preferences: .init())
        let body = #"{"data":{"version":2,"alternatives":[]},"error":null}"#
        let transport = StubTransport(responses: [
            httpResponse("busy", statusCode: 429),
            httpResponse(body, headers: ["X-Kartiseret-Publication":"8"]),
            httpResponse(body, headers: ["X-Kartiseret-Publication":"7"]),
            httpResponse(#"{"data":null,"error":{"code":"not_found","message":"The requested API route was not found."}}"#, statusCode: 404)
        ])
        let api = URLSessionKartiseretAPI(baseURL: URL(string: "https://example.test")!, transport: transport)
        for _ in 0..<2 {
            do { _ = try await api.movieAlternatives(input); XCTFail("expected retryable error") }
            catch { }
        }
        let empty = try await api.movieAlternatives(input)
        let legacy = try await api.movieAlternatives(input)
        XCTAssertEqual(empty, [:])
        XCTAssertNil(legacy)
    }

    func testExistingSubscriptionNeedsNoAvailabilityRequest() async throws {
        let transport = StubTransport(responses: [])
        let api = URLSessionKartiseretAPI(baseURL: URL(string: "https://example.test")!, transport: transport)
        let subscription = TicketAlertSubscription(
            tmdbId: "101", createdAt: "2026-11-01", notifiedAt: nil,
            deliveryTitle: nil, deliveryDate: nil, completedCities: []
        )
        let status = try await statusInput().status(subscription: subscription, api: api)
        XCTAssertEqual(status, .watching)
        let calls = await transport.capturedRequests()
        XCTAssertTrue(calls.isEmpty)
    }

    func testCancelledSummaryDropsEvenALateLegacyRouterResponse() async throws {
        actor CancellingTransport: APITransport {
            private(set) var calls = 0
            func send(_ request: APIHTTPRequest) async throws -> APIHTTPResponse {
                calls += 1
                withUnsafeCurrentTask { $0?.cancel() }
                let body = #"{"data":null,"error":{"code":"not_found","message":"The requested API route was not found."}}"#
                return APIHTTPResponse(statusCode: 404, headers: [:], body: Data(body.utf8))
            }
        }
        let transport = CancellingTransport()
        let api = URLSessionKartiseretAPI(baseURL: URL(string: "https://example.test")!, transport: transport)
        let input = try statusInput()
        let task = Task { try await api.loadTicketStatus(input) }
        do { _ = try await task.value; XCTFail("A cancelled result must be ignored") }
        catch is CancellationError { }
        let calls = await transport.calls
        XCTAssertEqual(calls, 1)
    }

    func testLegacyFallbackIsExplicitAndRevisionBound() async throws {
        for mode in ["legacy", "unsupported", "disabled"] {
            var responses: [APIHTTPResponse] = []
            if mode == "legacy" {
                responses.append(httpResponse(#"{"data":null,"error":{"code":"not_found","message":"The requested API route was not found."}}"#, statusCode:404))
            } else if mode == "unsupported" {
                responses.append(httpResponse(#"{"data":null,"error":{"code":"unsupported_version","message":"Unsupported"}}"#, statusCode:501))
            }
            responses.append(httpResponse(#"{"data":{"showtimes":[]},"error":null}"#, headers:["X-Kartiseret-Publication":"7"]))
            let transport = StubTransport(responses:responses)
            let api = URLSessionKartiseretAPI(baseURL: URL(string:"https://example.test")!, transport: transport,
                                              useTicketSummary: mode != "disabled")
            let status = try await api.loadTicketStatus(statusInput())
            XCTAssertEqual(status, .eligible)
            let calls = await transport.capturedRequests()
            XCTAssertEqual(calls.count, mode == "disabled" ? 1 : 2)
            XCTAssertEqual(calls.last?.url.path, "/api/v1/ticket-availability")
            XCTAssertEqual(calls.last?.headers["X-Kartiseret-Publication"], "7")
        }
    }

    func testSummaryErrorsDoNotOfferAnAlertOrRetryNationwide() async throws {
        let empty = #"{"data":{"version":2,"covered":false,"first":null},"error":null}"#
        for failure in [
            httpResponse(empty, headers:["X-Kartiseret-Publication":"8"]),
            httpResponse(empty),
            httpResponse(#"{"data":{"version":2,"covered":true,"first":null},"error":null}"#, headers:["X-Kartiseret-Publication":"7"]),
            httpResponse(#"{"data":null,"error":{"code":"not_found","message":"Unknown movie"}}"#, statusCode:404),
            httpResponse(#"{"data":null,"error":{"code":"publication_changed","message":"reload"}}"#, statusCode:409),
            httpResponse("offline",statusCode:503), httpResponse("limited",statusCode:429), httpResponse("invalid")
        ] {
            let transport = StubTransport(responses:[failure])
            let api = URLSessionKartiseretAPI(baseURL: URL(string:"https://example.test")!, transport:transport)
            do { _ = try await api.loadTicketStatus(statusInput()); XCTFail("Expected a failure") }
            catch { if failure.statusCode == 409 { XCTAssertEqual((error as? APIClientError)?.code,"publication_changed") } }
            let calls = await transport.capturedRequests()
            XCTAssertEqual(calls.count,1)
        }
    }
}
