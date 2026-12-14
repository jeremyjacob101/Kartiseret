package com.jj.kartiseret

import java.net.URI
import java.text.Normalizer
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import kotlin.math.pow

internal sealed interface FeaturedSlide {
    data class Film(val movie: Movie, val label: String?, val onSale: Boolean) : FeaturedSlide
    data class Promotion(val promotion: HomepagePromotion) : FeaturedSlide
}

private data class Candidate(val film: FeaturedSlide.Film, val score: Double, val scheduled: Boolean)

// Keep the same release windows, popularity curve and editorial slots as iOS.
internal fun HomepageFeatured.slides(
    nowPlaying: List<Movie>, comingSoon: List<Movie>, today: LocalDate
): List<FeaturedSlide> {
    val date = runCatching { LocalDate.parse(ranking.asOf) }.getOrDefault(today)
    val asOf = date.toString()
    val now = nowPlaying.associateBy(Movie::tmdbId)
    val soon = comingSoon.associateBy(Movie::tmdbId)
    val scheduled = highlights.filter { it.enabled && asOf in it.startsOn..it.endsOn }.associateBy { it.tmdbId }
    val ticketed = ranking.ticketedUpcomingIds.toSet()
    val candidates = (now.keys + soon.keys).mapNotNull { id ->
        val release = soon[id]?.releaseDate ?: ranking.localReleaseDates[id] ?: now[id]?.releaseDate
        val days = release?.let { runCatching { ChronoUnit.DAYS.between(date, LocalDate.parse(it)) }.getOrNull() }
        if ((days ?: 0) > 180 || (id !in now && (days ?: 0) < 0)) return@mapNotNull null
        val playing = id in now && (days ?: 0) <= 0
        val choices = if (playing) listOf(now[id], soon[id]) else listOf(soon[id], now[id])
        val movie = choices.filterNotNull().firstOrNull {
            !it.movieCode.isNullOrBlank() && (it.imageSrc.isNotBlank() || !it.backdropSrc.isNullOrBlank())
        } ?: return@mapNotNull null
        val highlight = scheduled[id]
        val onSale = playing || id in ticketed
        val proximity = days?.let { 2.0.pow(-it / 30.0) } ?: 0.0
        val weight = when {
            playing -> 0.8 + (days?.let { 0.2 * 2.0.pow(it / 21.0) } ?: 0.0)
            onSale -> 0.52 + 0.38 * proximity
            else -> 0.25 + 0.35 * proximity
        }
        val popularity = movie.popularity.coerceAtLeast(0.0)
        val score = ((highlight?.priority ?: 5).coerceIn(0, 10) + 2 * popularity / (popularity + 30)) * weight
        Candidate(FeaturedSlide.Film(movie, highlight?.label, onSale), score, highlight != null)
    }.sortedWith(compareByDescending<Candidate> { it.score }.thenBy { it.film.movie.tmdbId.toLongOrNull() })
    val chosen = candidates.sortedByDescending { it.scheduled }.take(6).toSet()
    val slides = candidates.filter { it in chosen }.mapTo(mutableListOf<FeaturedSlide>()) { it.film }
    promotions.filter { it.enabled && asOf in it.startsOn..it.endsOn }.maxByOrNull { it.priority }
        ?.let { slides.add(minOf(1, slides.size), FeaturedSlide.Promotion(it)) }
    return slides
}

internal fun promotionUrl(href: String?, base: String): String? {
    if (href.isNullOrBlank() || href.startsWith("//") || '\\' in href) return null
    val uri = runCatching { URI(base).resolve(href) }.getOrNull() ?: return null
    return uri.takeIf { it.scheme == "https" && it.host != null && it.userInfo == null }?.toASCIIString()
}

private val accents = Regex("\\p{M}+")
private val spaces = Regex("\\s+")
private fun normalized(value: String) = Normalizer.normalize(value, Normalizer.Form.NFD)
    .replace(accents, "").lowercase().trim().replace(spaces, " ")

internal fun rankedSearch(movies: List<Movie>, value: String, limit: Int = 20): List<Movie> {
    val query = normalized(value)
    if (query.isEmpty()) return emptyList()
    return movies.distinctBy(Movie::tmdbId).mapNotNull { movie ->
        val score = listOfNotNull(movie.title, movie.hebrewTitle).maxOf { raw ->
            val title = normalized(raw)
            when {
                title == query -> 500
                title.startsWith(query) -> 400
                title.contains(" $query") -> 320
                title.contains(query) -> 240
                movie.year.toString() == query -> 180
                "$title ${movie.year}".contains(query) -> 120
                else -> 0
            }
        }
        if (score == 0) null else movie to score
    }.sortedWith(compareByDescending<Pair<Movie, Int>> { it.second }
        .thenByDescending { it.first.year }.thenBy { it.first.title.lowercase() })
        .take(limit).map { it.first }
}
