package io.christran.synx.wearapp

import com.google.android.gms.wearable.DataEvent
import com.google.android.gms.wearable.DataEventBuffer
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.WearableListenerService

/**
 * Receives `/tasks/today` Data Layer updates even when the watch UI is closed,
 * persists the snapshot locally, and requests a Tile refresh.
 */
class WearDataListenerService : WearableListenerService() {
  override fun onDataChanged(dataEvents: DataEventBuffer) {
    for (event in dataEvents) {
      val path = event.dataItem.uri.path ?: continue
      if (path != WearProtocol.PATH_TASKS_TODAY) continue

      when (event.type) {
        DataEvent.TYPE_CHANGED -> {
          val rawJson = DataMapItem.fromDataItem(event.dataItem)
            .dataMap
            .getString(WearProtocol.DATA_KEY_PAYLOAD)
          WearTaskRepository.saveSnapshotJson(applicationContext, rawJson)
        }
        DataEvent.TYPE_DELETED -> {
          WearTaskRepository.saveSnapshotJson(applicationContext, null)
        }
      }
    }
  }
}
