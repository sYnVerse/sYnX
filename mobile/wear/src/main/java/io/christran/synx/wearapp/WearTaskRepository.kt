package io.christran.synx.wearapp

import android.content.Context
import android.net.Uri
import androidx.wear.tiles.TileService
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.Wearable
import io.christran.synx.wearapp.tile.SynxTasksTileService
import io.christran.synx.wearapp.tile.SynxUpNextTileService
import java.nio.charset.StandardCharsets

/**
 * Local snapshot cache + Google Wearable Data Layer client wrapper for the watch app.
 */
object WearTaskRepository {
  private const val PREFS_NAME = "synx_wear_tasks"
  private const val KEY_SNAPSHOT_JSON = "snapshot_json"

  fun saveSnapshotJson(context: Context, rawJson: String?) {
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    if (rawJson.isNullOrBlank()) {
      prefs.edit().remove(KEY_SNAPSHOT_JSON).apply()
    } else {
      prefs.edit().putString(KEY_SNAPSHOT_JSON, rawJson).apply()
    }
    requestTileRefresh(context)
  }

  fun loadSnapshot(context: Context): WearTodaySnapshot? {
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val raw = prefs.getString(KEY_SNAPSHOT_JSON, null)
    return WearSnapshotParser.parse(raw)
  }

  private fun removeFromToday(snapshot: WearTodaySnapshot, todoId: String): WearTodaySnapshot {
    val target = snapshot.tasks.firstOrNull { it.id == todoId } ?: return snapshot
    val remaining = snapshot.tasks.filterNot { it.id == todoId }
    val nextOverdue = if (target.isOverdue) (snapshot.overdueCount - 1).coerceAtLeast(0) else snapshot.overdueCount
    val nextToday = if (!target.isOverdue) (snapshot.todayCount - 1).coerceAtLeast(0) else snapshot.todayCount
    return snapshot.copy(
      overdueCount = nextOverdue,
      todayCount = nextToday,
      totalCount = (snapshot.totalCount - 1).coerceAtLeast(remaining.size),
      tasks = remaining,
    )
  }

  private fun removeFromUpNext(snapshot: WearTodaySnapshot, todoId: String): WearTodaySnapshot {
    if (snapshot.upNextTasks.none { it.id == todoId }) return snapshot
    val remaining = snapshot.upNextTasks.filterNot { it.id == todoId }
    return snapshot.copy(
      upNextTasks = remaining,
      upNextCount = (snapshot.upNextCount - 1).coerceAtLeast(remaining.size),
    )
  }

  fun removeTaskOptimistically(snapshot: WearTodaySnapshot, todoId: String): WearTodaySnapshot {
    return removeFromUpNext(removeFromToday(snapshot, todoId), todoId)
  }

  fun requestTileRefresh(context: Context) {
    val updater = try {
      TileService.getUpdater(context.applicationContext)
    } catch (_: Exception) {
      return
    }
    for (tileClass in listOf(SynxTasksTileService::class.java, SynxUpNextTileService::class.java)) {
      try {
        updater.requestUpdate(tileClass)
      } catch (_: Exception) {
        // Tile service may not be pinned on the watch yet.
      }
    }
  }

  fun fetchLatestSnapshotFromDataLayer(
    context: Context,
    onResult: (WearTodaySnapshot?) -> Unit,
  ) {
    val appCtx = context.applicationContext
    val uri = Uri.Builder().scheme("wear").path(WearProtocol.PATH_TASKS_TODAY).build()
    Wearable.getDataClient(appCtx).getDataItems(uri)
      .addOnSuccessListener { buffer ->
        try {
          var latestJson: String? = null
          for (item in buffer) {
            if (item.uri.path == WearProtocol.PATH_TASKS_TODAY) {
              latestJson = DataMapItem.fromDataItem(item).dataMap.getString(WearProtocol.DATA_KEY_PAYLOAD)
            }
          }
          if (latestJson != null) {
            saveSnapshotJson(appCtx, latestJson)
            onResult(WearSnapshotParser.parse(latestJson))
          } else {
            onResult(loadSnapshot(appCtx))
          }
        } finally {
          buffer.release()
        }
      }
      .addOnFailureListener {
        onResult(loadSnapshot(appCtx))
      }
  }

  fun checkPhoneConnected(
    context: Context,
    onResult: (Boolean) -> Unit,
  ) {
    Wearable.getNodeClient(context.applicationContext).connectedNodes
      .addOnSuccessListener { nodes ->
        onResult(nodes.isNotEmpty())
      }
      .addOnFailureListener {
        onResult(false)
      }
  }

  fun sendTaskCompletion(
    context: Context,
    task: WearTaskItem,
    onComplete: (Boolean) -> Unit,
  ) {
    val appCtx = context.applicationContext
    val payloadBytes = WearCompletePayload(
      todoId = task.id,
      listId = task.listId,
      completed = true,
      expectedReminderAt = task.reminderAt,
    ).toJsonString().toByteArray(StandardCharsets.UTF_8)

    sendMessageToConnectedNodes(appCtx, WearProtocol.PATH_TASKS_COMPLETE, payloadBytes, onComplete)
  }

  fun sendRefreshRequest(
    context: Context,
    onComplete: (Boolean) -> Unit,
  ) {
    sendMessageToConnectedNodes(
      context.applicationContext,
      WearProtocol.PATH_TASKS_REFRESH,
      ByteArray(0),
      onComplete,
    )
  }

  private fun sendMessageToConnectedNodes(
    context: Context,
    path: String,
    data: ByteArray,
    onComplete: (Boolean) -> Unit,
  ) {
    val messageClient = Wearable.getMessageClient(context)
    Wearable.getNodeClient(context).connectedNodes
      .addOnSuccessListener { nodes ->
        if (nodes.isEmpty()) {
          onComplete(false)
          return@addOnSuccessListener
        }
        var remaining = nodes.size
        var anySucceeded = false
        for (node in nodes) {
          messageClient.sendMessage(node.id, path, data)
            .addOnCompleteListener { task ->
              if (task.isSuccessful) {
                anySucceeded = true
              }
              remaining -= 1
              if (remaining == 0) {
                onComplete(anySucceeded)
              }
            }
        }
      }
      .addOnFailureListener {
        onComplete(false)
      }
  }
}
