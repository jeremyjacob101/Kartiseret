package com.jj.kartiseret

import androidx.compose.ui.test.*
import androidx.activity.compose.setContent
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import org.junit.Rule
import org.junit.Test

/** Runs only in the offline fixture variant. */
class BrowseTest {
    // A reused emulator may have a guest language or filters saved. Restore
    // the fixture preferences after each test, even when an assertion fails.
    @get:Rule(order = 0) val guest = object : org.junit.rules.ExternalResource() {
        private val prefs by lazy {
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().targetContext
                .getSharedPreferences("kartiseret_guest", 0)
        }
        private var saved: String? = null
        private var city: String? = null
        override fun before() {
            saved = prefs.getString("preferences", null)
            city = prefs.getString("city", null)
            prefs.edit().putString("preferences", """{"language":"en"}""").putString("city","Jerusalem").commit()
        }
        override fun after() {
            prefs.edit().putString("preferences", saved).putString("city", city).commit()
        }
    }
    @get:Rule(order = 1) val ui = createAndroidComposeRule<MainActivity>()

    private fun text(label: String): SemanticsNodeInteraction {
        ui.waitUntil(8_000) { ui.onAllNodesWithText(label).fetchSemanticsNodes().isNotEmpty() }
        return ui.onAllNodesWithText(label).onFirst()
    }
    private fun preview(screen: String) {
        val args = androidx.test.platform.app.InstrumentationRegistry.getArguments()
        if (args.getString("kartiseretPreviews") != "true") return
        val dir = requireNotNull(args.getString("additionalTestOutputDir"))
        ui.waitForIdle()
        val bitmap = ui.onRoot().captureToImage().asAndroidBitmap()
        java.io.File(dir, "$screen.png").outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun tap(label: String) = text(label).performClick()

    @Test fun failedMovieCallsRetryIndependently() = verifyRetries(availabilityFirst = true)
    @Test fun failedMovieCallsRetryInReverseOrder() = verifyRetries(availabilityFirst = false)

    private fun verifyRetries(availabilityFirst: Boolean) {
        var schedules = 0
        var availability = 0
        val movie = FixtureData.movies.first()
        val day = KartiseretApi.cinemaDay().plusDays(1).toString()
        val state = KartiseretState(nowPlaying = listOf(movie), cities = FixtureData.cities, selectedDate = day)
        ui.runOnUiThread {
            val vm = androidx.lifecycle.ViewModelProvider(ui.activity)[KartiseretViewModel::class.java]
            ui.activity.setContent {
                androidx.compose.material3.MaterialTheme {
                    MovieScreen(state, vm, movie, null, {}, {}, {},
                        loadAvailability = { _, _ ->
                            if (++availability == 1) error("offline")
                            listOf(Screening(movie.tmdbId, "Jerusalem", day, "Cinema City Jerusalem",
                                "23:59", "https://example.org/film", null, "2D", "Regular", "Original"))
                        },
                        loadSchedule = { _, _, _ ->
                            if (++schedules == 1) error("offline")
                            emptyList()
                        }
                    )
                }
            }
        }
        val retry = "Could not load screenings. Retry"
        if (!availabilityFirst) {
            text(retry).performScrollTo().performClick()
            ui.waitForIdle()
            org.junit.Assert.assertEquals(1, availability)
            org.junit.Assert.assertEquals(2, schedules)
            text("Retry loading ticket alert").performScrollTo().performClick()
            ui.waitForIdle()
            org.junit.Assert.assertEquals(2, availability)
            org.junit.Assert.assertEquals(2, schedules)
            return
        }
        text("Retry loading ticket alert").performScrollTo().performClick()
        text(retry).performScrollTo()
        ui.waitForIdle()
        org.junit.Assert.assertEquals(2, availability)
        org.junit.Assert.assertEquals(1, schedules)
        preview("schedule-retry")
        text(retry).performClick()
        ui.waitForIdle()
        org.junit.Assert.assertEquals(2, availability)
        org.junit.Assert.assertEquals(2, schedules)
        preview("schedule-restored")
    }

    @Test fun catalogFilmOpensLocalShowtimesAndCityPicker() {
        text("Now Playing").assertIsDisplayed()
        preview("discover")
        tap("Now Playing")
        text("A Quiet Harbor").assertIsDisplayed()
        preview("catalog")
        tap("A Quiet Harbor")
        text("Jerusalem")
        preview("film")
        text("Jerusalem").performScrollTo().performClick()
        text("Choose a city").assertIsDisplayed()
        ui.onNode(hasSetTextAction() and hasAnyAncestor(isDialog())).performTextInput("Haifa")
        ui.onNodeWithContentDescription("Open cinemas in Haifa in Google Maps").assertIsDisplayed().performClick()
        ui.onNode(hasText("Haifa") and hasAnyAncestor(isDialog()) and !hasSetTextAction()).assertIsDisplayed().performClick()
        ui.onNode(isDialog()).assertDoesNotExist()
    }

    @Test fun cinemathequesLoadsAndShowsNextDay() {
        tap("Cinematheques")
        val tomorrow = KartiseretApi.cinemaDay().plusDays(1)
        val label = tomorrow.format(java.time.format.DateTimeFormatter.ofPattern("EEE d", java.util.Locale.ENGLISH))
        tap(label)
        text("Small Hours").assertIsDisplayed()
        preview("cinematheques")
    }

    @Test fun searchesAcrossCitiesAndOpensProgrammeOnlyFilm() {
        ui.onNode(hasSetTextAction()).performScrollTo().performTextInput("Archive Film")
        val result = hasText("Archive Film") and hasClickAction() and !hasSetTextAction()
        ui.waitUntil(8_000) { ui.onAllNodes(result).fetchSemanticsNodes().isNotEmpty() }
        ui.onNode(result).performScrollTo().assertIsDisplayed()
        preview("search")
        ui.onNode(result).performClick()
        text("Haifa Cinematheque").performScrollTo().assertIsDisplayed()
    }

    @Test fun guestCanSubmitFixtureGiveaway() {
        text("Win 2 movie tickets! Enter our launch giveaway").performScrollTo().performClick()
        ui.onNode(hasSetTextAction()).performScrollTo().performTextInput("fixture@example.org")
        text("Enter giveaway").performScrollTo().performClick()
        text("You’re entered. Good luck!").performScrollTo().assertIsDisplayed()
    }

    @Test fun missingFilmLinkCanBeDismissedWithoutLeavingTheFixture() {
        val instrumentation = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
        ui.activityRule.scenario.onActivity { activity ->
            // ActivityScenario tracks the launch intent to identify lifecycle events.
            val original = activity.intent
            try {
                instrumentation.callActivityOnNewIntent(activity, android.content.Intent(android.content.Intent.ACTION_VIEW,
                    android.net.Uri.parse("https://${BuildConfig.APP_LINK_HOST}/ZZZ")))
            } finally {
                activity.intent = original
            }
        }
        text("Try again").performScrollTo().assertIsDisplayed()
        ui.onNodeWithText("View film on the website").assertDoesNotExist()
        text("Close").performScrollTo().performClick()
        ui.onNodeWithText("Try again").assertDoesNotExist()
    }

    @Test fun guestLanguageChangesNavigation() {
        tap("You")
        text("Preferences").performScrollTo().assertIsDisplayed()
        preview("account")
        tap("Preferences")
        tap("עברית")
        text("שפת האפליקציה").assertIsDisplayed()
        preview("preferences")
        tap("English")
        text("App language").assertIsDisplayed()
    }

    @Test fun scheduleMovesBetweenDatesAndMarksUnavailableTickets() {
        tap("Showtimes")
        text("ALL SHOWTIMES IN ISRAEL").assertIsDisplayed()
        preview("schedule")
        ui.onNodeWithContentDescription("Previous day").assertIsNotEnabled()
        ui.onNodeWithContentDescription("Next day").performClick()
        if (releaseCategory(FixtureData.movies.first { it.title == "Small Hours" }, KartiseretApi.cinemaDay().year) == ReleaseCategory.RE_RELEASES) {
            tap("Re-Releases")
        }
        text("Small Hours").performScrollTo().assertIsDisplayed()
        ui.onNode(hasContentDescription("20:00, 3D", substring = true)).performScrollTo()
            .assertIsDisplayed().assertIsNotEnabled().assertHasNoClickAction()
        ui.onNodeWithContentDescription("Previous day").performClick()
        ui.onNodeWithContentDescription("Previous day").assertIsNotEnabled()
    }

    @Test fun hebrewScheduleOpensFiltersAndAdvancesDate() {
        tap("You")
        text("Preferences").performScrollTo().performClick()
        tap("עברית")
        text("שפת האפליקציה").assertIsDisplayed()
        ui.onNodeWithContentDescription("חזרה").performClick()
        tap("הקרנות")
        text("כל ההקרנות בישראל").assertIsDisplayed()
        preview("hebrew")
        ui.onNodeWithContentDescription("היום הבא").performClick()
        ui.onNodeWithContentDescription("סינון הקרנות").performClick()
        ui.onNode(isDialog()).assertIsDisplayed()
    }
}

class TicketButtonTest {
    @get:Rule val ui = androidx.compose.ui.test.junit4.createComposeRule()

    @Test fun largeTextTicketOpensOnlyItsOwnBookingAndKeepsSpecialFormatLabel() {
        val supplied = "https://example.org/tickets/selected"
        var opened: String? = null
        val screening = Screening("123", "Jerusalem", "2026-12-15", "Cinema City", "21:10",
            supplied, supplied, "2D IMAX", "VIP", "Hebrew")
        ui.setContent {
            val density = androidx.compose.ui.platform.LocalDensity.current
            androidx.compose.runtime.CompositionLocalProvider(
                androidx.compose.ui.platform.LocalDensity provides androidx.compose.ui.unit.Density(density.density, 1.6f)
            ) {
                ShowtimeTicket(screening, screening.cinema, "Harbor") { opened = it }
            }
        }
        ui.onNode(hasContentDescription("21:10, IMAX, VIP", substring = true))
            .assertIsDisplayed().assertHasClickAction().performClick()
        ui.runOnIdle { org.junit.Assert.assertEquals(supplied, opened) }
    }
}
