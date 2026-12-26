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

/**
 * Wear OS Tile displaying up to three upcoming/overdue tasks and launching the
 * companion watch app on tap.
 */
class SynxTasksTileService : TileService() {
  override fun onTileRequest(
    requestParams: RequestBuilders.TileRequest,
  ): ListenableFuture<TileBuilders.Tile> {
    val snapshot = WearTaskRepository.loadSnapshot(applicationContext)
    val rootLayout = buildTileRoot(snapshot)

    val timeline = TimelineBuilders.Timeline.Builder()
      .addTimelineEntry(
        TimelineBuilders.TimelineEntry.Builder()
          .setLayout(
            LayoutElementBuilders.Layout.Builder()
              .setRoot(rootLayout)
              .build()
          )
          .build()
      )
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
      ResourceBuilders.Resources.Builder()
        .setVersion(TILE_RESOURCES_VERSION)
        .build()
    )
  }

  private fun buildTileRoot(snapshot: WearTodaySnapshot?): LayoutElementBuilders.LayoutElement {
    val launchAction = ActionBuilders.LaunchAction.Builder()
      .setAndroidActivity(
        ActionBuilders.AndroidActivity.Builder()
          .setPackageName(packageName)
          .setClassName(MainActivity::class.java.name)
          .build()
      )
      .build()

    val columnBuilder = LayoutElementBuilders.Column.Builder()
      .setWidth(DimensionBuilders.expand())
      .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER)
      .addContent(
        buildText(
          text = if (snapshot?.isLoggedIn == true) {
            "sYnX · ${snapshot.totalCount} today"
          } else {
            "sYnX"
          },
          sizeSp = 14f,
          color = COLOR_PRIMARY,
          bold = true,
        )
      )
      .addContent(spacer(6f))

    when {
      snapshot == null || !snapshot.isLoggedIn -> {
        columnBuilder.addContent(
          buildText(
            text = "Sign in on phone",
            sizeSp = 14f,
            color = COLOR_TEXT,
            bold = false,
          )
        )
      }
      snapshot.tasks.isEmpty() -> {
        columnBuilder.addContent(
          buildText(
            text = "All caught up!",
            sizeSp = 15f,
            color = COLOR_TEXT,
            bold = false,
          )
        )
      }
      else -> {
        val visible = snapshot.tasks.take(MAX_TILE_TASKS)
        for (task in visible) {
          columnBuilder.addContent(buildTaskRow(task))
          columnBuilder.addContent(spacer(4f))
        }
        val remaining = (snapshot.totalCount - visible.size).coerceAtLeast(0)
        if (remaining > 0) {
          columnBuilder.addContent(
            buildText(
              text = "+$remaining more",
              sizeSp = 11f,
              color = COLOR_MUTED,
              bold = false,
            )
          )
        }
      }
    }

    return LayoutElementBuilders.Box.Builder()
      .setWidth(DimensionBuilders.expand())
      .setHeight(DimensionBuilders.expand())
      .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER)
      .setVerticalAlignment(LayoutElementBuilders.VERTICAL_ALIGN_CENTER)
      .setModifiers(
        ModifiersBuilders.Modifiers.Builder()
          .setBackground(
            ModifiersBuilders.Background.Builder()
              .setColor(ColorBuilders.argb(COLOR_BG))
              .build()
          )
          .setPadding(
            ModifiersBuilders.Padding.Builder()
              .setStart(DimensionBuilders.dp(14f))
              .setEnd(DimensionBuilders.dp(14f))
              .setTop(DimensionBuilders.dp(12f))
              .setBottom(DimensionBuilders.dp(12f))
              .build()
          )
          .setClickable(
            ModifiersBuilders.Clickable.Builder()
              .setId("launch_synx_wear")
              .setOnClick(launchAction)
              .build()
          )
          .build()
      )
      .addContent(columnBuilder.build())
      .build()
  }

  private fun buildTaskRow(task: WearTaskItem): LayoutElementBuilders.LayoutElement {
    val label = if (!task.reminderLabel.isNullOrBlank()) {
      "${task.text} (${task.reminderLabel})"
    } else {
      task.text
    }

    return LayoutElementBuilders.Box.Builder()
      .setWidth(DimensionBuilders.expand())
      .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_START)
      .setModifiers(
        ModifiersBuilders.Modifiers.Builder()
          .setBackground(
            ModifiersBuilders.Background.Builder()
              .setColor(ColorBuilders.argb(COLOR_CARD))
              .setCorner(
                ModifiersBuilders.Corner.Builder()
                  .setRadius(DimensionBuilders.dp(10f))
                  .build()
              )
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
      )
      .addContent(
        buildText(
          text = label,
          sizeSp = 12f,
          color = if (task.isOverdue) COLOR_OVERDUE else COLOR_TEXT,
          bold = false,
          maxLines = 1,
        )
      )
      .build()
  }

  private fun buildText(
    text: String,
    sizeSp: Float,
    color: Int,
    bold: Boolean,
    maxLines: Int = 2,
  ): LayoutElementBuilders.Text {
    return LayoutElementBuilders.Text.Builder()
      .setText(text)
      .setMaxLines(maxLines)
      .setOverflow(LayoutElementBuilders.TEXT_OVERFLOW_ELLIPSIZE_END)
      .setFontStyle(
        LayoutElementBuilders.FontStyle.Builder()
          .setSize(DimensionBuilders.sp(sizeSp))
          .setColor(ColorBuilders.argb(color))
          .setWeight(
            if (bold) LayoutElementBuilders.FONT_WEIGHT_BOLD
            else LayoutElementBuilders.FONT_WEIGHT_NORMAL
          )
          .build()
      )
      .build()
  }

  private fun spacer(heightDp: Float): LayoutElementBuilders.Spacer {
    return LayoutElementBuilders.Spacer.Builder()
      .setHeight(DimensionBuilders.dp(heightDp))
      .build()
  }
}
