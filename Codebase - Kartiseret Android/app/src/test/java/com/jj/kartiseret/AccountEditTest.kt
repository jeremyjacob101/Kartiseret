package com.jj.kartiseret

import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class AccountEditTest {
    @Test fun authoritativeChangesDoNotReloadOtherFamilies() = runBlocking {
        val watch = ComingSoonWatch("1", "Film")
        var state = KartiseretState(watches = listOf(watch))
        suspend fun apply(edit: AccountEdit) = applyAccountEdit(edit, { true }, { error("unexpected read") }) { state = it(state) }
        val rule = DisplayRule("1", "Film")
        val source = LetterboxdSource("s", "url", "list")
        apply(AccountEdit.Alert("1", TicketAlert("1")))
        apply(AccountEdit.Alert("1", TicketAlert("1", deliveryTitle = "new")))
        apply(AccountEdit.Display("1", rule))
        apply(AccountEdit.Source("s", source))
        assertEquals("new", state.ticketAlerts.single().deliveryTitle)
        assertEquals(rule, state.displayRules.single())
        assertEquals(source, state.letterboxdSources.single())
        assertEquals(watch, state.watches.single())
        apply(AccountEdit.Alert("1", null))
        apply(AccountEdit.Display("1", null))
        apply(AccountEdit.Source("s", null))
        apply(AccountEdit.WatchRemoved("1"))
        assertTrue(state.ticketAlerts.isEmpty() && state.watches.isEmpty() && state.displayRules.isEmpty() && state.letterboxdSources.isEmpty())
    }

    @Test fun incompleteWriteReadsOnlyWatchesAndDiscardsDelayedAccountResults() = runBlocking {
        var reads = 0
        var current = true
        var state = KartiseretState()
        val change = AccountEdit.WatchCreated("Saved")
        applyAccountEdit(change, { current }, { reads++; listOf(ComingSoonWatch("1","Film")) }) { state = it(state) }
        assertEquals("1", state.watches.single().tmdbId)
        applyAccountEdit(change, { current }, { reads++; error("offline") }) { state = it(state) }
        assertNotNull(state.accountError)
        assertEquals("Saved", state.accountNotice)
        assertEquals(1, state.watches.size)
        applyAccountEdit(change, { current }, { reads++; current = false; emptyList() }) { fail("stale account") }
        applyAccountEdit(change, { current }, { reads++; emptyList() }) { fail("signed out") }
        assertEquals(3, reads)
    }
}
