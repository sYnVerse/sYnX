import React, { useLayoutEffect, useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Animated,
  PanResponder,
  ActivityIndicator,
} from "react-native";
import { Check, Clock, ListTree, Play, Repeat, Bell, Plus, GripVertical } from "lucide-react-native";
import {
  PRIORITY_DROP_LABELS,
  UNSAVED_EDIT_BADGE_LABEL,
  formatElapsedTimerLabel,
  formatRecurrenceLabel,
  getSmartViewBounds,
  isReminderTimePassedToday,
  resolvePriorityFromVerticalOffset,
  type PriorityLevel,
  type TodoItem,
} from "../shared";
import { useTheme } from "../context/ThemeContext";
import { useTimeFormatPreference } from "../hooks/useTimeFormatPreference";
import { ChristmasSparkleBurst } from "./ChristmasSparkleBurst";
import { typography, MIN_TOUCH_TARGET } from "../theme/theme";
import { createDragHandleGesture } from "../utils/dragHandleGesture";
import { formatReminderPillLabel, priorityColor } from "../utils/format";
import { isTempTodoId } from "../utils/optimisticIds";

export interface TaskRowProps {
  item: TodoItem;
  canEdit: boolean;
  isOwner: boolean;
  /** True while a complete/undo request for this task is in flight. */
  isPending: boolean;
  /** True when an in-flight mutation on this task has exceeded the slow threshold. */
  isSlowPending?: boolean;
  canDragPriority?: boolean;
  isDraggingPriority?: boolean;
  dragPreviewPriority?: PriorityLevel | null;
  onPriorityDragStart?: (item: TodoItem) => void;
  onPriorityDragHover?: (item: TodoItem, previewPriority: PriorityLevel) => void;
  onPriorityDragEnd?: (item: TodoItem, nextPriority: PriorityLevel) => void;
  onPriorityDragCancel?: () => void;
  canDragReorder?: boolean;
  isDraggingReorder?: boolean;
  dragPreviewLabel?: string | null;
  onReorderDragStart?: (item: TodoItem) => void;
  onReorderDragMove?: (item: TodoItem, dy: number) => void;
  onReorderDragEnd?: (item: TodoItem, dy: number) => void;
  onReorderDragCancel?: () => void;
  onToggleCompleted: (item: TodoItem) => void;
  onToggleStart?: (item: TodoItem, at: number) => void;
  now?: number;
  timeZone?: string;
  onEdit: (item: TodoItem) => void;
  onOpenSubtasks: (item: TodoItem) => void;
  hasUnsavedDraft?: boolean;
  selectionMode?: boolean;
  isSelected?: boolean;
  isSelectable?: boolean;
  onToggleSelect?: (item: TodoItem) => void;
  onEnterSelectionMode?: (item: TodoItem) => void;
}

/** One top-level task card in a list: checkbox, text, badges, priority edge stripe, and '+' subtask action. */
export const TaskRow: React.FC<TaskRowProps> = ({
  item,
  canEdit,
  isPending,
  isSlowPending = false,
  canDragPriority = false,
  isDraggingPriority = false,
  dragPreviewPriority = null,
  onPriorityDragStart,
  onPriorityDragHover,
  onPriorityDragEnd,
  onPriorityDragCancel,
  canDragReorder = false,
  isDraggingReorder = false,
  dragPreviewLabel = null,
  onReorderDragStart,
  onReorderDragMove,
  onReorderDragEnd,
  onReorderDragCancel,
  onToggleCompleted,
  onToggleStart,
  now,
  timeZone,
  onEdit,
  onOpenSubtasks,
  hasUnsavedDraft = false,
  selectionMode = false,
  isSelected = false,
  isSelectable = false,
  onToggleSelect,
  onEnterSelectionMode,
}) => {
  const { theme, resolvedMode, isChristmasTheme, festiveAnimationsActive } = useTheme();
  const { use24Hour } = useTimeFormatPreference();
  const [translateY] = useState(() => new Animated.Value(0));
  const [sparkleSeq, setSparkleSeq] = useState(0);
  const isOptimisticPending = isTempTodoId(item.id);
  const isDragEnabled =
    !selectionMode && !isOptimisticPending && (canDragReorder || canDragPriority);
  const activeDragging = !selectionMode && (isDraggingReorder || isDraggingPriority);

  // The drag handle reads the latest handlers from the gesture object, so the PanResponder is
  // created once and never swapped out mid-drag when the row re-renders as the drag starts.
  const [dragGesture] = useState(createDragHandleGesture);
  useLayoutEffect(() => {
    dragGesture.setHandlers(
      isDragEnabled
        ? {
          onStart: () => {
            if (canDragReorder && onReorderDragStart) {
              onReorderDragStart(item);
            } else {
              onPriorityDragStart?.(item);
            }
          },
          onMove: (dy) => {
            translateY.setValue(Math.max(-140, Math.min(140, dy * 0.45)));
            if (canDragReorder && onReorderDragMove) {
              onReorderDragMove(item, dy);
            } else {
              onPriorityDragHover?.(item, resolvePriorityFromVerticalOffset(item.priority, dy));
            }
          },
          onEnd: (dy) => {
            Animated.spring(translateY, { toValue: 0, useNativeDriver: true }).start();
            if (canDragReorder && onReorderDragEnd) {
              onReorderDragEnd(item, dy);
            } else {
              onPriorityDragEnd?.(item, resolvePriorityFromVerticalOffset(item.priority, dy));
            }
          },
          onCancel: () => {
            Animated.spring(translateY, { toValue: 0, useNativeDriver: true }).start();
            if (canDragReorder && onReorderDragCancel) {
              onReorderDragCancel();
            } else {
              onPriorityDragCancel?.();
            }
          },
        }
        : null
    );
  });
  const [panResponder] = useState(() => PanResponder.create(dragGesture.config));

  const subtaskCount = item.subtasks?.length || 0;
  const completedSubtasks = item.subtasks?.filter((s) => s.completed).length || 0;
  const prio = (
    isDraggingPriority && dragPreviewPriority
      ? dragPreviewPriority
      : item.priority || "none"
  ) as PriorityLevel;
  const hasPriorityStripe = prio !== "none";
  const reminderTimingState = (() => {
    if (item.completed || !item.reminderAt || now == null) {
      return "default" as const;
    }
    const bounds = getSmartViewBounds(now, timeZone);
    if (item.reminderAt < bounds.startOfToday) {
      return "overdue" as const;
    }
    if (
      isReminderTimePassedToday(
        { completed: item.completed, reminderAt: item.reminderAt },
        now,
        timeZone,
        bounds
      )
    ) {
      return "passed_today" as const;
    }
    return "default" as const;
  })();
  const warningColor = theme.warning ?? "#F59E0B";
  const reminderPillBg =
    reminderTimingState === "overdue"
      ? `${theme.danger}22`
      : reminderTimingState === "passed_today"
      ? `${warningColor}22`
      : theme.accentLight;
  const reminderPillColor =
    reminderTimingState === "overdue"
      ? theme.danger
      : reminderTimingState === "passed_today"
      ? warningColor
      : theme.accent;

  return (
    <Animated.View
      style={{
        transform: [{ translateY }],
        zIndex: activeDragging ? 10 : 0,
      }}
    >
      <TouchableOpacity
        testID={`task-row-${item.id}`}
        activeOpacity={0.8}
        disabled={
          activeDragging ||
          isOptimisticPending ||
          (selectionMode && !isSelectable)
        }
        style={[
          styles.todoCard,
          {
            backgroundColor: selectionMode && isSelected ? theme.cardActiveBg : theme.cardBg,
            borderColor:
              activeDragging || (selectionMode && isSelected)
                ? theme.accent
                : theme.cardBorder,
            shadowColor: theme.shadowColor,
            borderLeftWidth: hasPriorityStripe ? 4 : 1,
            borderLeftColor: hasPriorityStripe ? priorityColor(prio, theme) : theme.cardBorder,
          },
          (isOptimisticPending || (selectionMode && !isSelectable)) && { opacity: 0.6 },
        ]}
        onPress={() => {
          if (selectionMode) {
            if (isSelectable) {
              onToggleSelect?.(item);
            }
            return;
          }
          onEdit(item);
        }}
        onLongPress={() => {
          if (selectionMode || !isSelectable || isOptimisticPending) return;
          onEnterSelectionMode?.(item);
        }}
        accessibilityRole={selectionMode ? "checkbox" : "button"}
        accessibilityState={
          selectionMode
            ? { checked: isSelected, disabled: !isSelectable }
            : undefined
        }
        accessibilityLabel={
          selectionMode
            ? `${isSelected ? "Deselect" : "Select"} task ${item.text}`
            : `Edit task ${item.text}`
        }
      >
      {selectionMode ? (
        <TouchableOpacity
          testID={`task-select-checkbox-${item.id}`}
          disabled={!isSelectable || isOptimisticPending}
          style={styles.checkboxHit}
          onPress={() => {
            if (!isSelectable || isOptimisticPending) return;
            onToggleSelect?.(item);
          }}
          accessibilityRole="checkbox"
          accessibilityState={{
            checked: isSelected,
            disabled: !isSelectable || isOptimisticPending,
          }}
          accessibilityLabel={`${isSelected ? "Deselect" : "Select"} ${item.text}`}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <View
            style={[
              styles.selectionCheckbox,
              {
                borderColor: isSelected ? theme.accent : theme.textMuted,
                backgroundColor: isSelected ? theme.accent : "transparent",
              },
            ]}
          >
            {isSelected ? <Check size={13} color="#FFFFFF" strokeWidth={3} /> : null}
          </View>
        </TouchableOpacity>
      ) : (
        <TouchableOpacity
          disabled={!canEdit || isOptimisticPending}
          style={[
            styles.checkboxHit,
            (!canEdit || isPending || isOptimisticPending) && { opacity: canEdit ? 0.85 : 0.7 },
          ]}
          onPress={() => {
            if (!canEdit || isOptimisticPending) return;
            const hasOpenSubtasks = (item.subtasks ?? []).some((s) => !s.completed);
            if (!item.completed && !hasOpenSubtasks && festiveAnimationsActive) {
              setSparkleSeq((s) => s + 1);
            }
            onToggleCompleted(item);
          }}
          accessibilityRole="checkbox"
          accessibilityState={{
            checked: item.completed,
            disabled: !canEdit || isOptimisticPending,
          }}
          accessibilityLabel={`Mark ${item.text} ${item.completed ? "incomplete" : "complete"}`}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <View
            style={[
              styles.checkbox,
              {
                borderColor:
                  item.completed && isChristmasTheme ? theme.success : theme.accent,
              },
              item.completed && {
                backgroundColor: isChristmasTheme ? theme.success : theme.accent,
              },
            ]}
          >
            {item.completed && <Check size={12} color="#FFFFFF" strokeWidth={3} />}
            <ChristmasSparkleBurst
              triggerSeq={sparkleSeq}
              enabled={Boolean(festiveAnimationsActive)}
            />
          </View>
        </TouchableOpacity>
      )}

      <View style={styles.cardContent}>
        <Text
          style={[
            styles.todoText,
            { color: theme.textPrimary },
            item.completed && [styles.todoTextCompleted, { color: theme.textMuted }],
          ]}
          maxFontSizeMultiplier={1.45}
        >
          {item.text}
        </Text>

        <View style={styles.badgeRow}>
          {item.startedAt && !item.completed ? (
            !selectionMode && canEdit && onToggleStart && !isOptimisticPending ? (
              <TouchableOpacity
                style={[styles.pillBadge, { backgroundColor: theme.accent }]}
                onPress={() => onToggleStart(item, Date.now())}
                accessibilityRole="button"
                accessibilityLabel={`Stop timer for ${item.text}`}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
              >
                <Text style={[styles.pillBadgeText, { color: "#FFFFFF" }]}>
                  {formatElapsedTimerLabel(item.startedAt, now ?? item.startedAt)}
                </Text>
              </TouchableOpacity>
            ) : (
              <View style={[styles.pillBadge, { backgroundColor: theme.accentLight }]}>
                <Text style={[styles.pillBadgeText, { color: theme.accent }]}>
                  {formatElapsedTimerLabel(item.startedAt, now ?? item.startedAt)}
                </Text>
              </View>
            )
          ) : null}

          {item.reminderAt ? (
            <View style={[styles.pillBadge, { backgroundColor: reminderPillBg }]}>
              <Bell size={11} color={reminderPillColor} />
              <Text style={[styles.pillBadgeText, { color: reminderPillColor }]}>
                {formatReminderPillLabel(item.reminderAt, undefined, use24Hour)}
              </Text>
            </View>
          ) : null}

          {item.durationMinutes ? (
            <View style={[styles.pillBadge, { backgroundColor: theme.accentLight }]}>
              <Clock size={11} color={theme.accent} />
              <Text style={[styles.pillBadgeText, { color: theme.accent }]}>
                {item.durationMinutes}m
              </Text>
            </View>
          ) : null}

          {hasUnsavedDraft ? (
            <View
              style={[
                styles.pillBadge,
                {
                  backgroundColor: "rgba(245, 158, 11, 0.18)",
                  borderColor: "rgba(245, 158, 11, 0.35)",
                  borderWidth: 1,
                },
              ]}
              accessibilityLabel={UNSAVED_EDIT_BADGE_LABEL}
            >
              <Text
                style={[
                  styles.pillBadgeText,
                  { color: resolvedMode === "dark" ? "#F59E0B" : "#B45309" },
                ]}
              >
                {UNSAVED_EDIT_BADGE_LABEL}
              </Text>
            </View>
          ) : null}

          {item.pendingDelete ? (
            <View style={[styles.pillBadge, { backgroundColor: "rgba(245, 158, 11, 0.18)" }]}>
              <Text style={[styles.pillBadgeText, { color: "#F59E0B" }]}>
                Delete requested
              </Text>
            </View>
          ) : null}

          {isSlowPending ? (
            <View style={[styles.pillBadge, { backgroundColor: theme.accentLight }]}>
              <ActivityIndicator size="small" color={theme.accent} />
              <Text style={[styles.pillBadgeText, { color: theme.accent }]}>
                Saving…
              </Text>
            </View>
          ) : null}

          {item.recurrence !== "none" && (
            <View style={[styles.pillBadge, { backgroundColor: theme.accentLight }]}>
              <Repeat size={11} color={theme.accent} />
              <Text style={[styles.pillBadgeText, { color: theme.accent }]}>
                {formatRecurrenceLabel(item.recurrence)}
              </Text>
            </View>
          )}

          {subtaskCount > 0 && (
            <TouchableOpacity
              disabled={selectionMode || isOptimisticPending}
              style={[styles.pillBadge, { backgroundColor: theme.accentLight }]}
              onPress={() => {
                if (isOptimisticPending) return;
                onOpenSubtasks(item);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Manage ${completedSubtasks} of ${subtaskCount} subtasks for ${item.text}`}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <ListTree size={11} color={theme.accent} />
              <Text style={[styles.pillBadgeText, { color: theme.accent }]}>
                {completedSubtasks}/{subtaskCount} subtasks
              </Text>
            </TouchableOpacity>
          )}

          {isDraggingPriority && dragPreviewPriority ? (
            <View
              style={[
                styles.pillBadge,
                {
                  backgroundColor:
                    dragPreviewPriority === "none"
                      ? theme.inputBg
                      : priorityColor(dragPreviewPriority, theme) + "22",
                },
              ]}
            >
              <Text
                style={[
                  styles.pillBadgeText,
                  {
                    color:
                      dragPreviewPriority === "none"
                        ? theme.textSecondary
                        : priorityColor(dragPreviewPriority, theme),
                  },
                ]}
              >
                Priority: {PRIORITY_DROP_LABELS[dragPreviewPriority]}
              </Text>
            </View>
          ) : null}

          {isDraggingReorder && dragPreviewLabel ? (
            <View style={[styles.pillBadge, { backgroundColor: theme.accentLight }]}>
              <Text style={[styles.pillBadgeText, { color: theme.accent }]}>
                {dragPreviewLabel}
              </Text>
            </View>
          ) : null}
        </View>
      </View>

      {!selectionMode && canEdit && !item.completed && !item.startedAt && onToggleStart ? (
        <TouchableOpacity
          disabled={isOptimisticPending}
          style={styles.actionBtn}
          onPress={() => {
            if (isOptimisticPending) return;
            onToggleStart(item, Date.now());
          }}
          accessibilityRole="button"
          accessibilityLabel={`Start timer for ${item.text}`}
          hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
        >
          <Play size={16} color={theme.accent} />
        </TouchableOpacity>
      ) : null}

      {!selectionMode && canEdit && (
        <TouchableOpacity
          disabled={isOptimisticPending}
          style={styles.actionBtn}
          onPress={() => {
            if (isOptimisticPending) return;
            onOpenSubtasks(item);
          }}
          accessibilityRole="button"
          accessibilityLabel={`Add or manage subtasks for ${item.text}`}
          hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
        >
          <Plus size={18} color={theme.textMuted} />
        </TouchableOpacity>
      )}

      {isDragEnabled && (
        <View
          style={styles.actionBtn}
          {...panResponder.panHandlers}
          accessibilityRole="adjustable"
          accessibilityLabel={
            canDragReorder
              ? `Drag to reorder ${item.text}`
              : `Drag to change priority for ${item.text}`
          }
        >
          <GripVertical
            size={18}
            color={activeDragging ? theme.accent : theme.textMuted}
          />
        </View>
      )}
    </TouchableOpacity>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  todoCard: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 8,
    gap: 10,
    elevation: 2,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
  },
  checkboxHit: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
    marginTop: -2,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  selectionCheckbox: {
    width: 22,
    height: 22,
    borderRadius: 4,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  cardContent: {
    flex: 1,
    justifyContent: "center",
  },
  todoText: {
    fontSize: typography.md,
    fontWeight: "600",
  },
  todoTextCompleted: {
    textDecorationLine: "line-through",
  },
  badgeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 4,
  },
  pillBadge: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 7,
    gap: 4,
  },
  pillBadgeText: {
    fontSize: typography.xs,
    fontWeight: "600",
  },
  actionBtn: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    alignItems: "center",
    justifyContent: "center",
  },
});
