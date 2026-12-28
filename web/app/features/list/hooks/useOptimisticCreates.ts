import { Fragment, createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFetcher } from 'react-router';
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
  unarchivedList?: boolean;
  pendingApproval?: boolean;
  message?: string;
  error?: string;
}

export interface OptimisticCreateEntry {
  tempId: string;
  listId: string;
  status: 'pending' | 'saved';
  tempTodo: Todo;
  savedTodo?: Todo;
}

export interface PendingCreateSubmission {
  seq: number;
  fetcherKey: string;
  tempId: string;
  listId: string;
  formPayload: Record<string, string>;
  onSuccessMessage?: string;
}

export interface CreateSubmissionSettlement {
  data?: OptimisticCreateResponse;
  threw: boolean;
}

export type OptimisticCreateSettlementOutcome =
  | { kind: 'saved'; todo: Todo; unarchivedList: boolean }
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

function submitFetcherSafely(
  submitFn: (payload: Record<string, string>, options: { method: 'post' }) => unknown,
  payload: Record<string, string>,
): Promise<void> {
  try {
    const result = submitFn(payload, { method: 'post' });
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
  serverTodos: readonly Todo[],
  parentId?: string,
): number {
  const targetParent = parentId || undefined;
  const siblingOrders = serverTodos
    .filter((t) => (t.parentId || undefined) === targetParent && t.sortOrder !== undefined)
    .map((t) => t.sortOrder as number);
  return siblingOrders.length > 0 ? Math.min(...siblingOrders) - 1 : 0;
}

function getOverlayTodoForEntry(entry: OptimisticCreateEntry, serverIds: Set<string>): Todo | null {
  const candidate = entry.status === 'saved' && entry.savedTodo ? entry.savedTodo : entry.tempTodo;
  return serverIds.has(candidate.id) ? null : candidate;
}

/**
 * Overlays in-flight temporary rows and saved-but-not-yet-reloaded rows onto
 * the active list's authoritative server todos.
 */
export function mergeOptimisticCreateTodos(
  serverTodos: readonly Todo[],
  entries: readonly OptimisticCreateEntry[],
  activeListId: string | undefined,
): Todo[] {
  if (!activeListId || entries.length === 0) return serverTodos as Todo[];
  const serverIds = new Set(serverTodos.map((t) => t.id));
  const extras = entries
    .filter((entry) => entry.listId === activeListId)
    .map((entry) => getOverlayTodoForEntry(entry, serverIds))
    .filter((todo): todo is Todo => todo !== null);
  return extras.length > 0 ? [...extras, ...serverTodos] : (serverTodos as Todo[]);
}

function isEntrySynced(
  entry: OptimisticCreateEntry,
  serverIds: Set<string>,
  activeListId: string,
): boolean {
  if (entry.listId !== activeListId || entry.status !== 'saved' || !entry.savedTodo) {
    return false;
  }
  return serverIds.has(entry.savedTodo.id);
}

/**
 * Drops saved optimistic entries once the active list's loader data includes
 * the server-assigned task ID. Pending entries are always kept until settled.
 */
export function pruneSyncedOptimisticCreateEntries(
  entries: readonly OptimisticCreateEntry[],
  serverTodos: readonly Todo[],
  activeListId: string | undefined,
): OptimisticCreateEntry[] {
  if (!activeListId || entries.length === 0) return entries as OptimisticCreateEntry[];
  const serverIds = new Set(serverTodos.map((t) => t.id));
  const next = entries.filter((entry) => !isEntrySynced(entry, serverIds, activeListId));
  return next.length !== entries.length ? next : (entries as OptimisticCreateEntry[]);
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
    submitFetcherSafely(fetcher.submit, submission.formPayload).then(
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
  showToast: (message: string) => void;
}

function applyCreateOutcomeToEntries(
  prev: OptimisticCreateEntry[],
  input: {
    submission: PendingCreateSubmission;
    outcome: OptimisticCreateSettlementOutcome;
    serverTodos: readonly Todo[];
    activeListId: string | undefined;
  },
): OptimisticCreateEntry[] {
  const { submission, outcome, serverTodos, activeListId } = input;
  if (outcome.kind !== 'saved') {
    return prev.filter((entry) => entry.tempId !== submission.tempId);
  }
  const savedTodo = outcome.todo;
  const alreadyLoaded =
    activeListId === submission.listId && serverTodos.some((t) => t.id === savedTodo.id);
  if (alreadyLoaded) {
    return prev.filter((entry) => entry.tempId !== submission.tempId);
  }
  return prev.map((entry) =>
    entry.tempId === submission.tempId ? { ...entry, status: 'saved', savedTodo } : entry,
  );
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
 * background reloads until loader data includes them, and roll back with an
 * error toast on server or network failure.
 */
export function useOptimisticCreates({
  serverTodos,
  activeListId,
  showToast,
}: UseOptimisticCreatesOptions) {
  const [entries, setEntries] = useState<OptimisticCreateEntry[]>([]);
  const [pendingSubmissions, setPendingSubmissions] = useState<PendingCreateSubmission[]>([]);
  const seqRef = useRef(0);
  const serverTodosRef = useRef(serverTodos);
  const activeListIdRef = useRef(activeListId);
  const showToastRef = useRef(showToast);

  useEffect(() => {
    serverTodosRef.current = serverTodos;
    activeListIdRef.current = activeListId;
    showToastRef.current = showToast;
  });

  const [prevServerTodos, setPrevServerTodos] = useState(serverTodos);
  const [prevListId, setPrevListId] = useState(activeListId);
  if (serverTodos !== prevServerTodos || activeListId !== prevListId) {
    setPrevServerTodos(serverTodos);
    setPrevListId(activeListId);
    const pruned = pruneSyncedOptimisticCreateEntries(entries, serverTodos, activeListId);
    if (pruned !== entries) setEntries(pruned);
  }

  const submitOptimisticCreate = useCallback((input: SubmitOptimisticCreateInput): string => {
    const seq = ++seqRef.current;
    const tempId = createTempTodoId();
    const sortOrder =
      input.tempTodo.sortOrder ??
      computeOptimisticCreateSortOrder(serverTodosRef.current, input.tempTodo.parentId);
    const tempTodo: Todo = {
      ...input.tempTodo,
      id: tempId,
      listId: input.listId,
      completed: false,
      createdAt: input.tempTodo.createdAt ?? Date.now(),
      sortOrder,
      canDeleteDirectly: true,
    };

    setEntries((prev) => [...prev, { tempId, listId: input.listId, status: 'pending', tempTodo }]);
    setPendingSubmissions((prev) => [
      ...prev,
      {
        seq,
        fetcherKey: `optimistic-create-${seq}`,
        tempId,
        listId: input.listId,
        formPayload: input.formPayload,
        onSuccessMessage: input.onSuccessMessage,
      },
    ]);
    return tempId;
  }, []);

  const handleCreateSettled = useCallback(
    (submission: PendingCreateSubmission, result: CreateSubmissionSettlement) => {
      setPendingSubmissions((prev) => prev.filter((item) => item.seq !== submission.seq));
      const outcome = resolveOptimisticCreateSettlement(result);
      setEntries((prev) =>
        applyCreateOutcomeToEntries(prev, {
          submission,
          outcome,
          serverTodos: serverTodosRef.current,
          activeListId: activeListIdRef.current,
        }),
      );
      const toastMsg = resolveSettlementToast(submission, outcome);
      if (toastMsg) showToastRef.current(toastMsg);
    },
    [],
  );

  const mergedTodos = useMemo(
    () => mergeOptimisticCreateTodos(serverTodos, entries, activeListId),
    [serverTodos, entries, activeListId],
  );

  return {
    mergedTodos,
    pendingSubmissions,
    submitOptimisticCreate,
    handleCreateSettled,
  };
}
