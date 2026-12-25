package com.jj.kartiseret

import androidx.compose.ui.test.*
import androidx.activity.compose.setContent
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import org.junit.Rule
import org.junit.Test

/** Runs only in the offline fixture variant. */
class BrowseTest {
    // A reused emulator may have a guest language or filters saved. Restore
    // the fixture preferences after each test, even when an assertion fails.
    @get:Rule(order = 0) val guest = object : org.junit.rules.ExternalResource() {
        private val prefs by lazy {
            androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().targetContext
                .getSharedPreferences("kartiseret_guest", 0)
        }
        private var saved: String? = null
        private var city: String? = null
        override fun before() {
            saved = prefs.getString("preferences", null)
            city = prefs.getString("city", null)
            prefs.edit().putString("preferences", """{"language":"en"}""").putString("city","Jerusalem").commit()
        }
        override fun after() {
            prefs.edit().putString("preferences", saved).putString("city", city).commit()
        }
    }
    @get:Rule(order = 1) val ui = createAndroidComposeRule<MainActivity>()

    private fun text(label: String): SemanticsNodeInteraction {
        ui.waitUntil(8_000) { ui.onAllNodesWithText(label).fetchSemanticsNodes().isNotEmpty() }
        return ui.onAllNodesWithText(label).onFirst()
    }
    private fun preview(screen: String, dialog: Boolean = false) {
        val args = androidx.test.platform.app.InstrumentationRegistry.getArguments()
        if (args.getString("kartiseretPreviews") != "true") return
        val dir = requireNotNull(args.getString("additionalTestOutputDir"))
        ui.waitForIdle()
        val node = if (dialog) ui.onNode(isDialog()) else ui.onRoot()
        val bitmap = node.captureToImage().asAndroidBitmap()
        java.io.File(dir, "$screen.png").outputStream().use { bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun tap(label: String) = text(label).performClick()

    @Test fun movieWaitsForACatalogPinAndDropsThePreviousOfferOnChange() {
        val movie = FixtureData.movies.first()
        val day = KartiseretApi.cinemaDay().plusDays(1).toString()
        val row = Screening(movie.tmdbId, "Jerusalem", day, "Lev", "20:00",
            "https://tickets.example/film", null, "2D", "Regular", "Original")
        val start = KartiseretState(accountLoading = false, catalogLoading = true,
            comingSoon = listOf(movie), cities = FixtureData.cities, selectedDate = day, cinematheques = listOf(row))
        val state = androidx.compose.runtime.mutableStateOf(start)
        val statuses = mutableListOf<String>()
        val schedules = mutableListOf<String>()
        val firstSchedule = kotlinx.coroutines.CompletableDeferred<MovieDay>()
        ui.runOnUiThread {
            val vm = androidx.lifecycle.ViewModelProvider(ui.activity)[KartiseretViewModel::class.java]
            ui.activity.setContent {
                val current = state.value
                BookingFixture {
                    MovieScreen(current, vm, movie, null, {}, {}, {},
                        loadAvailability = {
                            statuses.add(requireNotNull(current.catalogPublication))
                            if (current.catalogPublication == "7") MovieAvailability(true, TicketDay("Haifa", day))
                            else MovieAvailability(false, null)
                        },
                        loadSchedule = {
                            schedules.add(requireNotNull(current.catalogPublication))
                            if (current.catalogPublication == "7") firstSchedule.await() else MovieDay(emptyList())
                        },
                        loadChoices = { _, _, _ -> emptyMap() })
                }
            }
        }
        ui.runOnIdle {
            org.junit.Assert.assertTrue(statuses.isEmpty() && schedules.isEmpty())
            state.value = start.copy(catalogLoading = false)
        }
        text("Could not load screenings. Retry").performScrollTo().assertIsDisplayed()
        ui.runOnIdle {
            org.junit.Assert.assertTrue(statuses.isEmpty() && schedules.isEmpty())
            state.value = start.copy(catalogPublication = "7")
        }
        text("View showtimes · Haifa").performScrollTo().assertIsDisplayed()
        ui.runOnIdle { state.value = start.copy(catalogPublication = "8", programmePublication = "7") }
        text("Sign in to create a ticket alert").performScrollTo().assertIsDisplayed()
        ui.runOnIdle { firstSchedule.complete(MovieDay(listOf(row))) }
        ui.waitForIdle()
        ui.onAllNodesWithText("View showtimes · Haifa").assertCountEquals(0)
        ui.onAllNodes(hasContentDescription("20:00", substring = true)).assertCountEquals(0)
        org.junit.Assert.assertEquals(listOf("7", "8"), statuses)
        org.junit.Assert.assertEquals(statuses, schedules)
        ui.runOnIdle { state.value = state.value.copy(programmePublication = "8") }
        ui.waitForIdle()
        ui.onAllNodes(hasContentDescription("20:00", substring = true)).onFirst().performScrollTo().assertIsDisplayed()
        preview("publication")
    }

    @Test fun failedMovieCallsRetryIndependently() = verifyRetries(availabilityFirst = true)
    @Test fun failedMovieCallsRetryInReverseOrder() = verifyRetries(availabilityFirst = false)

    @Test fun delayedTicketAnswersCannotCrossAccountLogoutOrPublicationChanges() {
        val movie = FixtureData.movies.first()
        val day = KartiseretApi.cinemaDay().plusDays(1).toString()
        val initial = KartiseretState(accountLoading = false, catalogPublication = "0", nowPlaying = listOf(movie), cities = FixtureData.cities, selectedDate = day)
        val state = androidx.compose.runtime.mutableStateOf(initial)
        val pending = mutableListOf<kotlinx.coroutines.CompletableDeferred<MovieAvailability>>()
        var cancelled = 0
        ui.runOnUiThread {
            val vm = androidx.lifecycle.ViewModelProvider(ui.activity)[KartiseretViewModel::class.java]
            ui.activity.setContent {
                androidx.compose.material3.MaterialTheme {
                    MovieScreen(state.value, vm, movie, null, {}, {}, {},
                        loadAvailability = {
                            val answer = kotlinx.coroutines.CompletableDeferred<MovieAvailability>()
                            pending.add(answer)
                            try { answer.await() }
                            catch (error: kotlinx.coroutines.CancellationException) { cancelled++; throw error }
                        },
                        loadSchedule = { MovieDay(emptyList()) })
                }
            }
        }
        fun change(next: KartiseretState, count: Int) {
            ui.runOnIdle {
                org.junit.Assert.assertEquals(count, pending.size)
                state.value = next
            }
        }
        change(initial.copy(user = User("A")), 1)
        change(initial.copy(user = User("B")), 2)
        change(initial.copy(user = User("B"), catalogPublication = "9"), 3)
        change(initial, 4)
        ui.runOnIdle {
            org.junit.Assert.assertEquals(5, pending.size)
            org.junit.Assert.assertEquals(4, cancelled)
            pending.last().complete(MovieAvailability(false, null))
            pending.dropLast(1).forEach {
                it.complete(MovieAvailability(true, TicketDay("Haifa", day)))
            }
        }
        text("Sign in to create a ticket alert").performScrollTo().assertIsDisplayed()
        ui.onAllNodesWithText("View showtimes · Haifa").assertCountEquals(0)
    }

    private fun verifyRetries(availabilityFirst: Boolean) {
        var schedules = 0
        var availability = 0
        val movie = FixtureData.movies.first()
        val day = KartiseretApi.cinemaDay().plusDays(1).toString()
        val state = KartiseretState(accountLoading = false, catalogPublication = "0", nowPlaying = listOf(movie), cities = FixtureData.cities, selectedDate = day)
        ui.runOnUiThread {
            val vm = androidx.lifecycle.ViewModelProvider(ui.activity)[KartiseretViewModel::class.java]
            ui.activity.setContent {
                androidx.compose.material3.MaterialTheme {
                    MovieScreen(state, vm, movie, null, {}, {}, {},
                        loadAvailability = { query ->
                            if (++availability == 1) error("offline")
                            query.legacy(listOf(Screening(movie.tmdbId, "Jerusalem", day, "Cinema City Jerusalem",
                                "23:59", "https://example.org/film", null, "2D", "Regular", "Original")))
                        },
                        loadSchedule = { input ->
                            if (input.commercialOnly) MovieDay(emptyList(), listOf(Screening(movie.tmdbId, "Jerusalem",
                                day, "Cinema City Jerusalem", "23:59", "https://example.org/film", null, "2D", "Regular", "Original")))
                            else {
                                if (++schedules == 1) error("offline")
                                MovieDay(emptyList())
                            }
                        }
                    )
                }
            }
        }
        val retry = "Could not load screenings. Retry"
        if (!availabilityFirst) {
            text(retry).performScrollTo().performClick()
            ui.waitForIdle()
            org.junit.Assert.assertEquals(1, availability)
            org.junit.Assert.assertEquals(2, schedules)
            text("Retry loading ticket alert").performScrollTo().performClick()
            ui.waitForIdle()
            org.junit.Assert.assertEquals(2, availability)
            org.junit.Assert.assertEquals(2, schedules)
            return
        }
        text("Retry loading ticket alert").performScrollTo().performClick()
        text(retry).performScrollTo()
        ui.waitForIdle()
        org.junit.Assert.assertEquals(2, availability)
        org.junit.Assert.assertEquals(1, schedules)
        preview("schedule-retry")
        text(retry).performClick()
        ui.waitForIdle()
        org.junit.Assert.assertEquals(2, availability)
        org.junit.Assert.assertEquals(2, schedules)
        preview("schedule-restored")
    }

    @androidx.compose.runtime.Composable
    private fun BookingFixture(content: @androidx.compose.runtime.Composable () -> Unit) {
        // Standalone test content bypasses the activity's dark Scaffold.
        val scheme = androidx.compose.material3.darkColorScheme(
            primary = androidx.compose.ui.graphics.Color(0xffa66ae3),
            background = androidx.compose.ui.graphics.Color(0xff212121),
            surface = androidx.compose.ui.graphics.Color(0xff303030),
            surfaceContainerHigh = androidx.compose.ui.graphics.Color(0xff393939)
        )
        androidx.compose.material3.MaterialTheme(colorScheme = scheme) {
            androidx.compose.material3.Surface(color = scheme.background, content = content)
        }
    }

    @Test fun inlineChoicesOpenTheNextDayWithoutADependentRead() {
        val movie = FixtureData.movies.first()
        val today = KartiseretApi.cinemaDay()
        val state = KartiseretState(accountLoading = false, catalogPublication = "0", nowPlaying = listOf(movie), cities = FixtureData.cities,
            selectedCity = "Jerusalem", selectedDate = today.toString())
        var status = 0
        var schedules = 0
        var standalone = 0
        ui.runOnUiThread {
            val vm = androidx.lifecycle.ViewModelProvider(ui.activity)[KartiseretViewModel::class.java]
            ui.activity.setContent {
                val scope = androidx.compose.runtime.rememberCoroutineScope()
                val reads = androidx.compose.runtime.remember { MovieDayReads(scope) { 1L } }
                BookingFixture {
                    MovieScreen(state, vm, movie, null, {}, {}, {},
                        loadAvailability = { status++; MovieAvailability(false,null) },
                        loadSchedule = { request ->
                            reads.day(request, "7", 0) {
                                schedules++
                                if (request.date == today.toString()) MovieDay(emptyList(),
                                    alternatives = mapOf(request.city to listOf(today.plusDays(1))))
                                else MovieDay(listOf(Screening(movie.tmdbId, request.city, request.date, "Lev", "20:00",
                                    "https://tickets.example/film", null, "2D", "Regular", "Original")))
                            }
                        },
                        loadChoices = { id, from, selection ->
                            val prefs = selection.preferences
                            val key = ChoicesRequest(id, from.toString(), selection.city, selection.date.toString(),
                                prefs.screeningFilters.unchecked, prefs.excludedCinemaIds)
                            reads.alternatives(key,"7",0) { standalone++; emptyMap() }
                        })
                }
            }
        }
        ui.waitUntil(8_000) { ui.onAllNodes(hasText("Next showing", substring = true)).fetchSemanticsNodes().isNotEmpty() }
        val next = ui.onNode(hasText("Next showing", substring = true))
        next.performScrollTo()
        preview("inline")
        org.junit.Assert.assertEquals(1, status)
        org.junit.Assert.assertEquals(1, schedules)
        next.performClick()
        ui.waitForIdle()
        ui.onNode(hasContentDescription("20:00", substring = true)).performScrollTo().assertIsDisplayed().assertIsEnabled()
        preview("inline-booking")
        org.junit.Assert.assertEquals(1, status)
        org.junit.Assert.assertEquals(2, schedules)
        org.junit.Assert.assertEquals(0, standalone)
    }

    @Test fun bookingContinuationIsLazyAndRetriesTheSameCandidateWithoutLosingRows() {
        val movie = FixtureData.movies.first()
        val date = KartiseretApi.cinemaDay().plusDays(1).toString()
        val calls = mutableListOf<Pair<MatchesRequest,String?>>()
        fun row(n: Int) = Screening(movie.tmdbId,"Jerusalem",date,"Lev", if (n == 51) "22:15" else "19:00",
            "https://tickets.example/$n",null,"2D","Regular","Original")
        ui.runOnUiThread {
            ui.activity.setContent {
                BookingFixture {
                    MatchingAlertDialog({ request, revision ->
                        calls.add(request to revision)
                        when (calls.size) {
                            1 -> MatchingPage(List(50) { row(it) },137,"7")
                            2 -> throw ApiException(503,"offline")
                            else -> MatchingPage(listOf(row(51)),null,"7")
                        }
                    },movie.tmdbId,AlertCriteria(listOf("Jerusalem")),date,emptyList()) {}
                }
            }
        }
        text("Matching showtimes").assertIsDisplayed()
        ui.waitForIdle()
        org.junit.Assert.assertEquals(1,calls.size)
        org.junit.Assert.assertEquals(50,calls.first().first.size)
        org.junit.Assert.assertNull(calls.first().second)
        val list = ui.onNode(hasScrollToIndexAction() and hasAnyAncestor(isDialog()))
        list.performScrollToIndex(50)
        text("Could not load screenings. Retry").performClick()
        ui.waitForIdle()
        list.performScrollToIndex(50)
        ui.onNode(hasContentDescription("22:15", substring = true)).assertIsDisplayed().assertIsEnabled()
        org.junit.Assert.assertEquals(3,calls.size)
        org.junit.Assert.assertEquals(calls[1],calls[2])
        org.junit.Assert.assertEquals("7",calls[2].second)
        org.junit.Assert.assertEquals(137,calls[2].first.offset)
        org.junit.Assert.assertEquals(50,calls[2].first.loaded)
        org.junit.Assert.assertEquals(200,calls[2].first.size)
        preview("booking-retry", dialog = true)
    }

    @Test fun bookingPublicationChangeDiscardsOldRowsBeforeRestarting() {
        val movie = FixtureData.movies.first()
        val date = KartiseretApi.cinemaDay().plusDays(1).toString()
        val calls = mutableListOf<Pair<Int,String?>>()
        fun row(time: String) = Screening(movie.tmdbId,"Jerusalem",date,"Lev",time,
            "https://tickets.example/film",null,"2D","Regular","Original")
        ui.runOnUiThread {
            ui.activity.setContent {
                BookingFixture {
                    MatchingAlertDialog({ request, revision ->
                        calls.add(request.offset to revision)
                        when (calls.size) {
                            1 -> MatchingPage(List(50) { row("19:30") },95,"7")
                            2 -> throw ApiException(409,"changed","publication_changed")
                            else -> MatchingPage(listOf(row("22:40")),null,"8")
                        }
                    },movie.tmdbId,AlertCriteria(listOf("Jerusalem")),date,emptyList()) {}
                }
            }
        }
        text("Matching showtimes").assertIsDisplayed()
        ui.waitForIdle()
        ui.onNode(hasScrollToIndexAction() and hasAnyAncestor(isDialog())).performScrollToIndex(50)
        ui.waitUntil(8_000) { ui.onAllNodes(hasContentDescription("22:40", substring = true)).fetchSemanticsNodes().isNotEmpty() }
        ui.onNode(hasContentDescription("22:40", substring = true)).assertIsDisplayed().assertIsEnabled()
        ui.onAllNodes(hasContentDescription("19:30", substring = true)).assertCountEquals(0)
        org.junit.Assert.assertEquals(listOf(0 to null,95 to "7",0 to null),calls)
        preview("booking-restart", dialog = true)
    }

    @Test fun activeSubscriptionSkipsStatusAndChoicesRetryWithoutLosingSchedule() {
        val movie = FixtureData.movies.first()
        val today = KartiseretApi.cinemaDay()
        val state = KartiseretState(accountLoading = false, catalogPublication = "0", nowPlaying = listOf(movie), cities = FixtureData.cities,
            selectedCity = "Jerusalem", selectedDate = today.toString(), user = User("A"),
            ticketAlerts = listOf(TicketAlert(movie.tmdbId)))
        var status = 0
        var schedules = 0
        var choices = 0
        ui.runOnUiThread {
            val vm = androidx.lifecycle.ViewModelProvider(ui.activity)[KartiseretViewModel::class.java]
            ui.activity.setContent {
                androidx.compose.material3.MaterialTheme {
                    MovieScreen(state, vm, movie, null, {}, {}, {},
                        loadAvailability = { status++; error("unused") },
                        loadSchedule = { request ->
                            schedules++
                            if (request.date == today.toString()) MovieDay(emptyList())
                            else MovieDay(listOf(Screening(movie.tmdbId, request.city, request.date, "Lev", "20:00",
                                "https://tickets.example/film", null, "2D", "Regular", "Original")))
                        },
                        loadChoices = { _, _, _ ->
                            if (++choices == 1) error("temporary")
                            mapOf("Jerusalem" to listOf(today.plusDays(1)), "Haifa" to listOf(today))
                        })
                }
            }
        }
        text("Retry").performScrollTo()
        preview("alternatives-retry")
        tap("Retry")
        val next = ui.onNode(hasText("Next showing", substring = true))
        next.performScrollTo()
        preview("alternatives")
        next.performClick()
        ui.waitForIdle()
        org.junit.Assert.assertEquals(0, status)
        org.junit.Assert.assertEquals(2, choices)
        org.junit.Assert.assertEquals(2, schedules)
        preview("alternative-booking")
    }

    @Test fun catalogFilmOpensLocalShowtimesAndCityPicker() {
        text("Now Playing").assertIsDisplayed()
        preview("discover")
        tap("Now Playing")
        text("A Quiet Harbor").assertIsDisplayed()
        preview("catalog")
        tap("A Quiet Harbor")
        text("Jerusalem")
        preview("film")
        text("Jerusalem").performScrollTo().performClick()
        text("Choose a city").assertIsDisplayed()
        ui.onNode(hasSetTextAction() and hasAnyAncestor(isDialog())).performTextInput("Haifa")
        ui.onNodeWithContentDescription("Open cinemas in Haifa in Google Maps").assertIsDisplayed().performClick()
        ui.onNode(hasText("Haifa") and hasAnyAncestor(isDialog()) and !hasSetTextAction()).assertIsDisplayed().performClick()
        ui.onNode(isDialog()).assertDoesNotExist()
    }

    @Test fun cinemathequesLoadsAndShowsNextDay() {
        tap("Cinematheques")
        val tomorrow = KartiseretApi.cinemaDay().plusDays(1)
        val label = tomorrow.format(java.time.format.DateTimeFormatter.ofPattern("EEE d", java.util.Locale.ENGLISH))
        tap(label)
        text("Small Hours").assertIsDisplayed()
        preview("cinematheques")
    }

    @Test fun searchesAcrossCitiesAndOpensProgrammeOnlyFilm() {
        ui.onNode(hasSetTextAction()).performScrollTo().performTextInput("Archive Film")
        val result = hasText("Archive Film") and hasClickAction() and !hasSetTextAction()
        ui.waitUntil(8_000) { ui.onAllNodes(result).fetchSemanticsNodes().isNotEmpty() }
        ui.onNode(result).performScrollTo().assertIsDisplayed()
        preview("search")
        ui.onNode(result).performClick()
        text("Haifa Cinematheque").performScrollTo().assertIsDisplayed()
    }

    @Test fun discoverSkipsTheRetiredCampaign() {
        text("Now Playing").assertHasClickAction()
        text("Coming Soon").assertHasClickAction()
        ui.onAllNodesWithText("Win 2 movie tickets! Enter our launch giveaway").assertCountEquals(0)
        ui.onAllNodesWithText("Enter giveaway").assertCountEquals(0)
    }

    @Test fun missingFilmLinkCanBeDismissedWithoutLeavingTheFixture() {
        val instrumentation = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
        ui.activityRule.scenario.onActivity { activity ->
            // ActivityScenario tracks the launch intent to identify lifecycle events.
            val original = activity.intent
            try {
                instrumentation.callActivityOnNewIntent(activity, android.content.Intent(android.content.Intent.ACTION_VIEW,
                    android.net.Uri.parse("https://${BuildConfig.APP_LINK_HOST}/ZZZ")))
            } finally {
                activity.intent = original
            }
        }
        text("Try again").performScrollTo().assertIsDisplayed()
        ui.onNodeWithText("View film on the website").assertDoesNotExist()
        text("Close").performScrollTo().performClick()
        ui.onNodeWithText("Try again").assertDoesNotExist()
    }

    @Test fun guestLanguageChangesNavigation() {
        tap("You")
        text("Preferences").performScrollTo().assertIsDisplayed()
        preview("account")
        tap("Preferences")
        tap("עברית")
        text("שפת האפליקציה").assertIsDisplayed()
        preview("preferences")
        tap("English")
        text("App language").assertIsDisplayed()
    }

    @Test fun scheduleMovesBetweenDatesAndMarksUnavailableTickets() {
        tap("Showtimes")
        text("ALL SHOWTIMES IN ISRAEL").assertIsDisplayed()
        preview("schedule")
        ui.onNodeWithContentDescription("Previous day").assertIsNotEnabled()
        ui.onNodeWithContentDescription("Next day").performClick()
        if (releaseCategory(FixtureData.movies.first { it.title == "Small Hours" }, KartiseretApi.cinemaDay().year) == ReleaseCategory.RE_RELEASES) {
            tap("Re-Releases")
        }
        text("Small Hours").performScrollTo().assertIsDisplayed()
        ui.onNode(hasContentDescription("20:00, 3D", substring = true)).performScrollTo()
            .assertIsDisplayed().assertIsNotEnabled().assertHasNoClickAction()
        ui.onNodeWithContentDescription("Previous day").performClick()
        ui.onNodeWithContentDescription("Previous day").assertIsNotEnabled()
    }

    @Test fun hebrewScheduleOpensFiltersAndAdvancesDate() {
        tap("You")
        text("Preferences").performScrollTo().performClick()
        tap("עברית")
        text("שפת האפליקציה").assertIsDisplayed()
        ui.onNodeWithContentDescription("חזרה").performClick()
        tap("הקרנות")
        text("כל ההקרנות בישראל").assertIsDisplayed()
        preview("hebrew")
        ui.onNodeWithContentDescription("היום הבא").performClick()
        ui.onNodeWithContentDescription("סינון הקרנות").performClick()
        ui.onNode(isDialog()).assertIsDisplayed()
    }
}

class TicketButtonTest {
    @get:Rule val ui = androidx.compose.ui.test.junit4.createComposeRule()

    @Test fun largeTextTicketOpensOnlyItsOwnBookingAndKeepsSpecialFormatLabel() {
        val supplied = "https://example.org/tickets/selected"
        var opened: String? = null
        val screening = Screening("123", "Jerusalem", "2026-12-15", "Cinema City", "21:10",
            supplied, supplied, "2D IMAX", "VIP", "Hebrew")
        ui.setContent {
            val density = androidx.compose.ui.platform.LocalDensity.current
            androidx.compose.runtime.CompositionLocalProvider(
                androidx.compose.ui.platform.LocalDensity provides androidx.compose.ui.unit.Density(density.density, 1.6f)
            ) {
                ShowtimeTicket(screening, screening.cinema, "Harbor") { opened = it }
            }
        }
        ui.onNode(hasContentDescription("21:10, IMAX, VIP", substring = true))
            .assertIsDisplayed().assertHasClickAction().performClick()
        ui.runOnIdle { org.junit.Assert.assertEquals(supplied, opened) }
    }
}
