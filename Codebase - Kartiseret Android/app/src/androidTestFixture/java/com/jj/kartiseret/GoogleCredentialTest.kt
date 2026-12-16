package com.jj.kartiseret

import android.os.Bundle
import androidx.credentials.CustomCredential
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException
import org.junit.Assert.*
import org.junit.Test

class GoogleCredentialTest {
    @Test fun dedicatedButtonRequestsOnlyGoogleForTheWebAudience() {
        val clientId = "fixture.apps.googleusercontent.com"
        val option = googleSignInRequest(clientId).credentialOptions.single()
        assertTrue(option is GetSignInWithGoogleOption)
        assertEquals(clientId, (option as GetSignInWithGoogleOption).serverClientId)
    }

    @Test fun acceptsOnlyGoogleIdTokensAndReturnsTheOriginalToken() {
        val google = GoogleIdTokenCredential.Builder()
            .setId("fixture@example.org")
            .setIdToken("fixture-id-token")
            .build()
        assertEquals("fixture-id-token", googleIdToken(CustomCredential(google.type, google.data)))
        assertThrows(GoogleIdTokenParsingException::class.java) {
            googleIdToken(CustomCredential("other-provider", google.data))
        }
        assertThrows(GoogleIdTokenParsingException::class.java) {
            googleIdToken(CustomCredential(google.type, Bundle()))
        }
    }
}
