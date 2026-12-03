package com.jj.kartiseret

import org.junit.Assert.assertEquals
import org.junit.Test

class LocalizationTest {
    @Test
    fun usesSharedIosHebrewTranslationsForAndroidScreens() {
        assertEquals("תמיכה", translateHebrewCopy("Support"))
        assertEquals("מדיניות פרטיות", translateHebrewCopy("Privacy Policy"))
        assertEquals("הכרטיסים שלי", translateHebrewCopy("My Tickets"))
    }

    @Test
    fun translatesDynamicAccountAndCountdownCopy() {
        assertEquals("3 התראות פעילות", translateHebrewCopy("3 active alerts"))
        assertEquals("25 דקות", translateHebrewCopy("25 min"))
        assertEquals("קהל RT 98%", translateHebrewCopy("RT audience 98%"))
        assertEquals("התחברתם לחשבון user@example.com.", translateHebrewCopy("You are signed in as user@example.com."))
    }

    @Test
    fun translatesCityAndScreeningMetadataFallbacks() {
        assertEquals("ירושלים", translateHebrewCopy("Jerusalem"))
        assertEquals("פתח תקווה", translateHebrewCopy("Petach Tikvah"))
        assertEquals("פרימיום", translateHebrewCopy("Premium"))
        assertEquals("שפת שמע", translateHebrewCopy("Audio language"))
    }

    @Test
    fun resolvesVenueHebrewNamesUsingCinemaIdentityAndCity() {
        val identity = CinemaIdentities.all.first { it.city == "Jerusalem" && it.displayName == "Cinema City Jerusalem" }
        val theater = Theater(
            city = City(name = "Jerusalem"),
            theaterName = "Cinema City Jerusalem",
            hebrewName = "סינמה סיטי ירושלים"
        )

        assertEquals(theater, findTheaterForCinema("Jerusalem", identity.displayName, listOf(theater)))
        assertEquals(null, findTheaterForCinema("Haifa", identity.displayName, listOf(theater)))
    }
}
