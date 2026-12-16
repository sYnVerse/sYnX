import { useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { callMobileApi } from "../api/callMobileApi";
import {
  API_ENDPOINTS,
  SAVE_FAILED_TOAST,
  applyOptimisticReorder,
  isNotFoundErrorPayload,
  isVersionConflictPayload,
  type TodoBaseFields,
  type TodoItem,
  type TodoList,
} from "../shared";
import type { ModalDraftSaveMeta } from "./useModalDraftRecovery";
import { useTheme } from "../context/ThemeContext";
import { useToast } from "../context/ToastContext";
import { getErrorMessage, triggerErrorHaptic, triggerImpactHaptic } from "../utils/feedback";
import { createTempTodoId, isTempTodoId } from "../utils/optimisticIds";
import {
  advanceTaskBaseline,
  findTodoInCache,
  formatRollbackError,
  patchTodosCache,
  restoreTodoInCache,
  type TaskBaselineSnapshot,
} from "./useSetTodoCompleted";

export interface UseSubtaskMutationsOptions {
  onAddErrorRollback?: (previousText: string) => void;
  onModalSaveSuccess?: (todo: TodoItem, meta?: ModalDraftSaveMeta) => void;
  onModalSaveError?: (error: unknown, meta: ModalDraftSaveMeta) => void;
}

type AddSubtaskVars = {
  text: string;
  durationMinutes: number | null;
};

type AddSubtaskContext = {
  tempId: string;
  listId?: string;
  parentId: string;
  previousText: string;
  skipped?: boolean;
};

type RemoveSubtaskResult = {
  id: string;
  pendingApproval: boolean;
  message?: string;
  skipped?: boolean;
};

type RemoveSubtaskContext = {
  id: string;
  listId?: string;
  removedItem?: { item: TodoItem; index: number } | null;
  removedNested?: { parentId: string; item: TodoItem; index: number } | null;
  previousPendingDelete?: boolean;
  deletesDirectly: boolean;
  skipped?: boolean;
};

type UpdateSubtaskVars = {
  id: string;
  text?: string;
  durationMinutes?: number | null;
  baseFields?: TodoBaseFields;
  modalDraft?: ModalDraftSaveMeta;
};

type UpdateSubtaskContext = {
  seq: number;
  listId?: string;
  skipped?: boolean;
};

type ReorderSubtasksVars = {
  orderedIds: string[];
};

type ReorderSubtasksContext = {
  previousTodos?: TodoItem[];
  listId?: string;
  seq: number;
  skipped?: boolean;
};

function insertSubtaskInCache(
  old: TodoItem[] | undefined,
  subtask: TodoItem,
  parentId: string
): TodoItem[] {
  const flat = old ? (old.some((t) => t.id === subtask.id) ? old : [...old, subtask]) : [subtask];
  return flat.map((item) => {
    if (item.id !== parentId || !Array.isArray(item.subtasks)) return item;
    if (item.subtasks.some((st) => st.id === subtask.id)) return item;
    return { ...item, subtasks: [...item.subtasks, subtask] };
  });
}

function removeSubtaskFromCache(
  old: TodoItem[] | undefined,
  targetId: string
): TodoItem[] | undefined {
  if (!old) return old;
  return old
    .filter((t) => t.id !== targetId)
    .map((item) =>
      item.subtasks?.some((st) => st.id === targetId)
        ? { ...item, subtasks: item.subtasks.filter((st) => st.id !== targetId) }
        : item
    );
}

function captureRemovedSubtask(
  list: TodoItem[] | undefined,
  targetId: string
): {
  removedItem: { item: TodoItem; index: number } | null;
  removedNested: { parentId: string; item: TodoItem; index: number } | null;
} {
  let removedItem: { item: TodoItem; index: number } | null = null;
  let removedNested: { parentId: string; item: TodoItem; index: number } | null = null;
  if (!list) return { removedItem, removedNested };
  list.forEach((item, index) => {
    if (item.id === targetId) {
      removedItem = { item, index };
    }
    if (item.subtasks) {
      item.subtasks.forEach((st, subIdx) => {
        if (st.id === targetId) {
          removedNested = { parentId: item.id, item: st, index: subIdx };
        }
      });
    }
  });
  return { removedItem, removedNested };
}

function restoreRemovedSubtaskInCache(
  old: TodoItem[] | undefined,
  removedItem: { item: TodoItem; index: number } | null | undefined,
  removedNested: { parentId: string; item: TodoItem; index: number } | null | undefined
): TodoItem[] | undefined {
  if (!removedItem && !removedNested) return old;
  let next = old ? [...old] : [];
  if (removedItem && !next.some((t) => t.id === removedItem.item.id)) {
    const idx = Math.max(0, Math.min(removedItem.index, next.length));
    next.splice(idx, 0, removedItem.item);
  }
  if (removedNested) {
    next = next.map((parent) => {
      if (
        parent.id !== removedNested.parentId ||
        !Array.isArray(parent.subtasks) ||
        parent.subtasks.some((s) => s.id === removedNested.item.id)
      ) {
        return parent;
      }
      const subtasks = [...parent.subtasks];
      const idx = Math.max(0, Math.min(removedNested.index, subtasks.length));
      subtasks.splice(idx, 0, removedNested.item);
      return { ...parent, subtasks };
    });
  }
  return next;
}

function reconcileCreatedSubtaskInCache(
  old: TodoItem[] | undefined,
  tempId: string | undefined,
  createdSubtask: TodoItem,
  parentId: string
): TodoItem[] {
  if (!old) return [createdSubtask];
  const hasReal = old.some((t) => t.id === createdSubtask.id);
  const nextFlat = hasReal
    ? old
        .filter((t) => t.id !== tempId)
        .map((t) => (t.id === createdSubtask.id ? { ...t, ...createdSubtask } : t))
    : tempId && old.some((t) => t.id === tempId)
      ? old.map((t) => (t.id === tempId ? createdSubtask : t))
      : [...old, createdSubtask];

  return nextFlat.map((item) => {
    if (item.id !== parentId || !Array.isArray(item.subtasks)) return item;
    const hasNestedReal = item.subtasks.some((st) => st.id === createdSubtask.id);
    if (hasNestedReal) {
      return {
        ...item,
        subtasks: item.subtasks
          .filter((st) => st.id !== tempId)
          .map((st) => (st.id === createdSubtask.id ? { ...st, ...createdSubtask } : st)),
      };
    }
    if (tempId && item.subtasks.some((st) => st.id === tempId)) {
      return {
        ...item,
        subtasks: item.subtasks.map((st) => (st.id === tempId ? createdSubtask : st)),
      };
    }
    return {
      ...item,
      subtasks: [...item.subtasks, createdSubtask],
    };
  });
}

/**
 * Optimistic add, remove, update, and reorder mutations for a task's subtasks,
 * with temp-ID reconciliation/guards, rollback on error, and tap-time haptics.
 */
export function useSubtaskMutations(
  task: TodoItem | null,
  options?: UseSubtaskMutationsOptions
) {
  const { hapticsEnabled } = useTheme();
  const { showError, showToast } = useToast();
  const queryClient = useQueryClient();

  const subtaskSeqByIdRef = useRef<Map<string, number>>(new Map());
  const subtaskInFlightCountRef = useRef<Map<string, number>>(new Map());
  const subtaskHadOverlapByIdRef = useRef<Map<string, boolean>>(new Map());
  const subtaskNeedsReconcileRef = useRef(false);
  const totalSubtaskInFlightRef = useRef(0);
  const subtaskBaselineByIdRef = useRef<Map<string, TaskBaselineSnapshot>>(new Map());
  const subtaskReorderSeqRef = useRef(0);

  const onErr = (e: unknown, fallback: string) => {
    triggerErrorHaptic(hapticsEnabled);
    showError(getErrorMessage(e, fallback));
  };

  const addSubtaskMutation = useMutation<
    TodoItem | undefined,
    unknown,
    AddSubtaskVars,
    AddSubtaskContext
  >({
    mutationFn: async ({ text, durationMinutes }: AddSubtaskVars) => {
      if (!task || isTempTodoId(task.id)) return undefined;
      const res = await callMobileApi<{ todo?: TodoItem }>(API_ENDPOINTS.todos.create(), {
        text,
        listId: task.listId,
        parentId: task.id,
        durationMinutes,
      });
      return res.data?.todo as TodoItem | undefined;
    },
    onMutate: async ({ text, durationMinutes }) => {
      if (!task || isTempTodoId(task.id)) {
        return {
          tempId: "",
          listId: task?.listId,
          parentId: task?.id ?? "",
          previousText: text,
          skipped: true,
        };
      }
      triggerImpactHaptic(hapticsEnabled);
      const listId = task.listId;
      const parentId = task.id;
      const tempId = createTempTodoId();
      const optimisticSubtask: TodoItem = {
        id: tempId,
        listId,
        parentId,
        text,
        completed: false,
        priority: "none",
        recurrence: "none",
        reminderSent: false,
        durationMinutes,
        canDeleteDirectly: true,
        createdAt: Date.now(),
      };
      const applyInsert = () => {
        queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
          insertSubtaskInCache(old, optimisticSubtask, parentId)
        );
      };
      applyInsert();
      await queryClient.cancelQueries({ queryKey: ["todos", listId] });
      applyInsert();
      return { tempId, listId, parentId, previousText: text };
    },
    onSuccess: (createdSubtask, _vars, context) => {
      if (context?.skipped || !context?.listId) return;
      if (createdSubtask) {
        queryClient.setQueryData<TodoItem[]>(["todos", context.listId], (old) =>
          reconcileCreatedSubtaskInCache(old, context.tempId, createdSubtask, context.parentId)
        );
      }
      queryClient.invalidateQueries({ queryKey: ["todos", context.listId] });
    },
    onError: (e, _vars, context) => {
      if (context?.skipped) return;
      if (context?.listId && context.tempId) {
        queryClient.setQueryData<TodoItem[]>(["todos", context.listId], (old) =>
          removeSubtaskFromCache(old, context.tempId)
        );
      }
      if (context?.previousText) {
        options?.onAddErrorRollback?.(context.previousText);
      }
      onErr(e, "Couldn't add subtask");
    },
  });

  const removeSubtaskMutation = useMutation<
    RemoveSubtaskResult,
    unknown,
    string,
    RemoveSubtaskContext
  >({
    mutationFn: async (id: string) => {
      if (isTempTodoId(id)) {
        return { id, pendingApproval: false, skipped: true };
      }
      const res = await callMobileApi<{ pendingApproval?: boolean; message?: string }>(
        API_ENDPOINTS.todos.delete(id)
      );
      return {
        id,
        pendingApproval: Boolean(res.data?.pendingApproval),
        message: res.data?.message as string | undefined,
      };
    },
    onMutate: async (id: string) => {
      const listId = task?.listId;
      if (!listId || isTempTodoId(id)) {
        return { id, listId, deletesDirectly: true, skipped: true };
      }
      triggerImpactHaptic(hapticsEnabled);
      const currentTodos = queryClient.getQueryData<TodoItem[]>(["todos", listId]);
      const listMeta = queryClient.getQueryData<TodoList>(["list_meta", listId]);
      const cached = findTodoInCache(currentTodos, id);
      const deletesDirectly = listMeta
        ? listMeta.isOwner !== false || Boolean(cached?.canDeleteDirectly)
        : true;
      const { removedItem, removedNested } = deletesDirectly
        ? captureRemovedSubtask(currentTodos, id)
        : { removedItem: null, removedNested: null };
      const previousPendingDelete = cached?.pendingDelete;

      const applyRemove = () => {
        if (deletesDirectly) {
          queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
            removeSubtaskFromCache(old, id)
          );
        } else {
          queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
            patchTodosCache(old, id, (item) => ({ ...item, pendingDelete: true }))
          );
        }
      };

      applyRemove();
      await queryClient.cancelQueries({ queryKey: ["todos", listId] });
      applyRemove();
      return {
        id,
        listId,
        removedItem,
        removedNested,
        previousPendingDelete,
        deletesDirectly,
      };
    },
    onSuccess: (result, _vars, context) => {
      if (result.skipped) return;
      const listId = context?.listId ?? task?.listId;
      if (result.pendingApproval) {
        showToast(
          result.message || "Delete request sent. The list owner must approve it.",
          "info"
        );
        if (listId && context?.deletesDirectly) {
          queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
            restoreRemovedSubtaskInCache(old, context.removedItem, context.removedNested)
          );
        }
        if (listId) {
          queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
            patchTodosCache(old, result.id, (item) => ({ ...item, pendingDelete: true }))
          );
        }
      } else if (listId) {
        queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
          removeSubtaskFromCache(old, result.id)
        );
      }
      if (listId) {
        queryClient.invalidateQueries({ queryKey: ["todos", listId] });
        queryClient.invalidateQueries({ queryKey: ["delete-requests", listId] });
      }
    },
    onError: (e, id, context) => {
      if (context?.skipped) return;
      const listId = context?.listId;
      if (listId) {
        if (context.deletesDirectly) {
          queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
            restoreRemovedSubtaskInCache(old, context.removedItem, context.removedNested)
          );
          queryClient.invalidateQueries({ queryKey: ["todos", listId] });
        } else {
          queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
            patchTodosCache(old, id, (item) => ({
              ...item,
              pendingDelete: context.previousPendingDelete,
            }))
          );
        }
      }
      onErr(e, "Couldn't remove subtask");
    },
  });

  const updateSubtaskMutation = useMutation<
    TodoItem | undefined,
    unknown,
    UpdateSubtaskVars,
    UpdateSubtaskContext
  >({
    mutationFn: async ({ id, text, durationMinutes, baseFields }: UpdateSubtaskVars) => {
      if (isTempTodoId(id)) return undefined;
      const payload: Record<string, unknown> = {};
      if (text !== undefined) payload.text = text;
      if (durationMinutes !== undefined) payload.durationMinutes = durationMinutes;
      if (baseFields !== undefined) payload.baseFields = baseFields;
      const res = await callMobileApi<{ todo?: TodoItem }>(API_ENDPOINTS.todos.update(id), payload);
      return res.data?.todo as TodoItem | undefined;
    },
    onMutate: async ({ id, text, durationMinutes }) => {
      const listId = task?.listId;
      if (isTempTodoId(id)) {
        return { seq: 0, listId, skipped: true };
      }
      triggerImpactHaptic(hapticsEnabled);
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
      if (context?.skipped) return;
      if (updatedTodo) {
        advanceTaskBaseline(subtaskBaselineByIdRef.current, vars.id, updatedTodo);
      }
      if (vars.modalDraft && updatedTodo) {
        options?.onModalSaveSuccess?.(updatedTodo, {
          ...vars.modalDraft,
          seq: context?.seq,
        });
      }
      if (context?.seq !== subtaskSeqByIdRef.current.get(vars.id)) return;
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
      if (context?.skipped) return;
      const isLatestSeq = context?.seq === subtaskSeqByIdRef.current.get(vars.id);
      const listId = context?.listId;
      if (vars.modalDraft) {
        const metaWithSeq: ModalDraftSaveMeta = {
          ...vars.modalDraft,
          seq: context?.seq,
        };
        const response = (
          e as { response?: { status?: number; data?: unknown } } | undefined
        )?.response;
        if (response?.status === 409 && isVersionConflictPayload(response.data)) {
          const serverTodo = response.data.todo;
          if (isLatestSeq) {
            advanceTaskBaseline(subtaskBaselineByIdRef.current, vars.id, serverTodo);
            if (listId) {
              queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
                patchTodosCache(old, serverTodo.id, (item) => ({
                  ...item,
                  ...serverTodo,
                }))
              );
            }
          }
          triggerErrorHaptic(hapticsEnabled);
          options?.onModalSaveError?.(e, metaWithSeq);
          return;
        }
        if (isNotFoundErrorPayload(response?.status, response?.data)) {
          if (isLatestSeq && listId) {
            queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
              removeSubtaskFromCache(old, vars.id)
            );
            queryClient.invalidateQueries({ queryKey: ["todos", listId] });
          }
          triggerErrorHaptic(hapticsEnabled);
          options?.onModalSaveError?.(e, metaWithSeq);
          return;
        }
        if (isLatestSeq) {
          const baseline = subtaskBaselineByIdRef.current.get(vars.id);
          if (listId && baseline) {
            restoreTodoInCache(queryClient, listId, vars.id, baseline);
          }
          if (listId) {
            queryClient.invalidateQueries({ queryKey: ["todos", listId] });
          }
        }
        triggerErrorHaptic(hapticsEnabled);
        if (options?.onModalSaveError) {
          options.onModalSaveError(e, metaWithSeq);
        } else {
          showError(SAVE_FAILED_TOAST);
        }
        return;
      }
      if (!isLatestSeq) return;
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
      if (context?.skipped) return;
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

  const reorderSubtasksMutation = useMutation<
    TodoItem[] | undefined,
    unknown,
    ReorderSubtasksVars,
    ReorderSubtasksContext
  >({
    mutationFn: async ({ orderedIds }: ReorderSubtasksVars) => {
      if (!task || orderedIds.some(isTempTodoId)) return undefined;
      const res = await callMobileApi<{ todos?: TodoItem[] }>(API_ENDPOINTS.todos.reorder(), {
        listId: task.listId,
        parentId: task.id,
        orderedIds,
      });
      return res.data?.todos as TodoItem[] | undefined;
    },
    onMutate: async ({ orderedIds }) => {
      const listId = task?.listId;
      const parentId = task?.id;
      if (!listId || !parentId || orderedIds.some(isTempTodoId)) {
        return { seq: 0, listId, skipped: true };
      }
      triggerImpactHaptic(hapticsEnabled);
      subtaskReorderSeqRef.current += 1;
      const seq = subtaskReorderSeqRef.current;
      const previousTodos = queryClient.getQueryData<TodoItem[]>(["todos", listId]);
      queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
        applyOptimisticReorder(old, orderedIds, parentId)
      );
      await queryClient.cancelQueries({ queryKey: ["todos", listId] });
      if (subtaskReorderSeqRef.current === seq) {
        queryClient.setQueryData<TodoItem[]>(["todos", listId], (old) =>
          applyOptimisticReorder(old, orderedIds, parentId)
        );
      }
      return { previousTodos, listId, seq };
    },
    onSuccess: (todos, _vars, context) => {
      if (context?.skipped) return;
      if (context?.seq !== subtaskReorderSeqRef.current) return;
      const listId = context?.listId;
      if (listId && todos) {
        queryClient.setQueryData<TodoItem[]>(["todos", listId], todos);
      }
      if (listId) {
        queryClient.invalidateQueries({ queryKey: ["todos", listId] });
      }
    },
    onError: (e, _vars, context) => {
      if (context?.skipped) return;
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

  return {
    addSubtaskMutation,
    removeSubtaskMutation,
    updateSubtaskMutation,
    reorderSubtasksMutation,
  };
}
