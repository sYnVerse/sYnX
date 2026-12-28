import { useCallback, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import axios from 'axios';
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import { callMobileApi } from '../api/callMobileApi';
import {
  API_ENDPOINTS,
  UPDATED_ON_ANOTHER_DEVICE_MESSAGE,
  applyStartTodoLocal,
  isRecurring,
  type TodoItem,
} from '../shared';
import { useToast } from '../context/ToastContext';
import { useTheme } from '../context/ThemeContext';
import { triggerErrorHaptic } from '../utils/feedback';
import { isTempTodoId } from '../utils/optimisticIds';
import {
  advanceTaskBaseline,
  findTodoInCache,
  formatRollbackError,
  getTaskCompletionEpoch,
  patchTodosCache,
  restoreTodoInCache,
  useSlowPendingTracker,
  type TaskBaselineSnapshot,
} from './useSetTodoCompleted';

type StartTodoVars =
  | {
      id: string;
      action: 'start';
      startedAt: number;
      baseStartedAt?: number | null;
      expectedReminderAt?: number | null;
    }
  | { id: string; action: 'cancel'; baseStartedAt?: number | null };

type StartTodoResult = {
  success: boolean;
  todo: TodoItem;
};

type StartTodoContext = { seq: number; completionEpoch: number };

/**
 * Starts or cancels a task timer with optimistic cache updates, per-task sequence
 * tracking, rollback + error toast on failure, and slow-pending indicators.
 */
export function useStartTodo(listId: string | undefined) {
  const queryClient = useQueryClient();
  const { showError, showToast } = useToast();
  const { hapticsEnabled } = useTheme();
  const [pendingIds, setPendingIds] = useState<Set<string>>(() => new Set());
  const seqByIdRef = useRef<Map<string, number>>(new Map());
  const inFlightCountByIdRef = useRef<Map<string, number>>(new Map());
  const needsReconcileRef = useRef(false);
  const baselineByIdRef = useRef<Map<string, TaskBaselineSnapshot>>(new Map());
  const { slowPendingIds, isSlowPendingId, startSlowTimer, finishSlowTracking } =
    useSlowPendingTracker();

  const mutation = useMutation<StartTodoResult, unknown, StartTodoVars, StartTodoContext>({
    mutationFn: async (vars: StartTodoVars) => {
      if (vars.action === 'start') {
        const baseFields: { startedAt?: number | null; reminderAt?: number | null } = {};
        if (vars.baseStartedAt !== undefined) {
          baseFields.startedAt = vars.baseStartedAt;
        }
        if (vars.expectedReminderAt !== undefined) {
          baseFields.reminderAt = vars.expectedReminderAt;
        }
        const res = await callMobileApi<StartTodoResult>(API_ENDPOINTS.todos.start(vars.id), {
          startedAt: vars.startedAt,
          ...(Object.keys(baseFields).length > 0 ? { baseFields } : {}),
          ...(vars.expectedReminderAt !== undefined
            ? { expectedReminderAt: vars.expectedReminderAt }
            : {}),
        });
        return res.data;
      }
      const res = await callMobileApi<StartTodoResult>(
        API_ENDPOINTS.todos.cancelStart(vars.id),
        undefined,
        vars.baseStartedAt !== undefined
          ? {
              params: {
                baseStartedAt: vars.baseStartedAt === null ? 'null' : String(vars.baseStartedAt),
              },
            }
          : undefined,
      );
      return res.data;
    },
    onMutate: async (vars) => {
      const seq = (seqByIdRef.current.get(vars.id) ?? 0) + 1;
      seqByIdRef.current.set(vars.id, seq);
      const completionEpoch = getTaskCompletionEpoch(queryClient, listId, vars.id);

      const prevCount = inFlightCountByIdRef.current.get(vars.id) ?? 0;
      if (!baselineByIdRef.current.has(vars.id) && listId) {
        const listSnapshot = queryClient.getQueryData<TodoItem[]>(['todos', listId]);
        const itemSnapshot = findTodoInCache(listSnapshot, vars.id);
        baselineByIdRef.current.set(vars.id, { listSnapshot, itemSnapshot });
      }
      inFlightCountByIdRef.current.set(vars.id, prevCount + 1);

      setPendingIds((prev) => {
        if (prev.has(vars.id)) return prev;
        const next = new Set(prev);
        next.add(vars.id);
        return next;
      });
      startSlowTimer(vars.id);

      const startedAt = vars.action === 'start' ? vars.startedAt : null;
      const applyOptimistic = () => {
        if (!listId) return;
        queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
          patchTodosCache(old, vars.id, (item) => applyStartTodoLocal(item, startedAt)),
        );
      };

      if (hapticsEnabled && Platform.OS !== 'web') {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }
      applyOptimistic();
      if (listId) {
        await queryClient.cancelQueries({ queryKey: ['todos', listId] });
        if (
          seqByIdRef.current.get(vars.id) === seq &&
          getTaskCompletionEpoch(queryClient, listId, vars.id) === completionEpoch
        ) {
          applyOptimistic();
        }
      }
      return { seq, completionEpoch };
    },
    onError: (error, vars, context) => {
      if (context?.seq !== seqByIdRef.current.get(vars.id)) return;
      if (context?.completionEpoch !== getTaskCompletionEpoch(queryClient, listId, vars.id)) {
        return;
      }
      if (
        axios.isAxiosError(error) &&
        error.response?.status === 409 &&
        (error.response?.data as { code?: unknown } | undefined)?.code === 'version_conflict'
      ) {
        const serverTodo = (error.response?.data as { todo?: TodoItem } | undefined)?.todo;
        if (listId && serverTodo) {
          queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
            patchTodosCache(old, serverTodo.id, (item) => ({
              ...item,
              ...serverTodo,
              subtasks: item.subtasks ?? serverTodo.subtasks,
            })),
          );
        } else {
          needsReconcileRef.current = true;
        }
        showToast?.(UPDATED_ON_ANOTHER_DEVICE_MESSAGE, 'info');
        return;
      }
      const baseline = baselineByIdRef.current.get(vars.id);
      if (listId && baseline) {
        restoreTodoInCache(queryClient, listId, vars.id, baseline);
      }
      needsReconcileRef.current = true;
      triggerErrorHaptic(hapticsEnabled);
      showError(formatRollbackError(error));
    },
    onSuccess: (data, vars, context) => {
      if (context?.completionEpoch !== getTaskCompletionEpoch(queryClient, listId, vars.id)) {
        return;
      }
      if (data?.todo) {
        advanceTaskBaseline(baselineByIdRef.current, vars.id, data.todo);
      }
      if (context?.seq !== seqByIdRef.current.get(vars.id)) return;
      if (listId && data?.todo) {
        queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
          patchTodosCache(old, data.todo.id, (item) => ({
            ...item,
            ...data.todo,
            subtasks: item.subtasks ?? data.todo.subtasks,
          })),
        );
      }
    },
    onSettled: (_data, _error, vars, context) => {
      const nextCount = Math.max(0, (inFlightCountByIdRef.current.get(vars.id) ?? 1) - 1);
      if (nextCount === 0) {
        inFlightCountByIdRef.current.delete(vars.id);
        baselineByIdRef.current.delete(vars.id);
      } else {
        inFlightCountByIdRef.current.set(vars.id, nextCount);
      }

      if (needsReconcileRef.current && listId && inFlightCountByIdRef.current.size === 0) {
        needsReconcileRef.current = false;
        queryClient.invalidateQueries({ queryKey: ['todos', listId] }).catch(() => {});
      }

      if (context?.seq !== seqByIdRef.current.get(vars.id)) return;
      finishSlowTracking(vars.id);
      setPendingIds((prev) => {
        if (!prev.has(vars.id)) return prev;
        const next = new Set(prev);
        next.delete(vars.id);
        return next;
      });
    },
  });

  const getCachedTodo = useCallback(
    (id: string): TodoItem | undefined => {
      if (!listId) return undefined;
      const listSnapshot = queryClient.getQueryData<TodoItem[]>(['todos', listId]);
      return findTodoInCache(listSnapshot, id);
    },
    [listId, queryClient],
  );

  const startTodo = useCallback(
    (
      id: string,
      startedAt: number,
      baseStartedAt?: number | null,
      expectedReminderAt?: number | null,
    ) => {
      if (isTempTodoId(id)) return;
      const cached = getCachedTodo(id);
      const resolvedBase =
        baseStartedAt !== undefined
          ? baseStartedAt
          : cached
            ? (cached.startedAt ?? null)
            : undefined;
      const resolvedExpectedReminderAt =
        expectedReminderAt !== undefined
          ? expectedReminderAt
          : cached && isRecurring(cached.recurrence)
            ? (cached.reminderAt ?? null)
            : undefined;
      mutation.mutate({
        id,
        action: 'start',
        startedAt,
        baseStartedAt: resolvedBase,
        ...(resolvedExpectedReminderAt !== undefined
          ? { expectedReminderAt: resolvedExpectedReminderAt }
          : {}),
      });
    },
    [getCachedTodo, mutation],
  );

  const cancelStartTodo = useCallback(
    (id: string, baseStartedAt?: number | null) => {
      if (isTempTodoId(id)) return;
      const cached = getCachedTodo(id);
      const resolvedBase =
        baseStartedAt !== undefined
          ? baseStartedAt
          : cached
            ? (cached.startedAt ?? null)
            : undefined;
      mutation.mutate({ id, action: 'cancel', baseStartedAt: resolvedBase });
    },
    [getCachedTodo, mutation],
  );

  const toggleStartTodo = useCallback(
    (
      todo: Pick<TodoItem, 'id' | 'startedAt'> &
        Partial<Pick<TodoItem, 'recurrence' | 'reminderAt'>>,
      startedAt: number,
    ) => {
      if (isTempTodoId(todo.id)) return;
      if (todo.startedAt != null) {
        mutation.mutate({ id: todo.id, action: 'cancel', baseStartedAt: todo.startedAt });
      } else {
        const expectedReminderAt = isRecurring(todo.recurrence)
          ? (todo.reminderAt ?? null)
          : undefined;
        mutation.mutate({
          id: todo.id,
          action: 'start',
          startedAt,
          baseStartedAt: todo.startedAt ?? null,
          ...(expectedReminderAt !== undefined ? { expectedReminderAt } : {}),
        });
      }
    },
    [mutation],
  );

  const isPendingId = useCallback((id: string) => pendingIds.has(id), [pendingIds]);

  return {
    startTodo,
    cancelStartTodo,
    toggleStartTodo,
    isPendingId,
    pendingIds,
    isSlowPendingId,
    slowPendingIds,
  };
}
