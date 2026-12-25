package com.jj.kartiseret

import androidx.core.content.edit

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.encodeToString
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.LocalDate

data class KartiseretState(
    val catalogPublication: String? = null,
    val programmePublication: String? = null,
    val movieRefresh: Long = 0,
    val loadingAlerts: Boolean = false,
    val alertsUnavailable: Boolean = false,
    val nowPlaying: List<Movie> = emptyList(),
    val comingSoon: List<Movie> = emptyList(),
    val cities: List<City> = emptyList(),
    val theaters: List<Theater> = emptyList(),
    val featured: HomepageFeatured? = null,
    val incomingMovie: IncomingRoute.Movie? = null,
    val pendingMovieCode: String? = null,
    val pendingMovieLinkError: String? = null,
    val catalogLoaded: Boolean = false,
    val selectedTab: AppTab = AppTab.DISCOVER,
    val query: String = "",
    val searchResults: List<TmdbSearchResult> = emptyList(),
    val searchLoading: Boolean = false,
    val searchError: String? = null,
    val selectedCity: String = DEFAULT_LOCATION,
    val cinemaDay: LocalDate = KartiseretApi.cinemaDay(),
    val selectedDate: String = cinemaDay.toString(),
    val showtimes: List<Screening> = emptyList(),
    val cinematheques: List<Screening> = emptyList(),
    val scheduleMovies: List<Movie> = emptyList(),
    val catalogLoading: Boolean = false,
    val scheduleLoading: Boolean = false,
    val programmeLoading: Boolean = false,
    val programmeError: String? = null,
    val cinemaError: String? = null,
    val scheduleError: String? = null,
    val error: String? = null,
    val accountError: String? = null,
    val accountLoading: Boolean = true,
    val user: User? = null,
    val isAdmin: Boolean = false,
    val accountBusy: Boolean = false,
    val accountNotice: String? = null,
    val preferences: Preferences = Preferences(),
    val providers: Set<String> = emptySet(),
    val displayRules: List<DisplayRule> = emptyList(),
    val ticketAlerts: List<TicketAlert> = emptyList(),
    val ticketAlertPreferences: AlertCriteria = AlertCriteria(),
    val watches: List<ComingSoonWatch> = emptyList(),
    val letterboxdSources: List<LetterboxdSource> = emptyList(),
    val cinemaPage: CinemaPage? = null,
    val pendingEmailAction: IncomingRoute.EmailAction? = null,
    val pendingDeletionToken: String? = null
) {
    val isSignedIn get() = user != null
    val allMovies get() = (nowPlaying + comingSoon + scheduleMovies + searchResults.map(TmdbSearchResult::asMovie)).distinctBy(Movie::tmdbId)
    fun movie(id: String?) = allMovies.firstOrNull { it.tmdbId == id }
        ?: cinemaPage?.screenings?.firstOrNull { it.movie.tmdbId == id }?.movie
}

internal fun KartiseretState.onCinemaDayChanged(today: LocalDate): KartiseretState {
    val selected = LocalDate.parse(selectedDate)
    return copy(cinemaDay = today, selectedDate = selected.coerceIn(today, today.plusDays(179)).toString())
}

internal fun KartiseretState.asGuest(guest: Preferences, message: String? = null) = copy(
    user = null, loadingAlerts = false, alertsUnavailable = false, isAdmin = false, accountBusy = false, accountLoading = false, accountNotice = null,
    pendingDeletionToken = null, pendingEmailAction = null, preferences = guest, selectedCity = guest.location,
    ticketAlertPreferences = AlertCriteria(), displayRules = emptyList(), ticketAlerts = emptyList(),
    watches = emptyList(), letterboxdSources = emptyList(), accountError = message
)

enum class AppTab { DISCOVER, SHOWTIMES, CINEMATHEQUES, YOU }

internal sealed interface AccountEdit {
    data class Alert(val id: String, val value: TicketAlert?, val notice: String? = null) : AccountEdit
    data class Display(val id: String, val value: DisplayRule?) : AccountEdit
    data class Source(val id: String, val value: LetterboxdSource?) : AccountEdit
    data class WatchRemoved(val id: String) : AccountEdit
    data class WatchCreated(val notice: String) : AccountEdit
}

private fun <T> List<T>.replacing(id: String, value: T?, key: (T) -> String): List<T> {
    if (value == null) return filterNot { key(it) == id }
    if (none { key(it) == id }) return listOf(value) + this
    return map { if (key(it) == id) value else it }
}

// Only the watch creation response lacks a complete object. Never repeat the
// committed write when the independent read fails.
internal suspend fun applyAccountEdit(
    edit: AccountEdit,
    current: () -> Boolean,
    readWatches: suspend () -> List<ComingSoonWatch>,
    update: ((KartiseretState) -> KartiseretState) -> Unit
) {
    if (!current()) return
    val watches = if (edit is AccountEdit.WatchCreated) {
        try { readWatches() }
        catch (cancelled: kotlinx.coroutines.CancellationException) { throw cancelled }
        catch (_: Exception) { null }
    } else null
    if (!current()) return
    update { state ->
        when (edit) {
            is AccountEdit.Alert -> state.copy(ticketAlerts = state.ticketAlerts.replacing(edit.id, edit.value, TicketAlert::tmdbId), accountNotice = edit.notice)
            is AccountEdit.Display -> state.copy(displayRules = state.displayRules.replacing(edit.id, edit.value, DisplayRule::tmdbId))
            is AccountEdit.Source -> state.copy(letterboxdSources = state.letterboxdSources.replacing(edit.id, edit.value, LetterboxdSource::id))
            is AccountEdit.WatchRemoved -> state.copy(watches = state.watches.filterNot { it.tmdbId == edit.id })
            is AccountEdit.WatchCreated -> state.copy(watches = watches ?: state.watches, accountNotice = edit.notice,
                accountError = if (watches == null) "Saved. Refresh your account to reload watches." else null)
        }
    }
}

class KartiseretViewModel(application: Application) : AndroidViewModel(application) {
    val api = KartiseretApi()
    private val sessions = SessionStore(application)
    private val pendingAppleAuth = SessionStore(application, "pending_apple_auth")
    private val offlineTickets = SessionStore(application, "offline_tickets")
    private val guest = application.getSharedPreferences("kartiseret_guest", 0)
    private fun guestPreferences(): Preferences = guest.getString("preferences", null)?.let { runCatching { api.json.decodeFromString<Preferences>(it) }.getOrNull() }
        ?: Preferences(location = guest.getString("city", DEFAULT_LOCATION) ?: DEFAULT_LOCATION)
    private val mutableState = MutableStateFlow(KartiseretState(
        selectedCity = guest.getString("city", DEFAULT_LOCATION) ?: DEFAULT_LOCATION,
        preferences = guestPreferences()
    ))
    val state = mutableState.asStateFlow()
    private val publications = MoviePublications(mutableState, api::catalog)
    internal fun allowMovieRecovery() = publications.allowRecovery()
    private data class PublicKey<T>(val request: T, val revision: String?)
    private data class TimedKey<T>(val request: PublicKey<T>, val minute: Long, val account: Int)
    private val scheduleReads = MovieDayReads(viewModelScope)
    private val offers = MovieReadCache<TimedKey<TicketLookup>, MovieAvailability>(viewModelScope, 12)
    private val fallback = MovieReadCache<PublicKey<Pair<String, String>>, List<Screening>>(viewModelScope, 2)

    internal fun clearMovieReads() {
        scheduleReads.clear()
        offers.clear()
        fallback.clear()
    }

    private var accountGeneration = 0
    private var searchJob: Job? = null
    private val alertPreferencesMutex = Mutex()
    private val preferenceMutex = Mutex()
    private var preferenceVersion = 0
    private var featureVersion = 0

    init {
        viewModelScope.launch {
            if (BuildConfig.FLAVOR == "fixture") mutableState.update { it.copy(accountLoading = false) }
            else { launch { loadProviders() }; restoreAccount() }
        }
        refreshPublic()
    }

    fun selectTab(tab: AppTab) { mutableState.update { it.copy(selectedTab = tab) } }

    fun selectCity(city: String) {
        if (city !in ALL_CITIES) return
        mutableState.update { it.copy(selectedCity = city, preferences = it.preferences.copy(location = city)) }
        if (!mutableState.value.isSignedIn) saveGuestPreferences(mutableState.value.preferences)
        if (mutableState.value.isSignedIn) savePreference("location", api.json.encodeToString(city))
    }
    fun setDate(date: LocalDate) { val today = KartiseretApi.cinemaDay(); if (date < today || date > today.plusDays(179)) return; mutableState.update { it.copy(selectedDate = date.toString()) } }
    fun setQuery(value: String) {
        searchJob?.cancel()
        mutableState.update { it.copy(query = value, searchError = null, searchResults = emptyList()) }
        if (value.trim().length < 2 || BuildConfig.FLAVOR == "fixture") {
            mutableState.update { it.copy(searchResults = emptyList(), searchLoading = false) }
            return
        }
        val query = value.trim().take(100)
        searchJob = viewModelScope.launch {
            mutableState.update { it.copy(searchLoading = true) }
            delay(350)
            try {
                val results = api.search(query)
                mutableState.update { it.copy(searchResults = results, searchLoading = false) }
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                mutableState.update { it.copy(searchLoading = false, searchError = error.message) }
            }
        }
    }
    fun clearError() { mutableState.update { it.copy(error = null, accountError = null) } }
    private fun saveGuestPreferences(preferences: Preferences) {
        guest.edit {
            putString("preferences", api.json.encodeToString(preferences))
            putString("city", preferences.location)
        }
    }

    fun refreshPublic() = viewModelScope.launch {
        if (mutableState.value.catalogLoading) return@launch
        clearMovieReads()
        publications.allowRecovery()
        val startedAt = state.value.catalogPublication
        mutableState.update { it.copy(movieRefresh = it.movieRefresh + 1, catalogLoading = true, catalogLoaded = false, error = null) }
        if (BuildConfig.FLAVOR == "fixture") {
            mutableState.update { it.copy(catalogPublication = "0", nowPlaying = FixtureData.movies.filter { movie -> movie.tmdbId != "9100003" }, comingSoon = FixtureData.movies.filter { movie -> movie.tmdbId == "9100003" }, cities = FixtureData.cities, theaters = emptyList(), featured = FixtureData.featured(), catalogLoading = false, catalogLoaded = true) }
            return@launch
        }
        mutableState.loadPublicContent(api::theaters, api::featured) { soon ->
            publications.load(soon, startedAt)
        }
    }

    private var scheduleJob: Job? = null
    private var programmeJob: Job? = null
    private var cinemaJob: Job? = null

    private suspend fun <T> withPublication(fetch: suspend (String?) -> T): T {
        val revision = state.value.catalogPublication
        return try {
            fetch(revision)
        } catch (error: ApiException) {
            if (error.code != "publication_changed") throw error
            publications.refresh(revision, movie = false)
            fetch(state.value.catalogPublication)
        }
    }

    internal suspend fun screenings(city: String, date: String, id: String? = null): List<Screening> {
        if (BuildConfig.FLAVOR == "fixture") return FixtureData.showtimes(city, date).showtimes
            .filter { id == null || it.tmdbId == id }
        return withPublication { api.showtimes(city, date, date, id, it).first.showtimes }
    }

    private fun fixtureAvailability(id: String, today: LocalDate) =
        ALL_CITIES.flatMap { FixtureData.cinematheques(it, today, 179).showtimes }.filter { it.tmdbId == id }

    private suspend fun legacyMovie(id: String, from: String, revision: String?) =
        fallback.get(PublicKey(id to from, revision)) {
            if (BuildConfig.FLAVOR == "fixture") fixtureAvailability(id, LocalDate.parse(from))
            else api.ticketAvailability(id, from, revision)
        }

    internal suspend fun availability(query: TicketLookup, pin: String) = publications.read(pin) { revision ->
        offers.get(TimedKey(PublicKey(query, revision), System.currentTimeMillis() / 60_000, accountGeneration)) {
            suspend fun legacy() = legacyMovie(query.id, query.today.toString(), revision)
            if (BuildConfig.FLAVOR == "fixture") query.legacy(legacy().filter(::isUpcoming))
            else api.ticketSummary(query, revision, ::legacy)
        }
    }

    internal suspend fun movieDay(input: DayRequest, pin: String) = publications.read(pin) { revision ->
        scheduleReads.day(input, revision, accountGeneration) {
            suspend fun legacy(): MovieDay {
                if (input.commercialOnly) {
                    val rows = legacyMovie(input.tmdbId, input.fromDate, revision)
                    return MovieDay(emptyList(), rows.filter {
                        it.screeningCity == input.city && it.dateOfShowing == input.date
                    })
                }
                val rows = if (BuildConfig.FLAVOR == "fixture") screenings(input.city, input.date, input.tmdbId)
                else {
                    val (payload, publication) = api.showtimes(input.city, input.date, input.date, input.tmdbId, revision)
                    if (revision != publication) throw ApiException(409, "Stale schedule", "publication_changed")
                    payload.showtimes
                }
                return MovieDay(rows, needsLegacy = true)
            }
            if (BuildConfig.FLAVOR == "fixture") legacy() else api.movieDay(input, revision, ::legacy)
        }
    }

    internal suspend fun movieChoices(id: String, today: LocalDate, selection: FilmSelection, pin: String) = publications.read(pin) { revision ->
        val request = ChoicesRequest(id, today.toString(), selection.city, selection.date.toString(),
            selection.preferences.screeningFilters.unchecked, selection.preferences.excludedCinemaIds)
        scheduleReads.alternatives(request, revision, accountGeneration) {
            suspend fun legacy() = availableDates(legacyMovie(id, request.fromDate, revision).filter(::isUpcoming), selection, today)
            if (BuildConfig.FLAVOR == "fixture") legacy() else api.movieChoices(request, revision, ::legacy)
        }
    }

    fun loadShowtimes() {
        scheduleJob?.cancel()
        scheduleJob = viewModelScope.launch {
            val snapshot = mutableState.value
            mutableState.update { it.copy(scheduleLoading = true, scheduleError = null) }
            try {
                val rows = screenings(snapshot.selectedCity, snapshot.selectedDate)
                mutableState.update { it.copy(showtimes = rows, scheduleLoading = false) }
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                mutableState.update { it.copy(scheduleLoading = false, scheduleError = error.message ?: "Could not load screenings.") }
            }
        }
    }

    private var programmeDay: LocalDate? = null
    private var programmeLoadedAt = 0L
    fun loadCinematheques(force: Boolean = false) {
        val now = android.os.SystemClock.elapsedRealtime()
        if (!force && (programmeJob?.isActive == true ||
            (programmeDay == KartiseretApi.cinemaDay() && now - programmeLoadedAt < 300_000L))) return
        programmeJob?.cancel()
        programmeJob = viewModelScope.launch {
            val today = KartiseretApi.cinemaDay()
            mutableState.update { it.copy(programmeLoading = true, programmeError = null) }
            try {
                val (data, revision) = if (BuildConfig.FLAVOR == "fixture") FixtureData.nationalProgramme(today) to "0"
                    else withPublication { api.cinematheques(today.toString(), today.plusDays(13).toString(), it) }
                programmeDay = today
                programmeLoadedAt = android.os.SystemClock.elapsedRealtime()
                mutableState.update { it.copy(catalogPublication = it.catalogPublication ?: revision,
                    programmePublication = revision, cinematheques = data.showtimes, scheduleMovies = data.movies, programmeLoading = false) }
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                mutableState.update { it.copy(programmeLoading = false, programmeError = error.message ?: "Could not load screenings.") }
            }
        }
    }

    fun loadCinema(id: String) {
        cinemaJob?.cancel()
        cinemaJob = viewModelScope.launch {
            mutableState.update { it.copy(cinemaPage = null, cinemaError = null) }
            try {
                val page = if (BuildConfig.FLAVOR == "fixture") requireNotNull(FixtureData.cinema(id))
                    else withPublication { api.cinema(id, it) }
                mutableState.update { it.copy(cinemaPage = page) }
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                mutableState.update { it.copy(cinemaError = error.message ?: "Could not load screenings.") }
            }
        }
    }

    private suspend fun restoreAccount() {
        mutableState.update { it.copy(accountLoading = true) }
        val token = sessions.read()
        if (BuildConfig.FLAVOR == "fixture") { mutableState.update { it.copy(accountLoading = false) }; return }
        if (token == null) { mutableState.update { it.copy(accountLoading = false) }; return }
        val generation = ++accountGeneration
        offers.clear()
        runCatching {
            val account = api.account(token)
            val prefs = api.initializePreferences(token, mutableState.value.selectedCity, account.user.id)
            account to prefs
        }.onSuccess { (account, prefs) ->
            if (generation == accountGeneration) mutableState.update { it.copy(user = account.user, isAdmin = account.isAdmin, preferences = prefs, selectedCity = prefs.location, accountLoading = false, loadingAlerts = true) }
            if (generation == accountGeneration) {
                loadAccountFeatures(token, account.user.id)
                val context = getApplication<Application>()
                if (MoviePush.configured && MoviePush.enabled(context, account.user.id)) {
                    try {
                        MoviePush.register(context, api, token, account.user.id)
                    } catch (cancelled: kotlinx.coroutines.CancellationException) {
                        throw cancelled
                    } catch (_: Exception) {
                        // Refresh again on the next authenticated startup.
                    }
                }
            }
        }.onFailure { error ->
            if (error is kotlinx.coroutines.CancellationException) throw error
            if (generation != accountGeneration) return@onFailure
            if ((error as? ApiException)?.status == 401) {
                clearLocalAccount("Sign in again to continue.")
            } else {
                mutableState.update { it.copy(accountLoading = false, accountError = error.message) }
            }
        }
    }

    suspend fun signIn(email: String, password: String) {
        val token = api.signIn(email, password); activate(token)
    }
    suspend fun signUp(name: String, email: String, password: String): Boolean {
        val token = api.signUp(name, email, password, mutableState.value.selectedCity) ?: return false
        activate(token); return true
    }
    suspend fun signInGoogle(idToken: String) { activate(api.googleSignIn(idToken)) }
    internal suspend fun appleSignInAuthorizationUrl(): String {
        val verifier = NativeAuthPkce.newVerifier()
        val pending = PendingAppleAuth(verifier, System.currentTimeMillis())
        pendingAppleAuth.save(api.json.encodeToString(pending))
        return try {
            api.appleSignInAuthorizationUrl(NativeAuthPkce.challenge(verifier), mutableState.value.preferences.language)
        } catch (failure: Throwable) {
            pendingAppleAuth.clear()
            throw failure
        }
    }
    internal suspend fun completeAppleSignIn(code: String) {
        require(NativeAuthPkce.isValidCode(code)) { "This sign-in link is not valid." }
        val pending = pendingAppleAuth.read()?.let { runCatching { api.json.decodeFromString<PendingAppleAuth>(it) }.getOrNull() }
            ?: error("Start Apple sign-in again from this device.")
        val age = System.currentTimeMillis() - pending.createdAtMillis
        check(age in 0..PENDING_APPLE_AUTH_TTL_MILLIS) { "This Apple sign-in expired. Start again from this device." }
        val token = api.exchangeNativeHandoff(code, pending.verifier)
        pendingAppleAuth.clear()
        activate(token)
    }
    private suspend fun activate(token: String) {
        val generation = ++accountGeneration
        val account = api.account(token)
        val prefs = api.initializePreferences(token, mutableState.value.selectedCity, account.user.id)
        check(generation == accountGeneration) { "Your account changed." }
        val previous = sessions.read()
        clearMovieReads()
        sessions.save(token)
        if (previous != null && previous != token) {
            offlineTickets.clear()
            TicketReminderScheduler.clear(getApplication<Application>())
            MoviePush.clear(getApplication<Application>())
        }
        mutableState.update { it.copy(user = account.user, isAdmin = account.isAdmin, preferences = prefs,
            selectedCity = prefs.location, accountError = null, accountNotice = null, accountLoading = false, loadingAlerts = true,
            accountBusy = false, displayRules = emptyList(), ticketAlerts = emptyList(),
            ticketAlertPreferences = AlertCriteria(), watches = emptyList(), letterboxdSources = emptyList()) }
        kotlinx.coroutines.coroutineScope {
            launch { loadProviders() }
            loadAccountFeatures(token, account.user.id)
        }
    }
    private suspend fun loadProviders() {
        if (BuildConfig.FLAVOR == "fixture") return
        runCatching { api.providers() }.onSuccess { providers -> mutableState.update { it.copy(providers = providers.toSet()) } }
    }
    private suspend fun loadAccountFeatures(token: String, userId: String) = kotlinx.coroutines.coroutineScope {
        val generation = accountGeneration
        val version = ++featureVersion
        fun current() = generation == accountGeneration && version == featureVersion && mutableState.value.user?.id == userId
        suspend fun <T> attempt(block: suspend () -> T): T? = try {
            block()
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (current()) mutableState.update { it.copy(accountError = "Some account data could not be loaded. Try refreshing.") }
            null
        }
        val old = mutableState.value
        if (old.alertsUnavailable) mutableState.update { it.copy(loadingAlerts = true) }
        val rules = async { attempt { allDisplayRules { after ->
            val suffix = after?.let { "?after=$it" }.orEmpty()
            api.privateData("/api/v1/preferences/movie-display$suffix", token, userId, DisplayRulePage.serializer())
        } } }
        val alerts = async { attempt { allAlerts { offset ->
            api.privateData("/api/v1/ticket-alerts?offset=$offset", token, userId, TicketAlertPage.serializer())
        } } }
        val defaults = async { attempt { api.privateData("/api/v1/ticket-alerts/preferences", token, userId, TicketAlertPreferencesData.serializer()) } }
        val watches = async { attempt { api.privateData("/api/v1/coming-soon-watches", token, userId, ComingSoonWatchPage.serializer()) } }
        val sources = async { attempt { api.privateData("/api/v1/letterboxd-sources", token, userId, LetterboxdSourcePage.serializer()) } }
        val subscriptions = alerts.await()
        val settings = defaults.await()?.preferences
        if (current()) mutableState.update { state -> state.copy(
            loadingAlerts = false, alertsUnavailable = subscriptions == null || settings == null,
            ticketAlerts = subscriptions?.takeIf { state.ticketAlerts === old.ticketAlerts } ?: state.ticketAlerts,
            ticketAlertPreferences = settings?.takeIf { state.ticketAlertPreferences == old.ticketAlertPreferences }
                ?: state.ticketAlertPreferences
        ) }
        val display = rules.await()
        val watchList = watches.await()?.watches
        val lists = sources.await()?.sources
        if (current()) mutableState.update { state -> state.copy(
            displayRules = display?.takeIf { state.displayRules === old.displayRules } ?: state.displayRules,
            watches = watchList?.takeIf { state.watches === old.watches } ?: state.watches, letterboxdSources = lists?.takeIf { state.letterboxdSources === old.letterboxdSources } ?: state.letterboxdSources
        ) }
    }

    fun refreshAccount() = viewModelScope.launch {
        if (mutableState.value.accountBusy) return@launch
        val token = sessions.read() ?: return@launch
        val id = mutableState.value.user?.id ?: return@launch
        mutableState.update { it.copy(accountError = null, accountNotice = null) }
        loadAccountFeatures(token, id)
    }

    fun savePreference(key: String, value: String) = viewModelScope.launch {
        val token = sessions.read(); val user = mutableState.value.user
        val parsed = runCatching { api.json.parseToJsonElement(value) }.getOrNull() ?: return@launch
        mutableState.update { old -> val prefs = when(key) {
            "language" -> old.preferences.copy(language = parsed.toString().trim('"').takeIf { it == "en" || it == "he" } ?: "en")
            "notificationDelivery" -> old.preferences.copy(notificationDelivery = parsed.toString().trim('"'))
            "location" -> old.preferences.copy(location = parsed.toString().trim('"'))
            "siteColor" -> old.preferences.copy(siteColor = parsed.toString().trim('"'))
            "hideReReleases" -> old.preferences.copy(hideReReleases = parsed.toString().toBoolean())
            "ratingSources" -> old.preferences.copy(ratingSources = api.json.decodeFromJsonElement(ListSerializerString, parsed))
            "showtimePreferences" -> old.preferences.copy(showtimePreferences = api.json.decodeFromJsonElement(ShowtimePreferences.serializer(), parsed))
            else -> old.preferences
        }; old.copy(preferences = prefs) }
        if (token == null || user == null) {
            saveGuestPreferences(mutableState.value.preferences)
            return@launch
        }
        val generation = accountGeneration
        val version = ++preferenceVersion
        val patch = JsonObject(mapOf(key to parsed)).toString()
        preferenceMutex.withLock {
            if (generation != accountGeneration) return@withLock
            try {
                val confirmed = api.savePreferences(token, user.id, patch)
                if (generation == accountGeneration && version == preferenceVersion)
                    mutableState.update { it.copy(preferences = confirmed, accountError = null) }
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                if (generation == accountGeneration) {
                    mutableState.update { it.copy(accountError = "Could not save that preference. ${error.message}") }
                    if (version == preferenceVersion) restoreAccount()
                }
            }
        }
    }

    fun saveShowtimeFilters(filters: FilterGroups, excluded: List<String>? = null) {
        val current = mutableState.value.preferences.showtimePreferences
        val saved = current.copy(screeningFilters = FilterState(3, filters), excludedCinemaIds = excluded ?: current.excludedCinemaIds)
        val json = accountJson.encodeToString(saved)
        savePreference("showtimePreferences", json)
    }

    fun toggleCinemaExcluded(cinemaId: String, excluded: Boolean) {
        if (CinemaIdentities.byId(cinemaId) == null) return
        val current = mutableState.value.preferences.showtimePreferences
        val ids = current.excludedCinemaIds.toMutableSet().also { if (excluded) it.add(cinemaId) else it.remove(cinemaId) }.sorted()
        savePreference("showtimePreferences", accountJson.encodeToString(current.copy(excludedCinemaIds = ids)))
    }

    fun saveAlertPreferences(criteria: AlertCriteria) = viewModelScope.launch {
        val token = sessions.read() ?: return@launch
        val userId = mutableState.value.user?.id ?: return@launch
        val previous = mutableState.value.ticketAlertPreferences
        mutableState.update { it.copy(ticketAlertPreferences = criteria, accountError = null) }
        val generation = accountGeneration
        alertPreferencesMutex.withLock {
            if (generation != accountGeneration) return@withLock
            val latest = mutableState.value.ticketAlertPreferences
            try {
                val updated = api.privateData("/api/v1/ticket-alerts/preferences", token, userId,
                    TicketAlertPreferencesData.serializer(), "PATCH", accountJson.encodeToString(latest))
                if (generation == accountGeneration) mutableState.update { current ->
                    if (current.ticketAlertPreferences == latest) current.copy(ticketAlertPreferences = updated.preferences) else current
                }
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                if (generation == accountGeneration) mutableState.update { current ->
                    current.copy(ticketAlertPreferences = if (current.ticketAlertPreferences == latest) previous else current.ticketAlertPreferences,
                        accountError = error.message)
                }
            }
        }
    }

    fun createTicketAlert(movie: Movie) = privateMutation { token, user ->
        val change = api.privateData("/api/v1/ticket-alerts", token, user, TicketAlertChange.serializer(), "POST",
            buildJsonObject { put("tmdbId", movie.tmdbId) }.toString())
        AccountEdit.Alert(movie.tmdbId, change.subscription,
            if (change.kind == "available") "Tickets are already available." else "Ticket alert saved.")
    }

    fun removeTicketAlert(movieId: String) = privateMutation { token, user ->
        api.privateData("/api/v1/ticket-alerts/$movieId", token, user, TicketAlertChange.serializer(), "DELETE")
        AccountEdit.Alert(movieId, null)
    }

    fun saveTicketAlertCriteria(movieId: String, overrides: AlertCriteriaOverride) = privateMutation { token, user ->
        val change = api.privateData("/api/v1/ticket-alerts/$movieId/criteria", token, user, TicketAlertChange.serializer(), "PATCH", """{"criteriaOverrides":${api.json.encodeToString(overrides)}}""")
        AccountEdit.Alert(movieId, change.subscription)
    }

    fun createWatch(movie: Movie, posterPath: String? = null) = privateMutation { token, user ->
        val request = WatchRequest(movie.tmdbId, movie.title.take(200), movie.year.takeIf { it in 1870..2200 }, posterPath)
        val result = api.privateData("/api/v1/coming-soon-watches", token, user, WatchResponse.serializer(), "POST",
            accountJson.encodeToString(request))
        AccountEdit.WatchCreated(result.comingSoonDate?.let { date -> "Release date · $date" } ?: "Watching release date")
    }
    fun deleteWatch(id: String) = privateMutation { token, user ->
        api.privateData("/api/v1/coming-soon-watches/$id", token, user, Removed.serializer(), "DELETE")
        AccountEdit.WatchRemoved(id)
    }
    fun createLetterboxdSource(url: String) = privateMutation { token, user ->
        val result = api.privateData("/api/v1/letterboxd-sources", token, user, SourceChange.serializer(), "POST", "{\"sourceUrl\":${api.json.encodeToString(url)}}")
        AccountEdit.Source(result.source.id, result.source)
    }
    fun deleteLetterboxdSource(id: String) = privateMutation { token, user ->
        api.privateData("/api/v1/letterboxd-sources/$id", token, user, Removed.serializer(), "DELETE")
        AccountEdit.Source(id, null)
    }
    fun updateDisplayRule(rule: DisplayRule) = privateMutation { token, user ->
        val result = api.privateData("/api/v1/preferences/movie-display", token, user, DisplayRuleChange.serializer(), "POST", accountJson.encodeToString(rule))
        AccountEdit.Display(rule.tmdbId, result.preference)
    }
    fun setDisplayRuleBackdrop(movieId: String, hidden: Boolean) = privateMutation { token, user ->
        val result = api.privateData("/api/v1/preferences/movie-display/$movieId", token, user, DisplayRuleChange.serializer(), "PATCH", "{\"hideBackdrop\":$hidden}")
        AccountEdit.Display(movieId, result.preference)
    }
    fun removeDisplayRule(movieId: String) = privateMutation { token, user ->
        api.privateData("/api/v1/preferences/movie-display/$movieId", token, user, Removed.serializer(), "DELETE")
        AccountEdit.Display(movieId, null)
    }

    private fun privateMutation(action: suspend (String, String) -> AccountEdit) = viewModelScope.launch {
        val token = sessions.read(); val userId = mutableState.value.user?.id
        if (token == null || userId == null) { mutableState.update { it.copy(accountError = "Sign in to make this change.") }; return@launch }
        if (mutableState.value.accountBusy) return@launch
        val generation = accountGeneration
        mutableState.update { it.copy(accountBusy = true, accountError = null, accountNotice = null) }
        try {
            val edit = action(token, userId)
            fun current() = generation == accountGeneration && mutableState.value.user?.id == userId
            if (!current()) return@launch
            applyAccountEdit(edit, ::current, {
                api.privateData("/api/v1/coming-soon-watches", token, userId, ComingSoonWatchPage.serializer()).watches
            }) { transform -> mutableState.update(transform) }
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (generation == accountGeneration) mutableState.update { it.copy(accountError = error.message) }
        } finally {
            if (generation == accountGeneration) mutableState.update { it.copy(accountBusy = false) }
        }
    }

    fun requestAccountDeletion() = viewModelScope.launch {
        val token = sessions.read() ?: return@launch
        runCatching { api.requestDeletion(token) }.onSuccess { mutableState.update { it.copy(accountError = "Check your email to confirm account deletion.") } }
            .onFailure { e -> mutableState.update { it.copy(accountError = e.message) } }
    }
    fun acceptDeletionLink(token: String) { mutableState.update { it.copy(pendingDeletionToken = token, selectedTab = AppTab.YOU) } }
    fun confirmAccountDeletion() = viewModelScope.launch {
        val session = sessions.read(); val confirmation = mutableState.value.pendingDeletionToken
        if (session == null || confirmation == null) { mutableState.update { it.copy(accountError = "Sign in again before confirming deletion.") }; return@launch }
        if (mutableState.value.accountBusy || !mutableState.value.isSignedIn) return@launch
        val generation = accountGeneration
        mutableState.update { it.copy(accountBusy = true) }
        try {
            api.confirmDeletion(session, confirmation)
            if (generation == accountGeneration) clearLocalAccount("Account deleted.")
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (generation == accountGeneration) mutableState.update { it.copy(accountError = error.message) }
        } finally {
            if (generation == accountGeneration) mutableState.update { it.copy(accountBusy = false) }
        }
    }

    private fun clearLocalAccount(message: String? = null) {
        clearMovieReads()
        accountGeneration++
        sessions.clear()
        pendingAppleAuth.clear()
        offlineTickets.clear()
        val context = getApplication<Application>()
        runCatching { TicketReminderScheduler.clear(context) }
        MoviePush.clear(context)
        val prefs = guestPreferences()
        mutableState.update { it.asGuest(prefs, message) }
    }

    fun signOut() = viewModelScope.launch {
        val state = mutableState.value
        if (state.accountBusy) return@launch
        val token = sessions.read()
        val context = getApplication<Application>()
        val pushToken = MoviePush.tokenForSession(context, token)
        clearLocalAccount()
        val generation = accountGeneration
        if (token == null) return@launch
        // Neither a push outage nor a slow sign-out endpoint should lock the user into this device.
        val unregistered = try {
            if (pushToken != null && state.user != null) MoviePush.unregisterPrevious(api, token, state.user.id, pushToken)
            true
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (_: Exception) { false }
        val revoked = try {
            api.signOut(token)
            true
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (_: Exception) { false }
        if (generation == accountGeneration && (!unregistered || !revoked)) {
            mutableState.update { it.copy(accountError = "Signed out on this device. Could not confirm server sign-out or push removal.") }
        }
    }

    fun visibleMovies(soon: Boolean): List<Movie> {
        val current = mutableState.value
        val collection = if (soon) current.comingSoon else current.nowPlaying
        val now = KartiseretApi.cinemaDay().year
        return collection.mapNotNull { it.displayed(current.displayRules) }.filter { movie -> !(current.preferences.hideReReleases && !soon && movie.year in 1..(now - 3)) }
    }

    fun refreshCinemaDay() {
        val today = KartiseretApi.cinemaDay()
        if (mutableState.value.cinemaDay == today) return
        mutableState.update { it.onCinemaDayChanged(today) }
        refreshPublic()
        if (programmeDay != null || programmeJob?.isActive == true) loadCinematheques(true)
    }

    fun isMovieVisible(movie: Movie): Boolean = mutableState.value.displayRules.firstOrNull { it.tmdbId == movie.tmdbId }?.treatment != "remove"

    suspend fun resolveLink(uri: java.net.URI): IncomingRoute? {
        val snapshot = mutableState.value
        val route = parseIncomingLink(uri, snapshot.selectedCity)
        if (route !is IncomingRoute.PublicCode) return route
        snapshot.allMovies.firstOrNull { it.publicRouteCode == route.code }?.movieCode?.let {
            return IncomingRoute.Movie(it)
        }
        if (BuildConfig.FLAVOR == "fixture") return null
        return try {
            parseResolvedPublicLink(api.resolvePublicRoute(route.code), snapshot.selectedCity)
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            null
        }
    }

    private suspend fun <T> ticketRequest(
        path: String,
        serializer: kotlinx.serialization.KSerializer<T>,
        method: String = "GET",
        body: String? = null
    ): T {
        val user = mutableState.value.user ?: error("Sign in to use My Tickets.")
        val token = sessions.read() ?: error("Sign in again to use My Tickets.")
        val generation = accountGeneration
        val result = api.privateData("/api/v1/ticket-passes$path", token, user.id, serializer, method, body)
        check(generation == accountGeneration && user.id == mutableState.value.user?.id) {
            "Your account changed. Open My Tickets again."
        }
        return result
    }

    internal suspend fun matchingAlertScreenings(input: MatchesRequest, revision: String?): MatchingPage {
        if (input.alert.cities.isNullOrEmpty()) return MatchingPage(emptyList(), null, null)
        if (BuildConfig.FLAVOR == "fixture") return legacyMatches(
            fixtureAvailability(input.tmdbId, LocalDate.parse(input.fromDate)), input.alert)
        return api.ticketMatches(input, revision) { legacyMovie(input.tmdbId, input.fromDate, revision) }
    }

    internal fun rememberTicketScreening(movie: Movie?, row: Screening) {
        if (movie == null || !mutableState.value.isSignedIn) return
        val clickedAt = java.time.Instant.now().toString()
        val screening = TicketScreening(movie.title, row.screeningCity, row.cinema,
            row.dateOfShowing, row.showtime.trim().take(5), movie.tmdbId).normalized()
        if (!screening.isValid()) return
        viewModelScope.launch {
            try {
                ticketRequest("/recent-click", RecentTicketScreening.serializer(), "POST",
                    JsonObject(api.json.encodeToJsonElement(TicketScreening.serializer(), screening)
                        .let { it as JsonObject } + ("clickedAt" to kotlinx.serialization.json.JsonPrimitive(clickedAt))).toString())
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // Booking remains available if recording the optional shortcut fails.
            }
        }
    }

    internal fun cachedTickets(): List<SavedTicket> {
        val token = sessions.read() ?: return emptyList()
        return offlineTickets.read()?.let { value ->
            runCatching { api.json.decodeFromString<OfflineTicketSnapshot>(value) }.getOrNull()
        }?.takeIf { it.sessionHash == ticketSessionHash(token) }?.tickets.orEmpty()
    }

    internal suspend fun tickets(): List<SavedTicket> {
        val token = sessions.read() ?: error("Sign in to use My Tickets.")
        val result = try {
            ticketRequest("/offline-cache", TicketList.serializer()).tickets
        } catch (failure: ApiException) {
            if (failure.status in setOf(401, 403, 409) && sessions.read() == token) offlineTickets.clear()
            throw failure
        }
        if (sessions.read() == token) runCatching {
            offlineTickets.save(api.json.encodeToString(OfflineTicketSnapshot(ticketSessionHash(token), result)))
        }
        return result
    }

    internal suspend fun ticket(id: String) = ticketRequest("/${ticketId(id)}/family", TicketChange.serializer()).ticket
    internal suspend fun googleWalletPass(id: String, admissionId: String? = null): String {
        val endpoint = admissionId?.let { "/${ticketId(id)}/codes/${ticketId(it)}/google-wallet" }
            ?: "/${ticketId(id)}/google-wallet"
        val pass = ticketRequest(endpoint, GoogleWalletPass.serializer(), "POST", "{}")
        val url = java.net.URI(pass.saveUrl)
        require(url.scheme == "https" && url.host == "pay.google.com" && url.port == -1 &&
            url.userInfo == null && url.rawQuery == null && url.rawFragment == null &&
            url.rawPath.matches(Regex("/gp/v/save/[A-Za-z0-9_.-]+")))
        return pass.saveUrl
    }

    internal suspend fun recentTicketScreening() = ticketRequest("/recent-screening", RecentTicketScreening.serializer()).screening
    internal suspend fun listedTicketScreenings(city: String, date: String): List<TicketScreening> {
        val query = "city=${java.net.URLEncoder.encode(city, Charsets.UTF_8.name())}&date=${LocalDate.parse(date)}"
        return ticketRequest("/listed-screenings?$query", TicketScreenings.serializer()).screenings
    }

    private fun cacheTicketChange(id: String, saved: SavedTicket?) {
        val token = sessions.read() ?: return
        runCatching {
            val updated = cachedTickets().withTicketChange(id, saved)
            if (sessions.read() == token) {
                offlineTickets.save(api.json.encodeToString(OfflineTicketSnapshot(ticketSessionHash(token), updated)))
            }
        }.onFailure {
            if (sessions.read() == token) runCatching { offlineTickets.clear() }
        }
    }

    internal suspend fun createTicket(screening: TicketScreening, codes: List<String>) {
        val entry = screening.normalized()
        require(entry.isValid() && codes.size in 1..MAX_TICKET_CODES && codes.all(::validTicketQr))
        val payload = TicketCreation(entry.title, entry.city, entry.cinema, entry.screeningDate,
            entry.screeningTime, codes, entry.tmdbId)
        val ticketJson = kotlinx.serialization.json.Json(api.json) { explicitNulls = true; encodeDefaults = true }
        val saved = ticketRequest("", TicketChange.serializer(), "POST", ticketJson.encodeToString(payload))
        cacheTicketChange(saved.ticket.id, saved.ticket)
    }

    internal suspend fun addTicketCodes(id: String, codes: List<String>) {
        require(codes.size in 1..MAX_TICKET_CODES && codes.all(::validTicketQr))
        val saved = ticketRequest("/${ticketId(id)}/qr-codes", TicketChange.serializer(), "POST",
            api.json.encodeToString(TicketCodes(codes)))
        cacheTicketChange(saved.ticket.id, saved.ticket)
    }

    internal suspend fun updateTicket(id: String, screening: TicketScreening) {
        val entry = screening.normalized()
        require(entry.isValid())
        // Explicit null clears an earlier catalog association when editing manually.
        val payload = kotlinx.serialization.json.buildJsonObject {
            put("title", kotlinx.serialization.json.JsonPrimitive(entry.title))
            put("city", kotlinx.serialization.json.JsonPrimitive(entry.city))
            put("cinema", kotlinx.serialization.json.JsonPrimitive(entry.cinema))
            put("screeningDate", kotlinx.serialization.json.JsonPrimitive(entry.screeningDate))
            put("screeningTime", kotlinx.serialization.json.JsonPrimitive(entry.screeningTime))
            put("tmdbId", entry.tmdbId?.let { kotlinx.serialization.json.JsonPrimitive(it) }
                ?: kotlinx.serialization.json.JsonNull)
        }
        val saved = ticketRequest("/${ticketId(id)}", TicketChange.serializer(), "PATCH", payload.toString())
        cacheTicketChange(saved.ticket.id, saved.ticket)
    }

    internal suspend fun updateTicketReminder(id: String, enabled: Boolean): SavedTicket {
        val payload = buildJsonObject { put("reminderEnabled", kotlinx.serialization.json.JsonPrimitive(enabled)) }
        val saved = ticketRequest("/${ticketId(id)}", TicketChange.serializer(), "PATCH", payload.toString()).ticket
        cacheTicketChange(id, saved)
        return saved
    }

    internal suspend fun deleteTicket(id: String) =
        ticketRequest("/${ticketId(id)}", TicketRemoval.serializer(), "DELETE").also {
            cacheTicketChange(id, null)
            runCatching { TicketReminderScheduler.cancel(getApplication<Application>(), id) }
        }

    private fun ticketId(value: String) = java.util.UUID.fromString(value).toString()

    internal fun isPushEnabled(user: String) = MoviePush.enabled(getApplication<Application>(), user)

    internal suspend fun setPushEnabled(enabled: Boolean) = accountSecurityRequest { token ->
        val id = mutableState.value.user?.id ?: error("Sign in to manage notifications.")
        val context = getApplication<Application>()
        if (enabled) MoviePush.register(context, api, token, id)
        else MoviePush.disable(context, api, token, id)
    }

    private suspend fun <T> accountSecurityRequest(operation: suspend (String) -> T): T {
        check(mutableState.value.isSignedIn) { "Sign in again to manage your sign-in methods." }
        val token = sessions.read() ?: error("Sign in again to manage your sign-in methods.")
        val generation = accountGeneration
        val result = operation(token)
        check(generation == accountGeneration) { "Your account changed." }
        return result
    }

    private suspend fun <T> adminRequest(path: String, serializer: kotlinx.serialization.KSerializer<T>,
        method: String = "GET", body: String? = null) = accountSecurityRequest { token ->
        val state = mutableState.value
        check(state.isAdmin)
        api.privateData("/api/v1/admin/$path", token, requireNotNull(state.user).id, serializer, method, body)
    }

    internal suspend fun adminFeatures() = adminRequest("homepage-featured", HomepageFeatured.serializer())

    internal suspend fun alternatives(movie: Movie, soon: Boolean): List<Alternative> {
        require(movie.tmdbId.matches(Regex("[1-9][0-9]{0,8}")))
        val mode = if (soon) "comingSoon" else "nowPlaying"
        return adminRequest("movie-alternatives?id=${movie.tmdbId}&mode=$mode",
            kotlinx.serialization.builtins.ListSerializer(Alternative.serializer()))
    }

    internal suspend fun saveCatalogEdit(edit: CatalogEdit) {
        val result = adminRequest(edit.path, JsonObject.serializer(), edit.method, edit.body)
        if (edit.path == "movie-corrections") check(result["changed"].toString() == "true")
        refreshPublic()
    }

    internal suspend fun linkedMethods() = accountSecurityRequest(api::linkedMethods)
    internal suspend fun linkGoogle(credential: String) = accountSecurityRequest { api.linkGoogle(it, credential) }
    internal suspend fun appleLinkAuthorizationUrl() = accountSecurityRequest(api::appleLinkAuthorizationUrl)
    internal suspend fun unlinkMethod(id: String) = accountSecurityRequest { api.unlinkMethod(it, id) }

    fun clearEmailAction() = mutableState.update { it.copy(pendingEmailAction = null) }

    suspend fun requestPasswordReset(email: String) = api.requestPasswordReset(email)

    suspend fun completeEmailAction(action: IncomingRoute.EmailAction, password: String) {
        api.finishEmailAction(action, password)
        if (mutableState.value.pendingEmailAction == action) clearEmailAction()
        if (mutableState.value.isSignedIn) restoreAccount()
    }

    suspend fun changePassword(current: String, replacement: String) {
        val token = sessions.read() ?: error("Sign in again to change your password.")
        val generation = accountGeneration
        val next = api.changePassword(token, current, replacement)
        check(generation == accountGeneration) { "Your account changed. Sign in again." }
        offlineTickets.clear()
        sessions.save(next)
        MoviePush.updateSession(getApplication<Application>(), token, next)
    }

    fun applyLink(route: IncomingRoute) {
        when (route) {
            is IncomingRoute.Tab -> selectTab(route.tab)
            is IncomingRoute.Catalog -> selectTab(AppTab.DISCOVER)
            is IncomingRoute.Movie -> {
                // Opening a friend's selection must never change saved city or filters.
                mutableState.update { it.copy(incomingMovie = route, pendingMovieCode = route.movieCode, pendingMovieLinkError = null) }
            }
            is IncomingRoute.Account, is IncomingRoute.PublicCode, IncomingRoute.Tickets -> Unit
            is IncomingRoute.CityShowtimes -> {
                mutableState.update { it.copy(selectedCity = route.city) }
                selectTab(AppTab.SHOWTIMES)
            }
            is IncomingRoute.Cinema -> Unit
            is IncomingRoute.EmailAction -> mutableState.update { it.copy(pendingEmailAction = route) }
            is IncomingRoute.Delete -> acceptDeletionLink(route.token)
        }
    }

    fun retryPendingMovieLink() {
        loadCinematheques(true)
        mutableState.update { it.copy(pendingMovieLinkError = null) }
        refreshPublic()
    }
    fun markPendingMovieLinkUnavailable() { mutableState.update { it.copy(pendingMovieLinkError = "This film could not be found in the current catalogs. Check your connection and try again.") } }
    fun consumePendingMovieLink() { mutableState.update { it.copy(pendingMovieCode = null, pendingMovieLinkError = null) } }

    fun setCinemaPage(page: CinemaPage?) { mutableState.update { it.copy(cinemaPage = page) } }
}

@Serializable
private data class PendingAppleAuth(val verifier: String, val createdAtMillis: Long)

private const val PENDING_APPLE_AUTH_TTL_MILLIS = 15 * 60 * 1_000L

internal fun TmdbSearchResult.asMovie() = Movie(
    tmdbId = tmdbId,
    title = title,
    year = releaseYear ?: 0,
    releaseDate = comingSoonDate,
    imageSrc = posterImageSource(posterPath)
)

private fun posterImageSource(path: String?): String = path?.takeIf(String::isNotBlank)?.let {
    if (it.startsWith("https://")) it else if (it.startsWith('/')) "https://image.tmdb.org/t/p/w500$it" else ""
} ?: ""

@Serializable private data class Removed(val removed: Boolean = false)
@Serializable private data class SourceChange(val source: LetterboxdSource)
@Serializable private data class TicketAlertChange(val kind: String, val subscription: TicketAlert? = null)
@Serializable private data class DisplayRuleChange(val preference: DisplayRule)
private val ListSerializerString = kotlinx.serialization.builtins.ListSerializer(kotlinx.serialization.serializer<String>())
