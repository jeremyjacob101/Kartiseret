package com.jj.kartiseret

import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/** PKCE helpers for the short-lived Android OAuth handoff. */
internal object NativeAuthPkce {
    private val random = SecureRandom()

    fun newVerifier(): String = ByteArray(32).also(random::nextBytes)
        .let { Base64.getUrlEncoder().withoutPadding().encodeToString(it) }

    fun challenge(verifier: String): String {
        require(verifier.matches(Regex("^[A-Za-z0-9._~-]{43,128}$")))
        val digest = MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII))
        return Base64.getUrlEncoder().withoutPadding().encodeToString(digest)
    }

    fun isValidCode(code: String) = code.matches(Regex("^[A-Za-z0-9_-]{43}$"))
}
