package com.jj.kartiseret

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

private suspend fun <T> attemptRead(read: suspend () -> T): Result<T> = try {
    Result.success(read())
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (error: Exception) {
    Result.failure(error)
}

// Start all first-screen reads together. Publish each catalog once, so completing
// a slower request cannot undo a more recent publication refresh.
internal suspend fun MutableStateFlow<KartiseretState>.loadPublicContent(
    directory: suspend () -> Theaters,
    featured: suspend () -> HomepageFeatured,
    loadCatalog: suspend (soon: Boolean) -> Unit
) = coroutineScope {
    val now = async { attemptRead { loadCatalog(false) } }
    val soon = async { attemptRead { loadCatalog(true) } }
    val theaters = async {
        attemptRead(directory).onSuccess { data ->
            // The city picker, local names and nearby options are usable immediately.
            update { it.copy(cities = data.cities, theaters = data.theaters) }
        }
    }
    val hero = async { attemptRead(featured) }
    val nowError = now.await().exceptionOrNull()
    val soonError = soon.await().exceptionOrNull()
    // Rank the optional carousel against both catalogs, independently of the directory.
    hero.await().onSuccess { data -> update { it.copy(featured = data) } }
    val directoryError = theaters.await().exceptionOrNull()
    update { it.copy(
        catalogLoading = false, catalogLoaded = true,
        error = (nowError ?: soonError ?: directoryError)?.message
    ) }
}
