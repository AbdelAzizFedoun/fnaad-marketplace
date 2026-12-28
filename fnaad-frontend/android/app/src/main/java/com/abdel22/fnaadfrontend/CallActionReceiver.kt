package com.abdel22.fnaadfrontend

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

class CallActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != CallNotificationHelper.ACTION_DECLINE_CALL) return

    val callId = intent.getIntExtra(CallNotificationHelper.EXTRA_CALL_ID, -1)
    val declineToken = intent.getStringExtra(CallNotificationHelper.EXTRA_DECLINE_TOKEN)
    val declineUrl = intent.getStringExtra(CallNotificationHelper.EXTRA_DECLINE_URL)

    // Immediately silence ringtone and dismiss notification without opening the app.
    CallNotificationHelper.cancelCallNotification(context, callId)

    if (declineToken.isNullOrBlank() || declineUrl.isNullOrBlank() || !declineUrl.startsWith("https://")) {
      Log.d("FnaadCall", "Call $callId dismissed locally (no HTTPS decline endpoint supplied)")
      return
    }

    val pendingResult = goAsync()
    Thread {
      var connection: HttpURLConnection? = null
      try {
        connection = (URL(declineUrl).openConnection() as HttpURLConnection).apply {
          requestMethod = "POST"
          connectTimeout = 5000
          readTimeout = 5000
          doOutput = true
          setRequestProperty("Content-Type", "application/json")
          setRequestProperty("Accept", "application/json")
        }
        val payload = JSONObject().put("decline_token", declineToken).toString()
        OutputStreamWriter(connection.outputStream, Charsets.UTF_8).use { writer ->
          writer.write(payload)
          writer.flush()
        }
        val code = connection.responseCode
        Log.d("FnaadCall", "Background decline for call $callId finished with HTTP $code")
      } catch (e: Exception) {
        Log.w("FnaadCall", "Background decline failed for call $callId: ${e.message}")
      } finally {
        connection?.disconnect()
        pendingResult.finish()
      }
    }.start()
  }
}
