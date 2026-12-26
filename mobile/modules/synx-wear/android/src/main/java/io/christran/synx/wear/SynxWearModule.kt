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

  private fun registerMessageListener() {
    if (isMessageListenerRegistered) return
    val context = getContext() ?: return
    if (!isPlayServicesAvailable(context)) return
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

  override fun onMessageReceived(messageEvent: MessageEvent) {
    val context = getContext()
    when (messageEvent.path) {
      PATH_TASKS_COMPLETE -> {
        val payload = String(messageEvent.data, StandardCharsets.UTF_8)
        if (hasCompleteListeners) {
          sendEvent(EVENT_WATCH_COMPLETE, mapOf("payload" to payload))
        } else if (context != null) {
          WearBridgeStorage.enqueueCompletion(context, payload)
        }
      }
      PATH_TASKS_REFRESH -> {
        if (hasRefreshListeners) {
          sendEvent(EVENT_WATCH_REFRESH, mapOf("at" to System.currentTimeMillis().toDouble()))
        } else if (context != null) {
          WearBridgeStorage.markRefreshRequested(context)
        }
      }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("SynxWear")

    Events(EVENT_WATCH_COMPLETE, EVENT_WATCH_REFRESH)

    Function("isAvailable") {
      val context = getContext() ?: return@Function false
      isPlayServicesAvailable(context)
    }

    AsyncFunction("getConnectedNodeCount") { promise: Promise ->
      val context = getContext()
      if (context == null || !isPlayServicesAvailable(context)) {
        promise.resolve(0)
        return@AsyncFunction
      }
      Wearable.getNodeClient(context).connectedNodes
        .addOnSuccessListener { nodes ->
          promise.resolve(nodes.size)
        }
        .addOnFailureListener {
          promise.resolve(0)
        }
    }

    AsyncFunction("pushTodayTasks") { payloadJson: String, promise: Promise ->
      val context = getContext()
      if (context == null || !isPlayServicesAvailable(context)) {
        promise.resolve(false)
        return@AsyncFunction
      }
      val payloadBytes = payloadJson.toByteArray(StandardCharsets.UTF_8)
      if (payloadBytes.size > MAX_PAYLOAD_BYTES) {
        promise.reject(
          "WEAR_PAYLOAD_TOO_LARGE",
          "Wear OS task payload (${payloadBytes.size} bytes) exceeds ${MAX_PAYLOAD_BYTES} byte limit.",
          null
        )
        return@AsyncFunction
      }
      val request = PutDataMapRequest.create(PATH_TASKS_TODAY).apply {
        dataMap.putString(DATA_KEY_PAYLOAD, payloadJson)
        dataMap.putLong(DATA_KEY_UPDATED_AT, System.currentTimeMillis())
      }.asPutDataRequest().setUrgent()

      Wearable.getDataClient(context).putDataItem(request)
        .addOnSuccessListener {
          promise.resolve(true)
        }
        .addOnFailureListener { err ->
          promise.reject("WEAR_PUSH_FAILED", err.message ?: "Failed to push Wear OS data", err)
        }
    }

    AsyncFunction("clearTodayTasks") { loggedOutPayloadJson: String?, promise: Promise ->
      val context = getContext()
      if (context == null || !isPlayServicesAvailable(context)) {
        promise.resolve(false)
        return@AsyncFunction
      }
      if (!loggedOutPayloadJson.isNullOrBlank()) {
        val request = PutDataMapRequest.create(PATH_TASKS_TODAY).apply {
          dataMap.putString(DATA_KEY_PAYLOAD, loggedOutPayloadJson)
          dataMap.putLong(DATA_KEY_UPDATED_AT, System.currentTimeMillis())
        }.asPutDataRequest().setUrgent()
        Wearable.getDataClient(context).putDataItem(request)
          .addOnSuccessListener { promise.resolve(true) }
          .addOnFailureListener { promise.resolve(false) }
      } else {
        val uri = Uri.Builder().scheme("wear").path(PATH_TASKS_TODAY).build()
        Wearable.getDataClient(context).deleteDataItems(uri)
          .addOnSuccessListener { promise.resolve(true) }
          .addOnFailureListener { promise.resolve(false) }
      }
    }

    AsyncFunction("drainPendingWatchCompletions") {
      val context = getContext() ?: return@AsyncFunction emptyList<String>()
      WearBridgeStorage.drainCompletions(context)
    }

    AsyncFunction("consumeRefreshRequested") {
      val context = getContext() ?: return@AsyncFunction false
      WearBridgeStorage.consumeRefreshRequested(context)
    }

    OnCreate {
      registerMessageListener()
    }

    OnActivityEntersForeground {
      registerMessageListener()
    }

    OnActivityEntersBackground {
      unregisterMessageListener()
    }

    OnDestroy {
      unregisterMessageListener()
    }

    OnStartObserving(EVENT_WATCH_COMPLETE) {
      hasCompleteListeners = true
      registerMessageListener()
    }

    OnStopObserving(EVENT_WATCH_COMPLETE) {
      hasCompleteListeners = false
    }

    OnStartObserving(EVENT_WATCH_REFRESH) {
      hasRefreshListeners = true
      registerMessageListener()
    }

    OnStopObserving(EVENT_WATCH_REFRESH) {
      hasRefreshListeners = false
    }
  }
}
