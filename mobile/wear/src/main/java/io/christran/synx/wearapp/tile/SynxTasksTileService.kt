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
private const val COLOR_PRIMARY = 0xFF6366F1.toInt()
private const val COLOR_TEXT = 0xFFFFFFFF.toInt()
private const val COLOR_MUTED = 0xFF94A3B8.toInt()
private const val COLOR_OVERDUE = 0xFFF87171.toInt()
private const val MAX_TILE_TASKS = 3

private data class TileTextStyle(
  val sizeSp: Float,
  val color: Int,
  val bold: Boolean = false,
  val maxLines: Int = 2,
)

/**
 * Wear OS Tile displaying up to three upcoming/overdue tasks and launching the
 * companion watch app on tap.
 */
class SynxTasksTileService : TileService() {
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
      .setId("launch_synx_wear")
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
      column.addContent(buildText("Sign in on phone", TileTextStyle(14f, COLOR_TEXT)))
      return
    }
    if (snapshot.tasks.isEmpty()) {
      column.addContent(buildText("All caught up!", TileTextStyle(15f, COLOR_TEXT)))
      return
    }
    val visible = snapshot.tasks.take(MAX_TILE_TASKS)
    for (task in visible) {
      column.addContent(buildTaskRow(task))
      column.addContent(spacer(4f))
    }
    val remaining = (snapshot.totalCount - visible.size).coerceAtLeast(0)
    if (remaining > 0) {
      column.addContent(buildText("+$remaining more", TileTextStyle(11f, COLOR_MUTED)))
    }
  }

  private fun buildTileRoot(snapshot: WearTodaySnapshot?): LayoutElementBuilders.LayoutElement {
    val title = if (snapshot?.isLoggedIn == true) "sYnX · ${snapshot.totalCount} today" else "sYnX"
    val column = LayoutElementBuilders.Column.Builder()
      .setWidth(DimensionBuilders.expand())
      .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER)
      .addContent(buildText(title, TileTextStyle(14f, COLOR_PRIMARY, bold = true)))
      .addContent(spacer(6f))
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

  private fun buildTaskRow(task: WearTaskItem): LayoutElementBuilders.LayoutElement {
    val label = if (!task.reminderLabel.isNullOrBlank()) {
      "${task.text} (${task.reminderLabel})"
    } else {
      task.text
    }
    val cardModifiers = ModifiersBuilders.Modifiers.Builder()
      .setBackground(
        ModifiersBuilders.Background.Builder()
          .setColor(ColorBuilders.argb(COLOR_CARD))
          .setCorner(ModifiersBuilders.Corner.Builder().setRadius(DimensionBuilders.dp(10f)).build())
          .build()
      )
      .setPadding(
        ModifiersBuilders.Padding.Builder()
          .setStart(DimensionBuilders.dp(10f))
          .setEnd(DimensionBuilders.dp(10f))
          .setTop(DimensionBuilders.dp(5f))
          .setBottom(DimensionBuilders.dp(5f))
          .build()
      )
      .build()
    val style = TileTextStyle(
      sizeSp = 12f,
      color = if (task.isOverdue) COLOR_OVERDUE else COLOR_TEXT,
      maxLines = 1,
    )
    return LayoutElementBuilders.Box.Builder()
      .setWidth(DimensionBuilders.expand())
      .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_START)
      .setModifiers(cardModifiers)
      .addContent(buildText(label, style))
      .build()
  }

  private fun buildText(text: String, style: TileTextStyle): LayoutElementBuilders.Text {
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

  private fun spacer(heightDp: Float): LayoutElementBuilders.Spacer {
    return LayoutElementBuilders.Spacer.Builder().setHeight(DimensionBuilders.dp(heightDp)).build()
  }
}
