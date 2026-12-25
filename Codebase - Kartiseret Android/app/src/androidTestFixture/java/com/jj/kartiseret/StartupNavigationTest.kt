package com.jj.kartiseret

import android.content.Intent
import android.net.Uri
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Rule
import org.junit.Test

/** Launch via the original intent so Discover is only the back stack, not the destination. */
class StartupNavigationTest {
    @get:Rule val ui = createEmptyComposeRule()

    @Test fun openingUpcomingFilmAndReturningRestoresDiscover() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val guest = context.getSharedPreferences("kartiseret_guest", 0)
        val saved = guest.getString("preferences", null)
        try {
            guest.edit().putString("preferences", """{"language":"en"}""").commit()
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse("https://${BuildConfig.APP_LINK_HOST}/Bo3"),
                context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            ActivityScenario.launch<MainActivity>(intent).use { scenario ->
                val back = hasContentDescription("Back") and hasClickAction()
                ui.waitUntil(8_000) { ui.onAllNodes(back).fetchSemanticsNodes().isNotEmpty() }
                ui.onAllNodesWithText("The Blue Orchard").onFirst().assertIsDisplayed()
                // Reopening the app via its launcher must preserve the film.
                scenario.onActivity { activity ->
                    val original = activity.intent
                    try {
                        InstrumentationRegistry.getInstrumentation().callActivityOnNewIntent(activity,
                            Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER))
                    } finally {
                        activity.intent = original
                    }
                }
                ui.onAllNodesWithText("The Blue Orchard").onFirst().assertIsDisplayed()
                ui.onNode(back).performClick()
                val restored = hasText("Now Playing") and hasClickAction()
                ui.waitUntil(8_000) { ui.onAllNodes(back).fetchSemanticsNodes().isEmpty() &&
                    ui.onAllNodes(restored).fetchSemanticsNodes().isNotEmpty() }
                ui.onNode(restored).assertIsDisplayed()
                ui.onAllNodesWithText("Win 2 movie tickets! Enter our launch giveaway").assertCountEquals(0)
                ui.onNode(hasText("Coming Soon") and hasClickAction()).assertIsDisplayed()
            }
        } finally {
            guest.edit().putString("preferences", saved).commit()
        }
    }
}
