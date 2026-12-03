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
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { X, Plus, Minus, Clock, Check, Pencil, GripVertical } from "lucide-react-native";
import {
  TodoItem,
  applyOptimisticReorder,
  canDragTaskToReorder,
  isTaskOrderFixedBySort,
  resolveListReorderDragOutcome,
  sortTasks,
  splitCompletedTasks,
  type TaskSortMode,
} from "../shared";
import { apiClient } from "../api/client";
import { useTheme } from "../context/ThemeContext";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useToast } from "../context/ToastContext";
import { typography, spacing, MIN_TOUCH_TARGET, getSheetBottomPadding } from "../theme/theme";
import { getErrorMessage, triggerErrorHaptic } from "../utils/feedback";
import { confirmDiscardIfNeeded } from "../utils/confirmDiscard";
import { createDragHandleGesture } from "../utils/dragHandleGesture";
import {
  advanceTaskBaseline,
  findTodoInCache,
  formatRollbackError,
  patchTodosCache,
  restoreTodoInCache,
  type TaskBaselineSnapshot,
  useSetTodoCompleted,
} from "../hooks/useSetTodoCompleted";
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

  const [dragGesture] = useState(createDragHandleGesture);
  useLayoutEffect(() => {
    dragGesture.setHandlers(
      canDrag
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
        ]}
      >
        <TouchableOpacity
          disabled={!canEdit || (parentCompleted && st.completed)}
          style={[
            styles.checkboxHit,
            (!canEdit || isPending || (parentCompleted && st.completed)) && {
              opacity: canEdit && !(parentCompleted && st.completed) ? 0.85 : 0.6,
            },
          ]}
          onPress={() => onToggleCompleted(st)}
          accessibilityRole="checkbox"
          accessibilityState={{
            checked: st.completed,
            disabled: !canEdit || (parentCompleted && st.completed),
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
              style={styles.actionBtn}
              onPress={onEdit}
              accessibilityRole="button"
              accessibilityLabel={`Edit subtask ${st.text}`}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Pencil size={15} color={theme.textMuted} />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.actionBtn}
              onPress={() => onRemove(st.id)}
              accessibilityRole="button"
              accessibilityLabel={`Remove subtask ${st.text}`}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Minus size={15} color={theme.danger} />
            </TouchableOpacity>

            {canDrag ? (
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
}

export const TaskBreakdownModal: React.FC<TaskBreakdownModalProps> = ({
  visible,
  task,
  canEdit = true,
  sortMode,
  onClose,
}) => {
  const { theme, hapticsEnabled } = useTheme();
  const { showError, showToast } = useToast();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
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

  const { data: listTodos } = useQuery<TodoItem[]>({
    queryKey: ["todos", task?.listId],
    enabled: !!task?.listId,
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

  const onErr = (e: unknown, fallback: string) => {
    triggerErrorHaptic(hapticsEnabled);
    showError(getErrorMessage(e, fallback));
  };

  const addSubtaskMutation = useMutation({
    mutationFn: async ({ text, durationMinutes }: { text: string; durationMinutes: number | null }) => {
      if (!task) return;
      await apiClient.post("/api/v1/todos", {
        text,
        listId: task.listId,
        parentId: task.id,
        durationMinutes,
      });
    },
    onSuccess: () => {
      triggerHaptic();
      if (task) {
        queryClient.invalidateQueries({ queryKey: ["todos", task.listId] });
      }
      setNewSubtaskText("");
    },
    onError: (e) => onErr(e, "Couldn't add subtask"),
  });

  const { setCompleted, isPendingId, isSlowPendingId } = useSetTodoCompleted(task?.listId);
  const subtaskSeqByIdRef = useRef<Map<string, number>>(new Map());
  const subtaskInFlightCountRef = useRef<Map<string, number>>(new Map());
  const subtaskHadOverlapByIdRef = useRef<Map<string, boolean>>(new Map());
  const subtaskNeedsReconcileRef = useRef(false);
  const totalSubtaskInFlightRef = useRef(0);
  const subtaskBaselineByIdRef = useRef<Map<string, TaskBaselineSnapshot>>(new Map());

  const removeSubtaskMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiClient.delete(`/api/v1/todos/${id}`);
      return {
        pendingApproval: Boolean(res.data?.pendingApproval),
        message: res.data?.message as string | undefined,
      };
    },
    onSuccess: (result) => {
      triggerHaptic();
      if (result.pendingApproval) {
        showToast(
          result.message || "Delete request sent. The list owner must approve it.",
          "info"
        );
      }
      if (task) {
        queryClient.invalidateQueries({ queryKey: ["todos", task.listId] });
        queryClient.invalidateQueries({ queryKey: ["delete-requests", task.listId] });
      }
    },
    onError: (e) => onErr(e, "Couldn't remove subtask"),
  });

  type UpdateSubtaskVars = {
    id: string;
    text?: string;
    durationMinutes?: number | null;
  };
  type UpdateSubtaskContext = { seq: number; listId: string | undefined };

  const updateSubtaskMutation = useMutation<
    TodoItem | undefined,
    unknown,
    UpdateSubtaskVars,
    UpdateSubtaskContext
  >({
    mutationFn: async ({ id, text, durationMinutes }: UpdateSubtaskVars) => {
      const payload: Record<string, unknown> = {};
      if (text !== undefined) payload.text = text;
      if (durationMinutes !== undefined) payload.durationMinutes = durationMinutes;
      const res = await apiClient.put(`/api/v1/todos/${id}`, payload);
      return res.data?.todo as TodoItem | undefined;
    },
    onMutate: async ({ id, text, durationMinutes }) => {
      const listId = task?.listId;
      const seq = (subtaskSeqByIdRef.current.get(id) ?? 0) + 1;
      subtaskSeqByIdRef.current.set(id, seq);

      const prevCount = subtaskInFlightCountRef.current.get(id) ?? 0;
      if (prevCount > 0) {
        subtaskHadOverlapByIdRef.current.set(id, true);
      }
      if (!subtaskBaselineByIdRef.current.has(id) && listId) {
        const listSnapshot = queryClient.getQueryData<TodoItem[]>(["todos", listId]);
        const itemSnapshot = findTodoInCache(listSnapshot, id);
        subtaskBaselineByIdRef.current.set(id, { listSnapshot, itemSnapshot });
      }
      subtaskInFlightCountRef.current.set(id, prevCount + 1);
      totalSubtaskInFlightRef.current += 1;

      const applyOptimistic = () => {
        if (!listId) return;
        queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
          patchTodosCache(old, id, (item) => ({
            ...item,
            ...(text !== undefined ? { text } : {}),
            ...(durationMinutes !== undefined ? { durationMinutes } : {}),
          }))
        );
      };

      applyOptimistic();
      if (listId) {
        await queryClient.cancelQueries({ queryKey: ["todos", listId] });
        if (subtaskSeqByIdRef.current.get(id) === seq) {
          applyOptimistic();
        }
      }
      return { seq, listId };
    },
    onSuccess: (updatedTodo, vars, context) => {
      if (updatedTodo) {
        advanceTaskBaseline(subtaskBaselineByIdRef.current, vars.id, updatedTodo);
      }
      if (context?.seq !== subtaskSeqByIdRef.current.get(vars.id)) return;
      triggerHaptic();
      const listId = context?.listId;
      if (listId && updatedTodo) {
        queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
          patchTodosCache(old, vars.id, (item) => ({
            ...item,
            ...updatedTodo,
          }))
        );
      }
      if (listId && totalSubtaskInFlightRef.current <= 1) {
        queryClient.invalidateQueries({ queryKey: ["todos", listId] });
      }
    },
    onError: (e, vars, context) => {
      if (context?.seq !== subtaskSeqByIdRef.current.get(vars.id)) return;
      const listId = context?.listId;
      const baseline = subtaskBaselineByIdRef.current.get(vars.id);
      if (listId && baseline) {
        restoreTodoInCache(queryClient, listId, vars.id, baseline);
      }
      if (listId && subtaskHadOverlapByIdRef.current.get(vars.id)) {
        subtaskNeedsReconcileRef.current = true;
      }
      triggerErrorHaptic(hapticsEnabled);
      showError(formatRollbackError(e));
    },
    onSettled: (_data, _error, vars, context) => {
      totalSubtaskInFlightRef.current = Math.max(0, totalSubtaskInFlightRef.current - 1);
      const nextCount = Math.max(0, (subtaskInFlightCountRef.current.get(vars.id) ?? 1) - 1);
      if (nextCount === 0) {
        subtaskInFlightCountRef.current.delete(vars.id);
        subtaskBaselineByIdRef.current.delete(vars.id);
        subtaskHadOverlapByIdRef.current.delete(vars.id);
      } else {
        subtaskInFlightCountRef.current.set(vars.id, nextCount);
      }
      const listId = context?.listId;
      if (
        subtaskNeedsReconcileRef.current &&
        listId &&
        subtaskInFlightCountRef.current.size === 0
      ) {
        subtaskNeedsReconcileRef.current = false;
        queryClient.invalidateQueries({ queryKey: ["todos", listId] });
      }
    },
  });

  type ReorderSubtasksVars = { orderedIds: string[] };
  type ReorderSubtasksContext = { previousTodos?: TodoItem[]; listId?: string; seq: number };
  const subtaskReorderSeqRef = useRef(0);

  const reorderSubtasksMutation = useMutation<
    TodoItem[] | undefined,
    unknown,
    ReorderSubtasksVars,
    ReorderSubtasksContext
  >({
    mutationFn: async ({ orderedIds }: ReorderSubtasksVars) => {
      if (!task) return undefined;
      const res = await apiClient.post("/api/v1/todos/reorder", {
        listId: task.listId,
        parentId: task.id,
        orderedIds,
      });
      return res.data?.todos as TodoItem[] | undefined;
    },
    onMutate: async ({ orderedIds }) => {
      const listId = task?.listId;
      const parentId = task?.id;
      subtaskReorderSeqRef.current += 1;
      const seq = subtaskReorderSeqRef.current;
      const previousTodos = listId
        ? queryClient.getQueryData<TodoItem[]>(["todos", listId])
        : undefined;
      if (listId && parentId) {
        queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
          applyOptimisticReorder(old, orderedIds, parentId)
        );
        await queryClient.cancelQueries({ queryKey: ["todos", listId] });
        if (subtaskReorderSeqRef.current === seq) {
          queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
            applyOptimisticReorder(old, orderedIds, parentId)
          );
        }
      }
      return { previousTodos, listId, seq };
    },
    onSuccess: (todos, _vars, context) => {
      if (context?.seq !== subtaskReorderSeqRef.current) return;
      triggerHaptic();
      const listId = context?.listId;
      if (listId && todos) {
        queryClient.setQueryData<TodoItem[]>(["todos", listId], todos);
      }
      if (listId) {
        queryClient.invalidateQueries({ queryKey: ["todos", listId] });
      }
    },
    onError: (e, _vars, context) => {
      if (context?.seq !== subtaskReorderSeqRef.current) return;
      const listId = context?.listId;
      if (listId && context?.previousTodos !== undefined) {
        queryClient.setQueryData<TodoItem[]>(["todos", listId], context.previousTodos);
      }
      if (listId) {
        queryClient.invalidateQueries({ queryKey: ["todos", listId] });
      }
      onErr(e, "Couldn't reorder subtasks");
    },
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
    if (!newSubtaskText.trim() || !canEdit || isParentCompleted) return;
    addSubtaskMutation.mutate({
      text: newSubtaskText.trim(),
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
        onToggleCompleted={(target) => {
          if (!canEdit) return;
          if (isParentCompleted && target.completed) {
            triggerErrorHaptic(hapticsEnabled);
            showError("Reopen the parent task first.");
            return;
          }
          setCompleted({ id: target.id, completed: target.completed });
        }}
        onEdit={() => {
          triggerHaptic();
          setEditingSubtask(st);
        }}
        onRemove={(id) => {
          triggerHaptic();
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
                    opacity: addSubtaskMutation.isPending || !newSubtaskText.trim() ? 0.7 : 1,
                  },
                ]}
                onPress={handleAddSubtask}
                disabled={addSubtaskMutation.isPending || !newSubtaskText.trim()}
                accessibilityRole="button"
                accessibilityLabel="Add subtask"
              >
                {addSubtaskMutation.isPending ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Plus size={18} color="#FFFFFF" />
                )}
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
        onClose={() => setEditingSubtask(null)}
        onSave={async ({ id, text, durationMinutes }) => {
          await updateSubtaskMutation.mutateAsync({ id, text, durationMinutes });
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
