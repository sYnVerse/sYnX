import { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { callMobileApi } from '../api/callMobileApi';
import {
  API_ENDPOINTS,
  SAVE_FAILED_TOAST,
  applyOptimisticReorder,
  isNotFoundErrorPayload,
  isVersionConflictPayload,
  type CreateTodoInput,
  type TodoItem,
  type TodoList,
  type UpdateTodoInput,
} from '../shared';
import type { ModalDraftSaveMeta } from './useModalDraftRecovery';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { syncTaskToNativeCalendar, removeTaskFromNativeCalendar } from '../services/calendar';
import { getCachedListName } from '../services/listNames';
import {
  getErrorMessage,
  triggerErrorHaptic,
  triggerImpactHaptic,
  triggerSuccessHaptic,
} from '../utils/feedback';
import { createTempTodoId, isTempTodoId } from '../utils/optimisticIds';
import {
  advanceTaskBaseline,
  findTodoInCache,
  formatRollbackError,
  patchTodosCache,
  restoreTodoInCache,
  useSlowPendingTracker,
  type TaskBaselineSnapshot,
} from './useSetTodoCompleted';

export interface UseTaskMutationsOptions {
  onModalSaveSuccess?: (todo: TodoItem, meta?: ModalDraftSaveMeta) => void;
  onModalSaveError?: (error: unknown, meta: ModalDraftSaveMeta) => void;
}

type CreateTaskPayload = Partial<CreateTodoInput> & { text: string };
type UpdateTaskVars = {
  id: string;
  payload: UpdateTodoInput;
  modalDraft?: ModalDraftSaveMeta;
};
type UpdateTaskContext = { seq: number; skipped?: boolean };
type DeleteTaskVars = string | { id: string; deletesDirectly?: boolean };
type DeleteTaskResult = {
  id: string;
  pendingApproval: boolean;
  message?: string;
  skipped?: boolean;
};
type RemovedTodoEntry = { item: TodoItem; index: number };
type RemovedNestedSubtaskEntry = { parentId: string; item: TodoItem; index: number };
type DeleteTaskContext = {
  id: string;
  removedItems?: RemovedTodoEntry[];
  removedNested?: RemovedNestedSubtaskEntry[];
  previousPendingDelete?: boolean;
  deletesDirectly: boolean;
  skipped?: boolean;
};
type CreateTaskResult = {
  todo: TodoItem;
  unarchivedList: boolean;
};
type CreateTaskContext = {
  tempId: string;
};

function removeTaskFromTodosCache(
  old: TodoItem[] | undefined,
  targetId: string,
): TodoItem[] | undefined {
  if (!old) return old;
  return old
    .filter((t) => t.id !== targetId && t.parentId !== targetId)
    .map((t) =>
      t.subtasks?.some((s) => s.id === targetId)
        ? { ...t, subtasks: t.subtasks.filter((s) => s.id !== targetId) }
        : t,
    );
}

function captureRemovedTodosForTask(
  list: TodoItem[] | undefined,
  targetId: string,
): {
  removedItems: RemovedTodoEntry[];
  removedNested: RemovedNestedSubtaskEntry[];
} {
  const removedItems: RemovedTodoEntry[] = [];
  const removedNested: RemovedNestedSubtaskEntry[] = [];
  if (!list) return { removedItems, removedNested };
  list.forEach((item, index) => {
    if (item.id === targetId || item.parentId === targetId) {
      removedItems.push({ item, index });
    } else if (item.subtasks) {
      item.subtasks.forEach((sub, subIdx) => {
        if (sub.id === targetId) {
          removedNested.push({ parentId: item.id, item: sub, index: subIdx });
        }
      });
    }
  });
  return { removedItems, removedNested };
}

function insertAtClampedIndex<T>(items: T[], entry: T, index: number): T[] {
  const next = [...items];
  const targetIdx = Math.max(0, Math.min(index, next.length));
  next.splice(targetIdx, 0, entry);
  return next;
}

function restoreRemovedTodosInCache(
  old: TodoItem[] | undefined,
  removedItems: RemovedTodoEntry[] = [],
  removedNested: RemovedNestedSubtaskEntry[] = [],
): TodoItem[] | undefined {
  if (removedItems.length === 0 && removedNested.length === 0) return old;
  let next = old ? [...old] : [];
  for (const { item, index } of removedItems) {
    if (!next.some((existing) => existing.id === item.id)) {
      next = insertAtClampedIndex(next, item, index);
    }
  }
  if (removedNested.length > 0) {
    next = next.map((parent) => {
      const missing = removedNested.filter(
        (n) =>
          n.parentId === parent.id &&
          Array.isArray(parent.subtasks) &&
          !parent.subtasks.some((s) => s.id === n.item.id),
      );
      if (missing.length === 0 || !parent.subtasks) return parent;
      let subtasks = [...parent.subtasks];
      for (const n of missing) {
        subtasks = insertAtClampedIndex(subtasks, n.item, n.index);
      }
      return { ...parent, subtasks };
    });
  }
  return next;
}

function reconcileCreatedTodoInCache(
  old: TodoItem[] | undefined,
  tempId: string | undefined,
  createdTodo: TodoItem,
): TodoItem[] {
  if (!old) return [createdTodo];
  if (old.some((t) => t.id === createdTodo.id)) {
    return old
      .filter((t) => t.id !== tempId)
      .map((t) =>
        t.id === createdTodo.id
          ? { ...t, ...createdTodo, subtasks: t.subtasks ?? createdTodo.subtasks }
          : t,
      );
  }
  if (tempId && old.some((t) => t.id === tempId)) {
    return old.map((t) => (t.id === tempId ? createdTodo : t));
  }
  return [...old, createdTodo];
}

/**
 * Create, update, delete and delete-request review for one list's tasks, with
 * optimistic single-task updates (sequence-guarded rollback, calendar restore,
 * and >10s slow pending tracking), cache updates, haptics, and toasts.
 */
export function useTaskMutations(listId: string, options?: UseTaskMutationsOptions) {
  const { hapticsEnabled } = useTheme();
  const { showError, showSuccess, showToast } = useToast();
  const queryClient = useQueryClient();
  const seqByIdRef = useRef<Map<string, number>>(new Map());
  const inFlightCountByIdRef = useRef<Map<string, number>>(new Map());
  const hadOverlapByIdRef = useRef<Map<string, boolean>>(new Map());
  const needsReconcileRef = useRef(false);
  const totalUpdateInFlightRef = useRef(0);
  const baselineByIdRef = useRef<Map<string, TaskBaselineSnapshot>>(new Map());
  const { slowPendingIds, isSlowPendingId, startSlowTimer, finishSlowTracking } =
    useSlowPendingTracker();

  const onMutationError = (error: unknown, fallback: string) => {
    triggerErrorHaptic(hapticsEnabled);
    showError(getErrorMessage(error, fallback));
  };

  const deleteMutation = useMutation<DeleteTaskResult, unknown, DeleteTaskVars, DeleteTaskContext>({
    mutationFn: async (vars: DeleteTaskVars) => {
      const id = typeof vars === 'string' ? vars : vars.id;
      if (isTempTodoId(id)) {
        return { id, pendingApproval: false, skipped: true };
      }
      const res = await callMobileApi<{ pendingApproval?: boolean; message?: string }>(
        API_ENDPOINTS.todos.delete(id),
      );
      return {
        id,
        pendingApproval: Boolean(res.data?.pendingApproval),
        message: res.data?.message as string | undefined,
      };
    },
    onMutate: async (vars) => {
      const id = typeof vars === 'string' ? vars : vars.id;
      if (isTempTodoId(id)) {
        return { id, deletesDirectly: true, skipped: true };
      }
      triggerImpactHaptic(hapticsEnabled);
      const currentTodos = listId
        ? queryClient.getQueryData<TodoItem[]>(['todos', listId])
        : undefined;
      const listMeta = listId
        ? queryClient.getQueryData<TodoList>(['list_meta', listId])
        : undefined;
      const cachedTask = findTodoInCache(currentTodos, id);
      const deletesDirectly =
        typeof vars === 'object' && typeof vars.deletesDirectly === 'boolean'
          ? vars.deletesDirectly
          : listMeta
            ? listMeta.isOwner !== false || Boolean(cachedTask?.canDeleteDirectly)
            : true;
      const { removedItems, removedNested } = deletesDirectly
        ? captureRemovedTodosForTask(currentTodos, id)
        : { removedItems: [], removedNested: [] };
      const previousPendingDelete = cachedTask?.pendingDelete;

      const applyOptimisticDelete = () => {
        if (!listId) return;
        if (deletesDirectly) {
          queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
            removeTaskFromTodosCache(old, id),
          );
        } else {
          queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
            patchTodosCache(old, id, (item) => ({ ...item, pendingDelete: true })),
          );
        }
      };

      applyOptimisticDelete();
      if (listId) {
        await queryClient.cancelQueries({ queryKey: ['todos', listId] });
        applyOptimisticDelete();
      }
      return {
        id,
        removedItems,
        removedNested,
        previousPendingDelete,
        deletesDirectly,
      };
    },
    onSuccess: (result, _vars, context) => {
      if (result.skipped) return;
      if (result.pendingApproval) {
        showToast(result.message || 'Delete request sent. The list owner must approve it.', 'info');
        if (context?.deletesDirectly && listId) {
          queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
            restoreRemovedTodosInCache(old, context.removedItems, context.removedNested),
          );
        }
        queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
          patchTodosCache(old, result.id, (item) => ({ ...item, pendingDelete: true })),
        );
        queryClient.invalidateQueries({ queryKey: ['todos', listId] });
        queryClient.invalidateQueries({ queryKey: ['delete-requests', listId] });
        return;
      }
      if (result.id) {
        queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
          removeTaskFromTodosCache(old, result.id),
        );
        removeTaskFromNativeCalendar(result.id).catch(() => {});
      }
      queryClient.invalidateQueries({ queryKey: ['todos', listId] });
      queryClient.invalidateQueries({ queryKey: ['delete-requests', listId] });
    },
    onError: (e, vars, context) => {
      if (context?.skipped) return;
      const id = typeof vars === 'string' ? vars : vars.id;
      if (listId && context) {
        if (context.deletesDirectly) {
          queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
            restoreRemovedTodosInCache(old, context.removedItems, context.removedNested),
          );
          queryClient.invalidateQueries({ queryKey: ['todos', listId] });
        } else {
          queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
            patchTodosCache(old, id, (item) => ({
              ...item,
              pendingDelete: context.previousPendingDelete,
            })),
          );
        }
      }
      onMutationError(e, "Couldn't delete task");
    },
  });

  const reviewDeleteMutation = useMutation({
    mutationFn: async ({
      requestId,
      decision,
    }: {
      requestId: string;
      decision: 'approve' | 'decline';
    }) => {
      const res = await callMobileApi(API_ENDPOINTS.deleteRequests.decide(requestId), { decision });
      return res.data as { decision: string; listId?: string; targetType?: string };
    },
    onMutate: () => {
      triggerSuccessHaptic(hapticsEnabled);
    },
    onSuccess: (data) => {
      showSuccess(data.decision === 'approve' ? 'Delete approved' : 'Delete declined');
      queryClient.invalidateQueries({ queryKey: ['todos', listId] });
      queryClient.invalidateQueries({ queryKey: ['delete-requests', listId] });
      queryClient.invalidateQueries({ queryKey: ['lists'] });
      if (data.targetType === 'list') {
        queryClient.invalidateQueries({ queryKey: ['list_meta', listId] });
      }
    },
    onError: (e) => onMutationError(e, "Couldn't update delete request"),
  });

  const createMutation = useMutation<
    CreateTaskResult,
    unknown,
    CreateTaskPayload,
    CreateTaskContext
  >({
    mutationFn: async (newTodo: CreateTaskPayload) => {
      const targetListId = newTodo?.listId || listId;
      const res = await callMobileApi<{ todo: TodoItem; unarchivedList?: boolean }>(
        API_ENDPOINTS.todos.create(),
        { ...newTodo, listId: targetListId },
      );
      return {
        todo: res.data.todo as TodoItem,
        unarchivedList: Boolean(res.data?.unarchivedList),
      };
    },
    onMutate: async (newTodo: CreateTaskPayload) => {
      triggerSuccessHaptic(hapticsEnabled);
      const targetListId = newTodo?.listId || listId;
      const tempId = createTempTodoId();
      const optimisticTodo: TodoItem = {
        id: tempId,
        listId: targetListId,
        parentId: newTodo?.parentId ?? null,
        text: typeof newTodo?.text === 'string' ? newTodo.text : '',
        completed: false,
        priority: newTodo?.priority ?? 'none',
        recurrence: newTodo?.recurrence ?? 'none',
        reminderAt: newTodo?.reminderAt ?? undefined,
        reminderSent: false,
        durationMinutes: newTodo?.durationMinutes ?? null,
        canDeleteDirectly: true,
        createdAt: Date.now(),
      };
      const applyOptimisticCreate = () => {
        if (!targetListId) return;
        queryClient.setQueryData<TodoItem[]>(['todos', targetListId], (old) => {
          if (!old) return [optimisticTodo];
          return old.some((t) => t.id === tempId) ? old : [...old, optimisticTodo];
        });
      };
      applyOptimisticCreate();
      if (targetListId) {
        await queryClient.cancelQueries({ queryKey: ['todos', targetListId] });
        applyOptimisticCreate();
      }
      return { tempId };
    },
    onSuccess: ({ todo: createdTodo, unarchivedList }, vars, context) => {
      const targetListId = createdTodo?.listId || vars?.listId || listId;
      if (createdTodo) {
        queryClient.setQueryData<TodoItem[]>(['todos', targetListId], (old) =>
          reconcileCreatedTodoInCache(old, context?.tempId, createdTodo),
        );
        syncTaskToNativeCalendar(createdTodo, {
          listName: getCachedListName(queryClient, createdTodo.listId),
        }).catch(() => {});
      }
      if (unarchivedList) {
        queryClient.setQueryData<
          { isArchived?: boolean; archivedAt?: number | null } & Record<string, unknown>
        >(['list_meta', targetListId], (old) =>
          old ? { ...old, isArchived: false, archivedAt: null } : old,
        );
        queryClient.invalidateQueries({ queryKey: ['lists'] });
        queryClient.invalidateQueries({ queryKey: ['list_meta', targetListId] });
        showSuccess('List unarchived');
      }
      queryClient.invalidateQueries({ queryKey: ['todos', targetListId] });
    },
    onError: (e, vars, context) => {
      const targetListId = vars?.listId || listId;
      if (targetListId && context?.tempId) {
        queryClient.setQueryData<TodoItem[]>(['todos', targetListId], (old) =>
          removeTaskFromTodosCache(old, context.tempId),
        );
      }
      onMutationError(e, "Couldn't create task");
    },
  });

  const updateMutation = useMutation<TodoItem, unknown, UpdateTaskVars, UpdateTaskContext>({
    mutationFn: async ({ id, payload }: UpdateTaskVars) => {
      if (isTempTodoId(id)) {
        const cached = listId
          ? findTodoInCache(queryClient.getQueryData<TodoItem[]>(['todos', listId]), id)
          : undefined;
        return (
          cached ?? {
            id,
            listId,
            text: '',
            completed: false,
            priority: 'none',
            recurrence: 'none',
            reminderSent: false,
            createdAt: Date.now(),
          }
        );
      }
      const res = await callMobileApi<{ todo: TodoItem }>(API_ENDPOINTS.todos.update(id), payload);
      return res.data.todo as TodoItem;
    },
    onMutate: async ({ id, payload }) => {
      if (isTempTodoId(id)) {
        return { seq: 0, skipped: true };
      }
      triggerSuccessHaptic(hapticsEnabled);
      const seq = (seqByIdRef.current.get(id) ?? 0) + 1;
      seqByIdRef.current.set(id, seq);
      const prevCount = inFlightCountByIdRef.current.get(id) ?? 0;
      if (prevCount > 0) {
        hadOverlapByIdRef.current.set(id, true);
      }
      if (!baselineByIdRef.current.has(id) && listId) {
        const listSnapshot = queryClient.getQueryData<TodoItem[]>(['todos', listId]);
        const itemSnapshot = findTodoInCache(listSnapshot, id);
        baselineByIdRef.current.set(id, { listSnapshot, itemSnapshot });
      }
      inFlightCountByIdRef.current.set(id, prevCount + 1);
      totalUpdateInFlightRef.current += 1;
      startSlowTimer(id);

      const targetMoveListId =
        typeof payload?.listId === 'string' && payload.listId && payload.listId !== listId
          ? payload.listId
          : null;

      const applyOptimistic = () => {
        if (!listId) return;
        const { updateRecurrenceAnchor, ...restPatch } = (payload || {}) as Partial<TodoItem> & {
          reminderAt?: number | null;
          updateRecurrenceAnchor?: boolean;
        };
        const buildOptimisticTodo = (item: TodoItem, extra?: Partial<TodoItem>): TodoItem => {
          const nextReminderAt =
            restPatch.reminderAt === null ? undefined : (restPatch.reminderAt ?? item.reminderAt);
          const nextRecurrence = restPatch.recurrence ?? item.recurrence ?? 'none';
          const isRecurringNext = nextRecurrence !== 'none';
          let nextAnchor = item.recurrenceAnchorAt;
          if (!isRecurringNext || nextReminderAt == null) {
            nextAnchor = undefined;
          } else if (restPatch.reminderAt !== undefined) {
            if (updateRecurrenceAnchor === false) {
              if (
                restPatch.recurrence !== undefined &&
                restPatch.recurrence !== (item.recurrence ?? 'none')
              ) {
                nextAnchor = nextReminderAt;
              } else {
                nextAnchor = item.recurrenceAnchorAt ?? item.reminderAt ?? nextReminderAt;
              }
            } else {
              nextAnchor = nextReminderAt;
            }
          } else if (restPatch.recurrence !== undefined) {
            if (
              restPatch.recurrence !== (item.recurrence ?? 'none') ||
              item.recurrenceAnchorAt == null
            ) {
              nextAnchor = nextReminderAt;
            }
          }
          return {
            ...item,
            ...restPatch,
            ...extra,
            reminderAt: nextReminderAt,
            recurrenceAnchorAt: nextAnchor,
          };
        };

        if (targetMoveListId) {
          const baselineItem = baselineByIdRef.current.get(id)?.itemSnapshot;
          queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
            removeTaskFromTodosCache(old, id),
          );
          if (baselineItem && queryClient.getQueryData<TodoItem[]>(['todos', targetMoveListId])) {
            const movedItem = buildOptimisticTodo(baselineItem, {
              listId: targetMoveListId,
              subtasks: baselineItem.subtasks?.map((s) => ({
                ...s,
                listId: targetMoveListId,
              })),
            });
            queryClient.setQueryData<TodoItem[]>(['todos', targetMoveListId], (old) => {
              const existing = old ?? [];
              if (existing.some((t) => t.id === id)) {
                return patchTodosCache(existing, id, () => movedItem);
              }
              return [...existing, movedItem];
            });
          }
          return;
        }
        queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
          patchTodosCache(old, id, (item) => buildOptimisticTodo(item)),
        );
      };

      applyOptimistic();
      if (listId) {
        await queryClient.cancelQueries({ queryKey: ['todos', listId] });
        if (targetMoveListId) {
          await queryClient.cancelQueries({ queryKey: ['todos', targetMoveListId] });
        }
        if (seqByIdRef.current.get(id) === seq) {
          applyOptimistic();
        }
      }
      return { seq };
    },
    onSuccess: (updatedTodo, vars, context) => {
      if (context?.skipped) return;
      if (updatedTodo) {
        advanceTaskBaseline(baselineByIdRef.current, vars.id, updatedTodo);
      }
      if (vars.modalDraft && updatedTodo) {
        options?.onModalSaveSuccess?.(updatedTodo, {
          ...vars.modalDraft,
          seq: context?.seq,
        });
      }
      if (context?.seq !== seqByIdRef.current.get(vars.id)) return;
      const movedToListId =
        typeof vars.payload?.listId === 'string' &&
        vars.payload.listId &&
        vars.payload.listId !== listId
          ? vars.payload.listId
          : null;

      if (updatedTodo && listId) {
        if (movedToListId) {
          queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
            removeTaskFromTodosCache(old, updatedTodo.id),
          );
          if (queryClient.getQueryData<TodoItem[]>(['todos', movedToListId])) {
            queryClient.setQueryData<TodoItem[]>(['todos', movedToListId], (old) => {
              const existing = old ?? [];
              if (existing.some((t) => t.id === updatedTodo.id)) {
                return patchTodosCache(existing, updatedTodo.id, (item) => ({
                  ...item,
                  ...updatedTodo,
                  subtasks: item.subtasks ?? updatedTodo.subtasks,
                }));
              }
              return [...existing, updatedTodo];
            });
          }
          queryClient.invalidateQueries({ queryKey: ['todos', movedToListId] });
          void import('../services/widgetSync')
            .then(({ syncAllWidgets }) => syncAllWidgets(queryClient))
            .catch(() => {});
        } else {
          queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
            patchTodosCache(old, updatedTodo.id, (item) => ({
              ...item,
              ...updatedTodo,
              subtasks: item.subtasks ?? updatedTodo.subtasks,
            })),
          );
        }
        syncTaskToNativeCalendar(updatedTodo, {
          listName: getCachedListName(queryClient, updatedTodo.listId),
        }).catch(() => {});
      }
      if (listId && totalUpdateInFlightRef.current <= 1) {
        queryClient.invalidateQueries({ queryKey: ['todos', listId] });
      }
    },
    onError: (error, vars, context) => {
      if (context?.skipped) return;
      const isLatestSeq = context?.seq === seqByIdRef.current.get(vars.id);
      const movedToListId =
        typeof vars.payload?.listId === 'string' &&
        vars.payload.listId &&
        vars.payload.listId !== listId
          ? vars.payload.listId
          : null;
      const rollbackMovedList = () => {
        if (movedToListId) {
          queryClient.setQueryData<TodoItem[]>(['todos', movedToListId], (old) =>
            removeTaskFromTodosCache(old, vars.id),
          );
          queryClient.invalidateQueries({ queryKey: ['todos', movedToListId] });
        }
      };

      if (vars.modalDraft) {
        const metaWithSeq: ModalDraftSaveMeta = {
          ...vars.modalDraft,
          seq: context?.seq,
        };
        const response = (error as { response?: { status?: number; data?: unknown } } | undefined)
          ?.response;
        if (response?.status === 409 && isVersionConflictPayload(response.data)) {
          const serverTodo = response.data.todo;
          if (isLatestSeq) {
            advanceTaskBaseline(baselineByIdRef.current, vars.id, serverTodo);
            if (listId) {
              queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
                patchTodosCache(old, serverTodo.id, (item) => ({
                  ...item,
                  ...serverTodo,
                  subtasks: item.subtasks ?? serverTodo.subtasks,
                })),
              );
              syncTaskToNativeCalendar(serverTodo, {
                listName: getCachedListName(queryClient, serverTodo.listId),
              }).catch(() => {});
            }
          }
          triggerErrorHaptic(hapticsEnabled);
          options?.onModalSaveError?.(error, metaWithSeq);
          return;
        }
        if (isNotFoundErrorPayload(response?.status, response?.data)) {
          if (isLatestSeq) {
            if (listId) {
              queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
                removeTaskFromTodosCache(old, vars.id),
              );
              queryClient.invalidateQueries({ queryKey: ['todos', listId] });
            }
            removeTaskFromNativeCalendar(vars.id).catch(() => {});
          }
          triggerErrorHaptic(hapticsEnabled);
          options?.onModalSaveError?.(error, metaWithSeq);
          return;
        }
        if (isLatestSeq) {
          const baseline = baselineByIdRef.current.get(vars.id);
          if (listId && baseline) {
            restoreTodoInCache(queryClient, listId, vars.id, baseline);
            rollbackMovedList();
            if (baseline.itemSnapshot) {
              if (baseline.itemSnapshot.reminderAt) {
                syncTaskToNativeCalendar(baseline.itemSnapshot, {
                  listName: getCachedListName(queryClient, baseline.itemSnapshot.listId),
                }).catch(() => {});
              } else {
                removeTaskFromNativeCalendar(vars.id).catch(() => {});
              }
            }
          }
          if (listId) {
            queryClient.invalidateQueries({ queryKey: ['todos', listId] });
          }
        }
        triggerErrorHaptic(hapticsEnabled);
        if (options?.onModalSaveError) {
          options.onModalSaveError(error, metaWithSeq);
        } else {
          showError(SAVE_FAILED_TOAST);
        }
        return;
      }
      if (!isLatestSeq) return;
      const baseline = baselineByIdRef.current.get(vars.id);
      if (listId && baseline) {
        restoreTodoInCache(queryClient, listId, vars.id, baseline);
        rollbackMovedList();
        if (baseline.itemSnapshot) {
          if (baseline.itemSnapshot.reminderAt) {
            syncTaskToNativeCalendar(baseline.itemSnapshot, {
              listName: getCachedListName(queryClient, baseline.itemSnapshot.listId),
            }).catch(() => {});
          } else {
            removeTaskFromNativeCalendar(vars.id).catch(() => {});
          }
        }
      }
      if (listId && hadOverlapByIdRef.current.get(vars.id)) {
        needsReconcileRef.current = true;
      }
      triggerErrorHaptic(hapticsEnabled);
      showError(formatRollbackError(error));
    },
    onSettled: (_data, _error, vars, context) => {
      if (context?.skipped) return;
      totalUpdateInFlightRef.current = Math.max(0, totalUpdateInFlightRef.current - 1);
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
        queryClient.invalidateQueries({ queryKey: ['todos', listId] });
      }
      if (context?.seq !== seqByIdRef.current.get(vars.id)) return;
      finishSlowTracking(vars.id);
    },
  });

  type ReorderTasksVars = { orderedIds: string[]; parentId?: string | null };
  type ReorderTasksContext = { previousTodos?: TodoItem[]; seq: number; skipped?: boolean };
  const reorderSeqRef = useRef(0);

  const reorderMutation = useMutation<
    TodoItem[] | undefined,
    unknown,
    ReorderTasksVars,
    ReorderTasksContext
  >({
    mutationFn: async ({ orderedIds, parentId = null }: ReorderTasksVars) => {
      if (orderedIds.some(isTempTodoId)) return undefined;
      const res = await callMobileApi<{ todos?: TodoItem[] }>(API_ENDPOINTS.todos.reorder(), {
        listId,
        parentId,
        orderedIds,
      });
      return res.data?.todos as TodoItem[] | undefined;
    },
    onMutate: async ({ orderedIds, parentId = null }) => {
      if (orderedIds.some(isTempTodoId)) {
        return { seq: 0, skipped: true };
      }
      triggerSuccessHaptic(hapticsEnabled);
      reorderSeqRef.current += 1;
      const seq = reorderSeqRef.current;
      const previousTodos = listId
        ? queryClient.getQueryData<TodoItem[]>(['todos', listId])
        : undefined;
      if (listId) {
        queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
          applyOptimisticReorder(old, orderedIds, parentId),
        );
        await queryClient.cancelQueries({ queryKey: ['todos', listId] });
        if (reorderSeqRef.current === seq) {
          queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
            applyOptimisticReorder(old, orderedIds, parentId),
          );
        }
      }
      return { previousTodos, seq };
    },
    onSuccess: (todos, _vars, context) => {
      if (context?.skipped) return;
      if (context?.seq !== reorderSeqRef.current) return;
      if (listId && todos) {
        queryClient.setQueryData<TodoItem[]>(['todos', listId], todos);
      }
      if (listId) {
        queryClient.invalidateQueries({ queryKey: ['todos', listId] });
        queryClient.invalidateQueries({ queryKey: ['active_list_todos_preview', listId] });
      }
    },
    onError: (e, _vars, context) => {
      if (context?.skipped) return;
      if (context?.seq !== reorderSeqRef.current) return;
      if (listId && context.previousTodos !== undefined) {
        queryClient.setQueryData<TodoItem[]>(['todos', listId], context.previousTodos);
      }
      if (listId) {
        queryClient.invalidateQueries({ queryKey: ['todos', listId] });
      }
      onMutationError(e, "Couldn't reorder tasks");
    },
  });

  return {
    createMutation,
    updateMutation,
    reorderMutation,
    deleteMutation,
    reviewDeleteMutation,
    slowPendingIds,
    isSlowPendingId,
  };
}
