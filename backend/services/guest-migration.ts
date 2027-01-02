/**
 * Helpers for moving a guest's browser-stored lists into their account.
 * Kept free of server-only imports so route code can use it.
 */
import { MAX_STAT_DURATION_SECONDS, isValidTimeZone } from '@synx/shared';
import { MAX_TASK_TEXT_LENGTH } from '@synx/shared/write-limits';

const MAX_TASK_ESTIMATE_MINUTES = 24 * 60;
const MAX_IMPORT_COMPLETIONS = 1000;
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;

/** The id fields of a guest task, as read from untrusted local storage JSON. */
export type GuestTodoIds = { id?: unknown; parentId?: unknown };

/** Validated guest completion record ready for D1 `task_completions` insertion. */
export interface PreparedGuestCompletion {
  id: string;
  opId: string;
  guestTodoId: string;
  todoId: string;
  listId: string;
  taskText: string;
  startedAt: number | null;
  completedAt: number;
  durationSeconds: number | null;
  estimatedMinutes: number | null;
  timeZone: string | null;
}

/**
 * Gives every task in one guest list a fresh id and points each subtask at its
 * parent's new id. A parentId that doesn't match a task in the same list (or
 * isn't a string) becomes null, so a migrated subtask can never link to a task
 * in another list. Returns one entry per input task, in the same order.
 */
export function remapGuestTodoIds(
  todos: readonly GuestTodoIds[],
  newId: () => string = () => crypto.randomUUID(),
): Array<{ id: string; parentId: string | null }> {
  const idMap = new Map<string, string>();
  for (const todo of todos) {
    if (typeof todo.id === 'string' && todo.id) {
      idMap.set(todo.id, newId());
    }
  }
  return todos.map((todo) => ({
    id: (typeof todo.id === 'string' && idMap.get(todo.id)) || newId(),
    parentId: typeof todo.parentId === 'string' ? (idMap.get(todo.parentId) ?? null) : null,
  }));
}

/**
 * Prepares guest todos for D1 migration: assigns fresh IDs, flattens any nested
 * grandchildren (depth > 1 or cycle), promotes open subtasks whose parent is completed
 * to top-level, and sorts top-level parents before subtasks so FK constraints succeed.
 */
export function prepareGuestMigrationTodos<T extends GuestTodoIds & { completed?: unknown }>(
  todos: readonly T[],
  newId: () => string = () => crypto.randomUUID(),
): Array<{ todo: T; id: string; parentId: string | null }> {
  const remapped = remapGuestTodoIds(todos, newId);
  const byId = new Map<string, { todo: T; id: string; parentId: string | null }>();
  const entries = todos.map((todo, index) => {
    const entry = {
      todo,
      id: remapped[index].id,
      parentId: remapped[index].parentId,
    };
    byId.set(entry.id, entry);
    return entry;
  });

  // Flatten nested/cyclic links and promote open subtasks under completed parents.
  const normalized = entries.map((entry) => {
    if (!entry.parentId) return entry;
    const parent = byId.get(entry.parentId);
    if (!parent || parent.id === entry.id || parent.parentId !== null) {
      return { ...entry, parentId: null };
    }
    if (parent.todo.completed && !entry.todo.completed) {
      return { ...entry, parentId: null };
    }
    return entry;
  });

  const parents = normalized.filter((e) => e.parentId === null);
  const subtasks = normalized.filter((e) => e.parentId !== null);
  return [...parents, ...subtasks];
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizePositiveTimestamp(value: unknown, maxMs: number): number | null {
  if (typeof value !== 'number') return null;
  if (!Number.isFinite(value)) return null;
  if (value <= 0) return null;
  const rounded = Math.round(value);
  return rounded <= maxMs ? rounded : null;
}

/** Normalizes a guest task's estimated duration (minutes), returning null if invalid. */
export function normalizeGuestEstimateMinutes(value: unknown): number | null {
  if (typeof value !== 'number') return null;
  if (!Number.isFinite(value)) return null;
  if (value <= 0) return null;
  const rounded = Math.round(value);
  return rounded >= 1 && rounded <= MAX_TASK_ESTIMATE_MINUTES ? rounded : null;
}

function normalizeBoundedDurationSeconds(value: unknown): number | null {
  if (typeof value !== 'number') return null;
  if (!Number.isFinite(value)) return null;
  if (value < 0) return null;
  if (value > MAX_STAT_DURATION_SECONDS) return null;
  return Math.round(value);
}

function normalizeCompletionTimeZone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return isValidTimeZone(value) ? value : null;
}

function normalizeCompletionTaskText(value: unknown, fallbackText: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return (trimmed || fallbackText).slice(0, MAX_TASK_TEXT_LENGTH);
}

function trimOptionalString(value: unknown, maxLen?: number): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return maxLen !== undefined ? trimmed.slice(0, maxLen) : trimmed;
}

interface CompletionNormalizationContext {
  userId: string;
  listId: string;
  todoIdMap: ReadonlyMap<string, string>;
  todoTextByGuestId?: ReadonlyMap<string, string>;
  maxTimestampMs: number;
  seenCompletionIds: Set<string>;
  seenTodoCompletedKeys: Set<string>;
  newId: () => string;
}

function normalizeSingleGuestCompletion(
  item: unknown,
  ctx: CompletionNormalizationContext,
): PreparedGuestCompletion | null {
  if (!isPlainRecord(item)) return null;
  const guestTodoId = trimOptionalString(item.todoId);
  const mappedTodoId = guestTodoId ? ctx.todoIdMap.get(guestTodoId) : undefined;
  if (!mappedTodoId) return null;

  const completedAt = normalizePositiveTimestamp(item.completedAt, ctx.maxTimestampMs);
  if (completedAt === null) return null;

  const rawCompletionId = trimOptionalString(item.id, 128);
  const dedupeKey = `${guestTodoId}:${completedAt}`;
  if (rawCompletionId && ctx.seenCompletionIds.has(rawCompletionId)) return null;
  if (ctx.seenTodoCompletedKeys.has(dedupeKey)) return null;

  if (rawCompletionId) ctx.seenCompletionIds.add(rawCompletionId);
  ctx.seenTodoCompletedKeys.add(dedupeKey);

  const fallbackText = ctx.todoTextByGuestId?.get(guestTodoId) ?? '';
  return {
    id: ctx.newId(),
    opId: `guest_import:${ctx.userId}:${rawCompletionId || dedupeKey}`,
    guestTodoId,
    todoId: mappedTodoId,
    listId: ctx.listId,
    taskText: normalizeCompletionTaskText(item.taskText, fallbackText),
    startedAt: normalizePositiveTimestamp(item.startedAt, completedAt),
    completedAt,
    durationSeconds: normalizeBoundedDurationSeconds(item.durationSeconds),
    estimatedMinutes: normalizeGuestEstimateMinutes(item.estimatedMinutes),
    timeZone: normalizeCompletionTimeZone(item.timeZone),
  };
}

/**
 * Normalizes a guest incomplete task's active `startedAt` epoch ms.
 * Returns null for completed tasks, invalid numbers, or timestamps in the future.
 */
export function normalizeGuestStartedAt(
  value: unknown,
  completed: boolean,
  nowMs: number = Date.now(),
): number | null {
  if (completed) return null;
  return normalizePositiveTimestamp(value, nowMs + MAX_FUTURE_SKEW_MS);
}

/**
 * Validates and remaps untrusted guest completion records onto freshly imported
 * server `todo_id`s, deduplicating by completion ID and `(todoId, completedAt)`.
 */
export function prepareGuestMigrationCompletions(input: {
  rawCompletions: unknown;
  userId: string;
  listId: string;
  todoIdMap: ReadonlyMap<string, string>;
  todoTextByGuestId?: ReadonlyMap<string, string>;
  nowMs?: number;
  newId?: () => string;
}): PreparedGuestCompletion[] {
  const { rawCompletions, userId, listId, todoIdMap, todoTextByGuestId } = input;
  if (!Array.isArray(rawCompletions) || todoIdMap.size === 0 || !userId) {
    return [];
  }
  const ctx: CompletionNormalizationContext = {
    userId,
    listId,
    todoIdMap,
    todoTextByGuestId,
    maxTimestampMs: (input.nowMs ?? Date.now()) + MAX_FUTURE_SKEW_MS,
    seenCompletionIds: new Set<string>(),
    seenTodoCompletedKeys: new Set<string>(),
    newId: input.newId ?? (() => crypto.randomUUID()),
  };
  const prepared: PreparedGuestCompletion[] = [];
  for (const item of rawCompletions) {
    if (prepared.length >= MAX_IMPORT_COMPLETIONS) break;
    const entry = normalizeSingleGuestCompletion(item, ctx);
    if (entry) prepared.push(entry);
  }
  return prepared;
}

/**
 * Resolves a non-colliding list title when importing guest lists into an
 * account that already has lists. Appends `" (Guest)"` (or `" (Guest 2)"`, ...)
 * only if an existing list matches case-insensitively after trimming.
 */
export function resolveImportedListTitle(
  rawTitle: string,
  existingTitles: Iterable<string>,
  maxLength = 80,
): string {
  const base = (rawTitle.trim() || 'My Tasks').slice(0, maxLength).trim() || 'My Tasks';
  const taken = new Set<string>();
  for (const title of existingTitles) {
    const clean = title.trim().toLowerCase();
    if (clean) taken.add(clean);
  }

  if (!taken.has(base.toLowerCase())) {
    return base;
  }

  for (let suffixIndex = 1; ; suffixIndex++) {
    const suffix = suffixIndex === 1 ? ' (Guest)' : ` (Guest ${suffixIndex})`;
    const allowedBaseLen = Math.max(1, maxLength - suffix.length);
    const trimmedBase = base.slice(0, allowedBaseLen).trimEnd() || base.slice(0, 1);
    const candidate = `${trimmedBase}${suffix}`.slice(0, maxLength);
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
}
