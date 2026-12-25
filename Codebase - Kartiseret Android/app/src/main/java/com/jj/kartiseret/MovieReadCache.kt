package com.jj.kartiseret

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

// One owner (the ViewModel), independent waiting screens. Only the last
// departing waiter can cancel the producer. Failed reads never become hits.
internal class MovieReadCache<K, V>(
    private val scope: CoroutineScope,
    private val capacity: Int,
    private val now: () -> Long = System::nanoTime
) {
    private class Pending<V>(val read: Deferred<V>, val started: Long, var users: Int = 0)
    private val completed = LinkedHashMap<K, Pair<Long, V>>(capacity, 0.75f, true)
    private val pending = mutableMapOf<K, Pending<V>>()

    suspend fun get(key: K, load: suspend () -> V): V {
        currentCoroutineContext().ensureActive()
        val item = synchronized(this) {
            val time = now()
            completed[key]?.let { (started, value) ->
                if (time - started in 0L until 60_000_000_000L) return value
                completed.remove(key)
            }
            pending.getOrPut(key) {
                Pending(scope.async(start = CoroutineStart.LAZY) { load() }, time)
            }.also { it.users++ }
        }
        try {
            val answer = item.read.await()
            currentCoroutineContext().ensureActive()
            synchronized(this) {
                if (pending[key] === item) {
                    completed[key] = item.started to answer
                    if (completed.size > capacity) completed.remove(completed.keys.first())
                }
            }
            return answer
        } finally {
            val cancel = synchronized(this) {
                if (--item.users == 0 && pending[key] === item) pending.remove(key) else null
            }
            cancel?.read?.cancel()
        }
    }

    // Inline discovery must never replace a current read or refresh its lifetime.
    @Synchronized fun seed(key: K, value: V) {
        if (key in pending || key in completed) return
        completed[key] = now() to value
        if (completed.size > capacity) completed.remove(completed.keys.first())
    }

    // Drop ownership of pending reads without stranding a mounted screen.
    // The identity check above prevents stale writes after invalidation.
    @Synchronized fun clear() {
        completed.clear()
        pending.clear()
    }
}

// Only raw programme and commercial rows can be reused across filters.
// An explicitly empty map is a successful discovery, unlike an omitted one.
internal class MovieDayReads(scope: CoroutineScope,
    private val minute: () -> Long = { System.currentTimeMillis() / 60_000 }
) {
    private data class Key(val input: ChoicesRequest, val revision: String, val owner: Int, val minute: Long)
    private val days = MovieReadCache<Pair<DayRequest, String>, MovieDay>(scope, 24)
    private val choices = MovieReadCache<Key, Map<String, List<java.time.LocalDate>>>(scope, 12)
    private var generation = 0L

    suspend fun day(input: DayRequest, revision: String, owner: Int, load: suspend () -> MovieDay): MovieDay {
        val started = generation
        val key = input.choices()?.let { Key(it, revision, owner, minute()) }
        return days.get(input.copy(ifEmpty = null) to revision) {
            val result = load()
            currentCoroutineContext().ensureActive()
            if (key != null && result.alternatives != null && generation == started && minute() == key.minute) {
                choices.seed(key, result.alternatives)
            }
            result.copy(alternatives = null)
        }
    }

    suspend fun alternatives(input: ChoicesRequest, revision: String, owner: Int,
        load: suspend () -> Map<String, List<java.time.LocalDate>>
    ) = choices.get(Key(input, revision, owner, minute()), load)

    fun clear() {
        generation++
        days.clear()
        choices.clear()
    }
}
