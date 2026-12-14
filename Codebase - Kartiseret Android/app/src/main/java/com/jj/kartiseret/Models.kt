package com.jj.kartiseret

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable data class PublicRouteResolution(val renderPath: String)
@Serializable data class GiveawayCampaign(
    val status: String,
    val endsAt: String? = null,
    val announcementEnabled: Boolean = false
)
@Serializable data class Envelope<T>(val data: T? = null, val error: ApiError? = null)
@Serializable data class ApiError(val code: String = "", val message: String = "")
@Serializable data class Catalog(val mode: String = "", val movies: List<Movie> = emptyList(), val movieCodesStatus: String = "")
@Serializable data class Movie(
    val tmdbId: String, val title: String, val year: Int, val releaseDate: String? = null,
    val genres: List<String> = emptyList(), val runtime: Int = 0, val movieCode: String? = null,
    val imageSrc: String = "", val imageSrcSet: String? = null, val backdropSrc: String? = null,
    val backdropSrcSet: String? = null, val trailerKey: String? = null, val imdbId: String? = null, val rtId: String? = null,
    val imdbRating: Double? = null, val rtAudienceRating: Double? = null, val rtAudienceVotes: Double? = null,
    val rtCriticRating: Double? = null, val rtCriticVotes: Double? = null, val lbId: String? = null,
    val lbRating: Double? = null, val lbVotes: Double? = null, val tmdbRating: Double? = null,
    val tmdbVotes: Double? = null, val runtimeMinutes: Int? = null, val publicRouteCode: String? = null,
    val hebrewTitle: String? = null, val hebrewPosterSrc: String? = null, val popularity: Double = 0.0,
    val noCurrentShowtimes: Boolean = false, val altOptions: List<Alternative> = emptyList()
)
@Serializable data class City(val name: String, val hebrewName: String? = null, val altSpellings: List<String> = emptyList(), val latitude: Double? = null, val longitude: Double? = null, val neighboringCities: List<String> = emptyList())
@Serializable data class Theater(val city: City? = null, val chain: String = "", val address: String = "", val hebrewAddress: String? = null, val theaterName: String = "", val hebrewName: String? = null, val location: String = "", val lat: Double? = null, val lng: Double? = null)
@Serializable data class Theaters(val cities: List<City> = emptyList(), val theaters: List<Theater> = emptyList())
@Serializable data class Screening(val tmdbId: String, val screeningCity: String, val dateOfShowing: String, val cinema: String, val showtime: String, val englishHref: String? = null, val hebrewHref: String? = null, val screeningTech: String = "", val screeningType: String = "", val dubLanguage: String? = null)
@Serializable data class Showtimes(val showtimes: List<Screening> = emptyList())
@Serializable data class CinemathequeData(val movies: List<Movie> = emptyList(), val movieCodesStatus: String = "", val showtimes: List<Screening> = emptyList())
@Serializable data class CinemaPage(val id: String, val displayName: String, val city: String, val address: String, val mapUrl: String, val latitude: Double, val longitude: Double, val screenings: List<CinemaScreening> = emptyList())
@Serializable data class CinemaScreening(val movie: Movie, val screening: Screening)
@Serializable data class AccountData(val user: User, val isAdmin: Boolean = false)
@Serializable data class User(val id: String, val email: String? = null, val name: String? = null)
@Serializable data class Preferences(
    val location: String = "Jerusalem", val language: String? = null, val siteColor: String = "#a66ae3",
    val ratingSources: List<String> = listOf("imdbRating", "rtAudienceRating", "rtCriticRating"),
    val hideReReleases: Boolean = false, val notificationDelivery: String = "email", val showtimePreferences: ShowtimePreferences = ShowtimePreferences()
)
@Serializable data class ShowtimePreferences(val screeningFilters: FilterState = FilterState(), val excludedCinemaIds: List<String> = emptyList())
@Serializable data class FilterState(val version: Int = 3, val unchecked: FilterGroups = FilterGroups())
@Serializable data class FilterGroups(val showType: List<String> = emptyList(), val screenFormat: List<String> = emptyList(), val screeningTech: List<String> = emptyList(), val dubLanguage: List<String> = emptyList())

@Serializable data class DisplayRule(val tmdbId: String, val title: String, val releaseYear: Int? = null, val treatment: String = "standard", val hideBackdrop: Boolean = false)
@Serializable data class DisplayRulePage(val preferences: List<DisplayRule> = emptyList(), val nextCursor: String? = null)
@Serializable data class TicketAlert(val tmdbId: String, val createdAt: String = "", val notifiedAt: String? = null, val deliveryTitle: String? = null, val deliveryDate: String? = null, val completedCities: List<String> = emptyList(), val criteriaOverrides: AlertCriteriaOverride = AlertCriteriaOverride())
@Serializable data class AlertCriteria(val cities: List<String>? = null, val notificationMode: String = "first_any_city", val filters: AlertFilters = AlertFilters())
@Serializable data class AlertFilters(val showType: List<String> = emptyList(), val screenFormat: List<String> = emptyList(), val screeningTech: List<String> = emptyList(), val dubLanguage: List<String> = emptyList())
@Serializable data class TicketAlertPage(val subscriptions: List<TicketAlert> = emptyList(), val nextOffset: Int? = null)
@Serializable data class TicketAlertPreferencesData(val preferences: AlertCriteria)
@Serializable data class ComingSoonWatch(val tmdbId: String, val title: String, val releaseYear: Int? = null, val posterPath: String? = null, val notifiedAt: String? = null, val comingSoonDate: String? = null)
@Serializable data class ComingSoonWatchPage(val watches: List<ComingSoonWatch> = emptyList())
@Serializable data class LetterboxdSource(val id: String, val sourceUrl: String, val sourceType: String, val lastSyncAttemptAt: String? = null, val lastSuccessfulSyncAt: String? = null, val lastSyncError: String? = null, val filmCount: Int = 0, val matchedFilmCount: Int = 0)
@Serializable data class LetterboxdSourcePage(val sources: List<LetterboxdSource> = emptyList())
@Serializable data class ProviderData(val providers: List<String> = emptyList())
@Serializable internal data class SocialAuthorizationResponse(val url: String = "", val redirect: Boolean = false)
@Serializable internal data class NativeHandoffExchangeResponse(val token: String = "")
@Serializable data class HomepageFeatured(val lineup: WeeklyLineup? = null, val highlights: List<HomepageHighlight> = emptyList(), val promotions: List<HomepagePromotion> = emptyList(), val ranking: FeaturedMetadata = FeaturedMetadata())
@Serializable data class WeeklyLineup(val nowPlayingIds: List<String> = emptyList(), val comingSoonIds: List<String> = emptyList())
@Serializable data class HomepageHighlight(
    val tmdbId: String, val label: String? = null, val priority: Int = 5,
    val startsOn: String = "", val endsOn: String = "9999-12-31", val enabled: Boolean = true
)
@Serializable data class HomepagePromotion(
    val id: String, val title: String, val body: String, val priority: Int = 0,
    val ctaLabel: String? = null, val ctaHref: String? = null,
    val startsOn: String = "", val endsOn: String = "9999-12-31", val enabled: Boolean = true
)
@Serializable data class FeaturedMetadata(
    val asOf: String? = null, val localReleaseDates: Map<String, String> = emptyMap(),
    val ticketedUpcomingIds: List<String> = emptyList()
)
@Serializable data class TmdbSearchResult(val tmdbId: String, val title: String, val releaseYear: Int? = null, val posterPath: String? = null, val comingSoonDate: String? = null)
@Serializable data class TmdbSearchData(val titles: List<TmdbSearchResult> = emptyList())

const val DEFAULT_LOCATION = "Jerusalem"
val ALL_CITIES = listOf("Afula", "Ashdod", "Ashkelon", "Ayalon", "Bat Yam", "Beer Sheva", "Carmiel", "Chadera", "Even Yehuda", "Givatayim", "Glilot", "Haifa", "Herziliya", "Jerusalem", "Kfar Saba", "Kiryat Bialik", "Kiryat Ono", "Modiin", "Nahariya", "Netanya", "Omer", "Petach Tikvah", "Raanana", "Ramat Hasharon", "Rehovot", "Rishon Letzion", "Tel Aviv", "Zichron Yaakov", "Holon")
val FILTER_OPTIONS = mapOf("showType" to listOf("Regular", "VIP", "VIP Light", "Upgrade", "Prime", "Lounge", "Premium", "Not Just Cinema"), "screenFormat" to listOf("2D", "3D"), "screeningTech" to listOf("Standard", "HFR", "IMAX", "Atmos", "ONYX", "ScreenX", "4DX", "Infinity Vision"), "dubLanguage" to listOf("Original", "Hebrew", "French"))

@Serializable internal data class LinkedSignInMethod(val id: String, val providerId: String)


internal fun Screening.bookingLink(hebrew: Boolean): String? {
    val preferred = if (hebrew) hebrewHref else englishHref
    val fallback = if (hebrew) englishHref else hebrewHref
    fun usable(link: String?): String? {
        val url = link?.trim()?.toHttpUrlOrNull() ?: return null
        return url.toString().takeIf { url.username.isEmpty() && url.password.isEmpty() }
    }
    return usable(preferred) ?: usable(fallback)
}
