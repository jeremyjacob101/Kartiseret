package com.jj.kartiseret

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.core.net.toUri
import java.net.URLEncoder

private fun mapsSearch(query: String): String =
    "https://www.google.com/maps/search/?api=1&query=${URLEncoder.encode(query, Charsets.UTF_8.name())}"

internal fun cityCinemaMapUrl(city: String) = mapsSearch("cinemas in $city, Israel")

internal fun CinemaPage.googleMapsUrl(): String {
    // Keep the catalog's place link when possible so Maps shows the actual listing.
    if (mapUrl.startsWith("https://maps.app.goo.gl/") || mapUrl.startsWith("https://www.google.com/maps/")) {
        return mapUrl
    }
    return mapsSearch("$latitude,$longitude")
}

internal fun openGoogleMaps(context: Context, url: String) {
    if (BuildConfig.FLAVOR != "fixture") {
        val intent = Intent(Intent.ACTION_VIEW, url.toUri()).setPackage("com.google.android.apps.maps")
        try {
            context.startActivity(intent)
            return
        } catch (_: ActivityNotFoundException) {
            // Maps may be absent or disabled. The same HTTPS link works in a browser.
        }
    }
    openExternal(context, url)
}
