package com.jj.kartiseret

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.net.toUri
import android.os.Build
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.ResolverStyle

internal object TicketReminderTimes {
    private val jerusalem = ZoneId.of("Asia/Jerusalem")
    private val timeFormat = DateTimeFormatter.ofPattern("HH:mm").withResolverStyle(ResolverStyle.STRICT)

    /** Mirrors iOS: notify fifteen minutes before the cinema's local screening time. */
    fun reminderAtMillis(date: String, time: String): Long? {
        if (!time.matches(Regex("\\d{2}:\\d{2}"))) return null
        return runCatching {
        val screening = LocalDate.parse(date).atTime(LocalTime.parse(time, timeFormat))
            .atZone(jerusalem)
        screening.minusMinutes(15).toInstant().toEpochMilli()
        }.getOrNull()
    }
}

@Serializable
private data class TicketReminderEntry(
    val ticketId: String,
    val title: String,
    val cinema: String,
    val firesAt: Long,
    val hebrew: Boolean
)

@Serializable
private data class TicketReminderSnapshot(
    val accountId: String,
    val reminders: List<TicketReminderEntry>
)

/** Schedules only minimal, encrypted metadata; QR payloads are never included in reminders. */
internal object TicketReminderScheduler {
    private const val CHANNEL_ID = "ticket_reminders"
    private const val ACTION_FIRE = "com.jj.kartiseret.action.FIRE_TICKET_REMINDER"
    private const val EXTRA_TICKET_ID = "com.jj.kartiseret.extra.TICKET_REMINDER_ID"

    private fun store(context: Context) = SessionStore(context, "ticket_reminders")

    fun notificationsAllowed(context: Context): Boolean {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return false
        if (!manager.areNotificationsEnabled() ||
            manager.getNotificationChannel(CHANNEL_ID)?.importance == NotificationManager.IMPORTANCE_NONE) return false
        return Build.VERSION.SDK_INT < 33 ||
            context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    }

    fun reminderAtMillis(ticket: SavedTicket): Long? =
        TicketReminderTimes.reminderAtMillis(ticket.screeningDate, ticket.screeningTime)

    fun reconcile(context: Context, accountId: String, tickets: List<SavedTicket>, hebrew: Boolean) {
        require(accountId.isNotBlank())
        val previous = read(context)
        val now = System.currentTimeMillis()
        val next = tickets.mapNotNull { ticket ->
            if (!ticket.reminderEnabled || !isUuid(ticket.id)) return@mapNotNull null
            val fireAt = reminderAtMillis(ticket)?.takeIf { it > now } ?: return@mapNotNull null
            TicketReminderEntry(ticket.id, ticket.title, ticket.cinema, fireAt, hebrew)
        }.sortedBy(TicketReminderEntry::firesAt)

        // Persist the new account snapshot before changing live alarms. A Keystore or
        // storage failure must not silently erase a reminder that was already scheduled.
        if (previous?.accountId != null && previous.accountId != accountId) {
            previous.reminders.forEach { cancelAlarm(context, it.ticketId, cancelNotice = true) }
        }
        store(context).save(Json.encodeToString(TicketReminderSnapshot(accountId, next)))

        val nextIds = next.mapTo(mutableSetOf(), TicketReminderEntry::ticketId)
        previous?.reminders?.filterNot { it.ticketId in nextIds }?.forEach {
            cancelAlarm(context, it.ticketId, cancelNotice = true)
        }
        if (notificationsAllowed(context)) {
            ensureChannel(context, hebrew)
            next.forEach { schedule(context, it) }
        } else {
            previous?.reminders?.forEach { cancelAlarm(context, it.ticketId, cancelNotice = false) }
        }
    }

    fun cancel(context: Context, ticketId: String) {
        cancelAlarm(context, ticketId, cancelNotice = true)
        val current = read(context) ?: return
        val remaining = current.reminders.filterNot { it.ticketId == ticketId }
        if (remaining.isEmpty()) store(context).clear()
        else store(context).save(Json.encodeToString(current.copy(reminders = remaining)))
    }

    fun clear(context: Context) {
        read(context)?.reminders?.forEach { cancelAlarm(context, it.ticketId, cancelNotice = true) }
        store(context).clear()
    }

    /** AlarmManager alarms do not survive reboot or app replacement. */
    fun restore(context: Context) {
        val snapshot = read(context) ?: return
        val now = System.currentTimeMillis()
        val pending = snapshot.reminders.filter { it.firesAt > now }
        if (pending.size != snapshot.reminders.size) {
            if (pending.isEmpty()) store(context).clear()
            else store(context).save(Json.encodeToString(snapshot.copy(reminders = pending)))
        }
        if (notificationsAllowed(context)) pending.forEach { schedule(context, it) }
        else pending.forEach { cancelAlarm(context, it.ticketId, cancelNotice = false) }
    }

    private fun read(context: Context): TicketReminderSnapshot? = store(context).read()?.let {
        runCatching { Json.decodeFromString<TicketReminderSnapshot>(it) }.getOrNull()
    }

    private fun schedule(context: Context, entry: TicketReminderEntry) {
        if (!isUuid(entry.ticketId) || entry.firesAt <= System.currentTimeMillis()) return
        val alarm = context.getSystemService(AlarmManager::class.java) ?: return
        alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, entry.firesAt, pendingIntent(context, entry.ticketId))
    }

    private fun cancelAlarm(context: Context, ticketId: String, cancelNotice: Boolean) {
        if (!isUuid(ticketId)) return
        context.getSystemService(AlarmManager::class.java)?.cancel(pendingIntent(context, ticketId))
        if (cancelNotice) context.getSystemService(NotificationManager::class.java)?.cancel(ticketId.hashCode())
    }

    private fun pendingIntent(context: Context, ticketId: String): PendingIntent {
        val intent = Intent(context, TicketReminderReceiver::class.java)
            .setAction(ACTION_FIRE)
            .setData("kartiseret://ticket-reminder/$ticketId".toUri())
        return PendingIntent.getBroadcast(
            context,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun isUuid(value: String) = runCatching { java.util.UUID.fromString(value) }.isSuccess

    internal fun fire(context: Context, ticketId: String) {
        if (!notificationsAllowed(context)) return
        val entry = read(context)?.reminders?.firstOrNull { it.ticketId == ticketId } ?: return
        if (entry.firesAt > System.currentTimeMillis()) {
            schedule(context, entry)
            return
        }
        val notifications = context.getSystemService(NotificationManager::class.java) ?: return
        ensureChannel(context, entry.hebrew)
        val activityIntent = Intent(context, MainActivity::class.java)
            .putExtra(EXTRA_TICKET_ID, ticketId)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val content = PendingIntent.getActivity(
            context,
            ticketId.hashCode(),
            activityIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val title = if (entry.hebrew) "הסרט מתחיל בקרוב" else "Movie time soon"
        val body = if (entry.hebrew) {
            "${entry.title} ב${entry.cinema} מתחיל בעוד 15 דקות."
        } else {
            "${entry.title} at ${entry.cinema} starts in 15 minutes."
        }
        val remaining = read(context)?.reminders.orEmpty().filterNot { it.ticketId == ticketId }
        if (remaining.isEmpty()) store(context).clear()
        else read(context)?.let { store(context).save(Json.encodeToString(it.copy(reminders = remaining))) }
        notifications.notify(
            ticketId.hashCode(),
            Notification.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_kartiseret)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(Notification.BigTextStyle().bigText(body))
                .setContentIntent(content)
                .setAutoCancel(true)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .build()
        )
    }

    private fun ensureChannel(context: Context, hebrew: Boolean) {
        val name = if (hebrew) "תזכורות לכרטיסים" else "Ticket reminders"
        context.getSystemService(NotificationManager::class.java)?.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, name, NotificationManager.IMPORTANCE_DEFAULT)
        )
    }

    internal const val ACTION_FIRE_TICKET_REMINDER = ACTION_FIRE
    internal const val EXTRA_TICKET_REMINDER_ID = EXTRA_TICKET_ID
}

class TicketReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        when (intent?.action) {
            TicketReminderScheduler.ACTION_FIRE_TICKET_REMINDER -> {
                val ticketId = intent.data?.lastPathSegment ?: return
                TicketReminderScheduler.fire(context, ticketId)
            }
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED ->
                TicketReminderScheduler.restore(context)
        }
    }
}
