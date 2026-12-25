package com.jj.kartiseret

import java.time.LocalDate
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.yield
import kotlinx.serialization.json.jsonObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.Assert.*
import org.junit.Test

class TicketSummaryTest {
    private val date = LocalDate.of(2099, 5, 1)
    private val query = TicketLookup("23", date, AlertCriteria(listOf("Haifa")))
    private val empty = """{"data":{"version":2,"targets":[]}}"""
    private val missing = """{"error":{"code":"not_found","message":"The requested API route was not found."}}"""
    private val old = """{"data":{"showtimes":[]}}"""
    private val calls = mutableListOf<Request>()

    private fun api(vararg replies: Pair<Int, String>, enabled: Boolean = true, revision: String = "7"): KartiseretApi {
        calls.clear()
        val client = OkHttpClient.Builder().addInterceptor { chain ->
            val (status, body) = replies[calls.size]
            calls.add(chain.request())
            Response.Builder().request(chain.request()).code(status).message("test")
                .protocol(Protocol.HTTP_1_1).header("X-Kartiseret-Publication", revision)
                .body(body.toResponseBody("application/json".toMediaType())).build()
        }.build()
        return KartiseretApi("https://example.test", enabled, client)
    }

    @Test fun statusIsPrivateAndIndependentOfSelectedDay() = runBlocking {
        val result = api(200 to empty).ticketSummary(query, "7")
        assertFalse(result.covered)
        val call = calls.single()
        assertEquals("POST", call.method)
        assertEquals("https://example.test/api/v2/ticket-availability/discover", call.url.toString())
        assertEquals("7", call.header("X-Kartiseret-Publication"))
        assertEquals("no-store", call.header("Cache-Control"))
        assertNull(call.header("Authorization"))
        assertNull(call.header("X-Kartiseret-Account-Id"))
        val body = Buffer().also { call.body!!.writeTo(it) }.readUtf8()
        val obj = accountJson.parseToJsonElement(body).jsonObject
        assertEquals("""["Haifa"]""", obj.getValue("alert").jsonObject["cities"].toString())
        assertFalse("selection" in obj)
        assertEquals("\"status\"", obj["kind"].toString())
    }

    @Test fun legacyRouterUnsupportedVersionAndRollbackPreserveThePinnedGet() = runBlocking {
        for (reply in listOf(404 to missing, 501 to """{"error":{"code":"unsupported_version"}}""")) {
            api(reply, 200 to old).ticketSummary(query, "7")
            assertEquals(listOf("POST","GET"), calls.map { it.method })
            assertEquals("7", calls.last().header("X-Kartiseret-Publication"))
            assertEquals("/api/v1/ticket-availability", calls.last().url.encodedPath)
        }
        api(200 to old, enabled = false).ticketSummary(query, "7")
        assertEquals("GET", calls.single().method)
    }

    @Test fun failuresNeverCreateFalseAbsenceOrDownloadLegacyData() = runBlocking {
        for (response in listOf(
            409 to """{"error":{"code":"publication_changed"}}""",
            404 to """{"error":{"code":"not_found","message":"Movie missing"}}""",
            429 to "busy", 503 to "offline", 200 to "bad JSON",
            200 to empty.replace("[]", "null"), 200 to empty.replace(":2", ":3")
        )) {
            val client = api(response, 200 to old)
            assertTrue(runCatching { client.ticketSummary(query, "7") }.isFailure)
            assertEquals("POST", calls.single().method)
        }
        val stale = api(200 to empty, revision = "8")
        assertTrue(runCatching { stale.ticketSummary(query, "7") }.isFailure)
    }

    @Test fun coalescesUntilTheLastConsumerLeavesAndNeverCachesErrors() = runBlocking {
        var time = 0L
        var calls = 0
        val cache = MovieReadCache<String, Int>(this, 2) { time }
        val answer = CompletableDeferred<Int>()
        val first = async { cache.get("film") { calls++; answer.await() } }
        val second = async { cache.get("film") { calls++; answer.await() } }
        yield()
        first.cancelAndJoin()
        answer.complete(7)
        assertEquals(7, second.await())
        assertEquals(1, calls)
        assertEquals(7, cache.get("film") { 8 })
        time += 60_000_000_000L
        assertEquals(8, cache.get("film") { 8 })
        cache.get("next") { 2 }
        cache.get("film") { 9 }
        cache.get("third") { 3 }
        assertEquals(10, cache.get("next") { 10 })
        val waiting = CompletableDeferred<Unit>()
        val abandoned = async { cache.get("fast") { waiting.complete(Unit); CompletableDeferred<Int>().await() } }
        waiting.await()
        abandoned.cancelAndJoin()
        assertEquals(1, cache.get("fast") { 1 })
        val blocked = CompletableDeferred<Int>()
        val late = async { cache.get("old") { blocked.await() } }
        yield()
        cache.clear()
        blocked.complete(3)
        late.await()
        assertEquals(4, cache.get("old") { 4 })
        val supervisor = kotlinx.coroutines.SupervisorJob()
        val reads = MovieReadCache<String, Int>(kotlinx.coroutines.CoroutineScope(coroutineContext + supervisor), 1)
        try {
            assertTrue(runCatching { reads.get("retry") { error("offline") } }.isFailure)
            assertEquals(5, reads.get("retry") { 5 })
        } finally { supervisor.cancel() }
    }

    @Test fun selectedDayAndAlternativesAreIndependentAndNeverFallbackOnInvalidData() = runBlocking {
        val row = """{"screeningCity":"Haifa","dateOfShowing":"$date","cinema":"Lev","showtime":"18:00"}"""
        val payload = """{"data":{"version":2,"showtimes":[$row],"supplement":[]}}"""
        val request = DayRequest(query.id, date.toString(), "Haifa", date.toString())
        val dates = ChoicesRequest(query.id, date.toString(), "Haifa", date.toString(), FilterGroups(), listOf("skip"))
        val next = """{"data":{"version":2,"alternatives":[{"city":"Haifa","date":"${date.plusDays(179)}"}]}}"""
        val client = api(200 to payload, 200 to next, 200 to payload, 200 to next.replace(date.plusDays(179).toString(),date.plusDays(180).toString()))
        assertNull(client.movieDay(request, "7") { error("unexpected fallback") }.rows.single().bookingLink(false))
        assertEquals(date.plusDays(179),client.movieChoices(dates, "7") { error("unexpected fallback") }["Haifa"]?.single())
        assertTrue(runCatching { client.movieDay(request.copy(city="Jerusalem"), "7") { MovieDay(emptyList()) } }.isFailure)
        assertTrue(runCatching { client.movieChoices(dates, "7") { emptyMap() } }.isFailure)
        assertTrue(calls.all { it.method == "POST" && it.url.query == null && it.header("Authorization")==null })
        val unsupported = api(404 to missing)
        assertTrue(unsupported.movieDay(request, "7") { MovieDay(emptyList(), needsLegacy=true) }.needsLegacy)
    }

    @Test fun packedBookingsKeepBothLanguagesAndEveryDistinctLink() {
        val input = MatchesRequest("23",date.toString(),query.criteria,0)
        val page = MatchingTickets(2,2,listOf(listOf("Haifa"),listOf(date.toString()),listOf("Lev"),listOf("20:00"),
            listOf("https://tickets.example/a",null),listOf("https://tickets.example/b","https://tickets.example/c"),
            listOf("2D"),listOf("Regular"),listOf(null,"Hebrew")),null)
        val rows = page.page(input,"7").rows
        assertEquals("https://tickets.example/a",rows[0].englishHref)
        assertEquals("https://tickets.example/b",rows[0].hebrewHref)
        assertEquals("https://tickets.example/c",rows[1].bookingLink(false))
        assertTrue(runCatching { page.copy(count=3).page(input,"7") }.isFailure)
    }

    @Test fun inlineAlternativesOnlySeedAnExactLiveCacheKey() = runBlocking {
        var minute = 2L
        val cache = MovieDayReads(this) { minute }
        val input = DayRequest(query.id, date.toString(), "Haifa", date.toString(),
            ifEmpty = DayPreferences(FilterGroups(screenFormat = listOf("3D")), listOf("skip")))
        val alternatives = mapOf("Jerusalem" to listOf(date))
        val payload = """{"data":{"version":2,"showtimes":[],"supplement":[],"alternatives":[{"city":"Jerusalem","date":"$date"}]}}"""
        val client = api(200 to payload)
        val day = cache.day(input,"7",1) { client.movieDay(input,"7") { error("fallback") } }
        assertNull(day.alternatives)
        val key = requireNotNull(input.choices())
        assertEquals(alternatives,cache.alternatives(key,"7",1) { error("redundant request") })
        val call = calls.single()
        val json = accountJson.parseToJsonElement(Buffer().also { call.body!!.writeTo(it) }.readUtf8()).jsonObject
        assertEquals("""{"filters":{"screenFormat":["3D"]},"excludedCinemaIds":["skip"]}""",json["ifEmpty"].toString())
        assertEquals("no-store",call.header("Cache-Control"))
        assertEquals("7",call.header("X-Kartiseret-Publication"))
        assertNull(call.url.query)
        assertNull(call.header("Authorization"))
        assertEquals(day,cache.day(input.copy(ifEmpty=DayPreferences()),"7",1) { error("raw schedule was not reused") })
        for (different in listOf(key.copy(filters=FilterGroups()),key.copy(excludedCinemaIds=emptyList()),
            key.copy(city="Afula"),key.copy(date=date.plusDays(1).toString()),key.copy(tmdbId="24"))) {
            assertTrue(cache.alternatives(different,"7",1) { emptyMap() }.isEmpty())
        }
        assertTrue(cache.alternatives(key,"7",2) { emptyMap() }.isEmpty())
        assertTrue(cache.alternatives(key,"8",1) { emptyMap() }.isEmpty())
        minute++
        assertTrue(cache.alternatives(key,"7",1) { emptyMap() }.isEmpty())
    }

    @Test fun emptyInlineIsDefinitiveButAnOmissionOrStaleCompletionIsNot() = runBlocking {
        var minute = 1L
        val cache = MovieDayReads(this) { minute }
        val input = DayRequest(query.id,date.toString(),"Haifa",date.toString(),ifEmpty=DayPreferences())
        val key = requireNotNull(input.choices())
        val next = mapOf("Haifa" to listOf(date.plusDays(2)))
        val payload = """{"data":{"version":2,"showtimes":[],"supplement":[],"alternatives":[]}}"""
        val client = api(200 to payload,200 to payload.replace(""","alternatives":[]""",""))
        cache.day(input,"7",0) { client.movieDay(input,"7") { error("fallback") } }
        assertTrue(cache.alternatives(key,"7",0) { error("unexpected read") }.isEmpty())
        cache.clear()
        cache.day(input,"7",0) { client.movieDay(input,"7") { error("fallback") } }
        assertEquals(next,cache.alternatives(key,"7",0) { next })
        for (invalidate in listOf<() -> Unit>({ minute++ }, { cache.clear() })) {
            cache.clear()
            val pending = CompletableDeferred<MovieDay>()
            val started = CompletableDeferred<Unit>()
            val read = async { cache.day(input,"7",0) { started.complete(Unit); pending.await() } }
            started.await()
            invalidate()
            pending.complete(MovieDay(emptyList(),alternatives=emptyMap()))
            read.await()
            assertEquals(next,cache.alternatives(key,"7",0) { next })
        }
        cache.clear()
        val active = CompletableDeferred<Unit>()
        val reply = CompletableDeferred<Map<String,List<LocalDate>>>()
        val standalone = async { cache.alternatives(key,"7",0) { active.complete(Unit); reply.await() } }
        active.await()
        cache.day(input,"7",0) { MovieDay(emptyList(),alternatives=emptyMap()) }
        reply.complete(next)
        assertEquals(next,standalone.await())
        assertEquals(next,cache.alternatives(key,"7",0) { error("lost pending response") })
    }

    @Test fun malformedInlineAndFailedBookingsNeverUseTheNationwideRoute() = runBlocking {
        val input = DayRequest(query.id,date.toString(),"Haifa",date.toString(),ifEmpty=DayPreferences())
        val booking = MatchesRequest(query.id,date.toString(),query.criteria,0)
        for (failure in listOf(401,403,409,429,500,503)) {
            val client = api(failure to "offline",failure to "offline")
            assertTrue(runCatching { client.movieDay(input,"7") { error("legacy") } }.exceptionOrNull() is ApiException)
            assertTrue(runCatching { client.ticketMatches(booking,null) }.exceptionOrNull() is ApiException)
            assertEquals(listOf("POST","POST"),calls.map { it.method })
        }
        for (bad in listOf("""{"city":"Haifa","date":"$date"}""",
            """{"city":"A","date":"${date.plusDays(180)}"}""",
            """{"city":"A","date":"$date"},{"city":"A","date":"$date"}""")) {
            val result = api(200 to """{"data":{"version":2,"showtimes":[],"supplement":[],"alternatives":[$bad]}}""")
            assertTrue(runCatching { result.movieDay(input,"7") { MovieDay(emptyList()) } }.isFailure)
            assertEquals("POST",calls.single().method)
        }
    }

    @Test fun deepPagesUseVisibleCountAndRestoreLanguagePrefixesExactly() {
        val input = MatchesRequest(query.id,date.toString(),query.criteria,0)
        val columns = listOf(listOf("Haifa"),listOf(date.toString()),listOf("Lev"),listOf("20:00"),
            listOf("",null),listOf("h?x=a%2Fb#end","b"),listOf("2D"),listOf("Regular"),listOf(null))
        val packed = MatchingTickets(2,2,columns,null,listOf("https://example.org/","https://example.org/he/"))
        val rows = packed.page(input,"7").rows
        assertEquals("https://example.org/",rows[0].englishHref)
        assertNull(rows[1].englishHref)
        assertEquals("https://example.org/he/h?x=a%2Fb#end",rows[0].hebrewHref)
        assertEquals("https://example.org/he/b",rows[1].bookingLink(false))
        for (bad in listOf(listOf(""),listOf("javascript:/",""),listOf("https://",""),listOf("a","b","c"))) {
            assertTrue(runCatching { packed.copy(prefixes=bad).page(input,"7") }.isFailure)
        }
        for ((loaded,limit) in listOf(0 to 50,50 to 200,250 to 250,500 to 500,1000 to 500)) {
            val request = input.copy(offset=if(loaded==0)0 else loaded+600,loaded=loaded)
            assertEquals(limit,request.size)
            val json = accountJson.parseToJsonElement(request.body()).jsonObject
            assertEquals("\"bookings\"",json["kind"].toString())
            assertFalse("alert" in json || "notificationMode" in json || "filters" in json)
            assertEquals(loaded!=0,"offset" in json)
            assertEquals(limit>200,"batch" in json)
            if (limit>200) assertEquals(limit.toString(),json["batch"].toString())
            val full = packed.copy(count=limit,columns=columns.map { it.take(1) },nextOffset=request.offset+limit)
            assertEquals(limit,full.page(request,"7").rows.size)
            assertTrue(runCatching { full.copy(nextOffset=Int.MIN_VALUE).page(request,"7") }.isFailure)
            assertTrue(runCatching { full.copy(nextOffset=request.offset+limit-1).page(request,"7") }.isFailure)
            assertTrue(runCatching { full.copy(count=limit+1,nextOffset=null).page(request,"7") }.isFailure)
        }
        val criteria = query.criteria.copy(cities=emptyList(),filters=AlertFilters(screenFormat=listOf("3D")))
        val filtered = accountJson.parseToJsonElement(input.copy(alert=criteria).body()).jsonObject
        assertEquals("[]",filtered["cities"].toString())
        assertEquals("""{"screenFormat":["3D"]}""",filtered["filters"].toString())
    }

    @Test fun matchesPinThePublicationAndNeverAppendLegacyOrLoop() = runBlocking {
        val request = MatchesRequest("23", date.toString(), query.criteria, 0)
        val result = api(200 to """{"data":{"version":2,"count":0,"columns":[[],[],[],[],[],[],[],[],[]],"nextOffset":null}}""")
            .ticketMatches(request, null)
        assertEquals("7", result.revision)
        assertNull(result.nextOffset)
        val next = request.copy(offset = 50)
        val client = api(404 to missing, 200 to old)
        assertTrue(runCatching { client.ticketMatches(next, "7") }.isFailure)
        assertEquals("7", calls.single().header("X-Kartiseret-Publication"))
        assertTrue(runCatching { MatchingTickets(2, 0, List(9) { emptyList() }, 50).page(next, "7") }.isFailure)
        val fallback = api(404 to missing, 200 to old).ticketMatches(request, null)
        assertNull(fallback.revision)
        assertNull(fallback.nextOffset)
    }
}
