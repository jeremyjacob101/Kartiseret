package com.jj.kartiseret

/** The same release-year grouping used by the native iOS catalog and showtimes screens. */
internal enum class ReleaseCategory(val title: String) {
    NEW_RELEASES("New Releases"),
    RE_RELEASES("Re-Releases")
}

internal fun releaseCategory(movie: Movie, currentYear: Int): ReleaseCategory =
    if (movie.year > 0 && movie.year <= currentYear - 3) {
        ReleaseCategory.RE_RELEASES
    } else {
        ReleaseCategory.NEW_RELEASES
    }

internal fun moviesInReleaseCategory(
    movies: Iterable<Movie>,
    category: ReleaseCategory,
    currentYear: Int
): List<Movie> = movies.filter { releaseCategory(it, currentYear) == category }
