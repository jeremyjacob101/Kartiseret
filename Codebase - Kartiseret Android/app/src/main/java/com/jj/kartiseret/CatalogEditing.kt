package com.jj.kartiseret

import java.time.LocalDate
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*

@Serializable
data class Alternative(
    val tmdbId: String, val title: String, val year: Int? = null, val posterUrl: String? = null
)

internal data class CatalogEdit(val path: String, val method: String, val body: String? = null)

internal fun correction(
    movie: Movie, soon: Boolean, manual: String, alternative: Alternative?
): CatalogEdit? {
    val id = manual.trim().ifEmpty { alternative?.tmdbId.orEmpty() }
    if (!id.matches(Regex("[1-9][0-9]{0,9}")) || id.toIntOrNull() == null || id == movie.tmdbId) return null
    val option = alternative?.takeIf { it.tmdbId == id }
    return CatalogEdit("movie-corrections", "POST", buildJsonObject {
        put("mode", if (soon) "comingSoon" else "nowPlaying")
        put("currentTmdbId", movie.tmdbId)
        put("selectedTmdbId", id)
        put("isManualEntry", manual.isNotBlank())
        option?.let {
            put("selectedTitle", it.title)
            it.year?.takeIf { year -> year in 1..9999 }?.let { year -> put("selectedYear", year) }
            it.posterUrl?.let { poster -> put("selectedPosterUrl", poster) }
        }
    }.toString())
}

internal data class FeatureDraft(
    val start: String, val end: String, val priority: String, val enabled: Boolean = true,
    val label: String? = null, val title: String = "", val body: String = "",
    val linkText: String = "", val link: String = "", val promotionId: String? = null
) {
    fun command(movieId: String?): CatalogEdit? {
        val first = runCatching { LocalDate.parse(start) }.getOrNull() ?: return null
        val last = runCatching { LocalDate.parse(end) }.getOrNull() ?: return null
        val rating = priority.toIntOrNull() ?: return null
        if (first > last) return null
        if (movieId != null) {
            if (rating !in 0..10 || label !in listOf(null, "kids", "sci-fi", "marvel")) return null
            return CatalogEdit("homepage-highlights", "POST",
                accountJson.encodeToString(HomepageHighlight(movieId, label, rating, start, end, enabled)))
        }
        if (rating !in -100..100 || title.trim().length !in 1..120 || body.trim().length !in 1..280) return null
        if (link.isBlank() != linkText.isBlank() || linkText.length > 60 || link.length > 2048) return null
        if (link.isNotBlank() && (!(link.startsWith("/") || link.startsWith("https://")) ||
                promotionUrl(link, "https://seret.site") == null)) return null
        val promo = HomepagePromotion(promotionId.orEmpty(), title.trim(), body.trim(), rating,
            linkText.trim().ifBlank { null }, link.trim().ifBlank { null }, start, end, enabled)
        val payload = accountJson.encodeToJsonElement(promo).jsonObject
        return CatalogEdit("homepage-promotions", "POST",
            if (promotionId == null) JsonObject(payload - "id").toString() else payload.toString())
    }

    companion object {
        fun highlight(item: HomepageHighlight?, day: LocalDate) = item?.let {
            FeatureDraft(it.startsOn, it.endsOn, it.priority.coerceIn(0, 10).toString(), it.enabled, it.label)
        } ?: FeatureDraft(day.toString(), day.plusDays(14).toString(), "5")

        fun promotion(item: HomepagePromotion?, day: LocalDate) = item?.let {
            FeatureDraft(it.startsOn, it.endsOn, it.priority.toString(), it.enabled, title = it.title, body = it.body,
                linkText = it.ctaLabel.orEmpty(), link = it.ctaHref.orEmpty(), promotionId = it.id)
        } ?: FeatureDraft(day.toString(), day.plusDays(14).toString(), "0")
    }
}
