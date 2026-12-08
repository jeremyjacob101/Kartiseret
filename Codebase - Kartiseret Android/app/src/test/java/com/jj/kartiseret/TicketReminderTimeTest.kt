package com.jj.kartiseret

import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TicketReminderTimeTest {
    @Test
    fun subtractsFifteenMinutesUsingTheJerusalemTimeZoneAcrossMidnight() {
        val reminder = TicketReminderTimes.reminderAtMillis("2027-01-15", "00:10")

        assertEquals(Instant.parse("2027-01-14T21:55:00Z").toEpochMilli(), reminder)
    }

    @Test
    fun accountsForJerusalemSummerTime() {
        val reminder = TicketReminderTimes.reminderAtMillis("2026-06-10", "12:30")

        assertEquals(Instant.parse("2026-06-10T09:15:00Z").toEpochMilli(), reminder)
    }

    @Test
    fun rejectsInvalidDatesAndTimesInsteadOfSchedulingAtAnUnexpectedInstant() {
        assertNull(TicketReminderTimes.reminderAtMillis("2026-02-29", "12:00"))
        assertNull(TicketReminderTimes.reminderAtMillis("2026-06-10", "24:00"))
        assertNull(TicketReminderTimes.reminderAtMillis("2026-06-10", "not-a-time"))
        assertNull(TicketReminderTimes.reminderAtMillis("2026-06-10", "12:00 extra"))
    }
}
