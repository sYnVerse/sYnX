import type { SmartViewTask } from '@synx/shared';
import type { Todo } from '@synx/backend/services/to-do-manager';

import { TEMP_TODO_ID_PREFIX, createTempTodoId, isTempTodoId } from './optimistic-ids';

export const CREATE_TASK_FALLBACK_ERROR = "Couldn't create task";
export { TEMP_TODO_ID_PREFIX, createTempTodoId, isTempTodoId };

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

export interface PruneOptimisticCreateResult {
  entries: OptimisticCreateEntry[];
  newlySeenIds: string[];
}

interface PruneEntryContext {
  serverIds: ReadonlySet<string>;
  activeListId: string | undefined;
  activeListRevision?: number;
  seenOrDismissedIds?: ReadonlySet<string>;
}

type PruneEntryDecision = { keep: true } | { keep: false; seenId?: string };

/** Returns a new Set containing all items in `prev` plus `ids` (or `prev` if unchanged). */
export function addIdsToSet(prev: Set<string>, ids: readonly string[]): Set<string> {
  if (ids.length === 0) return prev;
  const next = new Set(prev);
  for (const id of ids) next.add(id);
  return next;
}

function hasId(set: ReadonlySet<string> | undefined, id: string | undefined): boolean {
  return Boolean(id && set?.has(id));
}

function hasAnyId(
  set: ReadonlySet<string> | undefined,
  first: string | undefined,
  second: string | undefined,
): boolean {
  return hasId(set, first) || hasId(set, second);
}

function findMatchedServerId(
  serverIds: ReadonlySet<string>,
  clientTodoId: string | undefined,
  candidateId: string | undefined,
): string | undefined {
  if (hasId(serverIds, clientTodoId)) return clientTodoId;
  if (hasId(serverIds, candidateId)) return candidateId;
  return undefined;
}

function getSavedEntryId(entry: OptimisticCreateEntry): string | undefined {
  return entry.status === 'saved' ? entry.savedTodo?.id : undefined;
}

function isLoaderAtOrPastRevision(
  savedRevision: number | undefined,
  activeListRevision: number | undefined,
): boolean {
  if (savedRevision === undefined || activeListRevision === undefined) return false;
  return activeListRevision >= savedRevision;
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

export function entryDisplayTodo(entry: OptimisticCreateEntry): Todo {
  return entry.status === 'saved' && entry.savedTodo ? entry.savedTodo : entry.tempTodo;
}

function isEntrySuppressedByServerOrHistory(
  entry: OptimisticCreateEntry,
  serverIds: ReadonlySet<string>,
  seenOrDismissedIds?: ReadonlySet<string>,
): boolean {
  const candidateId = entryDisplayTodo(entry).id;
  if (hasAnyId(serverIds, candidateId, entry.clientTodoId)) return true;
  return hasAnyId(seenOrDismissedIds, candidateId, entry.clientTodoId);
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

function mapEntryToSmartViewTask(
  entry: OptimisticCreateEntry,
  list: SmartViewListMeta | undefined,
): SmartViewTask {
  const todo = entryDisplayTodo(entry);
  return {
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
  };
}

function shouldIncludeInSmartView(
  entry: OptimisticCreateEntry,
  serverIds: ReadonlySet<string>,
  listById: ReadonlyMap<string, SmartViewListMeta>,
  seenOrDismissedIds?: ReadonlySet<string>,
): boolean {
  if (isEntrySuppressedByServerOrHistory(entry, serverIds, seenOrDismissedIds)) return false;
  const list = listById.get(entry.listId);
  return !(list?.archived_at && !entry.unarchivedList);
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
  const extras = entries
    .filter((entry) => shouldIncludeInSmartView(entry, serverIds, listById, seenOrDismissedIds))
    .map((entry) => mapEntryToSmartViewTask(entry, listById.get(entry.listId)));
  return extras.length > 0
    ? [...extras, ...serverSmartViewTodos]
    : (serverSmartViewTodos as SmartViewTask[]);
}

function evaluateEntryPruneDecision(
  entry: OptimisticCreateEntry,
  ctx: PruneEntryContext,
): PruneEntryDecision {
  const candidateId = getSavedEntryId(entry);
  if (hasAnyId(ctx.seenOrDismissedIds, candidateId, entry.clientTodoId)) {
    return { keep: false };
  }
  if (!ctx.activeListId || entry.listId !== ctx.activeListId) {
    return { keep: true };
  }
  const matchedServerId = findMatchedServerId(ctx.serverIds, entry.clientTodoId, candidateId);
  if (matchedServerId) return { keep: false, seenId: matchedServerId };
  if (candidateId && isLoaderAtOrPastRevision(entry.savedRevision, ctx.activeListRevision)) {
    return { keep: false, seenId: candidateId };
  }
  return { keep: true };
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
  if (entries.length === 0) {
    return { entries: entries as OptimisticCreateEntry[], newlySeenIds: [] };
  }
  const ctx: PruneEntryContext = {
    serverIds: new Set(input.serverTodos.map((t) => t.id)),
    activeListId: input.activeListId,
    activeListRevision: input.activeListRevision,
    seenOrDismissedIds: input.seenOrDismissedIds,
  };
  const newlySeenIds: string[] = [];
  const next: OptimisticCreateEntry[] = [];

  for (const entry of entries) {
    const decision = evaluateEntryPruneDecision(entry, ctx);
    if (decision.keep) {
      next.push(entry);
      continue;
    }
    if (decision.seenId) newlySeenIds.push(decision.seenId);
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
  if (result.threw) return { kind: 'error', message: CREATE_TASK_FALLBACK_ERROR };
  const data = result.data;
  if (data?.error) return { kind: 'error', message: data.error };
  if (!data || data.success !== true) {
    return { kind: 'error', message: CREATE_TASK_FALLBACK_ERROR };
  }
  if (data.pendingApproval) return { kind: 'pendingApproval', message: data.message };
  if (!data.todo) return { kind: 'drop' };
  return {
    kind: 'saved',
    todo: data.todo,
    listRevision: data.listRevision,
    unarchivedList: Boolean(data.unarchivedList),
  };
}

export interface ApplyCreateOutcomeInput {
  submission: PendingCreateSubmission;
  outcome: OptimisticCreateSettlementOutcome;
  serverTodos: readonly Todo[];
  activeListId: string | undefined;
  activeListRevision?: number;
  seenOrDismissedIds: ReadonlySet<string>;
}

function removeEntryByTempId(
  prev: readonly OptimisticCreateEntry[],
  tempId: string,
): OptimisticCreateEntry[] {
  return prev.filter((entry) => entry.tempId !== tempId);
}

function shouldMarkSavedIdSeen(
  savedTodoId: string,
  listRevision: number | undefined,
  input: ApplyCreateOutcomeInput,
): boolean {
  if (input.activeListId !== input.submission.listId) return false;
  if (input.serverTodos.some((t) => t.id === savedTodoId)) return true;
  return isLoaderAtOrPastRevision(listRevision, input.activeListRevision);
}

export function applyCreateOutcomeToEntries(
  prev: OptimisticCreateEntry[],
  input: ApplyCreateOutcomeInput,
): PruneOptimisticCreateResult {
  const { submission, outcome, seenOrDismissedIds } = input;
  if (outcome.kind !== 'saved') {
    return { entries: removeEntryByTempId(prev, submission.tempId), newlySeenIds: [] };
  }
  const savedTodo = outcome.todo;
  if (hasAnyId(seenOrDismissedIds, savedTodo.id, submission.clientTodoId)) {
    return { entries: removeEntryByTempId(prev, submission.tempId), newlySeenIds: [] };
  }
  if (shouldMarkSavedIdSeen(savedTodo.id, outcome.listRevision, input)) {
    return { entries: removeEntryByTempId(prev, submission.tempId), newlySeenIds: [savedTodo.id] };
  }
  if (!prev.some((entry) => entry.tempId === submission.tempId)) {
    return { entries: prev, newlySeenIds: [] };
  }
  const updated = prev.map((entry) =>
    entry.tempId === submission.tempId
      ? {
          ...entry,
          status: 'saved' as const,
          savedTodo,
          savedRevision: outcome.listRevision,
          unarchivedList: outcome.unarchivedList,
        }
      : entry,
  );
  return { entries: updated, newlySeenIds: [] };
}

export function resolveSettlementToast(
  submission: PendingCreateSubmission,
  outcome: OptimisticCreateSettlementOutcome,
): string | null {
  if (outcome.kind === 'error') return outcome.message;
  if (outcome.kind === 'pendingApproval') return outcome.message ?? null;
  return submission.onSuccessMessage ?? null;
}

export function buildOptimisticTodoEntry(
  input: SubmitOptimisticCreateInput,
  context: {
    tempId: string;
    clientTodoId: string;
    serverTodos: readonly Todo[];
    activeListId: string | undefined;
    entries: readonly OptimisticCreateEntry[];
  },
): OptimisticCreateEntry {
  const baseServerTodos = context.activeListId === input.listId ? context.serverTodos : [];
  const optimisticSiblings = context.entries
    .filter((e) => e.listId === input.listId)
    .map(entryDisplayTodo);
  const sortOrder =
    input.tempTodo.sortOrder ??
    computeOptimisticCreateSortOrder(
      [...baseServerTodos, ...optimisticSiblings],
      input.tempTodo.parentId,
    );
  const tempTodo: Todo = {
    ...input.tempTodo,
    id: context.tempId,
    listId: input.listId,
    completed: false,
    createdAt: input.tempTodo.createdAt ?? Date.now(),
    sortOrder,
    canDeleteDirectly: input.tempTodo.canDeleteDirectly ?? false,
  };
  return {
    tempId: context.tempId,
    clientTodoId: context.clientTodoId,
    listId: input.listId,
    status: 'pending',
    tempTodo,
  };
}

export function buildPendingSubmission(
  input: SubmitOptimisticCreateInput,
  meta: { seq: number; tempId: string; clientTodoId: string; action: string },
): PendingCreateSubmission {
  return {
    seq: meta.seq,
    fetcherKey: `optimistic-create-${meta.seq}`,
    tempId: meta.tempId,
    clientTodoId: meta.clientTodoId,
    listId: input.listId,
    action: meta.action,
    formPayload: {
      ...input.formPayload,
      clientTodoId: meta.clientTodoId,
    },
    onSuccessMessage: input.onSuccessMessage,
  };
}

export function filterOutDismissedEntry(
  entries: readonly OptimisticCreateEntry[],
  todoId: string,
): OptimisticCreateEntry[] {
  const filtered = entries.filter(
    (entry) =>
      entry.tempId !== todoId && entry.clientTodoId !== todoId && entry.savedTodo?.id !== todoId,
  );
  return filtered.length !== entries.length ? filtered : (entries as OptimisticCreateEntry[]);
}
