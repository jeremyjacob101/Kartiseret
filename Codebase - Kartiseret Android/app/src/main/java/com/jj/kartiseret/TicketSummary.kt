package com.jj.kartiseret

import java.time.LocalDate
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

internal data class TicketLookup(val id: String, val today: LocalDate, val criteria: AlertCriteria) {
    fun body() = Json.encodeToString(StatusRequest.serializer(), StatusRequest(id, today.toString(), criteria.wire(), "status", "android"))
    fun legacy(rows: List<Screening>): MovieAvailability {
        val covered = criteria.coveredBy(rows, DEFAULT_LOCATION)
        val first = if (covered) rows.filter { criteria.matches(it, DEFAULT_LOCATION) }
            .minWithOrNull(compareBy({ it.dateOfShowing }, { KartiseretApi.sortShowtime(it.showtime) })) else null
        return MovieAvailability(covered, first?.let { TicketDay(it.screeningCity, it.dateOfShowing) }, first?.showtime)
    }
}

@Serializable private data class StatusRequest(
    val tmdbId: String, val fromDate: String, val alert: DiscoveryAlert,
    val kind: String, val client: String
)

// Keep required fields (including explicit empty cities) and omit only optional defaults.
@Serializable private data class DiscoveryAlert(
    val cities: List<String>, val notificationMode: String, val filters: AlertFilters
)
private fun AlertCriteria.wire() = DiscoveryAlert(requireNotNull(cities), notificationMode, filters)

@Serializable internal data class DayPreferences(
    val filters: FilterGroups = FilterGroups(), val excludedCinemaIds: List<String> = emptyList()
)

@Serializable private data class DayBody(
    val tmdbId: String, val fromDate: String, val city: String, val date: String, val kind: String,
    val commercialOnly: Boolean = false, val ifEmpty: DayPreferences? = null
)

internal data class DayRequest(
    val tmdbId: String, val fromDate: String, val city: String, val date: String,
    val commercialOnly: Boolean = false, val ifEmpty: DayPreferences? = null
) {
    fun choices() = ifEmpty?.let { ChoicesRequest(tmdbId, fromDate, city, date, it.filters, it.excludedCinemaIds) }
    fun body() = Json.encodeToString(DayBody.serializer(),
        DayBody(tmdbId, fromDate, city, date, "schedule", commercialOnly, ifEmpty))
}
@Serializable internal data class ChoicesRequest(
    val tmdbId: String, val fromDate: String, val city: String, val date: String,
    val filters: FilterGroups, val excludedCinemaIds: List<String>,
    val kind: String = "alternatives", val client: String = "android"
)
@Serializable private data class MatchesBody(
    val tmdbId: String, val fromDate: String, val cities: List<String>, val kind: String,
    val filters: AlertFilters = AlertFilters(), val offset: Int = 0, val batch: Int? = null
)

internal data class MatchesRequest(
    val tmdbId: String, val fromDate: String, val alert: AlertCriteria, val offset: Int,
    val loaded: Int = 0
) {
    init { require(loaded in 0..offset) }

    // Rejected candidates advance offset without contributing a visible row.
    val size get() = when {
        offset == 0 -> 50
        loaded >= 500 -> 500
        loaded >= 250 -> 250
        else -> 200
    }
    fun body() = Json.encodeToString(MatchesBody.serializer(),
        MatchesBody(tmdbId, fromDate, requireNotNull(alert.cities), "bookings", alert.filters,
            offset, size.takeIf { it > 200 }))
}
@Serializable internal data class TicketDay(val city: String, val date: String)
@Serializable internal data class TicketTarget(val city: String, val date: String, val showtime: String)

internal data class MovieAvailability(val covered: Boolean, val first: TicketDay?, val firstTime: String? = null)
internal data class MovieDay(val rows: List<Screening>, val supplement: List<Screening> = emptyList(),
    val needsLegacy: Boolean = false, val alternatives: Map<String, List<LocalDate>>? = null)
internal data class MatchingPage(val rows: List<Screening>, val nextOffset: Int?, val revision: String?)

@Serializable internal data class TicketStatus(val version: Int, val targets: List<TicketTarget>) {
    fun forLookup(query: TicketLookup): MovieAvailability {
        val required = requireNotNull(query.criteria.cities)
        val cities = targets.map { it.city }.toSet()
        require(version == 2 && cities.size == targets.size && targets.all {
            it.city in required && LocalDate.parse(it.date) >= query.today && KartiseretApi.minuteOf(it.showtime) != null
        })
        val covered = cities.isNotEmpty() &&
            (query.criteria.notificationMode != "first_per_city" || cities.containsAll(required))
        val first = targets.firstOrNull()?.takeIf { covered }
        return MovieAvailability(covered, first?.let { TicketDay(it.city, it.date) }, first?.showtime)
    }
}

@Serializable internal data class MovieSchedule(
    val version: Int, val showtimes: List<AvailableTime>, val supplement: List<AvailableTime>,
    val alternatives: List<TicketDay>? = null
) {
    fun forRequest(query: DayRequest): MovieDay {
        require(version == 2 && (!query.commercialOnly || showtimes.isEmpty()))
        fun rows(input: List<AvailableTime>, requireLink: Boolean) = Availability(input).forMovie(query.tmdbId).onEach {
            require(it.screeningCity == query.city && it.dateOfShowing == query.date && it.cinema.isNotBlank() &&
                KartiseretApi.minuteOf(it.showtime) != null && (!requireLink || it.bookingLink(false) != null))
        }
        val dates = alternatives?.let {
            require(!query.commercialOnly)
            MovieChoices(version, it).dates(requireNotNull(query.choices()))
        }
        return MovieDay(rows(showtimes, false), rows(supplement, true), alternatives = dates)
    }
}

@Serializable internal data class MovieChoices(val version: Int, val alternatives: List<TicketDay>) {
    fun dates(query: ChoicesRequest): Map<String, List<LocalDate>> {
        val today = LocalDate.parse(query.fromDate)
        val dates = alternatives.associate {
            val date = LocalDate.parse(it.date)
            require(it.city.isNotBlank() && date in today..today.plusDays(179) &&
                (it.city != query.city || it.date > query.date))
            it.city to listOf(date)
        }
        require(version == 2 && dates.size == alternatives.size)
        return dates
    }
}

@Serializable internal data class MatchingTickets(
    val version: Int, val count: Int, val columns: List<List<String?>>, val nextOffset: Int?,
    val prefixes: List<String>? = null
) {
    fun page(request: MatchesRequest, revision: String): MatchingPage {
        require(version == 2 && count in 0..request.size)
        require(nextOffset == null || (nextOffset.toLong() - request.offset >= count && count == request.size))
        require(columns.size == 9 && columns.all { it.size == count || (count > 0 && it.size == 1) })
        require(prefixes == null || (prefixes.size == 2 && prefixes.all {
            it.isEmpty() || (it.length <= 256 && it.endsWith("/") &&
                it.matches(Regex("https?://[^/?#]+/[^?#]*", RegexOption.IGNORE_CASE)))
        }))
        val result = List(count) { row ->
            fun optional(i: Int) = columns[i].let { it[if (it.size == 1) 0 else row] }
            fun field(i: Int) = requireNotNull(optional(i))
            fun link(i: Int) = optional(i)?.let { prefixes?.get(i - 4).orEmpty() + it }
            Screening(request.tmdbId, field(0), field(1), field(2), field(3), link(4), link(5),
                field(6), field(7), optional(8))
        }
        require(result.all { it.screeningCity in request.alert.cities.orEmpty() && it.bookingLink(false) != null &&
            it.cinema.isNotBlank() && LocalDate.parse(it.dateOfShowing) >= LocalDate.parse(request.fromDate) &&
            KartiseretApi.minuteOf(it.showtime) != null })
        return MatchingPage(result, nextOffset, revision)
    }
}

internal fun legacyMatches(rows: List<Screening>, criteria: AlertCriteria) = MatchingPage(
    rows.filter { criteria.matches(it, DEFAULT_LOCATION) && isUpcoming(it) }
        .sortedWith(compareBy(Screening::dateOfShowing, { KartiseretApi.sortShowtime(it.showtime) })),
    null, null
)

internal fun ApiException.isLegacyTicketRoute() =
    (status == 501 && code == "unsupported_version") ||
        (status == 404 && code == "not_found" && message == "The requested API route was not found.")
