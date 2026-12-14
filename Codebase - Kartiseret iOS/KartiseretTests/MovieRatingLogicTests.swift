import Foundation
import XCTest
@testable import Kartiseret

final class MovieRatingLogicTests: XCTestCase {
    func testProgrammeCityAndVenuePriority() {
        let available = ["Haifa", "Jerusalem", "Tel Aviv"]
        XCTAssertEqual(CinemathequeSearchRoute.destination(current: "Tel Aviv", neighbors: ["Haifa"], available: available), "Tel Aviv")
        XCTAssertEqual(CinemathequeSearchRoute.destination(current: "Holon", neighbors: ["Jerusalem", "Haifa"], available: available), "Jerusalem")
        XCTAssertEqual(CinemathequeSearchRoute.destination(current: "Holon", neighbors: [], available: available), "Haifa")
        XCTAssertNil(CinemathequeSearchRoute.destination(current: "Holon", neighbors: [], available: []))
        XCTAssertEqual(ShowtimeTheme.forCinema("Sam Spiegel Cinema", city: "Jerusalem").accentHex, 0x76C99F)
        XCTAssertEqual(ShowtimeTheme.forCinema("Jaffa Cinema", city: "Tel Aviv"), .cinematheque)
        XCTAssertEqual(ShowtimeLogic.ReleaseCategory.reReleases.title, "Back in Theaters")
    }

    func testRatingBadgesUseWebsiteMarksAndThresholds() throws {
        let movie = Movie(
            tmdbId: "123",
            title: "Ratings fixture",
            year: 2026,
            releaseDate: nil,
            genres: [],
            runtime: 100,
            imdbRating: 7.8,
            rtAudienceRating: 93,
            rtAudienceVotes: 500,
            rtCriticRating: 75,
            rtCriticVotes: 80,
            lbRating: 4.2,
            tmdbRating: 7.6
        )

        let badges = MovieRatingLogic.badges(
            for: movie,
            sources: ["imdbRating", "rtAudienceRating", "rtCriticRating", "lbRating", "tmdbRating"]
        )

        XCTAssertEqual(badges.map(\.logoName), [
            "RatingIMDb",
            "RatingRottenTomatoesAudienceHot",
            "RatingRottenTomatoesCriticsHot",
            "RatingLetterboxd",
            "RatingTMDb",
        ])
        XCTAssertEqual(badges.map(\.value), ["7.8", "93%", "75%", "4.2", "7.6"])
    }

    func testRottenTomatoesUsesFreshAndRottenMarksWhenHotThresholdsAreNotMet() throws {
        let movie = Movie(
            tmdbId: "123",
            title: "Ratings fixture",
            year: 2026,
            releaseDate: nil,
            genres: [],
            runtime: 100,
            rtAudienceRating: 60,
            rtAudienceVotes: 499,
            rtCriticRating: 59,
            rtCriticVotes: 1_000
        )

        let badges = MovieRatingLogic.badges(for: movie, sources: ["rtAudienceRating", "rtCriticRating"])

        XCTAssertEqual(badges.map(\.logoName), ["RatingRottenTomatoesAudienceGood", "RatingRottenTomatoesCriticsBad"])
        XCTAssertEqual(badges.map(\.accessibilityLabel), [
            "Rotten Tomatoes audience rating 60%, Full Popcorn Bucket",
            "Rotten Tomatoes critics rating 59%, Rotten",
        ])
    }

    func testRatingLinksHandleAbsoluteURLsRelativePathsAndMissingIDs() {
        var movie = Movie(tmdbId: "123", title: "Ratings fixture", year: 2026, releaseDate: nil, genres: [], runtime: 100)
        movie.imdbRating = 8
        movie.imdbId = " /tt123/ "
        movie.rtCriticRating = 75
        movie.rtId = " "
        movie.lbRating = 4.2
        movie.lbId = " https://letterboxd.com/film/example/ "

        let badges = MovieRatingLogic.badges(for: movie, sources: ["imdbRating", "rtCriticRating", "lbRating"])
        XCTAssertEqual(badges.map { $0.destination?.absoluteString }, [
            "https://www.imdb.com/title/tt123/",
            nil,
            "https://letterboxd.com/film/example/",
        ])
    }

    func testCinemaThemesMatchTheWebsiteShowtimePalette() {
        XCTAssertEqual(ShowtimeTheme.forCinema("Cinema City Jerusalem"), ShowtimeTheme(startHex: 0x186BDF, endHex: 0x084CAB, accentHex: 0x186BDF))
        XCTAssertEqual(ShowtimeTheme.forCinema("Planet Cinema Rishon"), ShowtimeTheme(startHex: 0xD9710F, endHex: 0xB05806, accentHex: 0xD9710F))
        XCTAssertEqual(ShowtimeTheme.forCinema("Jerusalem Cinematheque"), .cinematheque)
    }

    func testShowtimeTicketMetadataMatchesWebsiteBadgeRules() {
        XCTAssertEqual(ShowtimeLogic.technologyBadge("2D IMAX"), "IMAX")
        XCTAssertEqual(ShowtimeLogic.technologyBadge(" 2D / 4DX "), "4DX")
        XCTAssertEqual(ShowtimeLogic.technologyBadge("Infinity Vision"), "InfVis")
        XCTAssertEqual(ShowtimeLogic.technologyBadge("2D 4DX Infinity Vision"), "4DX InfVis")
        XCTAssertEqual(ShowtimeLogic.technologyBadge("3D Infinity Vision"), "3D InfVis")
        XCTAssertEqual(ShowtimeLogic.technologyBadge("2D ScreenX Infinity vision"), "ScreenX InfVis")
        XCTAssertNil(ShowtimeLogic.technologyBadge("2D"))
        XCTAssertNil(ShowtimeLogic.technologyBadge("REGULAR"))

        XCTAssertNil(ShowtimeLogic.screeningTypeBadge("Regular"))
        XCTAssertEqual(ShowtimeLogic.screeningTypeBadge(" VIP   Light "), "VIP Light")
        XCTAssertEqual(ShowtimeLogic.dubbingBadge(" Hebrew "), "Hebrew Dub")
        XCTAssertEqual(ShowtimeLogic.dubFlagAssetName("Hebrew"), "ShowtimeFlagIsrael")
        XCTAssertEqual(ShowtimeLogic.dubFlagAssetName("French"), "ShowtimeFlagFrance")
        XCTAssertNil(ShowtimeLogic.dubFlagAssetName("Arabic"))

        let showtime = Showtime(
            tmdbId: "123",
            screeningCity: "Jerusalem",
            dateOfShowing: "2026-11-19",
            cinema: "Cinema City Jerusalem",
            showtime: "18:30:00",
            englishHref: "https://tickets.example/showtime",
            hebrewHref: nil,
            screeningTech: "2D IMAX",
            screeningType: "VIP",
            dubLanguage: "Hebrew"
        )
        XCTAssertEqual(
            ShowtimeLogic.ticketAccessibilityLabel(for: showtime, cinemaName: showtime.cinema, movieTitle: "Dune", isBookable: true),
            "Tickets for Dune at Cinema City Jerusalem, 18:30, IMAX, VIP, Hebrew Dub"
        )
        XCTAssertEqual(
            ShowtimeLogic.ticketAccessibilityLabel(for: showtime, cinemaName: showtime.cinema, isBookable: true),
            "Tickets at Cinema City Jerusalem, 18:30, IMAX, VIP, Hebrew Dub"
        )
        XCTAssertEqual(
            ShowtimeLogic.ticketAccessibilityLabel(
                for: showtime, cinemaName: "סינמה סיטי ירושלים", movieTitle: "חולית",
                isBookable: true, locale: Locale(identifier: "he-IL")
            ),
            "כרטיסים לסרט חולית ב־סינמה סיטי ירושלים, 18:30, IMAX, VIP, דיבוב בעברית"
        )
        XCTAssertEqual(
            ShowtimeLogic.ticketAccessibilityLabel(
                for: showtime, cinemaName: "סינמה סיטי ירושלים",
                isBookable: false, locale: Locale(identifier: "he-IL")
            ),
            "הקרנה ב־סינמה סיטי ירושלים, 18:30, IMAX, VIP, דיבוב בעברית"
        )
    }
}
