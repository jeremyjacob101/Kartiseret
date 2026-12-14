package com.jj.kartiseret

import java.time.LocalDate
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class FilmScheduleTest {
    private val day = LocalDate.parse("2026-12-15")
    private val prefs = ShowtimePreferences(FilterState(unchecked = FilterGroups(dubLanguage = listOf("French"))),
        listOf("smBcm2HtRvQA", "unknown", "smBcm2HtRvQA"))
    private val selection = FilmSelection("Jerusalem", day, prefs)
    private val time = Screening("42", "Jerusalem", day.toString(), "Cinema City", "17:00", "https://example.com")

    @Test fun sharePinsMovieAndRetainsOnlyKnownVenues() {
        val request = selection.shareRequest(Movie("42", "Test", 2026, movieCode = "Ab1"))!!
        assertEquals("42", request.tmdbId)
        assertEquals(listOf("smBcm2HtRvQA"), request.excludedCinemaIds)
        assertEquals(1 shl 13, request.filterMask)
        val route = IncomingRoute.Movie("Ab1", request.city, day, request.filterMask, request.excludedCinemaIds)
        assertEquals(selection.copy(preferences = prefs.copy(excludedCinemaIds = request.excludedCinemaIds)), route.selection(day))
        assertNull(IncomingRoute.Movie("Ab1").selection(day))
        assertTrue(publicShareUrl("/a1b2c3d4", true).endsWith("/he/a1b2c3d4"))
        assertTrue(runCatching { publicShareUrl("//example.org", false) }.isFailure)
    }

    @Test fun availabilityRestoresIdAndUsesPreferredCityAndPerCityCoverage() {
        val response = Json.decodeFromString<Availability>("""{"showtimes":[{
            "screeningCity":"Jerusalem","dateOfShowing":"2026-12-15","cinema":"Cinema City",
            "showtime":"17:00","englishHref":"https://example.com"}]}""")
        val rows = response.forMovie("42")
        assertEquals(time, rows.single())
        val criteria = AlertCriteria()
        assertTrue(criteria.coveredBy(rows, "Jerusalem"))
        assertFalse(criteria.coveredBy(rows, "Haifa"))
        val both = AlertCriteria(listOf("Jerusalem", "Haifa"), "first_per_city")
        assertFalse(both.coveredBy(rows, "Jerusalem"))
        assertTrue(both.coveredBy(rows + time.copy(screeningCity = "Haifa"), "Jerusalem"))
        assertFalse(criteria.matches(time.copy(englishHref = null), "Jerusalem"))
    }

    @Test fun nearbyPrefersSelectedDayAndHonorsFiltersAndThe180DayWindow() {
        val tomorrow = day.plusDays(1)
        val rows = listOf(time.copy(dateOfShowing = tomorrow.toString()), time.copy(screeningCity = "Ashdod"),
            time.copy(screeningCity = "Modiin", dateOfShowing = tomorrow.toString()), time.copy(screeningCity = "Modiin"),
            time.copy(screeningCity = "Haifa", dubLanguage = "French"),
            time.copy(screeningCity = "Beer Sheva", dateOfShowing = day.plusDays(180).toString()))
        assertEquals(listOf("Jerusalem" to tomorrow, "Modiin" to day),
            alternatives(rows, selection, listOf("Modiin", "Haifa", "Beer Sheva"), day))
    }

    @Test fun cityAndFormatFilteringMatchSharedContract() {
        assertFalse(matchesRowPreferences(time.copy(cinema = "Jerusalem Cinematheque"), prefs))
        assertFalse(matchesRowPreferences(time.copy(dubLanguage = "French"), prefs))
        assertTrue(matchesRowPreferences(time.copy(screeningTech = "3D + Infinity Vision"), prefs))
        assertFalse(matchesFilters(time.copy(screeningTech = "3D + Infinity Vision"),
            FilterState(unchecked = FilterGroups(screeningTech = listOf("Infinity Vision")))))
    }
}
