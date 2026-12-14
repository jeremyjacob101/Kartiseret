package com.jj.kartiseret

import java.net.URI
import java.net.URLDecoder
import org.junit.Assert.assertEquals
import org.junit.Test

class GoogleMapsLinksTest {
    @Test fun citySearchEncodesTheEntireQueryAndNeedsNoApiKey() {
        for (city in listOf("Tel Aviv", "מודיעין", "A&B #2")) {
            val url = URI(cityCinemaMapUrl(city))
            assertEquals("https", url.scheme)
            assertEquals("www.google.com", url.host)
            assertEquals("/maps/search/", url.path)
            val parameters = url.rawQuery.split("&")
            assertEquals(2, parameters.size)
            assertEquals("api=1", parameters.first())
            assertEquals("query=cinemas in $city, Israel", URLDecoder.decode(parameters.last(), "UTF-8"))
        }
    }

    private val cinema = CinemaPage(
        id = "test", displayName = "Cinema", city = "Jerusalem", address = "Example",
        mapUrl = "", latitude = 31.7683, longitude = 35.2137
    )

    @Test fun cinemaKeepsTheCatalogsGoogleMapsListing() {
        for (link in listOf("https://maps.app.goo.gl/abc", "https://www.google.com/maps/search/?api=1&query=Cinema")) {
            assertEquals(link, cinema.copy(mapUrl = link).googleMapsUrl())
        }
    }

    @Test fun missingOrUnexpectedLinksFallBackToTheVenuesCoordinates() {
        for (link in listOf("", "https://maps.app.goo.gl.example.org/abc", "https://example.org/")) {
            assertEquals(
                "https://www.google.com/maps/search/?api=1&query=31.7683%2C35.2137",
                cinema.copy(mapUrl = link).googleMapsUrl()
            )
        }
    }
}
