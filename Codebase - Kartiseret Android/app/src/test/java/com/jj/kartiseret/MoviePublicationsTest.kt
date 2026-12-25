package com.jj.kartiseret

import java.time.LocalDate
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.Assert.*
import org.junit.Test

class MoviePublicationsTest {
    private val date = LocalDate.of(2099, 5, 1)
    private val movie = Movie("9100001", "Test", 2099, movieCode = "movie123")
    private val query = TicketLookup(movie.tmdbId, date, AlertCriteria(listOf("Afula")))
    private val input = DayRequest(movie.tmdbId, date.toString(), "Afula", date.toString(), ifEmpty = DayPreferences())
    private val status = """{"targets":[{"city":"Afula","date":"$date","showtime":"21:00"}],"version":2}"""
    private val emptyDay = """{"showtimes":[],"supplement":[],"alternatives":[],"version":2}"""
    private fun catalog(pin: String) = CatalogResult(Catalog(movies = listOf(movie)), pin)
    private fun conflict(): Nothing = throw ApiException(409, "Changed", "publication_changed")

    private fun client(answer: (String, String?) -> Pair<String?, String>): KartiseretApi {
        val http = OkHttpClient.Builder().addInterceptor { chain ->
            val request = chain.request()
            val path = request.url.encodedPath
            val operation = request.body?.let {
                val body = Buffer().also { b -> it.writeTo(b) }.readUtf8()
                if (body.contains("\"status\"")) "status" else "schedule"
            } ?: path.substringAfterLast('/')
            val (revision, data) = answer(operation, request.header("X-Kartiseret-Publication"))
            Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(200).message("OK")
                .apply { if (revision != null) header("X-Kartiseret-Publication", revision) }
                .body("""{"data":$data,"error":null}""".toResponseBody("application/json".toMediaType())).build()
        }.build()
        return KartiseretApi("https://example.test", true, http)
    }

    @Test fun comingSoonPinsTheDeepLinkBeforeDelayedOrFailedNowPlaying() = runBlocking {
        for (fail in listOf(false, true)) {
            val state = MutableStateFlow(KartiseretState())
            val gate = CompletableDeferred<Unit>()
            val publications = MoviePublications(state) { soon ->
                if (!soon) {
                    gate.await()
                    if (fail) error("offline")
                }
                catalog(if (soon) "6790" else "6789")
            }
            val delayed = async { runCatching { publications.load(false, null) } }
            yield()
            publications.load(true, null)
            assertEquals(movie, state.value.movie(movie.tmdbId))
            assertEquals("6790", state.value.catalogPublication)
            assertFalse(delayed.isCompleted)
            gate.complete(Unit)
            assertEquals(fail, delayed.await().isFailure)
            assertEquals("6790", state.value.catalogPublication)
        }
    }

    @Test fun staleNowPlayingCannotUndoRecoveryOrBlockTheOtherList() = runBlocking {
        val state = MutableStateFlow(KartiseretState())
        val gate = CompletableDeferred<Unit>()
        var nowCalls = 0
        val publications = MoviePublications(state) { soon ->
            when {
                soon -> catalog("7")
                ++nowCalls == 1 -> {
                    gate.await()
                    CatalogResult(Catalog(), "6")
                }
                else -> catalog("8")
            }
        }
        val delayed = async { publications.load(false, null) }
        yield()
        publications.load(true, null)
        assertTrue(runCatching { publications.read<Unit>("7") { conflict() } }.isFailure)
        gate.complete(Unit)
        delayed.await()
        assertEquals("8", state.value.catalogPublication)
        assertEquals(listOf(movie), state.value.nowPlaying)
        assertEquals(listOf(movie), state.value.comingSoon)
    }

    @Test fun simultaneousReadsArePinnedAndDoNotSerializeOrPublishAcrossAChange() = runBlocking {
        for (statusFirst in listOf(true, false)) for (mismatch in listOf(true, false)) {
            val state = MutableStateFlow(KartiseretState())
            val loads = mutableListOf<Boolean>()
            val publications = MoviePublications(state) { soon ->
                loads += soon
                catalog(if (loads.size == 1) "6790" else "6791")
            }
            publications.load(true, null)
            val pin = requireNotNull(state.value.catalogPublication)
            val calls = CopyOnWriteArrayList<Pair<String, String?>>()
            val api = client { operation, expected ->
                calls += operation to expected
                val stale = mismatch && operation == "schedule" && expected == "6790"
                (if (stale) "6791" else expected) to if (operation == "status") status else emptyDay
            }
            val statusGate = CompletableDeferred<Unit>()
            val dayGate = CompletableDeferred<Unit>()
            val entered = mutableSetOf<String>()
            val a = async { runCatching { publications.read(pin) {
                entered += "status"
                statusGate.await()
                api.ticketSummary(query, it)
            } } }
            val b = async { runCatching { publications.read(pin) {
                entered += "schedule"
                dayGate.await()
                api.movieDay(input, it) { error("legacy") }
            } } }
            yield()
            assertEquals(setOf("status", "schedule"), entered)
            if (statusFirst) {
                statusGate.complete(Unit)
                assertTrue(a.await().getOrThrow().covered)
                dayGate.complete(Unit)
            } else {
                dayGate.complete(Unit)
                b.await()
                statusGate.complete(Unit)
            }
            assertEquals(!mismatch, b.await().isSuccess)
            assertEquals(!mismatch || statusFirst, a.await().isSuccess)
            assertEquals(2, calls.size)
            assertTrue(calls.all { it.second == "6790" })
            assertEquals(if (mismatch) "6791" else "6790", state.value.catalogPublication)
            assertEquals(if (mismatch) 2 else 1, loads.size)
            if (mismatch) {
                assertEquals("publication_changed", (b.await().exceptionOrNull() as ApiException).code)
                val fresh = publications.read("6791") { api.movieDay(input, it) { error("legacy") } }
                assertTrue(fresh.rows.isEmpty())
                assertEquals("6791", calls.last().second)
            }
        }
    }

    @Test fun repeatedConflictStopsAndExplicitRetryCanRecoverWhenNowPlayingFails() = runBlocking {
        val state = MutableStateFlow(KartiseretState(catalogPublication = "7"))
        val calls = mutableListOf<Boolean>()
        val gate = CompletableDeferred<Unit>()
        val publications = MoviePublications(state) { soon ->
            calls += soon
            gate.await()
            if (!soon) error("Now Playing unavailable")
            catalog(if (calls.size == 2) "8" else "9")
        }
        val conflicts = List(3) { async { runCatching { publications.read<Unit>("7") { conflict() } } } }
        yield()
        assertEquals(listOf(false), calls)
        gate.complete(Unit)
        assertTrue(conflicts.awaitAll().all { it.isFailure })
        assertEquals("8", state.value.catalogPublication)
        assertTrue(runCatching { publications.read<Unit>("8") { conflict() } }.isFailure)
        assertEquals(listOf(false, true), calls)
        publications.allowRecovery()
        assertTrue(runCatching { publications.read<Unit>("8") { conflict() } }.isFailure)
        assertEquals("9", state.value.catalogPublication)
        assertEquals("9", publications.read("9") { it })
    }

    @Test fun cancelledReadersAndOldKeysCannotDeliverOrPrimeTheNextSelection() = runBlocking {
        val state = MutableStateFlow(KartiseretState(catalogPublication = "7"))
        val publications = MoviePublications(state) { error("unexpected refresh") }
        val cache = MovieDayReads(this) { 100L }
        val pending = CompletableDeferred<MovieDay>()
        val read = async { publications.read("7") { pin -> cache.day(input, pin, 1) { pending.await() } } }
        yield()
        read.cancelAndJoin()
        cache.clear()
        pending.complete(MovieDay(emptyList(), alternatives = mapOf("Haifa" to listOf(date))))
        state.value = state.value.copy(catalogPublication = "8")
        var ran = false
        assertTrue(runCatching { publications.read("7") { ran = true } }.isFailure)
        assertFalse(ran)
        val fresh = publications.read("8") { pin ->
            cache.alternatives(requireNotNull(input.choices()), pin, 2) { emptyMap() }
        }
        assertTrue(fresh.isEmpty())
    }

    @Test fun unverifiedOrConflictingProgrammeDataCannotEnterTheMovieSchedule() = runBlocking {
        val row = Screening(movie.tmdbId, "Afula", date.toString(), "Lev", "21:00")
        val state = KartiseretState(cinematheques = listOf(row))
        assertTrue(state.movieProgramme().isEmpty())
        assertTrue(state.copy(catalogPublication = "7").movieProgramme().isEmpty())
        assertTrue(state.copy(catalogPublication = "7", programmePublication = "8").movieProgramme().isEmpty())
        assertEquals(listOf(row), state.copy(catalogPublication = "7", programmePublication = "7").movieProgramme())
        for (invalid in listOf(null, "7x", "07", "-1")) {
            val api = client { _, _ -> invalid to "{}" }
            assertTrue(runCatching { api.catalog(true) }.isFailure)
            assertTrue(runCatching { api.cinematheques("a", "b") }.isFailure)
        }
        val api = client { _, _ -> "8" to "{}" }
        assertEquals("8", api.cinematheques("a", "b").second)
        val error = runCatching { api.cinematheques("a", "b", "7") }.exceptionOrNull()
        assertEquals("publication_changed", (error as ApiException).code)
    }
}
