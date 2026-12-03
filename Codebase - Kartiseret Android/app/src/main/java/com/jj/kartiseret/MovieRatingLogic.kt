package com.jj.kartiseret

import java.net.URI
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.Locale
import kotlin.math.roundToInt

internal data class MovieRatingBadge(
    val source: String,
    val shortName: String,
    val value: String,
    val status: String? = null,
    val accessibilityLabel: String,
    val destination: String?
)

/** Rating thresholds, source order, and link safety mirror the iOS MovieRatingLogic. */
internal fun movieRatingBadges(movie: Movie, sources: Iterable<String>): List<MovieRatingBadge> =
    sources.mapNotNull { source ->
        when (source) {
            "imdbRating" -> movie.imdbRating?.takeIf(Double::isFinite)?.let { rating ->
                val value = String.format(Locale.US, "%.1f", rating)
                MovieRatingBadge(source, "IMDb", value, accessibilityLabel = "IMDb rating $value",
                    destination = ratingUrl(movie.imdbId, "https://www.imdb.com/title", trailingSlash = true))
            }
            "rtAudienceRating" -> movie.rtAudienceRating?.takeIf(Double::isFinite)?.let { rating ->
                val value = "${rating.roundToInt()}%"
                val status = when {
                    rating >= 90 && (movie.rtAudienceVotes ?: 0.0) >= 500 -> "Verified Hot"
                    rating >= 60 -> "Full Popcorn Bucket"
                    else -> "Spilled Popcorn Bucket"
                }
                MovieRatingBadge(source, "RT audience", value, status,
                    "Rotten Tomatoes audience rating $value, $status",
                    ratingUrl(movie.rtId, "https://www.rottentomatoes.com"))
            }
            "rtCriticRating" -> movie.rtCriticRating?.takeIf(Double::isFinite)?.let { rating ->
                val value = "${rating.roundToInt()}%"
                val status = when {
                    rating >= 75 && (movie.rtCriticVotes ?: 0.0) >= 80 -> "Certified Fresh"
                    rating >= 60 -> "Fresh"
                    else -> "Rotten"
                }
                MovieRatingBadge(source, "RT critics", value, status,
                    "Rotten Tomatoes critics rating $value, $status",
                    ratingUrl(movie.rtId, "https://www.rottentomatoes.com"))
            }
            "lbRating" -> movie.lbRating?.takeIf(Double::isFinite)?.let { rating ->
                val value = String.format(Locale.US, "%.1f", rating)
                MovieRatingBadge(source, "Letterboxd", value, accessibilityLabel = "Letterboxd rating $value",
                    destination = ratingUrl(movie.lbId, "https://letterboxd.com", trailingSlash = true))
            }
            "tmdbRating" -> movie.tmdbRating?.takeIf(Double::isFinite)?.let { rating ->
                val value = String.format(Locale.US, "%.1f", rating)
                MovieRatingBadge(source, "TMDb", value, accessibilityLabel = "TMDb rating $value",
                    destination = movie.tmdbId.takeIf { it.matches(Regex("\\d+")) }
                        ?.let { "https://www.themoviedb.org/movie/$it" })
            }
            else -> null
        }
    }

private fun ratingUrl(identifier: String?, baseUrl: String, trailingSlash: Boolean = false): String? {
    val value = identifier?.trim()?.takeIf(String::isNotEmpty) ?: return null
    val parsed = runCatching { URI(value) }.getOrNull() ?: return null
    if (parsed.rawAuthority != null && !parsed.isAbsolute) return null
    if (parsed.isAbsolute) {
        val scheme = parsed.scheme?.lowercase(Locale.ROOT)
        return value.takeIf { scheme in setOf("https", "http") && !parsed.host.isNullOrBlank() && parsed.rawUserInfo == null }
    }
    val path = value.trim('/')
    val segments = path.split('/')
    if (path.isEmpty() || segments.any { it.isEmpty() || it == "." || it == ".." } ||
        path.any { it.isWhitespace() || it == '\\' || it == '?' || it == '#' }) return null
    val encoded = segments.joinToString("/") {
        URLEncoder.encode(it, StandardCharsets.UTF_8.name()).replace("+", "%20")
    }
    return "$baseUrl/$encoded${if (trailingSlash) "/" else ""}"
}
