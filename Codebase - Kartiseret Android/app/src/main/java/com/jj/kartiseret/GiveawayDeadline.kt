package com.jj.kartiseret

import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

internal fun giveawayDeadlineMillis(value: String?): Long? = value?.let {
    runCatching { OffsetDateTime.parse(it).toInstant().toEpochMilli() }.getOrNull()
}

internal fun formatGiveawayDeadline(value: String?, hebrew: Boolean): String? {
    val instant = value?.let { runCatching { OffsetDateTime.parse(it).toInstant() }.getOrNull() }
        ?: return null
    val locale = if (hebrew) Locale.forLanguageTag("he-IL") else Locale.forLanguageTag("en-IL")
    return DateTimeFormatter.ofPattern("d MMMM yyyy, HH:mm", locale)
        .withZone(ZoneId.of("Asia/Jerusalem"))
        .format(instant)
}
