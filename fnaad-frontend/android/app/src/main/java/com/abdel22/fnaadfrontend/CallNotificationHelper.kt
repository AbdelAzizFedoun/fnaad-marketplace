package com.abdel22.fnaadfrontend

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person

object CallNotificationHelper {
  const val CHANNEL_ID = "voice_call"
  private const val CHANNEL_NAME = "Incoming Calls"
  private const val CHANNEL_DESCRIPTION = "Full-screen ringing alerts for incoming FNAAD voice calls"
  private const val RING_TIMEOUT_MS = 45_000L
  private const val GOLD_COLOR = "#D4AF37"

  const val ACTION_DECLINE_CALL = "com.abdel22.fnaadfrontend.ACTION_DECLINE_CALL"
  const val EXTRA_INCOMING_CALL = "fnaad_incoming_call"
  const val EXTRA_AUTO_ACCEPT = "fnaad_auto_accept"
  const val EXTRA_CALL_ID = "fnaad_call_id"
  const val EXTRA_CONVERSATION_ID = "fnaad_conversation_id"
  const val EXTRA_DECLINE_TOKEN = "fnaad_decline_token"
  const val EXTRA_DECLINE_URL = "fnaad_decline_url"

  private val VIBRATION_PATTERN = longArrayOf(0L, 1000L, 1000L)

  fun notificationIdForCall(callId: Int): Int {
    val safe = if (callId > 0) callId % 100000 else 1
    return 900000 + safe
  }

  fun ensureCallChannel(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    val existing = manager.getNotificationChannel(CHANNEL_ID)
    if (existing != null) return

    val soundUri = resolveRingtoneUri(context)
    val audioAttributes = AudioAttributes.Builder()
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
      .build()

    val channel = NotificationChannel(
      CHANNEL_ID,
      CHANNEL_NAME,
      NotificationManager.IMPORTANCE_HIGH
    ).apply {
      description = CHANNEL_DESCRIPTION
      enableLights(true)
      lightColor = Color.parseColor(GOLD_COLOR)
      enableVibration(true)
      vibrationPattern = VIBRATION_PATTERN
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      setBypassDnd(true)
      setSound(soundUri, audioAttributes)
    }

    manager.createNotificationChannel(channel)
  }

  private fun resolveRingtoneUri(context: Context): Uri {
    val rawResId = context.resources.getIdentifier("fnaad_ringtone", "raw", context.packageName)
    return if (rawResId != 0) {
      Uri.parse("android.resource://${context.packageName}/$rawResId")
    } else {
      android.provider.Settings.System.DEFAULT_RINGTONE_URI
    }
  }

  private fun resolveSmallIcon(context: Context): Int {
    val iconRes = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    return if (iconRes != 0) iconRes else context.applicationInfo.icon
  }

  private fun createCallActivityIntent(
    context: Context,
    callId: Int,
    conversationId: Int,
    autoAccept: Boolean
  ): Intent {
    val acceptFlag = if (autoAccept) "&autoAccept=1" else ""
    val uri = Uri.parse("fnaad://conversation/$conversationId?incomingCall=1$acceptFlag&callId=$callId")
    return Intent(Intent.ACTION_VIEW, uri, context, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or
        Intent.FLAG_ACTIVITY_CLEAR_TOP or
        Intent.FLAG_ACTIVITY_SINGLE_TOP
      putExtra(EXTRA_INCOMING_CALL, true)
      putExtra(EXTRA_AUTO_ACCEPT, autoAccept)
      putExtra(EXTRA_CALL_ID, callId)
      putExtra(EXTRA_CONVERSATION_ID, conversationId)
    }
  }

  fun showIncomingCall(
    context: Context,
    callId: Int,
    conversationId: Int,
    callerName: String,
    bodyText: String,
    declineToken: String? = null,
    declineUrl: String? = null
  ) {
    if (conversationId <= 0) {
      Log.w("FnaadCall", "Ignoring incoming call push without valid conversationId")
      return
    }

    ensureCallChannel(context)

    val notificationId = notificationIdForCall(callId)
    val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

    val fullScreenPendingIntent = PendingIntent.getActivity(
      context,
      notificationId * 10 + 1,
      createCallActivityIntent(context, callId, conversationId, autoAccept = false),
      piFlags
    )

    val answerPendingIntent = PendingIntent.getActivity(
      context,
      notificationId * 10 + 2,
      createCallActivityIntent(context, callId, conversationId, autoAccept = true),
      piFlags
    )

    val declineIntent = Intent(context, CallActionReceiver::class.java).apply {
      action = ACTION_DECLINE_CALL
      putExtra(EXTRA_CALL_ID, callId)
      putExtra(EXTRA_CONVERSATION_ID, conversationId)
      if (!declineToken.isNullOrBlank()) putExtra(EXTRA_DECLINE_TOKEN, declineToken)
      if (!declineUrl.isNullOrBlank()) putExtra(EXTRA_DECLINE_URL, declineUrl)
    }
    val declinePendingIntent = PendingIntent.getBroadcast(
      context,
      notificationId * 10 + 3,
      declineIntent,
      piFlags
    )

    val displayName = callerName.ifBlank { "FNAAD Art" }
    val callerPerson = Person.Builder()
      .setName(displayName)
      .setImportant(true)
      .build()

    val builder = NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(resolveSmallIcon(context))
      .setColor(Color.parseColor(GOLD_COLOR))
      .setContentTitle(displayName)
      .setContentText(bodyText.ifBlank { "Incoming FNAAD voice call" })
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setAutoCancel(false)
      .setTimeoutAfter(RING_TIMEOUT_MS)
      .setContentIntent(fullScreenPendingIntent)
      .setFullScreenIntent(fullScreenPendingIntent, true)
      .setStyle(
        NotificationCompat.CallStyle.forIncomingCall(
          callerPerson,
          declinePendingIntent,
          answerPendingIntent
        )
      )

    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      builder.setSound(resolveRingtoneUri(context))
      builder.setVibrate(VIBRATION_PATTERN)
    }

    val notification = builder.build().apply {
      // Loop ringtone continuously until answered, declined, cancelled, or timed out.
      flags = flags or Notification.FLAG_INSISTENT or Notification.FLAG_NO_CLEAR
    }

    try {
      NotificationManagerCompat.from(context).notify(notificationId, notification)
      Log.d("FnaadCall", "Posted incoming call notification callId=$callId convId=$conversationId")
    } catch (e: SecurityException) {
      Log.w("FnaadCall", "POST_NOTIFICATIONS permission missing: ${e.message}")
    }
  }

  fun cancelCallNotification(context: Context, callId: Int) {
    val manager = NotificationManagerCompat.from(context)
    if (callId > 0) {
      manager.cancel(notificationIdForCall(callId))
    }
  }
}
