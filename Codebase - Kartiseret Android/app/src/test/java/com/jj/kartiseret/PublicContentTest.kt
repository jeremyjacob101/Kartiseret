package com.jj.kartiseret

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.*
import org.junit.Test

class PublicContentTest {
    private val city = City("Haifa", "חיפה", neighboringCities = listOf("Afula"))
    private val directory = Theaters(cities = listOf(city))
    private val hero = FixtureData.featured()
    private val movie = FixtureData.movies.first()

    @Test fun directoryIsUsableWhileCatalogsAndFeaturedArePending() = runBlocking {
        withTimeout(5_000) {
            val state = MutableStateFlow(KartiseretState(catalogLoading = true))
            val slow = CompletableDeferred<Unit>()
            val calls = mutableListOf<String>()
            val job = launch {
                state.loadPublicContent(
                    { calls += "cities"; directory },
                    { calls += "hero"; slow.await(); hero }
                ) { calls += "catalog-$it"; slow.await() }
            }
            state.first { it.cities == listOf(city) }
            assertTrue(state.value.catalogLoading)
            assertNull(state.value.featured)
            slow.complete(Unit)
            job.join()
            assertEquals(listOf("catalog-false", "catalog-true", "cities", "hero"), calls.sorted())
            assertEquals(hero, state.value.featured)
            assertTrue(state.value.catalogLoaded)
            assertFalse(state.value.catalogLoading)
        }
    }

    @Test fun featuredWaitsForBothCatalogsButNotTheaterDirectory() = runBlocking {
        withTimeout(5_000) {
            for (slowSoon in listOf(true, false)) {
                val state = MutableStateFlow(KartiseretState(catalogLoading = true))
                val slow = CompletableDeferred<Unit>()
                val heroReady = CompletableDeferred<Unit>()
                val cities = CompletableDeferred<Theaters>()
                val job = launch {
                    state.loadPublicContent({ cities.await() }, { heroReady.complete(Unit); hero }) { soon ->
                        if (soon == slowSoon) slow.await()
                    }
                }
                heroReady.await()
                assertNull(state.value.featured)
                slow.complete(Unit)
                state.first { it.featured == hero }
                assertTrue(state.value.catalogLoading)
                assertTrue(state.value.cities.isEmpty())
                cities.complete(directory)
                job.join()
                assertNull(state.value.error)
            }
        }
    }

    @Test fun lateExtrasCannotReplaceNewerPublicationOrRestoreSignedOutState() = runBlocking {
        withTimeout(5_000) {
            val state = MutableStateFlow(KartiseretState(catalogLoading = true, user = User("A")))
            val reply = CompletableDeferred<HomepageFeatured>()
            val job = launch {
                state.loadPublicContent({ directory }, { reply.await() }) { soon ->
                    if (!soon) state.update { it.copy(nowPlaying = listOf(movie), catalogPublication = "1") }
                }
            }
            state.first { it.catalogPublication == "1" }
            state.update { it.asGuest(Preferences(location = "Haifa")).copy(
                nowPlaying = listOf(movie.copy(title = "Updated")), catalogPublication = "2") }
            assertNull(state.value.user)
            state.update { it.copy(user = User("B")) }
            reply.complete(hero)
            job.join()
            assertEquals("2", state.value.catalogPublication)
            assertEquals("Updated", state.value.nowPlaying.single().title)
            assertEquals("Haifa", state.value.selectedCity)
            assertEquals("B", state.value.user?.id)
        }
    }

    @Test fun failuresRetainGoodContentAndRetryRecovers() = runBlocking {
        for (failures in 1..15) {
            val state = MutableStateFlow(KartiseretState(catalogLoading = true, featured = hero,
                cities = listOf(city), nowPlaying = listOf(movie)))
            fun checkPart(bit: Int, message: String) { if (failures and bit != 0) error(message) }
            state.loadPublicContent({ checkPart(4, "cities"); directory }, { checkPart(8, "hero"); hero }) {
                if (it) checkPart(2, "soon") else checkPart(1, "now")
            }
            val expected = listOf("now", "soon", "cities").filterIndexed { i, _ -> failures and (1 shl i) != 0 }
            assertEquals(expected.firstOrNull(), state.value.error)
            assertEquals(listOf(movie), state.value.nowPlaying)
            assertEquals(listOf(city), state.value.cities)
            assertEquals(hero, state.value.featured)
            assertFalse(state.value.catalogLoading)
            state.loadPublicContent({ directory }, { hero }) {}
            assertNull(state.value.error)
            assertTrue(state.value.catalogLoaded)
        }
    }

    @Test fun cancellationIsNotReportedAsAnEmptyOrFailedCatalog() = runBlocking {
        withTimeout(5_000) {
            val state = MutableStateFlow(KartiseretState(catalogLoading = true))
            val job = launch {
                state.loadPublicContent({ directory }, { kotlinx.coroutines.awaitCancellation() }) {}
            }
            state.first { it.cities.isNotEmpty() }
            job.cancelAndJoin()
            assertFalse(state.value.catalogLoaded)
            assertNull(state.value.error)
            assertNull(state.value.featured)
        }
    }
}
