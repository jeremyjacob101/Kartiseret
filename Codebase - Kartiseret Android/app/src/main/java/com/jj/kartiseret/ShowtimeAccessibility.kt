package com.jj.kartiseret

internal fun Screening.displayTime() = showtime.trim().split(":").take(2).joinToString(":")

internal fun Screening.hasSpecialType() =
    screeningType.isNotBlank() && !screeningType.trim().equals("regular", ignoreCase = true)

internal fun showtimeTicketAccessibilityLabel(
    screening: Screening,
    cinemaName: String,
    movieTitle: String? = null,
    isBookable: Boolean,
    hebrew: Boolean
): String {
    val time = screening.displayTime()
    val technology = technologyBadge(screening.screeningTech)
    val type = screening.screeningType.trim().replace(Regex("\\s+"), " ")
        .takeUnless { it.isEmpty() || it.equals("regular", ignoreCase = true) }
    val dubbing = screening.dubLanguage?.trim()?.takeUnless { it.isEmpty() || it.equals("Original", true) }?.let { language ->
        if (hebrew) {
            when (language.lowercase()) {
                "hebrew" -> "דיבוב בעברית"
                "french" -> "דיבוב בצרפתית"
                else -> "דיבוב: $language"
            }
        } else {
            "$language Dub"
        }
    }
    val metadata = listOfNotNull(technology, type, dubbing)
    val event = if (hebrew) {
        val action = if (isBookable) "כרטיסים" else "הקרנה"
        movieTitle?.let { "$action לסרט $it" } ?: action
    } else {
        val action = if (isBookable) "Tickets" else "Showtime"
        movieTitle?.let { "$action for $it" } ?: action
    }
    val location = if (hebrew) "$event ב־$cinemaName, $time" else "$event at $cinemaName, $time"
    return (listOf(location) + metadata).joinToString(", ")
}

internal fun technologyBadge(value: String): String? {
    val normalized = value.trim().replace(Regex("\\s+"), " ")
    val stripped = normalized.replace(Regex("(?i)^2D\\b[\\s/-]*"), "").trim()
    if (stripped.isEmpty() || stripped.equals("regular", ignoreCase = true)) return null
    return stripped.replace(Regex("(?i)\\bInfinity\\s+Vision\\b"), "InfVis")
}
