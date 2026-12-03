package com.jj.kartiseret

import androidx.compose.ui.res.stringResource

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.google.zxing.*
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import com.google.zxing.qrcode.QRCodeWriter
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private suspend fun <T> ticketAttempt(onError: (String) -> Unit, block: suspend () -> T): T? =
    try {
        block()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (failure: Exception) {
        onError((failure as? ApiException)?.message ?: "Could not complete the ticket request.")
        null
    }

@Composable
internal fun MyTicketsScreen(vm: KartiseretViewModel, userId: String?, city: String, onBack: () -> Unit) {
    key(userId) {
        if (userId == null && vm.cachedTickets().isEmpty()) {
            Column(Modifier.padding(20.dp)) {
                TextButton(onClick = onBack) { Text(stringResource(R.string.copy_back)) }
                Text(stringResource(R.string.copy_sign_in_to_open_my_tickets))
            }
        } else {
            SignedInTickets(vm, city, userId != null, onBack)
        }
    }
}

@Composable
private fun SignedInTickets(vm: KartiseretViewModel, city: String, signedIn: Boolean, onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var tickets by remember { mutableStateOf(vm.cachedTickets()) }
    var selected by remember { mutableStateOf<SavedTicket?>(null) }
    var editing by remember { mutableStateOf(false) }
    var addingCodes by remember { mutableStateOf(false) }
    var confirmingDelete by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var online by remember { mutableStateOf(false) }
    var revision by remember { mutableIntStateOf(0) }

    LaunchedEffect(revision) {
        busy = true
        error = null
        online = false
        if (signedIn) {
            ticketAttempt({ error = it }) { vm.tickets() }?.let { tickets = it; online = true }
        }
        if (!online) tickets = vm.cachedTickets()
        busy = false
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)) {
        TextButton(enabled = !busy || selected == null, onClick = {
            error = null
            when {
                editing || addingCodes -> { editing = false; addingCodes = false }
                selected != null -> selected = null
                else -> onBack()
            }
        }) { Text(stringResource(R.string.copy_back)) }
        Text(selected?.title ?: stringResource(R.string.copy_my_tickets), style = MaterialTheme.typography.headlineSmall)
        if (!busy && !online && tickets.isNotEmpty()) Text(stringResource(R.string.copy_showing_saved_tickets_from_this_device))
        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        val current = selected
        when {
            editing || addingCodes -> TicketEditor(
                vm, city, current, addingCodes, busy, { message -> error = message }
            ) { screening, codes ->
                if (busy) return@TicketEditor
                busy = true
                error = null
                scope.launch {
                    val saved = ticketAttempt({ error = it }) {
                        when {
                            current == null -> vm.createTicket(screening, codes)
                            addingCodes -> vm.addTicketCodes(current.id, codes)
                            else -> vm.updateTicket(current.id, screening)
                        }
                    }
                    if (saved != null) {
                        editing = false
                        addingCodes = false
                        selected = null
                        revision++
                    }
                    busy = false
                }
            }
            current != null -> {
                Text("${current.cinema} · ${current.city}")
                Text("${current.screeningDate} · ${current.screeningTime}")
                current.qrCodes.forEachIndexed { index, admission ->
                    Text(stringResource(R.string.copy_admission_position, index + 1, current.qrCodes.size))
                    TicketQrImage(admission.qrMessage)
                    if (online) OutlinedButton(enabled = !busy, onClick = {
                        busy = true
                        error = null
                        scope.launch {
                            ticketAttempt({ error = it }) {
                                val url = vm.googleWalletPass(current.id, admission.id)
                                androidx.browser.customtabs.CustomTabsIntent.Builder().build()
                                    .launchUrl(context, Uri.parse(url))
                            }
                            busy = false
                        }
                    }) { Text(stringResource(R.string.copy_add_to_google_wallet)) }
                }
                OutlinedButton(enabled = !busy && online, onClick = { editing = true }) { Text(stringResource(R.string.copy_edit_screening)) }
                if (current.qrCodes.size < MAX_TICKET_CODES) {
                    OutlinedButton(enabled = !busy && online, onClick = { addingCodes = true }) { Text(stringResource(R.string.copy_add_admission_qr_codes)) }
                }
                TextButton(enabled = !busy && online, onClick = { confirmingDelete = true }) { Text(stringResource(R.string.copy_delete_booking)) }
            }
            else -> {
                Button(enabled = !busy && online, onClick = { editing = true }) { Text(stringResource(R.string.copy_add_booking)) }
                if (!busy && tickets.isEmpty() && error == null) Text(stringResource(R.string.copy_no_saved_tickets_yet))
                if (!online && signedIn) TextButton(enabled = !busy, onClick = { revision++ }) { Text(stringResource(R.string.copy_reload_tickets)) }
                tickets.forEach { ticket ->
                    OutlinedButton(enabled = !busy, modifier = Modifier.fillMaxWidth(), onClick = {
                        busy = true
                        error = null
                        scope.launch {
                            selected = ticket
                            busy = false
                        }
                    }) {
                        Column {
                            Text(ticket.title)
                            Text("${ticket.cinema} · ${ticket.screeningDate} · ${ticket.screeningTime}")
                        }
                    }
                }
            }
        }
    }
    if (confirmingDelete && selected != null) {
        val id = selected!!.id
        AlertDialog(
            onDismissRequest = { confirmingDelete = false },
            title = { Text(stringResource(R.string.copy_delete_this_booking)) },
            text = { Text(stringResource(R.string.copy_all_its_admission_codes_will_be_removed_from_my_tickets)) },
            dismissButton = { TextButton(onClick = { confirmingDelete = false }) { Text(stringResource(R.string.copy_cancel)) } },
            confirmButton = {
                TextButton(onClick = {
                    confirmingDelete = false
                    busy = true
                    error = null
                    scope.launch {
                        if (ticketAttempt({ error = it }) { vm.deleteTicket(id) } != null) {
                            selected = null
                            revision++
                        }
                        busy = false
                    }
                }) { Text(stringResource(R.string.copy_delete)) }
            }
        )
    }
}

@Composable
private fun TicketEditor(
    vm: KartiseretViewModel,
    city: String,
    current: SavedTicket?,
    addingCodes: Boolean,
    busy: Boolean,
    onError: (String) -> Unit,
    onSave: (TicketScreening, List<String>) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var screening by remember {
        mutableStateOf(current?.let {
            TicketScreening(it.title, it.city, it.cinema, it.screeningDate, it.screeningTime, it.tmdbId)
        } ?: TicketScreening(city = city, screeningDate = KartiseretApi.cinemaDay().toString()))
    }
    var codes by remember { mutableStateOf<List<String>>(emptyList()) }
    var pasted by remember { mutableStateOf("") }
    var choices by remember { mutableStateOf<List<TicketScreening>>(emptyList()) }
    var importing by remember { mutableStateOf(false) }
    val needsCodes = current == null || addingCodes
    val maximum = MAX_TICKET_CODES - (if (addingCodes) current?.qrCodes?.size ?: 0 else 0)

    fun addCode(message: String) {
        when {
            !validTicketQr(message) -> onError("This QR payload cannot be stored.")
            message in codes || current?.qrCodes?.any { it.qrMessage == message } == true ->
                onError("This admission is already included.")
            codes.size >= maximum -> onError("This booking has reached its admission limit.")
            else -> { codes = codes + message; onError(""); pasted = "" }
        }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        importing = true
        scope.launch {
            val code = ticketAttempt({ onError("Could not read the selected image.") }) {
                withContext(Dispatchers.IO) { readTicketQr(context.contentResolver, uri) }
            }
            if (code == null) onError("No readable QR code was found in this image.") else addCode(code)
            importing = false
        }
    }
    val scanner = remember(context) {
        com.google.mlkit.vision.codescanner.GmsBarcodeScanning.getClient(context,
            com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions.Builder()
                .setBarcodeFormats(com.google.mlkit.vision.barcode.common.Barcode.FORMAT_QR_CODE)
                .enableAutoZoom().build())
    }
    val onScanned by rememberUpdatedState<(String?) -> Unit> { message ->
        importing = false
        if (message == null) onError("The scanner did not return readable QR text.") else addCode(message)
    }
    if (!addingCodes) {
        if (current == null) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TextButton(enabled = !busy && !importing, onClick = {
                    importing = true
                    scope.launch {
                        val recent = ticketAttempt(onError) { vm.recentTicketScreening() }
                        if (recent == null) onError("No recent booking link was found.")
                        else { screening = recent; onError("") }
                        importing = false
                    }
                }) { Text(stringResource(R.string.copy_use_recent_screening)) }
                TextButton(enabled = !busy && !importing && screening.city.isNotBlank() &&
                    runCatching { java.time.LocalDate.parse(screening.screeningDate) }.isSuccess, onClick = {
                    importing = true
                    scope.launch {
                        ticketAttempt(onError) {
                            vm.listedTicketScreenings(screening.city.trim(), screening.screeningDate)
                        }?.let {
                            choices = it
                            onError(if (it.isEmpty()) "No screenings found for this city and date." else "")
                        }
                        importing = false
                    }
                }) { Text(stringResource(R.string.copy_find_screenings)) }
            }
            if (choices.isNotEmpty()) AlertDialog(
                onDismissRequest = { choices = emptyList() },
                title = { Text(stringResource(R.string.copy_choose_a_screening)) },
                text = {
                    Column(Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState())) {
                        choices.forEach { choice ->
                            TextButton(onClick = { screening = choice; choices = emptyList() }) {
                                Text("${choice.title} · ${choice.cinema} · ${choice.screeningTime}")
                            }
                        }
                    }
                },
                confirmButton = { TextButton(onClick = { choices = emptyList() }) { Text(stringResource(R.string.copy_cancel)) } }
            )
        }
        TicketField(stringResource(R.string.copy_film), screening.title, !busy) { screening = screening.copy(title = it, tmdbId = null) }
        TicketField(stringResource(R.string.copy_city), screening.city, !busy) { screening = screening.copy(city = it) }
        TicketField(stringResource(R.string.copy_cinema), screening.cinema, !busy) { screening = screening.copy(cinema = it) }
        TicketField(stringResource(R.string.copy_date_yyyy_mm_dd), screening.screeningDate, !busy) { screening = screening.copy(screeningDate = it) }
        TicketField(stringResource(R.string.copy_time_hh_mm), screening.screeningTime, !busy) { screening = screening.copy(screeningTime = it) }
    }
    if (needsCodes) {
        OutlinedButton(enabled = !busy && !importing && codes.size < maximum, onClick = {
            importing = true
            scanner.startScan()
                .addOnSuccessListener { onScanned(it.rawValue) }
                .addOnCanceledListener { importing = false }
                .addOnFailureListener {
                    importing = false
                    onError("Camera scanning is unavailable. You can import a QR image instead.")
                }
        }) { Text(stringResource(R.string.copy_scan_with_camera)) }
        OutlinedButton(enabled = !busy && !importing && codes.size < maximum, onClick = {
            picker.launch("image/*")
        }) { Text(stringResource(R.string.copy_import_qr_from_image)) }
        TicketField(stringResource(R.string.copy_qr_text), pasted, !busy && !importing && codes.size < maximum) { pasted = it }
        TextButton(enabled = !busy && !importing && pasted.isNotEmpty() && codes.size < maximum,
            onClick = { addCode(pasted) }) { Text(stringResource(R.string.copy_add_qr_text)) }
        codes.forEachIndexed { index, code ->
            key(code) {
                TextButton(enabled = !busy && !importing, onClick = { codes = codes.filterNot { it == code } }) {
                    Text(stringResource(R.string.copy_remove_admission_position, index + 1))
                }
            }
        }
    }
    Button(enabled = !busy && !importing && (addingCodes || screening.isValid()) &&
        (!needsCodes || codes.isNotEmpty()) && pasted.isEmpty(), onClick = { onSave(screening, codes) }) {
        Text(stringResource(R.string.copy_save))
    }
}

@Composable
private fun TicketField(label: String, value: String, enabled: Boolean, update: (String) -> Unit) {
    OutlinedTextField(value, update, label = { Text(label) }, enabled = enabled,
        modifier = Modifier.fillMaxWidth(), singleLine = true)
}

private fun readTicketQr(resolver: android.content.ContentResolver, uri: Uri): String? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 2400) sample *= 2
    val bitmap = resolver.openInputStream(uri)?.use {
        BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
    } ?: return null
    try {
        val pixels = IntArray(bitmap.width * bitmap.height)
        bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
        val source = RGBLuminanceSource(bitmap.width, bitmap.height, pixels)
        val hints = mapOf(DecodeHintType.TRY_HARDER to true)
        return sequenceOf(source, source.invert()).firstNotNullOfOrNull {
            try {
                QRCodeReader().decode(BinaryBitmap(HybridBinarizer(it)), hints).text.takeIf(::validTicketQr)
            } catch (_: ReaderException) {
                null
            }
        }
    } finally {
        bitmap.recycle()
    }
}

internal fun ticketQrMatrix(message: String) = QRCodeWriter().encode(
    message, BarcodeFormat.QR_CODE, 720, 720,
    mapOf(EncodeHintType.CHARACTER_SET to "UTF-8", EncodeHintType.MARGIN to 4)
)

@Composable
private fun TicketQrImage(message: String) {
    val image by produceState<androidx.compose.ui.graphics.ImageBitmap?>(null, message) {
        value = withContext(Dispatchers.Default) {
            runCatching {
                val matrix = ticketQrMatrix(message)
                val pixels = IntArray(matrix.width * matrix.height) { index ->
                    if (matrix[index % matrix.width, index / matrix.width]) android.graphics.Color.BLACK
                    else android.graphics.Color.WHITE
                }
                Bitmap.createBitmap(pixels, matrix.width, matrix.height, Bitmap.Config.ARGB_8888).asImageBitmap()
            }.getOrNull()
        }
    }
    val bitmap = image
    if (bitmap == null) Text(stringResource(R.string.copy_preparing_admission_qr_code))
    else Image(bitmap, contentDescription = stringResource(R.string.copy_admission_qr_description), modifier = Modifier.fillMaxWidth().aspectRatio(1f),
        filterQuality = FilterQuality.None)
}
