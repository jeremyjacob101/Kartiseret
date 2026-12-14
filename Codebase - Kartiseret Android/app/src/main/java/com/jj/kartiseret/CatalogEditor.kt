package com.jj.kartiseret

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

@Composable
internal fun CatalogEditor(
    vm: KartiseretViewModel, movie: Movie? = null, soon: Boolean = false, close: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val day = KartiseretApi.cinemaDay()
    var retry by remember { mutableIntStateOf(0) }
    var featured by remember { mutableStateOf<HomepageFeatured?>(null) }
    var options by remember { mutableStateOf<List<Alternative>?>(null) }
    var failed by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var confirming by remember { mutableStateOf<CatalogEdit?>(null) }
    var correcting by remember { mutableStateOf(false) }
    var selected by remember { mutableStateOf<Alternative?>(null) }
    var manual by remember { mutableStateOf("") }
    val existing = featured?.highlights?.find { it.tmdbId == movie?.tmdbId }
    var draft by remember(existing) {
        mutableStateOf(if (movie != null) FeatureDraft.highlight(existing, day) else FeatureDraft.promotion(null, day))
    }
    LaunchedEffect(retry) {
        failed = false
        featured = screenRequestOrNull { vm.adminFeatures() }
        failed = featured == null
    }
    LaunchedEffect(correcting, movie, retry) {
        if (movie != null && correcting) {
            options = movie.altOptions.ifEmpty { screenRequestOrNull { vm.alternatives(movie, soon) }.orEmpty() }
        }
    }
    val command = if (movie != null && correcting) correction(movie, soon, manual, selected) else draft.command(movie?.tmdbId)
    AlertDialog(
        onDismissRequest = { if (!busy) close() },
        title = { Text(movie?.localizedTitle() ?: localizedCopy("Homepage promotions")) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (failed) TextButton(onClick = { retry++ }) { Text(stringResource(R.string.copy_try_again)) }
                else if (featured == null) LinearProgressIndicator(Modifier.fillMaxWidth())
                if (movie != null) {
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        FilterChip(!correcting, { correcting = false }, label = { Text(localizedCopy("Highlight")) })
                        FilterChip(correcting, { correcting = true }, label = { Text(localizedCopy("Correct film")) })
                    }
                }
                if (movie != null && correcting) {
                    Text("TMDB · ${movie.tmdbId}")
                    if (options == null) LinearProgressIndicator()
                    options.orEmpty().forEach { option ->
                        Row(Modifier.fillMaxWidth().clickable { manual = ""; selected = option },
                            verticalAlignment = Alignment.CenterVertically) {
                            RadioButton(selected == option && manual.isBlank(), { manual = ""; selected = option })
                            Text(listOfNotNull(option.title, option.year, option.tmdbId).joinToString(" · "))
                        }
                    }
                    EditField("Manual TMDB ID", manual) { manual = it }
                } else if (featured != null) {
                    if (movie == null) {
                        TextButton(onClick = { draft = FeatureDraft.promotion(null, day) }) { Text(localizedCopy("New promotion")) }
                        featured?.promotions?.forEach { item ->
                            TextButton(onClick = { draft = FeatureDraft.promotion(item, day) }) { Text(item.title) }
                        }
                        EditField("Title", draft.title) { draft = draft.copy(title = it) }
                        EditField("Message", draft.body) { draft = draft.copy(body = it) }
                        EditField("Button label", draft.linkText) { draft = draft.copy(linkText = it) }
                        EditField("Destination", draft.link) { draft = draft.copy(link = it.trim()) }
                    } else {
                        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            listOf(null, "kids", "sci-fi", "marvel").forEach { label ->
                                FilterChip(draft.label == label, { draft = draft.copy(label = label) }, label = {
                                    Text(localizedCopy(label?.replaceFirstChar(Char::uppercase) ?: "No label"))
                                })
                            }
                        }
                    }
                    EditField("Start (YYYY-MM-DD)", draft.start) { draft = draft.copy(start = it) }
                    EditField("End (YYYY-MM-DD)", draft.end) { draft = draft.copy(end = it) }
                    EditField(if (movie == null) "Priority (−100 to 100)" else "Rating (0–10)", draft.priority) {
                        draft = draft.copy(priority = it)
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(draft.enabled, { draft = draft.copy(enabled = it) })
                        Text(localizedCopy("Enabled"))
                    }
                    if (movie != null && existing != null) TextButton(enabled = !busy, onClick = {
                        confirming = CatalogEdit("homepage-highlights/${movie.tmdbId}", "DELETE")
                    }) { Text(localizedCopy("Remove highlight"), color = MaterialTheme.colorScheme.error) }
                }
                if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
                error?.let { InlineMessage(it, true) }
            }
        },
        confirmButton = {
            TextButton(enabled = !busy && command != null && (correcting || featured != null),
                onClick = { confirming = command }) { Text(stringResource(R.string.copy_save)) }
        },
        dismissButton = { TextButton(enabled = !busy, onClick = close) { Text(stringResource(R.string.copy_cancel)) } }
    )
    confirming?.let { edit ->
        AlertDialog(onDismissRequest = { confirming = null },
            title = { Text(localizedCopy("Apply public catalog change?")) },
            text = { Text(if (correcting) "${movie?.title} → TMDB ${manual.ifBlank { selected?.tmdbId.orEmpty() }}"
                else movie?.title ?: draft.title) },
            dismissButton = { TextButton(onClick = { confirming = null }) { Text(stringResource(R.string.copy_cancel)) } },
            confirmButton = { TextButton(onClick = {
                confirming = null
                busy = true
                error = null
                scope.launch {
                    val saved = screenRequestOrNull { vm.saveCatalogEdit(edit) }
                    busy = false
                    if (saved != null) close() else error = "Could not save this catalog change."
                }
            }) { Text(stringResource(R.string.copy_save)) } })
    }
}

@Composable private fun EditField(label: String, value: String, change: (String) -> Unit) {
    OutlinedTextField(value, change, label = { Text(localizedCopy(label)) }, modifier = Modifier.fillMaxWidth())
}
