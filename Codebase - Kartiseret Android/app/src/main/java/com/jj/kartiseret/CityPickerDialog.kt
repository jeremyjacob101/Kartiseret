package com.jj.kartiseret

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Map
import androidx.compose.material.icons.filled.MyLocation
import androidx.compose.material3.AlertDialog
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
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

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(localizedCopy(title)) },
        text = {
            Column(Modifier.heightIn(max = 540.dp)) {
                OutlinedTextField(query, { query = it }, modifier = Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.copy_search_cities)) }, singleLine = true)
                if (BuildConfig.FLAVOR != "fixture" && state.cities.any { it.latitude != null && it.longitude != null }) {
                    OutlinedButton(
                        onClick = ::useCurrentLocation,
                        enabled = !locating,
                        modifier = Modifier.fillMaxWidth().padding(top = 8.dp)
                    ) {
                        if (locating) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                        else Icon(Icons.Default.MyLocation, contentDescription = null)
                        Text(localizedCopy("Use my location"), modifier = Modifier.padding(start = 6.dp))
                    }
                }
                locationMessage?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(top = 5.dp), style = MaterialTheme.typography.bodySmall) }
                LazyColumn(Modifier.heightIn(max = 360.dp)) {
                    items(filteredCities, key = City::name) { city ->
                        val cityName = localizedCityName(city.name, state.cities)
                        ListItem(
                            headlineContent = { Text(cityName) },
                            leadingContent = {
                                if (city.name == state.selectedCity) {
                                    Icon(Icons.Default.Check, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                                } else Icon(Icons.Default.LocationOn, contentDescription = null)
                            },
                            trailingContent = {
                                IconButton(onClick = { openGoogleMaps(context, cityCinemaMapUrl(city.name)) }) {
                                    Icon(Icons.Default.Map, contentDescription = stringResource(R.string.open_city_cinemas_in_maps, cityName))
                                }
                            },
                            modifier = Modifier.fillMaxWidth().padding(vertical = 1.dp).clickable { onSelectCity(city.name) }
                        )
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text(localizedCopy(confirmLabel)) } }
    )
}
