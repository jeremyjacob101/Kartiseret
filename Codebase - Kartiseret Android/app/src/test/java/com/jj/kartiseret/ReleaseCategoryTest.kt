package com.jj.kartiseret

import org.junit.Assert.assertEquals
import org.junit.Test

class ReleaseCategoryTest {
    @Test
    fun appliesTheThreeYearBoundaryAndKeepsUnknownYearsAsNew() {
        assertEquals(ReleaseCategory.RE_RELEASES, releaseCategory(Movie("1", "Old", 2023), 2026))
        assertEquals(ReleaseCategory.NEW_RELEASES, releaseCategory(Movie("2", "Recent", 2024), 2026))
        assertEquals(ReleaseCategory.NEW_RELEASES, releaseCategory(Movie("3", "Unknown", 0), 2026))
    }

    @Test
    fun filtersMoviesWithoutChangingTheirOrder() {
        val movies = listOf(Movie("1", "New", 2026), Movie("2", "Old", 2020), Movie("3", "Unknown", 0))
        assertEquals(listOf("1", "3"), moviesInReleaseCategory(movies, ReleaseCategory.NEW_RELEASES, 2026).map(Movie::tmdbId))
        assertEquals(listOf("2"), moviesInReleaseCategory(movies, ReleaseCategory.RE_RELEASES, 2026).map(Movie::tmdbId))
    }
}
