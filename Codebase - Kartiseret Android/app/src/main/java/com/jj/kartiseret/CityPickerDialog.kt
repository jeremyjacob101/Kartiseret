package com.jj.kartiseret

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Map
import androidx.compose.material.icons.filled.MyLocation
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.google.android.gms.maps.model.CameraPosition
import com.google.android.gms.maps.model.LatLng
import com.google.maps.android.compose.GoogleMap
import com.google.maps.android.compose.MapUiSettings
import com.google.maps.android.compose.Marker
import com.google.maps.android.compose.rememberCameraPositionState
import com.google.maps.android.compose.rememberUpdatedMarkerState
import kotlinx.coroutines.launch

@Composable
internal fun CityPickerDialog(
    state: KartiseretState,
    title: String,
    confirmLabel: String,
    onDismiss: () -> Unit,
    onSelectCity: (String) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var query by remember { mutableStateOf("") }
    var mapOpen by remember { mutableStateOf(false) }
    var locating by remember { mutableStateOf(false) }
    var locationMessage by remember { mutableStateOf<String?>(null) }
    val locationUnavailableMessage = localizedCopy("Your location is unavailable. You can still choose a city.")

    fun locateNearestCity() {
        scope.launch {
            locating = true
            locationMessage = null
            try {
                val location = currentDeviceLocation(context)
                val city = location?.let { nearestCity(it.latitude, it.longitude, state.cities) }
                if (city == null) locationMessage = locationUnavailableMessage
                else onSelectCity(city.name)
            } finally {
                locating = false
            }
        }
    }

    val locationPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        if (result.values.any { it }) locateNearestCity()
        else locationMessage = locationUnavailableMessage
    }
    fun useCurrentLocation() {
        val fine = context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (fine || coarse) locateNearestCity()
        else locationPermission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
    }

    val filteredCities = state.cities.filter { city ->
        query.isBlank() || city.name.contains(query, true) || city.hebrewName?.contains(query, true) == true || translateHebrewCopy(city.name).contains(query, true)
    }
    val mappedTheaters = state.theaters.filter { theater ->
        val latitude = theater.lat
        val longitude = theater.lng
        theater.city != null && latitude != null && longitude != null && latitude in -90.0..90.0 && longitude in -180.0..180.0
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(localizedCopy(title)) },
        text = {
            Column(Modifier.heightIn(max = 540.dp)) {
                OutlinedTextField(query, { query = it }, modifier = Modifier.fillMaxWidth(), label = { Text(androidx.compose.ui.res.stringResource(R.string.copy_search_cities)) }, singleLine = true)
                Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (mappedTheaters.isNotEmpty()) {
                        OutlinedButton(onClick = { mapOpen = true }, enabled = BuildConfig.GOOGLE_MAPS_API_KEY.isNotBlank()) {
                            Icon(Icons.Default.Map, contentDescription = null)
                            Text(localizedCopy("Choose on map"), modifier = Modifier.padding(start = 6.dp))
                        }
                    }
                    if (BuildConfig.FLAVOR != "fixture" && state.cities.any { it.latitude != null && it.longitude != null }) {
                        OutlinedButton(onClick = ::useCurrentLocation, enabled = !locating) {
                            if (locating) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                            else Icon(Icons.Default.MyLocation, contentDescription = null)
                            Text(localizedCopy("Use my location"), modifier = Modifier.padding(start = 6.dp))
                        }
                    }
                }
                if (mappedTheaters.isNotEmpty() && BuildConfig.GOOGLE_MAPS_API_KEY.isBlank()) {
                    Text(localizedCopy("The cinema map is not configured for this build."), color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 5.dp), style = MaterialTheme.typography.bodySmall)
                }
                locationMessage?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(top = 5.dp), style = MaterialTheme.typography.bodySmall) }
                LazyColumn(Modifier.heightIn(max = 360.dp)) {
                    items(filteredCities, key = City::name) { city ->
                        ListItem(
                            headlineContent = { Text(localizedCityName(city.name, state.cities)) },
                            leadingContent = { Icon(Icons.Default.LocationOn, contentDescription = null) },
                            trailingContent = { if (city.name == state.selectedCity) Icon(Icons.Default.Check, contentDescription = null, tint = MaterialTheme.colorScheme.primary) },
                            modifier = Modifier.fillMaxWidth().padding(vertical = 1.dp).clickable { onSelectCity(city.name) }
                        )
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text(localizedCopy(confirmLabel)) } }
    )

    if (mapOpen) CityTheaterMapDialog(mappedTheaters, state.cities, onDismiss = { mapOpen = false }, onSelectCity = onSelectCity)
}

@Composable
private fun CityTheaterMapDialog(
    theaters: List<Theater>,
    cities: List<City>,
    onDismiss: () -> Unit,
    onSelectCity: (String) -> Unit
) {
    var selected by remember { mutableStateOf<Theater?>(null) }
    val cameraPosition = rememberCameraPositionState {
        position = CameraPosition.fromLatLngZoom(LatLng(31.6, 34.9), 7.2f)
    }
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(
            Modifier.fillMaxWidth(.96f).fillMaxHeight(.9f).background(MaterialTheme.colorScheme.surface, RoundedCornerShape(20.dp)).padding(12.dp)
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(localizedCopy("Cinema map"), modifier = Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
                IconButton(onClick = onDismiss) { Icon(Icons.Default.Close, contentDescription = localizedCopy("Close")) }
            }
            GoogleMap(
                modifier = Modifier.fillMaxWidth().weight(1f),
                cameraPositionState = cameraPosition,
                uiSettings = MapUiSettings(zoomControlsEnabled = true)
            ) {
                theaters.forEach { theater ->
                    if (theater.city == null) return@forEach
                    val latitude = theater.lat ?: return@forEach
                    val longitude = theater.lng ?: return@forEach
                    val position = LatLng(latitude, longitude)
                    val name = if (prefersHebrew()) theater.hebrewName?.takeIf(String::isNotBlank) ?: theater.theaterName else theater.theaterName
                    val address = if (prefersHebrew()) theater.hebrewAddress?.takeIf(String::isNotBlank) ?: theater.address else theater.address
                    Marker(
                        state = rememberUpdatedMarkerState(position),
                        title = name,
                        snippet = address,
                        onClick = { selected = theater; true }
                    )
                }
            }
            selected?.let { theater ->
                val city = theater.city
                val name = if (prefersHebrew()) theater.hebrewName?.takeIf(String::isNotBlank) ?: theater.theaterName else theater.theaterName
                val address = if (prefersHebrew()) theater.hebrewAddress?.takeIf(String::isNotBlank) ?: theater.address else theater.address
                Column(Modifier.fillMaxWidth().padding(top = 8.dp)) {
                    Text(name, style = MaterialTheme.typography.titleMedium)
                    if (address.isNotBlank()) Text(address, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                    city?.let {
                        Button(onClick = { onSelectCity(it.name); onDismiss() }, modifier = Modifier.fillMaxWidth().padding(top = 6.dp)) {
                            Text(localizedCopy("Choose this city: ${localizedCityName(it.name, cities)}"))
                        }
                    }
                }
            }
            Spacer(Modifier.height(2.dp))
        }
    }
}
