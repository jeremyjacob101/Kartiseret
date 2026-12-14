package com.jj.kartiseret

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.*
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*

/** Colors from ShowtimeTheme.swift. Resolve by catalog identity before translating a cinema name. */
internal enum class CinemaColors(val start: Color, val end: Color) {
    Planet(Color(0xffd9710f), Color(0xffb05806)),
    City(Color(0xff186bdf), Color(0xff084cab)),
    Lev(Color(0xffb50519), Color(0xff5e030d)),
    RavHen(Color(0xff0d06da), Color(0xffab5306)),
    Hot(Color(0xfff06a87), Color(0xffc13043)),
    MovieLand(Color(0xff58003a), Color(0xffa80371)),
    Cinematheque(Color(0xff31a26d), Color(0xff207047)),
    Other(Color(0xffa66ae3), Color(0xff68439c))
}

internal fun Screening.cinemaColors(): CinemaColors {
    val venue = CinemaIdentities.forScreening(screeningCity, cinema)?.displayName ?: cinema
    val name = java.text.Normalizer.normalize(venue, java.text.Normalizer.Form.NFD)
        .lowercase().filter { it in 'a'..'z' }
    return when {
        "planetcinema" in name || "yesplanet" in name -> CinemaColors.Planet
        "cinemacity" in name -> CinemaColors.City
        "levcinema" in name -> CinemaColors.Lev
        "ravhen" in name -> CinemaColors.RavHen
        "hotcinema" in name -> CinemaColors.Hot
        "movieland" in name -> CinemaColors.MovieLand
        "cinematheque" in name || "cinemateque" in name || "cinemathek" in name -> CinemaColors.Cinematheque
        else -> CinemaColors.Other
    }
}

// The original ShowtimeTicketMask.svg path scales with Android's font size.
private object TicketShape : Shape {
    private val template = PathParser().parsePathString(
        "M9 1.5H91C93 1.5 94 2.5 94.6 4C95.3 5.8 96.8 6.5 98 7.5Q99 8.5 99 10V18" +
        "C95.686 18 93 21.134 93 25C93 28.866 95.686 32 99 32V40Q99 41.5 98 42.5" +
        "C96.8 43.5 95.3 44.2 94.6 46C94 47.5 93 48.5 91 48.5H9C7 48.5 6 47.5 5.4 46" +
        "C4.7 44.2 3.2 43.5 2 42.5Q1 41.5 1 40V32C4.314 32 7 28.866 7 25" +
        "C7 21.134 4.314 18 1 18V10Q1 8.5 2 7.5C3.2 6.5 4.7 5.8 5.4 4C6 2.5 7 1.5 9 1.5Z"
    ).toPath()

    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline =
        Outline.Generic(Path().apply {
            addPath(template)
            transform(Matrix().apply { scale(size.width / 100f, size.height / 50f) })
        })
}

@Composable
internal fun ShowtimeTicket(row: Screening, cinemaName: String, movieTitle: String?, onTicket: (String) -> Unit) {
    val hebrew = prefersHebrew()
    val url = row.bookingLink(hebrew)
    val label = showtimeTicketAccessibilityLabel(row, cinemaName, movieTitle, url != null, hebrew)
    val theme = remember(row.cinema, row.screeningCity) { row.cinemaColors() }
    val tech = technologyBadge(row.screeningTech)
    val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
    val flag = when (row.dubLanguage?.trim()?.lowercase()) {
        "hebrew" -> R.drawable.dub_israel
        "french" -> R.drawable.dub_france
        else -> null
    }
    val action = if (url != null) Modifier.clickable(role = Role.Button) { onTicket(url) } else Modifier
    Box(Modifier.width(74.dp * scale).heightIn(min = 48.dp)
        .then(action).clearAndSetSemantics {
            contentDescription = label
            if (url == null) disabled()
        }.alpha(if (url == null) .6f else 1f), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            if (tech != null) {
                Box(Modifier.fillMaxWidth().padding(horizontal = 2.dp)
                    .background(Brush.verticalGradient(listOf(Color(0xff756f73), Color(0xff514c50))),
                        RoundedCornerShape(topStart = 10.dp, topEnd = 10.dp))
                    .padding(start = 4.dp, end = 4.dp, top = 2.dp, bottom = 6.dp), contentAlignment = Alignment.Center) {
                    Text(tech, fontSize = 10.sp, lineHeight = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        color = Color.White, fontWeight = FontWeight.Medium, fontStyle = FontStyle.Italic)
                }
            }
            Box(Modifier.fillMaxWidth().height(39.dp * scale).offset(y = if (tech == null) 0.dp else (-4).dp)) {
                Box(Modifier.fillMaxSize().shadow(4.dp, TicketShape)
                    .background(Brush.horizontalGradient(listOf(theme.start, theme.end)), TicketShape)
                    .border(1.25.dp, Color.Black.copy(alpha = .8f), TicketShape), contentAlignment = Alignment.Center) {
                    Text(row.displayTime(), color = Color.White, fontSize = 16.sp, lineHeight = 19.sp,
                        fontWeight = FontWeight.Bold, letterSpacing = (-.32).sp, maxLines = 1)
                }
                if (flag != null) {
                    val shape = RoundedCornerShape(2.dp)
                    Image(painterResource(flag), null, contentScale = ContentScale.Crop, modifier = Modifier
                        .align(Alignment.TopStart).offset(y = (-3).dp).size(17.dp, 13.dp)
                        .shadow(2.dp, shape).background(Color.White).border(1.dp, Color.Black, shape))
                }
                if (row.hasSpecialType()) {
                    Box(Modifier.align(Alignment.TopEnd).offset(y = (-3).dp).size(17.dp, 13.dp)
                        .background(Color(0xff100e19), CircleShape).border(1.dp, Color.Black, CircleShape),
                        contentAlignment = Alignment.Center) {
                        Icon(Icons.Outlined.StarOutline, null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(11.dp))
                    }
                }
            }
        }
    }
}

@Composable
internal fun CinemaHeading(name: String, row: Screening, onCinema: (() -> Unit)? = null) {
    val theme = remember(row.cinema, row.screeningCity) { row.cinemaColors() }
    val action = if (onCinema != null) Modifier.clickable(role = Role.Button, onClick = onCinema) else Modifier
    Row(Modifier.fillMaxWidth().then(action).heightIn(min = 36.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(10.dp).background(theme.start, CircleShape))
        Spacer(Modifier.width(10.dp))
        Text(name, fontSize = 16.sp, fontWeight = FontWeight.Bold, color = Color(0xffeee9f5))
    }
}

private fun MovieRatingBadge.logo() = when (source) {
    "imdbRating" -> R.drawable.rating_imdb
    "lbRating" -> R.drawable.rating_letterboxd
    "rtAudienceRating" -> when (status) {
        "Verified Hot" -> R.drawable.rating_audience_hot
        "Full Popcorn Bucket" -> R.drawable.rating_audience_good
        else -> R.drawable.rating_audience_bad
    }
    "rtCriticRating" -> when (status) {
        "Certified Fresh" -> R.drawable.rating_critics_hot
        "Fresh" -> R.drawable.rating_critics_good
        else -> R.drawable.rating_critics_bad
    }
    else -> R.drawable.rating_tmdb
}

@Composable
internal fun Ratings(movie: Movie, sources: List<String>, linksEnabled: Boolean = false, includeTrailer: Boolean = false) {
    val context = LocalContext.current
    val badges = remember(movie, sources) { movieRatingBadges(movie, sources) }
    val trailer = movie.trailerKey?.takeIf { includeTrailer && it.isNotBlank() }
    if (badges.isEmpty() && trailer == null) return
    Row(Modifier.horizontalScroll(rememberScrollState()).padding(top = 5.dp),
        verticalAlignment = Alignment.CenterVertically) {
        if (trailer != null) {
            IconButton(onClick = { openExternal(context, "https://www.youtube.com/watch?v=$trailer") }) {
                Image(painterResource(R.drawable.trailer_youtube), stringResource(R.string.copy_trailer), Modifier.size(25.dp))
            }
            if (badges.isNotEmpty()) VerticalDivider(Modifier.height(32.dp))
        }
        badges.forEach { badge ->
            val destination = badge.destination?.takeIf { linksEnabled }
            val label = if (prefersHebrew()) {
                listOfNotNull("${localizedCopy(badge.shortName)} ${badge.value}", badge.status?.let { localizedCopy(it) }).joinToString(", ")
            } else badge.accessibilityLabel
            val link = if (destination != null) Modifier.clickable(role = Role.Button) { openExternal(context, destination) } else Modifier
            Column(Modifier.sizeIn(minWidth = if (linksEnabled) 48.dp else 42.dp, minHeight = 48.dp)
                .then(link).clearAndSetSemantics { contentDescription = label },
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                Image(painterResource(badge.logo()), null, Modifier.size(34.dp, 24.dp))
                Text(badge.value, color = Color(0xffe9e4f3), fontWeight = FontWeight.Bold, fontSize = 13.sp, lineHeight = 18.sp)
            }
        }
    }
}
