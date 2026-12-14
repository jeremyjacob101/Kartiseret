package com.jj.kartiseret

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

internal enum class SearchPurpose(val label: String) {
    DISPLAY("Search for a film"), ALERT("Watch for tickets"), WATCH("Watch release date")
}

@Composable
internal fun AccountFeedback(state: KartiseretState, vm: KartiseretViewModel) {
    if (state.accountBusy) LinearProgressIndicator(Modifier.fillMaxWidth())
    state.accountNotice?.let { InlineMessage(it, false) }
    state.accountError?.let { message ->
        InlineMessage(message, true)
        if (state.isSignedIn) TextButton(onClick = { vm.refreshAccount() }) { Text(stringResource(R.string.copy_refresh)) }
    }
}

@Composable
internal fun AccountTitleSearch(vm: KartiseretViewModel, state: KartiseretState, purpose: SearchPurpose) {
    var input by rememberSaveable(purpose) { mutableStateOf("") }
    val query = input.trim()
    var results by remember(query) { mutableStateOf<List<TmdbSearchResult>?>(null) }
    var failed by remember(query) { mutableStateOf(false) }
    var retry by remember { mutableIntStateOf(0) }
    LaunchedEffect(query, retry) {
        if (query.length < 2 || !state.isSignedIn || BuildConfig.FLAVOR == "fixture") return@LaunchedEffect
        failed = false
        delay(300)
        results = screenRequestOrNull { vm.api.search(query) }
        failed = results == null
    }
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
        OutlinedTextField(input, { input = it.take(100) }, modifier = Modifier.fillMaxWidth(),
            singleLine = true, label = { Text(localizedCopy(purpose.label)) })
        AccountFeedback(state, vm)
        if (query.length < 2) return@Column
        when {
            failed -> TextButton(onClick = { retry++ }) { Text(stringResource(R.string.copy_try_again)) }
            results == null -> LinearProgressIndicator(Modifier.fillMaxWidth())
            results.isNullOrEmpty() -> Text(localizedCopy("No films found"))
            else -> LazyColumn(Modifier.heightIn(max = 280.dp)) {
                items(results.orEmpty().distinctBy { it.tmdbId }, key = { it.tmdbId }) { result ->
                    val movie = result.asMovie()
                    val exists = when (purpose) {
                        SearchPurpose.DISPLAY -> state.displayRules.any { it.tmdbId == result.tmdbId }
                        SearchPurpose.ALERT -> state.ticketAlerts.any { it.tmdbId == result.tmdbId }
                        SearchPurpose.WATCH -> state.watches.any { it.tmdbId == result.tmdbId }
                    }
                    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        MovieArtwork(movie.imageSrc, movie.title, Modifier.size(52.dp, 78.dp).clip(RoundedCornerShape(8.dp)))
                        Column(Modifier.weight(1f).padding(start = 12.dp)) {
                            Text(listOfNotNull(result.title, result.releaseYear).joinToString(" · "))
                            when {
                                exists -> Text(localizedCopy("Already added"), color = MaterialTheme.colorScheme.primary)
                                purpose == SearchPurpose.DISPLAY -> {
                                    listOf("standard" to "Use Kartiseret poster", "remove" to "Hide title").forEach { (value, label) ->
                                        TextButton(enabled = !state.accountBusy, onClick = {
                                            vm.updateDisplayRule(DisplayRule(result.tmdbId, result.title.take(200), result.releaseYear, value))
                                        }) { Text(localizedCopy(label)) }
                                    }
                                }
                                purpose == SearchPurpose.ALERT -> TextButton(enabled = !state.accountBusy,
                                    onClick = { vm.createTicketAlert(movie) }) { Text(localizedCopy("Add alert")) }
                                result.comingSoonDate != null -> Text(localizedCopy("Release date · ${result.comingSoonDate}"))
                                else -> TextButton(enabled = !state.accountBusy,
                                    onClick = { vm.createWatch(movie, result.posterPath) }) { Text(localizedCopy("Watch release date")) }
                            }
                        }
                    }
                }
            }
        }
    }
}
