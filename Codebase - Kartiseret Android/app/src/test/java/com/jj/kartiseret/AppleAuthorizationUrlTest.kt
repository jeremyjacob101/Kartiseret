package com.jj.kartiseret

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class AppleAuthorizationUrlTest {
    @Test
    fun acceptsOnlyCompleteHttpsAppleAuthorizationUrls() {
        val url = "https://appleid.apple.com/auth/authorize?client_id=seret&redirect_uri=https%3A%2F%2Fseret.site%2Fapi%2Fauth%2Fcallback%2Fapple&response_type=code&state=opaque"

        assertEquals(url, validateAppleAuthorizationUrl(url))
    }

    @Test
    fun rejectsNonAppleAndIncompleteAuthorizationUrls() {
        assertThrows(IllegalArgumentException::class.java) {
            validateAppleAuthorizationUrl("https://example.com/auth/authorize?client_id=x&redirect_uri=https%3A%2F%2Fseret.site&response_type=code&state=opaque")
        }
        assertThrows(IllegalArgumentException::class.java) {
            validateAppleAuthorizationUrl("https://appleid.apple.com/auth/authorize?client_id=x&redirect_uri=https%3A%2F%2Fseret.site&response_type=code")
        }
    }
}
