package com.jj.kartiseret

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class MovieRatingLogicTest {
    @Test
    fun preservesSourceOrderAndMatchesRottenTomatoesBadges() {
        val movie = Movie("123", "Test", 2026, imdbId = "tt123", rtId = "m/test")
            .copy(imdbRating = 8.0, rtAudienceRating = 90.0, rtAudienceVotes = 499.0,
                rtCriticRating = 75.0, rtCriticVotes = 80.0)
        val badges = movieRatingBadges(movie, listOf("rtAudienceRating", "imdbRating", "rtCriticRating"))

        assertEquals(listOf("RT audience", "IMDb", "RT critics"), badges.map(MovieRatingBadge::shortName))
        assertEquals("Full Popcorn Bucket", badges[0].status)
        assertEquals("Certified Fresh", badges[2].status)
        assertEquals("https://www.imdb.com/title/tt123/", badges[1].destination)
        assertEquals("https://www.rottentomatoes.com/m/test", badges[2].destination)
    }

    @Test
    fun omitsNonFiniteRatingsAndUnsafeExternalDestinations() {
        val movie = Movie("123", "Test", 2026, imdbId = "javascript:alert(1)", rtId = "//evil.example/path")
            .copy(imdbRating = Double.NaN, rtAudienceRating = 91.0, rtAudienceVotes = 700.0)
        val badge = movieRatingBadges(movie, listOf("imdbRating", "rtAudienceRating")).single()

        assertEquals("Verified Hot", badge.status)
        assertNull(badge.destination)
    }
}
