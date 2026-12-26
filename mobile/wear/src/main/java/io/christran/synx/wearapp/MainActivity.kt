package io.christran.synx.wearapp

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.wear.compose.material.Colors
import androidx.wear.compose.material.MaterialTheme
import androidx.compose.ui.graphics.Color
import com.google.android.gms.wearable.DataClient
import com.google.android.gms.wearable.DataEvent
import com.google.android.gms.wearable.DataEventBuffer
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.Wearable
import io.christran.synx.wearapp.ui.WearTasksScreen
import io.christran.synx.wearapp.ui.WearTasksUiState

private val SynxWearColors = Colors(
  primary = Color(0xFF6366F1),
  primaryVariant = Color(0xFF4F46E5),
  secondary = Color(0xFF22D3EE),
  secondaryVariant = Color(0xFF06B6D4),
  background = Color(0xFF000000),
  surface = Color(0xFF1E293B),
  error = Color(0xFFEF4444),
  onPrimary = Color.White,
  onSecondary = Color.Black,
  onBackground = Color.White,
  onSurface = Color.White,
  onSurfaceVariant = Color(0xFFCBD5E1),
  onError = Color.White,
)

class MainActivity : ComponentActivity(), DataClient.OnDataChangedListener {
  private var snapshot by mutableStateOf<WearTodaySnapshot?>(null)
  private var isPhoneConnected by mutableStateOf(true)
  private var isRefreshing by mutableStateOf(false)
  private var statusMessage by mutableStateOf<String?>(null)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    snapshot = WearTaskRepository.loadSnapshot(this)

    setContent {
      MaterialTheme(colors = SynxWearColors) {
        WearTasksScreen(
          uiState = WearTasksUiState(
            snapshot = snapshot,
            isPhoneConnected = isPhoneConnected,
            isRefreshing = isRefreshing,
            statusMessage = statusMessage,
          ),
          onToggleComplete = { task -> handleTaskComplete(task) },
          onRefresh = { handleRefresh() },
        )
      }
    }
  }

  override fun onResume() {
    super.onResume()
    try {
      Wearable.getDataClient(this).addListener(this)
    } catch (_: Exception) {
      // Play Services unavailable on non-GMS emulators.
    }
    refreshLocalState()
  }

  override fun onPause() {
    try {
      Wearable.getDataClient(this).removeListener(this)
    } catch (_: Exception) {
      // Ignore cleanup failures.
    }
    super.onPause()
  }

  override fun onDataChanged(dataEvents: DataEventBuffer) {
    var updatedJson: String? = null
    var deleted = false
    for (event in dataEvents) {
      if (event.dataItem.uri.path != WearProtocol.PATH_TASKS_TODAY) continue
      when (event.type) {
        DataEvent.TYPE_CHANGED -> {
          updatedJson = DataMapItem.fromDataItem(event.dataItem)
            .dataMap
            .getString(WearProtocol.DATA_KEY_PAYLOAD)
        }
        DataEvent.TYPE_DELETED -> {
          deleted = true
        }
      }
    }

    if (deleted) {
      WearTaskRepository.saveSnapshotJson(this, null)
      runOnUiThread {
        snapshot = null
        isRefreshing = false
        statusMessage = null
      }
    } else if (updatedJson != null) {
      WearTaskRepository.saveSnapshotJson(this, updatedJson)
      val parsed = WearSnapshotParser.parse(updatedJson)
      runOnUiThread {
        snapshot = parsed
        isRefreshing = false
        statusMessage = null
      }
    }
  }

  private fun refreshLocalState() {
    WearTaskRepository.checkPhoneConnected(this) { connected ->
      runOnUiThread {
        isPhoneConnected = connected
      }
    }
    WearTaskRepository.fetchLatestSnapshotFromDataLayer(this) { fetched ->
      runOnUiThread {
        snapshot = fetched
      }
    }
  }

  private fun handleRefresh() {
    isRefreshing = true
    statusMessage = null
    WearTaskRepository.checkPhoneConnected(this) { connected ->
      runOnUiThread {
        isPhoneConnected = connected
      }
      if (!connected) {
        runOnUiThread {
          isRefreshing = false
          statusMessage = "Phone disconnected"
        }
        return@checkPhoneConnected
      }
      WearTaskRepository.sendRefreshRequest(this) { sent ->
        runOnUiThread {
          if (!sent) {
            isRefreshing = false
            statusMessage = "Could not reach phone"
          } else {
            // Pull whatever is currently in the Data Layer while waiting for phone push.
            WearTaskRepository.fetchLatestSnapshotFromDataLayer(this) { fetched ->
              runOnUiThread {
                snapshot = fetched
                isRefreshing = false
              }
            }
          }
        }
      }
    }
  }

  private fun handleTaskComplete(task: WearTaskItem) {
    if (!task.canEdit) {
      statusMessage = "Read-only list"
      return
    }
    if (task.hasOpenSubtasks) {
      statusMessage = "Finish subtasks on phone"
      return
    }

    val previous = snapshot ?: return
    val optimistic = WearTaskRepository.removeTaskOptimistically(previous, task.id)
    snapshot = optimistic
    statusMessage = null
    WearTaskRepository.requestTileRefresh(this)

    WearTaskRepository.sendTaskCompletion(this, task) { sent ->
      runOnUiThread {
        if (!sent) {
          snapshot = previous
          isPhoneConnected = false
          statusMessage = "Phone disconnected"
          WearTaskRepository.requestTileRefresh(this)
        }
      }
    }
  }
}
