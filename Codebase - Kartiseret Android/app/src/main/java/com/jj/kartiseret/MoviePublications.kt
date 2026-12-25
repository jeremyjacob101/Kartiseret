package com.jj.kartiseret

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

// Both catalog requests start together. Publish a verified pin atomically with
// the first usable list. A late sibling must not undo a conflict refresh.
internal class MoviePublications(
    private val state: MutableStateFlow<KartiseretState>,
    private val catalog: suspend (Boolean) -> CatalogResult
) {
    private val mutex = Mutex()
    private var recovered: String? = null
    // ViewModel and screen calls are confined to the main dispatcher.
    private var sequence = 0L
    private val applied = mutableMapOf<Boolean, Long>()

    suspend fun load(soon: Boolean, startedAt: String?): CatalogResult {
        val generation = ++sequence
        val result = catalog(soon)
        currentCoroutineContext().ensureActive()
        // A catalog reload triggered by a conflict can finish before the
        // original concurrent request. Discard that old list as well.
        if (generation < (applied[soon] ?: 0L)) return result
        applied[soon] = generation
        state.update { current ->
            val pin = if (current.catalogPublication == startedAt) result.publicationRevision
                else current.catalogPublication
            if (soon) current.copy(comingSoon = result.data.movies, catalogPublication = pin)
            else current.copy(nowPlaying = result.data.movies, catalogPublication = pin)
        }
        return result
    }

    // If even the first reply hasn't arrived, the UI waits for a verified
    // catalog or shows a retry. A real movie request never uses a null pin.
    suspend fun <T> read(pin: String, fetch: suspend (String) -> T): T {
        check(state.value.catalogPublication == pin)
        val value = try {
            fetch(pin)
        } catch (error: ApiException) {
            if (error.code == "publication_changed") refresh(pin)
            // A new pin restarts all the screen's keyed reads together. Do
            // not return a new answer to a caller still rendering the old pin.
            throw error
        }
        currentCoroutineContext().ensureActive()
        check(state.value.catalogPublication == pin)
        return value
    }

    // One automatic recovery for the whole screen, even if multiple reads
    // conflict. Persistent conflicts need a deliberate retry, not a loop.
    fun allowRecovery() { recovered = null }

    suspend fun refresh(pin: String?, movie: Boolean = true) = mutex.withLock {
        if (state.value.catalogPublication != pin || (movie && pin != null && recovered == pin)) return@withLock
        val result = try {
            load(false, pin)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (state.value.catalogPublication != pin) return@withLock
            load(true, pin)
        }
        if (movie) recovered = result.publicationRevision
    }
}

internal fun KartiseretState.movieProgramme(): List<Screening> =
    if (catalogPublication != null && programmePublication == catalogPublication) cinematheques else emptyList()
