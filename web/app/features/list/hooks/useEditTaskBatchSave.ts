import { Fragment, createElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFetcher } from "react-router";
import type { Todo } from "@synx/backend/services/to-do-manager";
import {
  DISMISS_ACTION_LABEL,
  RECOVERED_DRAFT_TTL_MS,
  REOPEN_ACTION_LABEL,
  TASK_DELETED_TOAST,
  getRecoveredDraftScope,
  getRecoveredDraftStorageKey,
  getRecoveryToastMessage,
  isEditableTodoField,
  isGuestRecoveredDraftStorageKey,
  isNotFoundErrorPayload,
  isRecoveredDraftExpired,
  isRecoveredDraftStorageKey,
  isVersionConflictPayload,
  parseRecoveredTaskDraftMap,
  serializeRecoveredTaskDraftMap,
  type EditableTodoField,
  type RecoveredTaskDraft,
  type TodoBaseFields,
  type UpdateTodoInput,
} from "@synx/shared";
import {
  readStoredValue,
  removeStoredValuesMatching,
  useStoredValue,
  writeStoredValueStrict,
} from "~/client-storage";
import type { GuestActionPayload } from "~/guest-context";
import type { WebToastAction } from "../components/ui-bits";
import { EDIT_TASK_BATCH_FETCHER_KEY } from "./useFetcherToast";

export function resolveRecoveredTodoForModal(
  fallbackTodo: Todo,
  draft: RecoveredTaskDraft | null | undefined
): Todo {
  if (
    !draft ||
    draft.kind === "inlineText" ||
    draft.todoId !== fallbackTodo.id ||
    !draft.serverTodo ||
    (draft.serverTodo.version ?? 1) < (fallbackTodo.version ?? 1)
  ) {
    return fallbackTodo;
  }
  const s = draft.serverTodo;
  return {
    ...fallbackTodo,
    ...s,
    parentId: s.parentId ?? undefined,
    durationMinutes: s.durationMinutes ?? undefined,
    startedAt: s.startedAt ?? undefined,
    startedBy: s.startedBy ?? undefined,
    sortOrder: s.sortOrder ?? undefined,
    createdBy: s.createdBy ?? undefined,
    reminderUserId: s.reminderUserId ?? undefined,
    reminderAt: s.reminderAt ?? undefined,
  };
}

/**
 * Removes persisted recovery drafts for a signed-out user (or all signed-in
 * accounts when `all` is true or `userId` is omitted), leaving guest drafts intact.
 */
export function purgeWebRecoveredDraftsOnSignOut(options?: {
  userId?: string;
  all?: boolean;
}): void {
  if (!options?.all && options?.userId) {
    const key = getRecoveredDraftStorageKey(
      getRecoveredDraftScope({ isGuest: false, userId: options.userId })
    );
    writeStoredValueStrict(key, null);
    return;
  }
  removeStoredValuesMatching(
    (key) => isRecoveredDraftStorageKey(key) && !isGuestRecoveredDraftStorageKey(key)
  );
}

function submitFetcherSafely(
  submitFn: (payload: Record<string, string>, options: { method: "post" }) => unknown,
  payload: Record<string, string>
): Promise<void> {
  try {
    const result = submitFn(payload, { method: "post" });
    if (result && typeof (result as Promise<void>).then === "function") {
      return result as Promise<void>;
    }
    return Promise.resolve();
  } catch (err) {
    return Promise.reject(err);
  }
}

function pruneExpiredDraftMap(
  drafts: Record<string, RecoveredTaskDraft>,
  now: number = Date.now()
): Record<string, RecoveredTaskDraft> {
  const next: Record<string, RecoveredTaskDraft> = {};
  for (const [key, draft] of Object.entries(drafts)) {
    if (!isRecoveredDraftExpired(draft, now, RECOVERED_DRAFT_TTL_MS)) {
      next[key] = draft;
    }
  }
  return next;
}

export interface EditTaskBatchSaveInput {
  todo: Todo;
  dirtyFields: EditableTodoField[];
  changes: UpdateTodoInput;
  baseFields: TodoBaseFields;
}

export interface BatchSaveResponse {
  success?: boolean;
  todo?: Todo;
  error?: string;
  code?: string;
  conflictingFields?: string[];
  guestLocalStorage?: boolean;
}

export interface PendingBatchSubmission {
  seq: number;
  fetcherKey: string;
  storageKey: string;
  userId?: string;
  isGuest: boolean;
  input: EditTaskBatchSaveInput;
  formPayload: Record<string, string>;
}

export interface BatchSubmissionSettlement {
  data?: BatchSaveResponse;
  threw: boolean;
}

interface BatchSaveSubmissionRunnerProps {
  submission: PendingBatchSubmission;
  onSettled: (
    submission: PendingBatchSubmission,
    result: BatchSubmissionSettlement
  ) => void;
}

function BatchSaveSubmissionRunner({
  submission,
  onSettled,
}: BatchSaveSubmissionRunnerProps) {
  const fetcher = useFetcher<BatchSaveResponse>({
    key: submission.fetcherKey,
  });
  const [submitSettled, setSubmitSettled] = useState(false);
  const submittedRef = useRef(false);
  const threwRef = useRef(false);
  const reportedRef = useRef(false);
  const onSettledRef = useRef(onSettled);

  useEffect(() => {
    onSettledRef.current = onSettled;
  });

  useEffect(() => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    submitFetcherSafely(fetcher.submit, submission.formPayload).then(
      () => {
        setSubmitSettled(true);
      },
      () => {
        threwRef.current = true;
        setSubmitSettled(true);
      }
    );
  }, [fetcher.submit, submission]);

  useEffect(() => {
    if (reportedRef.current) return;
    if (!submitSettled || fetcher.state !== "idle") return;
    reportedRef.current = true;
    onSettledRef.current(submission, {
      data: threwRef.current ? undefined : fetcher.data,
      threw: threwRef.current,
    });
  }, [submitSettled, fetcher.state, fetcher.data, submission]);

  return null;
}

export function BatchSaveRunners({
  submissions,
  onSettled,
}: {
  submissions: PendingBatchSubmission[];
  onSettled: (
    submission: PendingBatchSubmission,
    result: BatchSubmissionSettlement
  ) => void;
}) {
  if (submissions.length === 0) return null;
  return createElement(
    Fragment,
    null,
    submissions.map((submission) =>
      createElement(BatchSaveSubmissionRunner, {
        key: submission.seq,
        submission,
        onSettled,
      })
    )
  );
}

export interface UseEditTaskBatchSaveOptions {
  activeListId: string | undefined;
  userId: string;
  isLoggedIn: boolean;
  isSharedServerList: boolean;
  hydrated: boolean;
  todos: Todo[];
  showToast: (
    message: string,
    options?: { actions?: WebToastAction[]; durationMs?: number | null }
  ) => void;
  dismissToast: () => void;
  onReopenModal: (todoId: string) => void;
  onReopenInline: (todoId: string, text: string) => void;
  onDismissDraft?: (todoId: string) => void;
  onGuestAction: (intent: string, payload?: GuestActionPayload) => boolean | void;
}

export function useEditTaskBatchSave({
  activeListId,
  userId,
  isLoggedIn,
  isSharedServerList,
  hydrated,
  todos,
  showToast,
  dismissToast,
  onReopenModal,
  onReopenInline,
  onDismissDraft,
  onGuestAction,
}: UseEditTaskBatchSaveOptions) {
  const isPersonalGuest = !isLoggedIn && !isSharedServerList;
  const storageScope = getRecoveredDraftScope({ isGuest: isPersonalGuest, userId });
  const storageKey = getRecoveredDraftStorageKey(storageScope);

  const [storedDraftsRaw] = useStoredValue(storageKey);
  const [referenceNow] = useState(() => Date.now());
  const [inMemoryDraftsByScope, setInMemoryDraftsByScope] = useState<
    Record<string, Record<string, RecoveredTaskDraft>>
  >({});
  const [pendingSubmissions, setPendingSubmissions] = useState<PendingBatchSubmission[]>([]);

  const seqCounterRef = useRef(0);
  const latestSettledSeqByTodoRef = useRef<Map<string, number>>(new Map());
  const lastToastTodoIdRef = useRef<string | null>(null);
  const hydratedPromptedKeysRef = useRef<Set<string>>(new Set());

  const showToastRef = useRef(showToast);
  const dismissToastRef = useRef(dismissToast);
  const onReopenModalRef = useRef(onReopenModal);
  const onReopenInlineRef = useRef(onReopenInline);
  const onDismissDraftRef = useRef(onDismissDraft);
  const todosRef = useRef(todos);
  const storageKeyRef = useRef(storageKey);

  useEffect(() => {
    showToastRef.current = showToast;
    dismissToastRef.current = dismissToast;
    onReopenModalRef.current = onReopenModal;
    onReopenInlineRef.current = onReopenInline;
    onDismissDraftRef.current = onDismissDraft;
    todosRef.current = todos;
    storageKeyRef.current = storageKey;
  });

  const parsedStoredResult = useMemo(
    () =>
      hydrated
        ? parseRecoveredTaskDraftMap(
            storedDraftsRaw,
            referenceNow,
            RECOVERED_DRAFT_TTL_MS
          )
        : { drafts: {} as Record<string, RecoveredTaskDraft>, pruned: false },
    [hydrated, referenceNow, storedDraftsRaw]
  );

  // Prune expired entries out of storage asynchronously when discovered on load.
  useEffect(() => {
    if (!hydrated || !parsedStoredResult.pruned) return;
    writeStoredValueStrict(
      storageKey,
      serializeRecoveredTaskDraftMap(parsedStoredResult.drafts)
    );
  }, [hydrated, parsedStoredResult, storageKey]);

  const draftsByTodoId = useMemo(() => {
    const inMemForScope = inMemoryDraftsByScope[storageKey] ?? {};
    const merged: Record<string, RecoveredTaskDraft> = {
      ...parsedStoredResult.drafts,
      ...inMemForScope,
    };
    const filtered: Record<string, RecoveredTaskDraft> = {};
    for (const [id, candidate] of Object.entries(merged)) {
      if (isRecoveredDraftExpired(candidate, referenceNow, RECOVERED_DRAFT_TTL_MS)) continue;
      if (activeListId && candidate.listId !== activeListId) continue;
      if (Boolean(candidate.isGuest) !== isPersonalGuest) continue;
      if (isLoggedIn && candidate.userId && candidate.userId !== userId) continue;
      filtered[id] = candidate;
    }
    return filtered;
  }, [
    inMemoryDraftsByScope,
    storageKey,
    parsedStoredResult.drafts,
    referenceNow,
    activeListId,
    isPersonalGuest,
    isLoggedIn,
    userId,
  ]);

  const activeDraft = useMemo(() => {
    let latest: RecoveredTaskDraft | null = null;
    for (const candidate of Object.values(draftsByTodoId)) {
      if (!latest || candidate.savedAt >= latest.savedAt) {
        latest = candidate;
      }
    }
    return latest;
  }, [draftsByTodoId]);

  const upsertDraft = useCallback(
    (draft: RecoveredTaskDraft, targetStorageKey: string = storageKeyRef.current) => {
      const existingParsed = parseRecoveredTaskDraftMap(
        readStoredValue(targetStorageKey),
        Date.now(),
        RECOVERED_DRAFT_TTL_MS
      );
      const nextMap = pruneExpiredDraftMap({
        ...existingParsed.drafts,
        [draft.todoId]: draft,
      });
      const wrote = writeStoredValueStrict(
        targetStorageKey,
        serializeRecoveredTaskDraftMap(nextMap)
      );
      setInMemoryDraftsByScope((prev) => {
        const currentScopeMap = prev[targetStorageKey] ?? {};
        if (wrote) {
          if (!currentScopeMap[draft.todoId]) return prev;
          const nextScopeMap = { ...currentScopeMap };
          delete nextScopeMap[draft.todoId];
          return { ...prev, [targetStorageKey]: nextScopeMap };
        }
        return {
          ...prev,
          [targetStorageKey]: {
            ...pruneExpiredDraftMap(currentScopeMap),
            [draft.todoId]: draft,
          },
        };
      });
    },
    []
  );

  const clearDraftForTodo = useCallback(
    (todoId: string, targetStorageKey: string = storageKeyRef.current) => {
      const existingParsed = parseRecoveredTaskDraftMap(
        readStoredValue(targetStorageKey),
        Date.now(),
        RECOVERED_DRAFT_TTL_MS
      );
      if (Object.prototype.hasOwnProperty.call(existingParsed.drafts, todoId) || existingParsed.pruned) {
        const nextMap = { ...existingParsed.drafts };
        delete nextMap[todoId];
        writeStoredValueStrict(
          targetStorageKey,
          serializeRecoveredTaskDraftMap(pruneExpiredDraftMap(nextMap))
        );
      }
      setInMemoryDraftsByScope((prev) => {
        const currentScopeMap = prev[targetStorageKey];
        if (!currentScopeMap || !currentScopeMap[todoId]) return prev;
        const nextScopeMap = { ...currentScopeMap };
        delete nextScopeMap[todoId];
        return { ...prev, [targetStorageKey]: nextScopeMap };
      });
    },
    []
  );

  const clearRecoveredDraft = useCallback(
    (todoId?: string) => {
      const targetId = todoId ?? activeDraft?.todoId;
      if (!targetId) return;
      clearDraftForTodo(targetId, storageKeyRef.current);
      if (lastToastTodoIdRef.current === targetId) {
        lastToastTodoIdRef.current = null;
        dismissToastRef.current();
      }
    },
    [activeDraft, clearDraftForTodo]
  );

  const presentRecoveryToast = useCallback(
    (draft: RecoveredTaskDraft, targetStorageKey: string = storageKeyRef.current) => {
      const toastKey = `${draft.todoId}:${draft.savedAt}`;
      hydratedPromptedKeysRef.current.add(toastKey);
      lastToastTodoIdRef.current = draft.todoId;
      showToastRef.current(getRecoveryToastMessage(draft), {
        durationMs: null,
        actions: [
          {
            label: REOPEN_ACTION_LABEL,
            testId: "toast-reopen",
            variant: "primary",
            onClick: () => {
              if (lastToastTodoIdRef.current === draft.todoId) {
                lastToastTodoIdRef.current = null;
              }
              dismissToastRef.current();
              const exists = todosRef.current.some((t) => t.id === draft.todoId);
              if (!exists) {
                clearDraftForTodo(draft.todoId, targetStorageKey);
                showToastRef.current(TASK_DELETED_TOAST);
                return;
              }
              if (draft.kind === "inlineText") {
                onReopenInlineRef.current(
                  draft.todoId,
                  draft.draftValues.text ?? ""
                );
              } else {
                onReopenModalRef.current(draft.todoId);
              }
            },
          },
          {
            label: DISMISS_ACTION_LABEL,
            testId: "toast-dismiss",
            variant: "ghost",
            onClick: () => {
              if (lastToastTodoIdRef.current === draft.todoId) {
                lastToastTodoIdRef.current = null;
              }
              dismissToastRef.current();
              clearDraftForTodo(draft.todoId, targetStorageKey);
              onDismissDraftRef.current?.(draft.todoId);
            },
          },
        ],
      });
    },
    [clearDraftForTodo]
  );

  const presentRecoveryToastRef = useRef(presentRecoveryToast);
  const upsertDraftRef = useRef(upsertDraft);
  const clearDraftForTodoRef = useRef(clearDraftForTodo);
  useEffect(() => {
    presentRecoveryToastRef.current = presentRecoveryToast;
    upsertDraftRef.current = upsertDraft;
    clearDraftForTodoRef.current = clearDraftForTodo;
  });

  // Restore toast once after hydration if recovered draft(s) survived a reload.
  useEffect(() => {
    if (!hydrated || !activeDraft) return;
    const toastKey = `${activeDraft.todoId}:${activeDraft.savedAt}`;
    if (hydratedPromptedKeysRef.current.has(toastKey)) return;
    hydratedPromptedKeysRef.current.add(toastKey);
    const exists = todosRef.current.some((t) => t.id === activeDraft.todoId);
    if (!exists) {
      clearDraftForTodoRef.current(activeDraft.todoId, storageKey);
      return;
    }
    presentRecoveryToastRef.current(activeDraft, storageKey);
  }, [hydrated, activeDraft, storageKey]);

  const handleSubmissionSettled = useCallback(
    (
      submission: PendingBatchSubmission,
      { data, threw }: BatchSubmissionSettlement
    ) => {
      setPendingSubmissions((prev) =>
        prev.filter((item) => item.seq !== submission.seq)
      );

      const { input } = submission;
      const todoId = input.todo.id;
      const prevSettledSeq = latestSettledSeqByTodoRef.current.get(todoId) ?? 0;
      if (submission.seq < prevSettledSeq) {
        return;
      }
      latestSettledSeqByTodoRef.current.set(todoId, submission.seq);

      if (!threw && data?.success === true) {
        clearDraftForTodoRef.current(todoId, submission.storageKey);
        if (lastToastTodoIdRef.current === todoId) {
          lastToastTodoIdRef.current = null;
          dismissToastRef.current();
        }
        return;
      }

      if (!threw && isNotFoundErrorPayload(undefined, data)) {
        clearDraftForTodoRef.current(todoId, submission.storageKey);
        if (lastToastTodoIdRef.current === todoId) {
          lastToastTodoIdRef.current = null;
          dismissToastRef.current();
        }
        showToastRef.current(TASK_DELETED_TOAST);
        return;
      }

      const isConflict = !threw && isVersionConflictPayload(data);
      const rawConflicting = isConflict ? data.conflictingFields ?? [] : [];
      const filteredConflicting = rawConflicting.filter(isEditableTodoField);
      const conflictingFields =
        isConflict && filteredConflicting.length === 0
          ? input.dirtyFields
          : filteredConflicting;

      const draft: RecoveredTaskDraft = {
        version: 1,
        kind: "modal",
        todoId,
        listId: input.todo.listId,
        userId: submission.isGuest ? undefined : submission.userId,
        isGuest: submission.isGuest,
        isSubtask: Boolean(input.todo.parentId),
        dirtyFields: input.dirtyFields,
        draftValues: input.changes,
        baseFields: input.baseFields,
        isConflict,
        conflictingFields,
        serverTodo: isConflict ? data.todo : undefined,
        savedAt: Date.now(),
      };

      hydratedPromptedKeysRef.current.add(`${draft.todoId}:${draft.savedAt}`);
      upsertDraftRef.current(draft, submission.storageKey);
      presentRecoveryToastRef.current(draft, submission.storageKey);
    },
    []
  );

  const submitBatchSave = useCallback(
    (input: EditTaskBatchSaveInput) => {
      const targetStorageKey = storageKeyRef.current;
      if (input.dirtyFields.length === 0) {
        if (draftsByTodoId[input.todo.id]) {
          clearRecoveredDraft(input.todo.id);
        }
        return;
      }

      if (isPersonalGuest) {
        const guestPayload: GuestActionPayload = {
          id: input.todo.id,
          listId: input.todo.listId,
        };
        if (input.dirtyFields.includes("text") && input.changes.text !== undefined) {
          guestPayload.text = input.changes.text;
        }
        if (input.dirtyFields.includes("priority") && input.changes.priority !== undefined) {
          guestPayload.priority = input.changes.priority;
        }
        if (input.dirtyFields.includes("reminderAt")) {
          guestPayload.reminderAt = input.changes.reminderAt ?? null;
        }
        if (input.dirtyFields.includes("recurrence") && input.changes.recurrence !== undefined) {
          guestPayload.recurrence = input.changes.recurrence;
        }
        if (input.dirtyFields.includes("durationMinutes")) {
          guestPayload.durationMinutes = input.changes.durationMinutes ?? null;
        }

        const ok = onGuestAction("updateTodo", guestPayload) !== false;
        if (ok) {
          clearDraftForTodo(input.todo.id, targetStorageKey);
          if (lastToastTodoIdRef.current === input.todo.id) {
            lastToastTodoIdRef.current = null;
            dismissToastRef.current();
          }
          return;
        }

        const draft: RecoveredTaskDraft = {
          version: 1,
          kind: "modal",
          todoId: input.todo.id,
          listId: input.todo.listId,
          isGuest: true,
          isSubtask: Boolean(input.todo.parentId),
          dirtyFields: input.dirtyFields,
          draftValues: input.changes,
          baseFields: input.baseFields,
          isConflict: false,
          conflictingFields: [],
          savedAt: Date.now(),
        };
        hydratedPromptedKeysRef.current.add(`${draft.todoId}:${draft.savedAt}`);
        upsertDraft(draft, targetStorageKey);
        presentRecoveryToast(draft, targetStorageKey);
        return;
      }

      const formPayload: Record<string, string> = {
        intent: "updateTodo",
        id: input.todo.id,
        baseFields: JSON.stringify(input.baseFields),
      };
      if (input.dirtyFields.includes("text") && input.changes.text !== undefined) {
        formPayload.text = input.changes.text;
      }
      if (input.dirtyFields.includes("priority") && input.changes.priority !== undefined) {
        formPayload.priority = input.changes.priority;
      }
      if (input.dirtyFields.includes("reminderAt")) {
        formPayload.reminderAt =
          input.changes.reminderAt != null ? String(input.changes.reminderAt) : "";
      }
      if (input.dirtyFields.includes("recurrence") && input.changes.recurrence !== undefined) {
        formPayload.recurrence = input.changes.recurrence;
      }
      if (input.dirtyFields.includes("durationMinutes")) {
        formPayload.durationMinutes =
          input.changes.durationMinutes != null ? String(input.changes.durationMinutes) : "";
      }

      const seq = ++seqCounterRef.current;
      const submission: PendingBatchSubmission = {
        seq,
        fetcherKey: `${EDIT_TASK_BATCH_FETCHER_KEY}:${input.todo.id}:${seq}`,
        storageKey: targetStorageKey,
        userId: isLoggedIn ? userId : undefined,
        isGuest: false,
        input,
        formPayload,
      };
      setPendingSubmissions((prev) => [...prev, submission]);
    },
    [
      clearDraftForTodo,
      clearRecoveredDraft,
      draftsByTodoId,
      isLoggedIn,
      isPersonalGuest,
      onGuestAction,
      presentRecoveryToast,
      upsertDraft,
      userId,
    ]
  );

  const reportInlineRenameFailure = useCallback(
    ({
      todo,
      draftText,
      baseText,
      data,
      localWriteFailed = false,
    }: {
      todo: Todo;
      draftText: string;
      baseText: string;
      data?: BatchSaveResponse;
      localWriteFailed?: boolean;
    }) => {
      if (isPersonalGuest && !localWriteFailed) {
        return;
      }
      const targetStorageKey = storageKeyRef.current;
      if (isNotFoundErrorPayload(undefined, data)) {
        clearDraftForTodo(todo.id, targetStorageKey);
        if (lastToastTodoIdRef.current === todo.id) {
          lastToastTodoIdRef.current = null;
          dismissToastRef.current();
        }
        showToastRef.current(TASK_DELETED_TOAST);
        return;
      }

      const isConflict = !isPersonalGuest && isVersionConflictPayload(data);
      const draft: RecoveredTaskDraft = {
        version: 1,
        kind: "inlineText",
        todoId: todo.id,
        listId: todo.listId,
        userId: isLoggedIn ? userId : undefined,
        isGuest: isPersonalGuest,
        isSubtask: Boolean(todo.parentId),
        dirtyFields: ["text"],
        draftValues: { text: draftText },
        baseFields: { text: baseText },
        isConflict,
        conflictingFields: isConflict ? ["text"] : [],
        serverTodo: isConflict ? data.todo : undefined,
        savedAt: Date.now(),
      };
      hydratedPromptedKeysRef.current.add(`${draft.todoId}:${draft.savedAt}`);
      upsertDraft(draft, targetStorageKey);
      presentRecoveryToast(draft, targetStorageKey);
    },
    [clearDraftForTodo, isLoggedIn, isPersonalGuest, presentRecoveryToast, upsertDraft, userId]
  );

  return {
    pendingSubmissions,
    handleSubmissionSettled,
    recoveredDraft: activeDraft,
    recoveredDrafts: draftsByTodoId,
    submitBatchSave,
    clearRecoveredDraft,
    reportInlineRenameFailure,
  };
}
