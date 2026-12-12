package org.duckdns.hnnshare.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.annotation.StringRes
import io.livekit.android.AudioOptions
import io.livekit.android.ConnectOptions
import io.livekit.android.LiveKit
import io.livekit.android.LiveKitOverrides
import io.livekit.android.audio.NoAudioHandler
import io.livekit.android.events.RoomEvent
import io.livekit.android.events.collect
import io.livekit.android.room.Room
import io.livekit.android.room.participant.VideoTrackPublishOptions
import io.livekit.android.room.track.LocalScreencastVideoTrack
import io.livekit.android.room.track.Track
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import livekit.org.webrtc.ScreenCapturerAndroid

internal enum class SharePhase {
    Disconnected, Joining, Ready, AwaitingConsent, Starting, Sharing, Stopping, Leaving,
}

internal data class ShareState(
    val phase: SharePhase = SharePhase.Disconnected,
    val title: String? = null,
    @get:StringRes val message: Int? = null,
)

// The application owns the session while the Activity is in the background or recreated.
// State transitions and capture ownership stay on the main thread.
internal class ShareSession(private val context: Context) {
    private val api = RoomApi()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val mutableState = MutableStateFlow(ShareState())
    val state = mutableState.asStateFlow()

    private var room: Room? = null
    private var roomEvents: Job? = null
    private var operation: Job? = null
    private var capture: Capture? = null
    private var nextCaptureId = 0
    private var pendingConsentId: Int? = null
    private var captureId = 0

    fun join(invite: String, nickname: String) {
        if (state.value.phase != SharePhase.Disconnected) return
        val code = parseRoomCode(invite)
        val name = nickname.trim()
        if (code == null || name.isEmpty() || name.length > 24) {
            update(SharePhase.Disconnected, if (code == null) R.string.invalid_invite else R.string.invalid_name)
            return
        }
        update(SharePhase.Joining)
        operation = scope.launch {
            try {
                val credentials = api.join(code, name)
                val nextRoom = LiveKit.create(
                    context,
                    overrides = LiveKitOverrides(
                        okHttpClient = api.client,
                        audioOptions = AudioOptions(
                            audioHandler = NoAudioHandler(),
                            disableCommunicationModeWorkaround = true,
                            disableAudioPrewarming = true,
                        ),
                    ),
                )
                room = nextRoom
                roomEvents = scope.launch(start = CoroutineStart.UNDISPATCHED) {
                    nextRoom.events.collect { event ->
                        if (room !== nextRoom) return@collect
                        when (event) {
                            is RoomEvent.Disconnected, is RoomEvent.Reconnecting -> leave(R.string.room_disconnected)
                            is RoomEvent.TrackUnpublished -> {
                                val track = capture?.track
                                if (nextRoom.state == Room.State.CONNECTED && track != null &&
                                    event.participant === nextRoom.localParticipant && event.publication.track === track
                                ) {
                                    stopCapture(captureId)
                                }
                            }
                            else -> Unit
                        }
                    }
                }
                withTimeout(20_000) {
                    nextRoom.connect(credentials.url, credentials.token, ConnectOptions(autoSubscribe = false))
                }
                if (state.value.phase == SharePhase.Joining) {
                    mutableState.value = ShareState(SharePhase.Ready, credentials.title)
                }
            } catch (e: TimeoutCancellationException) {
                leave(R.string.join_failed)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                leave((e as? JoinException)?.messageRes ?: R.string.join_failed)
            }
        }
    }

    fun requestConsent(): Boolean {
        if (state.value.phase != SharePhase.Ready || pendingConsentId != null) return false
        pendingConsentId = ++nextCaptureId
        update(SharePhase.AwaitingConsent)
        return true
    }

    fun receiveConsent(data: Intent?, @StringRes denialMessage: Int = R.string.capture_denied) {
        val id = pendingConsentId ?: return
        pendingConsentId = null
        val currentRoom = room ?: return
        if (state.value.phase != SharePhase.AwaitingConsent) return
        if (data == null) {
            update(SharePhase.Ready, denialMessage)
            return
        }

        captureId = id
        update(SharePhase.Starting)
        operation = scope.launch {
            try {
                withTimeout(20_000) {
                    val participant = currentRoom.localParticipant
                    val stopped = CompletableDeferred<Unit>()
                    val track = participant.createScreencastTrack(
                        mediaProjectionPermissionResultData = data,
                        onStop = { projectionStopped(id, stopped) },
                    )
                    val currentCapture = Capture(track, stopped)
                    capture = currentCapture
                    track.startForegroundService(notificationId = null, notification = sharingNotification(id))
                    track.startCapture()
                    currentCapture.published = participant.publishVideoTrack(
                        track,
                        VideoTrackPublishOptions(
                            base = currentRoom.screenShareTrackPublishDefaults,
                            source = Track.Source.SCREEN_SHARE,
                        ),
                    )
                    check(currentCapture.published)
                }
                if (state.value.phase == SharePhase.Starting) update(SharePhase.Sharing)
            } catch (e: TimeoutCancellationException) {
                finishCapture(id, R.string.capture_failed)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                finishCapture(id, R.string.capture_failed)
            }
        }
    }

    fun stopCapture(id: Int = captureId) = finishCapture(id, R.string.capture_stopped)

    private fun projectionStopped(id: Int, stopped: CompletableDeferred<Unit>) {
        // LiveKit stops the capturer on this same handler after invoking our callback.
        // Queue app cleanup after that stop to avoid competing for the capturer's lock.
        val handler = Handler(Looper.myLooper() ?: Looper.getMainLooper())
        handler.post {
            stopped.complete(Unit)
            scope.launch { stopCapture(id) }
        }
    }

    private fun finishCapture(id: Int, @StringRes message: Int) {
        val phase = state.value.phase
        if (id == 0 || id != captureId || (phase != SharePhase.Starting && phase != SharePhase.Sharing)) return
        update(SharePhase.Stopping)
        val previous = operation
        operation = scope.launch {
            previous?.cancelAndJoin()
            releaseTrack()
            if (state.value.phase == SharePhase.Stopping) update(SharePhase.Ready, message)
        }
    }

    fun leave(@StringRes message: Int = R.string.room_left) {
        val phase = state.value.phase
        if (phase == SharePhase.Disconnected || phase == SharePhase.Leaving) return
        update(SharePhase.Leaving)
        val previous = operation
        operation = scope.launch {
            previous?.cancelAndJoin()
            roomEvents?.cancel()
            roomEvents = null
            releaseTrack()
            val previousRoom = room
            room = null
            runCatching { previousRoom?.release() }
            mutableState.value = ShareState(message = message)
        }
    }

    private suspend fun releaseTrack() {
        captureId = 0
        val previous = capture ?: return
        capture = null
        val currentRoom = room ?: return
        // The SDK disposes registered tracks during a terminal room disconnect.
        if (previous.published && currentRoom.state == Room.State.DISCONNECTED) return
        withContext(NonCancellable) {
            val track = previous.track
            runCatching { currentRoom.localParticipant.unpublishTrack(track, stopOnUnpublish = false) }
            // Ending the projection routes app and system stop through the same capture handler.
            val projection = (track.capturer as? ScreenCapturerAndroid)?.mediaProjection
            if (projection != null && !previous.stopped.isCompleted) {
                runCatching { projection.stop() }
                withTimeoutOrNull(2_000) { previous.stopped.await() }
            }
            if (!previous.stopped.isCompleted) runCatching { track.stop() }
            runCatching { track.dispose() }
        }
    }

    private fun update(phase: SharePhase, @StringRes message: Int? = null) {
        mutableState.value = state.value.copy(phase = phase, message = message)
    }

    private fun sharingNotification(id: Int): Notification {
        val manager = checkNotNull(context.getSystemService(NotificationManager::class.java))
        manager.createNotificationChannel(NotificationChannel(
            SHARE_CHANNEL,
            context.getString(R.string.notification_channel),
            NotificationManager.IMPORTANCE_LOW,
        ))
        val openApp = PendingIntent.getActivity(
            context, 0,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val stop = PendingIntent.getBroadcast(
            context, id,
            Intent(context, StopShareReceiver::class.java).putExtra(StopShareReceiver.CAPTURE_ID, id),
            PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(context, SHARE_CHANNEL)
            .setSmallIcon(R.drawable.ic_share)
            .setContentTitle(context.getString(R.string.sharing))
            .setContentText(context.getString(R.string.notification_text))
            .setContentIntent(openApp)
            .setOngoing(true)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .addAction(Notification.Action.Builder(
                Icon.createWithResource(context, R.drawable.ic_share),
                context.getString(R.string.stop_share),
                stop,
            ).build())
            .apply {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
                }
            }
            .build()
    }

    private companion object {
        const val SHARE_CHANNEL = "screen_share"
    }

    private class Capture(
        val track: LocalScreencastVideoTrack,
        val stopped: CompletableDeferred<Unit>,
        var published: Boolean = false,
    )
}
