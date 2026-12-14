package com.jj.kartiseret

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.FilterList
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle

private val ink = Color(0xfff5f0fb)
private val muted = Color(0xffc2b9d0)

@Composable
internal fun ReleaseCategoryPicker(selected: ReleaseCategory, onChange: (ReleaseCategory) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()).clip(CircleShape)
        .background(Color(0xff2d2c30)).border(1.dp, Color(0xff57545d), CircleShape)
        .selectableGroup().padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
        ReleaseCategory.entries.forEach { category ->
            val active = category == selected
            Box(Modifier.clip(CircleShape).background(if (active) ink else Color.Transparent)
                .selectable(active, role = Role.Tab) { onChange(category) }
                .heightIn(min = 40.dp).padding(horizontal = 12.dp), contentAlignment = Alignment.Center) {
                Text(localizedCopy(category.title), fontSize = 13.sp, fontWeight = FontWeight.Bold,
                    color = if (active) Color(0xff222125) else muted)
            }
        }
    }
}

@Composable
internal fun ScheduleHeader(
    category: ReleaseCategory, categoriesVisible: Boolean, changeCategory: (ReleaseCategory) -> Unit,
    day: LocalDate, today: LocalDate, changeDate: (LocalDate) -> Unit, pickDate: () -> Unit,
    city: String, pickCity: () -> Unit, filter: () -> Unit
) {
    val hebrew = prefersHebrew()
    val accent = MaterialTheme.colorScheme.primary
    val title: @Composable () -> Unit = {
        Column {
            Text(if (hebrew) "כל ההקרנות בישראל" else "ALL SHOWTIMES IN ISRAEL", color = muted,
                fontSize = 10.sp, lineHeight = 14.sp, fontWeight = FontWeight.Bold, letterSpacing = if (hebrew) 0.sp else 1.2.sp)
            Text(localizedCopy(category.title), color = ink, fontSize = 25.sp, lineHeight = 31.sp,
                fontWeight = FontWeight.ExtraBold, letterSpacing = (-.6).sp)
        }
    }
    val fontScale = LocalConfiguration.current.fontScale
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        if (categoriesVisible && maxWidth >= 428.dp * fontScale) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically) {
                title()
                ReleaseCategoryPicker(category, changeCategory)
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                title()
                if (categoriesVisible) ReleaseCategoryPicker(category, changeCategory)
            }
        }
    }
    ScheduleDates(day, today, changeDate, pickDate)
    Row(Modifier.fillMaxWidth().padding(bottom = 7.dp), horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically) {
        OutlinedButton(onClick = pickCity, border = BorderStroke(1.5.dp, accent),
            colors = ButtonDefaults.outlinedButtonColors(containerColor = Color(0xff191624), contentColor = ink),
            modifier = Modifier.weight(1f, fill = false).heightIn(min = 46.dp)) {
            Icon(Icons.Outlined.LocationOn, null, tint = accent, modifier = Modifier.size(21.dp))
            Spacer(Modifier.width(8.dp))
            Text(city, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        OutlinedIconButton(onClick = filter, border = BorderStroke(1.5.dp, accent),
            colors = IconButtonDefaults.outlinedIconButtonColors(containerColor = Color(0xff191624), contentColor = accent)) {
            Icon(Icons.Default.FilterList, localizedCopy("Filter screenings"))
        }
    }
}

@Composable
private fun ScheduleDates(day: LocalDate, today: LocalDate, changeDate: (LocalDate) -> Unit, pickDate: () -> Unit) {
    val locale = LocalConfiguration.current.locales[0]
    val fontScale = LocalConfiguration.current.fontScale.coerceAtLeast(1f)
    val accent = MaterialTheme.colorScheme.primary
    val end = today.plusDays(179)
    BoxWithConstraints(Modifier.fillMaxWidth().padding(vertical = 12.dp)) {
        val radius = when {
            maxWidth >= 366.dp * fontScale -> 3
            maxWidth >= 312.dp * fontScale -> 2
            maxWidth >= 224.dp * fontScale -> 1
            else -> 0
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            IconButton({ changeDate(day.minusDays(1)) }, enabled = day > today, modifier = Modifier.width(36.dp)) {
                Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, localizedCopy("Previous day"))
            }
            for (offset in -radius..radius) {
                val date = day.plusDays(offset.toLong())
                val active = offset == 0
                val enabled = date in today..end
                val tint = when {
                    active -> accent
                    enabled -> Color(0xffa7a2b1)
                    else -> Color(0xff56535b)
                }
                val description = date.format(DateTimeFormatter.ofPattern("EEEE d MMMM yyyy", locale))
                Column(Modifier.weight(1f).clip(RoundedCornerShape(12.dp))
                    .clickable(enabled, onClickLabel = if (active) localizedCopy("Pick date") else null) {
                        if (active) pickDate() else changeDate(date)
                    }.clearAndSetSemantics {
                        contentDescription = description
                        selected = active
                        if (!enabled) disabled()
                    }.padding(vertical = 4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(date.dayOfWeek.getDisplayName(TextStyle.SHORT, locale).uppercase(locale),
                        color = tint, fontSize = 10.sp, lineHeight = 14.sp, fontWeight = FontWeight.Bold, maxLines = 1)
                    Box(Modifier.padding(vertical = 3.dp).size(if (active) 2.dp else 1.dp, 6.dp).background(tint))
                    Text(date.dayOfMonth.toString(), fontWeight = FontWeight.ExtraBold, color = if (active) ink else tint,
                        fontSize = 25.sp, lineHeight = 30.sp, maxLines = 1)
                    Text(if (active) date.month.getDisplayName(TextStyle.SHORT, locale).uppercase(locale) else " ",
                        color = tint, fontWeight = FontWeight.Bold, fontSize = 10.sp, lineHeight = 14.sp, maxLines = 1)
                }
            }
            IconButton({ changeDate(day.plusDays(1)) }, enabled = day < end, modifier = Modifier.width(36.dp)) {
                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, localizedCopy("Next day"))
            }
        }
    }
}

@Composable
internal fun ScheduleFilm(movie: Movie, sources: List<String>, openMovie: () -> Unit) {
    val hebrew = prefersHebrew()
    val minutes = movie.runtime.takeIf { it > 0 } ?: movie.runtimeMinutes
    val runtime = minutes?.takeIf { it > 0 }?.let {
        val h = it / 60
        val m = it % 60
        when {
            hebrew || h == 0 -> localizedCopy("$it min")
            m == 0 -> "${h}h"
            else -> "${h}h ${m}m"
        }
    }
    val metadata = listOfNotNull(movie.year.takeIf { it > 0 }?.toString(), runtime,
        movie.genres.takeIf { it.isNotEmpty() }?.joinToString(", ") { if (hebrew) translateHebrewCopy(it) else it })
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).clickable(onClick = openMovie),
        verticalAlignment = Alignment.Top) {
        MovieArtwork(movie.localizedPoster(), movie.localizedTitle(), Modifier.width(84.dp).aspectRatio(2f/3f)
            .clip(RoundedCornerShape(15.dp)).background(Color(0xff343337)))
        Column(Modifier.weight(1f).padding(start = 13.dp)) {
            Text(movie.localizedTitle(), color = ink, fontWeight = FontWeight.ExtraBold, fontSize = 21.sp,
                lineHeight = 25.sp, letterSpacing = (-.3).sp)
            Text(metadata.joinToString("  •  "), Modifier.padding(top = 5.dp), color = muted, fontSize = 13.sp, lineHeight = 18.sp)
            Ratings(movie, sources, linksEnabled = true, includeTrailer = true)
        }
    }
}
