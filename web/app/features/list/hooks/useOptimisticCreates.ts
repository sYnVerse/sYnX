import { Fragment, createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { href, useFetcher } from 'react-router';
import type { SmartViewTask } from '@synx/shared';
import type { Todo } from '@synx/backend/services/to-do-manager';

export const CREATE_TASK_FALLBACK_ERROR = "Couldn't create task";
export const TEMP_TODO_ID_PREFIX = 'temp_';

let tempTodoCounter = 0;

/** Returns true when `id` is a client-generated temporary todo ID awaiting server persistence. */
export function isTempTodoId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(TEMP_TODO_ID_PREFIX);
}

/** Generates a unique temporary client ID for optimistic task creation before the server responds. */
export function createTempTodoId(): string {
  tempTodoCounter += 1;
  return `${TEMP_TODO_ID_PREFIX}${Date.now()}_${tempTodoCounter}`;
}

export interface OptimisticCreateResponse {
  success?: boolean;
  todo?: Todo;
  listRevision?: number;
  unarchivedList?: boolean;
  pendingApproval?: boolean;
  message?: string;
  error?: string;
}

export interface OptimisticCreateEntry {
  tempId: string;
  /** Client-generated UUID sent to the server so loader overlaps match by exact ID. */
  clientTodoId?: string;
  listId: string;
  status: 'pending' | 'saved';
  tempTodo: Todo;
  savedTodo?: Todo;
  /** List revision returned when the server committed this create. */
  savedRevision?: number;
  /** True when creating this task automatically unarchived its list. */
  unarchivedList?: boolean;
}

export interface PendingCreateSubmission {
  seq: number;
  fetcherKey: string;
  tempId: string;
  clientTodoId: string;
  listId: string;
  /** Route action pinned to the list that was active when the user submitted. */
  action: string;
  formPayload: Record<string, string>;
  onSuccessMessage?: string;
}

export interface CreateSubmissionSettlement {
  data?: OptimisticCreateResponse;
  threw: boolean;
}

export type OptimisticCreateSettlementOutcome =
  | { kind: 'saved'; todo: Todo; listRevision?: number; unarchivedList: boolean }
  | { kind: 'pendingApproval'; message?: string }
  | { kind: 'error'; message: string }
  | { kind: 'drop' };

export interface SubmitOptimisticCreateInput {
  listId: string;
  formPayload: Record<string, string>;
  tempTodo: Omit<Todo, 'id' | 'listId' | 'completed' | 'createdAt'> & {
    createdAt?: number;
  };
  onSuccessMessage?: string;
}

export interface SmartViewListMeta {
  id: string;
  name: string;
  archived_at?: number | null;
}

function submitFetcherSafely(
  submitFn: (
    payload: Record<string, string>,
    options: { method: 'post'; action?: string },
  ) => unknown,
  payload: Record<string, string>,
  action?: string,
): Promise<void> {
  try {
    const result = submitFn(payload, action ? { method: 'post', action } : { method: 'post' });
    if (result && typeof (result as Promise<void>).then === 'function') {
      return result as Promise<void>;
    }
    return Promise.resolve();
  } catch (err) {
    return Promise.reject(err);
  }
}

/** Computes the optimistic sortOrder matching `TodoManager.createWithRevision` (min - 1 or 0). */
export function computeOptimisticCreateSortOrder(
  existingTodos: readonly Todo[],
  parentId?: string,
): number {
  const targetParent = parentId || undefined;
  const siblingOrders = existingTodos
    .filter((t) => (t.parentId || undefined) === targetParent && t.sortOrder !== undefined)
    .map((t) => t.sortOrder as number);
  return siblingOrders.length > 0 ? Math.min(...siblingOrders) - 1 : 0;
}

function entryDisplayTodo(entry: OptimisticCreateEntry): Todo {
  return entry.status === 'saved' && entry.savedTodo ? entry.savedTodo : entry.tempTodo;
}

function isEntrySuppressedByServerOrHistory(
  entry: OptimisticCreateEntry,
  serverIds: Set<string>,
  seenOrDismissedIds?: ReadonlySet<string>,
): boolean {
  const candidate = entryDisplayTodo(entry);
  if (serverIds.has(candidate.id)) return true;
  if (entry.clientTodoId && serverIds.has(entry.clientTodoId)) return true;
  if (seenOrDismissedIds?.has(candidate.id)) return true;
  if (entry.clientTodoId && seenOrDismissedIds?.has(entry.clientTodoId)) return true;
  return false;
}

/**
 * Overlays in-flight temporary rows and saved-but-not-yet-reloaded rows onto
 * the active list's authoritative server todos without duplicating or
 * resurrecting tasks that have already appeared in or been deleted from the server.
 */
export function mergeOptimisticCreateTodos(
  serverTodos: readonly Todo[],
  entries: readonly OptimisticCreateEntry[],
  activeListId: string | undefined,
  seenOrDismissedIds?: ReadonlySet<string>,
): Todo[] {
  if (!activeListId || entries.length === 0) return serverTodos as Todo[];
  const serverIds = new Set(serverTodos.map((t) => t.id));
  const extras = entries
    .filter(
      (entry) =>
        entry.listId === activeListId &&
        !isEntrySuppressedByServerOrHistory(entry, serverIds, seenOrDismissedIds),
    )
    .map(entryDisplayTodo);
  return extras.length > 0 ? [...extras, ...serverTodos] : (serverTodos as Todo[]);
}

/**
 * Overlays pending and unsynced saved optimistic creates onto signed-in Smart
 * View tasks while preserving server pending-delete markers and archived-list exclusions.
 */
export function mergeOptimisticSmartViewTasks(
  serverSmartViewTodos: readonly SmartViewTask[],
  entries: readonly OptimisticCreateEntry[],
  lists: readonly SmartViewListMeta[],
  seenOrDismissedIds?: ReadonlySet<string>,
): SmartViewTask[] {
  if (entries.length === 0) return serverSmartViewTodos as SmartViewTask[];
  const serverIds = new Set(serverSmartViewTodos.map((t) => t.id));
  const listById = new Map(lists.map((l) => [l.id, l]));
  const extras: SmartViewTask[] = [];
  for (const entry of entries) {
    if (isEntrySuppressedByServerOrHistory(entry, serverIds, seenOrDismissedIds)) continue;
    const list = listById.get(entry.listId);
    if (list?.archived_at && !entry.unarchivedList) continue;
    const todo = entryDisplayTodo(entry);
    extras.push({
      id: todo.id,
      listId: entry.listId,
      listName: list?.name ?? '',
      text: todo.text,
      completed: todo.completed,
      priority: todo.priority,
      recurrence: todo.recurrence,
      reminderAt: todo.reminderAt ?? null,
      durationMinutes: todo.durationMinutes ?? null,
      startedAt: todo.startedAt ?? null,
      parentId: todo.parentId ?? null,
      createdAt: todo.createdAt,
      canEdit: !isTempTodoId(todo.id),
      pendingDelete: false,
    });
  }
  return extras.length > 0
    ? [...extras, ...serverSmartViewTodos]
    : (serverSmartViewTodos as SmartViewTask[]);
}

export interface PruneOptimisticCreateResult {
  entries: OptimisticCreateEntry[];
  newlySeenIds: string[];
}

/**
 * Drops optimistic entries that are now represented in the loader, were already
 * seen/deleted, or are absent from a loader whose revision is at or past the
 * create's committed revision (remote delete/move). Stale reloads lacking the
 * ID keep the saved entry alive.
 */
export function pruneSyncedOptimisticCreateEntriesWithRevision(
  entries: readonly OptimisticCreateEntry[],
  input: {
    serverTodos: readonly Todo[];
    activeListId: string | undefined;
    activeListRevision?: number;
    seenOrDismissedIds?: ReadonlySet<string>;
  },
): PruneOptimisticCreateResult {
  const { serverTodos, activeListId, activeListRevision, seenOrDismissedIds } = input;
  if (entries.length === 0) {
    return { entries: entries as OptimisticCreateEntry[], newlySeenIds: [] };
  }
  const serverIds = new Set(serverTodos.map((t) => t.id));
  const newlySeenIds: string[] = [];
  const next: OptimisticCreateEntry[] = [];

  for (const entry of entries) {
    const candidateId =
      entry.status === 'saved' && entry.savedTodo ? entry.savedTodo.id : undefined;
    if (
      (candidateId && seenOrDismissedIds?.has(candidateId)) ||
      (entry.clientTodoId && seenOrDismissedIds?.has(entry.clientTodoId))
    ) {
      continue;
    }

    if (activeListId && entry.listId === activeListId) {
      if (entry.clientTodoId && serverIds.has(entry.clientTodoId)) {
        newlySeenIds.push(entry.clientTodoId);
        continue;
      }
      if (candidateId && serverIds.has(candidateId)) {
        newlySeenIds.push(candidateId);
        continue;
      }
      if (
        entry.status === 'saved' &&
        candidateId &&
        entry.savedRevision !== undefined &&
        activeListRevision !== undefined &&
        activeListRevision >= entry.savedRevision
      ) {
        newlySeenIds.push(candidateId);
        continue;
      }
    }

    next.push(entry);
  }

  return {
    entries: next.length !== entries.length ? next : (entries as OptimisticCreateEntry[]),
    newlySeenIds,
  };
}

/** Backwards-compatible wrapper returning only the pruned entries array. */
export function pruneSyncedOptimisticCreateEntries(
  entries: readonly OptimisticCreateEntry[],
  serverTodos: readonly Todo[],
  activeListId: string | undefined,
  options?: { activeListRevision?: number; seenOrDismissedIds?: ReadonlySet<string> },
): OptimisticCreateEntry[] {
  return pruneSyncedOptimisticCreateEntriesWithRevision(entries, {
    serverTodos,
    activeListId,
    activeListRevision: options?.activeListRevision,
    seenOrDismissedIds: options?.seenOrDismissedIds,
  }).entries;
}

/** Resolves a settled create fetcher result into a state transition outcome. */
export function resolveOptimisticCreateSettlement(
  result: CreateSubmissionSettlement,
): OptimisticCreateSettlementOutcome {
  if (result.threw) {
    return { kind: 'error', message: CREATE_TASK_FALLBACK_ERROR };
  }
  const data = result.data;
  if (data?.error) {
    return { kind: 'error', message: data.error };
  }
  if (!data || data.success !== true) {
    return { kind: 'error', message: CREATE_TASK_FALLBACK_ERROR };
  }
  if (data.pendingApproval) {
    return { kind: 'pendingApproval', message: data.message };
  }
  if (data.todo) {
    return {
      kind: 'saved',
      todo: data.todo,
      listRevision: data.listRevision,
      unarchivedList: Boolean(data.unarchivedList),
    };
  }
  return { kind: 'drop' };
}

interface OptimisticCreateSubmissionRunnerProps {
  submission: PendingCreateSubmission;
  onSettled: (submission: PendingCreateSubmission, result: CreateSubmissionSettlement) => void;
}

function OptimisticCreateSubmissionRunner({
  submission,
  onSettled,
}: OptimisticCreateSubmissionRunnerProps) {
  const fetcher = useFetcher<OptimisticCreateResponse>({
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
    submitFetcherSafely(fetcher.submit, submission.formPayload, submission.action).then(
      () => {
        setSubmitSettled(true);
      },
      () => {
        threwRef.current = true;
        setSubmitSettled(true);
      },
    );
  }, [fetcher.submit, submission]);

  useEffect(() => {
    if (reportedRef.current) return;
    if (!submitSettled || fetcher.state !== 'idle') return;
    reportedRef.current = true;
    onSettledRef.current(submission, {
      data: threwRef.current ? undefined : fetcher.data,
      threw: threwRef.current,
    });
  }, [submitSettled, fetcher.state, fetcher.data, submission]);

  return null;
}

export function OptimisticCreateRunners({
  submissions,
  onSettled,
}: {
  submissions: PendingCreateSubmission[];
  onSettled: (submission: PendingCreateSubmission, result: CreateSubmissionSettlement) => void;
}) {
  if (submissions.length === 0) return null;
  return createElement(
    Fragment,
    null,
    submissions.map((submission) =>
      createElement(OptimisticCreateSubmissionRunner, {
        key: submission.seq,
        submission,
        onSettled,
      }),
    ),
  );
}

export interface UseOptimisticCreatesOptions {
  serverTodos: Todo[];
  activeListId: string | undefined;
  activeListRevision?: number;
  showToast: (message: string) => void;
  onListUnarchived?: (listId: string) => void;
}

function applyCreateOutcomeToEntries(
  prev: OptimisticCreateEntry[],
  input: {
    submission: PendingCreateSubmission;
    outcome: OptimisticCreateSettlementOutcome;
    serverTodos: readonly Todo[];
    activeListId: string | undefined;
    activeListRevision?: number;
    seenOrDismissedIds: ReadonlySet<string>;
  },
): { entries: OptimisticCreateEntry[]; newlySeenIds: string[] } {
  const { submission, outcome, serverTodos, activeListId, activeListRevision, seenOrDismissedIds } =
    input;
  if (outcome.kind !== 'saved') {
    return {
      entries: prev.filter((entry) => entry.tempId !== submission.tempId),
      newlySeenIds: [],
    };
  }
  const savedTodo = outcome.todo;
  if (seenOrDismissedIds.has(savedTodo.id) || seenOrDismissedIds.has(submission.clientTodoId)) {
    return {
      entries: prev.filter((entry) => entry.tempId !== submission.tempId),
      newlySeenIds: [],
    };
  }
  const isOnActiveList = activeListId === submission.listId;
  const alreadyLoaded = isOnActiveList && serverTodos.some((t) => t.id === savedTodo.id);
  if (alreadyLoaded) {
    return {
      entries: prev.filter((entry) => entry.tempId !== submission.tempId),
      newlySeenIds: [savedTodo.id],
    };
  }
  const loaderAlreadyPastSave =
    isOnActiveList &&
    outcome.listRevision !== undefined &&
    activeListRevision !== undefined &&
    activeListRevision >= outcome.listRevision;
  if (loaderAlreadyPastSave) {
    return {
      entries: prev.filter((entry) => entry.tempId !== submission.tempId),
      newlySeenIds: [savedTodo.id],
    };
  }
  const exists = prev.some((entry) => entry.tempId === submission.tempId);
  if (!exists) {
    // Entry was already pruned (e.g. loader overlap or local delete before settlement).
    return { entries: prev, newlySeenIds: [] };
  }
  return {
    entries: prev.map((entry) =>
      entry.tempId === submission.tempId
        ? {
            ...entry,
            status: 'saved',
            savedTodo,
            savedRevision: outcome.listRevision,
            unarchivedList: outcome.unarchivedList,
          }
        : entry,
    ),
    newlySeenIds: [],
  };
}

function resolveSettlementToast(
  submission: PendingCreateSubmission,
  outcome: OptimisticCreateSettlementOutcome,
): string | null {
  if (outcome.kind === 'error') return outcome.message;
  if (outcome.kind === 'pendingApproval') return outcome.message ?? null;
  return submission.onSuccessMessage ?? null;
}

/**
 * Manages optimistic task and subtask creation on web so newly submitted rows
 * appear immediately, swap to the server-returned task on success, survive
 * stale reloads without duplicating or resurrecting deleted rows, submit to
 * the originating list even across navigation, and roll back with an error
 * toast on server or network failure.
 */
export function useOptimisticCreates({
  serverTodos,
  activeListId,
  activeListRevision,
  showToast,
  onListUnarchived,
}: UseOptimisticCreatesOptions) {
  const [entries, setEntries] = useState<OptimisticCreateEntry[]>([]);
  const [pendingSubmissions, setPendingSubmissions] = useState<PendingCreateSubmission[]>([]);
  const [seenOrDismissedIds, setSeenOrDismissedIds] = useState<Set<string>>(() => new Set());

  const seqRef = useRef(0);
  const entriesRef = useRef(entries);
  const seenIdsRef = useRef(seenOrDismissedIds);
  const serverTodosRef = useRef(serverTodos);
  const activeListIdRef = useRef(activeListId);
  const activeListRevisionRef = useRef(activeListRevision);
  const showToastRef = useRef(showToast);
  const onListUnarchivedRef = useRef(onListUnarchived);

  useEffect(() => {
    entriesRef.current = entries;
    seenIdsRef.current = seenOrDismissedIds;
    serverTodosRef.current = serverTodos;
    activeListIdRef.current = activeListId;
    activeListRevisionRef.current = activeListRevision;
    showToastRef.current = showToast;
    onListUnarchivedRef.current = onListUnarchived;
  });

  const [prevServerTodos, setPrevServerTodos] = useState(serverTodos);
  const [prevListId, setPrevListId] = useState(activeListId);
  const [prevRevision, setPrevRevision] = useState(activeListRevision);
  if (
    serverTodos !== prevServerTodos ||
    activeListId !== prevListId ||
    activeListRevision !== prevRevision
  ) {
    setPrevServerTodos(serverTodos);
    setPrevListId(activeListId);
    setPrevRevision(activeListRevision);
    const pruned = pruneSyncedOptimisticCreateEntriesWithRevision(entries, {
      serverTodos,
      activeListId,
      activeListRevision,
      seenOrDismissedIds,
    });
    if (pruned.entries !== entries) {
      setEntries(pruned.entries);
    }
    if (pruned.newlySeenIds.length > 0) {
      setSeenOrDismissedIds((prev) => {
        const next = new Set(prev);
        for (const id of pruned.newlySeenIds) next.add(id);
        return next;
      });
    }
  }

  const submitOptimisticCreate = useCallback((input: SubmitOptimisticCreateInput): string => {
    const seq = ++seqRef.current;
    const tempId = createTempTodoId();
    const clientTodoId = input.formPayload.clientTodoId || crypto.randomUUID();
    const siblingTodos = [
      ...serverTodosRef.current,
      ...entriesRef.current.filter((e) => e.listId === input.listId).map(entryDisplayTodo),
    ];
    const sortOrder =
      input.tempTodo.sortOrder ??
      computeOptimisticCreateSortOrder(siblingTodos, input.tempTodo.parentId);
    const tempTodo: Todo = {
      ...input.tempTodo,
      id: tempId,
      listId: input.listId,
      completed: false,
      createdAt: input.tempTodo.createdAt ?? Date.now(),
      sortOrder,
      canDeleteDirectly: input.tempTodo.canDeleteDirectly ?? false,
    };

    const nextEntry: OptimisticCreateEntry = {
      tempId,
      clientTodoId,
      listId: input.listId,
      status: 'pending',
      tempTodo,
    };
    entriesRef.current = [...entriesRef.current, nextEntry];
    setEntries(entriesRef.current);
    setPendingSubmissions((prev) => [
      ...prev,
      {
        seq,
        fetcherKey: `optimistic-create-${seq}`,
        tempId,
        clientTodoId,
        listId: input.listId,
        action: href('/:id', { id: input.listId }),
        formPayload: {
          ...input.formPayload,
          clientTodoId,
        },
        onSuccessMessage: input.onSuccessMessage,
      },
    ]);
    return tempId;
  }, []);

  const dismissOptimisticCreateById = useCallback((todoId: string) => {
    if (!todoId) return;
    if (!seenIdsRef.current.has(todoId)) {
      const nextSeen = new Set(seenIdsRef.current);
      nextSeen.add(todoId);
      seenIdsRef.current = nextSeen;
      setSeenOrDismissedIds(nextSeen);
    }
    const filtered = entriesRef.current.filter(
      (entry) =>
        entry.tempId !== todoId && entry.clientTodoId !== todoId && entry.savedTodo?.id !== todoId,
    );
    if (filtered.length !== entriesRef.current.length) {
      entriesRef.current = filtered;
      setEntries(filtered);
    }
  }, []);

  const handleCreateSettled = useCallback(
    (submission: PendingCreateSubmission, result: CreateSubmissionSettlement) => {
      setPendingSubmissions((prev) => prev.filter((item) => item.seq !== submission.seq));
      const outcome = resolveOptimisticCreateSettlement(result);
      const applied = applyCreateOutcomeToEntries(entriesRef.current, {
        submission,
        outcome,
        serverTodos: serverTodosRef.current,
        activeListId: activeListIdRef.current,
        activeListRevision: activeListRevisionRef.current,
        seenOrDismissedIds: seenIdsRef.current,
      });
      entriesRef.current = applied.entries;
      setEntries(applied.entries);
      if (applied.newlySeenIds.length > 0) {
        const nextSeen = new Set(seenIdsRef.current);
        for (const id of applied.newlySeenIds) nextSeen.add(id);
        seenIdsRef.current = nextSeen;
        setSeenOrDismissedIds(nextSeen);
      }
      if (outcome.kind === 'saved' && outcome.unarchivedList) {
        onListUnarchivedRef.current?.(submission.listId);
      }
      const toastMsg = resolveSettlementToast(submission, outcome);
      if (toastMsg) showToastRef.current(toastMsg);
    },
    [],
  );

  const mergedTodos = useMemo(
    () => mergeOptimisticCreateTodos(serverTodos, entries, activeListId, seenOrDismissedIds),
    [serverTodos, entries, activeListId, seenOrDismissedIds],
  );

  return {
    entries,
    seenOrDismissedIds,
    mergedTodos,
    pendingSubmissions,
    submitOptimisticCreate,
    handleCreateSettled,
    dismissOptimisticCreateById,
  };
}
