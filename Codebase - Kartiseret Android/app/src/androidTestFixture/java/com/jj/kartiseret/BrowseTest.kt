package com.jj.kartiseret

import androidx.compose.ui.test.*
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
    private fun tap(label: String) = text(label).performClick()

    @Test fun catalogFilmOpensLocalShowtimesAndCityPicker() {
        tap("Now Playing")
        text("A Quiet Harbor").assertIsDisplayed().performClick()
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
    }

    @Test fun searchesAcrossCitiesAndOpensProgrammeOnlyFilm() {
        ui.onNode(hasSetTextAction()).performScrollTo().performTextInput("Archive Film")
        val result = hasText("Archive Film") and hasClickAction() and !hasSetTextAction()
        ui.waitUntil(8_000) { ui.onAllNodes(result).fetchSemanticsNodes().isNotEmpty() }
        ui.onNode(result).performScrollTo().performClick()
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
        text("Preferences").performScrollTo().performClick()
        tap("עברית")
        text("שפת האפליקציה").assertIsDisplayed()
        tap("English")
        text("App language").assertIsDisplayed()
    }
}
