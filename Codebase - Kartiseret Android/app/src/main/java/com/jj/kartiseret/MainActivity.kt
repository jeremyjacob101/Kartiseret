package com.jj.kartiseret

import androidx.compose.ui.res.stringResource
import androidx.compose.ui.graphics.luminance

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items as gridItems
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.ViewList
import androidx.compose.material.icons.automirrored.filled.HelpOutline
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.produceState
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*
import androidx.compose.ui.window.DialogProperties
import androidx.core.graphics.toColorInt
import androidx.core.net.toUri
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavType
import androidx.navigation.compose.*
import androidx.navigation.navArgument
import androidx.browser.customtabs.CustomTabsIntent
import coil.compose.AsyncImage
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.first
import java.security.SecureRandom
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Base64

private val canvas = Color(0xff212121)
private val surface = Color(0xff303030)
private val raised = Color(0xff393939)
private val LocalKartiseretAccent = compositionLocalOf { Color(0xffa66ae3) }
private val violet: Color @Composable get() = LocalKartiseretAccent.current
private val secondaryText = Color.White.copy(alpha = .68f)
private data class IncomingLinkIntent(val sequence: Long, val uri: Uri?, val ticketReminderId: String? = null, val appleAuthCode: String? = null)

private fun appleAuthCode(intent: Intent?): String? {
    val uri = intent?.data ?: return null
    if (uri.scheme != "kartiseret" || uri.host != "auth-complete" || uri.path.orEmpty() !in setOf("", "/")) return null
    val codes = uri.getQueryParameters("code")
    if (uri.queryParameterNames != setOf("code") || codes.size != 1) return null
    return codes.single().takeIf(NativeAuthPkce::isValidCode)
}

class MainActivity : ComponentActivity() {
    private val incoming = androidx.compose.runtime.mutableStateOf<IncomingLinkIntent?>(null)
    private var incomingSequence = 0L
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
        if (savedInstanceState == null) incoming.value = IncomingLinkIntent(
            ++incomingSequence,
            intent?.data,
            intent?.getStringExtra(TicketReminderScheduler.EXTRA_TICKET_REMINDER_ID),
            appleAuthCode(intent)
        )
        setContent { KartiseretApp(incoming.value) }
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        incoming.value = IncomingLinkIntent(
            ++incomingSequence,
            intent.data,
            intent.getStringExtra(TicketReminderScheduler.EXTRA_TICKET_REMINDER_ID),
            appleAuthCode(intent)
        )
    }
}

@Composable
private fun KartiseretApp(incoming: IncomingLinkIntent?) {
    val vm: KartiseretViewModel = viewModel()
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current
    DisposableEffect(lifecycle) {
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_RESUME) vm.refreshCinemaDay()
        }
        lifecycle.lifecycle.addObserver(observer)
        onDispose { lifecycle.lifecycle.removeObserver(observer) }
    }
    val raw by vm.state.collectAsState()
    val state = remember(raw) { raw.withDisplayRules() }
    val guestLanguage = incoming?.uri?.takeIf { !state.isSignedIn && it.scheme == "https" &&
        it.host == BuildConfig.APP_LINK_HOST && (it.path == "/he" || it.path?.startsWith("/he/") == true) }?.let { "he" }
    LocalizedKartiseret(state.preferences.language ?: guestLanguage) {
        KartiseretNavigation(incoming, vm, state)
    }
}

@Composable
private fun LocalizedKartiseret(language: String?, content: @Composable () -> Unit) {
    val context = LocalContext.current
    val configuration = androidx.compose.ui.platform.LocalConfiguration.current
    val locale = language?.takeIf { it == "en" || it == "he" }?.let(java.util.Locale::forLanguageTag)
    val currentResources = androidx.compose.ui.platform.LocalResources.current
    val currentDirection = androidx.compose.ui.platform.LocalLayoutDirection.current
    val localized = remember(context, configuration, locale) {
        if (locale == null) configuration else android.content.res.Configuration(configuration).apply {
            setLocale(locale)
            setLayoutDirection(locale)
        }
    }
    val resources = remember(context, localized, currentResources, locale) {
        if (locale == null) currentResources else context.createConfigurationContext(localized).resources
    }
    CompositionLocalProvider(
        androidx.compose.ui.platform.LocalConfiguration provides localized,
        androidx.compose.ui.platform.LocalResources provides resources,
        androidx.compose.ui.platform.LocalLayoutDirection provides
            when (locale?.language) {
                "he", "iw" -> androidx.compose.ui.unit.LayoutDirection.Rtl
                "en" -> androidx.compose.ui.unit.LayoutDirection.Ltr
                else -> currentDirection
            },
        content = content
    )
}

@Composable
private fun KartiseretNavigation(incoming: IncomingLinkIntent?, vm: KartiseretViewModel, state: KartiseretState) {
    val nav = rememberNavController()
    val context = LocalContext.current
    var giveawayLanguageOverride by rememberSaveable { mutableStateOf<Boolean?>(null) }
    val backStack by nav.currentBackStackEntryAsState()
    val currentRoute = backStack?.destination?.route.orEmpty()
    val tab = when {
        currentRoute.startsWith("showtimes") -> AppTab.SHOWTIMES
        currentRoute.startsWith("cinematheques") || currentRoute.startsWith("cinema/") -> AppTab.CINEMATHEQUES
        currentRoute.startsWith("you") || currentRoute.startsWith("account/") -> AppTab.YOU
        else -> AppTab.DISCOVER
    }
    // Scaffold composes NavHost during layout. A locally resolved link can
    // arrive before that first layout, including after activity recreation.
    suspend fun awaitNavigation() {
        if (nav.currentBackStackEntry == null) nav.currentBackStackEntryFlow.first()
    }

    suspend fun routeIncoming() {
        val authCode = incoming?.appleAuthCode
        if (authCode != null) {
            try {
                vm.completeAppleSignIn(authCode)
                nav.navigate("you") { popUpTo("discover") { inclusive = false }; launchSingleTop = true }
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                android.widget.Toast.makeText(context, localizedCopy(context, failure.message ?: "Apple sign-in could not be completed. Start again."), android.widget.Toast.LENGTH_LONG).show()
            }
            return
        }
        val reminderTicketId = incoming?.ticketReminderId
        if (reminderTicketId != null && runCatching { java.util.UUID.fromString(reminderTicketId) }.isSuccess) {
            nav.navigate("account/tickets/${Uri.encode(reminderTicketId)}") { launchSingleTop = true }
            return
        }
        val uri = incoming?.uri ?: return
        val link = runCatching { java.net.URI(uri.toString()) }.getOrNull() ?: return
        if (link.scheme == "https" && link.host == BuildConfig.APP_LINK_HOST && link.userInfo == null && link.port == -1) {
            vm.consumePendingMovieLink()
            siteInformationUrl(link)?.let {
                openExternal(context, it)
                return
            }
            val callback = uri
            if (callback.path == "/user" && callback.getQueryParameter("linked") == "android") {
                nav.navigate("account/security") { launchSingleTop = true }
                return
            }
            if (callback.path == "/user" && callback.getQueryParameter("linkError") == "android") {
                nav.navigate("account/security") { launchSingleTop = true }
                android.widget.Toast.makeText(context, localizedCopy(context, "Your Apple account could not be connected."), android.widget.Toast.LENGTH_LONG).show()
                return
            }
            vm.state.first { !it.accountLoading }
            val route = vm.resolveLink(link)
            route?.let(vm::applyLink)
            when (route) {
                is IncomingRoute.Tab -> nav.navigate(route.tab.route()) { launchSingleTop = true }
                is IncomingRoute.Catalog -> nav.navigate("catalog/${if (route.soon) "soon" else "now"}") { launchSingleTop = true }
                is IncomingRoute.Movie -> {
                    nav.navigate("discover") { popUpTo("discover") { inclusive = false }; launchSingleTop = true }
                }
                is IncomingRoute.CityShowtimes -> nav.navigate("showtimes") { launchSingleTop = true }
                is IncomingRoute.Account -> {
                    val current = vm.state.first { !it.accountLoading }
                    val destination = if (current.isSignedIn || route.page == "preferences") "account/${route.page}" else "you"
                    nav.navigate(destination) { launchSingleTop = true }
                }
                IncomingRoute.Tickets -> nav.navigate("account/tickets") { launchSingleTop = true }
                is IncomingRoute.Giveaway -> {
                    giveawayLanguageOverride = route.isHebrew
                    nav.navigate("giveaway") { launchSingleTop = true }
                }
                is IncomingRoute.PublicCode -> Unit
                is IncomingRoute.Cinema -> nav.navigate("cinema/${Uri.encode(route.id)}")
                is IncomingRoute.EmailAction -> nav.navigate("account/email-action") { launchSingleTop = true }
                is IncomingRoute.Delete -> nav.navigate("account/delete")
                null -> {
                    // A short code may not resolve while the API is unavailable.
                    val code = parseIncomingLink(link, state.selectedCity) as? IncomingRoute.PublicCode
                    if (code != null && BuildConfig.FLAVOR != "fixture") {
                        openExternal(context, publicShareUrl("/${code.code}", link.path.startsWith("/he/")))
                    } else {
                        android.widget.Toast.makeText(context, localizedCopy(context, "This Kartiseret link is available on the website."), android.widget.Toast.LENGTH_SHORT).show()
                    }
                }
            }
        }
    }

    // Discover can be composed behind a deep link. Don't request its banner
    // until we know the user is actually landing there.
    val hasLink = incoming?.uri != null || incoming?.ticketReminderId != null
    var routing by remember(incoming?.sequence) { mutableStateOf(hasLink) }
    LaunchedEffect(incoming?.sequence) {
        if (hasLink) {
            awaitNavigation()
            try { routeIncoming() } finally { routing = false }
        }
    }

    val linkedMovies = if (state.pendingMovieCode == null) emptyList() else state.allMovies
    LaunchedEffect(state.pendingMovieCode, linkedMovies, state.catalogLoaded, state.programmeLoading) {
        val code = state.pendingMovieCode ?: return@LaunchedEffect
        awaitNavigation()
        val item = linkedMovies.firstOrNull { it.movieCode == code }
        if (item != null) {
            vm.consumePendingMovieLink()
            nav.navigate("movie/${item.tmdbId}?shared=true") { launchSingleTop = true }
        } else if (state.catalogLoaded && !state.programmeLoading) {
            if (state.programmeError == null) vm.loadCinematheques()
            val latest = vm.state.value
            if (latest.pendingMovieCode == code && !latest.programmeLoading && latest.allMovies.none { it.movieCode == code })
                vm.markPendingMovieLinkUnavailable()
        }
    }

    val appAccent = remember(state.preferences.siteColor) {
        runCatching { Color(state.preferences.siteColor.toColorInt()) }.getOrDefault(Color(0xffa66ae3))
    }
    CompositionLocalProvider(LocalKartiseretAccent provides appAccent) {
    val base = Typography()
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = appAccent, secondary = appAccent, background = canvas, surface = surface,
            onPrimary = if (appAccent.luminance() > .18f) Color.Black else Color.White,
            surfaceVariant = surface, surfaceContainer = surface, surfaceContainerHigh = raised,
            onSurface = Color(0xfff5f1fa), onSurfaceVariant = Color(0xffc8c1cf),
            secondaryContainer = appAccent.copy(alpha = .23f), onSecondaryContainer = Color.White,
            outline = Color(0xff716b79), outlineVariant = Color(0xff49464f)
        ),
        typography = base.copy(
            headlineLarge = base.headlineLarge.copy(fontWeight = FontWeight.ExtraBold, letterSpacing = (-.7).sp),
            headlineSmall = base.headlineSmall.copy(fontWeight = FontWeight.Bold, letterSpacing = (-.4).sp),
            titleLarge = base.titleLarge.copy(fontWeight = FontWeight.Bold, letterSpacing = (-.3).sp),
            titleMedium = base.titleMedium.copy(fontWeight = FontWeight.SemiBold),
            labelLarge = base.labelLarge.copy(fontWeight = FontWeight.Bold)
        ),
        shapes = Shapes(small = RoundedCornerShape(12.dp), medium = RoundedCornerShape(16.dp), large = RoundedCornerShape(20.dp))
    ) {
        Scaffold(
            containerColor = canvas,
            bottomBar = {
                if (currentRoute !in listOf("account/preferences", "account/alerts", "account/watches", "account/letterboxd", "account/security", "account/delete", "account/help") && !currentRoute.startsWith("movie/") && !currentRoute.startsWith("cinema/")) {
                    NavigationBar(containerColor = Color(0xff181818)) {
                        listOf(AppTab.DISCOVER, AppTab.SHOWTIMES, AppTab.CINEMATHEQUES, AppTab.YOU).forEach { item ->
                            NavigationBarItem(
                                selected = tab == item,
                                onClick = { nav.navigate(item.route()) { launchSingleTop = true; restoreState = true; popUpTo("discover") { saveState = true } } },
                                icon = { Icon(item.icon(), contentDescription = stringResource(item.labelId)) },
                                label = { Text(stringResource(item.labelId), maxLines = 1) }
                            )
                        }
                    }
                }
            }
        ) { insets ->
            NavHost(navController = nav, startDestination = "discover", modifier = Modifier.padding(insets)) {
        composable("giveaway") {
            val giveawayIsHebrew = giveawayLanguageOverride ?: prefersHebrew()
            LocalizedKartiseret(if (giveawayIsHebrew) "he" else "en") {
                GiveawayScreen(
                    vm = vm,
                    isHebrew = giveawayIsHebrew,
                    onBack = { nav.popBackStack() }
                )
            }
        }
        composable("discover") { entry ->
                    val resolvingMovie = state.pendingMovieCode != null && state.pendingMovieLinkError == null
                    DiscoverScreen(state, vm, showBanner = !routing && !resolvingMovie && backStack == entry,
                        openMovie = { nav.navigate("movie/${it.tmdbId}") },
                        openCatalog = { nav.navigate("catalog/$it") },
                        openGiveaway = { giveawayLanguageOverride = null; nav.navigate("giveaway") })
                }
                composable("catalog/{mode}", arguments = listOf(navArgument("mode") { type = NavType.StringType })) { entry ->
                    CatalogScreen(entry.arguments?.getString("mode"), state, vm, { nav.popBackStack() }) { nav.navigate("movie/${it.tmdbId}") }
                }
                composable("showtimes") { ShowtimeScreen(state, vm, openMovie = { nav.navigate("movie/${it.tmdbId}") }, openCinema = { nav.navigate("cinema/${Uri.encode(it)}") }) }
                composable("cinematheques") { CinemathequesScreen(state, vm, openMovie = { nav.navigate("movie/${it.tmdbId}") }, openCinema = { nav.navigate("cinema/${Uri.encode(it)}") }) }
                composable("cinema/{id}", arguments = listOf(navArgument("id") { type = NavType.StringType })) { entry ->
                    val id = Uri.decode(entry.arguments?.getString("id").orEmpty())
                    LaunchedEffect(id) { vm.loadCinema(id) }
                    CinemaDetailScreen(vm, state, id, hiddenMovieIds = state.displayRules.filter { it.treatment == "remove" }.mapTo(mutableSetOf(), DisplayRule::tmdbId), onBack = { nav.popBackStack() }, openMovie = { nav.navigate("movie/${it.tmdbId}") })
                }
                composable("movie/{id}?shared={shared}", arguments = listOf(navArgument("id") { type = NavType.StringType },
                    navArgument("shared") { type = NavType.BoolType; defaultValue = false })) { entry ->
                    val id = entry.arguments?.getString("id")
                    val movie = state.movie(id)
                    val link = state.incomingMovie?.takeIf { entry.arguments?.getBoolean("shared") == true && it.movieCode == movie?.movieCode }
                    MovieScreen(state, vm, movie, link, onBack = { nav.popBackStack() },
                        openCinema = { nav.navigate("cinema/${Uri.encode(it)}") },
                        openAccount = { nav.navigate("you") { popUpTo("discover") } })
                }
                composable("you") { AccountScreen(state, vm, navigate = { nav.navigate("account/$it") }, openWeb = { openExternal(context, it) }) }
                composable("account/email-action") {
                    PasswordActionScreen(state.pendingEmailAction, PasswordMode.EMAIL_ACTION, vm) {
                        vm.clearEmailAction()
                        nav.popBackStack()
                    }
                }
                composable("account/password-reset") {
                    PasswordActionScreen(null, PasswordMode.REQUEST, vm) { nav.popBackStack() }
                }
                composable("account/password-change") {
                    PasswordActionScreen(null, PasswordMode.CHANGE, vm) { nav.popBackStack() }
                }
                composable("account/password-setup") {
                    PasswordActionScreen(null, PasswordMode.SETUP, vm, initialEmail = state.user?.email) { nav.popBackStack() }
                }
                composable("account/tickets") { MyTicketsScreen(vm, state.user?.id, state.selectedCity, prefersHebrew()) { nav.popBackStack() } }
                composable("account/tickets/{ticketId}", arguments = listOf(navArgument("ticketId") { type = NavType.StringType })) { entry ->
                    val ticketId = entry.arguments?.getString("ticketId")
                    MyTicketsScreen(vm, state.user?.id, state.selectedCity, prefersHebrew(), ticketId) { nav.popBackStack() }
                }
                composable("account/help") { HelpScreen(onBack = { nav.popBackStack() }, openWeb = { openExternal(context, it) }) }
                composable("account/preferences") { PreferencesScreen(state, vm, onBack = { nav.popBackStack() }) }
                composable("account/alerts") { TicketAlertsScreen(state, vm, onBack = { nav.popBackStack() }) }
                composable("account/watches") { WatchesScreen(state, vm, onBack = { nav.popBackStack() }) }
                composable("account/letterboxd") { LetterboxdScreen(state, vm, onBack = { nav.popBackStack() }) }
                composable("account/security") { SecurityScreen(state, vm, onBack = { nav.popBackStack() }, openWeb = { openExternal(context, it) }, openPassword = { nav.navigate("account/$it") }) }
                composable("account/delete") { DeleteConfirmationScreen(state, vm, onBack = { nav.popBackStack() }) }
            }
        }
    }
    }
}

private fun AppTab.route() = when (this) { AppTab.DISCOVER -> "discover"; AppTab.SHOWTIMES -> "showtimes"; AppTab.CINEMATHEQUES -> "cinematheques"; AppTab.YOU -> "you" }
private val AppTab.labelId get() = when (this) {
    AppTab.DISCOVER -> R.string.copy_discover
    AppTab.SHOWTIMES -> R.string.copy_showtimes
    AppTab.CINEMATHEQUES -> R.string.copy_cinematheques
    AppTab.YOU -> R.string.copy_you
}
@Composable private fun AppTab.icon() = when (this) { AppTab.DISCOVER -> Icons.Default.AutoAwesome; AppTab.SHOWTIMES -> Icons.Default.ConfirmationNumber; AppTab.CINEMATHEQUES -> Icons.Default.Theaters; AppTab.YOU -> Icons.Default.AccountCircle }

@Composable internal fun ScreenHeader(title: String, subtitle: String? = null, back: (() -> Unit)? = null, action: (@Composable RowScope.() -> Unit)? = null) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        if (back != null) IconButton(onClick = back) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = localizedCopy("Back")) }
        Column(Modifier.weight(1f)) {
            Text(localizedCopy(title), style = if (back == null) MaterialTheme.typography.headlineLarge else MaterialTheme.typography.headlineSmall)
            if (subtitle != null) Text(localizedCopy(subtitle), color = MaterialTheme.colorScheme.onSurfaceVariant,
                fontSize = 13.sp, lineHeight = 18.sp, modifier = Modifier.padding(top = 3.dp))
        }
        if (action != null) Row(content = action)
    }
}

internal suspend fun <T> screenRequestOrNull(block: suspend () -> T): T? = try {
    block()
} catch (cancelled: kotlinx.coroutines.CancellationException) {
    throw cancelled
} catch (_: Exception) {
    null
}

@Composable private fun GiveawayScreen(
    vm: KartiseretViewModel,
    isHebrew: Boolean,
    onBack: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var retry by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(true) }
    var loadFailed by remember { mutableStateOf(false) }
    var campaign by remember { mutableStateOf<GiveawayCampaign?>(null) }
    var email by remember { mutableStateOf("") }
    var submitting by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<String?>(null) }
    val context = LocalContext.current
    var nowMillis by remember { mutableLongStateOf(System.currentTimeMillis()) }
    val endsAtMillis = giveawayDeadlineMillis(campaign?.endsAt)
    val acceptsEntries = !loadFailed && campaign?.status == "active" &&
        endsAtMillis != null && endsAtMillis > nowMillis

    LaunchedEffect(vm, retry) {
        while (true) {
            if (campaign == null) loading = true
            val loaded = screenRequestOrNull { vm.giveaway() }
            if (loaded == null) {
                loadFailed = true
            } else {
                campaign = loaded
                loadFailed = false
            }
            loading = false
            val remaining = campaign?.endsAt?.let { giveawayDeadlineMillis(it)?.minus(System.currentTimeMillis()) }
            val waitMillis = remaining?.takeIf { campaign?.status == "active" && it > 0 }
                ?.coerceAtMost(30_000L) ?: 30_000L
            kotlinx.coroutines.delay(waitMillis.coerceAtLeast(1L))
            nowMillis = System.currentTimeMillis()
        }
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        ScreenHeader(
            stringResource(R.string.copy_launch_giveaway),
            back = onBack
        )
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Image(
                painter = androidx.compose.ui.res.painterResource(if (isHebrew) R.drawable.launch_he else R.drawable.launch_en),
                contentDescription = localizedCopy("Win two movie tickets"),
                modifier = Modifier.fillMaxWidth().aspectRatio(1734f / 907f).clip(RoundedCornerShape(16.dp))
            )
            Text(localizedCopy("To celebrate Kartiseret’s launch, one winner will receive two movie tickets."),
                color = MaterialTheme.colorScheme.onSurfaceVariant)
            formatGiveawayDeadline(campaign?.endsAt, isHebrew)?.let { formatted ->
                Text(if (isHebrew) "מועד סיום ההרשמה $formatted (שעון ישראל)" else "Entries close $formatted (IST)")
            }
            when {
                loading && campaign == null -> CircularProgressIndicator()
                loadFailed -> {
                    Text(localizedCopy("Something went wrong. Please try again."), color = MaterialTheme.colorScheme.error)
                    TextButton(onClick = { retry++ }) { Text(stringResource(R.string.copy_try_again)) }
                }
                campaign == null -> ErrorCard("Could not load the giveaway.") { retry++ }
                result == "accepted" -> {
                    Text(localizedCopy("You’re entered. Good luck!"), color = MaterialTheme.colorScheme.primary)
                    Button(onClick = onBack) { Text(localizedCopy("Explore Kartiseret")) }
                }
                campaign?.status == "upcoming" -> Text(stringResource(R.string.copy_entries_will_open_soon))
                campaign?.status == "completed" -> Text(localizedCopy("The launch giveaway has ended. Thanks for taking part!"))
                campaign?.status == "closed" || result == "closed" || !acceptsEntries ->
                    Text(stringResource(R.string.copy_entries_are_closed))
                else -> {
                    OutlinedTextField(
                        email,
                        { email = it.take(254); result = null },
                        label = { Text(stringResource(R.string.copy_email_address)) },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                        singleLine = true,
                        enabled = !submitting,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Button(enabled = email.isNotBlank() && !submitting, onClick = {
                        submitting = true
                        scope.launch {
                            result = screenRequestOrNull { vm.enterGiveaway(email) } ?: "error"
                            if (result == "accepted") email = ""
                            submitting = false
                        }
                    }) {
                        Text(stringResource(if (submitting) R.string.copy_submitting else R.string.copy_enter_giveaway))
                    }
                    when (result) {
                        "invalid" -> Text(stringResource(R.string.copy_enter_a_valid_email_address), color = MaterialTheme.colorScheme.error)
                        "limited" -> Text(stringResource(R.string.copy_too_many_attempts_try_again_later), color = MaterialTheme.colorScheme.error)
                        "error" -> Text(stringResource(R.string.copy_could_not_submit_your_entry_try_again), color = MaterialTheme.colorScheme.error)
                    }
                }
            }
            TextButton(onClick = {
                val id = if (isHebrew) "f2baa12df3f7ee1603417ec69448a23d" else "2400a18faa794145f98b2984a01590d3"
                openExternal(context, "https://gist.github.com/jeremyjacob101/$id")
            }) { Text(localizedCopy("Giveaway terms and privacy")) }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun DiscoverScreen(state: KartiseretState, vm: KartiseretViewModel, showBanner: Boolean, openMovie: (Movie) -> Unit, openCatalog: (String) -> Unit, openGiveaway: () -> Unit) {
    val bannerAllowed by rememberUpdatedState(showBanner)
    val campaign by produceState<GiveawayCampaign?>(null, vm) {
        while (true) {
            if (!bannerAllowed) snapshotFlow { bannerAllowed }.first { it }
            val loaded = screenRequestOrNull { vm.giveaway() }
            val remaining = (giveawayDeadlineMillis(loaded?.endsAt) ?: 0L) - System.currentTimeMillis()
            value = loaded?.takeIf { remaining > 0 }
            kotlinx.coroutines.delay(if (remaining > 0) minOf(remaining, 30_000L) else 30_000L)
        }
    }
    var promotions by remember { mutableStateOf(false) }
    if (state.isAdmin && promotions) CatalogEditor(vm) { promotions = false }
    val query = state.query.trim()
    val filteredNow = vm.visibleMovies(false)
    val filteredSoon = vm.visibleMovies(true)
    val year = KartiseretApi.cinemaDay().year
    val searchMatches = remember(query, state.nowPlaying, state.comingSoon, state.scheduleMovies, state.searchResults, state.displayRules, state.preferences.hideReReleases) {
        if (query.isBlank()) return@remember emptyList<Movie>()
        rankedSearch((filteredNow + filteredSoon + state.scheduleMovies + state.searchResults.map { it.asMovie() })
            .filter(vm::isMovieVisible), query)
    }
    LaunchedEffect(query.isNotEmpty()) {
        if (query.isNotEmpty()) vm.loadCinematheques()
    }
    PullToRefreshBox(isRefreshing = state.catalogLoading && state.nowPlaying.isNotEmpty(), onRefresh = { vm.refreshPublic() }) {
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 18.dp)) {
        item {
            Column(Modifier.fillMaxWidth().background(Brush.linearGradient(listOf(raised, canvas)))
                .padding(horizontal = 18.dp, vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(stringResource(R.string.copy_israeli_cinema_all_in_one_place),
                    color = violet, fontSize = 11.sp, lineHeight = 16.sp,
                    fontWeight = FontWeight.Bold, letterSpacing = if (prefersHebrew()) 0.sp else 1.1.sp)
                Text(stringResource(R.string.discover_heading), style = MaterialTheme.typography.headlineLarge)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.LocationOn, null, tint = secondaryText, modifier = Modifier.size(17.dp))
                    Spacer(Modifier.width(5.dp))
                    Text(stringResource(R.string.copy_city_discover, localizedCityName(state.selectedCity, state.cities)),
                        color = secondaryText, fontSize = 14.sp, lineHeight = 19.sp)
                }
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = { openCatalog("now") }, contentPadding = PaddingValues(horizontal = 16.dp)) {
                        Icon(Icons.Default.Theaters, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(7.dp))
                        Text(stringResource(R.string.copy_now_playing))
                    }
                    OutlinedButton(onClick = { openCatalog("soon") }, contentPadding = PaddingValues(horizontal = 16.dp)) {
                        Icon(Icons.Default.CalendarMonth, null, Modifier.size(18.dp))
                        Spacer(Modifier.width(7.dp))
                        Text(stringResource(R.string.copy_coming_soon))
                    }
                }
            }
        }
        item { SearchBox(state.query, vm::setQuery) }
        if (state.isAdmin && query.isBlank()) item {
            TextButton(onClick = { promotions = true }, modifier = Modifier.padding(horizontal = 16.dp)) {
                Text(localizedCopy("Homepage promotions"))
            }
        }
        if (query.isBlank() && campaign?.status == "active" && campaign?.announcementEnabled == true) item {
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 5.dp)
                .clip(MaterialTheme.shapes.medium).background(surface).clickable(onClick = openGiveaway)
                .padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.CardGiftcard, null, tint = violet)
                Text(localizedCopy("Win 2 movie tickets! Enter our launch giveaway"), Modifier.weight(1f).padding(horizontal = 10.dp),
                    fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = secondaryText)
            }
        }
        if (query.isBlank()) state.featured?.let { featured ->
            item {
                val slides = remember(featured, filteredNow, filteredSoon, state.cinemaDay) {
                    featured.slides(moviesInReleaseCategory(filteredNow, ReleaseCategory.NEW_RELEASES, year),
                        moviesInReleaseCategory(filteredSoon, ReleaseCategory.NEW_RELEASES, year), KartiseretApi.cinemaDay())
                }
                FeaturedShelf(slides, openMovie)
            }
        }
        if (state.error != null) item { ErrorCard(state.error) { vm.refreshPublic(); vm.clearError() } }
        state.pendingMovieLinkError?.let { message -> item {
            Column {
                InlineMessage(message, isError = true)
                val context = LocalContext.current
                val page = movieWebUrl(state.pendingMovieCode, prefersHebrew())
                if (page != null && BuildConfig.FLAVOR != "fixture") {
                    TextButton(onClick = { openExternal(context, page) }, modifier = Modifier.padding(start = 10.dp)) {
                        Text(localizedCopy("View film on the website"))
                    }
                }
                Row(Modifier.padding(start = 10.dp)) {
                    TextButton(onClick = vm::retryPendingMovieLink) { Text(stringResource(R.string.copy_try_again)) }
                    TextButton(onClick = vm::consumePendingMovieLink) { Text(stringResource(R.string.copy_close)) }
                }
            }
        } }
        if (query.isNotBlank()) {
            item { Text(stringResource(R.string.copy_search_results), Modifier.padding(horizontal = 18.dp, vertical = 6.dp), color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold) }
            if (state.programmeError != null) item { ErrorCard("Cinematheque search is temporarily unavailable.") { vm.loadCinematheques(true) } }
            if (state.searchLoading || state.programmeLoading) item { LoadingLine("Searching films…") }
            state.searchError?.let { message -> item { InlineMessage("Online title search is unavailable. $message", true) } }
            if (searchMatches.isEmpty() && !state.searchLoading && !state.programmeLoading) item { EmptyCard("No films found", "Try a different title. Online search starts after two characters.") }
            items(searchMatches, key = Movie::tmdbId) { MovieListRow(it, openMovie, state.preferences.ratingSources) }
        } else {
        item { MovieShelf("New Releases", "Now Playing", moviesInReleaseCategory(filteredNow, ReleaseCategory.NEW_RELEASES, year), openMovie, { openCatalog("now") }) }
        item { MovieShelf("Coming Soon", "On the horizon", filteredSoon, openMovie, { openCatalog("soon") }) }
        if (!state.preferences.hideReReleases) item { MovieShelf("Re-Releases", "Back on the big screen", moviesInReleaseCategory(filteredNow, ReleaseCategory.RE_RELEASES, year), openMovie, { openCatalog("again") }) }
        }
        if (state.catalogLoading && state.nowPlaying.isEmpty()) item { LoadingLine("Finding films…") }
        if (!state.catalogLoading && state.nowPlaying.isEmpty() && state.comingSoon.isEmpty()) item { EmptyCard("No movies available", "Pull to refresh the catalogs.") { vm.refreshPublic() } }
    }
}

}

@Composable private fun SearchBox(value: String, onValue: (String) -> Unit) {
    TextField(value, onValue, modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
        placeholder = { Text(stringResource(R.string.copy_search_titles_or_years)) },
        leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
        trailingIcon = { if (value.isNotEmpty()) IconButton(onClick = { onValue("") }) {
            Icon(Icons.Default.Close, contentDescription = localizedCopy("Clear search"))
        } },
        singleLine = true, shape = CircleShape,
        colors = TextFieldDefaults.colors(unfocusedContainerColor = surface, focusedContainerColor = raised,
            unfocusedIndicatorColor = Color.Transparent, focusedIndicatorColor = Color.Transparent))
}

@Composable private fun FeaturedShelf(slides: List<FeaturedSlide>, openMovie: (Movie) -> Unit) {
    if (slides.isEmpty()) return
    val pager = rememberPagerState { slides.size }
    val context = LocalContext.current
    Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(localizedCopy("Featured"), Modifier.weight(1f), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        if (slides.size > 1) Text("${pager.currentPage + 1} / ${slides.size}", color = secondaryText)
    }
    HorizontalPager(state = pager, contentPadding = PaddingValues(horizontal = 16.dp), pageSpacing = 12.dp) { index ->
        val card = Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(surface)
        when (val slide = slides[index]) {
            is FeaturedSlide.Film -> {
                val movie = slide.movie
                Box(card.clickable { openMovie(movie) }.heightIn(min = 206.dp)) {
                    movie.backdropSrc?.takeIf(String::isNotBlank)?.let { backdrop ->
                        MovieArtwork(backdrop, movie.localizedTitle(), Modifier.matchParentSize())
                    }
                    Box(Modifier.matchParentSize().background(Brush.verticalGradient(
                        listOf(Color.Black.copy(alpha = .35f), Color.Black.copy(alpha = .92f)))))
                    Row(Modifier.fillMaxWidth().padding(16.dp).align(Alignment.BottomStart),
                        verticalAlignment = Alignment.Bottom) {
                        MovieArtwork(movie.localizedPoster().ifBlank { movie.backdropSrc.orEmpty() },
                            movie.localizedTitle(), Modifier.size(98.dp, 147.dp).clip(RoundedCornerShape(14.dp)))
                        Column(Modifier.weight(1f).padding(start = 14.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                            slide.label?.let {
                                Text(localizedCopy(if (it == "sci-fi") "Sci-Fi" else it.replaceFirstChar(Char::uppercase)).uppercase(),
                                    color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp)
                            }
                            Text(movie.localizedTitle(), style = MaterialTheme.typography.titleLarge)
                            Text(localizedCopy(if (slide.onSale) "Tickets on sale" else "Coming Soon"), color = Color.White.copy(.85f))
                        }
                    }
                }
            }
            is FeaturedSlide.Promotion -> with(slide.promotion) {
                Column(card.heightIn(min = 178.dp).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    Text(body)
                    val target = promotionUrl(ctaHref, BuildConfig.API_BASE_URL)
                    if (target != null && ctaLabel != null) TextButton(onClick = { openExternal(context, target) }) { Text(ctaLabel) }
                }
            }
        }
    }
}

@Composable private fun MovieShelf(title: String, subtitle: String, movies: List<Movie>, openMovie: (Movie) -> Unit, seeAll: () -> Unit) {
    val largeText = androidx.compose.ui.platform.LocalConfiguration.current.fontScale >= 1.3f
    Column(Modifier.padding(top = 14.dp)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { Text(localizedCopy(title), color = Color.White, fontSize = 21.sp, fontWeight = FontWeight.Bold); Text(localizedCopy(subtitle), color = secondaryText, fontSize = 12.sp) }
            TextButton(onClick = seeAll) { Text(stringResource(R.string.copy_see_all)) }
        }
        if (movies.isEmpty()) Text(stringResource(R.string.copy_no_films_to_show), Modifier.padding(horizontal = 18.dp, vertical = 12.dp), color = secondaryText, fontSize = 13.sp)
        else LazyRow(contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            items(movies.take(36), key = Movie::tmdbId) { movie -> MoviePosterCard(movie, Modifier.width(if (largeText) 220.dp else 128.dp), openMovie) }
        }
    }
}

@Composable private fun MoviePosterCard(movie: Movie, modifier: Modifier = Modifier, openMovie: (Movie) -> Unit) {
    val largeText = androidx.compose.ui.platform.LocalConfiguration.current.fontScale >= 1.3f
    Column(modifier.clickable { openMovie(movie) }) {
        MovieArtwork(movie.localizedPoster(), movie.localizedTitle(), Modifier.fillMaxWidth().aspectRatio(148f / 220f).clip(RoundedCornerShape(15.dp)).background(surface))
        Spacer(Modifier.height(7.dp)); Text(movie.localizedTitle(), color = Color.White, fontWeight = FontWeight.SemiBold, maxLines = if (largeText) Int.MAX_VALUE else 2, overflow = if (largeText) TextOverflow.Clip else TextOverflow.Ellipsis, fontSize = 14.sp)
        Text(movie.year.takeIf { it > 0 }?.toString() ?: "", color = secondaryText, fontSize = 12.sp)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun CatalogScreen(mode: String?, state: KartiseretState, vm: KartiseretViewModel, onBack: () -> Unit, openMovie: (Movie) -> Unit) {
    val soon = mode == "soon"
    var query by rememberSaveable(soon) { mutableStateOf("") }
    var category by rememberSaveable(mode) { mutableStateOf(if (mode == "again") ReleaseCategory.RE_RELEASES else ReleaseCategory.NEW_RELEASES) }
    val showCategories = !soon && !state.preferences.hideReReleases
    val currentYear = KartiseretApi.cinemaDay().year
    var useGrid by rememberSaveable { mutableStateOf(true) }
    val largeText = androidx.compose.ui.platform.LocalConfiguration.current.fontScale >= 1.3f
    val catalog = vm.visibleMovies(soon).filter { !showCategories || releaseCategory(it, currentYear) == category }
    val movies = if (query.isBlank()) catalog else rankedSearch(catalog, query, Int.MAX_VALUE)
    Column(Modifier.fillMaxSize()) {
        ScreenHeader(if (soon) "Coming Soon" else "Now Playing",
            if (soon) "Upcoming cinema releases" else "Films currently in cinemas", onBack) {
            if (!largeText) IconButton(onClick = { useGrid = !useGrid }) {
                if (useGrid) Icon(Icons.AutoMirrored.Filled.ViewList, localizedCopy("List view"))
                else Icon(Icons.Default.GridView, localizedCopy("Poster grid"))
            }
        }
        if (showCategories) Box(Modifier.padding(horizontal = 16.dp)) { ReleaseCategoryPicker(category, onChange = { category = it }) }
        SearchBox(query, { query = it })
        state.error?.let { ErrorCard(it) { vm.refreshPublic() } }
        PullToRefreshBox(state.catalogLoading, { vm.refreshPublic() }, Modifier.fillMaxSize()) {
            when {
                movies.isEmpty() && !state.catalogLoading ->
                    EmptyCard("No films found", if (query.isBlank()) "The catalog is empty." else "Try another title or year.") { vm.refreshPublic() }
                useGrid && !largeText -> LazyVerticalGrid(
                    columns = GridCells.Adaptive(112.dp), contentPadding = PaddingValues(14.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(18.dp)
                ) {
                    gridItems(movies, key = Movie::tmdbId) { movie ->
                        Column {
                            MoviePosterCard(movie, Modifier.fillMaxWidth(), openMovie)
                            if (soon) movie.releaseDate?.let { Text(it, color = violet, fontSize = 12.sp) }
                        }
                    }
                }
                else -> LazyColumn(contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp)) {
                    items(movies, key = Movie::tmdbId) { movie -> MovieListRow(movie, openMovie, state.preferences.ratingSources) }
                }
            }
        }
    }
}

@Composable private fun MovieListRow(
    movie: Movie,
    openMovie: (Movie) -> Unit,
    ratingSources: List<String> = listOf("imdbRating", "rtAudienceRating", "rtCriticRating")
) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable { openMovie(movie) }.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
        MovieArtwork(movie.localizedPoster(), movie.localizedTitle(), Modifier.size(width = 72.dp, height = 106.dp).clip(RoundedCornerShape(8.dp)).background(surface))
        Column(Modifier.weight(1f).padding(start = 13.dp)) {
            Text(movie.localizedTitle(), color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
            Text(movie.compactDetails(), color = secondaryText, fontSize = 13.sp, lineHeight = 18.sp)
            movie.releaseDate?.let { Text(stringResource(R.string.copy_film_release_date, it), color = secondaryText, fontSize = 12.sp, modifier = Modifier.padding(top = 4.dp)) }
            Ratings(movie, ratingSources, linksEnabled = false)
        }
        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = localizedCopy("Open ${movie.localizedTitle()}"), tint = secondaryText)
    }
}

@Composable private fun ShowtimeScreen(state: KartiseretState, vm: KartiseretViewModel, openMovie: (Movie) -> Unit, openCinema: (String) -> Unit) {
    val context = LocalContext.current
    var choosingCity by rememberSaveable { mutableStateOf(false) }
    var showingFilters by rememberSaveable { mutableStateOf(false) }
    var choosingDate by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(state.selectedCity, state.selectedDate, state.cinemaDay) { vm.loadShowtimes() }
    var selectedReleaseCategory by rememberSaveable { mutableStateOf(ReleaseCategory.NEW_RELEASES) }
    val selectedDay = LocalDate.parse(state.selectedDate)
    val category = if (state.preferences.hideReReleases) ReleaseCategory.NEW_RELEASES else selectedReleaseCategory
    val moviesById = (state.allMovies + state.scheduleMovies).distinctBy(Movie::tmdbId).associateBy(Movie::tmdbId)
    val currentYear = KartiseretApi.cinemaDay().year
    val filtered = state.showtimes.filter { row ->
        val movie = moviesById[row.tmdbId]
        val movieCategory = movie?.let { releaseCategory(it, currentYear) } ?: ReleaseCategory.NEW_RELEASES
        val categoryMatches = movieCategory == category
        row.screeningCity == state.selectedCity && row.dateOfShowing == state.selectedDate &&
            matchesRowPreferences(row, state.preferences.showtimePreferences) && isUpcoming(row) &&
            movie != null && vm.isMovieVisible(movie) && categoryMatches
    }
        .groupBy(Screening::tmdbId).toList().sortedBy { (_, rows) -> rows.minOfOrNull { KartiseretApi.sortShowtime(it.showtime) } ?: Int.MAX_VALUE }
    LazyColumn(contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp)) {
        item {
            ScheduleHeader(
                category, !state.preferences.hideReReleases, { selectedReleaseCategory = it },
                selectedDay, state.cinemaDay, vm::setDate, { choosingDate = true },
                localizedCityName(state.selectedCity, state.cities), { choosingCity = true }, { showingFilters = true }
            )
        }
        when {
            state.scheduleError != null -> item { ErrorCard(state.scheduleError) { vm.loadShowtimes() } }
            state.scheduleLoading || (state.catalogLoading && moviesById.isEmpty()) ->
                item { LinearProgressIndicator(Modifier.fillMaxWidth(), color = violet) }
            state.error != null && moviesById.isEmpty() -> item { ErrorCard(state.error) { vm.refreshPublic() } }
            filtered.isEmpty() -> {
                item { EmptyCard("No showtimes listed", "Try another day or city.") { vm.loadShowtimes() } }
                item { NearbySchedules(vm, state, category) }
            }
            else -> items(filtered, key = { it.first }) { (movieId, rows) ->
                val movie = moviesById.getValue(movieId)
                Column(Modifier.fillMaxWidth().padding(top = 18.dp)) {
                    ScheduleFilm(movie, state.preferences.ratingSources) { openMovie(movie) }
                    rows.groupBy(Screening::cinema).values.sortedBy { screenings ->
                        screenings.minOf { KartiseretApi.sortShowtime(it.showtime) }
                    }.forEach { screenings ->
                        val first = screenings.first()
                        val identity = CinemaIdentities.forScreening(first.screeningCity, first.cinema)
                        val name = localizedCinemaName(first.cinema, first.screeningCity, state.theaters)
                        Spacer(Modifier.height(10.dp))
                        CinemaHeading(name, first, identity?.let { { openCinema(it.id) } })
                        FlowRowChips(screenings.sortedBy { KartiseretApi.sortShowtime(it.showtime) },
                            context, name, movie.localizedTitle()) { vm.rememberTicketScreening(movie, it) }
                    }
                    HorizontalDivider(Modifier.padding(top = 21.dp), color = Color.White.copy(alpha = .10f))
                }
            }
        }
    }
    if (choosingDate) FilmDatePicker(selectedDay, KartiseretApi.cinemaDay(), { choosingDate = false }, vm::setDate)
    if (choosingCity) CityPickerDialog(
        state = state,
        title = stringResource(R.string.copy_choose_a_city),
        confirmLabel = stringResource(R.string.copy_done),
        onDismiss = { choosingCity = false },
        onSelectCity = { vm.selectCity(it); choosingCity = false }
    )
    if (showingFilters) ShowtimeFilterDialog(state, vm) { showingFilters = false }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable internal fun FlowRowChips(
    rows: List<Screening>, context: android.content.Context, cinemaName: String, movieTitle: String?, onBooking: (Screening) -> Unit
) {
    FlowRow(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(7.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
        itemVerticalAlignment = Alignment.Bottom
    ) {
        rows.forEach { row ->
            ShowtimeTicket(row, cinemaName, movieTitle) { url ->
                openExternal(context, url)
                onBooking(row)
            }
        }
    }
}

@Composable internal fun ShowtimeFilterDialog(state: KartiseretState, vm: KartiseretViewModel, onDismiss: () -> Unit) {
    val selected = state.preferences.showtimePreferences.screeningFilters.unchecked
    val venues = CinemaIdentities.all.filter { it.city == state.selectedCity }
    var excluded by remember(state.preferences.showtimePreferences) {
        mutableStateOf(state.preferences.showtimePreferences.excludedCinemaIds.toSet())
    }
    var unchecked by remember(state.preferences.showtimePreferences) { mutableStateOf(selected) }
    AlertDialog(onDismissRequest = onDismiss, title = { Text(stringResource(R.string.copy_showtime_filters)) }, text = {
        LazyColumn(Modifier.heightIn(max = 520.dp)) {
            item {
                TextButton(onClick = { unchecked = FilterGroups(); excluded = emptySet() }) {
                    Text(localizedCopy("Reset filters"))
                }
            }
            if (venues.isNotEmpty()) {
                item { Text(localizedCityName(state.selectedCity, state.cities), color = violet, fontWeight = FontWeight.Bold) }
                items(venues, key = CinemaIdentity::id) { cinema ->
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(cinema.id !in excluded, { checked ->
                            excluded = if (checked) excluded - cinema.id else excluded + cinema.id
                        })
                        Text(localizedCinemaName(cinema.displayName, cinema.city, state.theaters))
                    }
                }
            }
            FILTER_OPTIONS.forEach { (group, options) ->
                item { Text(localizedCopy(group.displayFilterName()), Modifier.padding(top = 12.dp), color = violet, fontWeight = FontWeight.Bold) }
                items(options) { option ->
                    val chosen = option !in groupValues(unchecked, group)
                    Row(Modifier.fillMaxWidth().clickable { unchecked = toggleFilter(unchecked, group, option) }.padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) { Checkbox(chosen, onCheckedChange = { unchecked = toggleFilter(unchecked, group, option) }); Text(localizedCopy(option)) }
                }
            }
        }
    }, confirmButton = { TextButton(onClick = { vm.saveShowtimeFilters(unchecked, excluded.sorted()); onDismiss() }) { Text(stringResource(R.string.copy_save)) } }, dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.copy_cancel)) } })
}

@Composable private fun CinemathequesScreen(state: KartiseretState, vm: KartiseretViewModel, openMovie: (Movie) -> Unit, openCinema: (String) -> Unit) {
    val context = LocalContext.current
    Column(Modifier.fillMaxSize()) {
        LaunchedEffect(state.selectedCity, state.cinemaDay) {
            val today = state.cinemaDay
            if (LocalDate.parse(state.selectedDate) !in today..today.plusDays(13)) vm.setDate(today)
            vm.loadCinematheques()
        }
        ScreenHeader(stringResource(R.string.copy_cinematheques), "Two-week cinema schedule")
        Box(Modifier.padding(horizontal = 16.dp)) { CitySelector(state, vm) }
        val locale = androidx.compose.ui.platform.LocalConfiguration.current.locales[0]
        val dayFormat = remember(locale) { DateTimeFormatter.ofPattern("EEE d", locale) }
        val index = (LocalDate.parse(state.selectedDate).toEpochDay() - state.cinemaDay.toEpochDay()).toInt().coerceIn(0, 13)
        val days = androidx.compose.foundation.lazy.rememberLazyListState(initialFirstVisibleItemIndex = (index - 1).coerceAtLeast(0))
        LazyRow(state = days, contentPadding = PaddingValues(horizontal = 16.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items(14) { offset ->
                val day = state.cinemaDay.plusDays(offset.toLong())
                val active = index == offset
                Surface(selected = active, onClick = { vm.setDate(day) }, shape = MaterialTheme.shapes.small,
                    color = if (active) violet else surface,
                    contentColor = if (active) MaterialTheme.colorScheme.onPrimary else secondaryText) {
                    Column(Modifier.padding(horizontal = 14.dp, vertical = 8.dp).heightIn(min = 32.dp),
                        horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(day.format(dayFormat), style = MaterialTheme.typography.labelLarge)
                        Text(day.month.getDisplayName(java.time.format.TextStyle.SHORT, locale).uppercase(locale),
                            style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
        }
        val movies = state.allMovies.filter { movie -> vm.isMovieVisible(movie) &&
            (!state.preferences.hideReReleases || releaseCategory(movie, state.cinemaDay.year) == ReleaseCategory.NEW_RELEASES)
        }.associateBy(Movie::tmdbId)
        val venues = state.cinematheques.filter { row ->
            row.dateOfShowing == state.selectedDate && row.screeningCity == state.selectedCity &&
                row.tmdbId in movies && matchesRowPreferences(row, state.preferences.showtimePreferences) && isUpcoming(row)
        }.sortedBy { KartiseretApi.sortShowtime(it.showtime) }.groupBy(Screening::cinema).toSortedMap()
        when {
            state.programmeLoading -> LinearProgressIndicator(Modifier.fillMaxWidth())
            state.programmeError != null -> ErrorCard(state.programmeError) { vm.loadCinematheques(true) }
            venues.isEmpty() -> EmptyCard("No screenings listed", "Choose another date or city.") { vm.loadCinematheques(true) }
            else -> LazyColumn(contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)) {
                items(venues.entries.toList(), key = { it.key }) { (venue, rows) ->
                    val name = localizedCinemaName(venue, state.selectedCity, state.theaters)
                    val identity = CinemaIdentities.forScreening(state.selectedCity, venue)
                    Column(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(surface).padding(14.dp)) {
                        CinemaHeading(name, rows.first(), identity?.let { { openCinema(it.id) } })
                        rows.groupBy(Screening::tmdbId).entries.forEachIndexed { position, (id, screenings) ->
                            if (position > 0) HorizontalDivider(Modifier.padding(vertical = 10.dp))
                            val movie = movies.getValue(id)
                            Row(Modifier.fillMaxWidth().clickable { openMovie(movie) }.padding(vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically) {
                                MovieArtwork(movie.localizedPoster(), movie.localizedTitle(),
                                    Modifier.size(58.dp, 86.dp).clip(MaterialTheme.shapes.small))
                                Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                                    Text(movie.localizedTitle(), style = MaterialTheme.typography.titleMedium)
                                    Text(movie.compactDetails(), color = secondaryText, fontSize = 13.sp, lineHeight = 18.sp)
                                }
                                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = secondaryText)
                            }
                            FlowRowChips(screenings, context, name, movie.localizedTitle()) { vm.rememberTicketScreening(movie, it) }
                        }
                    }
                }
            }
        }
    }
}

@Composable private fun Movie.compactDetails(): String {
    val duration = runtime.takeIf { it > 0 } ?: runtimeMinutes
    return listOfNotNull(year.takeIf { it > 0 }?.toString(), duration?.takeIf { it > 0 }?.let { localizedCopy("$it min") },
        genres.firstOrNull()?.let { localizedCopy(it) }).joinToString("  •  ")
}

@Composable private fun CinemaDetailScreen(vm: KartiseretViewModel, state: KartiseretState, id: String, hiddenMovieIds: Set<String>, onBack: () -> Unit, openMovie: (Movie) -> Unit) {
    val context = LocalContext.current
    val page = state.cinemaPage?.takeIf { it.id == id }
    val theaters = state.theaters
    var filtering by rememberSaveable { mutableStateOf(false) }
    if (filtering) ShowtimeFilterDialog(state, vm) { filtering = false }
    Column(Modifier.fillMaxSize()) {
        ScreenHeader(page?.let { localizedCinemaName(it.displayName, it.city, theaters) } ?: localizedCopy("Cinema"), page?.let { localizedCityName(it.city, state.cities) }, onBack) {
            val hebrew = prefersHebrew()
            CinemaIdentities.byId(id)?.let { cinema ->
                IconButton(onClick = {
                    val prefix = if (hebrew) "/he" else ""
                    share(context, "https://${BuildConfig.APP_LINK_HOST}$prefix${cinema.path()}")
                }) { Icon(Icons.Default.Share, localizedCopy("Share cinema")) }
            }
            IconButton(onClick = { filtering = true }) { Icon(Icons.Default.FilterList, localizedCopy("Filter screenings")) }
        }
        if (state.cinemaError != null) ErrorCard(state.cinemaError) { vm.loadCinema(id) }
        else if (page == null) LoadingLine("Loading cinema details…") else {
            val theater = findTheaterForCinema(page.city, page.displayName, theaters)
            Column(Modifier.fillMaxWidth().padding(horizontal = 18.dp)) {
                val address = if (prefersHebrew()) theater?.hebrewAddress?.takeIf(String::isNotBlank) ?: page.address else page.address
                Text(address.ifBlank { localizedCityName(page.city, state.cities) }, color = secondaryText)
                OutlinedButton(
                    onClick = { openGoogleMaps(context, page.googleMapsUrl()) },
                    modifier = Modifier.padding(vertical = 10.dp)
                ) {
                    Icon(Icons.Default.Map, contentDescription = null)
                    Spacer(Modifier.width(6.dp))
                    Text(stringResource(R.string.open_in_google_maps))
                }
            }
            val visible = page.screenings.filter { it.movie.tmdbId !in hiddenMovieIds && isUpcoming(it.screening) &&
                (!state.preferences.hideReReleases || releaseCategory(it.movie, state.cinemaDay.year) == ReleaseCategory.NEW_RELEASES) &&
                matchesFilters(it.screening, state.preferences.showtimePreferences.screeningFilters) }
                .sortedWith(compareBy({ it.screening.dateOfShowing }, { KartiseretApi.sortShowtime(it.screening.showtime) }))
            if (visible.isEmpty()) EmptyCard("No screenings listed", "Try another day or city.")
            LazyColumn { items(visible) { item ->
                Row(Modifier.fillMaxWidth().clickable { openMovie(item.movie) }.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                    MovieArtwork(item.movie.localizedPoster(), item.movie.localizedTitle(), Modifier.size(56.dp, 82.dp).clip(RoundedCornerShape(8.dp)).background(surface))
                    Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                        Text(item.movie.localizedTitle(), color = Color.White, fontWeight = FontWeight.Bold)
                        val locale = androidx.compose.ui.platform.LocalConfiguration.current.locales[0]
                        Text(LocalDate.parse(item.screening.dateOfShowing).format(DateTimeFormatter.ofPattern("EEE d MMM", locale)),
                            color = secondaryText, fontSize = 13.sp)
                    }
                    ShowtimeTicket(item.screening, localizedCinemaName(item.screening.cinema, item.screening.screeningCity, theaters),
                        item.movie.localizedTitle()) { url ->
                        openExternal(context, url)
                        vm.rememberTicketScreening(item.movie, item.screening)
                    }
                }
                HorizontalDivider(color = surface)
            } }
        }
    }
}

@Composable internal fun ScreeningCard(row: Screening, theaters: List<Theater>, movieTitle: String? = null, onTicket: (String) -> Unit) {
    val cinemaName = localizedCinemaName(row.cinema, row.screeningCity, theaters)
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) { CinemaHeading(cinemaName, row) }
        ShowtimeTicket(row, cinemaName, movieTitle, onTicket)
    }
}

@Composable private fun AccountScreen(state: KartiseretState, vm: KartiseretViewModel, navigate: (String) -> Unit, openWeb: (String) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var isSignup by rememberSaveable { mutableStateOf(false) }
    var name by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var message by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(state.user?.id) {
        if (state.isSignedIn) {
            password = ""
            email = ""
            name = ""
            message = null
            isSignup = false
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 20.dp)) {
        ScreenHeader(stringResource(R.string.copy_your_kartiseret), state.user?.email ?: "Your account and preferences")
        state.accountError?.let { InlineMessage(it, isError = !it.startsWith("Check your email") && it != "Account deleted.") }
        if (state.accountLoading) LinearProgressIndicator(Modifier.fillMaxWidth(), color = violet)
        val identity = state.user
        if (BuildConfig.FLAVOR == "fixture") {
            SectionCard(stringResource(R.string.copy_offline_fixture_mode), "No network access and no account registrations") {
                Text(stringResource(R.string.copy_explore_deterministic_sample_films_screenings_cinema_pages_search_and_guest_preferences_without_contacting_kartiseret_or_a_production_account), color = secondaryText)
            }
            SectionCard(stringResource(R.string.copy_guest_preferences), "Choose your cinema city") { CitySelector(state, vm) }
            Box(Modifier.padding(horizontal = 14.dp)) { AccountLink(stringResource(R.string.copy_preferences), "Saved on this device", Icons.Default.Tune) { navigate("preferences") } }
        } else if (identity == null) {
            Column(Modifier.padding(horizontal = 18.dp)) {
                if (remember(state.accountLoading) { vm.cachedTickets().isNotEmpty() }) {
                    TextButton(onClick = { navigate("tickets") }) { Text(stringResource(R.string.copy_open_saved_tickets)) }
                }
                if (state.accountLoading) return@Column
                Text(stringResource(R.string.copy_sign_in_to_sync_your_preferences_and_manage_ticket_alerts), color = secondaryText, modifier = Modifier.padding(vertical = 8.dp))
                if (isSignup) OutlinedTextField(name, { name = it }, modifier = Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.copy_name)) }, singleLine = true)
                OutlinedTextField(email, { email = it }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp), label = { Text(stringResource(R.string.copy_email)) }, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email), singleLine = true)
                OutlinedTextField(password, { password = it }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp), label = { Text(stringResource(R.string.copy_password)) }, visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password), singleLine = true)
                Button(onClick = {
                    if (busy) return@Button
                    busy = true; message = null
                    scope.launch {
                        try {
                            if (isSignup) { val signedIn = vm.signUp(name, email, password); message = if (signedIn) "Account created." else "Check your email to verify your account, then sign in." }
                            else { vm.signIn(email, password); password = "" }
                        } catch (error: Exception) { message = error.message ?: "Could not sign in." }
                        busy = false
                    }
                }, modifier = Modifier.fillMaxWidth().padding(top = 14.dp), enabled = !busy && email.isNotBlank() && password.length >= 8 && (!isSignup || name.isNotBlank())) {
                    if (busy) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) else Text(stringResource(if (isSignup) R.string.copy_create_account else R.string.copy_sign_in))
                }
                TextButton(enabled = !busy, onClick = { isSignup = !isSignup; message = null; password = "" }) { Text(stringResource(if (isSignup) R.string.copy_already_registered else R.string.copy_create_account)) }
                if ("google" in state.providers) OutlinedButton(enabled = !busy, onClick = {
                    if (busy) return@OutlinedButton
                    if (BuildConfig.GOOGLE_WEB_CLIENT_ID.isBlank()) {
                        message = "Google sign-in is unavailable in this version. Use another sign-in method."
                        return@OutlinedButton
                    }
                    busy = true
                    message = null
                    scope.launch {
                        try {
                            vm.signInGoogle(requestGoogleIdToken(context))
                            password = ""
                        } catch (failure: Exception) {
                            message = googleSignInError(failure)
                        } finally {
                            busy = false
                        }
                    }
                }, modifier = Modifier.fillMaxWidth().padding(top = 4.dp)) { Text(stringResource(R.string.copy_continue_with_google)) }
                if ("apple" in state.providers) OutlinedButton(onClick = {
                    if (busy) return@OutlinedButton
                    busy = true
                    message = null
                    scope.launch {
                        try {
                            openWeb(vm.appleSignInAuthorizationUrl())
                        } catch (cancelled: kotlinx.coroutines.CancellationException) {
                            throw cancelled
                        } catch (failure: Exception) {
                            message = (failure as? ApiException)?.message ?: failure.message ?: "Apple sign-in could not be started."
                        } finally {
                            busy = false
                        }
                    }
                }, enabled = !busy, modifier = Modifier.fillMaxWidth().padding(top = 7.dp)) {
                    Icon(Icons.AutoMirrored.Filled.OpenInNew, null, Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(stringResource(R.string.copy_continue_with_apple_on_the_website))
                }
                TextButton(onClick = { navigate("password-reset") }) { Text(stringResource(R.string.copy_forgot_password)) }
                if (message != null) Text(localizedCopy(message!!), Modifier.padding(vertical = 8.dp), color = if (message!!.startsWith("Check your email")) violet else secondaryText)
            }
            SectionCard(stringResource(R.string.copy_guest_preferences), "Choose your cinema city") { CitySelector(state, vm) }
            Box(Modifier.padding(horizontal = 14.dp)) { AccountLink(stringResource(R.string.copy_preferences), "Saved on this device", Icons.Default.Tune) { navigate("preferences") } }
        } else {
            Column(Modifier.padding(horizontal = 16.dp)) {
                Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(surface).padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.AccountCircle, null, tint = violet, modifier = Modifier.size(42.dp))
                    Column(Modifier.weight(1f).padding(start = 12.dp)) { Text(identity.name ?: identity.email ?: "Kartiseret user", color = Color.White, fontWeight = FontWeight.Bold); Text(identity.email ?: "", color = secondaryText, fontSize = 12.sp) }
                }
                Spacer(Modifier.height(10.dp))
                AccountLink(stringResource(R.string.copy_my_tickets), "Import and open saved admissions", Icons.Default.ConfirmationNumber) { navigate("tickets") }
                AccountLink(stringResource(R.string.copy_preferences), "City, ratings, showtime filters, and film display", Icons.Default.Tune) { navigate("preferences") }
                AccountLink(stringResource(R.string.copy_ticket_alerts), "${state.ticketAlerts.size} active alerts", Icons.Default.Notifications) { navigate("alerts") }
                AccountLink(stringResource(R.string.copy_coming_soon_watches), "${state.watches.size} films watched", Icons.Default.Event) { navigate("watches") }
                AccountLink(stringResource(R.string.copy_letterboxd_sources), "${state.letterboxdSources.size} lists connected", Icons.Default.Bookmarks) { navigate("letterboxd") }
                AccountLink(stringResource(R.string.copy_account_security), "Password, sign-in methods, and account deletion", Icons.Default.Security) { navigate("security") }
                OutlinedButton(onClick = { vm.signOut() }, enabled = !state.accountBusy, modifier = Modifier.fillMaxWidth().padding(top = 12.dp)) { Icon(Icons.AutoMirrored.Filled.Logout, null); Spacer(Modifier.width(7.dp)); Text(stringResource(R.string.copy_sign_out)) }
            }
        }
        Box(Modifier.padding(horizontal = 14.dp)) { AccountLink(stringResource(R.string.copy_help_privacy), stringResource(R.string.copy_visit_seret_site), Icons.AutoMirrored.Filled.HelpOutline) { navigate("help") } }
    }
}

@Composable private fun LanguagePreference(language: String?, vm: KartiseretViewModel) {
    val selected = language ?: if (prefersHebrew()) "he" else "en"
    SectionCard(stringResource(R.string.copy_app_language), stringResource(R.string.copy_app_language_description)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("en" to "English", "he" to "עברית").forEach { (tag, label) ->
                FilterChip(selected = selected == tag,
                    onClick = { vm.savePreference("language", vm.api.json.encodeToString(tag)) },
                    label = { Text(label) })
            }
        }
    }
}

@Composable private fun PreferencesScreen(state: KartiseretState, vm: KartiseretViewModel, onBack: () -> Unit) {
    var filtersExpanded by rememberSaveable { mutableStateOf(false) }
    var venuesExpanded by rememberSaveable { mutableStateOf(false) }
    val sources = listOf("imdbRating", "rtAudienceRating", "rtCriticRating", "lbRating", "tmdbRating")
    val labels = mapOf("imdbRating" to "IMDb", "rtAudienceRating" to "Rotten Tomatoes Audience", "rtCriticRating" to "Rotten Tomatoes Critics", "lbRating" to "Letterboxd", "tmdbRating" to "TMDb")
    Column(Modifier.fillMaxSize()) {
        ScreenHeader(stringResource(R.string.copy_preferences), if (state.isSignedIn) "Syncs with your Kartiseret account" else "Saved on this device", onBack)
        LazyColumn(contentPadding = PaddingValues(bottom = 20.dp)) {
            item { LanguagePreference(state.preferences.language, vm) }
            item { SectionCard(stringResource(R.string.copy_default_city), "Used for showtimes and ticket alerts") { CitySelector(state, vm) } }
            item { SectionCard(stringResource(R.string.copy_ratings), "Choose the rating sources shown on film cards") { sources.forEach { key -> Row(Modifier.fillMaxWidth().clickable { val next = state.preferences.ratingSources.toMutableList().also { if (key in it) it.remove(key) else it.add(key) }; vm.savePreference("ratingSources", vm.api.json.encodeToString(next)) }.padding(vertical = 3.dp), verticalAlignment = Alignment.CenterVertically) { Checkbox(key in state.preferences.ratingSources, { checked -> val next = state.preferences.ratingSources.toMutableList().also { if (checked) it.add(key) else it.remove(key) }; vm.savePreference("ratingSources", vm.api.json.encodeToString(next)) }); Text(labels.getValue(key), color = Color.White) } } } }
            item { SectionCard(stringResource(R.string.copy_catalog), "Hide films from earlier release years in New Releases") { Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) { Text(stringResource(R.string.copy_hide_re_releases), Modifier.weight(1f), color = Color.White); Switch(state.preferences.hideReReleases, { vm.savePreference("hideReReleases", it.toString()) }) } } }
            item {
                SectionCard(stringResource(R.string.copy_accent_color), "Choose the accent used across Kartiseret") {
                    AccentPicker(state.preferences.siteColor) { hex -> vm.savePreference("siteColor", vm.api.json.encodeToString(hex)) }
                }
            }
            item {
                SectionCard(stringResource(R.string.copy_showtime_filters)) {
                    ExpandSettings(filtersExpanded) { filtersExpanded = !filtersExpanded }
                    if (filtersExpanded) ShowtimeFilterEditor(state, vm)
                }
            }
            item {
                SectionCard(stringResource(R.string.copy_cinema_exclusions), "Hide venues from the showtimes and cinematheque lists") {
                    ExpandSettings(venuesExpanded) { venuesExpanded = !venuesExpanded }
                    if (venuesExpanded) CinemaExclusionEditor(state, vm)
                }
            }
            if (state.isSignedIn) item { SectionCard(stringResource(R.string.copy_film_display), "Hide a title or backdrop when it needs correction") {
                AccountTitleSearch(vm, state, SearchPurpose.DISPLAY)
                state.displayRules.forEach { rule ->
                    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(rule.title, color = Color.White)
                            val treatment = if (rule.treatment == "remove") "Hidden" else "Visible"
                            Text("${rule.releaseYear ?: ""} · ${localizedCopy(treatment)}", color = secondaryText, fontSize = 12.sp)
                        }
                        TextButton(onClick = { vm.updateDisplayRule(rule.copy(treatment = if (rule.treatment == "remove") "standard" else "remove")) }) { Text(localizedCopy(if (rule.treatment == "remove") "Show title" else "Hide title")) }
                        TextButton(onClick = { vm.setDisplayRuleBackdrop(rule.tmdbId, !rule.hideBackdrop) }) { Text(localizedCopy(if (rule.hideBackdrop) "Show art" else "Hide art")) }
                        IconButton(onClick = { vm.removeDisplayRule(rule.tmdbId) }) { Icon(Icons.Default.DeleteOutline, localizedCopy("Remove rule")) }
                    }
                }
                if (state.displayRules.isEmpty()) Text(stringResource(R.string.copy_add_a_film_above_then_hide_its_title_or_replace_its_artwork_treatment), Modifier.padding(top = 5.dp), color = secondaryText, fontSize = 12.sp)
            } }
            item { state.accountError?.let { InlineMessage(it, true) } }
        }
    }
}

@Composable private fun ExpandSettings(expanded: Boolean, toggle: () -> Unit) {
    TextButton(onClick = toggle) {
        Icon(if (expanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore, null)
        Text(localizedCopy(if (expanded) "Collapse" else "Show options"))
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable private fun AccentPicker(selected: String, choose: (String) -> Unit) {
    val colors = linkedMapOf(
        "#e269ba" to "Pink", "#ed4c57" to "Red", "#d97f3a" to "Orange", "#bebe2d" to "Yellow",
        "#63ae3d" to "Green", "#3caa8e" to "Teal", "#69b0e2" to "Blue", "#4375d9" to "Indigo", "#a66ae3" to "Purple"
    )
    if (selected.matches(Regex("#[0-9a-f]{6}")) && selected !in colors) colors[selected] = "Current"
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        colors.forEach { (hex, label) ->
            val active = selected.equals(hex, true)
            FilterChip(selected = active, onClick = { choose(hex) }, label = { Text(localizedCopy(label)) },
                leadingIcon = {
                    Box(Modifier.size(20.dp).background(Color(hex.toColorInt()), CircleShape)) {
                        if (active) Icon(Icons.Default.Check, null, tint = Color.White)
                    }
                })
        }
    }
}

@Composable private fun ShowtimeFilterEditor(state: KartiseretState, vm: KartiseretViewModel) {
    var filters by remember(state.preferences.showtimePreferences) { mutableStateOf(state.preferences.showtimePreferences.screeningFilters.unchecked) }
    FILTER_OPTIONS.forEach { (group, options) ->
        Text(localizedCopy(group.displayFilterName()), color = violet, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 8.dp))
        options.forEach { option -> val checked = option !in groupValues(filters, group); Row(Modifier.fillMaxWidth().clickable { filters = toggleFilter(filters, group, option); vm.saveShowtimeFilters(filters) }, verticalAlignment = Alignment.CenterVertically) { Checkbox(checked, { filters = toggleFilter(filters, group, option); vm.saveShowtimeFilters(filters) }); Text(localizedCopy(option), color = Color.White) } }
    }
}

@Composable private fun CinemaExclusionEditor(state: KartiseretState, vm: KartiseretViewModel) {
    val excluded = state.preferences.showtimePreferences.excludedCinemaIds.toSet()
    CinemaIdentities.all.sortedWith(compareBy({ it.city }, { it.displayName })).forEach { cinema ->
        Row(Modifier.fillMaxWidth().clickable { vm.toggleCinemaExcluded(cinema.id, cinema.id !in excluded) }.padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
            Checkbox(cinema.id in excluded, { vm.toggleCinemaExcluded(cinema.id, it) })
            Column { Text(localizedCinemaName(cinema.displayName, cinema.city, state.theaters), color = Color.White); Text(localizedCityName(cinema.city, state.cities), color = secondaryText, fontSize = 11.sp) }
        }
    }
}

@Composable internal fun TicketAlertOverrideDialog(override: AlertCriteriaOverride, defaults: AlertCriteria, preferredCity: String, onDismiss: () -> Unit, onSave: (AlertCriteriaOverride) -> Unit) {
    val resolved = override.resolve(defaults, preferredCity)
    var followDefaults by remember(override) { mutableStateOf(override == AlertCriteriaOverride()) }
    var followPreferred by remember(override) { mutableStateOf(override.followsPreferredCity) }
    var cities by remember(override, defaults, preferredCity) { mutableStateOf(resolved.cities.orEmpty()) }
    var mode by remember(override, defaults) { mutableStateOf(override.notificationMode ?: defaults.notificationMode) }
    var filters by remember(override, defaults) { mutableStateOf(resolved.filters) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.copy_film_alert_settings)) },
        text = {
            Column(Modifier.heightIn(max = 540.dp).verticalScroll(rememberScrollState())) {
                Row(verticalAlignment = Alignment.CenterVertically) { Checkbox(followDefaults, { followDefaults = it }); Text(stringResource(R.string.copy_use_my_account_defaults), color = Color.White) }
                if (!followDefaults) {
                    Text(stringResource(R.string.copy_alert_cities), color = violet, fontWeight = FontWeight.Bold)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(followPreferred, { followPreferred = it })
                        Text(stringResource(R.string.copy_use_my_default_city))
                    }
                    if (!followPreferred) ALL_CITIES.forEach { city -> Row(Modifier.fillMaxWidth().clickable { cities = cities.toMutableList().also { if (city in it) it.remove(city) else it.add(city) } }, verticalAlignment = Alignment.CenterVertically) { Checkbox(city in cities, { checked -> cities = cities.toMutableList().also { if (checked) it.add(city) else it.remove(city) } }); Text(localizedCityName(city, emptyList())) } }
                    Text(stringResource(R.string.copy_an_empty_city_list_disables_this_film_s_alert), color = secondaryText, fontSize = 12.sp)
                    Text(stringResource(R.string.copy_notification_timing), color = violet, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 8.dp))
                    Row { FilterChip(mode == "first_any_city", { mode = "first_any_city" }, label = { Text(stringResource(R.string.copy_first_city)) }); Spacer(Modifier.width(6.dp)); FilterChip(mode == "first_per_city", { mode = "first_per_city" }, label = { Text(stringResource(R.string.copy_each_city)) }) }
                    AlertFilterEditor(filters) { filters = it }
                }
            }
        },
        confirmButton = { TextButton(onClick = { onSave(if (followDefaults) AlertCriteriaOverride() else AlertCriteriaOverride(cities.takeUnless { followPreferred }, mode, filters.groups(), followPreferred)) }) { Text(stringResource(R.string.copy_save)) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.copy_cancel)) } }
    )
}

@Composable private fun TicketAlertsScreen(state: KartiseretState, vm: KartiseretViewModel, onBack: () -> Unit) {
    var criteria by remember(state.ticketAlertPreferences) { mutableStateOf(state.ticketAlertPreferences) }
    var selectedAlert by remember { mutableStateOf<TicketAlert?>(null) }
    var editing by remember { mutableStateOf<TicketAlert?>(null) }
    var expanded by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        ScreenHeader(stringResource(R.string.copy_ticket_alerts), "Choose how to receive movie alerts", onBack)
        LazyColumn(contentPadding = PaddingValues(bottom = 20.dp)) {
            state.user?.id?.let { user -> item { MovieAlertDelivery(user, state.preferences.notificationDelivery, vm) } }
            item { AccountTitleSearch(vm, state, SearchPurpose.ALERT) }
            item { TextButton(onClick = { expanded = !expanded }, modifier = Modifier.padding(horizontal = 12.dp)) {
                Icon(if (expanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore, null)
                Text(stringResource(R.string.copy_default_alert_cities))
            } }
            if (expanded) item { SectionCard(stringResource(R.string.copy_default_alert_cities), "Film alerts follow this city list unless a film overrides it") {
                Row { FilterChip(criteria.cities == null, { criteria = criteria.copy(cities = null); vm.saveAlertPreferences(criteria) }, label = { Text(stringResource(R.string.copy_use_my_default_city)) }) }
                ALL_CITIES.forEach { city -> Row(Modifier.fillMaxWidth().clickable { val cities = criteria.cities.orEmpty().toMutableList().also { if (city in it) it.remove(city) else it.add(city) }; criteria = criteria.copy(cities = cities); vm.saveAlertPreferences(criteria) }, verticalAlignment = Alignment.CenterVertically) { Checkbox(criteria.cities?.contains(city) == true, { checked -> val cities = criteria.cities.orEmpty().toMutableList().also { if (checked) it.add(city) else it.remove(city) }; criteria = criteria.copy(cities = cities); vm.saveAlertPreferences(criteria) }); Text(localizedCityName(city, state.cities), color = Color.White) } }
                Text(stringResource(R.string.copy_an_empty_city_list_disables_alerts_for_every_city), color = secondaryText, fontSize = 12.sp)
                Text(stringResource(R.string.copy_notification_timing), Modifier.padding(top = 8.dp), color = violet, fontWeight = FontWeight.Bold)
                Row { FilterChip(criteria.notificationMode == "first_any_city", { criteria = criteria.copy(notificationMode = "first_any_city"); vm.saveAlertPreferences(criteria) }, label = { Text(stringResource(R.string.copy_first_city)) }); Spacer(Modifier.width(8.dp)); FilterChip(criteria.notificationMode == "first_per_city", { criteria = criteria.copy(notificationMode = "first_per_city"); vm.saveAlertPreferences(criteria) }, label = { Text(stringResource(R.string.copy_each_city)) }) }
                Text(stringResource(R.string.copy_screening_filters), Modifier.padding(top = 12.dp), color = violet, fontWeight = FontWeight.Bold)
                Text(stringResource(R.string.copy_only_send_alerts_for_screenings_that_match_these_options), color = secondaryText, fontSize = 12.sp)
                AlertFilterEditor(criteria.filters) { filters -> criteria = criteria.copy(filters = filters); vm.saveAlertPreferences(criteria) }
            } }
            if (state.ticketAlerts.isEmpty()) item { EmptyCard("No ticket alerts", "Open a film and add an alert when you want to see it.") { vm.refreshAccount() } }
            items(state.ticketAlerts, key = TicketAlert::tmdbId) { alert ->
                val movie = state.allMovies.firstOrNull { it.tmdbId == alert.tmdbId }
                Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                    Text(movie?.localizedTitle() ?: alert.deliveryTitle ?: localizedCopy("Film ${alert.tmdbId}"), fontWeight = FontWeight.Bold)
                    val sent = alert.sent(state.ticketAlertPreferences, state.preferences.location)
                    Text(localizedCopy(if (sent) "Alert sent" else "Waiting for tickets"), color = secondaryText)
                    alert.deliveryDate?.let { Text(it, color = violet) }
                    if (alert.completedCities.isNotEmpty()) Text(alert.completedCities.joinToString(" · "), color = secondaryText)
                    Row(Modifier.horizontalScroll(rememberScrollState())) {
                        TextButton(onClick = { selectedAlert = alert }) { Text(stringResource(R.string.copy_showtimes)) }
                        TextButton(onClick = { editing = alert }) { Text(stringResource(R.string.copy_film_alert_settings)) }
                        TextButton(enabled = !state.accountBusy, onClick = { vm.removeTicketAlert(alert.tmdbId) }) { Text(stringResource(R.string.copy_remove)) }
                    }
                }
                HorizontalDivider(color = surface)
            }
        }
    }
    editing?.let { alert ->
        TicketAlertOverrideDialog(alert.criteriaOverrides, state.ticketAlertPreferences, state.preferences.location,
            { editing = null }) { vm.saveTicketAlertCriteria(alert.tmdbId, it); editing = null }
    }
    selectedAlert?.let { alert ->
        val defaults = state.ticketAlertPreferences
        val overrides = alert.criteriaOverrides
        val effective = overrides.resolve(defaults, state.preferences.location)
        MatchingAlertDialog(vm, alert.tmdbId, effective, state.theaters) { selectedAlert = null }
    }
}

@Composable private fun MovieAlertDelivery(user: String, delivery: String, vm: KartiseretViewModel) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var enabled by remember(user) { mutableStateOf(vm.isPushEnabled(user)) }
    var busy by remember(user) { mutableStateOf(false) }
    var message by remember(user) { mutableStateOf<String?>(null) }
    fun changeDevice(next: Boolean) {
        if (busy) return
        busy = true
        message = null
        scope.launch {
            try {
                vm.setPushEnabled(next)
                enabled = next
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                message = "Could not update this device. Check your connection and try again."
            } finally {
                busy = false
            }
        }
    }
    val permission = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) changeDevice(true)
        else message = "Allow notifications in Android settings to enable push alerts."
    }
    SectionCard(stringResource(R.string.copy_notification_delivery), "Applies to ticket and release alerts across your devices") {
        listOf("email" to "Email", "iphone" to "Push", "both" to "Email and push", "neither" to "Neither")
            .forEach { (value, label) ->
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    RadioButton(delivery == value, { vm.savePreference("notificationDelivery", "\"$value\"") })
                    Text(localizedCopy(label))
                }
            }
        if (MoviePush.configured || enabled) {
            OutlinedButton(enabled = !busy, onClick = {
                if (!enabled && android.os.Build.VERSION.SDK_INT >= 33 &&
                    context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                    permission.launch(android.Manifest.permission.POST_NOTIFICATIONS)
                } else changeDevice(!enabled)
            }) { Text(stringResource(if (enabled) R.string.copy_disable_device_push else R.string.copy_enable_device_push)) }
        }
        message?.let { Text(it) }
    }
}

@Composable private fun MatchingAlertDialog(
    vm: KartiseretViewModel, movieId: String, criteria: AlertCriteria, theaters: List<Theater>, close: () -> Unit
) {
    val context = LocalContext.current
    var retry by remember { mutableIntStateOf(0) }
    var loading by remember { mutableStateOf(true) }
    var screenings by remember { mutableStateOf<List<Screening>?>(null) }
    LaunchedEffect(movieId, criteria, retry) {
        loading = true
        screenings = screenRequestOrNull { vm.matchingAlertScreenings(movieId, criteria) }
            ?.filter(::isUpcoming)
            ?.sortedWith(compareBy(Screening::dateOfShowing, { KartiseretApi.sortShowtime(it.showtime) }))
        loading = false
    }
    AlertDialog(onDismissRequest = close, title = { Text(stringResource(R.string.copy_matching_showtimes)) },
        confirmButton = { TextButton(onClick = close) { Text(stringResource(R.string.copy_close)) } },
        text = {
            val rows = screenings
            when {
                loading -> CircularProgressIndicator()
                rows == null -> TextButton(onClick = { retry++ }) { Text(stringResource(R.string.copy_could_not_load_screenings_retry)) }
                rows.isEmpty() -> Text(stringResource(R.string.copy_no_upcoming_screenings_match_this_alert))
                else -> LazyColumn(Modifier.heightIn(max = 360.dp)) {
                    items(rows) { row ->
                        Text(localizedCopy("${row.screeningCity} · ${row.dateOfShowing}"))
                        ScreeningCard(row, theaters) { url -> openExternal(context, url) }
                    }
                }
            }
        }
    )
}

@Composable private fun AlertFilterEditor(filters: AlertFilters, onChange: (AlertFilters) -> Unit) {
    FILTER_OPTIONS.forEach { (group, options) ->
        Text(localizedCopy(group.displayFilterName()), color = violet, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 8.dp))
        options.forEach { option ->
            val unchecked = groupValues(filters.toFilterGroups(), group)
            Row(Modifier.fillMaxWidth().clickable { onChange(toggleAlertFilter(filters, group, option)) }.padding(vertical = 1.dp), verticalAlignment = Alignment.CenterVertically) {
                Checkbox(option !in unchecked, { onChange(toggleAlertFilter(filters, group, option)) })
                Text(localizedCopy(option), color = Color.White)
            }
        }
    }
}

@Composable private fun WatchesScreen(state: KartiseretState, vm: KartiseretViewModel, onBack: () -> Unit) {
    Column(Modifier.fillMaxSize()) {
        ScreenHeader(stringResource(R.string.copy_coming_soon_watches), "Email when a release date changes", onBack)
        AccountTitleSearch(vm, state, SearchPurpose.WATCH)
        if (state.watches.isEmpty()) EmptyCard("No films watched", "Open a Coming Soon film and add a release date watch.") { vm.refreshAccount() }
        else LazyColumn { items(state.watches, key = ComingSoonWatch::tmdbId) { watch ->
            val movie = (state.comingSoon + state.allMovies + state.scheduleMovies).firstOrNull { it.tmdbId == watch.tmdbId }
            val title = movie?.localizedTitle() ?: watch.title
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) { MovieArtwork(movie?.localizedPoster() ?: posterImageUrl(watch.posterPath), title, Modifier.size(50.dp, 74.dp).clip(RoundedCornerShape(7.dp)).background(surface)); Column(Modifier.weight(1f).padding(horizontal = 12.dp)) { Text(title, color = Color.White, fontWeight = FontWeight.Bold); Text(localizedCopy(watch.comingSoonDate?.let { "Release date · $it" } ?: "Watching release date"), color = secondaryText, fontSize = 12.sp); if (watch.notifiedAt != null) Text(stringResource(R.string.copy_update_email_sent), color = violet, fontSize = 11.sp) }; TextButton(onClick = { vm.deleteWatch(watch.tmdbId) }) { Text(stringResource(R.string.copy_remove)) } }
            HorizontalDivider(color = surface)
        } }
    }
}

@Composable private fun LetterboxdScreen(state: KartiseretState, vm: KartiseretViewModel, onBack: () -> Unit) {
    var url by rememberSaveable { mutableStateOf("") }
    LaunchedEffect(state.letterboxdSources) {
        if (state.letterboxdSources.any { it.sourceUrl.trimEnd('/') == url.trim().trimEnd('/') }) url = ""
    }
    Column(Modifier.fillMaxSize()) {
        ScreenHeader(stringResource(R.string.copy_letterboxd_sources), "Sync a watchlist or public list", onBack)
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) { OutlinedTextField(url, { url = it }, modifier = Modifier.weight(1f), label = { Text(stringResource(R.string.copy_letterboxd_list_url)) }, singleLine = true); IconButton(onClick = { if (url.isNotBlank() && !state.accountBusy) vm.createLetterboxdSource(url.trim()) }) { Icon(Icons.Default.Add, localizedCopy("Add source")) } }
        Text(stringResource(R.string.copy_use_a_public_letterboxd_watchlist_or_list_url), Modifier.padding(horizontal = 18.dp, vertical = 5.dp), color = secondaryText, fontSize = 12.sp)
        AccountFeedback(state, vm)
        if (state.letterboxdSources.isEmpty()) EmptyCard("No sources added", "Films matched to the catalogs appear in Coming Soon watches.") { vm.refreshAccount() }
        else LazyColumn { items(state.letterboxdSources, key = LetterboxdSource::id) { source ->
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) { Column(Modifier.weight(1f)) { Text(source.sourceUrl, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis); Text(stringResource(R.string.copy_letterboxd_match_count, source.matchedFilmCount, source.filmCount), color = secondaryText, fontSize = 12.sp); source.lastSyncError?.let { Text(it, color = Color(0xffff8a80), fontSize = 11.sp) } }; TextButton(onClick = { vm.deleteLetterboxdSource(source.id) }) { Text(stringResource(R.string.copy_remove)) } }
            HorizontalDivider(color = surface)
        } }
    }
}

@Composable private fun SecurityScreen(state: KartiseretState, vm: KartiseretViewModel, onBack: () -> Unit, openWeb: (String) -> Unit, openPassword: (String) -> Unit) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        ScreenHeader(stringResource(R.string.copy_account_security), "Sign-in methods and account access", onBack)
        SectionCard(stringResource(R.string.copy_sign_in_methods), "Use the same account you use on seret.site") {
            state.user?.id?.let { id ->
                key(id) {
                    LinkedMethods(vm, "google" in state.providers, "apple" in state.providers, openWeb, openPassword, state.user?.email)
                }
            }
            OutlinedButton(onClick = { openWeb("${BuildConfig.API_BASE_URL.trimEnd('/')}/user?tab=account&no_universal_links=1") }, modifier = Modifier.fillMaxWidth().padding(top = 10.dp)) { Text(stringResource(R.string.copy_manage_sign_in_methods_on_website)) }
            OutlinedButton(onClick = { openPassword("password-reset") }) { Text(stringResource(R.string.copy_request_password_reset)) }
        }
        SectionCard(stringResource(R.string.copy_delete_account), "This removes your Kartiseret account and saved account data") {
            Text(stringResource(R.string.copy_kartiseret_sends_a_confirmation_email_deletion_only_happens_after_you_open_its_confirmation_link_and_confirm_here), color = secondaryText)
            Button(onClick = { vm.requestAccountDeletion() }, enabled = state.isSignedIn, modifier = Modifier.fillMaxWidth().padding(top = 10.dp)) { Text(stringResource(R.string.copy_email_me_a_deletion_link)) }
            state.accountError?.let { InlineMessage(it, isError = !it.startsWith("Check your email")) }
            TextButton(onClick = onBack) { Text(stringResource(R.string.copy_back_to_account)) }
        }
    }
}

@Composable private fun DeleteConfirmationScreen(state: KartiseretState, vm: KartiseretViewModel, onBack: () -> Unit) {
    var confirm by rememberSaveable(state.pendingDeletionToken) { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        ScreenHeader(stringResource(R.string.copy_delete_account), "Confirmation required", onBack)
        SectionCard(stringResource(R.string.copy_review_deletion), "Deleting your Kartiseret account is permanent") {
            Text(stringResource(R.string.copy_this_removes_your_account_profile_saved_preferences_ticket_alerts_coming_soon_watches_and_letterboxd_sources_it_will_not_cancel_any_cinema_bookings_made_with_a_cinema), color = secondaryText)
            Spacer(Modifier.height(12.dp))
            if (state.pendingDeletionToken == null) {
                InlineMessage("Open the confirmation link from your deletion email on this device to continue.", isError = false)
            } else if (!state.isSignedIn) {
                InlineMessage("Sign in with the account you are deleting, then reopen the email link.", isError = true)
            } else {
                Text(localizedCopy("You are signed in as ${state.user?.email ?: "your Kartiseret account"}."), color = Color.White)
                Button(onClick = { confirm = true }, enabled = !state.accountBusy, modifier = Modifier.fillMaxWidth().padding(top = 12.dp), colors = ButtonDefaults.buttonColors(containerColor = Color(0xffb3261e))) { Text(stringResource(R.string.copy_permanently_delete_account)) }
            }
            state.accountError?.let { InlineMessage(it, isError = it != "Account deleted.") }
        }
    }
    if (confirm) AlertDialog(
        onDismissRequest = { confirm = false },
        title = { Text(stringResource(R.string.copy_delete_your_account_permanently)) },
        text = { Text(stringResource(R.string.copy_this_cannot_be_undone_your_kartiseret_account_and_saved_account_data_will_be_deleted)) },
        confirmButton = { TextButton(onClick = { confirm = false; vm.confirmAccountDeletion() }, colors = ButtonDefaults.textButtonColors(contentColor = Color(0xffffb4ab))) { Text(stringResource(R.string.copy_delete_permanently)) } },
        dismissButton = { TextButton(onClick = { confirm = false }) { Text(stringResource(R.string.copy_cancel)) } }
    )
}

@Composable private fun CitySelector(state: KartiseretState, vm: KartiseretViewModel) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    OutlinedButton(onClick = { expanded = true }, modifier = Modifier.fillMaxWidth()) {
        Icon(Icons.Default.LocationOn, null); Spacer(Modifier.width(8.dp)); Text(localizedCityName(state.selectedCity, state.cities), Modifier.weight(1f)); Icon(Icons.Default.ArrowDropDown, null)
    }
    if (expanded) CityPickerDialog(
        state = state,
        title = stringResource(R.string.copy_default_city),
        confirmLabel = stringResource(R.string.copy_close),
        onDismiss = { expanded = false },
        onSelectCity = { vm.selectCity(it); expanded = false }
    )
}

@Composable private fun SectionCard(title: String, subtitle: String? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp).clip(RoundedCornerShape(16.dp)).background(surface).padding(15.dp)) {
        Text(localizedCopy(title), color = Color.White, fontWeight = FontWeight.Bold, fontSize = 17.sp)
        subtitle?.let { Text(localizedCopy(it), color = secondaryText, fontSize = 12.sp, modifier = Modifier.padding(top = 3.dp, bottom = 8.dp)) }
        content()
    }
}

@Composable private fun AccountLink(title: String, subtitle: String, icon: ImageVector, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp).clip(RoundedCornerShape(13.dp)).background(surface).clickable(onClick = onClick).padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(38.dp).background(violet.copy(alpha = .16f), RoundedCornerShape(11.dp)),
            contentAlignment = Alignment.Center) {
            Icon(icon, null, tint = violet, modifier = Modifier.size(23.dp))
        }
        Column(Modifier.weight(1f).padding(horizontal = 12.dp)) { Text(localizedCopy(title), color = Color.White, fontWeight = FontWeight.SemiBold); Text(localizedCopy(subtitle), color = secondaryText, fontSize = 12.sp) }
        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = secondaryText)
    }
}

@Composable internal fun InlineMessage(message: String, isError: Boolean) {
    Text(if (isError) localizedError(message) else localizedCopy(message), Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp).clip(RoundedCornerShape(10.dp)).background(if (isError) Color(0xff51231f) else Color(0xff383044)).padding(12.dp), color = if (isError) Color(0xffffb4ab) else Color.White, fontSize = 13.sp)
}

@Composable internal fun EmptyCard(title: String, subtitle: String, action: (() -> Unit)? = null) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 22.dp).clip(RoundedCornerShape(16.dp)).background(surface).padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Icon(Icons.Default.LocalMovies, null, tint = violet, modifier = Modifier.size(30.dp))
        Text(localizedCopy(title), color = Color.White, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 8.dp))
        Text(localizedCopy(subtitle), color = secondaryText, fontSize = 13.sp, modifier = Modifier.padding(top = 4.dp))
        if (action != null) TextButton(onClick = action) { Text(stringResource(R.string.copy_refresh)) }
    }
}

@Composable internal fun LoadingLine(message: String) {
    Row(Modifier.fillMaxWidth().padding(22.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center) { CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = violet); Text(localizedCopy(message), Modifier.padding(start = 10.dp), color = secondaryText) }
}

@Composable private fun ErrorCard(message: String, retry: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(14.dp).clip(RoundedCornerShape(14.dp)).background(Color(0xff51231f)).padding(14.dp)) {
        Text(stringResource(R.string.copy_could_not_refresh_kartiseret), color = Color(0xffffb4ab), fontWeight = FontWeight.Bold)
        Text(localizedError(message), color = Color.White, fontSize = 12.sp, modifier = Modifier.padding(top = 4.dp))
        TextButton(onClick = retry) { Text(stringResource(R.string.copy_try_again)) }
    }
}

@Composable internal fun prefersHebrew(): Boolean {
    val language = androidx.compose.ui.platform.LocalConfiguration.current.locales[0]?.language
    return language == "he" || language == "iw"
}

internal fun findTheaterForCinema(city: String, name: String, theaters: List<Theater>): Theater? {
    val identity = CinemaIdentities.forScreening(city, name) ?: return null
    return theaters.firstOrNull { theater ->
        val theaterIdentity = theater.city?.name?.let { CinemaIdentities.forScreening(it, theater.theaterName) }
        theaterIdentity?.id == identity.id
    }
}

@Composable internal fun localizedCityName(name: String, cities: List<City>): String {
    if (!prefersHebrew()) return name
    return cities.firstOrNull { it.name.equals(name, ignoreCase = true) }?.hebrewName?.trim()?.takeIf(String::isNotEmpty)
        ?: translateHebrewCopy(name)
}

@Composable internal fun localizedCinemaName(name: String, city: String, theaters: List<Theater>): String {
    if (!prefersHebrew()) return name
    return findTheaterForCinema(city, name, theaters)?.hebrewName?.trim()?.takeIf(String::isNotEmpty)
        ?: localizedCopy(name)
}

@Composable internal fun Movie.localizedTitle(): String =
    if (prefersHebrew()) hebrewTitle?.takeIf(String::isNotBlank) ?: title else title

@Composable internal fun Movie.localizedPoster(): String =
    if (prefersHebrew()) hebrewPosterSrc?.takeIf(String::isNotBlank) ?: imageSrc else imageSrc

internal fun openExternal(context: android.content.Context, url: String) {
    val uri = runCatching { url.toUri() }.getOrNull() ?: return
    if (uri.scheme !in setOf("https", "http") || uri.host.isNullOrBlank() || uri.userInfo != null) return
    if (BuildConfig.FLAVOR == "fixture") {
        android.widget.Toast.makeText(context, localizedCopy(context, "External links are disabled in offline fixture mode."), android.widget.Toast.LENGTH_SHORT).show()
        return
    }
    runCatching {
        val tab = CustomTabsIntent.Builder().setShowTitle(true).setColorScheme(CustomTabsIntent.COLOR_SCHEME_DARK).build()
        if (uri.host == BuildConfig.APP_LINK_HOST) {
            // Otherwise verified Kartiseret links may open this activity again.
            val browser = androidx.browser.customtabs.CustomTabsClient.getPackageName(context, emptyList())
            if (browser != null) tab.intent.setPackage(browser)
            else tab.intent.selector = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_APP_BROWSER)
        }
        tab.launchUrl(context, uri)
    }.onFailure {
        android.widget.Toast.makeText(context, localizedCopy(context, "No browser is available to open this link."), android.widget.Toast.LENGTH_SHORT).show()
    }
}

internal fun share(context: android.content.Context, url: String) {
    val chooser = Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, url), localizedCopy(context, "Share Kartiseret"))
    runCatching { context.startActivity(chooser) }
}

private fun groupValues(filters: FilterGroups, group: String): List<String> = when (group) {
    "showType" -> filters.showType
    "screenFormat" -> filters.screenFormat
    "screeningTech" -> filters.screeningTech
    else -> filters.dubLanguage
}

private fun toggleFilter(filters: FilterGroups, group: String, value: String): FilterGroups {
    fun List<String>.toggled() = toMutableList().also { if (value in it) it.remove(value) else it.add(value) }
    return when (group) {
        "showType" -> filters.copy(showType = filters.showType.toggled())
        "screenFormat" -> filters.copy(screenFormat = filters.screenFormat.toggled())
        "screeningTech" -> filters.copy(screeningTech = filters.screeningTech.toggled())
        else -> filters.copy(dubLanguage = filters.dubLanguage.toggled())
    }
}

private fun String.displayFilterName() = when (this) { "showType" -> "Show type"; "screenFormat" -> "Format"; "screeningTech" -> "Technology"; else -> "Audio language" }

internal fun matchesFilters(row: Screening, state: FilterState, alert: Boolean = false): Boolean {
    val filters = state.unchecked
    val selections = mapOf(
        "showType" to FILTER_OPTIONS.getValue("showType").filterNot { it in filters.showType }.toSet(),
        "screenFormat" to FILTER_OPTIONS.getValue("screenFormat").filterNot { it in filters.screenFormat }.toSet(),
        "screeningTech" to FILTER_OPTIONS.getValue("screeningTech").filterNot { it in filters.screeningTech }.toSet(),
        "dubLanguage" to FILTER_OPTIONS.getValue("dubLanguage").filterNot { it in filters.dubLanguage }.toSet()
    )
    val type = row.screeningType.trim().ifBlank { "Regular" }
    val typeTokens = when {
        type.equals("Premium", true) -> setOf("Premium")
        type.equals("Not Just Cinema", true) -> setOf("Not Just Cinema")
        else -> {
            val words = type.uppercase().split(Regex("[+\\s/,-]+")).toSet()
            buildSet { if ("REGULAR" in words) add("Regular"); if ("UPGRADE" in words) add("Upgrade"); if ("PRIME" in words) add("Prime"); if ("LOUNGE" in words) add("Lounge"); if ("VIP" in words || "BUSINESS" in words) add("VIP"); if ("LIGHT" in words) { add("VIP Light"); add("VIP") } }
        }
    }
    if ((!alert || filters.showType.isNotEmpty()) && typeTokens.none(selections.getValue("showType")::contains)) return false
    val rawTech = row.screeningTech.trim().ifBlank { "2D" }
    val format = if (Regex("\\b3D\\b", RegexOption.IGNORE_CASE).containsMatchIn(rawTech)) "3D" else "2D"
    if (format !in selections.getValue("screenFormat")) return false
    val techs = buildSet {
        listOf("IMAX", "HFR", "ScreenX", "4DX", "ONYX", "Atmos").forEach { token -> if (rawTech.split(Regex("[+\\s/,-]+")).any { it.equals(token, true) }) add(token) }
        if (Regex("\\bInfinity\\s+Vision\\b", RegexOption.IGNORE_CASE).containsMatchIn(rawTech)) add("Infinity Vision")
        if (isEmpty()) add("Standard")
    }
    if (techs.none(selections.getValue("screeningTech")::contains)) return false
    val language = when (row.dubLanguage?.trim()?.lowercase()) { "hebrew" -> "Hebrew"; "french" -> "French"; null, "", "original" -> "Original"; else -> row.dubLanguage }
    return (alert && filters.dubLanguage.isEmpty()) || language in selections.getValue("dubLanguage")
}

internal fun matchesRowPreferences(row: Screening, preferences: ShowtimePreferences): Boolean {
    if (!matchesFilters(row, preferences.screeningFilters)) return false
    val identity = CinemaIdentities.forScreening(row.screeningCity, row.cinema) ?: return true
    return identity.id !in preferences.excludedCinemaIds
}

internal fun isUpcoming(row: Screening) = runCatching { KartiseretApi.shouldIncludeShowtime(LocalDate.parse(row.dateOfShowing), row.showtime) }.getOrDefault(false)

internal fun AlertFilters.toFilterGroups() = FilterGroups(showType, screenFormat, screeningTech, dubLanguage)

private fun toggleAlertFilter(filters: AlertFilters, group: String, value: String): AlertFilters {
    fun List<String>.toggle() = toMutableList().also { if (value in it) it.remove(value) else it.add(value) }
    return when (group) {
        "showType" -> filters.copy(showType = filters.showType.toggle())
        "screenFormat" -> filters.copy(screenFormat = filters.screenFormat.toggle())
        "screeningTech" -> filters.copy(screeningTech = filters.screeningTech.toggle())
        else -> filters.copy(dubLanguage = filters.dubLanguage.toggle())
    }
}

private fun posterImageUrl(path: String?): String? = path?.takeIf(String::isNotBlank)?.let { value -> if (value.startsWith("https://")) value else if (value.startsWith("/")) "https://image.tmdb.org/t/p/w500$value" else null }

@Composable internal fun MovieArtwork(source: String?, title: String, modifier: Modifier = Modifier) {
    if (source.isNullOrBlank()) {
        val seed = title.hashCode()
        val first = Color(0xff303030 + (seed and 0x001f1f1f))
        val second = Color(0xff191919 + (seed.inv() and 0x000b0b0b))
        Box(modifier.background(Brush.linearGradient(listOf(first, second))), contentAlignment = Alignment.Center) {
            Column(Modifier.padding(8.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                Icon(Icons.Default.LocalMovies, null, tint = Color.White.copy(alpha = .7f), modifier = Modifier.size(24.dp))
                Text(title, color = Color.White, fontSize = 10.sp, fontWeight = FontWeight.SemiBold, textAlign = androidx.compose.ui.text.style.TextAlign.Center, maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 5.dp))
            }
        }
    } else {
        var failed by remember(source) { mutableStateOf(false) }
        if (failed) MovieArtwork(null, title, modifier)
        else AsyncImage(model = source, contentScale = androidx.compose.ui.layout.ContentScale.Crop,
            contentDescription = localizedCopy("$title artwork"), modifier = modifier, onError = { failed = true })
    }
}
