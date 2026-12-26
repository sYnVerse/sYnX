package io.christran.synx.wear

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * Thread-safe SharedPreferences buffer for Wear OS messages received while the
 * React Native JS runtime is backgrounded or terminated.
 */
object WearBridgeStorage {
  private const val PREFS_NAME = "synx_wear_bridge"
  private const val KEY_PENDING_COMPLETIONS = "pending_completions"
  private const val KEY_REFRESH_REQUESTED = "refresh_requested"
  private const val MAX_QUEUED_COMPLETIONS = 100

  private val lock = Any()

  private fun extractDedupeKey(payloadJson: String): String {
    return try {
      val opId = JSONObject(payloadJson).optString("opId", "").trim()
      if (opId.isNotEmpty()) "opId:$opId" else "raw:$payloadJson"
    } catch (_: Exception) {
      "raw:$payloadJson"
    }
  }

  fun enqueueCompletion(context: Context, payloadJson: String) {
    if (payloadJson.isBlank()) return
    synchronized(lock) {
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val existingRaw = prefs.getString(KEY_PENDING_COMPLETIONS, "[]") ?: "[]"
      val arr = try {
        JSONArray(existingRaw)
      } catch (_: Exception) {
        JSONArray()
      }
      val newKey = extractDedupeKey(payloadJson)
      for (i in 0 until arr.length()) {
        val existing = arr.optString(i, "")
        if (existing.isNotBlank() && extractDedupeKey(existing) == newKey) {
          return
        }
      }
      arr.put(payloadJson)
      // Bound queue size so stale offline bursts cannot grow preferences indefinitely.
      val trimmed = if (arr.length() > MAX_QUEUED_COMPLETIONS) {
        val next = JSONArray()
        for (i in (arr.length() - MAX_QUEUED_COMPLETIONS) until arr.length()) {
          next.put(arr.getString(i))
        }
        next
      } else {
        arr
      }
      prefs.edit().putString(KEY_PENDING_COMPLETIONS, trimmed.toString()).apply()
    }
  }

  fun drainCompletions(context: Context): List<String> {
    synchronized(lock) {
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val raw = prefs.getString(KEY_PENDING_COMPLETIONS, null) ?: return emptyList()
      prefs.edit().remove(KEY_PENDING_COMPLETIONS).apply()
      return try {
        val arr = JSONArray(raw)
        buildList(arr.length()) {
          for (i in 0 until arr.length()) {
            val item = arr.optString(i, "")
            if (item.isNotBlank()) add(item)
          }
        }
      } catch (_: Exception) {
        emptyList()
      }
    }
  }

  fun markRefreshRequested(context: Context) {
    synchronized(lock) {
      context
        .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .edit()
        .putBoolean(KEY_REFRESH_REQUESTED, true)
        .apply()
    }
  }

  fun consumeRefreshRequested(context: Context): Boolean {
    synchronized(lock) {
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val requested = prefs.getBoolean(KEY_REFRESH_REQUESTED, false)
      if (requested) {
        prefs.edit().putBoolean(KEY_REFRESH_REQUESTED, false).apply()
      }
      return requested
    }
  }
}
