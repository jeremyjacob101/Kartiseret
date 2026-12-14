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

    @Test fun standardFormatsStayQuietAndSpecialFormatsStayWithTheirTicket() {
        assertEquals(null, technologyBadge("2D"))
        assertEquals(null, technologyBadge(" 2d / Regular "))
        assertEquals("IMAX", technologyBadge("2D IMAX"))
        assertEquals("3D + InfVis", technologyBadge("3D + Infinity Vision"))
        val standard = screening.copy(screeningTech = "2D", screeningType = " Regular ", dubLanguage = "Original")
        assertEquals("18:30", standard.displayTime())
        assertEquals(false, standard.hasSpecialType())
        assertEquals("Tickets at Cinema City, 18:30", showtimeTicketAccessibilityLabel(standard, "Cinema City", isBookable = true, hebrew = false))
    }

    @Test fun venueColorsUseTheOriginalNameAndChainAliases() {
        assertEquals(CinemaColors.City, screening.cinemaColors())
        assertEquals(CinemaColors.Planet, screening.copy(cinema = "Yes Planet").cinemaColors())
        assertEquals(CinemaColors.Cinematheque, screening.copy(cinema = "Cinémathèque").cinemaColors())
        assertEquals(CinemaColors.Lev, screening.copy(cinema = "Lev Cinema").cinemaColors())
        assertEquals(CinemaColors.Other, screening.copy(cinema = "Independent").cinemaColors())
    }
}
