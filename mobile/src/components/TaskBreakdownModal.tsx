import React, { useState, useMemo, useRef, useLayoutEffect } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  TextInput,
  ScrollView,
  Platform,
  ActivityIndicator,
  Animated,
  PanResponder,
} from "react-native";
import { skipToken, useQuery } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { X, Plus, Minus, Clock, Check, Pencil, GripVertical } from "lucide-react-native";
import {
  TodoItem,
  UNSAVED_EDIT_BADGE_LABEL,
  canDragTaskToReorder,
  hasNonExpiredRecoveredDraftForTodo,
  isTaskOrderFixedBySort,
  resolveListReorderDragOutcome,
  sortTasks,
  splitCompletedTasks,
  type RecoveredTaskDraft,
  type TaskSortMode,
} from "../shared";
import { useTheme } from "../context/ThemeContext";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useToast } from "../context/ToastContext";
import { typography, spacing, MIN_TOUCH_TARGET, getSheetBottomPadding } from "../theme/theme";
import { triggerErrorHaptic } from "../utils/feedback";
import { confirmDiscardIfNeeded } from "../utils/confirmDiscard";
import { createDragHandleGesture } from "../utils/dragHandleGesture";
import { isTempTodoId } from "../utils/optimisticIds";
import { useSetTodoCompleted } from "../hooks/useSetTodoCompleted";
import { useSubtaskMutations } from "../hooks/useSubtaskMutations";
import type { ModalDraftSaveMeta } from "../hooks/useModalDraftRecovery";
import { CompletedSectionHeader } from "./CompletedSectionHeader";
import { SubtaskEditModal } from "./SubtaskEditModal";
import { MobileModal } from "./MobileModal";

interface DraggableSubtaskRowProps {
  st: TodoItem;
  canEdit: boolean;
  parentCompleted: boolean;
  canDrag: boolean;
  isDragging: boolean;
  isPending: boolean;
  isSlowPending: boolean;
  hasUnsavedDraft?: boolean;
  onToggleCompleted: (subtask: TodoItem) => void;
  onEdit: () => void;
  onRemove: (id: string) => void;
  onDragStart: (subtask: TodoItem) => void;
  onDragMove: (subtask: TodoItem, dy: number) => void;
  onDragEnd: (subtask: TodoItem, dy: number) => void;
  onDragCancel: () => void;
}

const DraggableSubtaskRow: React.FC<DraggableSubtaskRowProps> = ({
  st,
  canEdit,
  parentCompleted,
  canDrag,
  isDragging,
  isPending,
  isSlowPending,
  hasUnsavedDraft = false,
  onToggleCompleted,
  onEdit,
  onRemove,
  onDragStart,
  onDragMove,
  onDragEnd,
  onDragCancel,
}) => {
  const { theme, resolvedMode } = useTheme();
  const [translateY] = useState(() => new Animated.Value(0));
  const isOptimisticPending = isTempTodoId(st.id);
  const effectiveCanDrag = canDrag && !isOptimisticPending;

  const [dragGesture] = useState(createDragHandleGesture);
  useLayoutEffect(() => {
    dragGesture.setHandlers(
      effectiveCanDrag
        ? {
            onStart: () => {
              onDragStart(st);
            },
            onMove: (dy) => {
              translateY.setValue(Math.max(-120, Math.min(120, dy * 0.45)));
              onDragMove(st, dy);
            },
            onEnd: (dy) => {
              Animated.spring(translateY, {
                toValue: 0,
                useNativeDriver: true,
              }).start();
              onDragEnd(st, dy);
            },
            onCancel: () => {
              Animated.spring(translateY, {
                toValue: 0,
                useNativeDriver: true,
              }).start();
              onDragCancel();
            },
          }
        : null
    );
  });
  const [panResponder] = useState(() => PanResponder.create(dragGesture.config));

  return (
    <Animated.View
      style={{
        transform: [{ translateY }],
        zIndex: isDragging ? 10 : 0,
      }}
    >
      <View
        style={[
          styles.subtaskRow,
          {
            backgroundColor:
              resolvedMode === "light" ? "#F8FAFC" : "rgba(255,255,255,0.03)",
            borderColor: isDragging ? theme.accent : theme.cardBorder,
          },
          isOptimisticPending && { opacity: 0.72 },
        ]}
      >
        <TouchableOpacity
          disabled={!canEdit || isOptimisticPending || (parentCompleted && st.completed)}
          style={[
            styles.checkboxHit,
            (!canEdit || isPending || isOptimisticPending || (parentCompleted && st.completed)) && {
              opacity: canEdit && !(parentCompleted && st.completed) ? 0.85 : 0.6,
            },
          ]}
          onPress={() => {
            if (isOptimisticPending) return;
            onToggleCompleted(st);
          }}
          accessibilityRole="checkbox"
          accessibilityState={{
            checked: st.completed,
            disabled: !canEdit || isOptimisticPending || (parentCompleted && st.completed),
          }}
          accessibilityLabel={
            parentCompleted && st.completed
              ? "Reopen parent task first to reopen this subtask"
              : `Mark subtask ${st.completed ? "incomplete" : "complete"}`
          }
        >
          <View
            style={[
              styles.checkbox,
              { borderColor: theme.accent },
              st.completed && { backgroundColor: theme.accent },
            ]}
          >
            {st.completed && <Check size={12} color="#FFFFFF" strokeWidth={3} />}
          </View>
        </TouchableOpacity>

        <View style={styles.subtaskContent}>
          <Text
            style={[
              styles.subtaskText,
              { color: theme.textPrimary },
              st.completed && { color: theme.textMuted, textDecorationLine: "line-through" },
            ]}
            maxFontSizeMultiplier={1.4}
          >
            {st.text}
          </Text>
          {st.durationMinutes != null && st.durationMinutes > 0 ? (
            <View style={[styles.durationBadge, { backgroundColor: theme.accentLight }]}>
              <Clock size={10} color={theme.accent} />
              <Text style={[styles.durationBadgeText, { color: theme.accent }]}>
                {st.durationMinutes}m
              </Text>
            </View>
          ) : null}
          {hasUnsavedDraft ? (
            <View
              style={[
                styles.durationBadge,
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
                  styles.durationBadgeText,
                  { color: resolvedMode === "dark" ? "#F59E0B" : "#B45309" },
                ]}
              >
                {UNSAVED_EDIT_BADGE_LABEL}
              </Text>
            </View>
          ) : null}
          {isSlowPending ? (
            <View style={[styles.durationBadge, { backgroundColor: theme.accentLight }]}>
              <ActivityIndicator size="small" color={theme.accent} />
              <Text style={[styles.durationBadgeText, { color: theme.accent }]}>
                Saving…
              </Text>
            </View>
          ) : null}
        </View>

        {canEdit && (
          <View style={styles.subtaskActions}>
            <TouchableOpacity
              disabled={isOptimisticPending}
              style={styles.actionBtn}
              onPress={() => {
                if (isOptimisticPending) return;
                onEdit();
              }}
              accessibilityRole="button"
              accessibilityLabel={`Edit subtask ${st.text}`}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Pencil size={15} color={theme.textMuted} />
            </TouchableOpacity>

            <TouchableOpacity
              disabled={isOptimisticPending}
              style={styles.actionBtn}
              onPress={() => {
                if (isOptimisticPending) return;
                onRemove(st.id);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Remove subtask ${st.text}`}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Minus size={15} color={theme.danger} />
            </TouchableOpacity>

            {effectiveCanDrag ? (
              <View
                style={styles.actionBtn}
                {...panResponder.panHandlers}
                accessibilityRole="adjustable"
                accessibilityLabel={`Drag to reorder subtask ${st.text}`}
              >
                <GripVertical
                  size={16}
                  color={isDragging ? theme.accent : theme.textMuted}
                />
              </View>
            ) : null}
          </View>
        )}
      </View>
    </Animated.View>
  );
};

interface TaskBreakdownModalProps {
  visible: boolean;
  task: TodoItem | null;
  canEdit?: boolean;
  /** The list's sort, so subtasks are ordered the same way as the list. */
  sortMode: TaskSortMode;
  onClose: () => void;
  recoveredDraft?: RecoveredTaskDraft | null;
  recoveredDrafts?: Record<string, RecoveredTaskDraft>;
  reopenSubtaskRequest?: { subtask: TodoItem; seq: number } | null;
  onModalSaveSuccess?: (todo: TodoItem, meta?: ModalDraftSaveMeta) => void;
  onModalSaveError?: (error: unknown, meta: ModalDraftSaveMeta) => void;
  onDiscardDraft?: (todoId?: string) => void;
  onSubtaskModalClose?: (subtaskId?: string) => void;
}

export const TaskBreakdownModal: React.FC<TaskBreakdownModalProps> = ({
  visible,
  task,
  canEdit = true,
  sortMode,
  onClose,
  recoveredDraft,
  recoveredDrafts,
  reopenSubtaskRequest,
  onModalSaveSuccess,
  onModalSaveError,
  onDiscardDraft,
  onSubtaskModalClose,
}) => {
  const { theme, hapticsEnabled } = useTheme();
  const { showError } = useToast();
  const insets = useSafeAreaInsets();
  const [newSubtaskText, setNewSubtaskText] = useState("");
  const [editingSubtask, setEditingSubtask] = useState<TodoItem | null>(null);
  const [draggingSubtaskId, setDraggingSubtaskId] = useState<string | null>(null);
  const [subtaskDragPreviewLabel, setSubtaskDragPreviewLabel] = useState<string | null>(null);
  const lastSubtaskTargetRef = useRef<number | null>(null);

  // The Completed section starts collapsed each time the sheet opens; it isn't remembered.
  const [completedOpen, setCompletedOpen] = useState(false);
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setCompletedOpen(false);
  }

  const [prevReopenSeq, setPrevReopenSeq] = useState<number>(0);
  if (reopenSubtaskRequest && reopenSubtaskRequest.seq !== prevReopenSeq) {
    setPrevReopenSeq(reopenSubtaskRequest.seq);
    setEditingSubtask(reopenSubtaskRequest.subtask);
  }

  const { data: listTodos } = useQuery<TodoItem[]>({
    queryKey: ["todos", task?.listId],
    queryFn: skipToken,
  });

  const subtasks = useMemo(() => {
    if (!task) return [];
    if (listTodos) {
      return sortTasks(listTodos.filter((t) => t.parentId === task.id), sortMode);
    }
    return sortTasks(task.subtasks || [], sortMode);
  }, [task, listTodos, sortMode]);

  const triggerHaptic = () => {
    if (hapticsEnabled && Platform.OS !== "web") {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  };

  const { setCompleted, isPendingId, isSlowPendingId } = useSetTodoCompleted(task?.listId);
  const {
    addSubtaskMutation,
    removeSubtaskMutation,
    updateSubtaskMutation,
    reorderSubtasksMutation,
  } = useSubtaskMutations(task, {
    onAddErrorRollback: (previousText) => {
      setNewSubtaskText((curr) => (curr === "" ? previousText : curr));
    },
    onModalSaveSuccess,
    onModalSaveError,
  });

  const overallDurationMinutes = useMemo(() => {
    return subtasks.reduce((sum, st) => {
      const mins = st.durationMinutes;
      return sum + (typeof mins === "number" && !isNaN(mins) && mins > 0 ? mins : 0);
    }, 0);
  }, [subtasks]);

  const resolvedParent = useMemo(() => {
    if (!task) return null;
    return listTodos?.find((t) => t.id === task.id) ?? task;
  }, [task, listTodos]);
  const isParentCompleted = Boolean(resolvedParent?.completed);

  const handleAddSubtask = () => {
    const trimmed = newSubtaskText.trim();
    if (!trimmed || !canEdit || isParentCompleted) return;
    setNewSubtaskText("");
    addSubtaskMutation.mutate({
      text: trimmed,
      durationMinutes: null,
    });
  };

  if (!task) return null;

  const completedCount = subtasks.filter((st) => st.completed).length;
  const progressPercent =
    subtasks.length > 0 ? Math.round((completedCount / subtasks.length) * 100) : 0;

  // Completed subtasks go in a collapsible section at the bottom, in the list's sort like the rest.
  const { active: activeDrafts, completed: completedDrafts } = splitCompletedTasks(subtasks);

  const handleSubtaskDragStart = (st: TodoItem) => {
    triggerHaptic();
    lastSubtaskTargetRef.current = null;
    setDraggingSubtaskId(st.id);
    setSubtaskDragPreviewLabel(
      isTaskOrderFixedBySort({ sortMode, taskId: st.id, activeSiblings: activeDrafts })
        ? "Can't move in this sort order — switch to Manual in List Details"
        : null
    );
  };

  const handleSubtaskDragMove = (st: TodoItem, dy: number) => {
    if (isTaskOrderFixedBySort({ sortMode, taskId: st.id, activeSiblings: activeDrafts })) {
      lastSubtaskTargetRef.current = null;
      setSubtaskDragPreviewLabel("Can't move in this sort order — switch to Manual in List Details");
      return;
    }
    const outcome = resolveListReorderDragOutcome(activeDrafts, st.id, dy, sortMode, 56);
    if (outcome.kind === "reorder") {
      if (lastSubtaskTargetRef.current !== outcome.targetIndex) {
        lastSubtaskTargetRef.current = outcome.targetIndex;
        triggerHaptic();
      }
      setSubtaskDragPreviewLabel(`Position ${outcome.positionInGroup} of ${outcome.groupSize}`);
    } else {
      lastSubtaskTargetRef.current = null;
      setSubtaskDragPreviewLabel(null);
    }
  };

  const handleSubtaskDragEnd = (st: TodoItem, dy: number) => {
    lastSubtaskTargetRef.current = null;
    setDraggingSubtaskId(null);
    setSubtaskDragPreviewLabel(null);
    if (isTempTodoId(st.id)) return;
    const outcome = resolveListReorderDragOutcome(activeDrafts, st.id, dy, sortMode, 56);
    if (outcome.kind === "reorder") {
      reorderSubtasksMutation.mutate({ orderedIds: outcome.orderedIds });
    }
  };

  const handleSubtaskDragCancel = () => {
    lastSubtaskTargetRef.current = null;
    setDraggingSubtaskId(null);
    setSubtaskDragPreviewLabel(null);
  };

  const requestClose = () => {
    confirmDiscardIfNeeded(newSubtaskText.trim().length > 0, () => {
      setNewSubtaskText("");
      onClose();
    });
  };

  const renderSubtaskRow = (st: TodoItem) => {
    const canDrag = canDragTaskToReorder({
      canEdit,
      sortMode,
      task: st,
      activeSiblings: activeDrafts,
    });
    return (
      <DraggableSubtaskRow
        key={st.id}
        st={st}
        canEdit={canEdit}
        parentCompleted={isParentCompleted}
        canDrag={canDrag}
        isDragging={draggingSubtaskId === st.id}
        isPending={isPendingId(st.id)}
        isSlowPending={isSlowPendingId(st.id)}
        hasUnsavedDraft={
          recoveredDrafts ? hasNonExpiredRecoveredDraftForTodo(recoveredDrafts, st.id) : false
        }
        onToggleCompleted={(target) => {
          if (!canEdit || isTempTodoId(target.id)) return;
          if (isParentCompleted && target.completed) {
            triggerErrorHaptic(hapticsEnabled);
            showError("Reopen the parent task first.");
            return;
          }
          setCompleted({ id: target.id, completed: target.completed });
        }}
        onEdit={() => {
          if (isTempTodoId(st.id)) return;
          triggerHaptic();
          setEditingSubtask(st);
        }}
        onRemove={(id) => {
          if (isTempTodoId(id)) return;
          removeSubtaskMutation.mutate(id);
        }}
        onDragStart={handleSubtaskDragStart}
        onDragMove={handleSubtaskDragMove}
        onDragEnd={handleSubtaskDragEnd}
        onDragCancel={handleSubtaskDragCancel}
      />
    );
  };

  return (
    <MobileModal
      visible={visible}
      onRequestClose={requestClose}
      dismissAccessibilityLabel="Dismiss breakdown"
      contentStyle={[
        styles.modalCard,
        {
          backgroundColor: theme.surface,
          borderColor: theme.cardBorder,
          paddingBottom: getSheetBottomPadding(insets.bottom, spacing.lg),
        },
      ]}
    >
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.taskTitle, { color: theme.textPrimary }]} maxFontSizeMultiplier={1.35}>
                {task.text}
              </Text>
              <View style={styles.durationRow}>
                <Clock size={14} color={theme.accent} />
                <Text style={[styles.durationText, { color: theme.textSecondary }]}>
                  overall duration: <Text style={styles.boldDuration}>{overallDurationMinutes} min.</Text>
                </Text>
              </View>
            </View>
            <TouchableOpacity
              style={styles.closeBtn}
              onPress={requestClose}
              accessibilityRole="button"
              accessibilityLabel="Close breakdown"
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <X size={20} color={theme.textMuted} />
            </TouchableOpacity>
          </View>

          <View style={[styles.progressTrack, { backgroundColor: theme.inputBg }]}>
            <View
              style={[
                styles.progressBar,
                { backgroundColor: theme.accent, width: `${progressPercent}%` },
              ]}
            />
          </View>

          <View style={styles.sectionHeaderRow}>
            <Text style={[styles.sectionTitle, { color: theme.textMuted }]}>
              SUBTASKS ({completedCount}/{subtasks.length})
            </Text>
            {subtaskDragPreviewLabel ? (
              <Text style={[styles.reorderPreviewText, { color: theme.accent }]}>
                {subtaskDragPreviewLabel}
              </Text>
            ) : null}
          </View>

          {canEdit && activeDrafts.length >= 2 && sortMode !== "manual" ? (
            <Text style={[styles.reorderHintText, { color: theme.textMuted }]}>
              Reordering moves tied subtasks here — switch to Manual in List Details to order freely.
            </Text>
          ) : null}

          <ScrollView
            style={styles.subtaskList}
            scrollEnabled={!draggingSubtaskId}
            contentContainerStyle={{ paddingBottom: 8, flexGrow: 1 }}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            {subtasks.length === 0 ? (
              <View style={styles.emptyContainer}>
                <Text style={[styles.emptyText, { color: theme.textMuted }]}>
                  No subtasks added yet. Break down this task below!
                </Text>
              </View>
            ) : (
              <>
                {activeDrafts.map(renderSubtaskRow)}
                {completedDrafts.length > 0 ? (
                  <CompletedSectionHeader
                    count={completedDrafts.length}
                    expanded={completedOpen}
                    itemLabel="subtasks"
                    onToggle={() => {
                      triggerHaptic();
                      setCompletedOpen((open) => !open);
                    }}
                  />
                ) : null}
                {completedOpen ? completedDrafts.map(renderSubtaskRow) : null}
              </>
            )}
          </ScrollView>

          {canEdit && !isParentCompleted ? (
            <View style={[styles.addInputRow, { borderColor: theme.inputBorder }]}>
              <TextInput
                style={[
                  styles.textInputFlex,
                  {
                    color: theme.textPrimary,
                    backgroundColor: theme.inputBg,
                    borderColor: theme.inputBorder,
                  },
                ]}
                placeholder="New subtask step..."
                placeholderTextColor={theme.inputPlaceholder}
                value={newSubtaskText}
                onChangeText={setNewSubtaskText}
                accessibilityLabel="New subtask text"
                onSubmitEditing={handleAddSubtask}
                returnKeyType="done"
              />
              <TouchableOpacity
                style={[
                  styles.addBtn,
                  {
                    backgroundColor: theme.accent,
                    opacity: !newSubtaskText.trim() ? 0.7 : 1,
                  },
                ]}
                onPress={handleAddSubtask}
                disabled={!newSubtaskText.trim()}
                accessibilityRole="button"
                accessibilityLabel="Add subtask"
              >
                <Plus size={18} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
          ) : canEdit && isParentCompleted ? (
            <Text style={[styles.reorderHintText, { color: theme.textMuted, paddingVertical: 8 }]}>
              Reopen the parent task first to add or reopen subtasks.
            </Text>
          ) : null}

          <TouchableOpacity
            style={[styles.saveBtn, { backgroundColor: theme.accent }]}
            onPress={requestClose}
            accessibilityRole="button"
            accessibilityLabel="Done"
          >
            <Text style={styles.saveBtnText}>Done</Text>
          </TouchableOpacity>
      <SubtaskEditModal
        visible={!!editingSubtask}
        subtask={editingSubtask}
        recoveredDraft={
          editingSubtask
            ? (recoveredDrafts?.[editingSubtask.id] ??
              (recoveredDraft?.todoId === editingSubtask.id ? recoveredDraft : null))
            : null
        }
        onDiscardDraft={() => editingSubtask && onDiscardDraft?.(editingSubtask.id)}
        onClose={() => {
          const closedId = editingSubtask?.id;
          setEditingSubtask(null);
          onSubtaskModalClose?.(closedId);
        }}
        onSave={({ id, text, durationMinutes }, editMeta) => {
          if (isTempTodoId(id)) return;
          if (editMeta) {
            if (editMeta.dirtyFields.length === 0) {
              if (
                recoveredDrafts?.[id] ||
                recoveredDraft?.todoId === id
              ) {
                onDiscardDraft?.(id);
              }
              return;
            }
            updateSubtaskMutation.mutate({
              id,
              ...editMeta.payload,
              modalDraft: {
                kind: "subtask",
                todoId: id,
                listId: task.listId,
                dirtyFields: editMeta.dirtyFields,
                draftValues: editMeta.draftValues,
                baseFields: editMeta.baseFields,
                fromDraftSavedAt: editMeta.fromDraftSavedAt,
              },
            });
            return;
          }
          updateSubtaskMutation.mutate({ id, text, durationMinutes });
        }}
      />
    </MobileModal>
  );
};

const styles = StyleSheet.create({
  modalCard: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: spacing.lg,
    maxHeight: "90%",
    minHeight: "55%",
    borderWidth: 1,
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.2,
    shadowRadius: 16,
    elevation: 10,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  taskTitle: {
    fontSize: typography.xl,
    fontWeight: "700",
    marginBottom: 4,
  },
  durationRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  durationText: {
    fontSize: typography.sm,
    fontWeight: "500",
  },
  boldDuration: {
    fontWeight: "700",
  },
  closeBtn: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    alignItems: "center",
    justifyContent: "center",
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    overflow: "hidden",
    marginBottom: 16,
  },
  progressBar: {
    height: "100%",
    borderRadius: 3,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginBottom: 6,
  },
  sectionTitle: {
    fontSize: typography.xs,
    fontWeight: "700",
    letterSpacing: 1,
  },
  reorderPreviewText: {
    fontSize: typography.xs,
    fontWeight: "700",
  },
  reorderHintText: {
    fontSize: typography.xs,
    lineHeight: 16,
    marginBottom: 8,
  },
  subtaskList: {
    flexGrow: 1,
    flexShrink: 1,
    marginBottom: 12,
  },
  emptyContainer: {
    paddingVertical: 16,
    alignItems: "center",
  },
  emptyText: {
    fontSize: typography.sm,
    textAlign: "center",
  },
  subtaskRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 8,
    gap: 10,
  },
  checkboxHit: {
    width: MIN_TOUCH_TARGET - 8,
    height: MIN_TOUCH_TARGET - 8,
    alignItems: "center",
    justifyContent: "center",
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  subtaskContent: {
    flex: 1,
    justifyContent: "center",
    gap: 4,
  },
  subtaskText: {
    fontSize: typography.sm,
    fontWeight: "500",
    lineHeight: 20,
  },
  durationBadge: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  durationBadgeText: {
    fontSize: typography.xs,
    fontWeight: "600",
  },
  subtaskActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  actionBtn: {
    width: MIN_TOUCH_TARGET - 8,
    height: MIN_TOUCH_TARGET - 8,
    alignItems: "center",
    justifyContent: "center",
  },
  addInputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 16,
    borderTopWidth: 1,
    paddingTop: 12,
  },
  textInputFlex: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: typography.sm,
    minHeight: MIN_TOUCH_TARGET,
  },
  addBtn: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  saveBtn: {
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: "center",
    minHeight: MIN_TOUCH_TARGET,
  },
  saveBtnText: {
    color: "#FFFFFF",
    fontSize: typography.md,
    fontWeight: "700",
  },
});
