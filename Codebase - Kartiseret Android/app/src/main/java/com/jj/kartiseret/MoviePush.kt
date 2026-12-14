package com.jj.kartiseret

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.net.toUri
import android.os.Build
import com.google.android.gms.tasks.Task
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

@Serializable internal data class PushRegistration(val token: String, val environment: String = "android")
@Serializable internal data class PushToken(val token: String)
@Serializable internal data class PushRegistrationStatus(val registered: Boolean)
@Serializable private data class LocalPushOwner(val account: String, val token: String, val sessionHash: String)

internal object MoviePush {
    private val json = Json { encodeDefaults = true }
    val configured: Boolean
        get() = BuildConfig.FLAVOR != "fixture" && listOf(
            BuildConfig.FCM_APP_ID, BuildConfig.FCM_API_KEY, BuildConfig.FCM_PROJECT_ID, BuildConfig.FCM_SENDER_ID
        ).all(String::isNotBlank)
    private val lock = Mutex()
    private fun storage(context: Context) = SessionStore(context, "android_push")
    private fun owner(context: Context) = storage(context).read()?.let {
        runCatching { Json.decodeFromString<LocalPushOwner>(it) }.getOrNull()
    }

    fun enabled(context: Context, user: String) = accepts(context, user)

    fun tokenForSession(context: Context, session: String?): String? {
        if (session == null) return null
        return owner(context)?.takeIf { it.sessionHash == ticketSessionHash(session) }?.token
    }

    suspend fun unregisterPrevious(api: KartiseretApi, session: String, user: String, token: String) =
        lock.withLock { unregister(api, session, user, token) }
    fun accepts(context: Context, user: String): Boolean {
        val registration = owner(context) ?: return false
        val session = SessionStore(context).read() ?: return false
        return registration.account == user && registration.sessionHash == ticketSessionHash(session)
    }

    fun updateSession(context: Context, previous: String, next: String) {
        val registration = owner(context) ?: return
        if (registration.sessionHash == ticketSessionHash(previous)) {
            storage(context).save(Json.encodeToString(registration.copy(sessionHash = ticketSessionHash(next))))
        }
    }

    suspend fun refreshToken(context: Context, newToken: String) {
        val registration = owner(context) ?: return
        val session = SessionStore(context).read() ?: return
        if (registration.sessionHash != ticketSessionHash(session) || newToken == registration.token) return
        register(context, KartiseretApi(), session, registration.account, newToken)
    }

    private fun messaging(context: Context): FirebaseMessaging {
        check(configured) { "This build has no Firebase configuration." }
        if (FirebaseApp.getApps(context).none { it.name == FirebaseApp.DEFAULT_APP_NAME }) {
            FirebaseApp.initializeApp(context, FirebaseOptions.Builder()
                .setApplicationId(BuildConfig.FCM_APP_ID)
                .setApiKey(BuildConfig.FCM_API_KEY)
                .setProjectId(BuildConfig.FCM_PROJECT_ID)
                .setGcmSenderId(BuildConfig.FCM_SENDER_ID).build())
        }
        return FirebaseMessaging.getInstance()
    }

    suspend fun register(
        context: Context, api: KartiseretApi, session: String, user: String, refreshedToken: String? = null
    ) = lock.withLock {
        check(SessionStore(context).read() == session) { "Your account changed." }
        val old = owner(context)
        if (refreshedToken != null && (old?.account != user || old.sessionHash != ticketSessionHash(session))) return@withLock
        val next = refreshedToken ?: messaging(context).token.awaitResult()
        check(SessionStore(context).read() == session) { "Your account changed." }
        if (old?.account == user && old.token != next) unregister(api, session, user, old.token)
        // The API requires an explicit transport even when it is the Android default.
        val body = json.encodeToString(PushRegistration.serializer(), PushRegistration(next))
        api.privateData("/api/v1/push/devices/register", session, user, PushRegistrationStatus.serializer(), "POST", body)
        if (SessionStore(context).read() != session) {
            unregister(api, session, user, next)
            return@withLock
        }
        storage(context).save(Json.encodeToString(LocalPushOwner(user, next, ticketSessionHash(session))))
    }

    suspend fun disable(context: Context, api: KartiseretApi, session: String?, user: String?) = lock.withLock {
        val old = owner(context)
        if (session == null || SessionStore(context).read() != session) return@withLock
        if (old != null && old.account == user) unregister(api, session, user, old.token)
        if (SessionStore(context).read() == session) clear(context)
    }

    fun clear(context: Context) {
        storage(context).clear()
        context.getSystemService(NotificationManager::class.java).cancelAll()
    }

    private suspend fun unregister(api: KartiseretApi, session: String, user: String, token: String) {
        api.privateData("/api/v1/push/devices/current", session, user, PushRegistrationStatus.serializer(),
            "DELETE", Json.encodeToString(PushToken(token)))
    }
}

private suspend fun <T> Task<T>.awaitResult(): T = suspendCancellableCoroutine { continuation ->
    addOnCompleteListener { task ->
        if (task.isCanceled) continuation.cancel()
        else if (task.isSuccessful) continuation.resume(task.result)
        else continuation.resumeWithException(task.exception ?: IllegalStateException("Firebase registration failed."))
    }
}

class MoviePushService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        // The service callback is already on a worker thread. A later app launch
        // reconciles the registration if the network is unavailable here.
        kotlinx.coroutines.runBlocking {
            kotlinx.coroutines.withTimeoutOrNull(12_000) {
                try {
                    MoviePush.refreshToken(applicationContext, token)
                } catch (cancelled: kotlinx.coroutines.CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    // Preserve the last successful registration for the retry.
                }
            }
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val user = message.data["accountId"] ?: return
        if (!MoviePush.accepts(this, user)) return
        val rawUrl = message.data["url"] ?: return
        val url = runCatching { java.net.URI(rawUrl) }.getOrNull() ?: return
        if (parseIncomingLink(url, "Jerusalem") == null) return
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel("movie_alerts", "Movie alerts", NotificationManager.IMPORTANCE_DEFAULT))
        val intent = Intent(this, MainActivity::class.java).setAction(Intent.ACTION_VIEW)
            .setData(rawUrl.toUri()).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val pending = PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val notification = Notification.Builder(this, "movie_alerts")
            .setSmallIcon(R.drawable.ic_kartiseret)
            .setContentTitle(message.data["title"] ?: "Kartiseret")
            .setContentText(message.data["body"] ?: "")
            .setStyle(Notification.BigTextStyle().bigText(message.data["body"] ?: ""))
            .setContentIntent(pending).setAutoCancel(true)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .build()
        manager.notify(rawUrl.hashCode(), notification)
    }
}
