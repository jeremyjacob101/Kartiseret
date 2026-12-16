package com.jj.kartiseret

import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.GetCredentialUnsupportedException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException
import kotlinx.coroutines.CancellationException
import org.junit.Assert.*
import org.junit.Test

class GoogleSignInTest {
    @Test fun pickerDismissalIsSilentButCoroutineCancellationPropagates() {
        assertNull(googleSignInError(GetCredentialCancellationException()))
        val cancellation = CancellationException()
        assertSame(cancellation, assertThrows(CancellationException::class.java) { googleSignInError(cancellation) })
    }

    @Test fun noCredentialDoesNotDiagnoseTheDeviceOrExposeProviderDetails() {
        val message = googleSignInError(NoCredentialException("private details"))
        assertEquals("Google sign-in is unavailable right now. Try again or use another sign-in method.", message)
        assertEquals("ההתחברות עם Google אינה זמינה כרגע. נסו שוב או השתמשו בשיטת כניסה אחרת.", translateHebrewCopy(message!!))
    }

    @Test fun failuresHaveSafeEnglishAndHebrewCopy() {
        for (failure in listOf(
            GetCredentialProviderConfigurationException("private details"),
            GetCredentialUnsupportedException("private details"),
            GoogleIdTokenParsingException(null),
            ApiException(401, "private details", "INVALID_TOKEN"),
            ApiException(401, "account not linked", "OAUTH_LINK_ERROR"),
            ApiException(409, "private details", "SOCIAL_ACCOUNT_ALREADY_LINKED"),
            ApiException(403, "private details", "SESSION_NOT_FRESH"),
            IllegalStateException("private details")
        )) {
            val message = requireNotNull(googleSignInError(failure))
            assertFalse(message.contains("private details"))
            assertNotEquals(message, translateHebrewCopy(message))
        }
    }
}
