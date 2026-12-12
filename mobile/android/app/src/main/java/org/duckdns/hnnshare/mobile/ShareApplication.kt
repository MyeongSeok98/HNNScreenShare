package org.duckdns.hnnshare.mobile

import android.app.Application
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class ShareApplication : Application() {
    internal val session by lazy { ShareSession(this) }
}

class StopShareReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as ShareApplication
        app.session.stopCapture(intent.getIntExtra(CAPTURE_ID, 0))
    }

    internal companion object {
        const val CAPTURE_ID = "captureId"
    }
}
