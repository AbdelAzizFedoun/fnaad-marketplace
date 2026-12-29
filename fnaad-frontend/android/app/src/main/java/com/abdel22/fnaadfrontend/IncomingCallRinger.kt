package com.abdel22.fnaadfrontend

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.util.Log

/**
 * Plays a continuous looping ringtone and vibration pattern while an incoming call rings,
 * respecting the device ringer mode and auto-stopping after the call timeout.
 */
object IncomingCallRinger {
  private const val TAG = "FnaadCallRinger"
  private const val RING_TIMEOUT_MS = 45_000L
  private val VIBRATION_PATTERN = longArrayOf(0L, 1000L, 1000L)

  private val mainHandler = Handler(Looper.getMainLooper())
  private var mediaPlayer: MediaPlayer? = null
  private var vibrator: Vibrator? = null
  private var timeoutRunnable: Runnable? = null

  @Synchronized
  fun start(context: Context) {
    stop()
    val appContext = context.applicationContext
    val audioManager = appContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    val ringerMode = audioManager?.ringerMode ?: AudioManager.RINGER_MODE_NORMAL

    if (ringerMode == AudioManager.RINGER_MODE_SILENT) {
      Log.d(TAG, "Device is in silent mode; skipping ringtone and vibration.")
      return
    }

    startVibration(appContext)
    if (ringerMode == AudioManager.RINGER_MODE_NORMAL) {
      startRingtone(appContext)
    }

    val stopTask = Runnable { stop() }
    timeoutRunnable = stopTask
    mainHandler.postDelayed(stopTask, RING_TIMEOUT_MS)
  }

  private fun startRingtone(context: Context) {
    try {
      val rawResId = context.resources.getIdentifier("fnaad_ringtone", "raw", context.packageName)
      val soundUri = if (rawResId != 0) {
        Uri.parse("android.resource://${context.packageName}/$rawResId")
      } else {
        Settings.System.DEFAULT_RINGTONE_URI
      }

      val player = MediaPlayer().apply {
        setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        )
        setDataSource(context, soundUri)
        isLooping = true
        prepare()
        start()
      }
      mediaPlayer = player
    } catch (e: Exception) {
      Log.w(TAG, "Unable to play ringtone: ${e.message}")
      mediaPlayer?.release()
      mediaPlayer = null
    }
  }

  private fun startVibration(context: Context) {
    try {
      val vib = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val manager = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
        manager?.defaultVibrator
      } else {
        @Suppress("DEPRECATION")
        context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
      } ?: return

      if (!vib.hasVibrator()) return
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        vib.vibrate(VibrationEffect.createWaveform(VIBRATION_PATTERN, 0))
      } else {
        @Suppress("DEPRECATION")
        vib.vibrate(VIBRATION_PATTERN, 0)
      }
      vibrator = vib
    } catch (e: Exception) {
      Log.w(TAG, "Unable to vibrate: ${e.message}")
    }
  }

  @Synchronized
  fun stop() {
    timeoutRunnable?.let { mainHandler.removeCallbacks(it) }
    timeoutRunnable = null

    try {
      mediaPlayer?.let { player ->
        if (player.isPlaying) player.stop()
        player.release()
      }
    } catch (e: Exception) {
      Log.w(TAG, "Error stopping ringtone: ${e.message}")
    } finally {
      mediaPlayer = null
    }

    try {
      vibrator?.cancel()
    } catch (e: Exception) {
      Log.w(TAG, "Error stopping vibration: ${e.message}")
    } finally {
      vibrator = null
    }
  }
}
