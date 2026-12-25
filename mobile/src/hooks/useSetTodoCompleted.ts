import { useCallback, useEffect, useRef, useState } from "react";
import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import axios from "axios";
import * as Haptics from "expo-haptics";
import { Platform } from "react-native";
import { callMobileApi } from "../api/callMobileApi";
import {
  ALREADY_COMPLETED_OCCURRENCE_MESSAGE,
  API_ENDPOINTS,
  QUICK_PICK_DURATION_MINUTES,
  SubtaskCompletionAction,
  TodoItem,
  UPDATED_ON_ANOTHER_DEVICE_MESSAGE,
  applySetCompletedLocal,
  applySetCompletedWithSubtasksLocal,
  formatRescheduledToast,
  formatParentCompletionPrompt,
  formatSubtaskCompletionPrompt,
  getIncompleteSubtasks,
  getParentToPromptOnLastSubtask,
  isForgottenTimer,
  isRecurring,
  shouldPromptSubtaskCompletion,
  type SetTodoCompletedBaseFields,
  type UndoRepeatBaseFields,
} from "../shared";
import { type ToastAction, useToast } from "../context/ToastContext";
import { useTheme } from "../context/ThemeContext";
import { syncTaskToNativeCalendar } from "../services/calendar";
import { getCachedListName } from "../services/listNames";
import { getErrorMessage, triggerErrorHaptic } from "../utils/feedback";
import { promptForgottenTimerAdjustment } from "../utils/forgottenTimerPrompt";
import { showAppAlert } from "../utils/appAlert";
import { isTempTodoId } from "../utils/optimisticIds";

export const SLOW_MUTATION_THRESHOLD_MS = 10_000;

export function promptOpenSubtasksAlert(
  openCount: number,
  onSelectAction: (action: SubtaskCompletionAction) => void,
  pendingDeleteCount = 0,
  onCancel?: () => void
): void {
  const prompt = formatSubtaskCompletionPrompt(Math.max(1, openCount), pendingDeleteCount);
  showAppAlert(
    prompt.title,
    prompt.message,
    [
      {
        text: prompt.cancelLabel,
        style: "cancel",
        ...(onCancel ? { onPress: onCancel } : {}),
      },
      { text: prompt.promoteLabel, onPress: () => onSelectAction("promote") },
      { text: prompt.completeLabel, onPress: () => onSelectAction("complete") },
    ],
    {
      cancelable: true,
      ...(onCancel ? { onDismiss: onCancel } : {}),
    }
  );
}

export function promptParentCompletionAlert(
  parentTitle: string | undefined,
  onConfirmCompleteParent: () => void,
  onKeepOpen?: () => void
): void {
  const prompt = formatParentCompletionPrompt(parentTitle);
  showAppAlert(
    prompt.title,
    prompt.message,
    [
      {
        text: prompt.keepOpenLabel,
        style: "cancel",
        ...(onKeepOpen ? { onPress: onKeepOpen } : {}),
      },
      {
        text: prompt.completeLabel,
        onPress: onConfirmCompleteParent,
      },
    ],
    {
      cancelable: true,
      ...(onKeepOpen ? { onDismiss: onKeepOpen } : {}),
    }
  );
}

/**
 * Parses a 409 `open_subtasks` conflict error into open and pending-delete counts,
 * returning `null` for any other error.
 */
export function parseOpenSubtasksConflict(
  error: unknown,
  queryClient?: QueryClient,
  listId?: string,
  todoId?: string
): { openCount: number; pendingDeleteCount: number } | null {
  if (
    !axios.isAxiosError(error) ||
    error.response?.status !== 409 ||
    (error.response?.data as { code?: unknown } | undefined)?.code !== "open_subtasks"
  ) {
    return null;
  }
  const errData = error.response?.data as
    | { openSubtaskCount?: unknown; pendingDeleteCount?: unknown }
    | undefined;
  const openCount =
    typeof errData?.openSubtaskCount === "number" && errData.openSubtaskCount > 0
      ? errData.openSubtaskCount
      : 1;
  let pendingDeleteCount: number;
  if (typeof errData?.pendingDeleteCount === "number" && errData.pendingDeleteCount >= 0) {
    pendingDeleteCount = errData.pendingDeleteCount;
  } else if (queryClient && listId && todoId && typeof queryClient.getQueryData === "function") {
    const cachedTodos = queryClient.getQueryData<TodoItem[]>(["todos", listId]);
    const cachedParent = findTodoInCache(cachedTodos, todoId);
    pendingDeleteCount = cachedParent
      ? getIncompleteSubtasks(cachedParent, cachedTodos).filter((st) => st.pendingDelete).length
      : 0;
  } else {
    pendingDeleteCount = 0;
  }
  return { openCount, pendingDeleteCount };
}

export interface TaskBaselineSnapshot {
  listSnapshot: TodoItem[] | undefined;
  itemSnapshot: TodoItem | undefined;
}

const completionEpochsByClient = new WeakMap<QueryClient, Map<string, number>>();

function completionEpochKey(listId: string | undefined, todoId: string): string {
  return `${listId ?? ""}::${todoId}`;
}

export function getTaskCompletionEpoch(
  queryClient: QueryClient,
  listId: string | undefined,
  todoId: string
): number {
  return completionEpochsByClient.get(queryClient)?.get(completionEpochKey(listId, todoId)) ?? 0;
}

export function bumpTaskCompletionEpoch(
  queryClient: QueryClient,
  listId: string | undefined,
  todoId: string
): number {
  let map = completionEpochsByClient.get(queryClient);
  if (!map) {
    map = new Map<string, number>();
    completionEpochsByClient.set(queryClient, map);
  }
  const key = completionEpochKey(listId, todoId);
  const next = (map.get(key) ?? 0) + 1;
  map.set(key, next);
  return next;
}

export function formatRollbackError(
  error: unknown,
  fallback = "Couldn't save, change undone"
): string {
  const detail = getErrorMessage(error, "").trim();
  if (!detail || detail === fallback) return fallback;
  return `${fallback}: ${detail}`;
}

export function findTodoInCache(
  list: TodoItem[] | undefined,
  id: string
): TodoItem | undefined {
  if (!list) return undefined;
  for (const t of list) {
    if (t.id === id) return t;
    const nested = t.subtasks?.find((s) => s.id === id);
    if (nested) return nested;
  }
  return undefined;
}

export function patchTodosCache(
  old: TodoItem[] | undefined,
  id: string,
  patch: (item: TodoItem) => TodoItem
): TodoItem[] | undefined {
  if (!old) return old;
  return old.map((t) => {
    if (t.id === id) return patch(t);
    if (t.subtasks?.some((s) => s.id === id)) {
      return {
        ...t,
        subtasks: t.subtasks.map((s) => (s.id === id ? patch(s) : s)),
      };
    }
    return t;
  });
}

export function restoreTodoInCache(
  queryClient: QueryClient,
  listId: string,
  id: string,
  baseline: TaskBaselineSnapshot
): void {
  if (baseline.itemSnapshot) {
    const saved = baseline.itemSnapshot;
    queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) => {
      if (!old) return baseline.listSnapshot;
      if (!findTodoInCache(old, id) && !saved.parentId) {
        const origIdx = baseline.listSnapshot?.findIndex((t) => t.id === id) ?? -1;
        const insertAt = origIdx >= 0 ? Math.min(origIdx, old.length) : 0;
        return [...old.slice(0, insertAt), saved, ...old.slice(insertAt)];
      }
      return patchTodosCache(old, id, () => saved);
    });
    return;
  }
  queryClient.setQueryData<TodoItem[] | undefined>(
    ["todos", listId],
    baseline.listSnapshot
  );
}

/**
 * Advances the stored baseline for `id` when a server response succeeds so a later
 * overlapping rollback cannot revert past confirmed server state.
 */
export function advanceTaskBaseline(
  baselineMap: Map<string, TaskBaselineSnapshot>,
  id: string,
  confirmedTodo: TodoItem
): void {
  const existing = baselineMap.get(id);
  if (!existing) return;
  const mergedItem: TodoItem = existing.itemSnapshot
    ? {
        ...existing.itemSnapshot,
        ...confirmedTodo,
        subtasks: existing.itemSnapshot.subtasks ?? confirmedTodo.subtasks,
      }
    : confirmedTodo;
  baselineMap.set(id, {
    itemSnapshot: mergedItem,
    listSnapshot: patchTodosCache(existing.listSnapshot, id, () => mergedItem),
  });
}

export function useSlowPendingTracker() {
  const [slowPendingIds, setSlowPendingIds] = useState<Set<string>>(() => new Set());
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const clearSlowTimer = useCallback((id: string) => {
    const existing = timersRef.current.get(id);
    if (existing !== undefined) {
      clearTimeout(existing);
      timersRef.current.delete(id);
    }
  }, []);

  const startSlowTimer = useCallback(
    (id: string) => {
      clearSlowTimer(id);
      const timer = setTimeout(() => {
        timersRef.current.delete(id);
        setSlowPendingIds((prev) => {
          if (prev.has(id)) return prev;
          const next = new Set(prev);
          next.add(id);
          return next;
        });
      }, SLOW_MUTATION_THRESHOLD_MS);
      timersRef.current.set(id, timer);
    },
    [clearSlowTimer]
  );

  const finishSlowTracking = useCallback(
    (id: string) => {
      clearSlowTimer(id);
      setSlowPendingIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    },
    [clearSlowTimer]
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const isSlowPendingId = useCallback(
    (id: string) => slowPendingIds.has(id),
    [slowPendingIds]
  );

  return { slowPendingIds, isSlowPendingId, startSlowTimer, finishSlowTracking };
}

type SetCompletedVars = {
  id: string;
  completed: boolean;
  subtaskAction?: SubtaskCompletionAction;
  expectedReminderAt?: number | null;
  baseFields?: SetTodoCompletedBaseFields;
  fromLastSubtaskPrompt?: boolean;
};
type SetCompletedResult = {
  todo: TodoItem;
  rescheduled: boolean;
  alreadyCompleted?: boolean;
  updatedSubtasks?: TodoItem[];
  completion?: { id: string; durationSeconds: number | null } | null;
};
type SetCompletedContext = { seq: number };

/**
 * Idempotent mark-done / undo with optimistic cache updates, per-task sequence
 * tracking (latest intended toggle wins, duplicate same-value requests suppressed),
 * rollback + native calendar restore + error toast on failure, slow (>10s)
 * pending tracking, subtask completion prompt when completing a parent with open
 * subtasks, and reschedule toast for recurring tasks.
 */
export function useSetTodoCompleted(listId: string | undefined) {
  const queryClient = useQueryClient();
  const { showError, showSuccess, showToast } = useToast();
  const { hapticsEnabled, notifyTaskCompleted } = useTheme();
  const [pendingIds, setPendingIds] = useState<Set<string>>(() => new Set());
  const seqByIdRef = useRef<Map<string, number>>(new Map());
  const inFlightDesiredByIdRef = useRef<Map<string, boolean>>(new Map());
  const inFlightCountByIdRef = useRef<Map<string, number>>(new Map());
  const hadOverlapByIdRef = useRef<Map<string, boolean>>(new Map());
  const needsReconcileRef = useRef(false);
  const baselineByIdRef = useRef<Map<string, TaskBaselineSnapshot>>(new Map());
  const pendingParentPromptBySeqRef = useRef<Map<number, { parentId: string; parentText: string; subtaskId: string }>>(new Map());
  const { slowPendingIds, isSlowPendingId, startSlowTimer, finishSlowTracking } =
    useSlowPendingTracker();

  const recordQuickPickDuration = useCallback(
    async (todoId: string, completionId: string, durationMinutes: number) => {
      try {
        await callMobileApi(API_ENDPOINTS.completions.setDuration(completionId), {
          durationMinutes,
        });
        await queryClient.invalidateQueries({ queryKey: ["todo-completions", todoId] });
        await queryClient.invalidateQueries({ queryKey: ["time-stats"] });
        const label = durationMinutes === 60 ? "1h" : `${durationMinutes}m`;
        showSuccess(`Logged ${label}`);
      } catch (err) {
        showError(formatRollbackError(err));
      }
    },
    [queryClient, showError, showSuccess]
  );

  const undoRepeat = useCallback(
    async (todoId: string, completionId?: string, explicitBaseFields?: UndoRepeatBaseFields) => {
      try {
        let baseFields = explicitBaseFields;
        if (!baseFields && listId) {
          const cached = findTodoInCache(
            queryClient.getQueryData<TodoItem[]>(["todos", listId]),
            todoId
          );
          if (cached) {
            baseFields = {
              completed: Boolean(cached.completed),
              reminderAt: cached.reminderAt ?? null,
              reminderSent: Boolean(cached.reminderSent),
              startedAt: cached.startedAt ?? null,
            };
          }
        }
        const body = {
          ...(completionId ? { completionId } : {}),
          ...(baseFields ? { baseFields } : {}),
        };
        const res = await callMobileApi(API_ENDPOINTS.todos.undoRepeat(todoId), body);
        const data = res.data as { todo?: TodoItem; undone?: boolean } | undefined;
        const restored = data?.todo;
        if (listId && restored) {
          queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
            patchTodosCache(old, restored.id, (item) => ({
              ...item,
              ...restored,
              subtasks: item.subtasks ?? restored.subtasks,
            }))
          );
          await queryClient.invalidateQueries({ queryKey: ["todo-completions", restored.id] });
          const listName = getCachedListName(queryClient, restored.listId);
          syncTaskToNativeCalendar(restored, { listName }).catch(() => {});
        }
        if (data?.undone !== false) {
          showSuccess("Undid repeat completion");
        }
      } catch (err) {
        if (
          axios.isAxiosError(err) &&
          err.response?.status === 409 &&
          (err.response?.data as { code?: unknown } | undefined)?.code === "version_conflict"
        ) {
          const serverTodo = (err.response?.data as { todo?: TodoItem } | undefined)?.todo;
          if (listId && serverTodo) {
            queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
              patchTodosCache(old, serverTodo.id, (item) => ({
                ...item,
                ...serverTodo,
                subtasks: item.subtasks ?? serverTodo.subtasks,
              }))
            );
            const listName = getCachedListName(queryClient, serverTodo.listId);
            syncTaskToNativeCalendar(serverTodo, { listName }).catch(() => {});
          } else if (listId) {
            queryClient.invalidateQueries({ queryKey: ["todos", listId] }).catch(() => {});
          }
          showToast?.(UPDATED_ON_ANOTHER_DEVICE_MESSAGE, "info");
          return;
        }
        showError(formatRollbackError(err));
      }
    },
    [listId, queryClient, showError, showSuccess, showToast]
  );

  const mutation = useMutation<
    SetCompletedResult,
    unknown,
    SetCompletedVars,
    SetCompletedContext
  >({
    mutationFn: async ({
      id,
      completed,
      subtaskAction,
      expectedReminderAt,
      baseFields,
    }: SetCompletedVars) => {
      const body = {
        completed,
        ...(subtaskAction ? { subtaskAction } : {}),
        ...(expectedReminderAt !== undefined ? { expectedReminderAt } : {}),
        ...(baseFields ? { baseFields } : {}),
      };
      const res = await callMobileApi(API_ENDPOINTS.todos.setCompleted(id), body);
      return res.data as SetCompletedResult;
    },
    onMutate: async ({ id, completed, subtaskAction }) => {
      bumpTaskCompletionEpoch(queryClient, listId, id);
      if (subtaskAction === "complete" && listId) {
        const currentList = queryClient.getQueryData<TodoItem[]>(["todos", listId]);
        for (const item of currentList ?? []) {
          if (item.parentId === id) {
            bumpTaskCompletionEpoch(queryClient, listId, item.id);
          }
          if (item.id === id && item.subtasks) {
            for (const sub of item.subtasks) {
              bumpTaskCompletionEpoch(queryClient, listId, sub.id);
            }
          }
        }
      }
      const seq = (seqByIdRef.current.get(id) ?? 0) + 1;
      seqByIdRef.current.set(id, seq);
      inFlightDesiredByIdRef.current.set(id, completed);

      const prevCount = inFlightCountByIdRef.current.get(id) ?? 0;
      if (prevCount > 0) {
        hadOverlapByIdRef.current.set(id, true);
      }
      if (!baselineByIdRef.current.has(id) && listId) {
        const listSnapshot = queryClient.getQueryData<TodoItem[]>(["todos", listId]);
        const itemSnapshot = findTodoInCache(listSnapshot, id);
        baselineByIdRef.current.set(id, { listSnapshot, itemSnapshot });
        if (completed && itemSnapshot && !itemSnapshot.completed && !itemSnapshot.pendingDelete && itemSnapshot.parentId) {
          const parentCandidate = getParentToPromptOnLastSubtask(
            itemSnapshot,
            true,
            listSnapshot
          );
          if (parentCandidate) {
            pendingParentPromptBySeqRef.current.set(seq, {
              parentId: parentCandidate.id,
              parentText: (parentCandidate as TodoItem).text ?? "",
              subtaskId: id,
            });
          }
        }
      }
      inFlightCountByIdRef.current.set(id, prevCount + 1);

      setPendingIds((prev) => {
        if (prev.has(id)) return prev;
        const next = new Set(prev);
        next.add(id);
        return next;
      });
      startSlowTimer(id);

      const applyOptimistic = () => {
        if (!listId) return;
        queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
          subtaskAction
            ? applySetCompletedWithSubtasksLocal(old, id, completed, subtaskAction)
            : patchTodosCache(old, id, (item) => applySetCompletedLocal(item, completed).todo)
        );
      };

      if (hapticsEnabled && Platform.OS !== "web") {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
      applyOptimistic();
      if (listId) {
        await queryClient.cancelQueries({ queryKey: ["todos", listId] });
        if (seqByIdRef.current.get(id) === seq) {
          applyOptimistic();
        }
      }
      return { seq };
    },
    onError: (error, vars, context) => {
      if (context?.seq !== seqByIdRef.current.get(vars.id)) return;
      const baseline = baselineByIdRef.current.get(vars.id);
      if (listId && baseline) {
        if (vars.subtaskAction && baseline.listSnapshot) {
          // Restore the whole list so promoted or bulk-completed subtasks revert with the parent.
          queryClient.setQueryData<TodoItem[] | undefined>(
            ["todos", listId],
            baseline.listSnapshot
          );
          needsReconcileRef.current = true;
        } else {
          restoreTodoInCache(queryClient, listId, vars.id, baseline);
        }
        if (baseline.itemSnapshot) {
          syncTaskToNativeCalendar(baseline.itemSnapshot, {
            listName: getCachedListName(queryClient, baseline.itemSnapshot.listId),
          }).catch(() => {});
        }
      }
      if (listId && hadOverlapByIdRef.current.get(vars.id)) {
        needsReconcileRef.current = true;
      }
      if (
        axios.isAxiosError(error) &&
        error.response?.status === 409 &&
        (error.response?.data as { code?: unknown } | undefined)?.code === "version_conflict"
      ) {
        const serverTodo = (error.response?.data as { todo?: TodoItem } | undefined)?.todo;
        if (listId && serverTodo) {
          queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
            patchTodosCache(old, serverTodo.id, (item) => ({
              ...item,
              ...serverTodo,
              subtasks: item.subtasks ?? serverTodo.subtasks,
            }))
          );
          const listName = getCachedListName(queryClient, serverTodo.listId);
          syncTaskToNativeCalendar(serverTodo, { listName }).catch(() => {});
        } else if (listId) {
          needsReconcileRef.current = true;
        }
        showToast?.(UPDATED_ON_ANOTHER_DEVICE_MESSAGE, "info");
        return;
      }
      const openSubtasksConflict = parseOpenSubtasksConflict(error, queryClient, listId, vars.id);
      if (openSubtasksConflict) {
        if (listId) {
          queryClient.invalidateQueries({ queryKey: ["todos", listId] }).catch(() => {});
        }
        promptOpenSubtasksAlert(
          openSubtasksConflict.openCount,
          (subtaskAction) => {
            if (inFlightDesiredByIdRef.current.get(vars.id) === true) return;
            inFlightDesiredByIdRef.current.set(vars.id, true);
            mutation.mutate({ id: vars.id, completed: true, subtaskAction });
          },
          openSubtasksConflict.pendingDeleteCount
        );
        return;
      }
      triggerErrorHaptic(hapticsEnabled);
      showError(formatRollbackError(error));
    },
    onSuccess: (data, vars, context) => {
      if (data?.todo) {
        advanceTaskBaseline(baselineByIdRef.current, vars.id, data.todo);
      }
      if (context?.seq !== seqByIdRef.current.get(vars.id)) return;
      if (listId && data?.todo) {
        queryClient.invalidateQueries({ queryKey: ["todo-completions", data.todo.id] }).catch(() => {});
        const updatedSubtasks = data.updatedSubtasks ?? [];
        if (updatedSubtasks.length > 0 || vars.subtaskAction) {
          const subtaskMap = new Map(updatedSubtasks.map((st) => [st.id, st]));
          queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) => {
            if (!old) return old;
            return old.map((item) => {
              const updatedSub = subtaskMap.get(item.id);
              if (updatedSub) {
                return {
                  ...updatedSub,
                  subtasks: item.subtasks,
                };
              }
              if (item.id === data.todo.id) {
                return {
                  ...item,
                  ...data.todo,
                  subtasks: item.subtasks
                    ?.filter((s) => !(vars.subtaskAction === "promote" && subtaskMap.has(s.id)))
                    .map((s) => subtaskMap.get(s.id) ?? s),
                };
              }
              if (item.subtasks?.some((s) => s.id === data.todo.id || subtaskMap.has(s.id))) {
                return {
                  ...item,
                  subtasks: item.subtasks.map((s) => {
                    if (s.id === data.todo.id) return { ...s, ...data.todo };
                    return subtaskMap.get(s.id) ?? s;
                  }),
                };
              }
              return item;
            });
          });
        } else {
          queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
            patchTodosCache(old, data.todo.id, (item) => ({
              ...item,
              ...data.todo,
              subtasks: item.subtasks ?? data.todo.subtasks,
            }))
          );
        }
        const listName = getCachedListName(queryClient, data.todo.listId);
        syncTaskToNativeCalendar(data.todo, { listName }).catch(() => {});
        for (const st of updatedSubtasks) {
          syncTaskToNativeCalendar(st, { listName }).catch(() => {});
        }
      }
      if (data?.alreadyCompleted) {
        showToast?.(ALREADY_COMPLETED_OCCURRENCE_MESSAGE, "info");
        return;
      }

      if (vars.fromLastSubtaskPrompt && vars.completed && data?.todo?.completed && !data?.rescheduled) {
        const completedParent = data.todo;
        const undoAction: ToastAction = {
          label: "Undo",
          testID: "toast-undo-parent-complete",
          variant: "primary",
          onPress: () => {
            if (inFlightDesiredByIdRef.current.get(completedParent.id) === false) return;
            inFlightDesiredByIdRef.current.set(completedParent.id, false);
            mutation.mutate({
              id: completedParent.id,
              completed: false,
              baseFields: { completed: true },
            });
          },
        };
        showSuccess(
          completedParent.text
            ? `Completed "${completedParent.text}"`
            : "Completed parent task",
          { durationMs: 5000, actions: [undoAction] }
        );
        return;
      }

      const pendingParentPrompt =
        context?.seq !== undefined
          ? pendingParentPromptBySeqRef.current.get(context.seq)
          : undefined;
      if (pendingParentPrompt && context?.seq !== undefined) {
        pendingParentPromptBySeqRef.current.delete(context.seq);
        const liveTodos = listId
          ? queryClient.getQueryData<TodoItem[]>(["todos", listId])
          : undefined;
        const liveParent = liveTodos?.find((t) => t.id === pendingParentPrompt.parentId);
        const stillEligible =
          Boolean(liveParent) &&
          !liveParent!.completed &&
          !liveParent!.pendingDelete &&
          !isRecurring(liveParent!.recurrence) &&
          getIncompleteSubtasks(liveParent!, liveTodos).every(
            (st) => st.id === pendingParentPrompt.subtaskId
          );
        if (stillEligible && liveParent) {
          promptParentCompletionAlert(liveParent.text, () => {
            if (inFlightDesiredByIdRef.current.get(liveParent.id) === true) return;
            inFlightDesiredByIdRef.current.set(liveParent.id, true);
            mutation.mutate({
              id: liveParent.id,
              completed: true,
              subtaskAction: "complete",
              baseFields: { completed: false },
              fromLastSubtaskPrompt: true,
            });
            notifyTaskCompleted?.();
          });
        }
      }
      const completion = data?.completion;
      if (vars.completed) {
        void queryClient.invalidateQueries({ queryKey: ["time-stats"] });
      }
      if (
        vars.completed &&
        completion &&
        completion.durationSeconds != null &&
        isForgottenTimer(completion.durationSeconds, data.todo.durationMinutes)
      ) {
        promptForgottenTimerAdjustment({
          completionId: completion.id,
          todoId: data.todo.id,
          taskText: data.todo.text,
          elapsedSeconds: completion.durationSeconds,
          estimatedMinutes: data.todo.durationMinutes ?? null,
          queryClient,
        });
      }
      const quickPickActions: ToastAction[] = [];
      if (vars.completed && completion && completion.durationSeconds === null) {
        for (const mins of QUICK_PICK_DURATION_MINUTES) {
          const label = mins === 60 ? "1h" : `${mins}m`;
          quickPickActions.push({
            label,
            testID: `toast-duration-${mins}`,
            variant: "primary",
            onPress: () => {
              void recordQuickPickDuration(data.todo.id, completion.id, mins);
            },
          });
        }
        quickPickActions.push({
          label: "Skip",
          testID: "toast-duration-skip",
          variant: "ghost",
          onPress: () => {},
        });
      }

      if (data?.rescheduled && data.todo?.reminderAt) {
        const actions: ToastAction[] = [...quickPickActions];
        if (completion) {
          const undoBase: UndoRepeatBaseFields = {
            completed: Boolean(data.todo.completed),
            reminderAt: data.todo.reminderAt ?? null,
            reminderSent: Boolean(data.todo.reminderSent),
            startedAt: data.todo.startedAt ?? null,
          };
          actions.push({
            label: "Undo",
            testID: "toast-undo-repeat",
            variant: "ghost",
            onPress: () => {
              void undoRepeat(data.todo.id, completion.id, undoBase);
            },
          });
        }
        const baseMessage = formatRescheduledToast(data.todo.reminderAt);
        const message =
          quickPickActions.length > 0
            ? `${baseMessage} · How long did it take?`
            : baseMessage;
        showSuccess(
          message,
          actions.length > 0 ? { actions, durationMs: 6500 } : undefined
        );
      } else if (quickPickActions.length > 0) {
        showToast?.("How long did it take?", "info", {
          actions: quickPickActions,
          durationMs: 6500,
        });
      }
      // Intentionally skip invalidateQueries so a refetch cannot undo an in-flight sibling toggle.
    },
    onSettled: (_data, _error, vars, context) => {
      if (context?.seq !== undefined) {
        pendingParentPromptBySeqRef.current.delete(context.seq);
      }
      const nextCount = Math.max(0, (inFlightCountByIdRef.current.get(vars.id) ?? 1) - 1);
      if (nextCount === 0) {
        inFlightCountByIdRef.current.delete(vars.id);
        baselineByIdRef.current.delete(vars.id);
        hadOverlapByIdRef.current.delete(vars.id);
      } else {
        inFlightCountByIdRef.current.set(vars.id, nextCount);
      }

      if (needsReconcileRef.current && listId && inFlightCountByIdRef.current.size === 0) {
        needsReconcileRef.current = false;
        queryClient.invalidateQueries({ queryKey: ["todos", listId] });
      }

      if (context?.seq !== seqByIdRef.current.get(vars.id)) return;

      finishSlowTracking(vars.id);
      inFlightDesiredByIdRef.current.delete(vars.id);
      setPendingIds((prev) => {
        if (!prev.has(vars.id)) return prev;
        const next = new Set(prev);
        next.delete(vars.id);
        return next;
      });
    },
  });

  const setCompleted = useCallback(
    (
      todo: Pick<TodoItem, "id" | "completed"> &
        Partial<
          Pick<
            TodoItem,
            "parentId" | "pendingDelete" | "recurrence" | "reminderAt" | "startedAt" | "subtasks"
          >
        >,
      completed?: boolean
    ) => {
      if (isTempTodoId(todo.id)) return;
      const desired = completed ?? !todo.completed;
      const inFlightDesired = inFlightDesiredByIdRef.current.get(todo.id);
      if (inFlightDesired !== undefined && inFlightDesired === desired) {
        return;
      }
      if (
        inFlightDesired === undefined &&
        completed !== undefined &&
        !isRecurring(todo.recurrence) &&
        Boolean(todo.completed) === Boolean(desired)
      ) {
        return;
      }

      const cachedTodos = listId
        ? queryClient.getQueryData<TodoItem[]>(["todos", listId])
        : undefined;

      if (!desired && todo.parentId && cachedTodos) {
        const parent = cachedTodos.find((t) => t.id === todo.parentId);
        if (parent?.completed) {
          triggerErrorHaptic(hapticsEnabled);
          showError("Reopen the parent task first.");
          return;
        }
      }

      const buildBaseFields = (): SetTodoCompletedBaseFields => {
        const repeating = isRecurring(todo.recurrence);
        return {
          completed: Boolean(todo.completed),
          ...(repeating
            ? {
                reminderAt: todo.reminderAt ?? null,
                recurrence: todo.recurrence ?? "none",
              }
            : {}),
        };
      };

      if (shouldPromptSubtaskCompletion(todo, desired, cachedTodos)) {
        const incompleteSubtasks = getIncompleteSubtasks(todo, cachedTodos);
        const pendingDeleteCount = incompleteSubtasks.filter((st) => st.pendingDelete).length;
        promptOpenSubtasksAlert(
          incompleteSubtasks.length,
          (subtaskAction) => {
            if (inFlightDesiredByIdRef.current.get(todo.id) === true) return;
            inFlightDesiredByIdRef.current.set(todo.id, true);
            mutation.mutate({
              id: todo.id,
              completed: true,
              subtaskAction,
              baseFields: buildBaseFields(),
            });
            notifyTaskCompleted?.();
          },
          pendingDeleteCount
        );
        return;
      }

      inFlightDesiredByIdRef.current.set(todo.id, desired);
      const expectedReminderAt =
        desired && isRecurring(todo.recurrence) ? (todo.reminderAt ?? null) : undefined;
      mutation.mutate({
        id: todo.id,
        completed: desired,
        ...(expectedReminderAt !== undefined ? { expectedReminderAt } : {}),
        baseFields: buildBaseFields(),
      });
      if (desired) {
        notifyTaskCompleted?.();
      }
    },
    [hapticsEnabled, listId, mutation, notifyTaskCompleted, queryClient, showError]
  );

  const isPendingId = useCallback((id: string) => pendingIds.has(id), [pendingIds]);

  return {
    setCompleted,
    isPendingId,
    pendingIds,
    isSlowPendingId,
    slowPendingIds,
    undoRepeat,
  };
}

/** What happened to a `completeTask` request from a widget or reminder. */
export type CompleteTaskRequestOutcome = "prompted" | "completed" | "already-done" | "not-found";

/**
 * Handles a "check off this task" request that came from a home screen widget
 * or a reminder notification on a task that had open subtasks.
 *
 * The subtasks may have changed since the widget or notification was shown, so
 * this refreshes the list first (falling back to the cached list when offline)
 * and re-checks: if open subtasks remain, `setCompleted` shows the in-app
 * Yes / No / Cancel question; if none remain the task is checked off directly.
 * A task that is already done or no longer in the list is left alone.
 */
export async function completeTaskFromRequest(options: {
  queryClient: QueryClient;
  listId: string;
  taskId: string;
  refetch: () => Promise<unknown>;
  setCompleted: (todo: TodoItem, completed?: boolean) => void;
}): Promise<CompleteTaskRequestOutcome> {
  const { queryClient, listId, taskId, refetch, setCompleted } = options;
  try {
    await refetch();
  } catch {
    // Offline or failed refresh: decide from the cached list.
  }
  const todos = queryClient.getQueryData<TodoItem[]>(["todos", listId]);
  const task = todos?.find((t) => t.id === taskId);
  if (!task) return "not-found";
  if (task.completed) return "already-done";
  const willPrompt = shouldPromptSubtaskCompletion(task, true, todos);
  setCompleted(task, true);
  return willPrompt ? "prompted" : "completed";
}
