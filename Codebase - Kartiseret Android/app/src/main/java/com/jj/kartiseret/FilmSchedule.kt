package com.jj.kartiseret

import java.time.LocalDate
import kotlinx.serialization.Serializable

@Serializable internal data class ShareRequest(
    val movieCode: String, val tmdbId: String, val city: String, val date: String,
    val filterMask: Int, val excludedCinemaIds: List<String>
)
@Serializable internal data class ShareResponse(val path: String)

internal data class FilmSelection(val city: String, val date: LocalDate, val preferences: ShowtimePreferences) {
    fun shareRequest(movie: Movie): ShareRequest? {
        val code = movie.movieCode?.takeIf { it.matches(Regex("[A-Za-z0-9]{3}")) } ?: return null
        return ShareRequest(code, movie.tmdbId, city, date.toString(),
            MovieShareCodec.filterMask(preferences.screeningFilters.unchecked),
            preferences.excludedCinemaIds.filter { CinemaIdentities.byId(it) != null }.distinct().sorted())
    }
}

internal fun IncomingRoute.Movie.selection(): FilmSelection? {
    val filters = filterMask?.let(MovieShareCodec::uncheckedFromFilterMask) ?: return null
    val day = date ?: return null
    return FilmSelection(city ?: return null, day, ShowtimePreferences(FilterState(unchecked = filters), excludedCinemaIds))
}

internal fun publicShareUrl(path: String, hebrew: Boolean): String {
    require(path.matches(Regex("/[a-z0-9]{8}")))
    return "https://${BuildConfig.APP_LINK_HOST}" + (if (hebrew) "/he" else "") + path
}

// The ticket-availability endpoint deliberately omits the movie ID from each row.
@Serializable internal data class Availability(val showtimes: List<AvailableTime>) {
    fun forMovie(id: String) = showtimes.map {
        Screening(id, it.screeningCity, it.dateOfShowing, it.cinema, it.showtime, it.englishHref,
            it.hebrewHref, it.screeningTech, it.screeningType, it.dubLanguage)
    }
}
@Serializable internal data class AvailableTime(
    val screeningCity: String, val dateOfShowing: String, val cinema: String, val showtime: String,
    val englishHref: String? = null, val hebrewHref: String? = null, val screeningTech: String = "",
    val screeningType: String = "", val dubLanguage: String? = null
)

internal fun alternatives(
    available: List<Screening>, selection: FilmSelection, neighbors: List<String>, today: LocalDate
): List<Pair<String, LocalDate>> {
    return rankedAlternatives(availableDates(available, selection, today), selection, neighbors)
}

internal fun availableDates(available: List<Screening>, selection: FilmSelection, today: LocalDate) =
    available.filter { matchesRowPreferences(it, selection.preferences) }
        .groupBy(Screening::screeningCity).mapValues { (_, rows) ->
            rows.mapNotNull { runCatching { LocalDate.parse(it.dateOfShowing) }.getOrNull() }
                .filter { it in today..today.plusDays(179) }.sorted()
        }

internal fun rankedAlternatives(
    dates: Map<String,List<LocalDate>>, selection: FilmSelection, neighbors: List<String>
): List<Pair<String, LocalDate>> {
    val next = dates[selection.city]?.firstOrNull { it > selection.date }
    val nearby = neighbors.distinct().filter { it != selection.city && !dates[it].isNullOrEmpty() }
    val cities = nearby.ifEmpty { dates.keys.filter { it != selection.city && it in ALL_CITIES } }
    return listOfNotNull(next?.let { selection.city to it }) + cities.mapNotNull { city ->
        val days = dates[city].orEmpty()
        (days.firstOrNull { it == selection.date } ?: days.firstOrNull())?.let { city to it }
    }.sortedWith(compareBy({ it.second != selection.date }, { it.second })).take(5)
}

internal fun AlertCriteria.matches(row: Screening, preferredCity: String) =
    row.screeningCity in (cities ?: listOf(preferredCity)) && row.bookingLink(false) != null &&
        matchesFilters(row, FilterState(unchecked = filters.toFilterGroups()), alert = true)

internal fun AlertCriteria.coveredBy(rows: List<Screening>, preferredCity: String): Boolean {
    val covered = rows.filter { matches(it, preferredCity) }.map { it.screeningCity }.toSet()
    val required = cities ?: listOf(preferredCity)
    return covered.isNotEmpty() && (notificationMode != "first_per_city" || covered.containsAll(required))
}
