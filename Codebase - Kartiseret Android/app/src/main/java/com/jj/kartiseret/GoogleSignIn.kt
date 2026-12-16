package com.jj.kartiseret

import android.content.Context
import androidx.credentials.Credential
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.GetCredentialUnsupportedException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException
import kotlinx.coroutines.CancellationException

// Both sign-in and linking are explicit button taps. Request only the Google button flow.
internal fun googleSignInRequest(webClientId: String): GetCredentialRequest =
    GetCredentialRequest.Builder()
        .addCredentialOption(GetSignInWithGoogleOption.Builder(webClientId).build())
        .build()

internal suspend fun requestGoogleIdToken(context: Context): String {
    val request = googleSignInRequest(BuildConfig.GOOGLE_WEB_CLIENT_ID)
    val result = CredentialManager.create(context).getCredential(context, request)
    return googleIdToken(result.credential)
}

internal fun googleIdToken(credential: Credential): String {
    if (credential !is CustomCredential || credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
        throw GoogleIdTokenParsingException(null)
    }
    return GoogleIdTokenCredential.createFrom(credential.data).idToken.takeIf { it.isNotBlank() }
        ?: throw GoogleIdTokenParsingException(null)
}

// Never display provider exception text or credential data. Dismissal needs no retry or error.
internal fun googleSignInError(failure: Exception): String? = when (failure) {
    is CancellationException -> throw failure
    is GetCredentialCancellationException -> null
    is NoCredentialException -> "Google sign-in is unavailable right now. Try again or use another sign-in method."
    is GetCredentialProviderConfigurationException, is GetCredentialUnsupportedException ->
        "Google sign-in is unavailable. Check that Google Play services is installed and up to date."
    is ApiException -> when {
        failure.code == "SESSION_NOT_FRESH" -> "Sign in again before connecting a sign-in method."
        failure.code == "SOCIAL_ACCOUNT_ALREADY_LINKED" -> "This Google account is already linked to another Kartiseret account."
        failure.code == "OAUTH_LINK_ERROR" && failure.message == "account not linked" ->
            "Sign in using your original method, then link Google in your account settings."
        else -> "Google sign-in failed. Please try again."
    }
    else -> "Google sign-in failed. Please try again."
}
