package io.christran.synx.wearapp.tile

import androidx.wear.protolayout.ActionBuilders
import androidx.wear.protolayout.ColorBuilders
import androidx.wear.protolayout.DimensionBuilders
import androidx.wear.protolayout.LayoutElementBuilders
import androidx.wear.protolayout.ModifiersBuilders
import androidx.wear.protolayout.ResourceBuilders
import androidx.wear.protolayout.TimelineBuilders
import androidx.wear.tiles.RequestBuilders
import androidx.wear.tiles.TileBuilders
import androidx.wear.tiles.TileService
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import io.christran.synx.wearapp.MainActivity
import io.christran.synx.wearapp.WearTaskItem
import io.christran.synx.wearapp.WearTaskRepository
import io.christran.synx.wearapp.WearTodaySnapshot

private const val TILE_RESOURCES_VERSION = "1"
private const val COLOR_BG = 0xFF000000.toInt()
private const val COLOR_CARD = 0xFF1E293B.toInt()
private const val COLOR_ACCENT = 0xFF2DD4BF.toInt()
private const val COLOR_ACCENT_DOT = 0xFF14B8A6.toInt()
private const val COLOR_PILL_BG = 0xFF0E3A37.toInt()
private const val COLOR_TEXT = 0xFFFFFFFF.toInt()
private const val COLOR_MUTED = 0xFF94A3B8.toInt()
private const val MAX_TILE_TASKS = 3

private data class UpNextTextStyle(
  val sizeSp: Float,
  val color: Int,
  val bold: Boolean = false,
  val maxLines: Int = 2,
)

/**
 * Wear OS Tile displaying up to three upcoming scheduled tasks with a teal
 * accent palette and launching the companion watch app on tap.
 */
class SynxUpNextTileService : TileService() {
  override fun onTileRequest(
    requestParams: RequestBuilders.TileRequest,
  ): ListenableFuture<TileBuilders.Tile> {
    val snapshot = WearTaskRepository.loadSnapshot(applicationContext)
    val layout = LayoutElementBuilders.Layout.Builder().setRoot(buildTileRoot(snapshot)).build()
    val timeline = TimelineBuilders.Timeline.Builder()
      .addTimelineEntry(TimelineBuilders.TimelineEntry.Builder().setLayout(layout).build())
      .build()
    val tile = TileBuilders.Tile.Builder()
      .setResourcesVersion(TILE_RESOURCES_VERSION)
      .setFreshnessIntervalMillis(15 * 60 * 1000L)
      .setTileTimeline(timeline)
      .build()
    return Futures.immediateFuture(tile)
  }

  override fun onTileResourcesRequest(
    requestParams: RequestBuilders.ResourcesRequest,
  ): ListenableFuture<ResourceBuilders.Resources> {
    return Futures.immediateFuture(
      ResourceBuilders.Resources.Builder().setVersion(TILE_RESOURCES_VERSION).build()
    )
  }

  private fun buildLaunchAction(): ActionBuilders.LaunchAction {
    val activity = ActionBuilders.AndroidActivity.Builder()
      .setPackageName(packageName)
      .setClassName(MainActivity::class.java.name)
      .build()
    return ActionBuilders.LaunchAction.Builder().setAndroidActivity(activity).build()
  }

  private fun buildRootModifiers(): ModifiersBuilders.Modifiers {
    val padding = ModifiersBuilders.Padding.Builder()
      .setStart(DimensionBuilders.dp(14f))
      .setEnd(DimensionBuilders.dp(14f))
      .setTop(DimensionBuilders.dp(12f))
      .setBottom(DimensionBuilders.dp(12f))
      .build()
    val clickable = ModifiersBuilders.Clickable.Builder()
      .setId("launch_synx_wear_up_next")
      .setOnClick(buildLaunchAction())
      .build()
    return ModifiersBuilders.Modifiers.Builder()
      .setBackground(ModifiersBuilders.Background.Builder().setColor(ColorBuilders.argb(COLOR_BG)).build())
      .setPadding(padding)
      .setClickable(clickable)
      .build()
  }

  private fun addBodyElements(
    column: LayoutElementBuilders.Column.Builder,
    snapshot: WearTodaySnapshot?,
  ) {
    if (snapshot == null || !snapshot.isLoggedIn) {
      column.addContent(buildText("Sign in on phone", UpNextTextStyle(14f, COLOR_TEXT)))
      return
    }
    if (snapshot.upNextTasks.isEmpty()) {
      column.addContent(buildText("No upcoming tasks", UpNextTextStyle(14f, COLOR_TEXT)))
      return
    }
    val visible = snapshot.upNextTasks.take(MAX_TILE_TASKS)
    for (task in visible) {
      column.addContent(buildTaskRow(task))
      column.addContent(spacerHeight(4f))
    }
    val remaining = (snapshot.upNextCount - visible.size).coerceAtLeast(0)
    if (remaining > 0) {
      column.addContent(buildText("+$remaining more", UpNextTextStyle(11f, COLOR_MUTED)))
    }
  }

  private fun buildTileRoot(snapshot: WearTodaySnapshot?): LayoutElementBuilders.LayoutElement {
    val title = if (snapshot?.isLoggedIn == true) "Up Next · ${snapshot.upNextCount}" else "Up Next"
    val column = LayoutElementBuilders.Column.Builder()
      .setWidth(DimensionBuilders.expand())
      .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER)
      .addContent(buildText(title, UpNextTextStyle(14f, COLOR_ACCENT, bold = true)))
      .addContent(spacerHeight(6f))
    addBodyElements(column, snapshot)

    return LayoutElementBuilders.Box.Builder()
      .setWidth(DimensionBuilders.expand())
      .setHeight(DimensionBuilders.expand())
      .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER)
      .setVerticalAlignment(LayoutElementBuilders.VERTICAL_ALIGN_CENTER)
      .setModifiers(buildRootModifiers())
      .addContent(column.build())
      .build()
  }

  private fun formatCompactReminderLabel(raw: String): String {
    val trimmed = raw.trim()
    if (trimmed.startsWith("Today, ", ignoreCase = true)) {
      return trimmed.substringAfter(", ").trim().ifEmpty { trimmed }
    }
    if (trimmed.contains(", ")) {
      return trimmed.substringBefore(", ").trim().ifEmpty { trimmed }
    }
    return trimmed
  }

  private fun buildAccentDot(): LayoutElementBuilders.LayoutElement {
    return LayoutElementBuilders.Box.Builder()
      .setWidth(DimensionBuilders.dp(5f))
      .setHeight(DimensionBuilders.dp(5f))
      .setModifiers(
        ModifiersBuilders.Modifiers.Builder()
          .setBackground(
            ModifiersBuilders.Background.Builder()
              .setColor(ColorBuilders.argb(COLOR_ACCENT_DOT))
              .setCorner(ModifiersBuilders.Corner.Builder().setRadius(DimensionBuilders.dp(99f)).build())
              .build()
          )
          .build()
      )
      .build()
  }

  private fun buildReminderPill(label: String): LayoutElementBuilders.LayoutElement {
    return LayoutElementBuilders.Box.Builder()
      .setModifiers(
        ModifiersBuilders.Modifiers.Builder()
          .setBackground(
            ModifiersBuilders.Background.Builder()
              .setColor(ColorBuilders.argb(COLOR_PILL_BG))
              .setCorner(ModifiersBuilders.Corner.Builder().setRadius(DimensionBuilders.dp(99f)).build())
              .build()
          )
          .setPadding(
            ModifiersBuilders.Padding.Builder()
              .setStart(DimensionBuilders.dp(5f))
              .setEnd(DimensionBuilders.dp(5f))
              .setTop(DimensionBuilders.dp(1.5f))
              .setBottom(DimensionBuilders.dp(1.5f))
              .build()
          )
          .build()
      )
      .addContent(buildText(label, UpNextTextStyle(9.5f, COLOR_ACCENT, bold = true, maxLines = 1)))
      .build()
  }

  private fun buildTaskRow(task: WearTaskItem): LayoutElementBuilders.LayoutElement {
    val cardModifiers = ModifiersBuilders.Modifiers.Builder()
      .setBackground(
        ModifiersBuilders.Background.Builder()
          .setColor(ColorBuilders.argb(COLOR_CARD))
          .setCorner(ModifiersBuilders.Corner.Builder().setRadius(DimensionBuilders.dp(10f)).build())
          .build()
      )
      .setPadding(
        ModifiersBuilders.Padding.Builder()
          .setStart(DimensionBuilders.dp(8f))
          .setEnd(DimensionBuilders.dp(8f))
          .setTop(DimensionBuilders.dp(5f))
          .setBottom(DimensionBuilders.dp(5f))
          .build()
      )
      .build()

    val titleContainer = LayoutElementBuilders.Box.Builder()
      .setWidth(DimensionBuilders.weight(1f))
      .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_START)
      .addContent(buildText(task.text, UpNextTextStyle(11.5f, COLOR_TEXT, maxLines = 1)))
      .build()

    val row = LayoutElementBuilders.Row.Builder()
      .setWidth(DimensionBuilders.expand())
      .setVerticalAlignment(LayoutElementBuilders.VERTICAL_ALIGN_CENTER)
      .addContent(buildAccentDot())
      .addContent(spacerWidth(5f))
      .addContent(titleContainer)

    val label = task.reminderLabel?.takeIf { it.isNotBlank() }?.let(::formatCompactReminderLabel)
    if (label != null) {
      row.addContent(spacerWidth(5f))
      row.addContent(buildReminderPill(label))
    }

    return LayoutElementBuilders.Box.Builder()
      .setWidth(DimensionBuilders.expand())
      .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_START)
      .setModifiers(cardModifiers)
      .addContent(row.build())
      .build()
  }

  private fun buildText(text: String, style: UpNextTextStyle): LayoutElementBuilders.Text {
    val fontStyle = LayoutElementBuilders.FontStyle.Builder()
      .setSize(DimensionBuilders.sp(style.sizeSp))
      .setColor(ColorBuilders.argb(style.color))
      .setWeight(
        if (style.bold) LayoutElementBuilders.FONT_WEIGHT_BOLD
        else LayoutElementBuilders.FONT_WEIGHT_NORMAL
      )
      .build()
    return LayoutElementBuilders.Text.Builder()
      .setText(text)
      .setMaxLines(style.maxLines)
      .setOverflow(LayoutElementBuilders.TEXT_OVERFLOW_ELLIPSIZE_END)
      .setFontStyle(fontStyle)
      .build()
  }

  private fun spacerHeight(heightDp: Float): LayoutElementBuilders.Spacer {
    return LayoutElementBuilders.Spacer.Builder().setHeight(DimensionBuilders.dp(heightDp)).build()
  }

  private fun spacerWidth(widthDp: Float): LayoutElementBuilders.Spacer {
    return LayoutElementBuilders.Spacer.Builder().setWidth(DimensionBuilders.dp(widthDp)).build()
  }
}
