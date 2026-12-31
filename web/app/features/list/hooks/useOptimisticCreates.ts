import { Fragment, createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { href, useFetcher } from 'react-router';
import type { Todo } from '@synx/backend/services/to-do-manager';

import {
  CREATE_TASK_FALLBACK_ERROR,
  TEMP_TODO_ID_PREFIX,
  addIdsToSet,
  applyCreateOutcomeToEntries,
  buildOptimisticTodoEntry,
  buildPendingSubmission,
  computeOptimisticCreateSortOrder,
  createTempTodoId,
  entryDisplayTodo,
  filterOutDismissedEntry,
  isTempTodoId,
  mergeOptimisticCreateTodos,
  mergeOptimisticSmartViewTasks,
  pruneSyncedOptimisticCreateEntries,
  pruneSyncedOptimisticCreateEntriesWithRevision,
  resolveOptimisticCreateSettlement,
  resolveSettlementToast,
  type ApplyCreateOutcomeInput,
  type CreateSubmissionSettlement,
  type OptimisticCreateEntry,
  type OptimisticCreateResponse,
  type OptimisticCreateSettlementOutcome,
  type PendingCreateSubmission,
  type PruneOptimisticCreateResult,
  type SmartViewListMeta,
  type SubmitOptimisticCreateInput,
} from '../optimistic-creates';

export {
  CREATE_TASK_FALLBACK_ERROR,
  TEMP_TODO_ID_PREFIX,
  applyCreateOutcomeToEntries,
  computeOptimisticCreateSortOrder,
  createTempTodoId,
  entryDisplayTodo,
  isTempTodoId,
  mergeOptimisticCreateTodos,
  mergeOptimisticSmartViewTasks,
  pruneSyncedOptimisticCreateEntries,
  pruneSyncedOptimisticCreateEntriesWithRevision,
  resolveOptimisticCreateSettlement,
  resolveSettlementToast,
  type ApplyCreateOutcomeInput,
  type CreateSubmissionSettlement,
  type OptimisticCreateEntry,
  type OptimisticCreateResponse,
  type OptimisticCreateSettlementOutcome,
  type PendingCreateSubmission,
  type PruneOptimisticCreateResult,
  type SmartViewListMeta,
  type SubmitOptimisticCreateInput,
};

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
    return result !== null &&
      (typeof result === 'object' || typeof result === 'function') &&
      'then' in result &&
      typeof result.then === 'function'
      ? Promise.resolve(result).then(() => undefined)
      : Promise.resolve();
  } catch (err) {
    return Promise.reject(err);
  }
}

interface OptimisticCreateSubmissionRunnerProps {
  submission: PendingCreateSubmission;
  onSettled: (submission: PendingCreateSubmission, result: CreateSubmissionSettlement) => void;
}

function isSubmissionReadyToReport(
  alreadyReported: boolean,
  submitSettled: boolean,
  fetcherState: string,
): boolean {
  if (alreadyReported || !submitSettled) return false;
  return fetcherState === 'idle';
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
      () => setSubmitSettled(true),
      () => {
        threwRef.current = true;
        setSubmitSettled(true);
      },
    );
  }, [fetcher.submit, submission]);

  useEffect(() => {
    if (!isSubmissionReadyToReport(reportedRef.current, submitSettled, fetcher.state)) return;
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

interface OptimisticCreateLatestState {
  entries: OptimisticCreateEntry[];
  seenIds: Set<string>;
  serverTodos: Todo[];
  activeListId: string | undefined;
  activeListRevision?: number;
  showToast: (message: string) => void;
  onListUnarchived?: (listId: string) => void;
}

interface OptimisticCreateSetters {
  setEntries: (next: OptimisticCreateEntry[]) => void;
  setSeenOrDismissedIds: (next: Set<string>) => void;
  setPendingSubmissions: (
    updater: (prev: PendingCreateSubmission[]) => PendingCreateSubmission[],
  ) => void;
}

function recordSeenIds(
  latest: OptimisticCreateLatestState,
  ids: readonly string[],
  setSeenOrDismissedIds: (next: Set<string>) => void,
) {
  const nextSeen = addIdsToSet(latest.seenIds, ids);
  if (nextSeen === latest.seenIds) return;
  latest.seenIds = nextSeen;
  setSeenOrDismissedIds(nextSeen);
}

function applyOptimisticDismiss(
  todoId: string,
  latest: OptimisticCreateLatestState,
  setters: OptimisticCreateSetters,
) {
  if (!todoId) return;
  recordSeenIds(latest, [todoId], setters.setSeenOrDismissedIds);
  const filtered = filterOutDismissedEntry(latest.entries, todoId);
  if (filtered === latest.entries) return;
  latest.entries = filtered;
  setters.setEntries(filtered);
}

function notifySettlementSideEffects(
  submission: PendingCreateSubmission,
  outcome: OptimisticCreateSettlementOutcome,
  latest: OptimisticCreateLatestState,
) {
  if (outcome.kind === 'saved' && outcome.unarchivedList) {
    latest.onListUnarchived?.(submission.listId);
  }
  const toastMsg = resolveSettlementToast(submission, outcome);
  if (toastMsg) latest.showToast(toastMsg);
}

function applyOptimisticSettlement(
  submission: PendingCreateSubmission,
  result: CreateSubmissionSettlement,
  latest: OptimisticCreateLatestState,
  setters: OptimisticCreateSetters,
) {
  setters.setPendingSubmissions((prev) => prev.filter((item) => item.seq !== submission.seq));
  const outcome = resolveOptimisticCreateSettlement(result);
  const applied = applyCreateOutcomeToEntries(latest.entries, {
    submission,
    outcome,
    serverTodos: latest.serverTodos,
    activeListId: latest.activeListId,
    activeListRevision: latest.activeListRevision,
    seenOrDismissedIds: latest.seenIds,
  });
  latest.entries = applied.entries;
  setters.setEntries(applied.entries);
  recordSeenIds(latest, applied.newlySeenIds, setters.setSeenOrDismissedIds);
  notifySettlementSideEffects(submission, outcome, latest);
}

function enqueueOptimisticCreate(
  input: SubmitOptimisticCreateInput,
  seq: number,
  latest: OptimisticCreateLatestState,
  setters: OptimisticCreateSetters,
): string {
  const tempId = createTempTodoId();
  const clientTodoId = input.formPayload.clientTodoId || crypto.randomUUID();
  const nextEntry = buildOptimisticTodoEntry(input, {
    tempId,
    clientTodoId,
    serverTodos: latest.serverTodos,
    activeListId: latest.activeListId,
    entries: latest.entries,
  });
  const submission = buildPendingSubmission(input, {
    seq,
    tempId,
    clientTodoId,
    action: href('/:id', { id: input.listId }),
  });
  latest.entries = [...latest.entries, nextEntry];
  setters.setEntries(latest.entries);
  setters.setPendingSubmissions((prev) => [...prev, submission]);
  return tempId;
}

function usePrunedEntriesOnLoaderChange(params: {
  entries: OptimisticCreateEntry[];
  setEntries: (next: OptimisticCreateEntry[]) => void;
  seenOrDismissedIds: Set<string>;
  setSeenOrDismissedIds: (updater: (prev: Set<string>) => Set<string>) => void;
  serverTodos: Todo[];
  activeListId: string | undefined;
  activeListRevision?: number;
}) {
  const { entries, serverTodos, activeListId, activeListRevision, seenOrDismissedIds } = params;
  const [prevKey, setPrevKey] = useState({ serverTodos, activeListId, activeListRevision });
  // Skip render-time loader comparisons when there are no optimistic entries
  // (including SSR, where React Compiler's non-caching useMemoCache would
  // otherwise risk synchronous re-render loops on memoized arrays).
  if (entries.length === 0) return;
  const changed =
    prevKey.serverTodos !== serverTodos ||
    prevKey.activeListId !== activeListId ||
    prevKey.activeListRevision !== activeListRevision;
  if (!changed) return;

  setPrevKey({ serverTodos, activeListId, activeListRevision });
  const pruned = pruneSyncedOptimisticCreateEntriesWithRevision(entries, {
    serverTodos,
    activeListId,
    activeListRevision,
    seenOrDismissedIds,
  });
  if (pruned.entries !== entries) params.setEntries(pruned.entries);
  if (pruned.newlySeenIds.length > 0) {
    params.setSeenOrDismissedIds((prev) => addIdsToSet(prev, pruned.newlySeenIds));
  }
}

function useLatestOptimisticStateRef(state: OptimisticCreateLatestState) {
  const ref = useRef<OptimisticCreateLatestState>(state);
  useEffect(() => {
    ref.current = state;
  });
  return ref;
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
  const latestRef = useLatestOptimisticStateRef({
    entries,
    seenIds: seenOrDismissedIds,
    serverTodos,
    activeListId,
    activeListRevision,
    showToast,
    onListUnarchived,
  });

  usePrunedEntriesOnLoaderChange({
    entries,
    setEntries,
    seenOrDismissedIds,
    setSeenOrDismissedIds,
    serverTodos,
    activeListId,
    activeListRevision,
  });

  const setters = useMemo<OptimisticCreateSetters>(
    () => ({ setEntries, setSeenOrDismissedIds, setPendingSubmissions }),
    [],
  );

  const submitOptimisticCreate = useCallback(
    (input: SubmitOptimisticCreateInput) =>
      enqueueOptimisticCreate(input, ++seqRef.current, latestRef.current, setters),
    [latestRef, setters],
  );

  const dismissOptimisticCreateById = useCallback(
    (todoId: string) => applyOptimisticDismiss(todoId, latestRef.current, setters),
    [latestRef, setters],
  );

  const handleCreateSettled = useCallback(
    (submission: PendingCreateSubmission, result: CreateSubmissionSettlement) =>
      applyOptimisticSettlement(submission, result, latestRef.current, setters),
    [latestRef, setters],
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
