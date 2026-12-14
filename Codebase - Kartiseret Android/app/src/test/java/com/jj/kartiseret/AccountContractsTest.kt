package com.jj.kartiseret

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class AccountContractsTest {
    @Test fun settingsKeepRequiredDefaultsAndNulls() {
        val prefs = accountJson.encodeToJsonElement(ShowtimePreferences()).jsonObject
        assertEquals(JsonArray(emptyList()), prefs["excludedCinemaIds"])
        val filters = prefs.getValue("screeningFilters").jsonObject
        assertEquals(JsonPrimitive(3), filters["version"])
        assertEquals(FILTER_OPTIONS.keys, filters.getValue("unchecked").jsonObject.keys)
        val alert = accountJson.encodeToJsonElement(AlertCriteria()).jsonObject
        assertEquals(JsonNull, alert["cities"])
        assertEquals(FILTER_OPTIONS.keys, alert.getValue("filters").jsonObject.keys)
        val rule = accountJson.encodeToJsonElement(DisplayRule("12", "Movie")).jsonObject
        assertEquals(setOf("tmdbId", "title", "releaseYear", "treatment", "hideBackdrop"), rule.keys)
    }

    @Test fun alertOverridesDistinguishPreferredCityPausedAndInheritedGroups() {
        val defaults = AlertCriteria(listOf("Haifa"), filters = AlertFilters(showType = listOf("VIP")))
        fun resolve(body: String) = accountJson.decodeFromString<AlertCriteriaOverride>(body).resolve(defaults, "Modiin")
        assertEquals(listOf("Haifa"), resolve("{}").cities)
        assertEquals(emptyList<String>(), resolve("""{"cities":[]}""").cities)
        val override = accountJson.decodeFromString<AlertCriteriaOverride>("""{"cities":null,"filters":{"screenFormat":["3D"]}}""")
        assertEquals(JsonNull, accountJson.encodeToJsonElement(override).jsonObject["cities"])
        val effective = override.resolve(defaults, "Modiin")
        assertEquals(listOf("Modiin"), effective.cities)
        assertEquals(listOf("VIP"), effective.filters.showType)
        assertEquals(listOf("3D"), effective.filters.screenFormat)
        assertEquals("{}", accountJson.encodeToString(AlertCriteriaOverride()))
    }

    @Test fun sentStatusTracksAllRequiredCities() {
        val criteria = AlertCriteria(listOf("Haifa","Modiin"), "first_per_city")
        val alert = TicketAlert("14", completedCities = listOf("Haifa"))
        assertFalse(alert.sent(criteria, "Haifa"))
        assertTrue(alert.copy(completedCities = listOf("Haifa","Modiin")).sent(criteria, "Haifa"))
    }

    @Test fun restoresArtworkWithoutMutatingCatalog() {
        val movie = Movie("1","Film",2026,imageSrc = "poster", hebrewPosterSrc = "he", backdropSrc = "background")
        val rule = DisplayRule("1","Film")
        assertNull(movie.displayed(listOf(rule.copy(treatment = "remove"))))
        assertEquals("", movie.displayed(listOf(rule))!!.imageSrc)
        assertNull(movie.displayed(listOf(rule.copy(hideBackdrop = true)))!!.backdropSrc)
        assertEquals("poster", movie.displayed(emptyList())!!.imageSrc)
    }

    @Test fun accountPaginationFollowsCursorsAndRejectsLoops() = runBlocking {
        val pages = allDisplayRules { cursor ->
            if (cursor == null) DisplayRulePage(listOf(DisplayRule("1","A")), "1")
            else DisplayRulePage(listOf(DisplayRule("2","B")))
        }
        assertEquals(2, pages.size)
        assertTrue(runCatching { allDisplayRules { DisplayRulePage(nextCursor = "1") } }.isFailure)
        assertEquals(2, allAlerts { TicketAlertPage(listOf(TicketAlert("$it")), if (it == 0) 50 else null) }.size)
        assertTrue(runCatching { allAlerts { TicketAlertPage(nextOffset = 0) } }.isFailure)
    }

    @Test fun signingOutDropsAccountActionsAndRestoresGuestCity() {
        val signedIn = KartiseretState(user = User("old"), isAdmin = true, accountBusy = true,
            pendingDeletionToken = "pending", pendingEmailAction = IncomingRoute.EmailAction(true, "old"),
            watches = listOf(ComingSoonWatch("12", "Old film")), ticketAlerts = listOf(TicketAlert("12")))
        val guest = signedIn.asGuest(Preferences(location = "Haifa"))
        org.junit.Assert.assertEquals("Haifa", guest.selectedCity)
        org.junit.Assert.assertFalse(guest.isAdmin || guest.isSignedIn || guest.accountLoading || guest.accountBusy)
        org.junit.Assert.assertTrue(guest.ticketAlerts.isEmpty() && guest.watches.isEmpty())
        org.junit.Assert.assertNull(guest.pendingDeletionToken)
        org.junit.Assert.assertNull(guest.pendingEmailAction)
    }
}
