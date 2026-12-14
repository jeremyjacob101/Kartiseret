package com.jj.kartiseret

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.*

// Settings endpoints require every filter group, including empty arrays and version 3.
internal val accountJson = Json { encodeDefaults = true; explicitNulls = true; ignoreUnknownKeys = true }

@Serializable
internal data class WatchRequest(val tmdbId: String, val title: String, val releaseYear: Int?, val posterPath: String?)
@Serializable
internal data class WatchResponse(val kind: String, val comingSoonDate: String? = null)

@Serializable(with = AlertOverrideSerializer::class)
data class AlertCriteriaOverride(
    val cities: List<String>? = null,
    val notificationMode: String? = null,
    val filters: Map<String, List<String>>? = null,
    val followsPreferredCity: Boolean = false
) {
    fun resolve(defaults: AlertCriteria, preferredCity: String) = AlertCriteria(
        cities ?: (if (followsPreferredCity) null else defaults.cities) ?: listOf(preferredCity),
        notificationMode ?: defaults.notificationMode,
        AlertFilters(
            filters?.get("showType") ?: defaults.filters.showType,
            filters?.get("screenFormat") ?: defaults.filters.screenFormat,
            filters?.get("screeningTech") ?: defaults.filters.screeningTech,
            filters?.get("dubLanguage") ?: defaults.filters.dubLanguage
        )
    )
}

// Absence inherits the account list, null follows the preferred city, [] pauses alerts.
internal object AlertOverrideSerializer : KSerializer<AlertCriteriaOverride> {
    override val descriptor = JsonObject.serializer().descriptor
    override fun deserialize(decoder: kotlinx.serialization.encoding.Decoder): AlertCriteriaOverride {
        val raw = decoder.decodeSerializableValue(JsonObject.serializer())
        val cities = raw["cities"]
        return AlertCriteriaOverride(
            cities?.takeUnless { it is JsonNull }?.let { accountJson.decodeFromJsonElement<List<String>>(it) },
            raw["notificationMode"]?.jsonPrimitive?.contentOrNull,
            raw["filters"]?.let { accountJson.decodeFromJsonElement<Map<String, List<String>>>(it) },
            cities is JsonNull
        )
    }
    override fun serialize(encoder: kotlinx.serialization.encoding.Encoder, value: AlertCriteriaOverride) {
        encoder.encodeSerializableValue(JsonObject.serializer(), buildJsonObject {
            if (value.followsPreferredCity) put("cities", JsonNull)
            else value.cities?.let { put("cities", accountJson.encodeToJsonElement(it)) }
            value.notificationMode?.let { put("notificationMode", it) }
            value.filters?.let { put("filters", accountJson.encodeToJsonElement(it)) }
        })
    }
}

internal fun AlertFilters.groups() = mapOf("showType" to showType, "screenFormat" to screenFormat,
    "screeningTech" to screeningTech, "dubLanguage" to dubLanguage)

internal fun TicketAlert.sent(defaults: AlertCriteria, preferredCity: String): Boolean {
    val criteria = criteriaOverrides.resolve(defaults, preferredCity)
    return if (criteria.notificationMode == "first_per_city") {
        !criteria.cities.isNullOrEmpty() && completedCities.containsAll(criteria.cities)
    } else notifiedAt != null || completedCities.isNotEmpty()
}

internal fun Movie.displayed(rules: List<DisplayRule>): Movie? {
    val rule = rules.firstOrNull { it.tmdbId == tmdbId } ?: return this
    if (rule.treatment == "remove") return null
    return copy(imageSrc = "", imageSrcSet = null, hebrewPosterSrc = null,
        backdropSrc = backdropSrc.takeUnless { rule.hideBackdrop },
        backdropSrcSet = backdropSrcSet.takeUnless { rule.hideBackdrop })
}

internal suspend fun allDisplayRules(fetch: suspend (String?) -> DisplayRulePage): List<DisplayRule> {
    val seen = mutableSetOf<String>()
    val rules = mutableListOf<DisplayRule>()
    var cursor: String? = null
    do {
        val page = fetch(cursor)
        rules.addAll(page.preferences)
        cursor = page.nextCursor ?: break
        check(cursor.matches(Regex("[1-9][0-9]{0,18}")) && seen.add(cursor))
    } while (true)
    return rules.distinctBy { it.tmdbId }
}

internal suspend fun allAlerts(fetch: suspend (Int) -> TicketAlertPage): List<TicketAlert> {
    val alerts = mutableListOf<TicketAlert>()
    var offset = 0
    while (true) {
        val page = fetch(offset)
        alerts.addAll(page.subscriptions)
        val next = page.nextOffset ?: break
        check(next > offset && next <= 1_000_000)
        offset = next
    }
    return alerts.distinctBy { it.tmdbId }
}

// Apply account artwork choices at the UI boundary. Keep the source catalog intact for restoring a rule.
internal fun KartiseretState.withDisplayRules(): KartiseretState {
    if (displayRules.isEmpty()) return this
    fun display(movie: Movie) = movie.displayed(displayRules)
    return copy(
        nowPlaying = nowPlaying.mapNotNull(::display), comingSoon = comingSoon.mapNotNull(::display),
        scheduleMovies = scheduleMovies.mapNotNull(::display),
        searchResults = searchResults.filterNot { result -> displayRules.any { it.tmdbId == result.tmdbId } },
        cinemaPage = cinemaPage?.let { page -> page.copy(screenings = page.screenings.mapNotNull { row ->
            display(row.movie)?.let { row.copy(movie = it) }
        }) }
    )
}
