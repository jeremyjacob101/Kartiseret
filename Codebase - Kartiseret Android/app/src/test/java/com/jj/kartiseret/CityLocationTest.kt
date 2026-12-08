package com.jj.kartiseret

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CityLocationTest {
    @Test
    fun picksTheGeographicallyNearestCityWithCoordinates() {
        val jerusalem = City(name = "Jerusalem", latitude = 31.7683, longitude = 35.2137)
        val telAviv = City(name = "Tel Aviv", latitude = 32.0853, longitude = 34.7818)

        assertEquals(jerusalem, nearestCity(31.7800, 35.2200, listOf(telAviv, jerusalem)))
    }

    @Test
    fun ignoresCitiesWithoutValidCoordinatesAndInvalidDeviceCoordinates() {
        val noCoordinates = City(name = "Unknown")
        val invalid = City(name = "Invalid", latitude = 100.0, longitude = 35.0)

        assertNull(nearestCity(31.0, 35.0, listOf(noCoordinates, invalid)))
        assertNull(nearestCity(Double.NaN, 35.0, listOf(City(name = "Jerusalem", latitude = 31.7, longitude = 35.2))))
    }
}
