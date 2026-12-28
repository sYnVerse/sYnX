package io.christran.synx.wear

import android.content.Context
import android.net.Uri
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.wearable.MessageClient
import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.PutDataMapRequest
import com.google.android.gms.wearable.Wearable
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.nio.charset.StandardCharsets

private const val EVENT_WATCH_COMPLETE = "onWatchComplete"
private const val EVENT_WATCH_REFRESH = "onWatchRefresh"
private const val DATA_KEY_PAYLOAD = "payload"
private const val DATA_KEY_UPDATED_AT = "updatedAt"
private const val MAX_PAYLOAD_BYTES = 95_000

class SynxWearModule : Module(), MessageClient.OnMessageReceivedListener {
  companion object {
    const val PATH_TASKS_TODAY = "/tasks/today"
    const val PATH_TASKS_COMPLETE = "/tasks/complete"
    const val PATH_TASKS_REFRESH = "/tasks/refresh"

    @Volatile
    var isAppInForeground: Boolean = false
      internal set

    @Volatile
    var hasLiveCompleteListener: Boolean = false
      internal set

    @Volatile
    var hasLiveRefreshListener: Boolean = false
      internal set

    /**
     * Returns true when `SynxWearListenerService` should trigger immediate
     * background sync rather than letting a live foreground listener handle it.
     */
    fun shouldHandleInBackground(path: String): Boolean {
      if (!isAppInForeground) return true
      return when (path) {
        PATH_TASKS_COMPLETE -> !hasLiveCompleteListener
        PATH_TASKS_REFRESH -> !hasLiveRefreshListener
        else -> false
      }
    }
  }

  @Volatile
  private var hasCompleteListeners = false

  @Volatile
  private var hasRefreshListeners = false

  private var isMessageListenerRegistered = false

  private fun getContext(): Context? = appContext.reactContext?.applicationContext

  private fun isPlayServicesAvailable(context: Context): Boolean {
    return try {
      GoogleApiAvailability.getInstance()
        .isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS
    } catch (_: Exception) {
      false
    }
  }

  private fun availableContext(): Context? {
    val context = getContext() ?: return null
    return if (isPlayServicesAvailable(context)) context else null
  }

  private fun registerMessageListener() {
    if (isMessageListenerRegistered) return
    val context = availableContext() ?: return
    try {
      Wearable.getMessageClient(context).addListener(this)
      isMessageListenerRegistered = true
    } catch (_: Exception) {
      isMessageListenerRegistered = false
    }
  }

  private fun unregisterMessageListener() {
    if (!isMessageListenerRegistered) return
    val context = getContext()
    isMessageListenerRegistered = false
    if (context == null) return
    try {
      Wearable.getMessageClient(context).removeListener(this)
    } catch (_: Exception) {
      // Ignore cleanup failures
    }
  }

  private fun buildTodayRequest(payloadJson: String) =
    PutDataMapRequest.create(PATH_TASKS_TODAY).apply {
      dataMap.putString(DATA_KEY_PAYLOAD, payloadJson)
      dataMap.putLong(DATA_KEY_UPDATED_AT, System.currentTimeMillis())
    }.asPutDataRequest().setUrgent()

  private fun handleGetConnectedNodeCount(promise: Promise) {
    val context = availableContext() ?: run {
      promise.resolve(0)
      return
    }
    Wearable.getNodeClient(context).connectedNodes
      .addOnSuccessListener { nodes -> promise.resolve(nodes.size) }
      .addOnFailureListener { promise.resolve(0) }
  }

  private fun handlePushTodayTasks(payloadJson: String, promise: Promise) {
    val context = availableContext() ?: run {
      promise.resolve(false)
      return
    }
    val payloadBytes = payloadJson.toByteArray(StandardCharsets.UTF_8)
    if (payloadBytes.size > MAX_PAYLOAD_BYTES) {
      promise.reject(
        "WEAR_PAYLOAD_TOO_LARGE",
        "Wear OS task payload (${payloadBytes.size} bytes) exceeds ${MAX_PAYLOAD_BYTES} byte limit.",
        null
      )
      return
    }
    Wearable.getDataClient(context).putDataItem(buildTodayRequest(payloadJson))
      .addOnSuccessListener { promise.resolve(true) }
      .addOnFailureListener { err ->
        promise.reject("WEAR_PUSH_FAILED", err.message ?: "Failed to push Wear OS data", err)
      }
  }

  private fun handleClearTodayTasks(loggedOutPayloadJson: String?, promise: Promise) {
    val context = availableContext() ?: run {
      promise.resolve(false)
      return
    }
    if (!loggedOutPayloadJson.isNullOrBlank()) {
      Wearable.getDataClient(context).putDataItem(buildTodayRequest(loggedOutPayloadJson))
        .addOnSuccessListener { promise.resolve(true) }
        .addOnFailureListener { promise.resolve(false) }
      return
    }
    val uri = Uri.Builder().scheme("wear").path(PATH_TASKS_TODAY).build()
    Wearable.getDataClient(context).deleteDataItems(uri)
      .addOnSuccessListener { promise.resolve(true) }
      .addOnFailureListener { promise.resolve(false) }
  }

  override fun onMessageReceived(messageEvent: MessageEvent) {
    val context = getContext()
    when (messageEvent.path) {
      PATH_TASKS_COMPLETE -> {
        val payload = String(messageEvent.data, StandardCharsets.UTF_8)
        if (hasCompleteListeners) {
          sendEvent(EVENT_WATCH_COMPLETE, mapOf("payload" to payload))
        } else if (context != null) {
          WearBridgeStorage.enqueueCompletion(context, payload)
          if (!isAppInForeground) {
            WearSyncBackgroundScheduler.enqueueSync(context, PATH_TASKS_COMPLETE)
          }
        }
      }
      PATH_TASKS_REFRESH -> {
        if (hasRefreshListeners) {
          sendEvent(EVENT_WATCH_REFRESH, mapOf("at" to System.currentTimeMillis().toDouble()))
        } else if (context != null) {
          WearBridgeStorage.markRefreshRequested(context)
          if (!isAppInForeground) {
            WearSyncBackgroundScheduler.enqueueSync(context, PATH_TASKS_REFRESH)
          }
        }
      }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("SynxWear")
    Events(EVENT_WATCH_COMPLETE, EVENT_WATCH_REFRESH)

    Function("isAvailable") { availableContext() != null }
    AsyncFunction("getConnectedNodeCount") { promise: Promise ->
      handleGetConnectedNodeCount(promise)
    }
    AsyncFunction("pushTodayTasks") { payloadJson: String, promise: Promise ->
      handlePushTodayTasks(payloadJson, promise)
    }
    AsyncFunction("clearTodayTasks") { loggedOutPayloadJson: String?, promise: Promise ->
      handleClearTodayTasks(loggedOutPayloadJson, promise)
    }
    AsyncFunction("drainPendingWatchCompletions") {
      getContext()?.let { WearBridgeStorage.drainCompletions(it) } ?: emptyList<String>()
    }
    AsyncFunction("consumeRefreshRequested") {
      getContext()?.let { WearBridgeStorage.consumeRefreshRequested(it) } ?: false
    }

    OnCreate { registerMessageListener() }
    OnActivityEntersForeground {
      isAppInForeground = true
      registerMessageListener()
    }
    OnActivityEntersBackground {
      isAppInForeground = false
      unregisterMessageListener()
    }
    OnDestroy {
      isAppInForeground = false
      hasLiveCompleteListener = false
      hasLiveRefreshListener = false
      unregisterMessageListener()
    }
    OnStartObserving(EVENT_WATCH_COMPLETE) {
      hasCompleteListeners = true
      hasLiveCompleteListener = true
      registerMessageListener()
    }
    OnStopObserving(EVENT_WATCH_COMPLETE) {
      hasCompleteListeners = false
      hasLiveCompleteListener = false
    }
    OnStartObserving(EVENT_WATCH_REFRESH) {
      hasRefreshListeners = true
      hasLiveRefreshListener = true
      registerMessageListener()
    }
    OnStopObserving(EVENT_WATCH_REFRESH) {
      hasRefreshListeners = false
      hasLiveRefreshListener = false
    }
  }
}
