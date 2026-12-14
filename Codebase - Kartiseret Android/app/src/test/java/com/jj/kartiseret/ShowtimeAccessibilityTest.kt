package com.jj.kartiseret

import org.junit.Assert.assertEquals
import org.junit.Test

class ShowtimeAccessibilityTest {
    private val screening = Screening(
        tmdbId = "123", screeningCity = "Jerusalem", dateOfShowing = "2026-12-03",
        cinema = "Cinema City Jerusalem", showtime = "18:30:00", screeningTech = "2D IMAX",
        screeningType = "VIP", dubLanguage = "Hebrew"
    )

    @Test
    fun includesLocalizedMovieCinemaTimeAndScreeningBadgesInEnglish() {
        assertEquals(
            "Tickets for Dune at Cinema City Jerusalem, 18:30, IMAX, VIP, Hebrew Dub",
            showtimeTicketAccessibilityLabel(screening, "Cinema City Jerusalem", "Dune", true, false)
        )
    }

    @Test
    fun includesLocalizedMovieCinemaTimeAndScreeningBadgesInHebrew() {
        assertEquals(
            "כרטיסים לסרט חולית ב־סינמה סיטי ירושלים, 18:30, IMAX, VIP, דיבוב בעברית",
            showtimeTicketAccessibilityLabel(screening, "סינמה סיטי ירושלים", "חולית", true, true)
        )
    }

    @Test
    fun describesUnbookableScreeningsWithoutClaimingTicketsAreAvailable() {
        assertEquals(
            "הקרנה ב־סינמטק ירושלים, 18:30, IMAX, VIP, דיבוב בעברית",
            showtimeTicketAccessibilityLabel(screening, "סינמטק ירושלים", isBookable = false, hebrew = true)
        )
    }
}
