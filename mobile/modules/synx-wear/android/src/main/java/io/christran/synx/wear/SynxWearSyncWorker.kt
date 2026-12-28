package io.christran.synx.wear

import android.content.Context
import android.util.Log
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

/**
 * WorkManager worker that runs the registered `SynxWearBackgroundSync` headless
 * JS task via `HeadlessJsTaskContext` without calling `startService()` from the
 * background (safe under Android 12+ background execution restrictions).
 */
class SynxWearSyncWorker(
  context: Context,
  params: WorkerParameters,
) : CoroutineWorker(context, params) {
  companion object {
    private const val TAG = "SynxWearSyncWorker"
    private const val TASK_TIMEOUT_MS = 25_000L
  }

  override suspend fun doWork(): Result {
    val app = applicationContext as? ReactApplication
    if (app == null) {
      Log.w(TAG, "Application does not implement ReactApplication; leaving queue for next foreground sync")
      return Result.failure()
    }

    val reasonPath = inputData.getString(WearSyncBackgroundScheduler.KEY_REASON_PATH) ?: ""
    return try {
      val completed = withTimeoutOrNull(TASK_TIMEOUT_MS + 5_000L) {
        runHeadlessTask(app, reasonPath)
      } ?: false
      if (completed) {
        Result.success()
      } else {
        Log.w(TAG, "Wear background sync timed out; any undrained items stay in WearBridgeStorage")
        Result.failure()
      }
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      Log.w(TAG, "Wear background sync failed; any undrained items stay in WearBridgeStorage", e)
      Result.failure()
    }
  }

  private suspend fun runHeadlessTask(app: ReactApplication, reasonPath: String): Boolean {
    val reactContext = ensureReactContext(app) ?: return false
    return withContext(Dispatchers.Main) {
      suspendCancellableCoroutine { cont ->
        val headlessContext = HeadlessJsTaskContext.getInstance(reactContext)
        var taskId = -1
        val listener = object : HeadlessJsTaskEventListener {
          override fun onHeadlessJsTaskStart(startedId: Int) = Unit

          override fun onHeadlessJsTaskFinish(finishedId: Int) {
            if (finishedId == taskId) {
              headlessContext.removeTaskEventListener(this)
              if (cont.isActive) cont.resume(true)
            }
          }
        }

        cont.invokeOnCancellation {
          headlessContext.removeTaskEventListener(listener)
        }

        val data = Arguments.createMap().apply {
          putString(WearSyncBackgroundScheduler.KEY_REASON_PATH, reasonPath)
        }
        // Allow running even if the user opens the app while this worker is starting;
        // wearSync deduplicates opIds and serializes drains.
        val config = HeadlessJsTaskConfig(
          WearSyncBackgroundScheduler.HEADLESS_TASK_NAME,
          data,
          TASK_TIMEOUT_MS,
          true,
        )

        headlessContext.addTaskEventListener(listener)
        try {
          taskId = headlessContext.startTask(config)
        } catch (e: Exception) {
          headlessContext.removeTaskEventListener(listener)
          Log.w(TAG, "Failed to start headless task", e)
          if (cont.isActive) cont.resume(false)
        }
      }
    }
  }

  private suspend fun ensureReactContext(app: ReactApplication): ReactContext? =
    withContext(Dispatchers.Main) {
      val host = app.reactHost
      if (host != null) {
        ensureBridgelessReactContext(host)
      } else {
        ensureLegacyReactContext(app)
      }
    }

  private suspend fun ensureBridgelessReactContext(reactHost: ReactHost): ReactContext? {
    reactHost.currentReactContext?.let { return it }
    return suspendCancellableCoroutine { cont ->
      val listener = object : ReactInstanceEventListener {
        override fun onReactContextInitialized(context: ReactContext) {
          reactHost.removeReactInstanceEventListener(this)
          if (cont.isActive) cont.resume(context)
        }
      }
      cont.invokeOnCancellation {
        reactHost.removeReactInstanceEventListener(listener)
      }
      reactHost.addReactInstanceEventListener(listener)
      try {
        reactHost.start()
      } catch (e: Exception) {
        reactHost.removeReactInstanceEventListener(listener)
        Log.w(TAG, "Failed to start ReactHost for Wear background sync", e)
        if (cont.isActive) cont.resume(null)
      }
    }
  }

  @Suppress("DEPRECATION")
  private suspend fun ensureLegacyReactContext(app: ReactApplication): ReactContext? {
    val manager = try {
      app.reactNativeHost.reactInstanceManager
    } catch (e: Exception) {
      Log.w(TAG, "ReactNativeHost unavailable for Wear background sync", e)
      return null
    }
    manager.currentReactContext?.let { return it }
    return suspendCancellableCoroutine { cont ->
      val listener = object : ReactInstanceEventListener {
        override fun onReactContextInitialized(context: ReactContext) {
          manager.removeReactInstanceEventListener(this)
          if (cont.isActive) cont.resume(context)
        }
      }
      cont.invokeOnCancellation {
        manager.removeReactInstanceEventListener(listener)
      }
      manager.addReactInstanceEventListener(listener)
      try {
        if (!manager.hasStartedCreatingInitialContext()) {
          manager.createReactContextInBackground()
        }
      } catch (e: Exception) {
        manager.removeReactInstanceEventListener(listener)
        Log.w(TAG, "Failed to create ReactContext for Wear background sync", e)
        if (cont.isActive) cont.resume(null)
      }
    }
  }
}
