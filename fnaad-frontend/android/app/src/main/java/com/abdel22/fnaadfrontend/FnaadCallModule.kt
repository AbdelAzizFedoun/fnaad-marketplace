package com.abdel22.fnaadfrontend

import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class FnaadCallModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "FnaadCallModule"

  @ReactMethod
  fun ensureCallChannel() {
    CallNotificationHelper.ensureCallChannel(reactContext.applicationContext)
  }

  @ReactMethod
  fun dismissCallNotification(callId: Double) {
    CallNotificationHelper.cancelCallNotification(reactContext.applicationContext, callId.toInt())
  }

  @ReactMethod
  fun clearCallScreenFlags() {
    val activity = reactContext.currentActivity as? MainActivity ?: return
    activity.runOnUiThread {
      activity.clearCallWindowFlags()
    }
  }
}
