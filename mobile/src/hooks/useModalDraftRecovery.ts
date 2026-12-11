import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DISMISS_ACTION_LABEL,
  RECOVERED_DRAFT_TTL_MS,
  REOPEN_ACTION_LABEL,
  TASK_DELETED_TOAST,
  filterRecoveredDraftFields,
  getRecoveryToastMessage,
  isEditableTodoField,
  isNotFoundErrorPayload,
  isRecoveredDraftExpired,
  isVersionConflictPayload,
  mergeRecoveredTaskDrafts,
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
  seq?: number;
  fromDraftSavedAt?: number;
}

export interface UseModalDraftRecoveryOptions {
  listId: string;
  userId?: string;
  rawTodos: TodoItem[] | undefined;
  onReopenTask: (task: TodoItem, draft: RecoveredTaskDraft) => void;
  onReopenSubtask: (subtask: TodoItem, draft: RecoveredTaskDraft) => void;
}

const RECOVERY_TOAST_ID = "modal-draft-recovery";

type SettledRecord = {
  seq: number;
  outcome: "success" | "error" | "not_found";
  dirtyFields: EditableTodoField[];
};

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
  const activeRecoveryToastTodoIdRef = useRef<string | null>(null);
  const reopenHoldTodoIdRef = useRef<string | null>(null);
  const recoveryToastQueueRef = useRef<string[]>([]);
  const transientNoticeTokenRef = useRef(0);
  const settledHistoryByTodoRef = useRef<Map<string, SettledRecord[]>>(new Map());
  const draftSeqByTodoRef = useRef<Map<string, number>>(new Map());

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

  const showToastNowRef = useRef<(draft: RecoveredTaskDraft) => void>(() => {});
  const clearDraftRef = useRef<(todoId?: string, opts?: { skipPromote?: boolean }) => void>(() => {});
  const promoteNextToastRef = useRef<() => void>(() => {});
  const showDeletedToastRef = useRef<() => void>(() => {});

  const promoteNextQueuedRecoveryToast = useCallback(() => {
    if (
      activeRecoveryToastTodoIdRef.current !== null ||
      reopenHoldTodoIdRef.current !== null
    ) {
      return;
    }
    while (recoveryToastQueueRef.current.length > 0) {
      const nextTodoId = recoveryToastQueueRef.current.shift()!;
      const nextDraft = draftsRef.current[nextTodoId];
      if (!nextDraft) continue;
      const existing = findTodoInCache(rawTodosRef.current, nextTodoId);
      if (!existing) {
        clearDraftRef.current(nextTodoId, { skipPromote: true });
        continue;
      }
      showToastNowRef.current(nextDraft);
      return;
    }
  }, []);

  const showDeletedToastAndPromoteOnClose = useCallback(() => {
    const token = ++transientNoticeTokenRef.current;
    showErrorRef.current(TASK_DELETED_TOAST, {
      onClose: () => {
        if (transientNoticeTokenRef.current !== token) return;
        promoteNextQueuedRecoveryToast();
      },
    });
  }, [promoteNextQueuedRecoveryToast]);

  const notifyReopenedModalClosed = useCallback(
    (todoId?: string) => {
      if (
        reopenHoldTodoIdRef.current !== null &&
        (todoId === undefined || reopenHoldTodoIdRef.current === todoId)
      ) {
        reopenHoldTodoIdRef.current = null;
        promoteNextQueuedRecoveryToast();
      }
    },
    [promoteNextQueuedRecoveryToast]
  );

  const clearDraft = useCallback(
    (todoId?: string, opts?: { skipPromote?: boolean }) => {
      const currentDrafts = draftsRef.current;
      const targetId = todoId ?? activeDraft?.todoId;
      if (!targetId) return;

      const existing = currentDrafts[targetId];
      draftSeqByTodoRef.current.delete(targetId);
      recoveryToastQueueRef.current = recoveryToastQueueRef.current.filter(
        (id) => id !== targetId
      );
      if (!existing) {
        if (activeRecoveryToastTodoIdRef.current === targetId) {
          activeRecoveryToastTodoIdRef.current = null;
          dismissToastRef.current(RECOVERY_TOAST_ID);
        }
        if (!opts?.skipPromote) {
          promoteNextToastRef.current();
        }
        return;
      }

      setDraftsByTodoId((prev) => {
        if (!prev[targetId]) return prev;
        const next = { ...prev };
        delete next[targetId];
        return next;
      });
      if (activeRecoveryToastTodoIdRef.current === targetId) {
        activeRecoveryToastTodoIdRef.current = null;
        dismissToastRef.current(RECOVERY_TOAST_ID);
      }
      if (!opts?.skipPromote) {
        promoteNextToastRef.current();
      }
      void removeRecoveredDraft(targetId, existing.userId ?? userIdRef.current);
    },
    [activeDraft]
  );

  useEffect(() => {
    clearDraftRef.current = clearDraft;
    promoteNextToastRef.current = promoteNextQueuedRecoveryToast;
    showDeletedToastRef.current = showDeletedToastAndPromoteOnClose;
  });

  const showRecoveryToastImmediately = useCallback((draft: RecoveredTaskDraft) => {
    transientNoticeTokenRef.current += 1;
    const key = `${draft.todoId}:${draft.savedAt}`;
    promptedDraftKeysRef.current.add(key);
    activeRecoveryToastTodoIdRef.current = draft.todoId;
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
            if (activeRecoveryToastTodoIdRef.current === draft.todoId) {
              activeRecoveryToastTodoIdRef.current = null;
            }
            dismissToastRef.current(RECOVERY_TOAST_ID);
            const cachedTodo = findTodoInCache(rawTodosRef.current, draft.todoId);
            if (!cachedTodo) {
              clearDraftRef.current(draft.todoId, { skipPromote: true });
              showDeletedToastRef.current();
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
            // Hold any queued recovery toast until the reopened modal closes.
            reopenHoldTodoIdRef.current = draft.todoId;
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

  const presentRecoveryToast = useCallback((draft: RecoveredTaskDraft) => {
    const activeId = activeRecoveryToastTodoIdRef.current;
    const hasHold = reopenHoldTodoIdRef.current !== null;
    if ((activeId !== null && activeId !== draft.todoId) || hasHold) {
      if (!recoveryToastQueueRef.current.includes(draft.todoId)) {
        recoveryToastQueueRef.current.push(draft.todoId);
      }
      return;
    }
    showRecoveryToastImmediately(draft);
  }, [showRecoveryToastImmediately]);

  const presentRecoveryToastRef = useRef(presentRecoveryToast);
  useEffect(() => {
    showToastNowRef.current = showRecoveryToastImmediately;
    presentRecoveryToastRef.current = presentRecoveryToast;
  });

  // Load drafts scoped to the current user (while activeDraftsForList isolates on render immediately).
  useEffect(() => {
    let cancelled = false;
    transientNoticeTokenRef.current += 1;
    activeRecoveryToastTodoIdRef.current = null;
    reopenHoldTodoIdRef.current = null;
    recoveryToastQueueRef.current = [];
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
    if (rawTodos === undefined) return;
    const allListDrafts = Object.values(activeDraftsForList).sort(
      (a, b) => a.savedAt - b.savedAt
    );
    if (allListDrafts.length === 0) return;

    for (const candidate of allListDrafts) {
      const key = `${candidate.todoId}:${candidate.savedAt}`;
      if (promptedDraftKeysRef.current.has(key)) continue;
      promptedDraftKeysRef.current.add(key);

      const existing = findTodoInCache(rawTodos, candidate.todoId);
      if (!existing) {
        clearDraftRef.current(candidate.todoId);
        continue;
      }
      presentRecoveryToastRef.current(candidate);
    }
  }, [activeDraftsForList, rawTodos, listId]);

  const handleModalSaveSuccess = useCallback(
    (updatedTodo: TodoItem, meta?: ModalDraftSaveMeta) => {
      const todoId = updatedTodo.id;
      const seq = meta?.seq;
      const dirtyFields = meta?.dirtyFields ?? [];
      const releasedHold =
        meta?.fromDraftSavedAt != null && reopenHoldTodoIdRef.current === todoId;
      if (releasedHold) {
        reopenHoldTodoIdRef.current = null;
      }
      if (seq !== undefined) {
        const history = settledHistoryByTodoRef.current.get(todoId) ?? [];
        history.push({ seq, outcome: "success", dirtyFields });
        settledHistoryByTodoRef.current.set(todoId, history);
      }

      const existing = draftsRef.current[todoId];
      if (!existing) {
        clearDraftRef.current(todoId);
        return;
      }

      const existingSeq = draftSeqByTodoRef.current.get(todoId) ?? 0;
      const resolvedReopenedDraft =
        meta?.fromDraftSavedAt != null && existing.savedAt <= meta.fromDraftSavedAt;
      if (
        seq === undefined ||
        dirtyFields.length === 0 ||
        resolvedReopenedDraft
      ) {
        clearDraftRef.current(todoId);
        return;
      }

      // If a newer submission already failed, don't let an older success wipe its draft.
      if (seq < existingSeq) {
        if (releasedHold) {
          promoteNextToastRef.current();
        }
        return;
      }

      // Remove only fields committed by this save so any older failed fields remain.
      const committedSet = new Set<EditableTodoField>(dirtyFields);
      const remainingFields = existing.dirtyFields.filter(
        (f) => !committedSet.has(f)
      );
      const remainingDraft = filterRecoveredDraftFields(
        existing,
        remainingFields
      );
      if (!remainingDraft) {
        clearDraftRef.current(todoId);
        return;
      }

      setDraftsByTodoId((prev) => ({
        ...prev,
        [todoId]: remainingDraft,
      }));
      void saveRecoveredDraft(remainingDraft);
      if (releasedHold) {
        promoteNextToastRef.current();
      }
    },
    []
  );

  const handleModalSaveError = useCallback(
    (error: unknown, meta: ModalDraftSaveMeta) => {
      const releasedHold =
        meta.fromDraftSavedAt != null && reopenHoldTodoIdRef.current === meta.todoId;
      if (releasedHold) {
        reopenHoldTodoIdRef.current = null;
      }
      const response = (
        error as { response?: { status?: number; data?: unknown } } | undefined
      )?.response;
      const status = response?.status;
      const data = response?.data;

      if (isNotFoundErrorPayload(status, data)) {
        if (meta.seq !== undefined) {
          const history = settledHistoryByTodoRef.current.get(meta.todoId) ?? [];
          history.push({
            seq: meta.seq,
            outcome: "not_found",
            dirtyFields: meta.dirtyFields,
          });
          settledHistoryByTodoRef.current.set(meta.todoId, history);
        }
        clearDraftRef.current(meta.todoId, { skipPromote: true });
        showDeletedToastRef.current();
        return;
      }

      const history = settledHistoryByTodoRef.current.get(meta.todoId) ?? [];
      if (meta.seq !== undefined) {
        history.push({
          seq: meta.seq,
          outcome: "error",
          dirtyFields: meta.dirtyFields,
        });
        settledHistoryByTodoRef.current.set(meta.todoId, history);
      }

      // Drop any field already superseded by a newer settled submission of the same task.
      const newerSettledFields = new Set<EditableTodoField>();
      if (meta.seq !== undefined) {
        for (const rec of history) {
          if (rec.seq > meta.seq) {
            for (const f of rec.dirtyFields) {
              newerSettledFields.add(f);
            }
          }
        }
      }
      const allowedFields = meta.dirtyFields.filter(
        (f) => !newerSettledFields.has(f)
      );
      if (allowedFields.length === 0) {
        if (releasedHold) {
          promoteNextToastRef.current();
        }
        return;
      }

      const isConflict = status === 409 && isVersionConflictPayload(data);
      const rawConflicting = isConflict ? data.conflictingFields ?? [] : [];
      const filtered = rawConflicting.filter(isEditableTodoField);
      const conflictingFields =
        isConflict && filtered.length === 0 ? meta.dirtyFields : filtered;

      const rawDraft: RecoveredTaskDraft = {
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

      const filteredDraft = filterRecoveredDraftFields(rawDraft, allowedFields);
      if (!filteredDraft) {
        if (releasedHold) {
          promoteNextToastRef.current();
        }
        return;
      }

      const existing = draftsRef.current[meta.todoId];
      const existingSeq = draftSeqByTodoRef.current.get(meta.todoId) ?? 0;
      const existingSupersededByReopen =
        meta.fromDraftSavedAt != null &&
        existing != null &&
        existing.savedAt <= meta.fromDraftSavedAt;
      const finalDraft =
        existing && !existingSupersededByReopen
          ? meta.seq !== undefined && meta.seq < existingSeq
            ? mergeRecoveredTaskDrafts(filteredDraft, existing)
            : mergeRecoveredTaskDrafts(existing, filteredDraft)
          : filteredDraft;

      if (meta.seq !== undefined) {
        draftSeqByTodoRef.current.set(
          meta.todoId,
          Math.max(existingSeq, meta.seq)
        );
      }

      promptedDraftKeysRef.current.add(`${finalDraft.todoId}:${finalDraft.savedAt}`);
      setDraftsByTodoId((prev) => ({
        ...prev,
        [meta.todoId]: finalDraft,
      }));
      void saveRecoveredDraft(finalDraft);
      if (releasedHold) {
        promoteNextToastRef.current();
      }
      presentRecoveryToastRef.current(finalDraft);
    },
    []
  );

  return {
    recoveredDraft: activeDraft,
    recoveredDrafts: activeDraftsForList,
    clearDraft,
    notifyReopenedModalClosed,
    handleModalSaveSuccess,
    handleModalSaveError,
  };
}
