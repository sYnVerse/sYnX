package io.christran.synx.wearapp

import org.json.JSONArray
import org.json.JSONObject

object WearProtocol {
  const val PATH_TASKS_TODAY = "/tasks/today"
  const val PATH_TASKS_COMPLETE = "/tasks/complete"
  const val PATH_TASKS_REFRESH = "/tasks/refresh"
  const val DATA_KEY_PAYLOAD = "payload"
}

data class WearTaskItem(
  val id: String,
  val listId: String,
  val text: String,
  val priority: String = "none",
  val recurrence: String = "none",
  val reminderAt: Long? = null,
  val reminderLabel: String? = null,
  val isOverdue: Boolean = false,
  val listTitle: String = "",
  val listEmoji: String? = null,
  val canEdit: Boolean = true,
  val hasOpenSubtasks: Boolean = false,
)

data class WearTodaySnapshot(
  val version: Int = 1,
  val isLoggedIn: Boolean = false,
  val updatedAt: Long = 0L,
  val overdueCount: Int = 0,
  val todayCount: Int = 0,
  val totalCount: Int = 0,
  val truncated: Boolean = false,
  val tasks: List<WearTaskItem> = emptyList(),
  val upNextTasks: List<WearTaskItem> = emptyList(),
  val upNextCount: Int = 0,
)

data class WearCompletePayload(
  val todoId: String,
  val listId: String,
  val completed: Boolean = true,
  val at: Long = System.currentTimeMillis(),
  val opId: String = "wear:$listId:$todoId:$at",
  val expectedReminderAt: Long? = null,
) {
  fun toJsonString(): String {
    return JSONObject().apply {
      put("todoId", todoId)
      put("listId", listId)
      put("completed", completed)
      put("at", at)
      put("opId", opId)
      if (expectedReminderAt != null) {
        put("expectedReminderAt", expectedReminderAt)
      }
    }.toString()
  }
}

object WearSnapshotParser {
  private fun optNullableLong(obj: JSONObject, key: String): Long? {
    return if (obj.has(key) && !obj.isNull(key)) obj.optLong(key) else null
  }

  private fun optNonEmptyString(obj: JSONObject, key: String): String? {
    return obj.optString(key, "").trim().ifEmpty { null }
  }

  private fun parseTaskItem(obj: JSONObject?): WearTaskItem? {
    if (obj == null) return null
    val id = optNonEmptyString(obj, "id") ?: return null
    val listId = optNonEmptyString(obj, "listId") ?: return null
    val text = optNonEmptyString(obj, "text") ?: return null

    return WearTaskItem(
      id = id,
      listId = listId,
      text = text,
      priority = optNonEmptyString(obj, "priority") ?: "none",
      recurrence = optNonEmptyString(obj, "recurrence") ?: "none",
      reminderAt = optNullableLong(obj, "reminderAt"),
      reminderLabel = optNonEmptyString(obj, "reminderLabel"),
      isOverdue = obj.optBoolean("isOverdue", false),
      listTitle = obj.optString("listTitle", ""),
      listEmoji = optNonEmptyString(obj, "listEmoji"),
      canEdit = obj.optBoolean("canEdit", true),
      hasOpenSubtasks = obj.optBoolean("hasOpenSubtasks", false),
    )
  }

  private fun parseTaskList(arr: JSONArray?): List<WearTaskItem> {
    if (arr == null) return emptyList()
    return buildList(arr.length()) {
      for (i in 0 until arr.length()) {
        parseTaskItem(arr.optJSONObject(i))?.let(::add)
      }
    }
  }

  fun parse(rawJson: String?): WearTodaySnapshot? {
    if (rawJson.isNullOrBlank()) return null
    return try {
      val root = JSONObject(rawJson)
      val tasks = parseTaskList(root.optJSONArray("tasks"))
      val upNextTasks = parseTaskList(root.optJSONArray("upNextTasks"))
      WearTodaySnapshot(
        version = root.optInt("v", 1),
        isLoggedIn = root.optBoolean("isLoggedIn", false),
        updatedAt = root.optLong("updatedAt", 0L),
        overdueCount = root.optInt("overdueCount", tasks.count { it.isOverdue }),
        todayCount = root.optInt("todayCount", tasks.count { !it.isOverdue }),
        totalCount = root.optInt("totalCount", tasks.size),
        truncated = root.optBoolean("truncated", false),
        tasks = tasks,
        upNextTasks = upNextTasks,
        upNextCount = root.optInt("upNextCount", upNextTasks.size).coerceAtLeast(0),
      )
    } catch (_: Exception) {
      null
    }
  }
}
