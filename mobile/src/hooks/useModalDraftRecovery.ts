import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DISMISS_ACTION_LABEL,
  RECOVERED_DRAFT_TTL_MS,
  REOPEN_ACTION_LABEL,
  TASK_DELETED_TOAST,
  getRecoveryToastMessage,
  isEditableTodoField,
  isNotFoundErrorPayload,
  isRecoveredDraftExpired,
  isVersionConflictPayload,
  type EditableTodoField,
  type RecoveredTaskDraft,
  type TaskDraftValues,
  type TodoBaseFields,
  type TodoItem,
} from "../shared";
import { useToast } from "../context/ToastContext";
import {
  loadRecoveredDrafts,
  removeRecoveredDraft,
  saveRecoveredDraft,
} from "../services/recoveredDraftStorage";
import { findTodoInCache } from "./useSetTodoCompleted";

export interface ModalDraftSaveMeta {
  kind: "task" | "subtask";
  todoId: string;
  listId: string;
  dirtyFields: EditableTodoField[];
  draftValues: TaskDraftValues;
  baseFields: TodoBaseFields;
}

export interface UseModalDraftRecoveryOptions {
  listId: string;
  userId?: string;
  rawTodos: TodoItem[] | undefined;
  onReopenTask: (task: TodoItem, draft: RecoveredTaskDraft) => void;
  onReopenSubtask: (subtask: TodoItem, draft: RecoveredTaskDraft) => void;
}

const RECOVERY_TOAST_ID = "modal-draft-recovery";

export function useModalDraftRecovery({
  listId,
  userId,
  rawTodos,
  onReopenTask,
  onReopenSubtask,
}: UseModalDraftRecoveryOptions) {
  const { showToast, showError, dismissToast } = useToast();
  const [draftsByTodoId, setDraftsByTodoId] = useState<
    Record<string, RecoveredTaskDraft>
  >({});
  const [referenceNow] = useState(() => Date.now());
  const promptedDraftKeysRef = useRef<Set<string>>(new Set());
  const lastPromptedTodoIdRef = useRef<string | null>(null);

  const showToastRef = useRef(showToast);
  const showErrorRef = useRef(showError);
  const dismissToastRef = useRef(dismissToast);
  const rawTodosRef = useRef(rawTodos);
  const onReopenTaskRef = useRef(onReopenTask);
  const onReopenSubtaskRef = useRef(onReopenSubtask);
  const userIdRef = useRef(userId);
  const draftsRef = useRef(draftsByTodoId);

  useEffect(() => {
    showToastRef.current = showToast;
    showErrorRef.current = showError;
    dismissToastRef.current = dismissToast;
    rawTodosRef.current = rawTodos;
    onReopenTaskRef.current = onReopenTask;
    onReopenSubtaskRef.current = onReopenSubtask;
    userIdRef.current = userId;
    draftsRef.current = draftsByTodoId;
  });

  const activeDraftsForList = useMemo(() => {
    const filtered: Record<string, RecoveredTaskDraft> = {};
    for (const [id, draft] of Object.entries(draftsByTodoId)) {
      if (isRecoveredDraftExpired(draft, referenceNow, RECOVERED_DRAFT_TTL_MS)) continue;
      if (draft.listId !== listId) continue;
      if (userId && draft.userId && draft.userId !== userId) continue;
      filtered[id] = draft;
    }
    return filtered;
  }, [draftsByTodoId, listId, referenceNow, userId]);

  const activeDraft = useMemo(() => {
    let latest: RecoveredTaskDraft | null = null;
    for (const candidate of Object.values(activeDraftsForList)) {
      if (!latest || candidate.savedAt >= latest.savedAt) {
        latest = candidate;
      }
    }
    return latest;
  }, [activeDraftsForList]);

  const clearDraft = useCallback(
    (todoId?: string) => {
      const currentDrafts = draftsRef.current;
      const targetId = todoId ?? activeDraft?.todoId;
      if (!targetId) return;

      const existing = currentDrafts[targetId];
      if (!existing) {
        if (lastPromptedTodoIdRef.current === targetId) {
          lastPromptedTodoIdRef.current = null;
          dismissToastRef.current(RECOVERY_TOAST_ID);
        }
        return;
      }

      setDraftsByTodoId((prev) => {
        if (!prev[targetId]) return prev;
        const next = { ...prev };
        delete next[targetId];
        return next;
      });
      if (lastPromptedTodoIdRef.current === targetId) {
        lastPromptedTodoIdRef.current = null;
        dismissToastRef.current(RECOVERY_TOAST_ID);
      }
      void removeRecoveredDraft(targetId, existing.userId ?? userIdRef.current);
    },
    [activeDraft]
  );

  const clearDraftRef = useRef(clearDraft);
  useEffect(() => {
    clearDraftRef.current = clearDraft;
  });

  const presentRecoveryToast = useCallback((draft: RecoveredTaskDraft) => {
    const key = `${draft.todoId}:${draft.savedAt}`;
    promptedDraftKeysRef.current.add(key);
    lastPromptedTodoIdRef.current = draft.todoId;
    const message = getRecoveryToastMessage(draft);
    const tone = draft.isConflict ? "info" : "error";

    showToastRef.current(message, tone, {
      id: RECOVERY_TOAST_ID,
      durationMs: null,
      actions: [
        {
          label: REOPEN_ACTION_LABEL,
          testID: "toast-reopen",
          variant: "primary",
          onPress: () => {
            const cachedTodo = findTodoInCache(rawTodosRef.current, draft.todoId);
            if (!cachedTodo) {
              clearDraftRef.current(draft.todoId);
              showErrorRef.current(TASK_DELETED_TOAST);
              return;
            }
            const resolvedTodo =
              draft.serverTodo &&
              (draft.serverTodo.version ?? 1) >= (cachedTodo.version ?? 1)
                ? {
                    ...cachedTodo,
                    ...draft.serverTodo,
                    subtasks: cachedTodo.subtasks ?? draft.serverTodo.subtasks,
                  }
                : cachedTodo;
            if (draft.kind === "subtaskModal") {
              onReopenSubtaskRef.current(resolvedTodo, draft);
            } else {
              onReopenTaskRef.current(resolvedTodo, draft);
            }
          },
        },
        {
          label: DISMISS_ACTION_LABEL,
          testID: "toast-dismiss",
          variant: "ghost",
          onPress: () => {
            clearDraftRef.current(draft.todoId);
          },
        },
      ],
    });
  }, []);

  const presentRecoveryToastRef = useRef(presentRecoveryToast);
  useEffect(() => {
    presentRecoveryToastRef.current = presentRecoveryToast;
  });

  // Load drafts scoped to the current user (while activeDraftsForList isolates on render immediately).
  useEffect(() => {
    let cancelled = false;
    lastPromptedTodoIdRef.current = null;
    dismissToastRef.current(RECOVERY_TOAST_ID);
    void loadRecoveredDrafts(userId).then((loadedMap) => {
      if (cancelled) return;
      const scopedForList: Record<string, RecoveredTaskDraft> = {};
      for (const [id, entry] of Object.entries(loadedMap)) {
        if (entry.listId !== listId) continue;
        if (userId && entry.userId && entry.userId !== userId) continue;
        scopedForList[id] = entry;
      }
      setDraftsByTodoId((prev) => {
        const retainedSameScope: Record<string, RecoveredTaskDraft> = {};
        for (const [id, entry] of Object.entries(prev)) {
          if (
            entry.listId === listId &&
            (!userId || !entry.userId || entry.userId === userId)
          ) {
            retainedSameScope[id] = entry;
          }
        }
        return {
          ...scopedForList,
          ...retainedSameScope,
        };
      });
    });
    return () => {
      cancelled = true;
    };
  }, [listId, userId]);

  useEffect(() => {
    if (!activeDraft || rawTodos === undefined) return;
    if (activeDraft.listId !== listId) return;
    const key = `${activeDraft.todoId}:${activeDraft.savedAt}`;
    if (promptedDraftKeysRef.current.has(key)) return;
    promptedDraftKeysRef.current.add(key);

    const existing = findTodoInCache(rawTodos, activeDraft.todoId);
    if (!existing) {
      clearDraftRef.current(activeDraft.todoId);
      return;
    }
    presentRecoveryToastRef.current(activeDraft);
  }, [activeDraft, rawTodos, listId]);

  const handleModalSaveSuccess = useCallback((updatedTodo: TodoItem) => {
    clearDraftRef.current(updatedTodo.id);
  }, []);

  const handleModalSaveError = useCallback(
    (error: unknown, meta: ModalDraftSaveMeta) => {
      const response = (
        error as { response?: { status?: number; data?: unknown } } | undefined
      )?.response;
      const status = response?.status;
      const data = response?.data;

      if (isNotFoundErrorPayload(status, data)) {
        clearDraftRef.current(meta.todoId);
        showErrorRef.current(TASK_DELETED_TOAST);
        return;
      }

      const isConflict = status === 409 && isVersionConflictPayload(data);
      const rawConflicting = isConflict ? data.conflictingFields ?? [] : [];
      const filtered = rawConflicting.filter(isEditableTodoField);
      const conflictingFields =
        isConflict && filtered.length === 0 ? meta.dirtyFields : filtered;

      const draft: RecoveredTaskDraft = {
        version: 1,
        kind: meta.kind === "subtask" ? "subtaskModal" : "modal",
        todoId: meta.todoId,
        listId: meta.listId,
        userId: userIdRef.current,
        isSubtask: meta.kind === "subtask",
        dirtyFields: meta.dirtyFields,
        draftValues: meta.draftValues,
        baseFields: meta.baseFields,
        isConflict,
        conflictingFields,
        serverTodo: isConflict ? data.todo : undefined,
        savedAt: Date.now(),
      };

      promptedDraftKeysRef.current.add(`${draft.todoId}:${draft.savedAt}`);
      setDraftsByTodoId((prev) => ({
        ...prev,
        [draft.todoId]: draft,
      }));
      void saveRecoveredDraft(draft);
      presentRecoveryToastRef.current(draft);
    },
    []
  );

  return {
    recoveredDraft: activeDraft,
    recoveredDrafts: activeDraftsForList,
    clearDraft,
    handleModalSaveSuccess,
    handleModalSaveError,
  };
}
