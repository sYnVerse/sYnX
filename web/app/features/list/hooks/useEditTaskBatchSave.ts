import { Fragment, createElement, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFetcher } from "react-router";
import type { Todo } from "@synx/backend/services/to-do-manager";
import {
  DISMISS_ACTION_LABEL,
  RECOVERED_DRAFT_TTL_MS,
  REOPEN_ACTION_LABEL,
  TASK_DELETED_TOAST,
  countRecoveredDraftsByList,
  filterRecoveredDraftFields,
  getRecoveredDraftScope,
  getRecoveredDraftStorageKey,
  getRecoveryToastMessage,
  isEditableTodoField,
  isGuestRecoveredDraftStorageKey,
  isNotFoundErrorPayload,
  isRecoveredDraftExpired,
  isRecoveredDraftStorageKey,
  isVersionConflictPayload,
  mergeRecoveredTaskDrafts,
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
    recurrenceAnchorAt: s.recurrenceAnchorAt ?? undefined,
  };
}

export function countWebRecoveredDraftsForSignOut(options?: {
  userId?: string;
  all?: boolean;
  now?: number;
}): number {
  const now = options?.now ?? Date.now();
  if (!options?.all && options?.userId) {
    const key = getRecoveredDraftStorageKey(
      getRecoveredDraftScope({ isGuest: false, userId: options.userId })
    );
    const raw = readStoredValue(key);
    const { drafts } = parseRecoveredTaskDraftMap(raw, now, RECOVERED_DRAFT_TTL_MS);
    return Object.keys(drafts).length;
  }

  if (typeof localStorage === "undefined") return 0;
  let count = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !isRecoveredDraftStorageKey(key) || isGuestRecoveredDraftStorageKey(key)) {
        continue;
      }
      const raw = readStoredValue(key);
      const { drafts } = parseRecoveredTaskDraftMap(raw, now, RECOVERED_DRAFT_TTL_MS);
      count += Object.keys(drafts).length;
    }
  } catch {
    // Storage unavailable
  }
  return count;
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
  updateRecurrenceAnchor?: boolean;
  targetListId?: string;
  fromDraftSavedAt?: number;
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

type SettledRecord = {
  seq: number;
  outcome: "success" | "error" | "not_found";
  dirtyFields: EditableTodoField[];
};

type QueuedToastEntry = {
  todoId: string;
  storageKey: string;
};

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
    options?: {
      actions?: WebToastAction[];
      durationMs?: number | null;
      onClose?: () => void;
    }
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
  const settledHistoryByTodoRef = useRef<Map<string, SettledRecord[]>>(new Map());
  const draftSeqByTodoRef = useRef<Map<string, number>>(new Map());
  const activeRecoveryToastTodoIdRef = useRef<string | null>(null);
  const reopenHoldTodoIdRef = useRef<string | null>(null);
  const recoveryToastQueueRef = useRef<QueuedToastEntry[]>([]);
  const transientNoticeTokenRef = useRef(0);
  const hydratedPromptedKeysRef = useRef<Set<string>>(new Set());

  const showToastRef = useRef(showToast);
  const dismissToastRef = useRef(dismissToast);
  const onReopenModalRef = useRef(onReopenModal);
  const onReopenInlineRef = useRef(onReopenInline);
  const onDismissDraftRef = useRef(onDismissDraft);
  const todosRef = useRef(todos);
  const storageKeyRef = useRef(storageKey);
  const inMemoryDraftsRef = useRef(inMemoryDraftsByScope);

  useEffect(() => {
    showToastRef.current = showToast;
    dismissToastRef.current = dismissToast;
    onReopenModalRef.current = onReopenModal;
    onReopenInlineRef.current = onReopenInline;
    onDismissDraftRef.current = onDismissDraft;
    todosRef.current = todos;
    storageKeyRef.current = storageKey;
    inMemoryDraftsRef.current = inMemoryDraftsByScope;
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

  const scopeDraftsByTodoId = useMemo(() => {
    const inMemForScope = inMemoryDraftsByScope[storageKey] ?? {};
    const merged: Record<string, RecoveredTaskDraft> = {
      ...parsedStoredResult.drafts,
      ...inMemForScope,
    };
    const filtered: Record<string, RecoveredTaskDraft> = {};
    for (const [id, candidate] of Object.entries(merged)) {
      if (isRecoveredDraftExpired(candidate, referenceNow, RECOVERED_DRAFT_TTL_MS)) continue;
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
    isPersonalGuest,
    isLoggedIn,
    userId,
  ]);

  const draftsByTodoId = useMemo(() => {
    if (!activeListId) return scopeDraftsByTodoId;
    const filtered: Record<string, RecoveredTaskDraft> = {};
    for (const [id, candidate] of Object.entries(scopeDraftsByTodoId)) {
      if (candidate.listId !== activeListId) continue;
      filtered[id] = candidate;
    }
    return filtered;
  }, [scopeDraftsByTodoId, activeListId]);

  const draftCountsByList = useMemo(
    () => countRecoveredDraftsByList(scopeDraftsByTodoId, referenceNow),
    [scopeDraftsByTodoId, referenceNow]
  );

  const activeDraft = useMemo(() => {
    let latest: RecoveredTaskDraft | null = null;
    for (const candidate of Object.values(draftsByTodoId)) {
      if (!latest || candidate.savedAt >= latest.savedAt) {
        latest = candidate;
      }
    }
    return latest;
  }, [draftsByTodoId]);

  const readDraftFromScope = useCallback(
    (todoId: string, targetStorageKey: string): RecoveredTaskDraft | undefined => {
      const inMem = inMemoryDraftsRef.current[targetStorageKey]?.[todoId];
      if (inMem && !isRecoveredDraftExpired(inMem, Date.now(), RECOVERED_DRAFT_TTL_MS)) {
        return inMem;
      }
      const parsed = parseRecoveredTaskDraftMap(
        readStoredValue(targetStorageKey),
        Date.now(),
        RECOVERED_DRAFT_TTL_MS
      );
      return parsed.drafts[todoId];
    },
    []
  );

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
      draftSeqByTodoRef.current.delete(todoId);
      recoveryToastQueueRef.current = recoveryToastQueueRef.current.filter(
        (entry) => !(entry.todoId === todoId && entry.storageKey === targetStorageKey)
      );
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

  const showToastNowRef = useRef<
    (draft: RecoveredTaskDraft, targetStorageKey: string) => void
  >(() => {});

  const promoteNextQueuedRecoveryToast = useCallback(() => {
    if (
      activeRecoveryToastTodoIdRef.current !== null ||
      reopenHoldTodoIdRef.current !== null
    ) {
      return;
    }
    while (recoveryToastQueueRef.current.length > 0) {
      const next = recoveryToastQueueRef.current.shift()!;
      const nextDraft = readDraftFromScope(next.todoId, next.storageKey);
      if (!nextDraft) continue;
      if (!todosRef.current.some((t) => t.id === next.todoId)) {
        clearDraftForTodo(next.todoId, next.storageKey);
        continue;
      }
      showToastNowRef.current(nextDraft, next.storageKey);
      return;
    }
  }, [clearDraftForTodo, readDraftFromScope]);

  const showDeletedToastAndPromoteOnClose = useCallback(() => {
    const token = ++transientNoticeTokenRef.current;
    showToastRef.current(TASK_DELETED_TOAST, {
      onClose: () => {
        if (transientNoticeTokenRef.current !== token) return;
        promoteNextQueuedRecoveryToast();
      },
    });
  }, [promoteNextQueuedRecoveryToast]);

  const notifyReopenedEditorClosed = useCallback(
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

  const showRecoveryToastImmediately = useCallback(
    (draft: RecoveredTaskDraft, targetStorageKey: string = storageKeyRef.current) => {
      transientNoticeTokenRef.current += 1;
      const toastKey = `${draft.todoId}:${draft.savedAt}`;
      hydratedPromptedKeysRef.current.add(toastKey);
      activeRecoveryToastTodoIdRef.current = draft.todoId;
      showToastRef.current(getRecoveryToastMessage(draft), {
        durationMs: null,
        actions: [
          {
            label: REOPEN_ACTION_LABEL,
            testId: "toast-reopen",
            variant: "primary",
            onClick: () => {
              if (activeRecoveryToastTodoIdRef.current === draft.todoId) {
                activeRecoveryToastTodoIdRef.current = null;
              }
              dismissToastRef.current();
              const exists = todosRef.current.some((t) => t.id === draft.todoId);
              if (!exists) {
                clearDraftForTodo(draft.todoId, targetStorageKey);
                showDeletedToastAndPromoteOnClose();
                return;
              }
              // Hold any queued recovery toast until the reopened editor closes.
              reopenHoldTodoIdRef.current = draft.todoId;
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
              if (activeRecoveryToastTodoIdRef.current === draft.todoId) {
                activeRecoveryToastTodoIdRef.current = null;
              }
              dismissToastRef.current();
              clearDraftForTodo(draft.todoId, targetStorageKey);
              onDismissDraftRef.current?.(draft.todoId);
              promoteNextQueuedRecoveryToast();
            },
          },
        ],
      });
    },
    [
      clearDraftForTodo,
      promoteNextQueuedRecoveryToast,
      showDeletedToastAndPromoteOnClose,
    ]
  );

  useEffect(() => {
    showToastNowRef.current = showRecoveryToastImmediately;
  }, [showRecoveryToastImmediately]);

  const presentRecoveryToast = useCallback(
    (draft: RecoveredTaskDraft, targetStorageKey: string = storageKeyRef.current) => {
      const activeId = activeRecoveryToastTodoIdRef.current;
      const hasHold = reopenHoldTodoIdRef.current !== null;
      if ((activeId !== null && activeId !== draft.todoId) || hasHold) {
        const alreadyQueued = recoveryToastQueueRef.current.some(
          (q) => q.todoId === draft.todoId && q.storageKey === targetStorageKey
        );
        if (!alreadyQueued) {
          recoveryToastQueueRef.current.push({
            todoId: draft.todoId,
            storageKey: targetStorageKey,
          });
        }
        return;
      }
      showRecoveryToastImmediately(draft, targetStorageKey);
    },
    [showRecoveryToastImmediately]
  );

  const clearRecoveredDraft = useCallback(
    (todoId?: string) => {
      const targetId = todoId ?? activeDraft?.todoId;
      if (!targetId) return;
      clearDraftForTodo(targetId, storageKeyRef.current);
      if (activeRecoveryToastTodoIdRef.current === targetId) {
        activeRecoveryToastTodoIdRef.current = null;
        dismissToastRef.current();
      }
      promoteNextQueuedRecoveryToast();
    },
    [activeDraft, clearDraftForTodo, promoteNextQueuedRecoveryToast]
  );

  const presentRecoveryToastRef = useRef(presentRecoveryToast);
  const upsertDraftRef = useRef(upsertDraft);
  const clearDraftForTodoRef = useRef(clearDraftForTodo);
  const promoteNextToastRef = useRef(promoteNextQueuedRecoveryToast);
  const showDeletedToastRef = useRef(showDeletedToastAndPromoteOnClose);
  const readDraftFromScopeRef = useRef(readDraftFromScope);
  useEffect(() => {
    presentRecoveryToastRef.current = presentRecoveryToast;
    upsertDraftRef.current = upsertDraft;
    clearDraftForTodoRef.current = clearDraftForTodo;
    promoteNextToastRef.current = promoteNextQueuedRecoveryToast;
    showDeletedToastRef.current = showDeletedToastAndPromoteOnClose;
    readDraftFromScopeRef.current = readDraftFromScope;
  });

  // Restore toast(s) once after hydration if recovered draft(s) survived a reload.
  useEffect(() => {
    if (!hydrated) return;
    const allListDrafts = Object.values(draftsByTodoId).sort(
      (a, b) => b.savedAt - a.savedAt
    );
    if (allListDrafts.length === 0) return;

    for (const candidate of allListDrafts) {
      const toastKey = `${candidate.todoId}:${candidate.savedAt}`;
      if (hydratedPromptedKeysRef.current.has(toastKey)) continue;
      hydratedPromptedKeysRef.current.add(toastKey);
      const exists = todosRef.current.some((t) => t.id === candidate.todoId);
      if (!exists) {
        clearDraftForTodoRef.current(candidate.todoId, storageKey);
        continue;
      }
      presentRecoveryToastRef.current(candidate, storageKey);
    }
  }, [hydrated, draftsByTodoId, storageKey]);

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
      const history = settledHistoryByTodoRef.current.get(todoId) ?? [];

      const releasedHold =
        input.fromDraftSavedAt != null && reopenHoldTodoIdRef.current === todoId;
      if (releasedHold) {
        reopenHoldTodoIdRef.current = null;
      }

      if (!threw && data?.success === true) {
        history.push({
          seq: submission.seq,
          outcome: "success",
          dirtyFields: input.dirtyFields,
        });
        settledHistoryByTodoRef.current.set(todoId, history);

        const existing = readDraftFromScopeRef.current(todoId, submission.storageKey);
        if (existing) {
          const existingSeq = draftSeqByTodoRef.current.get(todoId) ?? 0;
          const resolvedReopen =
            input.fromDraftSavedAt != null &&
            existing.savedAt <= input.fromDraftSavedAt;

          if (resolvedReopen || submission.seq >= existingSeq) {
            const committedSet = new Set<EditableTodoField>(input.dirtyFields);
            const remainingFields = existing.dirtyFields.filter(
              (f) => !committedSet.has(f)
            );
            const remainingDraft = resolvedReopen
              ? null
              : filterRecoveredDraftFields(existing, remainingFields);
            if (!remainingDraft) {
              clearDraftForTodoRef.current(todoId, submission.storageKey);
              if (activeRecoveryToastTodoIdRef.current === todoId) {
                activeRecoveryToastTodoIdRef.current = null;
                dismissToastRef.current();
              }
              promoteNextToastRef.current();
            } else {
              upsertDraftRef.current(remainingDraft, submission.storageKey);
              if (releasedHold) {
                promoteNextToastRef.current();
              }
            }
          } else if (releasedHold) {
            promoteNextToastRef.current();
          }
          return;
        }

        if (activeRecoveryToastTodoIdRef.current === todoId) {
          activeRecoveryToastTodoIdRef.current = null;
          dismissToastRef.current();
        }
        promoteNextToastRef.current();
        return;
      }

      if (!threw && isNotFoundErrorPayload(undefined, data)) {
        history.push({
          seq: submission.seq,
          outcome: "not_found",
          dirtyFields: input.dirtyFields,
        });
        settledHistoryByTodoRef.current.set(todoId, history);
        clearDraftForTodoRef.current(todoId, submission.storageKey);
        if (activeRecoveryToastTodoIdRef.current === todoId) {
          activeRecoveryToastTodoIdRef.current = null;
          dismissToastRef.current();
        }
        showDeletedToastRef.current();
        return;
      }

      history.push({
        seq: submission.seq,
        outcome: "error",
        dirtyFields: input.dirtyFields,
      });
      settledHistoryByTodoRef.current.set(todoId, history);

      // Keep any fields from an older failure that newer submissions didn't touch.
      const newerSettledFields = new Set<EditableTodoField>();
      for (const rec of history) {
        if (rec.seq > submission.seq) {
          for (const f of rec.dirtyFields) {
            newerSettledFields.add(f);
          }
        }
      }
      const remainingAllowedFields = input.dirtyFields.filter(
        (f) => !newerSettledFields.has(f)
      );
      if (remainingAllowedFields.length === 0) {
        if (releasedHold) {
          promoteNextToastRef.current();
        }
        return;
      }

      const isConflict = !threw && isVersionConflictPayload(data);
      const rawConflicting = isConflict ? data.conflictingFields ?? [] : [];
      const filteredConflicting = rawConflicting.filter(isEditableTodoField);
      const conflictingFields =
        isConflict && filteredConflicting.length === 0
          ? input.dirtyFields
          : filteredConflicting;

      const rawDraft: RecoveredTaskDraft = {
        version: 1,
        kind: "modal",
        todoId,
        listId: input.todo.listId,
        userId: submission.isGuest ? undefined : submission.userId,
        isGuest: submission.isGuest,
        isSubtask: Boolean(input.todo.parentId),
        dirtyFields: input.dirtyFields,
        draftValues: {
          ...input.changes,
          ...(input.updateRecurrenceAnchor !== undefined
            ? { updateRecurrenceAnchor: input.updateRecurrenceAnchor }
            : {}),
        },
        baseFields: input.baseFields,
        isConflict,
        conflictingFields,
        serverTodo: isConflict ? data.todo : undefined,
        savedAt: Date.now(),
      };

      const filteredDraft = filterRecoveredDraftFields(
        rawDraft,
        remainingAllowedFields
      );
      if (!filteredDraft) {
        if (releasedHold) {
          promoteNextToastRef.current();
        }
        return;
      }

      const existing = readDraftFromScopeRef.current(todoId, submission.storageKey);
      const existingSeq = draftSeqByTodoRef.current.get(todoId) ?? 0;
      const existingSupersededByReopen =
        input.fromDraftSavedAt != null &&
        existing != null &&
        existing.savedAt <= input.fromDraftSavedAt;
      const finalDraft =
        existing && !existingSupersededByReopen
          ? submission.seq < existingSeq
            ? mergeRecoveredTaskDrafts(filteredDraft, existing)
            : mergeRecoveredTaskDrafts(existing, filteredDraft)
          : filteredDraft;

      draftSeqByTodoRef.current.set(todoId, Math.max(existingSeq, submission.seq));
      hydratedPromptedKeysRef.current.add(`${finalDraft.todoId}:${finalDraft.savedAt}`);
      upsertDraftRef.current(finalDraft, submission.storageKey);
      if (releasedHold) {
        promoteNextToastRef.current();
      }
      presentRecoveryToastRef.current(finalDraft, submission.storageKey);
    },
    []
  );

  const submitBatchSave = useCallback(
    (input: EditTaskBatchSaveInput) => {
      const targetStorageKey = storageKeyRef.current;
      if (input.dirtyFields.length === 0 && !input.targetListId) {
        if (draftsByTodoId[input.todo.id]) {
          clearRecoveredDraft(input.todo.id);
        }
        return;
      }

      if (isPersonalGuest) {
        const guestPayload: GuestActionPayload = {
          id: input.todo.id,
          listId: input.todo.listId,
          ...(input.targetListId ? { targetListId: input.targetListId } : {}),
        };
        if (input.dirtyFields.includes("text") && input.changes.text !== undefined) {
          guestPayload.text = input.changes.text;
        }
        if (input.dirtyFields.includes("priority") && input.changes.priority !== undefined) {
          guestPayload.priority = input.changes.priority;
        }
        if (input.dirtyFields.includes("reminderAt")) {
          guestPayload.reminderAt = input.changes.reminderAt ?? null;
          if (input.updateRecurrenceAnchor === false) {
            guestPayload.updateRecurrenceAnchor = false;
          }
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
          if (activeRecoveryToastTodoIdRef.current === input.todo.id) {
            activeRecoveryToastTodoIdRef.current = null;
            dismissToastRef.current();
          }
          promoteNextQueuedRecoveryToast();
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
          draftValues: {
            ...input.changes,
            ...(input.updateRecurrenceAnchor !== undefined
              ? { updateRecurrenceAnchor: input.updateRecurrenceAnchor }
              : {}),
          },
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
        if (input.updateRecurrenceAnchor === false) {
          formPayload.updateRecurrenceAnchor = "false";
        }
      }
      if (input.dirtyFields.includes("recurrence") && input.changes.recurrence !== undefined) {
        formPayload.recurrence = input.changes.recurrence;
      }
      if (input.dirtyFields.includes("durationMinutes")) {
        formPayload.durationMinutes =
          input.changes.durationMinutes != null ? String(input.changes.durationMinutes) : "";
      }
      if (input.targetListId) {
        formPayload.targetListId = input.targetListId;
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
      promoteNextQueuedRecoveryToast,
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
      const releasedHold = reopenHoldTodoIdRef.current === todo.id;
      if (releasedHold) {
        reopenHoldTodoIdRef.current = null;
      }
      const targetStorageKey = storageKeyRef.current;
      if (isNotFoundErrorPayload(undefined, data)) {
        clearDraftForTodo(todo.id, targetStorageKey);
        if (activeRecoveryToastTodoIdRef.current === todo.id) {
          activeRecoveryToastTodoIdRef.current = null;
          dismissToastRef.current();
        }
        showDeletedToastAndPromoteOnClose();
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
      if (releasedHold) {
        promoteNextQueuedRecoveryToast();
      }
      presentRecoveryToast(draft, targetStorageKey);
    },
    [
      clearDraftForTodo,
      isLoggedIn,
      isPersonalGuest,
      presentRecoveryToast,
      promoteNextQueuedRecoveryToast,
      showDeletedToastAndPromoteOnClose,
      upsertDraft,
      userId,
    ]
  );

  return {
    pendingSubmissions,
    handleSubmissionSettled,
    recoveredDraft: activeDraft,
    recoveredDrafts: draftsByTodoId,
    draftCountsByList,
    submitBatchSave,
    clearRecoveredDraft,
    notifyReopenedEditorClosed,
    reportInlineRenameFailure,
  };
}
