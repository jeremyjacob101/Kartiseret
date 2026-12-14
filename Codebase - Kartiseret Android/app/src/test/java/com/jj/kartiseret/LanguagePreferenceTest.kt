package com.jj.kartiseret

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LanguagePreferenceTest {
    @Test fun languageIsOptionalInOlderPreferencesAndRoundTripsWhenSet() {
        val json = KartiseretApi().json
        assertNull(json.decodeFromString<Preferences>("{}").language)
        val saved = Preferences(language = "he")
        assertEquals(saved, json.decodeFromString<Preferences>(json.encodeToString(saved)))
    }

    @Test fun bookingPrefersSelectedLanguageAndFallsBack() {
        val row = Screening("1", "Jerusalem", "2026-12-03", "Cinema", "20:00",
            englishHref = "https://example.test/en", hebrewHref = "https://example.test/he")
        assertEquals(row.hebrewHref, row.bookingLink(hebrew = true))
        assertEquals(row.englishHref, row.bookingLink(hebrew = false))
        assertEquals(row.englishHref, row.copy(hebrewHref = "").bookingLink(hebrew = true))
        assertEquals(row.hebrewHref, row.copy(englishHref = null).bookingLink(hebrew = false))
    }

    @Test fun unusableBookingLinksFallBackOrDisableTheTicket() {
        val row = Screening("1", "Jerusalem", "2026-12-03", "Cinema", "20:00",
            englishHref = "  https://example.test/en ", hebrewHref = "about:blank")
        assertEquals("https://example.test/en", row.bookingLink(hebrew = true))
        assertNull(row.copy(englishHref = "https://user@example.test/en").bookingLink(hebrew = false))
        assertNull(row.copy(englishHref = "/missing").bookingLink(hebrew = false))
    }
}
