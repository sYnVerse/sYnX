package io.christran.synx.wear

import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.WearableListenerService
import java.nio.charset.StandardCharsets

/**
 * Receives `/tasks/complete` and `/tasks/refresh` messages from the paired
 * Wear OS watch even when the main phone process is stopped.
 */
class SynxWearListenerService : WearableListenerService() {
  override fun onMessageReceived(messageEvent: MessageEvent) {
    when (messageEvent.path) {
      SynxWearModule.PATH_TASKS_COMPLETE -> {
        val payload = String(messageEvent.data, StandardCharsets.UTF_8)
        WearBridgeStorage.enqueueCompletion(applicationContext, payload)
        if (SynxWearModule.shouldHandleInBackground(messageEvent.path)) {
          WearSyncBackgroundScheduler.enqueueSync(
            applicationContext,
            SynxWearModule.PATH_TASKS_COMPLETE,
          )
        }
      }
      SynxWearModule.PATH_TASKS_REFRESH -> {
        WearBridgeStorage.markRefreshRequested(applicationContext)
        if (SynxWearModule.shouldHandleInBackground(messageEvent.path)) {
          WearSyncBackgroundScheduler.enqueueSync(
            applicationContext,
            SynxWearModule.PATH_TASKS_REFRESH,
          )
        }
      }
      else -> super.onMessageReceived(messageEvent)
    }
  }
}
