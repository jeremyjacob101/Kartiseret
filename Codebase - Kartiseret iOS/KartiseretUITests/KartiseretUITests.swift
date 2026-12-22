import XCTest

@MainActor
final class KartiseretUITests: XCTestCase {
    func testMovieShareIntent() {
        for language in ["en", "he"] {
            for fails in [false, true] {
                let app = XCUIApplication()
                app.launchArguments += ["-FixtureMode", "-ResetPreferences", "-FixtureShareDelay", "-kartiseret.guest.language", language]
                if fails { app.launchArguments.append("-FixtureShareFailure") }
                app.launch()
                let poster = app.buttons["movie.9100001"].firstMatch
                XCTAssertTrue(poster.waitForExistence(timeout: 10))
                poster.tap()
                let button = app.buttons["movie.share"]
                XCTAssertTrue(button.waitForExistence(timeout: 6))
                func capture(_ name: String) {
                    let shot = XCTAttachment(screenshot: app.screenshot())
                    shot.name = language + "-" + name
                    shot.lifetime = .keepAlways
                    add(shot)
                }
                if !fails { capture("idle") }
                button.tap()
                if !fails { capture("waiting") }
                if fails {
                    XCTAssertTrue(app.buttons["movie.share.retry"].waitForExistence(timeout: 8))
                    capture("retry")
                } else {
                    XCTAssertTrue(app.otherElements["ActivityListView"].firstMatch.waitForExistence(timeout: 6) || app.sheets.firstMatch.exists || !button.isHittable)
                    capture("sheet")
                }
                app.terminate()
            }
        }
    }

    func testActiveGiveawayAcceptsAnEntryFromTheNativeHebrewPage() {
        let app = XCUIApplication()
        app.launchArguments += ["-FixtureMode", "-ResetPreferences", "-FixtureActiveGiveaway", "-kartiseret.guest.language", "he"]
        app.launch()

        let announcement = app.buttons["discover.giveaway"]
        XCTAssertTrue(announcement.waitForExistence(timeout: 5))
        XCTAssertTrue(announcement.label.contains("הגרלת ההשקה"))
        announcement.tap()
        let email = app.textFields["giveaway.email"]
        XCTAssertTrue(email.waitForExistence(timeout: 5))
        email.tap()
        email.typeText("test@example.com")
        app.buttons["giveaway.submit"].tap()
        let status = app.staticTexts["giveaway.status"]
        XCTAssertTrue(status.waitForExistence(timeout: 5))
        XCTAssertEqual(status.label, "ההרשמה התקבלה. בהצלחה!")
        XCTAssertFalse(email.exists)
    }

    func testDiscoverSearchAlignmentAndDismissal() {
        let app = launchFixture()
        let title = app.navigationBars["Kartiseret"].staticTexts.firstMatch
        let button = app.buttons["discover.search"]
        let field = app.searchFields.firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 6))
        XCTAssertEqual(title.frame.midY, button.frame.midY, accuracy: 2)
        for query in ["", "Archive"] {
            button.tap()
            XCTAssertTrue(field.waitForExistence(timeout: 3))
            if !query.isEmpty { field.typeText(query) }
            app.navigationBars.buttons.element(boundBy: 0).tap()
            XCTAssertTrue(title.waitForExistence(timeout: 3))
            XCTAssertFalse(field.exists)
            XCTAssertFalse(app.keyboards.firstMatch.exists)
        }
    }

    func testSearchCanOpenANationwideCinemathequeOnlyFilm() {
        let app = launchFixture()
        app.buttons["discover.search"].tap()
        let search = app.searchFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 5))
        search.tap()
        search.typeText("Archive Film")
        let result = app.buttons["search.cinematheque.9100201"]
        XCTAssertTrue(result.waitForExistence(timeout: 5))
        result.tap()
        XCTAssertTrue(app.buttons["cinematheques.movie.9100201"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["cinematheques.cinema.smBcm2HtRvQA"].exists)
    }

    func testGuestSettingsOpensAndKeepsDeviceAccessibilityChoices() {
        let app = launchFixture()
        app.buttons["discover.settings"].tap()
        XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["guestSettings.language"].exists)
        let highContrast = app.switches["accessibility.highContrast"]
        XCTAssertTrue(highContrast.waitForExistence(timeout: 5))
        let switchControl = highContrast.switches.firstMatch
        (switchControl.exists ? switchControl : highContrast)
            .coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        let switchedOn = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", "1"), object: highContrast)
        XCTAssertEqual(XCTWaiter.wait(for: [switchedOn], timeout: 5), .completed)
        app.terminate()
        app.launchArguments.removeAll { $0 == "-ResetPreferences" }
        app.launch()
        app.buttons["discover.settings"].tap()
        XCTAssertTrue(highContrast.waitForExistence(timeout: 5))
        XCTAssertEqual(highContrast.value as? String, "1")
    }

    func testMovieTrailerOpensInlineAndKeepsTheYouTubeFallback() {
        let app = XCUIApplication()
        app.launchArguments += ["-FixtureMode", "-ResetPreferences", "-FixtureTrailer"]
        app.launch()
        app.buttons["movie.9100001"].tap()
        let open = app.buttons["movie.trailer.open"]
        XCTAssertTrue(open.waitForExistence(timeout: 5))
        XCTAssertFalse(app.webViews.firstMatch.exists)
        open.tap()
        let close = app.buttons["movie.trailer.close"]
        XCTAssertTrue(close.waitForExistence(timeout: 5))
        XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(app.descendants(matching: .any)["movie.trailer.youtube"].exists)
        XCTAssertTrue(app.navigationBars["Fixture Feature"].exists)
        close.tap()
        XCTAssertTrue(app.webViews.firstMatch.waitForNonExistence(timeout: 5))
        XCTAssertTrue(open.exists)
    }

    func testFeaturedCarouselControlsAndTicketDestination() {
        let app = XCUIApplication()
        app.launchArguments += ["-FixtureMode", "-ResetPreferences", "-FixtureFeatured", "-kartiseret.accessibility.reduceMotion", "YES"]
        app.launch()
        let next = app.buttons["featured.next"]
        XCTAssertTrue(next.waitForExistence(timeout: 5))
        if !next.isHittable { app.swipeUp() }
        XCTAssertEqual(app.buttons["featured.rotation"].label, "Play slideshow")
        next.tap()
        XCTAssertTrue(app.staticTexts["Fixture cinema offer"].waitForExistence(timeout: 5))
        app.buttons["featured.previous"].tap()
        let featuredMovie = app.buttons["featured.movie.9100001"]
        XCTAssertTrue(featuredMovie.waitForExistence(timeout: 5))
        XCTAssertTrue(featuredMovie.label.contains("Get tickets"))
        featuredMovie.tap()
        XCTAssertTrue(app.navigationBars["Fixture Feature"].waitForExistence(timeout: 5))
    }

    func testMovieDetailOffersUpcomingDateAndNearbyCityWhenEmpty() {
        let app = XCUIApplication()
        app.launchArguments += ["-FixtureMode", "-ResetPreferences", "-FixtureShowtimeAlternatives"]
        app.launch()
        let movie = app.buttons["movie.9100001"]
        XCTAssertTrue(movie.waitForExistence(timeout: 5))
        movie.tap()
        let next = app.buttons["showtimes.nextShowing"]
        XCTAssertTrue(next.waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["showtimes.nearby.Tel Aviv"].waitForExistence(timeout: 5))
        next.tap()
        XCTAssertTrue(app.buttons["booking.9100001.1830"].waitForExistence(timeout: 5))
    }

    func testStructuredShareKeepsFiltersWhenJumpingToAnotherDay() {
        let app = XCUIApplication()
        app.launchArguments += ["-FixtureMode", "-ResetPreferences", "-FixtureShowtimeAlternatives"]
        app.launchEnvironment["FIXTURE_INCOMING_URL"] = "https://seret.site/A7zIw15t7H"
        app.launch()
        let next = app.buttons["showtimes.nextShowing"]
        XCTAssertTrue(next.waitForExistence(timeout: 8))
        next.tap()
        XCTAssertTrue(app.buttons["booking.9100001.2130"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["booking.9100001.1830"].exists)
        XCTAssertTrue(app.buttons["movie.useSavedShowtimePreferences"].exists)
    }

    func testSharedNearbyChoiceUsesFutureDateAndKeepsSharedContext() {
        let app = XCUIApplication()
        app.launchArguments += ["-FixtureMode", "-ResetPreferences", "-FixtureShowtimeAlternatives"]
        app.launchEnvironment["FIXTURE_INCOMING_URL"] = "https://seret.site/A7zIw15t7H"
        app.launch()
        let nearby = app.buttons["showtimes.nearby.Tel Aviv"]
        XCTAssertTrue(nearby.waitForExistence(timeout: 8))
        nearby.tap()
        XCTAssertTrue(app.buttons["booking.9100001.2015"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["movie.useSavedShowtimePreferences"].exists)
    }

    func testSharedNearbyChoiceFindsEarlierUpcomingScreening() {
        let app = XCUIApplication()
        app.launchArguments += ["-FixtureMode", "-ResetPreferences", "-FixtureEarlierNearbyScreening"]
        app.launchEnvironment["FIXTURE_INCOMING_URL"] = "https://seret.site/A7zti14men"
        app.launch()
        let nearby = app.buttons["showtimes.nearby.Tel Aviv"]
        XCTAssertTrue(nearby.waitForExistence(timeout: 8))
        nearby.tap()
        XCTAssertTrue(app.buttons["booking.9100001.2015"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Tel Aviv · Nov 6, 2026"].exists)
    }

    func testStructuredShareOpensExactDateBeyondPickerWindow() {
        let app = XCUIApplication()
        app.launchArguments += ["-FixtureMode", "-ResetPreferences", "-kartiseret.guest.language", "en"]
        app.launchEnvironment["FIXTURE_INCOMING_URL"] = "https://seret.site/A7z4Q14men"
        app.launch()
        XCTAssertTrue(app.staticTexts["Jerusalem · Jul 1, 2027"].waitForExistence(timeout: 8))
        XCTAssertTrue(app.buttons["booking.9100001.1830"].waitForExistence(timeout: 5))
    }

    func testHebrewRegularLinkFallsBackForGuestButRespectsExplicitEnglish() {
        let app = XCUIApplication()
        app.launchArguments += ["-FixtureMode", "-ResetPreferences"]
        app.launchEnvironment["FIXTURE_INCOMING_URL"] = "https://seret.site/he/cinematheques"
        app.launch()
        XCTAssertTrue(app.tabBars.buttons["גילוי"].waitForExistence(timeout: 8))
        let friday = app.buttons["cinematheques.date.2026-11-06"]
        XCTAssertTrue(friday.waitForExistence(timeout: 5))
        XCTAssertTrue(friday.label.contains("ו"))
        app.terminate()
        app.launchArguments += ["-kartiseret.guest.language", "en"]
        app.launch()
        XCTAssertTrue(app.tabBars.buttons["Discover"].waitForExistence(timeout: 8))
        XCTAssertTrue(friday.waitForExistence(timeout: 5))
        XCTAssertTrue(friday.label.contains("Fri"))
    }

    func testTicketAlertShowtimesShortcutOpensMatchingDateAndCanRestoreSavedSelection() {
        let app = XCUIApplication()
        app.launchArguments += ["-FixtureMode", "-ResetPreferences", "-FixtureFutureAlertShowtimes", "-kartiseret.guest.language", "en"]
        app.launch()
        let movie = app.buttons["movie.9100001"]
        XCTAssertTrue(movie.waitForExistence(timeout: 5))
        movie.tap()
        let showtimes = app.buttons["movie.alertShowtimes"]
        XCTAssertTrue(showtimes.waitForExistence(timeout: 5))
        showtimes.tap()
        XCTAssertTrue(app.staticTexts["Jerusalem · Nov 6, 2026"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["booking.9100001.1830"].waitForExistence(timeout: 5))
        app.buttons["movie.useSavedShowtimePreferences"].tap()
        XCTAssertTrue(app.buttons["selectedDayButton"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts["Jerusalem · Nov 6, 2026"].exists)
    }

    func testNowPlayingDetailCanChangeCityAndDay() {
        let app = launchFixture()
        let movie = app.buttons["movie.9100001"]
        XCTAssertTrue(movie.waitForExistence(timeout: 5))
        movie.tap()

        XCTAssertTrue(app.staticTexts["movie.details.title"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.descendants(matching: .any)["IMDb rating 8.1"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["booking.9100001.1830"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["movie.ticketAlert"].exists)
        assertHorizontallyContained(app.buttons["selectedCityButton"], in: app)
        assertHorizontallyContained(app.buttons["selectedDayButton"], in: app)
        assertHorizontallyContained(app.buttons["booking.9100001.1830"], in: app)
        app.buttons["selectedCityButton"].tap()
        app.buttons["city.tel-aviv"].tap()
        app.buttons["day.next"].tap()

        XCTAssertTrue(app.staticTexts["Tel Aviv Screens"].waitForExistence(timeout: 5))

        app.buttons["selectedCityButton"].tap()
        app.buttons["city.haifa"].tap()
        XCTAssertTrue(app.staticTexts["No showtimes found"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["movie.ticketAlert"].waitForExistence(timeout: 5))
    }

    func testComingSoonMovieOpensDetailWithCityAndDayControls() {
        let app = launchFixture()
        app.buttons["discover.comingSoon"].tap()
        let movie = app.buttons["movie.9100101"]
        XCTAssertTrue(movie.waitForExistence(timeout: 5))
        movie.tap()

        XCTAssertTrue(app.staticTexts["movie.details.title"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["selectedCityButton"].exists)
        app.buttons["day.next"].tap()
        XCTAssertTrue(app.staticTexts["Future Cinema"].waitForExistence(timeout: 5))
    }

    func testAllShowtimesOpensMovieDetails() {
        let app = launchFixture()
        app.tabBars.buttons["Showtimes"].tap()
        let movie = app.buttons["showtimes.movie.link.9100001"]
        XCTAssertTrue(movie.waitForExistence(timeout: 5))
        movie.tap()

        XCTAssertTrue(app.staticTexts["movie.details.title"].waitForExistence(timeout: 5))
    }

    func testAllShowtimesCanChangeCityAndDay() {
        let app = launchFixture()
        app.tabBars.buttons["Showtimes"].tap()
        XCTAssertTrue(app.buttons["selectedCityButton"].waitForExistence(timeout: 5))

        app.buttons["selectedCityButton"].tap()
        app.buttons["city.tel-aviv"].tap()
        app.buttons["day.next"].tap()

        XCTAssertTrue(app.staticTexts["Tel Aviv Screens"].waitForExistence(timeout: 5))
    }

    func testCatalogPostersStayWithinPhoneWidth() {
        let app = launchFixture()
        app.buttons["discover.nowPlaying"].tap()

        let movie = app.buttons["movie.9100001"]
        XCTAssertTrue(movie.waitForExistence(timeout: 5))
        assertHorizontallyContained(movie, in: app)
        let title = app.staticTexts["movie.title.9100001"]
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        XCTAssertGreaterThan(title.frame.height, 30, "Catalog titles should reserve a two-line title slot")
        XCTAssertFalse(app.descendants(matching: .any)["IMDb rating 8.1"].exists)
    }

    func testHomeMovieShelvesReserveTwoLineTitlesWithoutRatings() {
        let app = launchFixture()
        let movie = app.buttons["movie.9100001"]
        XCTAssertTrue(movie.waitForExistence(timeout: 5))

        let title = app.staticTexts["movie.title.9100001"]
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        XCTAssertGreaterThan(title.frame.height, 30, "Home shelf titles should reserve a two-line title slot")
        XCTAssertFalse(app.descendants(matching: .any)["IMDb rating 8.1"].exists)
    }

    func testBookingActionOpensTheSelectedFixtureLink() {
        let app = launchFixture()
        app.tabBars.buttons["Showtimes"].tap()
        let booking = app.buttons["booking.9100001.1830"]
        XCTAssertTrue(booking.waitForExistence(timeout: 5))
        booking.tap()

        XCTAssertTrue(app.staticTexts["booking.opened"].waitForExistence(timeout: 5))
    }

    func testHelpTabShowsPrivacyAndSupportLinks() {
        let app = launchFixture()
        app.tabBars.buttons["You"].tap()
        app.buttons["account.help"].tap()

        let supportLink = app.descendants(matching: .any)["help.support"].firstMatch
        let privacyLink = app.descendants(matching: .any)["help.privacyPolicy"].firstMatch
        XCTAssertTrue(supportLink.waitForExistence(timeout: 5))
        XCTAssertTrue(privacyLink.waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Support"].exists)
        XCTAssertTrue(app.staticTexts["Privacy Policy"].exists)
    }

    func testCinemathequesShowsUpcomingProgrammeAndCinemaPage() {
        let app = launchFixture()
        app.tabBars.buttons["Cinematheques"].tap()

        let dateButtons = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "cinematheques.date."))
        let today = dateButtons.element(boundBy: 0)
        let tomorrow = dateButtons.element(boundBy: 1)
        XCTAssertTrue(today.waitForExistence(timeout: 5))
        XCTAssertFalse(today.isSelected)
        tomorrow.tap()
        XCTAssertFalse(today.isSelected)
        XCTAssertTrue(tomorrow.isSelected)
        today.tap()

        let cinema = app.buttons["cinematheques.cinema.smBcm2HtRvQA"]
        XCTAssertTrue(cinema.waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["cinematheques.movie.9100001"].exists)
        cinema.tap()
        XCTAssertTrue(app.staticTexts["Upcoming showtimes"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["View on map"].exists)
    }

    func testShowtimesCityPickerExposesCinemaMap() {
        let app = launchFixture()
        app.tabBars.buttons["Showtimes"].tap()
        let cityPicker = app.buttons["selectedCityButton"]
        XCTAssertTrue(cityPicker.waitForExistence(timeout: 5))
        cityPicker.tap()
        let map = app.buttons["Choose on map"]
        XCTAssertTrue(map.waitForExistence(timeout: 5))
        map.tap()
        XCTAssertTrue(app.navigationBars["Cinema map"].waitForExistence(timeout: 5))
    }

    func testHebrewGuestLanguageLocalizesTabAndCatalogTitle() {
        let app = XCUIApplication()
        app.launchArguments += ["-FixtureMode", "-ResetPreferences", "-kartiseret.guest.language", "he"]
        app.launch()
        XCTAssertTrue(app.tabBars.buttons["גילוי"].waitForExistence(timeout: 5))
        let title = app.staticTexts["movie.title.9100001"]
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        XCTAssertEqual(title.label, "סרט לדוגמה")
    }

    func testShowtimeFilterSheetProvidesSavedFilterGroups() {
        let app = launchFixture()
        app.tabBars.buttons["Showtimes"].tap()
        app.buttons["showtimes.filters"].tap()

        XCTAssertTrue(app.staticTexts["Showtime filters"].waitForExistence(timeout: 5))
        let types = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Show type")).firstMatch
        XCTAssertTrue(types.waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Jerusalem cinemas"].exists)
        let restore = app.buttons["Restore my defaults"]
        XCTAssertFalse(restore.isEnabled)
        app.buttons["Show everything"].tap()
        XCTAssertTrue(restore.isEnabled)
        restore.tap()
        XCTAssertFalse(restore.isEnabled)
        XCTAssertFalse(app.switches["Regular"].exists)
        types.tap()
        XCTAssertTrue(app.switches["Regular"].waitForExistence(timeout: 5))
        app.buttons["Done"].tap()
    }

    func testAccessibilityTextReflowsCityDateAndShowtime() {
        let app = launchFixture(largestText: true)
        app.tabBars.buttons["Showtimes"].tap()

        let heading = app.staticTexts["All Showtimes"]
        XCTAssertTrue(heading.waitForExistence(timeout: 5))
        assertHorizontallyContained(heading, in: app)

        let city = app.buttons["selectedCityButton"]
        let date = app.buttons["selectedDayButton"]
        XCTAssertTrue(city.waitForExistence(timeout: 5))
        XCTAssertTrue(date.exists)
        assertHorizontallyContained(city, in: app)
        assertHorizontallyContained(date, in: app)
        XCTAssertGreaterThan(date.frame.minY, city.frame.midY)
        XCTAssertFalse(app.buttons["day.previous"].isEnabled)
        XCTAssertTrue(app.buttons["day.next"].isEnabled)

        let current = app.buttons["New Releases"]
        let rereleases = app.buttons["Back in Theaters"]
        XCTAssertTrue(current.exists)
        XCTAssertTrue(current.isSelected)
        assertHorizontallyContained(rereleases, in: app)
        XCTAssertGreaterThanOrEqual(rereleases.frame.height, 44)
        rereleases.tap()
        XCTAssertTrue(rereleases.isSelected)
        current.tap()

        let booking = app.buttons["booking.9100001.1830"]
        for _ in 0..<4 where !booking.isHittable { app.swipeUp() }
        XCTAssertTrue(booking.isHittable)
        assertHorizontallyContained(booking, in: app)
        XCTAssertGreaterThan(booking.frame.width, 90, "The ticket should grow with Larger Text.")
        XCTAssertGreaterThan(booking.frame.height, 52)
        booking.tap()
        XCTAssertTrue(app.staticTexts["booking.opened"].waitForExistence(timeout: 5))
    }

    func testAccessibilityTextKeepsCatalogAndMovieTitleReachable() {
        let app = launchFixture(largestText: true)
        let catalog = app.buttons["discover.nowPlaying"]
        // At AX XXXL the tab bar can cover the tap point even when XCTest reports a hit.
        for _ in 0..<4 {
            if catalog.isHittable && catalog.frame.midY < app.tabBars.firstMatch.frame.minY { break }
            app.swipeUp(velocity: .slow)
        }
        XCTAssertTrue(catalog.isHittable)
        catalog.tap()

        let firstCategory = app.buttons["New Releases"]
        for _ in 0..<4 where !firstCategory.isHittable { app.swipeUp() }
        XCTAssertTrue(firstCategory.isHittable)
        XCTAssertTrue(firstCategory.isSelected)
        XCTAssertGreaterThanOrEqual(firstCategory.frame.height, 44)

        let movie = app.buttons["movie.9100001"]
        for _ in 0..<4 where !movie.isHittable { app.swipeUp() }
        XCTAssertTrue(movie.isHittable)
        assertHorizontallyContained(movie, in: app)
        let catalogTitle = app.staticTexts["movie.title.9100001"]
        XCTAssertTrue(catalogTitle.exists)
        XCTAssertEqual(catalogTitle.label, "Fixture Feature")
        assertHorizontallyContained(catalogTitle, in: app)
        movie.tap()

        let detailTitle = app.staticTexts["movie.details.title"]
        XCTAssertTrue(detailTitle.waitForExistence(timeout: 5))
        XCTAssertEqual(detailTitle.label, "Fixture Feature")
        assertHorizontallyContained(detailTitle, in: app)
    }

    func testDayArrowsHaveFullHitAreasAtStandardTextSize() {
        let app = launchFixture()
        app.tabBars.buttons["Showtimes"].tap()
        let next = app.buttons["day.next"]
        let previous = app.buttons["day.previous"]
        let date = app.buttons["selectedDayButton"]
        XCTAssertTrue(next.waitForExistence(timeout: 5))
        XCTAssertGreaterThanOrEqual(next.frame.width, 44)
        XCTAssertGreaterThanOrEqual(next.frame.height, 44)
        let originalDate = date.label
        next.coordinate(withNormalizedOffset: CGVector(dx: 0.15, dy: 0.15)).tap()
        XCTAssertNotEqual(date.label, originalDate)
        XCTAssertGreaterThanOrEqual(previous.frame.width, 44)
        XCTAssertGreaterThanOrEqual(previous.frame.height, 44)
        previous.coordinate(withNormalizedOffset: CGVector(dx: 0.15, dy: 0.15)).tap()
        XCTAssertEqual(date.label, originalDate)
    }

    func testHebrewShowtimeUsesHebrewBookingAccessibilityLabel() {
        let app = XCUIApplication()
        app.launchArguments += ["-FixtureMode", "-ResetPreferences", "-kartiseret.guest.language", "he"]
        app.launch()
        app.tabBars.buttons.element(boundBy: 1).tap()
        let booking = app.buttons["booking.9100001.1830"]
        for _ in 0..<3 where !booking.isHittable { app.swipeUp() }
        XCTAssertTrue(booking.waitForExistence(timeout: 5))
        XCTAssertTrue(booking.label.hasPrefix("כרטיסים"), booking.label)
        XCTAssertTrue(booking.label.contains("18:30"), booking.label)
    }

    func testSignInFieldsKeepTheirNamesAtLargestTextSize() {
        let app = launchFixture(largestText: true)
        app.tabBars.buttons["You"].tap()
        let signIn = app.buttons["account.signIn"]
        for _ in 0..<3 where !signIn.isHittable { app.swipeUp() }
        XCTAssertTrue(signIn.isHittable)
        signIn.tap()

        let email = app.textFields["auth.email"]
        let password = app.secureTextFields["auth.password"]
        XCTAssertTrue(email.waitForExistence(timeout: 5))
        XCTAssertEqual(email.label, "Email")
        XCTAssertEqual(password.label, "Password")
        assertHorizontallyContained(email, in: app)
        assertHorizontallyContained(password, in: app)
        email.tap()
        email.typeText("example@example.test")
        XCTAssertEqual(email.label, "Email")
        XCTAssertEqual(email.value as? String, "example@example.test")
    }

    private func launchFixture(largestText: Bool = false) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments += ["-FixtureMode", "-ResetPreferences"]
        if largestText {
            app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"]
        }
        app.launch()
        return app
    }

    private func assertHorizontallyContained(
        _ element: XCUIElement,
        in app: XCUIApplication,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        let elementFrame = element.frame
        let windowFrame = app.windows.firstMatch.frame
        XCTAssertTrue(elementFrame.width > 0, "Expected the UI element to be laid out", file: file, line: line)
        XCTAssertGreaterThanOrEqual(elementFrame.minX, windowFrame.minX - 0.5, file: file, line: line)
        XCTAssertLessThanOrEqual(elementFrame.maxX, windowFrame.maxX + 0.5, file: file, line: line)
    }
}
