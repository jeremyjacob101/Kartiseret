package com.jj.kartiseret

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.sp
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.launch
import kotlinx.coroutines.async
import kotlinx.coroutines.ensureActive
import androidx.lifecycle.repeatOnLifecycle

private data class MovieRead<T>(val value: T?, val failed: Boolean, val retry: () -> Unit) {
    val loading get() = value == null && !failed
}

@Composable
private fun <T : Any> movieRead(vararg keys: Any?, load: suspend () -> T): MovieRead<T> {
    var attempt by remember(*keys) { mutableIntStateOf(0) }
    var value by remember(*keys, attempt) { mutableStateOf<T?>(null) }
    var failed by remember(*keys, attempt) { mutableStateOf(false) }
    LaunchedEffect(*keys, attempt) {
        val answer = screenRequestOrNull { load() }
        ensureActive()
        value = answer
        failed = answer == null
    }
    return MovieRead(value, failed) { attempt++ }
}

@Composable
internal fun MovieScreen(
    state: KartiseretState, vm: KartiseretViewModel, movie: Movie?, link: IncomingRoute.Movie?,
    onBack: () -> Unit, openCinema: (String) -> Unit, openAccount: () -> Unit,
    loadAvailability: suspend (TicketLookup) -> MovieAvailability = { vm.availability(it, checkNotNull(state.catalogPublication)) },
    loadSchedule: suspend (DayRequest) -> MovieDay = { vm.movieDay(it, checkNotNull(state.catalogPublication)) },
    loadChoices: suspend (String, LocalDate, FilmSelection) -> Map<String, List<LocalDate>> = { id, today, selection ->
        vm.movieChoices(id, today, selection, checkNotNull(state.catalogPublication))
    }
) {
    if (movie == null) {
        Column {
            ScreenHeader(stringResource(R.string.copy_film), back = onBack)
            if (state.catalogLoading) LoadingLine("Loading film details…")
            else EmptyCard("No films found", "Try another title or year.")
        }
        return
    }
    val id = movie.tmdbId
    val context = LocalContext.current
    val today = state.cinemaDay
    val shared = link?.selection()
    var usingShared by rememberSaveable(id, link) { mutableStateOf(shared != null) }
    var ticketCity by rememberSaveable(id, state.user?.id, state.ticketAlertPreferences) { mutableStateOf<String?>(null) }
    var ticketDay by rememberSaveable(id, state.user?.id, state.ticketAlertPreferences) { mutableStateOf<String?>(null) }
    val fromAlert = ticketCity?.let { selected ->
        FilmSelection(selected, LocalDate.parse(ticketDay ?: return@let null),
            ShowtimePreferences(FilterState(unchecked = state.ticketAlertPreferences.filters.toFilterGroups())))
    }
    val active = fromAlert ?: shared?.takeIf { usingShared }
    var city by rememberSaveable(id, active) { mutableStateOf(active?.city ?: state.selectedCity) }
    var chosenDate by rememberSaveable(id, active) { mutableStateOf(active?.date?.toString() ?: state.selectedDate) }
    val date = if (active == null && chosenDate < today.toString()) today.toString() else chosenDate
    val selection = FilmSelection(city, LocalDate.parse(date), active?.preferences ?: state.preferences.showtimePreferences)
    val isSoon = state.comingSoon.any { it.tmdbId == id } && state.nowPlaying.none { it.tmdbId == id }
    val unlisted = state.allMovies.none { it.tmdbId == id && it.movieCode != null } && movie.movieCode == null
    var editingCatalog by remember(id) { mutableStateOf(false) }
    val inCatalog = isSoon || state.nowPlaying.any { it.tmdbId == id }
    if (state.isAdmin && editingCatalog && inCatalog) CatalogEditor(vm, movie, isSoon) { editingCatalog = false }
    val hidden = state.displayRules.any { it.tmdbId == id && it.hideBackdrop }
    val alert = state.ticketAlerts.find { it.tmdbId == id }
    val watched = state.watches.any { it.tmdbId == id }
    var editingAlert by rememberSaveable(id) { mutableStateOf(false) }
    var filtering by rememberSaveable { mutableStateOf(false) }
    var pickingCity by rememberSaveable { mutableStateOf(false) }
    var pickingDate by rememberSaveable { mutableStateOf(false) }
    var minute by remember { mutableLongStateOf(System.currentTimeMillis() / 60_000) }
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle) {
        lifecycle.repeatOnLifecycle(androidx.lifecycle.Lifecycle.State.RESUMED) {
            while (true) {
                vm.refreshCinemaDay()
                minute = System.currentTimeMillis() / 60_000
                kotlinx.coroutines.delay(60_000 - System.currentTimeMillis() % 60_000)
            }
        }
    }
    val revision = state.catalogPublication
    val refresh = state.movieRefresh
    val owner = state.user?.id
    // A new movie or deliberate navigation gets its own recovery attempt.
    // A publication change alone must not re-arm repeated conflict retries.
    LaunchedEffect(id, owner, city, date) { vm.allowMovieRecovery() }
    fun retryRead(read: MovieRead<*>) {
        vm.allowMovieRecovery()
        read.retry()
    }
    val criteria = state.ticketAlertPreferences
    val query = TicketLookup(id, today, criteria.copy(cities = criteria.cities ?: listOf(state.preferences.location)))
    val ready = !state.accountLoading && !state.loadingAlerts
    val status = if (revision != null && alert == null && ready && !state.alertsUnavailable)
        movieRead(query, owner, revision, refresh) { loadAvailability(query) } else null
    val expired = remember(status?.value, minute) { status?.value?.let { answer ->
        answer.first != null && answer.firstTime != null &&
            !KartiseretApi.shouldIncludeShowtime(LocalDate.parse(answer.first.date), answer.firstTime)
    } == true }
    LaunchedEffect(minute) { if (expired) status?.retry?.invoke() }
    val available = status?.value?.takeUnless { expired }
    val dayRequest = DayRequest(id, today.toString(), city, date)
    val day = if (revision == null) {
        MovieRead<MovieDay>(null, !state.catalogLoading) { vm.refreshPublic() }
    } else movieRead(dayRequest, owner, revision, refresh) {
        val prefs = selection.preferences
        loadSchedule(dayRequest.copy(ifEmpty = DayPreferences(prefs.screeningFilters.unchecked, prefs.excludedCinemaIds)))
    }
    // A failing schedule must not hide bookable commercial rows. Old servers
    // also need the separately cached availability list for venue aliases.
    val recovery = if (revision != null && (day.failed || day.value?.needsLegacy == true))
        movieRead(dayRequest, owner, revision, refresh) { loadSchedule(dayRequest.copy(commercialOnly = true)) } else null
    val programmeRows = state.movieProgramme()
    LaunchedEffect(revision, state.programmePublication) {
        if (revision != null && state.programmePublication != revision && state.cinematheques.isNotEmpty()) vm.loadCinematheques(true)
    }
    val visible = (day.value?.rows.orEmpty() + programmeRows + day.value?.supplement.orEmpty() +
        recovery?.value?.supplement.orEmpty())
        .filter { it.tmdbId == id && it.screeningCity == city && it.dateOfShowing == date &&
            isUpcoming(it) && matchesRowPreferences(it, selection.preferences) }
        .distinct().sortedBy { KartiseretApi.sortShowtime(it.showtime) }
    val choices = if (revision != null && visible.isEmpty() && !day.loading && recovery?.loading != true)
        movieRead(id, today, selection, owner, revision, refresh) { loadChoices(id, today, selection) } else null
    // Only today's alternatives can expire within a cinema day. Raw rows
    // above are always filtered against the current clock, even on resume.
    LaunchedEffect(minute) {
        if (choices?.value?.values?.any { today in it } == true) choices.retry()
    }
    val accent = MaterialTheme.colorScheme.primary
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, localizedCopy("Back")) }
            Text(movie.localizedTitle(), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (active == null) IconButton(onClick = { filtering = true }) {
                Icon(Icons.Default.FilterList, localizedCopy("Filter screenings"))
            }
            selection.shareRequest(movie)?.let { ShareFilm(vm, it) }
        }
        Column(Modifier.verticalScroll(rememberScrollState())) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                FilmHeader(movie, showBackdrop = !hidden, upcoming = isSoon, inCatalog = inCatalog)
                Ratings(movie, state.preferences.ratingSources, linksEnabled = true)
                if (state.isAdmin && inCatalog) TextButton(onClick = { editingCatalog = true }) {
                    Text(localizedCopy("Edit catalog listing"))
                }
                movie.trailerKey?.takeIf(String::isNotBlank)?.let { key ->
                    OutlinedButton(onClick = { openExternal(context, "https://www.youtube.com/watch?v=$key") }) {
                        Image(androidx.compose.ui.res.painterResource(R.drawable.trailer_youtube), null, Modifier.size(23.dp)); Spacer(Modifier.width(7.dp))
                        Text(stringResource(R.string.copy_trailer))
                    }
                }
                when {
                    alert != null -> {
                        TextButton(onClick = { editingAlert = true }) {
                            Icon(Icons.Default.NotificationsActive, null)
                            Text(stringResource(R.string.copy_ticket_alert_active_edit_settings))
                        }
                        TextButton(onClick = { vm.removeTicketAlert(id) }) { Text(localizedCopy("Cancel ticket alert")) }
                    }
                    !ready -> LinearProgressIndicator(Modifier.fillMaxWidth())
                    state.alertsUnavailable -> TextButton(onClick = { vm.refreshAccount() }) { Text(localizedCopy("Retry loading ticket alert")) }
                    revision == null && !state.catalogLoading -> TextButton(onClick = { vm.refreshPublic() }) {
                        Text(localizedCopy("Retry loading ticket alert"))
                    }
                    status?.failed == true -> TextButton(onClick = { retryRead(status) }) { Text(localizedCopy("Retry loading ticket alert")) }
                    available == null -> LinearProgressIndicator(Modifier.fillMaxWidth())
                    available.covered -> {
                        val first = available.first
                        if (first != null && visible.isEmpty()) {
                            Button(onClick = { ticketCity = first.city; ticketDay = first.date }) {
                                Text(localizedCopy("View showtimes") + " · " + localizedCityName(first.city, state.cities))
                            }
                        }
                    }
                    else -> OutlinedButton(onClick = { if (state.isSignedIn) vm.createTicketAlert(movie) else openAccount() }) {
                        Text(localizedCopy(if (state.isSignedIn) "Alert me when tickets are available" else "Sign in to create a ticket alert"))
                    }
                }
                if (watched) TextButton(onClick = { vm.deleteWatch(id) }) { Text(localizedCopy("Stop watching release date")) }
                else if (isSoon || unlisted) OutlinedButton(onClick = { if (state.isSignedIn) vm.createWatch(movie) else openAccount() }) {
                    Text(localizedCopy(if (state.isSignedIn) "Watch release date" else "Sign in to watch release date"))
                }
                AccountFeedback(state, vm)
                val programme = programmeRows.filter { it.tmdbId == id && isUpcoming(it) &&
                    matchesRowPreferences(it, selection.preferences) }
                if (programme.isNotEmpty()) {
                    Text(stringResource(R.string.copy_cinematheques), style = MaterialTheme.typography.titleLarge)
                    programme.sortedWith(compareBy({ it.dateOfShowing }, { KartiseretApi.sortShowtime(it.showtime) }))
                        .groupBy { it.dateOfShowing to it.screeningCity }.forEach { (group, times) ->
                            Text(group.first + " · " + localizedCityName(group.second, state.cities), color = accent)
                            times.forEach { row ->
                                ScreeningCard(row, state.theaters, movie.localizedTitle()) { url ->
                                    openExternal(context, url)
                                    vm.rememberTicketScreening(movie, row)
                                }
                            }
                        }
                }
                HorizontalDivider()
                Text(stringResource(R.string.copy_showtimes), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                if (shared != null || fromAlert != null) {
                    if (active != null) Text(localizedCopy(if (fromAlert != null) "Ticket alert showtimes" else "Shared showtime link"), color = accent)
                    TextButton(onClick = {
                        usingShared = active == null
                        ticketCity = null
                        ticketDay = null
                    }) {
                        Text(localizedCopy(if (active != null) "Use my showtime preferences" else "Use shared showtime selection"))
                    }
                }
                val formatter = DateTimeFormatter.ofPattern("EEE, d MMM", LocalConfiguration.current.locales[0])
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { pickingCity = true }) {
                        Icon(Icons.Default.LocationOn, null)
                        Text(localizedCityName(city, state.cities))
                    }
                    OutlinedButton(onClick = { pickingDate = true }) {
                        Icon(Icons.Default.Event, null)
                        Text(selection.date.format(formatter))
                    }
                }
                if (day.failed) TextButton(onClick = { retryRead(day) }) { Text(stringResource(R.string.copy_could_not_load_screenings_retry)) }
                if (recovery?.failed == true) TextButton(onClick = { retryRead(recovery) }) { Text(localizedCopy("Retry")) }
                when {
                    visible.isEmpty() && (day.loading || recovery?.loading == true || choices?.loading == true) ->
                        LinearProgressIndicator(Modifier.fillMaxWidth())
                    visible.isNotEmpty() -> visible.groupBy(Screening::cinema).forEach { (name, times) ->
                        val identity = CinemaIdentities.forScreening(city, name)
                        val title = localizedCinemaName(name, city, state.theaters)
                        CinemaHeading(title, times.first(), identity?.let { { openCinema(it.id) } })
                        FlowRowChips(times, context, title, movie.localizedTitle()) { vm.rememberTicketScreening(movie, it) }
                    }
                    choices?.failed == true -> TextButton(onClick = { retryRead(choices) }) { Text(localizedCopy("Retry")) }
                    else -> {
                        if (!day.failed && recovery?.failed != true)
                            Text(stringResource(R.string.copy_no_screenings_date, date), color = muted)
                        val neighbors = state.cities.find { it.name == city }?.neighboringCities.orEmpty()
                        rankedAlternatives(choices?.value.orEmpty(), selection, neighbors).forEach { (other, day) ->
                            OutlinedButton(onClick = { city = other; chosenDate = day.toString() }) {
                                Text((if (other == city) localizedCopy("Next showing") else localizedCityName(other, state.cities)) +
                                    " · " + day.format(formatter))
                            }
                        }
                    }
                }
            }
        }
    }
    if (pickingCity) CityPickerDialog(state.copy(selectedCity = city), stringResource(R.string.copy_choose_a_city),
        stringResource(R.string.copy_done), onDismiss = { pickingCity = false }, onSelectCity = { city = it; pickingCity = false })
    if (pickingDate) FilmDatePicker(selection.date, today, { pickingDate = false }) { chosenDate = it.toString() }
    if (filtering) ShowtimeFilterDialog(state.copy(selectedCity = city), vm) { filtering = false }
    if (editingAlert && alert != null) TicketAlertOverrideDialog(alert.criteriaOverrides, state.ticketAlertPreferences,
        state.preferences.location, { editingAlert = false }) { vm.saveTicketAlertCriteria(id, it); editingAlert = false }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FilmHeader(movie: Movie, showBackdrop: Boolean, upcoming: Boolean, inCatalog: Boolean) {
    val locale = LocalConfiguration.current.locales[0]
    val poster: @Composable () -> Unit = {
        MovieArtwork(movie.localizedPoster(), movie.localizedTitle(),
            Modifier.size(104.dp, 152.dp).shadow(9.dp, MaterialTheme.shapes.medium).background(MaterialTheme.colorScheme.surface))
    }
    val copy: @Composable () -> Unit = {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (inCatalog) {
                Text(stringResource(if (upcoming) R.string.copy_coming_soon else R.string.copy_now_playing).uppercase(locale),
                    color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge,
                    letterSpacing = if (prefersHebrew()) 0.sp else 1.2.sp)
            }
            Text(movie.localizedTitle(), style = MaterialTheme.typography.headlineSmall)
            val duration = movie.runtime.takeIf { it > 0 } ?: movie.runtimeMinutes
            val info = listOfNotNull(movie.year.takeIf { it > 0 }?.toString(),
                duration?.takeIf { it > 0 }?.let { localizedCopy("$it min") })
            if (info.isNotEmpty()) Text(info.joinToString("  •  "), color = MaterialTheme.colorScheme.onSurfaceVariant)
            movie.releaseDate?.takeIf(String::isNotBlank)?.let {
                Text(stringResource(R.string.copy_film_release_date, it), style = MaterialTheme.typography.bodySmall)
            }
        }
    }
    BoxWithConstraints(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large)
        .background(MaterialTheme.colorScheme.surface)) {
        if (maxWidth < 295.dp || LocalConfiguration.current.fontScale >= 1.3f) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) { copy(); poster() }
        } else {
            if (showBackdrop && !movie.backdropSrc.isNullOrBlank()) {
                MovieArtwork(movie.backdropSrc, movie.localizedTitle(), Modifier.matchParentSize())
                Box(Modifier.matchParentSize().background(Brush.verticalGradient(
                    0f to Color.Transparent, .38f to Color.Black.copy(.68f), 1f to Color(0xff19181c))))
            }
            Row(Modifier.fillMaxWidth().heightIn(min = if (showBackdrop && !movie.backdropSrc.isNullOrBlank()) 248.dp else 180.dp)
                .padding(14.dp), verticalAlignment = Alignment.Bottom) {
                poster()
                Box(Modifier.weight(1f).padding(start = 14.dp, bottom = 4.dp)) { copy() }
            }
        }
    }
    if (movie.genres.isNotEmpty()) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(7.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            movie.genres.forEach { genre ->
                Surface(shape = androidx.compose.foundation.shape.CircleShape, color = MaterialTheme.colorScheme.surfaceContainerHigh) {
                    Text(localizedCopy(genre), Modifier.padding(horizontal = 12.dp, vertical = 5.dp),
                        style = MaterialTheme.typography.labelMedium)
                }
            }
        }
    }
}

@Composable
private fun ShareFilm(vm: KartiseretViewModel, request: ShareRequest) {
    val context = LocalContext.current
    val hebrew = prefersHebrew()
    val scope = rememberCoroutineScope()
    var busy by remember(request) { mutableStateOf(false) }
    var failed by remember(request) { mutableStateOf(false) }
    IconButton(enabled = !busy, onClick = {
        busy = true
        scope.launch {
            val url = screenRequestOrNull {
                if (BuildConfig.FLAVOR == "fixture") "https://invalid.local/${request.movieCode}"
                else vm.api.shareShowtimes(request, hebrew)
            }
            busy = false
            if (url == null) failed = true else share(context, url)
        }
    }) {
        if (busy) CircularProgressIndicator(Modifier.size(20.dp))
        else Icon(Icons.Default.Share, localizedCopy("Share film"))
    }
    if (failed) AlertDialog(onDismissRequest = { failed = false },
        title = { Text(localizedCopy("Could not share this selection")) },
        text = { Text(localizedCopy("Try again or share just the film without filters.")) },
        confirmButton = { TextButton(onClick = {
            failed = false
            val prefix = if (hebrew) "/he" else ""
            share(context, "https://${BuildConfig.APP_LINK_HOST}$prefix/${request.movieCode}")
        }) { Text(localizedCopy("Share film")) } },
        dismissButton = { TextButton(onClick = { failed = false }) { Text(stringResource(R.string.copy_cancel)) } })
}

@Composable
internal fun FilmDatePicker(day: LocalDate, today: LocalDate, dismiss: () -> Unit, pick: (LocalDate) -> Unit) {
    val context = LocalContext.current
    DisposableEffect(day, today, context) {
        val start = day.coerceIn(today, today.plusDays(179))
        val picker = android.app.DatePickerDialog(context, { _, year, month, date ->
            pick(LocalDate.of(year, month + 1, date))
        }, start.year, start.monthValue - 1, start.dayOfMonth)
        // The platform picker interprets bounds in the device zone, even when cinema days are Israeli.
        val zone = ZoneId.systemDefault()
        picker.datePicker.minDate = today.atStartOfDay(zone).toInstant().toEpochMilli()
        picker.datePicker.maxDate = today.plusDays(179).atStartOfDay(zone).toInstant().toEpochMilli()
        picker.setOnDismissListener { dismiss() }
        picker.show()
        onDispose { picker.setOnDismissListener(null); picker.dismiss() }
    }
}

@Composable
internal fun NearbySchedules(vm: KartiseretViewModel, state: KartiseretState, category: ReleaseCategory) {
    val city = state.selectedCity
    val date = state.selectedDate
    val neighbors = state.cities.firstOrNull { it.name == city }?.neighboringCities.orEmpty()
        .filter { it != city && it in ALL_CITIES }.distinct().take(5)
    val ids = moviesInReleaseCategory(state.nowPlaying, category, KartiseretApi.cinemaDay().year).map { it.tmdbId }.toSet()
    val preferences = state.preferences.showtimePreferences
    var matches by remember(city, date, neighbors, ids, preferences) { mutableStateOf(emptyList<String>()) }
    LaunchedEffect(city, date, neighbors, ids, preferences) {
        if (ids.isEmpty()) return@LaunchedEffect
        val checks = neighbors.map { other ->
            async {
                val rows = screenRequestOrNull { vm.screenings(other, date) }.orEmpty()
                other.takeIf { rows.any { it.tmdbId in ids && isUpcoming(it) && matchesRowPreferences(it, preferences) } }
            }
        }
        matches = checks.mapNotNull { it.await() }
    }
    if (matches.isNotEmpty()) Column(Modifier.padding(horizontal = 18.dp)) {
        Text(localizedCopy("Try a nearby city"), style = MaterialTheme.typography.titleMedium)
        matches.forEach { other ->
            OutlinedButton(onClick = { vm.selectCity(other) }) { Text(localizedCityName(other, state.cities)) }
        }
    }
}
