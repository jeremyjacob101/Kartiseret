package com.jj.kartiseret

import java.net.URI
import org.junit.Assert.*
import org.junit.Test

class CinemaRouteTest {
    private fun parse(path: String) = parseIncomingLink(URI("https://${BuildConfig.APP_LINK_HOST}$path"), "Jerusalem")

    @Test fun everyWebCinemaSlugRoundTripsInBothLanguages() {
        CinemaIdentities.all.forEach { cinema ->
            listOf("", "/he").forEach { prefix ->
                assertEquals(IncomingRoute.Cinema(cinema.id), parse(prefix + cinema.path()))
            }
        }
        assertEquals(IncomingRoute.Cinema("smBcm2HtRvQA"), parse("/cinemas/jerusalem-cinematheque"))
        assertNull(parse("/cinemas/unknown"))
    }

    @Test fun structuredSharesPreserveAbsoluteDatesOutsideThePicker() {
        val link = parse("/A7z4Q14men") as IncomingRoute.Movie
        assertEquals("Jerusalem", link.city)
        assertEquals("2027-07-01", link.selection()!!.date.toString())
        assertEquals(0, link.filterMask)
        assertNull(parse("/A7z#no_universal_links"))
        assertNull(parse("/A7z1111111"))
    }

    @Test fun accountTabsUseOnlyKnownDestinations() {
        assertEquals(IncomingRoute.Account("alerts"), parse("/he/user?tab=notifications"))
        assertEquals(IncomingRoute.Account("preferences"), parse("/user?tab=appearance"))
        assertEquals(IncomingRoute.Account("security"), parse("/user?tab=account"))
        assertEquals(IncomingRoute.Tab(AppTab.YOU), parse("/user?tab=delete"))
        assertEquals(IncomingRoute.Tickets, parseResolvedPublicLink("/user?tab=tickets", "Jerusalem"))
    }
}
