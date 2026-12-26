package io.christran.synx.wearapp.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.ScalingLazyListScope
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material.Checkbox
import androidx.wear.compose.material.Chip
import androidx.wear.compose.material.ChipDefaults
import androidx.wear.compose.material.ListHeader
import androidx.wear.compose.material.MaterialTheme
import androidx.wear.compose.material.PositionIndicator
import androidx.wear.compose.material.Scaffold
import androidx.wear.compose.material.Text
import androidx.wear.compose.material.TimeText
import androidx.wear.compose.material.ToggleChip
import androidx.wear.compose.material.ToggleChipDefaults
import io.christran.synx.wearapp.WearTaskItem
import io.christran.synx.wearapp.WearTodaySnapshot

private val OverdueColor = Color(0xFFF87171)
private val PriorityHighColor = Color(0xFFEF4444)
private val PriorityMediumColor = Color(0xFFF59E0B)
private val PriorityLowColor = Color(0xFF38BDF8)
private val WarningBgColor = Color(0xFF451A03)
private val WarningTextColor = Color(0xFFFDE68A)

data class WearTasksUiState(
  val snapshot: WearTodaySnapshot?,
  val isPhoneConnected: Boolean,
  val isRefreshing: Boolean,
  val statusMessage: String?,
)

@Composable
fun WearTasksScreen(
  uiState: WearTasksUiState,
  onToggleComplete: (WearTaskItem) -> Unit,
  onRefresh: () -> Unit,
) {
  val listState = rememberScalingLazyListState()

  Scaffold(
    timeText = { TimeText() },
    positionIndicator = { PositionIndicator(scalingLazyListState = listState) },
  ) {
    ScalingLazyColumn(
      state = listState,
      modifier = Modifier
        .fillMaxSize()
        .background(MaterialTheme.colors.background),
      contentPadding = PaddingValues(start = 10.dp, end = 10.dp, top = 28.dp, bottom = 32.dp),
      verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
      headerAndStatusItems(uiState)
      taskBodyItems(uiState.snapshot, onToggleComplete)
      refreshButtonItem(uiState.isRefreshing, onRefresh)
    }
  }
}

private fun ScalingLazyListScope.headerAndStatusItems(uiState: WearTasksUiState) {
  val headerText = if (uiState.snapshot?.isLoggedIn == true) {
    "sYnX · ${uiState.snapshot.totalCount}"
  } else {
    "sYnX"
  }
  item(key = "header") {
    ListHeader {
      Text(
        text = headerText,
        style = MaterialTheme.typography.title3,
        color = MaterialTheme.colors.primary,
      )
    }
  }
  if (!uiState.isPhoneConnected) {
    item(key = "disconnected") { StatusBanner(text = "Phone disconnected") }
  }
  val extraStatus = uiState.statusMessage
  if (!extraStatus.isNullOrBlank() && extraStatus != "Phone disconnected") {
    item(key = "status") { StatusBanner(text = extraStatus) }
  }
}

private fun ScalingLazyListScope.taskBodyItems(
  snapshot: WearTodaySnapshot?,
  onToggleComplete: (WearTaskItem) -> Unit,
) {
  if (snapshot == null || !snapshot.isLoggedIn) {
    item(key = "signed-out") {
      EmptyStateText(
        title = "Sign in on phone",
        subtitle = "Open sYnX on your Android phone to sync today's tasks.",
      )
    }
    return
  }
  if (snapshot.tasks.isEmpty()) {
    item(key = "empty") {
      EmptyStateText(
        title = "All caught up!",
        subtitle = "No overdue or due-today tasks right now.",
      )
    }
    return
  }
  items(items = snapshot.tasks, key = { it.id }) { task ->
    WearTaskRow(task = task, onToggleComplete = { onToggleComplete(task) })
  }
  if (snapshot.truncated || snapshot.totalCount > snapshot.tasks.size) {
    val hidden = (snapshot.totalCount - snapshot.tasks.size).coerceAtLeast(1)
    item(key = "more") {
      Text(
        text = "+$hidden more on phone",
        style = MaterialTheme.typography.caption2,
        color = MaterialTheme.colors.onSurfaceVariant,
        textAlign = TextAlign.Center,
        modifier = Modifier
          .fillMaxWidth()
          .padding(vertical = 4.dp),
      )
    }
  }
}

private fun ScalingLazyListScope.refreshButtonItem(
  isRefreshing: Boolean,
  onRefresh: () -> Unit,
) {
  item(key = "refresh") {
    Chip(
      onClick = onRefresh,
      enabled = !isRefreshing,
      label = {
        Text(
          text = if (isRefreshing) "Syncing..." else "Refresh",
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
        )
      },
      colors = ChipDefaults.secondaryChipColors(),
      modifier = Modifier
        .fillMaxWidth()
        .padding(top = 4.dp),
    )
  }
}

private fun priorityColorFor(priority: String): Color? = when (priority) {
  "high" -> PriorityHighColor
  "medium" -> PriorityMediumColor
  "low" -> PriorityLowColor
  else -> null
}

private fun taskSubtitleFor(task: WearTaskItem): String = buildList {
  if (!task.reminderLabel.isNullOrBlank()) add(task.reminderLabel)
  if (task.listTitle.isNotBlank()) add(task.listTitle)
  if (task.hasOpenSubtasks) add("Subtasks")
}.joinToString(" · ")

@Composable
private fun WearTaskRow(
  task: WearTaskItem,
  onToggleComplete: () -> Unit,
) {
  val subtitle = taskSubtitleFor(task)
  val priorityColor = priorityColorFor(task.priority)

  ToggleChip(
    checked = false,
    onCheckedChange = { onToggleComplete() },
    enabled = task.canEdit,
    label = {
      Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
        if (priorityColor != null) {
          Box(
            modifier = Modifier
              .size(6.dp)
              .clip(CircleShape)
              .background(priorityColor)
          )
          Spacer(modifier = Modifier.width(6.dp))
        }
        Text(
          text = task.text,
          maxLines = 2,
          overflow = TextOverflow.Ellipsis,
          fontWeight = FontWeight.Medium,
        )
      }
    },
    secondaryLabel = if (subtitle.isNotEmpty()) {
      {
        Text(
          text = subtitle,
          maxLines = 1,
          overflow = TextOverflow.Ellipsis,
          color = if (task.isOverdue) OverdueColor else MaterialTheme.colors.onSurfaceVariant,
        )
      }
    } else {
      null
    },
    toggleControl = { Checkbox(checked = false, enabled = task.canEdit) },
    colors = ToggleChipDefaults.toggleChipColors(
      uncheckedStartBackgroundColor = MaterialTheme.colors.surface,
      uncheckedEndBackgroundColor = MaterialTheme.colors.surface,
      checkedStartBackgroundColor = MaterialTheme.colors.primaryVariant,
      checkedEndBackgroundColor = MaterialTheme.colors.primary,
    ),
    modifier = Modifier.fillMaxWidth(),
  )
}

@Composable
private fun StatusBanner(text: String) {
  Box(
    modifier = Modifier
      .fillMaxWidth()
      .clip(CircleShape)
      .background(WarningBgColor)
      .padding(horizontal = 12.dp, vertical = 6.dp),
    contentAlignment = Alignment.Center,
  ) {
    Text(
      text = text,
      style = MaterialTheme.typography.caption2,
      color = WarningTextColor,
      maxLines = 1,
      overflow = TextOverflow.Ellipsis,
    )
  }
}

@Composable
private fun EmptyStateText(
  title: String,
  subtitle: String,
) {
  Column(
    modifier = Modifier
      .fillMaxWidth()
      .padding(horizontal = 12.dp, vertical = 8.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    Text(
      text = title,
      style = MaterialTheme.typography.title3,
      color = MaterialTheme.colors.onBackground,
      textAlign = TextAlign.Center,
    )
    Text(
      text = subtitle,
      style = MaterialTheme.typography.caption2,
      color = MaterialTheme.colors.onSurfaceVariant,
      textAlign = TextAlign.Center,
      modifier = Modifier.padding(top = 4.dp),
    )
  }
}
