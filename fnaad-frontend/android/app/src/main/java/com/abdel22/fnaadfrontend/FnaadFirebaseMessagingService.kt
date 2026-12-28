package com.abdel22.fnaadfrontend

import android.util.Log
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import org.json.JSONObject

class FnaadFirebaseMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val data = remoteMessage.data
    val bodyJson = parseBodyJson(data["body"])
    val type = bodyJson?.optString("type").orEmpty().ifBlank { data["type"].orEmpty() }

    when (type) {
      "voice_call" -> {
        val callId = bodyJson?.optInt("call_id", -1)
          ?.takeIf { it > 0 }
          ?: data["call_id"]?.toIntOrNull()
          ?: -1
        val conversationId = bodyJson?.optInt("conversation_id", -1)
          ?.takeIf { it > 0 }
          ?: data["conversation_id"]?.toIntOrNull()
          ?: -1

        if (conversationId > 0) {
          val callerName = bodyJson?.optString("caller_name").orEmpty()
            .ifBlank { remoteMessage.notification?.title ?: data["title"].orEmpty() }
          val bodyText = remoteMessage.notification?.body
            ?: data["message"].orEmpty()
          val declineToken = bodyJson?.optString("decline_token").orEmpty()
            .ifBlank { data["decline_token"].orEmpty() }
            .ifBlank { null }
          val declineUrl = bodyJson?.optString("decline_url").orEmpty()
            .ifBlank { data["decline_url"].orEmpty() }
            .ifBlank { null }

          CallNotificationHelper.showIncomingCall(
            context = applicationContext,
            callId = callId,
            conversationId = conversationId,
            callerName = callerName,
            bodyText = bodyText,
            declineToken = declineToken,
            declineUrl = declineUrl
          )
          return
        }
      }

      "voice_call_cancelled", "voice_call_ended" -> {
        val callId = bodyJson?.optInt("call_id", -1)
          ?.takeIf { it > 0 }
          ?: data["call_id"]?.toIntOrNull()
          ?: -1
        CallNotificationHelper.cancelCallNotification(applicationContext, callId)
        // Silent cancel — do not show an extra banner.
        return
      }

      "voice_call_missed" -> {
        val callId = bodyJson?.optInt("call_id", -1)
          ?.takeIf { it > 0 }
          ?: data["call_id"]?.toIntOrNull()
          ?: -1
        CallNotificationHelper.cancelCallNotification(applicationContext, callId)
        // Forward missed-call notification to Expo so the user sees it.
      }
    }

    super.onMessageReceived(remoteMessage)
  }

  private fun parseBodyJson(raw: String?): JSONObject? {
    if (raw.isNullOrBlank()) return null
    return try {
      JSONObject(raw)
    } catch (e: Exception) {
      Log.w("FnaadCall", "Unable to parse notification body JSON: ${e.message}")
      null
    }
  }
}
