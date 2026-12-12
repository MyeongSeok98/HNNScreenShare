package org.duckdns.hnnshare.mobile

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.pm.PackageManager
import android.graphics.Color
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.edit
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.isVisible
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val session get() = (application as ShareApplication).session
    private lateinit var joinForm: View
    private lateinit var invite: EditText
    private lateinit var nickname: EditText
    private lateinit var joinButton: Button
    private lateinit var roomTitle: TextView
    private lateinit var status: TextView
    private lateinit var shareHint: TextView
    private lateinit var shareButton: Button
    private lateinit var leaveButton: Button

    private val projectionPermission = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        session.receiveConsent(result.data.takeIf { result.resultCode == RESULT_OK })
    }
    private val notificationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        showProjectionPicker()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        setContentView(R.layout.activity_main)
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(R.id.screen)) { view, insets ->
            val padding = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime(),
            )
            view.setPadding(padding.left, padding.top, padding.right, padding.bottom)
            insets
        }

        joinForm = findViewById(R.id.join_form)
        invite = findViewById(R.id.invite)
        nickname = findViewById(R.id.nickname)
        joinButton = findViewById(R.id.join)
        roomTitle = findViewById(R.id.room_title)
        status = findViewById(R.id.status)
        shareHint = findViewById(R.id.share_hint)
        shareButton = findViewById(R.id.share)
        leaveButton = findViewById(R.id.leave)

        joinButton.setOnClickListener { joinRoom() }
        nickname.setOnEditorActionListener { _, action, _ ->
            if (action != EditorInfo.IME_ACTION_DONE) return@setOnEditorActionListener false
            joinRoom()
            true
        }
        shareButton.setOnClickListener {
            when (session.state.value.phase) {
                SharePhase.Ready -> requestProjection()
                SharePhase.Starting, SharePhase.Sharing -> session.stopCapture()
                else -> Unit
            }
        }
        leaveButton.setOnClickListener { session.leave() }

        render(session.state.value)
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                session.state.collect(::render)
            }
        }
    }

    override fun onDestroy() {
        if (isFinishing) {
            session.receiveConsent(null)
            session.leave()
        }
        super.onDestroy()
    }

    private fun joinRoom() {
        getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(joinButton.windowToken, 0)
        session.join(invite.text.toString(), nickname.text.toString())
    }

    private fun requestProjection() {
        if (!session.requestConsent()) return
        val preferences = getPreferences(MODE_PRIVATE)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
            !preferences.getBoolean(ASKED_FOR_NOTIFICATIONS, false)
        ) {
            preferences.edit { putBoolean(ASKED_FOR_NOTIFICATIONS, true) }
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            showProjectionPicker()
        }
    }

    private fun showProjectionPicker() {
        if (session.state.value.phase != SharePhase.AwaitingConsent) {
            session.receiveConsent(null)
            return
        }
        val manager = getSystemService(MediaProjectionManager::class.java)
        if (manager == null) {
            session.receiveConsent(null, R.string.capture_failed)
            return
        }
        try {
            projectionPermission.launch(manager.createScreenCaptureIntent())
        } catch (_: ActivityNotFoundException) {
            session.receiveConsent(null, R.string.capture_failed)
        }
    }

    private fun render(state: ShareState) {
        val phase = state.phase
        val joined = state.title != null
        val editing = phase == SharePhase.Disconnected
        joinForm.isVisible = !joined
        invite.isEnabled = editing
        nickname.isEnabled = editing
        joinButton.isEnabled = editing
        roomTitle.isVisible = joined
        roomTitle.text = state.title

        val statusText = state.message ?: when (phase) {
            SharePhase.Disconnected -> null
            SharePhase.Joining -> R.string.joining
            SharePhase.Ready -> R.string.room_ready
            SharePhase.AwaitingConsent -> R.string.awaiting_consent
            SharePhase.Starting -> R.string.starting_share
            SharePhase.Sharing -> R.string.sharing
            SharePhase.Stopping -> R.string.stopping_share
            SharePhase.Leaving -> R.string.leaving
        }
        status.isVisible = statusText != null
        status.text = statusText?.let(::getString)

        shareHint.isVisible = phase == SharePhase.Ready || phase == SharePhase.Sharing
        shareHint.setText(if (phase == SharePhase.Sharing) R.string.background_hint else R.string.picker_hint)
        shareButton.isVisible = joined
        shareButton.isEnabled = phase == SharePhase.Ready || phase == SharePhase.Starting || phase == SharePhase.Sharing
        shareButton.setText(if (phase == SharePhase.Starting || phase == SharePhase.Sharing) R.string.stop_share else R.string.start_share)
        leaveButton.isVisible = joined || phase == SharePhase.Joining
        leaveButton.isEnabled = phase != SharePhase.Leaving
        leaveButton.setText(if (phase == SharePhase.Joining) R.string.cancel_join else R.string.leave_room)
    }

    private companion object {
        const val ASKED_FOR_NOTIFICATIONS = "askedForNotifications"
    }
}
