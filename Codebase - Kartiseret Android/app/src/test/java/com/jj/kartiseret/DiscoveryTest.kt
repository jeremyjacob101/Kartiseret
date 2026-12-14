package com.jj.kartiseret

import java.time.LocalDate
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class DiscoveryTest {
    private val today = LocalDate.parse("2026-12-01")
    private val movies = (1..8).map {
        Movie("$it", "Film $it", 2026, movieCode = "Ab$it", imageSrc = "image", popularity = it.toDouble())
    }

    @Test fun ranksScheduledFilmsRespectsDatesAndPlacesPromotionAfterFirstSlide() {
        val response = Json.decodeFromString<HomepageFeatured>("""{
            "highlights":[{"tmdbId":"1","priority":0,"label":"kids"},{"tmdbId":"2","endsOn":"2026-11-30"}],
            "promotions":[{"id":"1","title":"Test","body":"Details"},{"id":"2","title":"Old","body":"Details","enabled":false}],
            "ranking":{"asOf":"2026-12-01","ticketedUpcomingIds":["8"]}
        }""")
        val slides = response.slides(movies, emptyList(), today)
        assertEquals(7, slides.size)
        assertTrue(slides[1] is FeaturedSlide.Promotion)
        assertEquals(listOf("8","7","6","5","4","1"), slides.filterIsInstance<FeaturedSlide.Film>().map { it.movie.tmdbId })
    }

    @Test fun upcomingFilmsNeedArtworkAndRespectTheSixMonthWindow() {
        val data = HomepageFeatured(ranking = FeaturedMetadata(ticketedUpcomingIds = listOf("1")))
        val films = listOf(movies[0].copy(releaseDate = "2026-12-18"), movies[1].copy(imageSrc = ""),
            movies[2].copy(releaseDate = "2028-01-01"))
        assertTrue((data.slides(emptyList(), films, today).single() as FeaturedSlide.Film).onSale)
    }

    @Test fun searchRanksBilingualMatchesIgnoresAccentsAndKeepsCatalogCopy() {
        val cafe = movies[0].copy(title = "Café", hebrewTitle = "קולנוע")
        val other = movies[1].copy(title = "My Cafe")
        val input = listOf(other, cafe, cafe.copy(imageSrc = ""))
        assertEquals(listOf(cafe, other), rankedSearch(input, "  cafe "))
        assertEquals(cafe, rankedSearch(input, "קולנוע").single())
        assertEquals(cafe, rankedSearch(input, "cafe  2026").first())
    }

    @Test fun promotionsOnlyUseHttpsDestinations() {
        val base = "https://seret.site"
        assertEquals("$base/movies", promotionUrl("/movies", base))
        listOf("//evil.example", "javascript:alert(1)", "https://user@example.org", "/\\example.org").forEach {
            assertNull(promotionUrl(it, base))
        }
    }
}
