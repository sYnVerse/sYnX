import { useCallback, useEffect, useRef, useState } from 'react';
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query';
import axios from 'axios';
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import { callMobileApi } from '../api/callMobileApi';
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
  isVersionConflictPayload,
  shouldPromptSubtaskCompletion,
  type SetTodoCompletedBaseFields,
  type UndoRepeatBaseFields,
} from '../shared';
import { type ToastAction, type ToastOptions, useToast } from '../context/ToastContext';
import { useTheme } from '../context/ThemeContext';
import { syncTaskToNativeCalendar } from '../services/calendar';
import { getCachedListName } from '../services/listNames';
import { getErrorMessage, triggerErrorHaptic } from '../utils/feedback';
import { promptForgottenTimerAdjustment } from '../utils/forgottenTimerPrompt';
import { showAppAlert } from '../utils/appAlert';
import { isTempTodoId } from '../utils/optimisticIds';

export const SLOW_MUTATION_THRESHOLD_MS = 10_000;

export function promptOpenSubtasksAlert(
  openCount: number,
  onSelectAction: (action: SubtaskCompletionAction) => void,
  pendingDeleteCount = 0,
  onCancel?: () => void,
): void {
  const prompt = formatSubtaskCompletionPrompt(Math.max(1, openCount), pendingDeleteCount);
  showAppAlert(
    prompt.title,
    prompt.message,
    [
      {
        text: prompt.cancelLabel,
        style: 'cancel',
        ...(onCancel ? { onPress: onCancel } : {}),
      },
      { text: prompt.promoteLabel, onPress: () => onSelectAction('promote') },
      { text: prompt.completeLabel, onPress: () => onSelectAction('complete') },
    ],
    {
      cancelable: true,
      ...(onCancel ? { onDismiss: onCancel } : {}),
    },
  );
}

export function promptParentCompletionAlert(
  parentTitle: string | undefined,
  onConfirmCompleteParent: () => void,
  onKeepOpen?: () => void,
): void {
  const prompt = formatParentCompletionPrompt(parentTitle);
  showAppAlert(
    prompt.title,
    prompt.message,
    [
      {
        text: prompt.keepOpenLabel,
        style: 'cancel',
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
    },
  );
}

/**
 * Reads an HTTP-like `response` object from an unknown thrown error without unsafe casts.
 */
export function getErrorResponse(error: unknown): { status?: number; data?: unknown } | undefined {
  if (!error || typeof error !== 'object' || !('response' in error)) return undefined;
  const response = error.response;
  if (!response || typeof response !== 'object') return undefined;
  return {
    status:
      'status' in response && typeof response.status === 'number' ? response.status : undefined,
    data: 'data' in response ? response.data : undefined,
  };
}

/**
 * Checks whether a 409 error carries `code: 'version_conflict'`, optionally returning its `todo`.
 */
export function readVersionConflictError(
  error: unknown,
): { isConflict: true; todo?: TodoItem } | null {
  if (!axios.isAxiosError(error) || error.response?.status !== 409) return null;
  const data: unknown = error.response.data;
  if (!data || typeof data !== 'object' || !('code' in data) || data.code !== 'version_conflict') {
    return null;
  }
  return {
    isConflict: true,
    todo: isVersionConflictPayload(data) ? data.todo : undefined,
  };
}

/**
 * Parses a 409 `open_subtasks` conflict error into open and pending-delete counts,
 * returning `null` for any other error.
 */
export function parseOpenSubtasksConflict(
  error: unknown,
  queryClient?: QueryClient,
  listId?: string,
  todoId?: string,
): { openCount: number; pendingDeleteCount: number } | null {
  if (!axios.isAxiosError(error) || error.response?.status !== 409) {
    return null;
  }
  const errData: unknown = error.response.data;
  if (
    !errData ||
    typeof errData !== 'object' ||
    !('code' in errData) ||
    errData.code !== 'open_subtasks'
  ) {
    return null;
  }
  const rawOpenCount = 'openSubtaskCount' in errData ? errData.openSubtaskCount : undefined;
  const rawPendingDeleteCount =
    'pendingDeleteCount' in errData ? errData.pendingDeleteCount : undefined;
  const openCount = typeof rawOpenCount === 'number' && rawOpenCount > 0 ? rawOpenCount : 1;
  let pendingDeleteCount: number;
  if (typeof rawPendingDeleteCount === 'number' && rawPendingDeleteCount >= 0) {
    pendingDeleteCount = rawPendingDeleteCount;
  } else if (queryClient && listId && todoId && typeof queryClient.getQueryData === 'function') {
    const cachedTodos = queryClient.getQueryData<TodoItem[]>(['todos', listId]);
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
  return `${listId ?? ''}::${todoId}`;
}

export function getTaskCompletionEpoch(
  queryClient: QueryClient,
  listId: string | undefined,
  todoId: string,
): number {
  return completionEpochsByClient.get(queryClient)?.get(completionEpochKey(listId, todoId)) ?? 0;
}

export function bumpTaskCompletionEpoch(
  queryClient: QueryClient,
  listId: string | undefined,
  todoId: string,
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
  fallback = "Couldn't save, change undone",
): string {
  const detail = getErrorMessage(error, '').trim();
  if (!detail || detail === fallback) return fallback;
  return `${fallback}: ${detail}`;
}

export function findTodoInCache(list: TodoItem[] | undefined, id: string): TodoItem | undefined {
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
  patch: (item: TodoItem) => TodoItem,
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
  baseline: TaskBaselineSnapshot,
): void {
  if (baseline.itemSnapshot) {
    const saved = baseline.itemSnapshot;
    queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) => {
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
  queryClient.setQueryData<TodoItem[] | undefined>(['todos', listId], baseline.listSnapshot);
}

/**
 * Advances the stored baseline for `id` when a server response succeeds so a later
 * overlapping rollback cannot revert past confirmed server state.
 */
export function advanceTaskBaseline(
  baselineMap: Map<string, TaskBaselineSnapshot>,
  id: string,
  confirmedTodo: TodoItem,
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
    [clearSlowTimer],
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
    [clearSlowTimer],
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

  const isSlowPendingId = useCallback((id: string) => slowPendingIds.has(id), [slowPendingIds]);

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
type PendingParentPrompt = { parentId: string; parentText: string; subtaskId: string };
type ShowToastFn = (
  message: string,
  tone?: 'error' | 'success' | 'info',
  options?: ToastOptions,
) => void;
type ShowSuccessFn = (message: string, options?: ToastOptions) => void;

function bumpSubtaskCompletionEpochs(
  queryClient: QueryClient,
  listId: string | undefined,
  parentId: string,
): void {
  if (!listId) return;
  const currentList = queryClient.getQueryData<TodoItem[]>(['todos', listId]);
  if (!currentList) return;
  for (const item of currentList) {
    if (item.parentId === parentId) {
      bumpTaskCompletionEpoch(queryClient, listId, item.id);
    }
    if (item.id === parentId) {
      bumpNestedSubtaskEpochs(queryClient, listId, item.subtasks);
    }
  }
}

function bumpNestedSubtaskEpochs(
  queryClient: QueryClient,
  listId: string,
  subtasks: TodoItem[] | undefined,
): void {
  if (!subtasks) return;
  for (const sub of subtasks) {
    bumpTaskCompletionEpoch(queryClient, listId, sub.id);
  }
}

function findPendingParentPrompt(
  itemSnapshot: TodoItem | undefined,
  completed: boolean,
  listSnapshot: TodoItem[] | undefined,
  subtaskId: string,
): PendingParentPrompt | null {
  if (!completed || !itemSnapshot) return null;
  if (itemSnapshot.completed || itemSnapshot.pendingDelete || !itemSnapshot.parentId) return null;
  const parentCandidate = getParentToPromptOnLastSubtask(itemSnapshot, true, listSnapshot);
  if (!parentCandidate) return null;
  return {
    parentId: parentCandidate.id,
    parentText: parentCandidate.text ?? '',
    subtaskId,
  };
}

function captureTaskBaseline(
  queryClient: QueryClient,
  listId: string | undefined,
  id: string,
  completed: boolean,
  baselineMap: Map<string, TaskBaselineSnapshot>,
): PendingParentPrompt | null {
  if (!listId || baselineMap.has(id)) return null;
  const listSnapshot = queryClient.getQueryData<TodoItem[]>(['todos', listId]);
  const itemSnapshot = findTodoInCache(listSnapshot, id);
  baselineMap.set(id, { listSnapshot, itemSnapshot });
  return findPendingParentPrompt(itemSnapshot, completed, listSnapshot, id);
}

function addPendingId(prev: Set<string>, id: string): Set<string> {
  if (prev.has(id)) return prev;
  const next = new Set(prev);
  next.add(id);
  return next;
}

function applyOptimisticCompletion(
  queryClient: QueryClient,
  listId: string | undefined,
  id: string,
  completed: boolean,
  subtaskAction: SubtaskCompletionAction | undefined,
): void {
  if (!listId) return;
  queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
    subtaskAction
      ? applySetCompletedWithSubtasksLocal(old, id, completed, subtaskAction)
      : patchTodosCache(old, id, (item) => applySetCompletedLocal(item, completed).todo),
  );
}

function mergeSubtaskItem(
  subtask: TodoItem,
  completedTodo: TodoItem,
  subtaskMap: Map<string, TodoItem>,
): TodoItem {
  if (subtask.id === completedTodo.id) {
    return { ...subtask, ...completedTodo };
  }
  return subtaskMap.get(subtask.id) ?? subtask;
}

function mergeCompletedTodoItem(
  item: TodoItem,
  completedTodo: TodoItem,
  subtaskMap: Map<string, TodoItem>,
  subtaskAction?: SubtaskCompletionAction,
): TodoItem {
  const updatedSub = subtaskMap.get(item.id);
  if (updatedSub) {
    return {
      ...updatedSub,
      subtasks: item.subtasks,
    };
  }
  if (item.id === completedTodo.id) {
    return {
      ...item,
      ...completedTodo,
      subtasks: item.subtasks
        ?.filter((s) => !(subtaskAction === 'promote' && subtaskMap.has(s.id)))
        .map((s) => subtaskMap.get(s.id) ?? s),
    };
  }
  if (item.subtasks?.some((s) => s.id === completedTodo.id || subtaskMap.has(s.id))) {
    return {
      ...item,
      subtasks: item.subtasks.map((s) => mergeSubtaskItem(s, completedTodo, subtaskMap)),
    };
  }
  return item;
}

function syncCompletedTodoToCache(
  queryClient: QueryClient,
  listId: string,
  data: SetCompletedResult,
  subtaskAction: SubtaskCompletionAction | undefined,
): void {
  queryClient.invalidateQueries({ queryKey: ['todo-completions', data.todo.id] }).catch(() => {});
  const updatedSubtasks = data.updatedSubtasks ?? [];
  if (updatedSubtasks.length > 0 || subtaskAction) {
    const subtaskMap = new Map(updatedSubtasks.map((st) => [st.id, st]));
    queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
      old?.map((item) => mergeCompletedTodoItem(item, data.todo, subtaskMap, subtaskAction)),
    );
  } else {
    queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
      patchTodosCache(old, data.todo.id, (item) => ({
        ...item,
        ...data.todo,
        subtasks: item.subtasks ?? data.todo.subtasks,
      })),
    );
  }
  const listName = getCachedListName(queryClient, data.todo.listId);
  syncTaskToNativeCalendar(data.todo, { listName }).catch(() => {});
  for (const st of updatedSubtasks) {
    syncTaskToNativeCalendar(st, { listName }).catch(() => {});
  }
}

function isLastSubtaskParentCompletion(
  vars: SetCompletedVars,
  data: SetCompletedResult | undefined,
): data is SetCompletedResult {
  if (!vars.fromLastSubtaskPrompt || !vars.completed) return false;
  return Boolean(data?.todo?.completed) && !data?.rescheduled;
}

function queueCompletionIfChanged(
  inFlightDesired: Map<string, boolean>,
  mutate: (vars: SetCompletedVars) => void,
  vars: SetCompletedVars,
  onQueued?: () => void,
): void {
  if (inFlightDesired.get(vars.id) === vars.completed) return;
  inFlightDesired.set(vars.id, vars.completed);
  mutate(vars);
  onQueued?.();
}

function showParentCompletedUndoToast(
  completedParent: TodoItem,
  showSuccess: ShowSuccessFn,
  onUndo: () => void,
): void {
  const undoAction: ToastAction = {
    label: 'Undo',
    testID: 'toast-undo-parent-complete',
    variant: 'primary',
    onPress: onUndo,
  };
  showSuccess(
    completedParent.text ? `Completed "${completedParent.text}"` : 'Completed parent task',
    { durationMs: 5000, actions: [undoAction] },
  );
}

function consumeEligibleParentPrompt(
  pendingMap: Map<number, PendingParentPrompt>,
  seq: number | undefined,
  queryClient: QueryClient,
  listId: string | undefined,
): TodoItem | null {
  if (seq === undefined) return null;
  const pendingParentPrompt = pendingMap.get(seq);
  if (!pendingParentPrompt) return null;
  pendingMap.delete(seq);
  const liveTodos = listId ? queryClient.getQueryData<TodoItem[]>(['todos', listId]) : undefined;
  const liveParent = liveTodos?.find((t) => t.id === pendingParentPrompt.parentId);
  if (!liveParent || liveParent.completed || liveParent.pendingDelete) return null;
  if (isRecurring(liveParent.recurrence)) return null;
  const onlySubtaskLeft = getIncompleteSubtasks(liveParent, liveTodos).every(
    (st) => st.id === pendingParentPrompt.subtaskId,
  );
  return onlySubtaskLeft ? liveParent : null;
}

function maybePromptForgottenTimer(
  completed: boolean,
  data: SetCompletedResult,
  queryClient: QueryClient,
): void {
  const completion = data?.completion;
  if (!completed || !completion || completion.durationSeconds == null) return;
  if (!isForgottenTimer(completion.durationSeconds, data.todo.durationMinutes)) return;
  promptForgottenTimerAdjustment({
    completionId: completion.id,
    todoId: data.todo.id,
    taskText: data.todo.text,
    elapsedSeconds: completion.durationSeconds,
    estimatedMinutes: data.todo.durationMinutes ?? null,
    queryClient,
  });
}

function buildQuickPickDurationActions(
  completed: boolean,
  data: SetCompletedResult,
  recordQuickPickDuration: (
    todoId: string,
    completionId: string,
    durationMinutes: number,
  ) => Promise<void>,
): ToastAction[] {
  const completion = data?.completion;
  if (!completed || !completion || completion.durationSeconds !== null) return [];
  const actions: ToastAction[] = QUICK_PICK_DURATION_MINUTES.map((mins) => ({
    label: mins === 60 ? '1h' : `${mins}m`,
    testID: `toast-duration-${mins}`,
    variant: 'primary',
    onPress: () => {
      void recordQuickPickDuration(data.todo.id, completion.id, mins);
    },
  }));
  actions.push({
    label: 'Skip',
    testID: 'toast-duration-skip',
    variant: 'ghost',
    onPress: () => {},
  });
  return actions;
}

function showCompletionFeedbackToast(
  data: SetCompletedResult,
  quickPickActions: ToastAction[],
  undoRepeat: (
    todoId: string,
    completionId?: string,
    explicitBaseFields?: UndoRepeatBaseFields,
  ) => Promise<void>,
  showSuccess: ShowSuccessFn,
  showToast: ShowToastFn | undefined,
): void {
  if (data?.rescheduled && data.todo?.reminderAt) {
    const actions: ToastAction[] = [...quickPickActions];
    const completion = data.completion;
    if (completion) {
      const undoBase: UndoRepeatBaseFields = {
        completed: data.todo.completed,
        reminderAt: data.todo.reminderAt ?? null,
        reminderSent: data.todo.reminderSent,
        startedAt: data.todo.startedAt ?? null,
      };
      actions.push({
        label: 'Undo',
        testID: 'toast-undo-repeat',
        variant: 'ghost',
        onPress: () => {
          void undoRepeat(data.todo.id, completion.id, undoBase);
        },
      });
    }
    const baseMessage = formatRescheduledToast(data.todo.reminderAt);
    const message =
      quickPickActions.length > 0 ? `${baseMessage} · How long did it take?` : baseMessage;
    showSuccess(message, actions.length > 0 ? { actions, durationMs: 6500 } : undefined);
    return;
  }
  if (quickPickActions.length > 0) {
    showToast?.('How long did it take?', 'info', {
      actions: quickPickActions,
      durationMs: 6500,
    });
  }
}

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
  const pendingParentPromptBySeqRef = useRef<Map<number, PendingParentPrompt>>(new Map());
  const { slowPendingIds, isSlowPendingId, startSlowTimer, finishSlowTracking } =
    useSlowPendingTracker();

  const recordQuickPickDuration = useCallback(
    async (todoId: string, completionId: string, durationMinutes: number) => {
      try {
        await callMobileApi(API_ENDPOINTS.completions.setDuration(completionId), {
          durationMinutes,
        });
        await queryClient.invalidateQueries({ queryKey: ['todo-completions', todoId] });
        await queryClient.invalidateQueries({ queryKey: ['time-stats'] });
        const label = durationMinutes === 60 ? '1h' : `${durationMinutes}m`;
        showSuccess(`Logged ${label}`);
      } catch (err) {
        showError(formatRollbackError(err));
      }
    },
    [queryClient, showError, showSuccess],
  );

  const undoRepeat = useCallback(
    async (todoId: string, completionId?: string, explicitBaseFields?: UndoRepeatBaseFields) => {
      try {
        let baseFields = explicitBaseFields;
        if (!baseFields && listId) {
          const cached = findTodoInCache(
            queryClient.getQueryData<TodoItem[]>(['todos', listId]),
            todoId,
          );
          if (cached) {
            baseFields = {
              completed: cached.completed,
              reminderAt: cached.reminderAt ?? null,
              reminderSent: cached.reminderSent,
              startedAt: cached.startedAt ?? null,
            };
          }
        }
        const body = {
          ...(completionId ? { completionId } : {}),
          ...(baseFields ? { baseFields } : {}),
        };
        const res = await callMobileApi<{ todo?: TodoItem; undone?: boolean }>(
          API_ENDPOINTS.todos.undoRepeat(todoId),
          body,
        );
        const data = res.data;
        const restored = data?.todo;
        if (listId && restored) {
          queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
            patchTodosCache(old, restored.id, (item) => ({
              ...item,
              ...restored,
              subtasks: item.subtasks ?? restored.subtasks,
            })),
          );
          await queryClient.invalidateQueries({ queryKey: ['todo-completions', restored.id] });
          const listName = getCachedListName(queryClient, restored.listId);
          syncTaskToNativeCalendar(restored, { listName }).catch(() => {});
        }
        if (data?.undone !== false) {
          showSuccess('Undid repeat completion');
        }
      } catch (err) {
        const versionConflict = readVersionConflictError(err);
        if (versionConflict) {
          const serverTodo = versionConflict.todo;
          if (listId && serverTodo) {
            queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
              patchTodosCache(old, serverTodo.id, (item) => ({
                ...item,
                ...serverTodo,
                subtasks: item.subtasks ?? serverTodo.subtasks,
              })),
            );
            const listName = getCachedListName(queryClient, serverTodo.listId);
            syncTaskToNativeCalendar(serverTodo, { listName }).catch(() => {});
          } else if (listId) {
            queryClient.invalidateQueries({ queryKey: ['todos', listId] }).catch(() => {});
          }
          showToast?.(UPDATED_ON_ANOTHER_DEVICE_MESSAGE, 'info');
          return;
        }
        showError(formatRollbackError(err));
      }
    },
    [listId, queryClient, showError, showSuccess, showToast],
  );

  const mutation = useMutation<SetCompletedResult, unknown, SetCompletedVars, SetCompletedContext>({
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
      const res = await callMobileApi<SetCompletedResult>(
        API_ENDPOINTS.todos.setCompleted(id),
        body,
      );
      return res.data;
    },
    onMutate: async ({ id, completed, subtaskAction }) => {
      bumpTaskCompletionEpoch(queryClient, listId, id);
      if (subtaskAction === 'complete') {
        bumpSubtaskCompletionEpochs(queryClient, listId, id);
      }
      const seq = (seqByIdRef.current.get(id) ?? 0) + 1;
      seqByIdRef.current.set(id, seq);
      inFlightDesiredByIdRef.current.set(id, completed);

      const prevCount = inFlightCountByIdRef.current.get(id) ?? 0;
      if (prevCount > 0) {
        hadOverlapByIdRef.current.set(id, true);
      }
      const pendingPrompt = captureTaskBaseline(
        queryClient,
        listId,
        id,
        completed,
        baselineByIdRef.current,
      );
      if (pendingPrompt) {
        pendingParentPromptBySeqRef.current.set(seq, pendingPrompt);
      }
      inFlightCountByIdRef.current.set(id, prevCount + 1);

      setPendingIds((prev) => addPendingId(prev, id));
      startSlowTimer(id);

      if (hapticsEnabled && Platform.OS !== 'web') {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
      applyOptimisticCompletion(queryClient, listId, id, completed, subtaskAction);
      if (!listId) return { seq };

      await queryClient.cancelQueries({ queryKey: ['todos', listId] });
      if (seqByIdRef.current.get(id) === seq) {
        applyOptimisticCompletion(queryClient, listId, id, completed, subtaskAction);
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
            ['todos', listId],
            baseline.listSnapshot,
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
      const versionConflict = readVersionConflictError(error);
      if (versionConflict) {
        const serverTodo = versionConflict.todo;
        if (listId && serverTodo) {
          queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
            patchTodosCache(old, serverTodo.id, (item) => ({
              ...item,
              ...serverTodo,
              subtasks: item.subtasks ?? serverTodo.subtasks,
            })),
          );
          const listName = getCachedListName(queryClient, serverTodo.listId);
          syncTaskToNativeCalendar(serverTodo, { listName }).catch(() => {});
        } else if (listId) {
          needsReconcileRef.current = true;
        }
        showToast?.(UPDATED_ON_ANOTHER_DEVICE_MESSAGE, 'info');
        return;
      }
      const openSubtasksConflict = parseOpenSubtasksConflict(error, queryClient, listId, vars.id);
      if (openSubtasksConflict) {
        if (listId) {
          queryClient.invalidateQueries({ queryKey: ['todos', listId] }).catch(() => {});
        }
        promptOpenSubtasksAlert(
          openSubtasksConflict.openCount,
          (subtaskAction) => {
            if (inFlightDesiredByIdRef.current.get(vars.id) === true) return;
            inFlightDesiredByIdRef.current.set(vars.id, true);
            mutation.mutate({ id: vars.id, completed: true, subtaskAction });
          },
          openSubtasksConflict.pendingDeleteCount,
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
        syncCompletedTodoToCache(queryClient, listId, data, vars.subtaskAction);
      }
      if (data?.alreadyCompleted) {
        showToast?.(ALREADY_COMPLETED_OCCURRENCE_MESSAGE, 'info');
        return;
      }
      if (isLastSubtaskParentCompletion(vars, data)) {
        const completedParent = data.todo;
        showParentCompletedUndoToast(completedParent, showSuccess, () =>
          queueCompletionIfChanged(inFlightDesiredByIdRef.current, mutation.mutate, {
            id: completedParent.id,
            completed: false,
            baseFields: { completed: true },
          }),
        );
        return;
      }
      const liveParent = consumeEligibleParentPrompt(
        pendingParentPromptBySeqRef.current,
        context?.seq,
        queryClient,
        listId,
      );
      if (liveParent) {
        promptParentCompletionAlert(liveParent.text, () =>
          queueCompletionIfChanged(
            inFlightDesiredByIdRef.current,
            mutation.mutate,
            {
              id: liveParent.id,
              completed: true,
              subtaskAction: 'complete',
              baseFields: { completed: false },
              fromLastSubtaskPrompt: true,
            },
            notifyTaskCompleted,
          ),
        );
      }
      if (vars.completed) {
        void queryClient.invalidateQueries({ queryKey: ['time-stats'] });
      }
      maybePromptForgottenTimer(vars.completed, data, queryClient);
      const quickPickActions = buildQuickPickDurationActions(
        vars.completed,
        data,
        recordQuickPickDuration,
      );
      showCompletionFeedbackToast(data, quickPickActions, undoRepeat, showSuccess, showToast);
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
        void queryClient.invalidateQueries({ queryKey: ['todos', listId] });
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
      todo: Pick<TodoItem, 'id' | 'completed'> &
        Partial<
          Pick<
            TodoItem,
            'parentId' | 'pendingDelete' | 'recurrence' | 'reminderAt' | 'startedAt' | 'subtasks'
          >
        >,
      completed?: boolean,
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
        todo.completed === desired
      ) {
        return;
      }

      const cachedTodos = listId
        ? queryClient.getQueryData<TodoItem[]>(['todos', listId])
        : undefined;

      if (!desired && todo.parentId && cachedTodos) {
        const parent = cachedTodos.find((t) => t.id === todo.parentId);
        if (parent?.completed) {
          triggerErrorHaptic(hapticsEnabled);
          showError('Reopen the parent task first.');
          return;
        }
      }

      const buildBaseFields = (): SetTodoCompletedBaseFields => {
        const repeating = isRecurring(todo.recurrence);
        return {
          completed: todo.completed,
          ...(repeating
            ? {
                reminderAt: todo.reminderAt ?? null,
                recurrence: todo.recurrence ?? 'none',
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
          pendingDeleteCount,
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
    [hapticsEnabled, listId, mutation, notifyTaskCompleted, queryClient, showError],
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
export type CompleteTaskRequestOutcome = 'prompted' | 'completed' | 'already-done' | 'not-found';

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
  const todos = queryClient.getQueryData<TodoItem[]>(['todos', listId]);
  const task = todos?.find((t) => t.id === taskId);
  if (!task) return 'not-found';
  if (task.completed) return 'already-done';
  const willPrompt = shouldPromptSubtaskCompletion(task, true, todos);
  setCompleted(task, true);
  return willPrompt ? 'prompted' : 'completed';
}
