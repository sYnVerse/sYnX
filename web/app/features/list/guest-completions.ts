import type { Todo } from '@synx/backend/services/to-do-manager';
import {
  MAX_STAT_DURATION_SECONDS,
  computeCompletionDurationSeconds,
  isValidTimeZone,
  summarizeCompletionDurations,
  type TaskCompletionStats,
} from '@synx/shared';

export const GUEST_COMPLETIONS_STORAGE_KEY = 'synx_guest_completions';
export const MAX_GUEST_COMPLETIONS = 1000;
const MAX_DURATION_MINUTES = MAX_STAT_DURATION_SECONDS / 60;
const MAX_TASK_ESTIMATE_MINUTES = 24 * 60;

export interface GuestCompletionRecord {
  id: string;
  todoId: string;
  listId: string;
  taskText: string;
  startedAt: number | null;
  completedAt: number;
  durationSeconds: number | null;
  estimatedMinutes: number | null;
  timeZone: string | null;
}

export interface UsageMetrics {
  totalLists: number;
  totalTasks: number;
  completedTasks: number;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPositiveFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function normalizeValidTimeZone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return isValidTimeZone(value) ? value : null;
}

function normalizeOptionalDurationSeconds(value: unknown): number | null {
  if (typeof value !== 'number') return null;
  if (!Number.isFinite(value)) return null;
  if (value < 0) return null;
  return Math.round(value);
}

function normalizeOptionalEstimateMinutes(value: unknown): number | null {
  if (!isPositiveFiniteNumber(value)) return null;
  const rounded = Math.round(value);
  return rounded >= 1 && rounded <= MAX_TASK_ESTIMATE_MINUTES ? rounded : null;
}

function normalizeStartedAt(value: unknown, completedAt: number): number | null {
  if (!isPositiveFiniteNumber(value)) return null;
  if (value > completedAt) return null;
  return Math.round(value);
}

function isValidDurationMinutes(value: unknown): value is number {
  if (typeof value !== 'number') return false;
  if (!Number.isInteger(value)) return false;
  return value >= 1 && value <= MAX_DURATION_MINUTES;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractRequiredCompletionFields(
  raw: Record<string, unknown>,
): { id: string; todoId: string; listId: string; completedAt: number } | null {
  if (!isNonEmptyString(raw.id)) return null;
  if (!isNonEmptyString(raw.todoId)) return null;
  if (!isNonEmptyString(raw.listId)) return null;
  if (!isPositiveFiniteNumber(raw.completedAt)) return null;
  return {
    id: raw.id,
    todoId: raw.todoId,
    listId: raw.listId,
    completedAt: Math.round(raw.completedAt),
  };
}

function normalizeGuestCompletionRecord(item: unknown): GuestCompletionRecord | null {
  if (!isPlainRecord(item)) return null;
  const required = extractRequiredCompletionFields(item);
  if (!required) return null;
  return {
    ...required,
    taskText: typeof item.taskText === 'string' ? item.taskText : '',
    startedAt: normalizeStartedAt(item.startedAt, required.completedAt),
    durationSeconds: normalizeOptionalDurationSeconds(item.durationSeconds),
    estimatedMinutes: normalizeOptionalEstimateMinutes(item.estimatedMinutes),
    timeZone: normalizeValidTimeZone(item.timeZone),
  };
}

/**
 * Parses guest completion records from localStorage JSON, dropping corrupted entries
 * and sorting newest-first within the retention cap.
 */
export function parseGuestCompletions(raw: string | null | undefined): GuestCompletionRecord[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return [];
    const records: GuestCompletionRecord[] = [];
    for (const item of parsed) {
      const normalized = normalizeGuestCompletionRecord(item);
      if (normalized) records.push(normalized);
    }
    return trimGuestCompletions(records);
  } catch (e) {
    console.error('Failed to load guest completions from localStorage:', e);
    return [];
  }
}

/** Keeps the `cap` most recent completion records ordered newest-first. */
export function trimGuestCompletions(
  records: readonly GuestCompletionRecord[],
  cap = MAX_GUEST_COMPLETIONS,
): GuestCompletionRecord[] {
  const safeCap = Math.max(0, Math.floor(cap));
  if (safeCap === 0) return [];
  return [...records].sort((a, b) => b.completedAt - a.completedAt).slice(0, safeCap);
}

function resolveCompletedAt(value: number | undefined): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  return Date.now();
}

/** Creates a local guest completion entry from a task snapshot before clearing `startedAt`. */
export function createGuestCompletionRecord(
  todo: Pick<Todo, 'id' | 'listId' | 'text' | 'startedAt' | 'durationMinutes'>,
  options: {
    completedAt?: number;
    timeZone?: string | null;
    id?: string;
    listId?: string;
  } = {},
): GuestCompletionRecord {
  const completedAt = resolveCompletedAt(options.completedAt);
  const startedAt = normalizeStartedAt(todo.startedAt, completedAt);
  return {
    id: options.id || crypto.randomUUID(),
    todoId: todo.id,
    listId: options.listId || todo.listId,
    taskText: todo.text,
    startedAt,
    completedAt,
    durationSeconds: computeCompletionDurationSeconds(startedAt, completedAt),
    estimatedMinutes: normalizeOptionalEstimateMinutes(todo.durationMinutes),
    timeZone: normalizeValidTimeZone(options.timeZone),
  };
}

/** Prepends new completion records and enforces the retention cap. */
export function appendGuestCompletions(
  existing: readonly GuestCompletionRecord[],
  added: readonly GuestCompletionRecord[],
  cap = MAX_GUEST_COMPLETIONS,
): GuestCompletionRecord[] {
  if (added.length === 0) return trimGuestCompletions(existing, cap);
  return trimGuestCompletions([...added, ...existing], cap);
}

/**
 * Sets `durationSeconds` on an untimed guest completion record (matching the
 * signed-in quick-pick duration rules: integer minutes between 1 and 720).
 */
export function updateGuestCompletionDurationMinutes(
  records: readonly GuestCompletionRecord[],
  completionId: string,
  durationMinutes: number,
): { records: GuestCompletionRecord[]; updated: boolean } {
  if (!isValidDurationMinutes(durationMinutes)) {
    return { records: [...records], updated: false };
  }
  const durationSeconds = Math.round(durationMinutes * 60);
  let updated = false;
  const next = records.map((record) => {
    if (record.id !== completionId || record.durationSeconds !== null) {
      return record;
    }
    updated = true;
    return { ...record, durationSeconds };
  });
  return { records: next, updated };
}

/** Removes local completion records belonging to any of the deleted task IDs. */
export function removeGuestCompletionsForTodos(
  records: readonly GuestCompletionRecord[],
  todoIds: Iterable<string>,
): GuestCompletionRecord[] {
  const deletedSet = new Set(todoIds);
  if (deletedSet.size === 0) return [...records];
  return records.filter((record) => !deletedSet.has(record.todoId));
}

/** Removes local completion records belonging to a deleted list ID. */
export function removeGuestCompletionsForList(
  records: readonly GuestCompletionRecord[],
  listId: string,
): GuestCompletionRecord[] {
  if (!listId) return [...records];
  return records.filter((record) => record.listId !== listId);
}

/** Removes local completion records belonging to any of the specified list or task IDs. */
export function removeGuestCompletionsForImport(
  records: readonly GuestCompletionRecord[],
  options: { listIds: Iterable<string>; todoIds?: Iterable<string> },
): GuestCompletionRecord[] {
  const listIdSet = new Set(options.listIds);
  const todoIdSet = new Set(options.todoIds ?? []);
  if (listIdSet.size === 0 && todoIdSet.size === 0) return [...records];
  return records.filter((record) => !listIdSet.has(record.listId) && !todoIdSet.has(record.todoId));
}

/** Updates `listId` on local completion records when tasks move to another list. */
export function moveGuestCompletionsToList(
  records: readonly GuestCompletionRecord[],
  todoIds: Iterable<string>,
  targetListId: string,
): GuestCompletionRecord[] {
  const movedSet = new Set(todoIds);
  if (movedSet.size === 0 || !targetListId) return [...records];
  return records.map((record) =>
    movedSet.has(record.todoId) ? { ...record, listId: targetListId } : record,
  );
}

/** Serializes guest completion records for localStorage, returning null when empty. */
export function serializeGuestCompletions(
  records: readonly GuestCompletionRecord[],
): string | null {
  return records.length > 0 ? JSON.stringify(records) : null;
}

function groupRecordsForTodos(
  records: readonly GuestCompletionRecord[],
  knownTodoIds: ReadonlySet<string>,
): Map<string, GuestCompletionRecord[]> {
  const grouped = new Map<string, GuestCompletionRecord[]>();
  for (const record of records) {
    if (!knownTodoIds.has(record.todoId)) continue;
    const bucket = grouped.get(record.todoId);
    if (bucket) bucket.push(record);
    else grouped.set(record.todoId, [record]);
  }
  return grouped;
}

/**
 * Computes `completionStatsByTodoId` client-side from local guest completions,
 * returning the exact same `TaskCompletionStats` shape as `buildListCompletionStats`.
 */
export function computeGuestCompletionStatsByTodoId(
  records: readonly GuestCompletionRecord[],
  todos: ReadonlyArray<Pick<Todo, 'id' | 'durationMinutes'>>,
): Record<string, TaskCompletionStats> {
  if (records.length === 0 || todos.length === 0) return {};

  const estimateByTodoId = new Map(todos.map((t) => [t.id, t.durationMinutes ?? null]));
  const grouped = groupRecordsForTodos(records, new Set(estimateByTodoId.keys()));
  const statsByTodoId: Record<string, TaskCompletionStats> = {};
  for (const [todoId, bucket] of grouped.entries()) {
    const durations = [...bucket]
      .sort((a, b) => b.completedAt - a.completedAt)
      .map((r) => r.durationSeconds);
    const summary = summarizeCompletionDurations(durations, estimateByTodoId.get(todoId) ?? null);
    statsByTodoId[todoId] = { ...summary, entries: [] };
  }
  return statsByTodoId;
}

function extractListTodoIds(todos: ReadonlyArray<{ id?: unknown }> | undefined): string[] {
  return Array.isArray(todos) ? todos.map((todo) => todo.id).filter(isNonEmptyString) : [];
}

function collectTodoIdsFromLists(
  lists: ReadonlyArray<{ id?: unknown; todos?: ReadonlyArray<{ id?: unknown }> }>,
  filterIds?: ReadonlySet<string>,
): string[] {
  const matchingLists = filterIds
    ? lists.filter((list) => typeof list.id === 'string' && filterIds.has(list.id))
    : lists;
  return matchingLists.flatMap((list) => extractListTodoIds(list.todos));
}

/** Selects stored guest completion records belonging to the given guest lists or their tasks. */
export function selectGuestCompletionsForLists(
  rawCompletions: string | null | undefined,
  lists: ReadonlyArray<{ id: string; todos?: ReadonlyArray<{ id?: unknown }> }>,
): GuestCompletionRecord[] {
  const listIdSet = new Set(lists.map((l) => l.id));
  if (listIdSet.size === 0) return [];
  const todoIdSet = new Set(collectTodoIdsFromLists(lists));
  return parseGuestCompletions(rawCompletions).filter(
    (record) => listIdSet.has(record.listId) || todoIdSet.has(record.todoId),
  );
}

/**
 * Removes guest completion records associated with confirmed imported list IDs
 * (and any tasks inside those lists) from the stored completions JSON.
 */
export function pruneImportedGuestCompletions(
  rawCompletions: string | null | undefined,
  lists: ReadonlyArray<{ id?: unknown; todos?: ReadonlyArray<{ id?: unknown }> }>,
  confirmedListIds: readonly string[],
): string | null | undefined {
  if (confirmedListIds.length === 0) return undefined;
  const confirmedSet = new Set(confirmedListIds);
  const confirmedTodoIds = collectTodoIdsFromLists(lists, confirmedSet);
  const current = parseGuestCompletions(rawCompletions);
  const remaining = removeGuestCompletionsForImport(current, {
    listIds: confirmedListIds,
    todoIds: confirmedTodoIds,
  });
  return serializeGuestCompletions(remaining);
}

/** Computes Lists / Tasks / Done counts matching `loader.server.ts`. */
export function computeUsageStatsFromLists(
  lists: ReadonlyArray<{ todos?: ReadonlyArray<{ completed?: boolean }> }>,
): UsageMetrics {
  const totalLists = lists.length;
  let totalTasks = 0;
  let completedTasks = 0;
  for (const list of lists) {
    const todos = Array.isArray(list.todos) ? list.todos : [];
    totalTasks += todos.length;
    for (const todo of todos) {
      if (todo.completed) completedTasks += 1;
    }
  }
  return { totalLists, totalTasks, completedTasks };
}
