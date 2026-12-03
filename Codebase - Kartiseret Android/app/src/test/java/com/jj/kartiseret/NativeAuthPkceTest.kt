package com.jj.kartiseret

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NativeAuthPkceTest {
    @Test
    fun createsUniquePkceVerifiersAndSha256Challenges() {
        val first = NativeAuthPkce.newVerifier()
        val second = NativeAuthPkce.newVerifier()
        assertEquals(43, first.length)
        assertTrue(first.matches(Regex("^[A-Za-z0-9_-]+$")))
        assertTrue(first != second)
        assertEquals(43, NativeAuthPkce.challenge(first).length)
        assertTrue(NativeAuthPkce.challenge(first).matches(Regex("^[A-Za-z0-9_-]+$")))
        assertTrue(NativeAuthPkce.isValidCode(first))
        assertFalse(NativeAuthPkce.isValidCode("short"))
    }
}
