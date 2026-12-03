package com.jj.kartiseret

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class GiveawayDeadlineTest {
    @Test
    fun formatsTheServerDeadlineInIsraeliTime() {
        val deadline = "2026-12-05T17:30:00.000Z"

        assertEquals("5 December 2026, 19:30", formatGiveawayDeadline(deadline, hebrew = false))
        assertEquals(1796491800000L, giveawayDeadlineMillis(deadline))
        assertEquals(true, formatGiveawayDeadline(deadline, hebrew = true)?.contains("19:30"))
    }

    @Test
    fun malformedOrMissingDeadlineCannotEnableTheGiveaway() {
        assertNull(giveawayDeadlineMillis(null))
        assertNull(giveawayDeadlineMillis("not-a-date"))
        assertNull(formatGiveawayDeadline(null, hebrew = false))
        assertNull(formatGiveawayDeadline("not-a-date", hebrew = true))
    }
}
