package com.jj.kartiseret

import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.CancellationSignal
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

internal fun nearestCity(latitude: Double, longitude: Double, cities: List<City>): City? {
    if (!latitude.isFinite() || !longitude.isFinite() || latitude !in -90.0..90.0 || longitude !in -180.0..180.0) return null
    return cities.asSequence()
        .mapNotNull { city ->
            val cityLatitude = city.latitude ?: return@mapNotNull null
            val cityLongitude = city.longitude ?: return@mapNotNull null
            if (!cityLatitude.isFinite() || !cityLongitude.isFinite() || cityLatitude !in -90.0..90.0 || cityLongitude !in -180.0..180.0) return@mapNotNull null
            city to haversineKilometers(latitude, longitude, cityLatitude, cityLongitude)
        }
        .minByOrNull { it.second }
        ?.first
}

private fun haversineKilometers(latitudeA: Double, longitudeA: Double, latitudeB: Double, longitudeB: Double): Double {
    val earthRadiusKm = 6_371.0088
    val latitudeDelta = Math.toRadians(latitudeB - latitudeA)
    val longitudeDelta = Math.toRadians(longitudeB - longitudeA)
    val a = kotlin.math.sin(latitudeDelta / 2).let { it * it } +
        kotlin.math.cos(Math.toRadians(latitudeA)) * kotlin.math.cos(Math.toRadians(latitudeB)) *
        kotlin.math.sin(longitudeDelta / 2).let { it * it }
    return 2 * earthRadiusKm * kotlin.math.asin(kotlin.math.sqrt(a.coerceIn(0.0, 1.0)))
}

@SuppressLint("MissingPermission")
internal suspend fun currentDeviceLocation(context: Context): Location? {
    val fine = context.checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
    val coarse = context.checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
    if (!fine && !coarse) return null

    val manager = context.getSystemService(LocationManager::class.java) ?: return null
    val providers = buildList {
        if (fine) add(LocationManager.GPS_PROVIDER)
        add(LocationManager.NETWORK_PROVIDER)
    }.filter { provider -> runCatching { manager.isProviderEnabled(provider) }.getOrDefault(false) }
    var lastKnown: Location? = null

    for (provider in providers) {
        val last = runCatching { manager.getLastKnownLocation(provider) }.getOrNull()
        if (last != null && (lastKnown == null || last.time > lastKnown.time)) lastKnown = last
        val current = runCatching {
            withTimeoutOrNull(7_000) { manager.awaitCurrentLocation(provider, context) }
        }.getOrNull()
        if (current != null) return current
    }
    return lastKnown
}

@SuppressLint("MissingPermission")
private suspend fun LocationManager.awaitCurrentLocation(provider: String, context: Context): Location? =
    suspendCancellableCoroutine { continuation ->
        val cancellation = CancellationSignal()
        continuation.invokeOnCancellation { cancellation.cancel() }
        try {
            getCurrentLocation(provider, cancellation, context.mainExecutor) { location ->
                if (continuation.isActive) continuation.resume(location)
            }
        } catch (_: SecurityException) {
            if (continuation.isActive) continuation.resume(null)
        } catch (_: IllegalArgumentException) {
            if (continuation.isActive) continuation.resume(null)
        }
    }
