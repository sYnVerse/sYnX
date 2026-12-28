package io.christran.synx.wear

import android.app.BackgroundServiceStartNotAllowedException
import android.content.Context
import android.os.Build
import android.util.Log
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.workDataOf

/**
 * Schedules immediate Android 12+ safe background sync via WorkManager whenever
 * a Wear OS message is persisted while the phone app is backgrounded or closed.
 */
object WearSyncBackgroundScheduler {
  private const val TAG = "WearSyncBgScheduler"
  const val WORK_NAME = "synx_wear_immediate_sync"
  const val HEADLESS_TASK_NAME = "SynxWearBackgroundSync"
  const val KEY_REASON_PATH = "reasonPath"

  fun enqueueSync(context: Context, reasonPath: String): Boolean {
    return try {
      val builder = OneTimeWorkRequestBuilder<SynxWearSyncWorker>()
        .setInputData(workDataOf(KEY_REASON_PATH to reasonPath))
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        builder.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
      }
      // APPEND_OR_REPLACE avoids cancelling an in-flight API replay if the watch sends
      // a second check-off moments after the first; the queued run drains anything new.
      WorkManager.getInstance(context.applicationContext).enqueueUniqueWork(
        WORK_NAME,
        ExistingWorkPolicy.APPEND_OR_REPLACE,
        builder.build(),
      )
      true
    } catch (e: IllegalStateException) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && e is BackgroundServiceStartNotAllowedException) {
        Log.w(TAG, "Background restriction blocked immediate Wear sync; kept in WearBridgeStorage", e)
      } else {
        Log.w(TAG, "Failed to schedule immediate Wear sync; kept in WearBridgeStorage", e)
      }
      false
    } catch (e: SecurityException) {
      Log.w(TAG, "Security restriction blocked immediate Wear sync; kept in WearBridgeStorage", e)
      false
    } catch (e: Exception) {
      Log.w(TAG, "Unexpected error scheduling immediate Wear sync; kept in WearBridgeStorage", e)
      false
    }
  }
}
