package com.jj.kartiseret

import androidx.compose.ui.res.stringResource

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.Manifest
import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.net.Uri
import androidx.core.net.toUri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ConfirmationNumber
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.Color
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
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.zxing.*
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.multi.GenericMultipleBarcodeReader
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.compose.runtime.DisposableEffect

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
internal fun MyTicketsScreen(
    vm: KartiseretViewModel,
    userId: String?,
    city: String,
    hebrew: Boolean,
    initialTicketId: String? = null,
    onBack: () -> Unit
) {
    key(userId) {
        if (userId == null && vm.cachedTickets().isEmpty()) {
            Column(Modifier.padding(20.dp)) {
                TextButton(onClick = onBack) { Text(stringResource(R.string.copy_back)) }
                Text(stringResource(R.string.copy_sign_in_to_open_my_tickets))
            }
        } else {
            SignedInTickets(vm, city, userId, hebrew, initialTicketId, onBack)
        }
    }
}

@Composable
private fun SignedInTickets(vm: KartiseretViewModel, city: String, userId: String?, hebrew: Boolean, initialTicketId: String?, onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val lifecycleOwner = LocalLifecycleOwner.current
    val notificationsDisabledMessage = stringResource(R.string.copy_notifications_disabled_open_settings)
    val reminderTooSoonMessage = stringResource(R.string.copy_reminder_time_passed)
    val reminderEnabledMessage = stringResource(R.string.copy_reminder_enabled)
    val reminderDisabledMessage = stringResource(R.string.copy_reminder_turned_off)
    val reminderPermissionDeniedMessage = stringResource(R.string.copy_reminder_permission_denied)
    val ticketUnavailableMessage = stringResource(R.string.copy_ticket_reminder_booking_unavailable)
    val changeReminderOfflineMessage = stringResource(R.string.copy_connect_to_change_ticket_reminder)
    var tickets by remember { mutableStateOf(vm.cachedTickets()) }
    var selectedId by rememberSaveable(initialTicketId) { mutableStateOf<String?>(null) }
    val selected = tickets.firstOrNull { it.id == selectedId }
    var walletUnavailable by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf(false) }
    var addingCodes by remember { mutableStateOf(false) }
    var confirmingDelete by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var online by remember { mutableStateOf(false) }
    // Allow opening cached QR codes during sync. Only block navigation during a mutation.
    val canBrowse = !busy || !online
    var revision by remember { mutableIntStateOf(0) }
    var status by remember { mutableStateOf<String?>(null) }
    var pendingPermissionTicket by remember { mutableStateOf<SavedTicket?>(null) }
    var openedInitialTicketId by rememberSaveable(initialTicketId) { mutableStateOf<String?>(null) }
    suspend fun changeReminder(ticket: SavedTicket, enabled: Boolean) {
        if (!online || userId == null) {
            error = changeReminderOfflineMessage
            return
        }
        if (enabled) {
            val firesAt = TicketReminderScheduler.reminderAtMillis(ticket)
            if (firesAt == null || firesAt <= System.currentTimeMillis()) {
                error = reminderTooSoonMessage
                return
            }
            if (!TicketReminderScheduler.notificationsAllowed(context)) {
                error = notificationsDisabledMessage
                return
            }
        }
        busy = true
        error = null
        status = null
        try {
            ticketAttempt({ error = it }) { vm.updateTicketReminder(ticket.id, enabled) }?.let { saved ->
                val updated = saved.copy(qrCodes = saved.qrCodes.ifEmpty { ticket.qrCodes })
                tickets = tickets.map { if (it.id == updated.id) updated else it }
                selectedId = updated.id
                runCatching { TicketReminderScheduler.reconcile(context, userId, tickets, hebrew) }
                    .onFailure { error = "The reminder was saved, but this device could not schedule it. Refresh My Tickets to retry." }
                if (error == null) status = if (enabled) reminderEnabledMessage else reminderDisabledMessage
                revision++
            }
        } finally {
            busy = false
        }
    }

    val requestNotificationPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val ticket = pendingPermissionTicket
        pendingPermissionTicket = null
        if (granted && ticket != null) scope.launch { changeReminder(ticket, true) }
        else if (ticket != null) error = reminderPermissionDeniedMessage
    }

    fun openWallet(ticketId: String, admissionId: String? = null) {
        if (busy) return
        busy = true
        error = null
        scope.launch {
            try {
                ticketAttempt({ error = it }) {
                    val url = try {
                        vm.googleWalletPass(ticketId, admissionId)
                    } catch (failure: ApiException) {
                        if (failure.code != "google_wallet_unavailable") throw failure
                        walletUnavailable = true
                        return@ticketAttempt
                    }
                    androidx.browser.customtabs.CustomTabsIntent.Builder().build().launchUrl(context, url.toUri())
                }
            } finally {
                busy = false
            }
        }
    }

    LaunchedEffect(selectedId) { status = null }

    androidx.activity.compose.BackHandler(enabled = editing || addingCodes || selected != null) {
        if (canBrowse) {
            error = null
            if (editing || addingCodes) { editing = false; addingCodes = false } else selectedId = null
        }
    }

    val canRefresh by rememberUpdatedState(!busy && !editing && !addingCodes && !confirmingDelete && pendingPermissionTicket == null)
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME && canRefresh) revision++
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    LaunchedEffect(revision) {
        busy = true
        error = null
        online = false
        if (userId != null) {
            ticketAttempt({ error = it }) { vm.tickets() }?.let {
                tickets = it
                online = true
                runCatching { TicketReminderScheduler.reconcile(context, userId, it, hebrew) }
                    .onFailure { error = "Ticket reminders could not be scheduled on this device." }
            }
        }
        if (!online) tickets = vm.cachedTickets()
        if (selectedId != null && tickets.none { it.id == selectedId }) {
            selectedId = null
            status = null
            editing = false
            addingCodes = false
            confirmingDelete = false
        }
        busy = false
    }

    LaunchedEffect(initialTicketId, tickets, busy, openedInitialTicketId) {
        val id = initialTicketId ?: return@LaunchedEffect
        if (openedInitialTicketId == id || (busy && tickets.none { it.id == id })) return@LaunchedEffect
        openedInitialTicketId = id
        selectedId = tickets.firstOrNull { it.id == id }?.id
        if (selectedId == null) error = ticketUnavailableMessage
    }

    val scroll = rememberScrollState()
    LaunchedEffect(selectedId, editing, addingCodes) { scroll.scrollTo(0) }
    Column(Modifier.fillMaxSize().verticalScroll(scroll).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(enabled = canBrowse, onClick = {
                error = null
                when {
                    editing || addingCodes -> { editing = false; addingCodes = false }
                    selected != null -> selectedId = null
                    else -> onBack()
                }
            }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.copy_back)) }
            Text(selected?.title ?: stringResource(R.string.copy_my_tickets), style = MaterialTheme.typography.headlineSmall)
        }
        if (!busy && !online && tickets.isNotEmpty()) Text(stringResource(R.string.copy_showing_saved_tickets_from_this_device))
        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        error?.let { Text(localizedError(it), color = MaterialTheme.colorScheme.error) }
        status?.let { Text(localizedCopy(it), color = MaterialTheme.colorScheme.primary) }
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
                        tickets = vm.cachedTickets()
                        if (current != null && !addingCodes && userId != null && tickets.any { it.id == current.id }) {
                            runCatching { TicketReminderScheduler.reconcile(context, userId, tickets, hebrew) }
                        }
                        editing = false
                        addingCodes = false
                        selectedId = null
                        revision++
                    }
                    busy = false
                }
            }
            current != null -> {
                Text(localizedCopy("${current.cinema} · ${current.city}"))
                Text(localizedCopy("${current.screeningDate} · ${current.screeningTime}"))
                Row(Modifier.fillMaxWidth(), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                    Text(stringResource(R.string.copy_remind_me_15_minutes_before), modifier = Modifier.weight(1f))
                    Switch(
                        checked = current.reminderEnabled,
                        onCheckedChange = { enabled ->
                            if (!enabled) {
                                scope.launch { changeReminder(current, false) }
                            } else if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                                pendingPermissionTicket = current
                                requestNotificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
                            } else if (!TicketReminderScheduler.notificationsAllowed(context)) {
                                error = notificationsDisabledMessage
                            } else {
                                scope.launch { changeReminder(current, true) }
                            }
                        },
                        enabled = online && !busy
                    )
                }
                if (current.reminderEnabled) Text(stringResource(R.string.copy_one_notification_opens_this_booking), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                if (current.reminderEnabled && !TicketReminderScheduler.notificationsAllowed(context)) {
                    Text(stringResource(R.string.copy_notifications_disabled_open_settings), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                    TextButton(onClick = {
                        runCatching {
                            context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
                        }.onFailure {
                            runCatching { context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:${context.packageName}".toUri())) }
                        }
                    }) { Text(stringResource(R.string.copy_open_notification_settings)) }
                }
                if (error == notificationsDisabledMessage || error == reminderPermissionDeniedMessage) {
                    TextButton(onClick = {
                        runCatching {
                            context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
                        }.onFailure {
                            runCatching { context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:${context.packageName}".toUri())) }
                        }
                    }) { Text(stringResource(R.string.copy_open_notification_settings)) }
                }
                if (walletUnavailable) {
                    Text(localizedCopy("Google Wallet is unavailable. Use the QR codes below."),
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                } else if (current.qrCodes.size > 1 && online) {
                    OutlinedButton(enabled = !busy, onClick = { openWallet(current.id) }) {
                        Text(stringResource(R.string.copy_add_all_to_google_wallet))
                    }
                }
                current.qrCodes.forEachIndexed { index, admission ->
                    key(admission.id, admission.qrMessage) {
                        Text(stringResource(R.string.copy_admission_position, index + 1, current.qrCodes.size),
                            style = MaterialTheme.typography.titleMedium)
                        Surface(shape = MaterialTheme.shapes.large, color = Color.White, contentColor = Color.Black) {
                            Box(Modifier.padding(12.dp)) { TicketQrImage(admission.qrMessage) }
                        }
                        if (online && !walletUnavailable) OutlinedButton(enabled = !busy,
                            onClick = { openWallet(current.id, admission.id) }) {
                            Text(stringResource(R.string.copy_add_to_google_wallet))
                        }
                    }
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
                if (!online && userId != null) TextButton(enabled = !busy, onClick = { revision++ }) { Text(stringResource(R.string.copy_reload_tickets)) }
                tickets.forEach { ticket ->
                    Surface(modifier = Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large,
                        enabled = canBrowse, onClick = { error = null; selectedId = ticket.id }) {
                        Row(Modifier.padding(16.dp), horizontalArrangement = Arrangement.spacedBy(14.dp),
                            verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Default.ConfirmationNumber, null, Modifier.size(30.dp), tint = MaterialTheme.colorScheme.primary)
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(ticket.title, style = MaterialTheme.typography.titleLarge)
                                Text(localizedCopy(ticket.cinema), style = MaterialTheme.typography.titleMedium)
                                Text("${ticket.screeningDate}  •  ${ticket.screeningTime}",
                                    color = MaterialTheme.colorScheme.onSurfaceVariant)
                                Text(localizedCopy("Admissions") + " · " + ticket.qrCodes.size, style = MaterialTheme.typography.bodySmall)
                                if (ticket.reminderEnabled) Text(stringResource(R.string.copy_reminder_enabled),
                                    color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge)
                            }
                        }
                    }
                }
            }
        }
    }
    if (confirmingDelete && selected != null) {
        val id = selected.id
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
                            tickets = tickets.filterNot { it.id == id }
                            selectedId = null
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

    fun addScannedCodes(messages: List<String>, failedImages: Int, excessImages: Int = 0) {
        val accepted = mutableListOf<String>()
        val existing = (codes + current?.qrCodes.orEmpty().map { it.qrMessage }).toMutableSet()
        var duplicateCount = 0
        var invalidCount = 0
        var overflowCount = 0
        messages.forEach { message ->
            when {
                !validTicketQr(message) -> invalidCount++
                message in existing -> duplicateCount++
                codes.size + accepted.size >= maximum -> overflowCount++
                else -> { existing.add(message); accepted.add(message) }
            }
        }
        if (accepted.isNotEmpty()) {
            codes = codes + accepted
            pasted = ""
        }
        val reports = buildList {
            if (accepted.isNotEmpty()) add("${accepted.size} ticket QR code${if (accepted.size == 1) "" else "s"} read on this device. Images were not uploaded or saved.")
            if (messages.isEmpty() && failedImages == 0) add("No readable QR code was found. Retry with a clearer image or use the original ticket.")
            if (failedImages > 0) add("Could not read $failedImages selected image${if (failedImages == 1) "" else "s"}.")
            if (duplicateCount > 0) add("$duplicateCount QR code${if (duplicateCount == 1) " was" else "s were"} already included.")
            if (invalidCount > 0) add("$invalidCount QR code${if (invalidCount == 1) " was" else "s were"} not valid for ticket storage.")
            if (overflowCount > 0) add("A booking can contain up to $MAX_TICKET_CODES ticket QR codes. Extra codes were left out.")
            if (excessImages > 0) add("Only the first 10 images were checked.")
        }
        onError(reports.joinToString(" "))
    }

    fun importImages(uris: List<Uri>) {
        if (uris.isEmpty()) return
        val limitedUris = uris.take(10)
        val excess = uris.size - limitedUris.size
        importing = true
        scope.launch {
            val messages = mutableListOf<String>()
            var failedImages = 0
            limitedUris.forEach { uri ->
                try {
                    messages += withContext(Dispatchers.IO) { readTicketQrs(context.contentResolver, uri) }
                } catch (_: Exception) {
                    failedImages++
                }
            }
            addScannedCodes(messages, failedImages, excess)
            importing = false
        }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(10)) { uris -> importImages(uris) }
    val filesPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris -> importImages(uris) }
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
                                Text(localizedCopy("${choice.title} · ${choice.cinema} · ${choice.screeningTime}"))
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
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(enabled = !busy, onClick = {
                val day = runCatching { java.time.LocalDate.parse(screening.screeningDate) }.getOrElse { KartiseretApi.cinemaDay() }
                android.app.DatePickerDialog(context, { _, year, month, date ->
                    screening = screening.copy(screeningDate = java.time.LocalDate.of(year, month + 1, date).toString())
                }, day.year, day.monthValue - 1, day.dayOfMonth).show()
            }) { Text(localizedCopy("Pick date")) }
            OutlinedButton(enabled = !busy, onClick = {
                val time = runCatching { java.time.LocalTime.parse(screening.screeningTime) }.getOrElse { java.time.LocalTime.of(20, 0) }
                android.app.TimePickerDialog(context, { _, hour, minute ->
                    screening = screening.copy(screeningTime = java.time.LocalTime.of(hour, minute).toString())
                }, time.hour, time.minute, true).show()
            }) { Text(localizedCopy("Pick time")) }
        }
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
            picker.launch(androidx.activity.result.PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
        }) { Text(stringResource(if (addingCodes) R.string.copy_add_screenshots_from_photos else R.string.copy_choose_ticket_screenshots_from_photos)) }
        OutlinedButton(enabled = !busy && !importing && codes.size < maximum, onClick = {
            filesPicker.launch(arrayOf("image/*"))
        }) { Text(stringResource(if (addingCodes) R.string.copy_add_screenshots_from_files else R.string.copy_choose_screenshot_from_files)) }
        Text(stringResource(R.string.copy_ticket_qr_import_privacy), color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
        if (codes.isNotEmpty()) Text(stringResource(R.string.copy_ticket_qr_codes_ready, codes.size), color = MaterialTheme.colorScheme.primary)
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

private fun readTicketQrs(resolver: android.content.ContentResolver, uri: Uri): List<String> {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return emptyList()
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 2400) sample *= 2
    val bitmap = resolver.openInputStream(uri)?.use {
        BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
    } ?: return emptyList()
    try {
        val pixels = IntArray(bitmap.width * bitmap.height)
        bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
        return decodeTicketQrs(RGBLuminanceSource(bitmap.width, bitmap.height, pixels))
    } finally {
        bitmap.recycle()
    }
}

internal fun decodeTicketQrs(source: LuminanceSource): List<String> {
    val hints = mapOf(DecodeHintType.TRY_HARDER to true)
    return sequenceOf(source, source.invert()).flatMap { luminance ->
        try {
            GenericMultipleBarcodeReader(QRCodeReader())
                .decodeMultiple(BinaryBitmap(HybridBinarizer(luminance)), hints)
                .asSequence().map { it.text }.filter(::validTicketQr)
        } catch (_: ReaderException) {
            emptySequence()
        }
    }.distinct().take(MAX_TICKET_CODES).toList()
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
