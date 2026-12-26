package io.christran.synx.wear

import android.content.Context
import android.content.SharedPreferences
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

  private fun prefs(context: Context): SharedPreferences =
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  private fun extractDedupeKey(payloadJson: String): String {
    return try {
      val opId = JSONObject(payloadJson).optString("opId", "").trim()
      if (opId.isNotEmpty()) "opId:$opId" else "raw:$payloadJson"
    } catch (_: Exception) {
      "raw:$payloadJson"
    }
  }

  private fun readArray(raw: String?): JSONArray {
    if (raw.isNullOrBlank()) return JSONArray()
    return try {
      JSONArray(raw)
    } catch (_: Exception) {
      JSONArray()
    }
  }

  private fun containsDedupeKey(arr: JSONArray, key: String): Boolean {
    for (i in 0 until arr.length()) {
      val existing = arr.optString(i, "")
      if (existing.isNotBlank() && extractDedupeKey(existing) == key) {
        return true
      }
    }
    return false
  }

  private fun trimQueue(arr: JSONArray): JSONArray {
    if (arr.length() <= MAX_QUEUED_COMPLETIONS) return arr
    val next = JSONArray()
    val start = arr.length() - MAX_QUEUED_COMPLETIONS
    for (i in start until arr.length()) {
      next.put(arr.getString(i))
    }
    return next
  }

  fun enqueueCompletion(context: Context, payloadJson: String) {
    if (payloadJson.isBlank()) return
    synchronized(lock) {
      val store = prefs(context)
      val arr = readArray(store.getString(KEY_PENDING_COMPLETIONS, null))
      if (containsDedupeKey(arr, extractDedupeKey(payloadJson))) return
      arr.put(payloadJson)
      store.edit().putString(KEY_PENDING_COMPLETIONS, trimQueue(arr).toString()).apply()
    }
  }

  fun drainCompletions(context: Context): List<String> {
    synchronized(lock) {
      val store = prefs(context)
      val raw = store.getString(KEY_PENDING_COMPLETIONS, null) ?: return emptyList()
      store.edit().remove(KEY_PENDING_COMPLETIONS).apply()
      val arr = readArray(raw)
      return buildList(arr.length()) {
        for (i in 0 until arr.length()) {
          val item = arr.optString(i, "")
          if (item.isNotBlank()) add(item)
        }
      }
    }
  }

  fun markRefreshRequested(context: Context) {
    synchronized(lock) {
      prefs(context).edit().putBoolean(KEY_REFRESH_REQUESTED, true).apply()
    }
  }

  fun consumeRefreshRequested(context: Context): Boolean {
    synchronized(lock) {
      val store = prefs(context)
      val requested = store.getBoolean(KEY_REFRESH_REQUESTED, false)
      if (requested) {
        store.edit().putBoolean(KEY_REFRESH_REQUESTED, false).apply()
      }
      return requested
    }
  }
}
