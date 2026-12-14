package com.jj.kartiseret

import java.time.LocalDate
import kotlinx.serialization.Serializable

@Serializable internal data class TicketAdmission(val id: String, val qrMessage: String)

@Serializable internal data class SavedTicket(
    val id: String,
    val title: String,
    val city: String,
    val cinema: String,
    val screeningDate: String,
    val screeningTime: String,
    val tmdbId: String? = null,
    val reminderEnabled: Boolean = false,
    val qrCodes: List<TicketAdmission> = emptyList()
)

@Serializable internal data class TicketList(val tickets: List<SavedTicket>)
@Serializable internal data class TicketChange(val ticket: SavedTicket)
@Serializable internal data class TicketRemoval(val removed: Boolean)
@Serializable internal data class TicketCodes(val qrMessages: List<String>)
@Serializable internal data class TicketScreenings(val screenings: List<TicketScreening>)
@Serializable internal data class RecentTicketScreening(val screening: TicketScreening? = null)

@Serializable internal data class TicketScreening(
    val title: String = "",
    val city: String = "",
    val cinema: String = "",
    val screeningDate: String = "",
    val screeningTime: String = "",
    val tmdbId: String? = null
) {
    fun normalized() = copy(title = title.trim(), city = city.trim(), cinema = cinema.trim())

    fun isValid(): Boolean =
        listOf(title, city, cinema).all { it.trim().length in 1..200 } &&
            screeningDate.matches(Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")) &&
            runCatching { LocalDate.parse(screeningDate) }.isSuccess &&
            screeningTime.matches(Regex("([01][0-9]|2[0-3]):[0-5][0-9]"))
}

@Serializable internal data class TicketCreation(
    val title: String,
    val city: String,
    val cinema: String,
    val screeningDate: String,
    val screeningTime: String,
    val qrMessages: List<String>,
    val tmdbId: String? = null
)

internal fun validTicketQr(message: String): Boolean =
    message.isNotEmpty() && message.toByteArray(Charsets.UTF_8).size <= 2048 &&
        '\uFFFD' !in message && '\u0000' !in message

internal const val MAX_TICKET_CODES = 10

@Serializable internal data class OfflineTicketSnapshot(
    val sessionHash: String,
    val tickets: List<SavedTicket>
)

// Mutation responses can omit the admission payload. Never discard another booking's
// QR codes while waiting for a full refresh, or transfer them to a different booking.
internal fun List<SavedTicket>.withTicketChange(id: String, saved: SavedTicket?): List<SavedTicket> {
    if (saved == null) return filterNot { it.id == id }
    require(saved.id == id)
    val old = firstOrNull { it.id == id }
    if (old == null) return if (saved.qrCodes.isEmpty()) this else this + saved
    val replacement = saved.copy(qrCodes = saved.qrCodes.ifEmpty { old.qrCodes })
    return map { if (it.id == id) replacement else it }
}

internal fun ticketSessionHash(token: String): String =
    java.security.MessageDigest.getInstance("SHA-256").digest(token.toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it) }

@Serializable internal data class GoogleWalletPass(val saveUrl: String)
