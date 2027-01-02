import React, { useLayoutEffect, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Animated,
  PanResponder,
  ActivityIndicator,
} from 'react-native';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  ListTree,
  Repeat,
  Bell,
  GripVertical,
} from 'lucide-react-native';
import {
  PRIORITY_DROP_LABELS,
  UNSAVED_EDIT_BADGE_LABEL,
  findCaseInsensitiveMatches,
  formatElapsedTimerLabel,
  formatRecurrenceLabel,
  getSmartViewBounds,
  isReminderTimePassedToday,
  resolvePriorityFromVerticalOffset,
  splitHighlightSegments,
  type PriorityLevel,
  type TodoItem,
} from '../shared';
import { useTheme } from '../context/ThemeContext';
import { useTimeFormatPreference } from '../hooks/useTimeFormatPreference';
import { ChristmasSparkleBurst } from './ChristmasSparkleBurst';
import { useSubtaskLayoutTransition } from './SubtaskLayoutTransition';
import { typography } from '../theme/theme';
import { createDragHandleGesture } from '../utils/dragHandleGesture';
import { formatReminderPillLabel, priorityColor } from '../utils/format';
import { isTempTodoId } from '../utils/optimisticIds';

const CHECKBOX_HIT_SIZE = 26;
const CHECKBOX_HIT_SLOP = { top: 9, bottom: 9, left: 9, right: 9 };
const COMPACT_ACTION_SIZE = 28;
const COMPACT_ACTION_HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 8 };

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
  onOpenSubtasks?: (item: TodoItem) => void;
  /** Inline subtask row props (#295). */
  isSubtask?: boolean;
  parentTitle?: string;
  parentCompleted?: boolean;
  searchQuery?: string;
  subtasksExpanded?: boolean;
  /** Whether an indented subtask should animate its entry transition (false on scroll remounts). */
  animateSubtaskEntry?: boolean;
  onToggleSubtasksExpanded?: (item: TodoItem) => void;
  hasUnsavedDraft?: boolean;
  reorderMode?: boolean;
  onRowLayout?: (taskId: string, height: number) => void;
  selectionMode?: boolean;
  isSelected?: boolean;
  isSelectable?: boolean;
  onToggleSelect?: (item: TodoItem) => void;
  onEnterSelectionMode?: (item: TodoItem) => void;
}

/** One task or indented subtask card in a list: checkbox, highlighted title, badges, priority edge stripe, timer, and '+' subtask action. */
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
  isSubtask = false,
  parentTitle,
  parentCompleted = false,
  searchQuery = '',
  subtasksExpanded = false,
  animateSubtaskEntry = true,
  onToggleSubtasksExpanded,
  hasUnsavedDraft = false,
  reorderMode = false,
  onRowLayout,
  selectionMode = false,
  isSelected = false,
  isSelectable = false,
  onToggleSelect,
  onEnterSelectionMode,
}) => {
  const { theme, resolvedMode, isChristmasTheme, festiveAnimationsActive, reduceMotionEnabled } =
    useTheme();
  const { use24Hour } = useTimeFormatPreference();
  const [translateY] = useState(() => new Animated.Value(0));
  const [sparkleSeq, setSparkleSeq] = useState(0);
  const isOptimisticPending = isTempTodoId(item.id);
  const effectiveCanDragPriority = !isSubtask && canDragPriority;
  const isDragEnabled =
    reorderMode &&
    !selectionMode &&
    !isOptimisticPending &&
    (canDragReorder || effectiveCanDragPriority);
  const activeDragging =
    reorderMode && !selectionMode && (isDraggingReorder || (!isSubtask && isDraggingPriority));
  const cannotReopenUnderCompletedParent = isSubtask && parentCompleted && item.completed;
  const effectiveCanToggleSubtasks = Boolean(onToggleSubtasksExpanded || onOpenSubtasks);
  const highlightRanges = searchQuery.trim()
    ? findCaseInsensitiveMatches(item.text, searchQuery)
    : [];
  const titleSegments =
    highlightRanges.length > 0 ? splitHighlightSegments(item.text, highlightRanges) : null;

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
        : null,
    );
  });
  const [panResponder] = useState(() => PanResponder.create(dragGesture.config));

  const subtaskCount = item.subtasks?.length || 0;
  const completedSubtasks = item.subtasks?.filter((s) => s.completed).length || 0;
  const subtaskTransitionStyle = useSubtaskLayoutTransition({
    isSubtask,
    subtasksExpanded,
    hasSubtasks: subtaskCount > 0,
    reduceMotionEnabled,
    animateEntry: animateSubtaskEntry,
  });
  const prio: PriorityLevel =
    isDraggingPriority && dragPreviewPriority ? dragPreviewPriority : item.priority || 'none';
  const hasPriorityStripe = prio !== 'none';
  const reminderTimingState = (() => {
    if (item.completed || !item.reminderAt || now == null) {
      return 'default' as const;
    }
    const bounds = getSmartViewBounds(now, timeZone);
    if (item.reminderAt < bounds.startOfToday) {
      return 'overdue' as const;
    }
    if (
      isReminderTimePassedToday(
        { completed: item.completed, reminderAt: item.reminderAt },
        now,
        timeZone,
        bounds,
      )
    ) {
      return 'passed_today' as const;
    }
    return 'default' as const;
  })();
  const warningColor = theme.warning ?? '#F59E0B';
  const reminderPillBg =
    reminderTimingState === 'overdue'
      ? `${theme.danger}22`
      : reminderTimingState === 'passed_today'
        ? `${warningColor}22`
        : theme.accentLight;
  const reminderPillColor =
    reminderTimingState === 'overdue'
      ? theme.danger
      : reminderTimingState === 'passed_today'
        ? warningColor
        : theme.accent;
  const hasAnyBadge = Boolean(
    (item.startedAt && !item.completed) ||
    (!isSubtask && item.reminderAt) ||
    item.durationMinutes ||
    hasUnsavedDraft ||
    item.pendingDelete ||
    isSlowPending ||
    (!isSubtask && item.recurrence !== 'none') ||
    (!isSubtask && subtaskCount > 0) ||
    (!isSubtask && isDraggingPriority && dragPreviewPriority) ||
    (isDraggingReorder && dragPreviewLabel),
  );

  return (
    <Animated.View
      onLayout={onRowLayout ? (e) => onRowLayout(item.id, e.nativeEvent.layout.height) : undefined}
      style={[
        isSubtask && styles.subtaskIndentWrapper,
        subtaskTransitionStyle,
        {
          transform: [{ translateY }],
          zIndex: activeDragging ? 10 : 0,
        },
      ]}
    >
      {isSubtask ? (
        <View
          style={[styles.subtaskConnector, { backgroundColor: theme.cardBorder }]}
          pointerEvents="none"
        />
      ) : null}
      <TouchableOpacity
        testID={`task-row-${item.id}`}
        activeOpacity={0.8}
        disabled={
          activeDragging || isOptimisticPending || reorderMode || (selectionMode && !isSelectable)
        }
        style={[
          styles.todoCard,
          isSubtask && styles.subtaskCard,
          {
            backgroundColor: selectionMode && isSelected ? theme.cardActiveBg : theme.cardBg,
            borderColor:
              activeDragging || (selectionMode && isSelected) ? theme.accent : theme.cardBorder,
            shadowColor: theme.shadowColor,
            borderLeftWidth: hasPriorityStripe ? 4 : 1,
            borderLeftColor: hasPriorityStripe ? priorityColor(prio, theme) : theme.cardBorder,
          },
          (isOptimisticPending || (selectionMode && !isSelectable)) && { opacity: 0.6 },
        ]}
        onPress={() => {
          if (reorderMode) return;
          if (selectionMode) {
            if (isSelectable) {
              onToggleSelect?.(item);
            }
            return;
          }
          onEdit(item);
        }}
        onLongPress={() => {
          if (isSubtask || selectionMode || reorderMode || !isSelectable || isOptimisticPending) {
            return;
          }
          onEnterSelectionMode?.(item);
        }}
        accessibilityRole={selectionMode ? 'checkbox' : 'button'}
        accessibilityState={
          reorderMode
            ? { disabled: true }
            : selectionMode
              ? { checked: isSelected, disabled: !isSelectable }
              : undefined
        }
        accessibilityLabel={
          reorderMode
            ? isSubtask
              ? parentTitle
                ? `Reorder subtask ${item.text} of ${parentTitle}`
                : `Reorder subtask ${item.text}`
              : `Reorder task ${item.text}`
            : selectionMode
              ? `${isSelected ? 'Deselect' : 'Select'} task ${item.text}`
              : isSubtask
                ? parentTitle
                  ? `Subtask of ${parentTitle}: ${item.text}`
                  : `Edit subtask ${item.text}`
                : `Edit task ${item.text}`
        }
      >
        {selectionMode ? (
          <TouchableOpacity
            testID={`task-select-checkbox-${item.id}`}
            disabled={!isSelectable || isOptimisticPending}
            style={[styles.checkboxHit, isSubtask && styles.subtaskCheckboxHit]}
            onPress={() => {
              if (!isSelectable || isOptimisticPending) return;
              onToggleSelect?.(item);
            }}
            accessibilityRole="checkbox"
            accessibilityState={{
              checked: isSelected,
              disabled: !isSelectable || isOptimisticPending,
            }}
            accessibilityLabel={`${isSelected ? 'Deselect' : 'Select'} ${item.text}`}
            hitSlop={CHECKBOX_HIT_SLOP}
          >
            <View
              style={[
                styles.selectionCheckbox,
                {
                  borderColor: isSelected ? theme.accent : theme.textMuted,
                  backgroundColor: isSelected ? theme.accent : 'transparent',
                },
              ]}
            >
              {isSelected ? <Check size={13} color="#FFFFFF" strokeWidth={3} /> : null}
            </View>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            disabled={
              reorderMode || !canEdit || isOptimisticPending || cannotReopenUnderCompletedParent
            }
            style={[
              styles.checkboxHit,
              isSubtask && styles.subtaskCheckboxHit,
              (reorderMode ||
                !canEdit ||
                isPending ||
                isOptimisticPending ||
                cannotReopenUnderCompletedParent) && {
                opacity: !reorderMode && canEdit && !cannotReopenUnderCompletedParent ? 0.85 : 0.6,
              },
            ]}
            onPress={() => {
              if (
                reorderMode ||
                !canEdit ||
                isOptimisticPending ||
                cannotReopenUnderCompletedParent
              )
                return;
              const hasOpenSubtasks = !isSubtask && (item.subtasks ?? []).some((s) => !s.completed);
              if (!item.completed && !hasOpenSubtasks && festiveAnimationsActive) {
                setSparkleSeq((s) => s + 1);
              }
              onToggleCompleted(item);
            }}
            accessibilityRole="checkbox"
            accessibilityState={{
              checked: item.completed,
              disabled:
                reorderMode || !canEdit || isOptimisticPending || cannotReopenUnderCompletedParent,
            }}
            accessibilityLabel={
              cannotReopenUnderCompletedParent
                ? 'Reopen parent task first to reopen this subtask'
                : isSubtask
                  ? parentTitle
                    ? `Mark subtask ${item.text} of ${parentTitle} ${item.completed ? 'incomplete' : 'complete'}`
                    : `Mark subtask ${item.text} ${item.completed ? 'incomplete' : 'complete'}`
                  : `Mark ${item.text} ${item.completed ? 'incomplete' : 'complete'}`
            }
            hitSlop={CHECKBOX_HIT_SLOP}
          >
            <View
              style={[
                styles.checkbox,
                isSubtask && styles.subtaskCheckbox,
                {
                  borderColor: item.completed && isChristmasTheme ? theme.success : theme.accent,
                },
                item.completed && {
                  backgroundColor: isChristmasTheme ? theme.success : theme.accent,
                },
              ]}
            >
              {item.completed && (
                <Check size={isSubtask ? 11 : 12} color="#FFFFFF" strokeWidth={3} />
              )}
              <ChristmasSparkleBurst triggerSeq={sparkleSeq} enabled={festiveAnimationsActive} />
            </View>
          </TouchableOpacity>
        )}

        <View style={styles.cardContent}>
          <Text
            style={[
              styles.todoText,
              isSubtask && styles.subtaskText,
              { color: theme.textPrimary },
              item.completed && [styles.todoTextCompleted, { color: theme.textMuted }],
            ]}
            numberOfLines={1}
            ellipsizeMode="tail"
            maxFontSizeMultiplier={1.45}
          >
            {titleSegments
              ? titleSegments.map((seg, idx) =>
                  seg.matched ? (
                    <Text
                      key={idx}
                      testID="task-row-title-highlight"
                      style={{
                        backgroundColor: theme.accentLight,
                        color: theme.accent,
                        fontWeight: '700',
                      }}
                    >
                      {seg.text}
                    </Text>
                  ) : (
                    seg.text
                  ),
                )
              : item.text}
          </Text>

          {hasAnyBadge ? (
            <View style={styles.badgeRow}>
              {item.startedAt && !item.completed ? (
                !selectionMode &&
                !reorderMode &&
                canEdit &&
                onToggleStart &&
                !isOptimisticPending ? (
                  <TouchableOpacity
                    style={[styles.pillBadge, { backgroundColor: theme.accent }]}
                    onPress={() => onToggleStart(item, Date.now())}
                    accessibilityRole="button"
                    accessibilityLabel={`Stop timer for ${item.text}`}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  >
                    <Text style={[styles.pillBadgeText, { color: '#FFFFFF' }]}>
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

              {!isSubtask && item.reminderAt ? (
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
                      backgroundColor: 'rgba(245, 158, 11, 0.18)',
                      borderColor: 'rgba(245, 158, 11, 0.35)',
                      borderWidth: 1,
                    },
                  ]}
                  accessibilityLabel={UNSAVED_EDIT_BADGE_LABEL}
                >
                  <Text
                    style={[
                      styles.pillBadgeText,
                      { color: resolvedMode === 'dark' ? '#F59E0B' : '#B45309' },
                    ]}
                  >
                    {UNSAVED_EDIT_BADGE_LABEL}
                  </Text>
                </View>
              ) : null}

              {item.pendingDelete ? (
                <View style={[styles.pillBadge, { backgroundColor: 'rgba(245, 158, 11, 0.18)' }]}>
                  <Text style={[styles.pillBadgeText, { color: '#F59E0B' }]}>Delete requested</Text>
                </View>
              ) : null}

              {isSlowPending ? (
                <View style={[styles.pillBadge, { backgroundColor: theme.accentLight }]}>
                  <ActivityIndicator size="small" color={theme.accent} />
                  <Text style={[styles.pillBadgeText, { color: theme.accent }]}>Saving…</Text>
                </View>
              ) : null}

              {!isSubtask && item.recurrence !== 'none' && (
                <View style={[styles.pillBadge, { backgroundColor: theme.accentLight }]}>
                  <Repeat size={11} color={theme.accent} />
                  <Text style={[styles.pillBadgeText, { color: theme.accent }]}>
                    {formatRecurrenceLabel(item.recurrence)}
                  </Text>
                </View>
              )}

              {!isSubtask &&
                subtaskCount > 0 &&
                (effectiveCanToggleSubtasks ? (
                  <TouchableOpacity
                    testID={`task-subtask-toggle-${item.id}`}
                    disabled={selectionMode || reorderMode || isOptimisticPending}
                    style={[styles.pillBadge, { backgroundColor: theme.accentLight }]}
                    onPress={() => {
                      if (selectionMode || reorderMode || isOptimisticPending) return;
                      if (onToggleSubtasksExpanded) {
                        onToggleSubtasksExpanded(item);
                      } else {
                        onOpenSubtasks?.(item);
                      }
                    }}
                    accessibilityRole="button"
                    accessibilityState={{
                      expanded: subtasksExpanded,
                      disabled: selectionMode || reorderMode || isOptimisticPending,
                    }}
                    accessibilityLabel={`${subtasksExpanded ? 'Collapse' : 'Expand'} ${completedSubtasks} of ${subtaskCount} subtasks for ${item.text}`}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  >
                    <ListTree size={11} color={theme.accent} />
                    <Text style={[styles.pillBadgeText, { color: theme.accent }]}>
                      {completedSubtasks}/{subtaskCount} subtasks
                    </Text>
                    {subtasksExpanded ? (
                      <ChevronDown size={11} color={theme.accent} />
                    ) : (
                      <ChevronRight size={11} color={theme.accent} />
                    )}
                  </TouchableOpacity>
                ) : (
                  <View
                    testID={`task-subtask-toggle-${item.id}`}
                    style={[
                      styles.pillBadge,
                      { backgroundColor: theme.accentLight, opacity: 0.72 },
                    ]}
                    accessibilityLabel={`${completedSubtasks} of ${subtaskCount} subtasks for ${item.text}`}
                  >
                    <ListTree size={11} color={theme.accent} />
                    <Text style={[styles.pillBadgeText, { color: theme.accent }]}>
                      {completedSubtasks}/{subtaskCount} subtasks
                    </Text>
                  </View>
                ))}

              {!isSubtask && isDraggingPriority && dragPreviewPriority ? (
                <View
                  style={[
                    styles.pillBadge,
                    {
                      backgroundColor:
                        dragPreviewPriority === 'none'
                          ? theme.inputBg
                          : priorityColor(dragPreviewPriority, theme) + '22',
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.pillBadgeText,
                      {
                        color:
                          dragPreviewPriority === 'none'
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
          ) : null}
        </View>

        {isDragEnabled && (
          <TouchableOpacity
            testID={`task-drag-handle-${item.id}`}
            activeOpacity={0.75}
            style={styles.actionBtn}
            hitSlop={COMPACT_ACTION_HIT_SLOP}
            {...panResponder.panHandlers}
            accessibilityRole="adjustable"
            accessibilityLabel={
              canDragReorder
                ? isSubtask
                  ? `Drag to reorder subtask ${item.text}`
                  : `Drag to reorder ${item.text}`
                : `Drag to change priority for ${item.text}`
            }
          >
            <GripVertical size={18} color={activeDragging ? theme.accent : theme.textMuted} />
          </TouchableOpacity>
        )}
      </TouchableOpacity>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  subtaskIndentWrapper: {
    marginLeft: 24,
    paddingLeft: 10,
    position: 'relative',
  },
  subtaskConnector: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 6,
    width: 2,
    borderRadius: 1,
  },
  todoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 6,
    gap: 8,
    elevation: 2,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
  },
  subtaskCard: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 14,
    elevation: 1,
    shadowOpacity: 0.04,
  },
  checkboxHit: {
    width: CHECKBOX_HIT_SIZE,
    height: CHECKBOX_HIT_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
    marginTop: -3,
  },
  subtaskCheckboxHit: {
    marginTop: -4,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subtaskCheckbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
  },
  selectionCheckbox: {
    width: 22,
    height: 22,
    borderRadius: 4,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardContent: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  todoText: {
    fontSize: typography.md,
    fontWeight: '600',
  },
  subtaskText: {
    fontSize: typography.sm,
    fontWeight: '500',
  },
  todoTextCompleted: {
    textDecorationLine: 'line-through',
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  pillBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 7,
    gap: 4,
  },
  pillBadgeText: {
    fontSize: typography.xs,
    fontWeight: '600',
  },
  actionBtn: {
    width: COMPACT_ACTION_SIZE,
    height: COMPACT_ACTION_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
