import {
  isRecurring,
  nextReminderAt,
  normalizeRecurrence,
  type CompletionExportRow,
  type CompletionSource,
  type PriorityLevel,
  type RecurrencePattern,
  type SetTodoCompletedBaseFields,
  type StartTodoBaseFields,
  type TaskCompletionEntry,
  type TaskCompletionStats,
  type TodoBaseFields,
  type UndoRepeatBaseFields,
} from '@synx/shared';
import { isGuestId } from './guest-access.server';
import { executeD1Reads, isRecordRow } from './d1-batch.server';

export const CLIENT_TIMESTAMP_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const MAX_STAT_DURATION_SECONDS = 12 * 60 * 60;
export const VOIDED_COMPLETIONS_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export interface Todo {
  id: string;
  listId: string;
  text: string;
  completed: boolean;
  createdAt: number;
  priority: 'low' | 'medium' | 'high' | 'none';
  reminderAt?: number;
  reminderSent?: boolean;
  /** Signed-in user ID who created/set the reminder (falls back to list owner when omitted). */
  reminderUserId?: string;
  parentId?: string;
  recurrence?: RecurrencePattern;
  recurrenceAnchorAt?: number;
  durationMinutes?: number;
  /** Epoch ms when the active timer was started (null/undefined when idle). */
  startedAt?: number;
  /** Signed-in user ID who started the active timer. */
  startedBy?: string;
  sortOrder?: number;
  /** Signed-in user who added the task (undefined for tasks added before this was recorded). */
  createdBy?: string;
  /** Collaborator delete request awaiting owner approval. */
  pendingDelete?: boolean;
  /** Caller's delete happens right away instead of becoming a delete request. */
  canDeleteDirectly?: boolean;
  rescheduled?: boolean;
  /** Monotonic per-task version for ordering and catch-up (starts at 1). */
  version?: number;
  /** Wishlist Mode (#489) optional gift metadata & viewer-scoped claim state. */
  itemUrl?: string | null;
  itemPrice?: string | null;
  itemImageUrl?: string | null;
  itemNotes?: string | null;
  isClaimed?: boolean;
  claimedByName?: string | null;
  claimedAt?: number | null;
  claimedByMe?: boolean;
}

export interface WishlistItemMetadataInput {
  itemUrl?: string | null;
  itemPrice?: string | null;
  itemImageUrl?: string | null;
  itemNotes?: string | null;
}

export interface TodoRow {
  id: string;
  list_id: string;
  text: string;
  completed: number | boolean | null;
  created_at: number;
  priority: string | null;
  reminder_at: number | null;
  reminder_sent: number | boolean | null;
  reminder_user_id?: string | null;
  parent_id: string | null;
  recurrence: string | null;
  recurrence_anchor_at?: number | null;
  duration_minutes: number | null;
  started_at?: number | null;
  started_by?: string | null;
  sort_order?: number | null;
  created_by?: string | null;
  version?: number | null;
  item_url?: string | null;
  item_price?: string | null;
  item_image_url?: string | null;
  item_notes?: string | null;
  claimed_at?: number | null;
  claimed_by_user_id?: string | null;
  claimed_by_name?: string | null;
  claimer_token_hash?: string | null;
}

function hasFieldType(row: Record<string, unknown>, key: string, type: string): boolean {
  return typeof row[key] === type;
}

export function isTodoRow(row: unknown): row is TodoRow {
  if (!isRecordRow(row)) return false;
  const completedType = typeof row.completed;
  return (
    hasFieldType(row, 'id', 'string') &&
    hasFieldType(row, 'list_id', 'string') &&
    hasFieldType(row, 'text', 'string') &&
    (row.completed === null || completedType === 'number' || completedType === 'boolean') &&
    hasFieldType(row, 'created_at', 'number')
  );
}

export interface CompletionSummary {
  id: string;
  durationSeconds: number | null;
}

/** Clamps a client-supplied timestamp to `[serverNow - 24h, serverNow]`. */
export function clampClientTimestamp(
  ts: number | undefined | null,
  serverNow: number = Date.now(),
): number {
  if (typeof ts !== 'number' || !Number.isFinite(ts)) {
    return serverNow;
  }
  const rounded = Math.round(ts);
  const minTs = serverNow - CLIENT_TIMESTAMP_MAX_AGE_MS;
  return Math.min(serverNow, Math.max(minTs, rounded));
}

export async function pruneVoidedTaskCompletions(
  db: D1Database,
  now: number = Date.now(),
): Promise<number> {
  const cutoff = now - VOIDED_COMPLETIONS_RETENTION_MS;
  const res = await db
    .prepare('DELETE FROM task_completions WHERE voided_at IS NOT NULL AND voided_at < ?')
    .bind(cutoff)
    .run();
  return Number((res as { meta?: { changes?: number } })?.meta?.changes) || 0;
}

interface TaskCompletionRow {
  id: string;
  todo_id: string;
  list_id: string;
  task_text: string;
  user_id: string;
  started_by: string | null;
  started_at: number | null;
  completed_at: number;
  duration_seconds: number | null;
  reminder_at: number | null;
  previous_reminder_sent: number | null;
  estimated_minutes: number | null;
  time_zone: string | null;
  source: string;
  op_id: string | null;
  voided_at: number | null;
}

/**
 * Resolves the `reminder_sent` flag when undoing a completion onto its prior `reminder_at`.
 * Preserves recorded `previousReminderSent` (0 or 1); if absent, treats already-elapsed
 * reminders (`<= now`) as already sent (1) so the cron never re-fires notifications.
 */
export function resolveRestoredReminderSent(
  reminderAt: number | null,
  previousReminderSent: number | null | undefined,
  now: number = Date.now(),
): number {
  if (previousReminderSent === 0 || previousReminderSent === 1) {
    return previousReminderSent;
  }
  if (reminderAt !== null && Number.isFinite(reminderAt) && reminderAt <= now) {
    return 1;
  }
  return 0;
}

/**
 * Sets `duration_seconds` on an untimed, non-voided completion entry belonging to `userId`.
 * Returns null when the row does not exist, belongs to someone else, is voided, or already has a duration.
 */
export async function setCompletionDuration(
  db: D1Database,
  completionId: string,
  userId: string,
  durationMinutes: number,
): Promise<{ id: string; todoId: string; listId: string; durationSeconds: number } | null> {
  const maxMinutes = MAX_STAT_DURATION_SECONDS / 60;
  if (
    typeof durationMinutes !== 'number' ||
    !Number.isInteger(durationMinutes) ||
    durationMinutes < 1 ||
    durationMinutes > maxMinutes
  ) {
    throw new Error(`Invalid durationMinutes: must be an integer between 1 and ${maxMinutes}`);
  }

  const row = await db
    .prepare(
      `SELECT id, todo_id, list_id, user_id, started_by, duration_seconds, voided_at
       FROM task_completions
       WHERE id = ?`,
    )
    .bind(completionId)
    .first<{
      id: string;
      todo_id: string;
      list_id: string;
      user_id: string;
      started_by: string | null;
      duration_seconds: number | null;
      voided_at: number | null;
    }>();

  if (!row || row.voided_at != null || row.duration_seconds != null) {
    return null;
  }
  if ((row.started_by || row.user_id) !== userId) {
    return null;
  }

  const durationSeconds = Math.round(durationMinutes * 60);
  const updateStmt = db
    .prepare(
      `UPDATE task_completions
       SET duration_seconds = ?
       WHERE id = ? AND voided_at IS NULL AND duration_seconds IS NULL`,
    )
    .bind(durationSeconds, completionId);
  const results = await runD1Batch(db, [
    updateStmt,
    prepareBumpListRevision(db, row.list_id, { onlyIfPreviousChanged: true }),
  ]);

  if (!hasStatementChanged(results[0])) {
    return null;
  }

  return {
    id: row.id,
    todoId: row.todo_id,
    listId: row.list_id,
    durationSeconds,
  };
}

/**
 * Updates or clears `duration_seconds` on a non-voided completion entry belonging to `userId`.
 * Used by the forgotten-timer guardrail (`PATCH /api/v1/completions/:id/duration`).
 */
export async function updateCompletionDuration(
  db: D1Database,
  completionId: string,
  userId: string,
  durationMinutes: number | null,
): Promise<{ id: string; todoId: string; listId: string; durationSeconds: number | null } | null> {
  const maxMinutes = MAX_STAT_DURATION_SECONDS / 60;
  if (
    durationMinutes !== null &&
    (typeof durationMinutes !== 'number' ||
      !Number.isInteger(durationMinutes) ||
      durationMinutes < 1 ||
      durationMinutes > maxMinutes)
  ) {
    throw new Error(
      `Invalid durationMinutes: must be an integer between 1 and ${maxMinutes} or null`,
    );
  }

  const row = await db
    .prepare(
      `SELECT id, todo_id, list_id, user_id, started_by, voided_at
       FROM task_completions
       WHERE id = ?`,
    )
    .bind(completionId)
    .first<{
      id: string;
      todo_id: string;
      list_id: string;
      user_id: string;
      started_by: string | null;
      voided_at: number | null;
    }>();

  if (!row || row.voided_at != null) {
    return null;
  }
  if ((row.started_by || row.user_id) !== userId) {
    return null;
  }

  const durationSeconds = durationMinutes !== null ? Math.round(durationMinutes * 60) : null;
  const updateStmt = db
    .prepare(
      `UPDATE task_completions
       SET duration_seconds = ?
       WHERE id = ? AND voided_at IS NULL`,
    )
    .bind(durationSeconds, completionId);
  const results = await runD1Batch(db, [
    updateStmt,
    prepareBumpListRevision(db, row.list_id, { onlyIfPreviousChanged: true }),
  ]);

  if (!hasStatementChanged(results[0])) {
    return null;
  }

  return {
    id: row.id,
    todoId: row.todo_id,
    listId: row.list_id,
    durationSeconds,
  };
}

/**
 * Loads non-voided completion rows attributed to `userId` (newest first) for CSV export.
 */
export async function getUserCompletionsForExport(
  db: D1Database,
  userId: string,
): Promise<CompletionExportRow[]> {
  const { results } = await db
    .prepare(
      `SELECT tc.id, tc.todo_id, tc.list_id, l.name AS list_name, tc.task_text,
              tc.started_at, tc.completed_at, tc.duration_seconds, tc.estimated_minutes,
              tc.time_zone, tc.source
       FROM task_completions tc
       LEFT JOIN lists l ON l.id = tc.list_id
       WHERE tc.voided_at IS NULL
         AND COALESCE(tc.started_by, tc.user_id) = ?
       ORDER BY tc.completed_at DESC`,
    )
    .bind(userId)
    .all<{
      id: string;
      todo_id: string;
      list_id: string;
      list_name: string | null;
      task_text: string;
      started_at: number | null;
      completed_at: number;
      duration_seconds: number | null;
      estimated_minutes: number | null;
      time_zone: string | null;
      source: string;
    }>();

  return (results || []).map((r) => ({
    id: r.id,
    todoId: r.todo_id,
    listId: r.list_id,
    listName: r.list_name ?? null,
    taskText: r.task_text,
    startedAt: r.started_at != null ? r.started_at : null,
    completedAt: r.completed_at,
    durationSeconds: r.duration_seconds != null ? r.duration_seconds : null,
    estimatedMinutes: r.estimated_minutes != null ? r.estimated_minutes : null,
    timeZone: r.time_zone ?? null,
    source: r.source || 'api',
  }));
}

/**
 * Summarizes completion timing stats from duration values ordered newest-first.
 * Null/missing values and outliers over 12 hours are omitted from duration metrics
 * while remaining counted in `count`.
 */
export function summarizeCompletionDurations(
  rawDurations: ReadonlyArray<number | null | undefined>,
  estimatedMinutes: number | null = null,
): Omit<TaskCompletionStats, 'entries'> {
  const timedDurations = rawDurations
    .map((d) => (d != null ? d : null))
    .filter(
      (d): d is number =>
        d !== null && Number.isFinite(d) && d >= 0 && d <= MAX_STAT_DURATION_SECONDS,
    );

  let averageSeconds: number | null = null;
  let medianSeconds: number | null = null;
  if (timedDurations.length > 0) {
    const sum = timedDurations.reduce((acc, val) => acc + val, 0);
    averageSeconds = Math.round(sum / timedDurations.length);

    const sorted = [...timedDurations].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    medianSeconds =
      sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  }

  return {
    count: rawDurations.length,
    timedCount: timedDurations.length,
    averageSeconds,
    medianSeconds,
    lastDurationSeconds: timedDurations.length > 0 ? timedDurations[0] : null,
    estimatedMinutes,
  };
}

export type ListCompletionStatsRow = {
  todo_id: string;
  duration_seconds: number | null;
  duration_minutes: number | null;
};

export function prepareListCompletionStats(
  db: D1Database,
  listId: string,
  callerUserId: string,
): D1PreparedStatement {
  return db
    .prepare(
      `SELECT tc.todo_id, tc.duration_seconds, t.duration_minutes
       FROM task_completions tc
       INNER JOIN todos t ON t.id = tc.todo_id AND t.list_id = tc.list_id
       WHERE tc.list_id = ?
         AND tc.voided_at IS NULL
         AND COALESCE(tc.started_by, tc.user_id) = ?
       ORDER BY tc.completed_at DESC`,
    )
    .bind(listId, callerUserId);
}

export function buildListCompletionStats(
  rows: readonly ListCompletionStatsRow[] | undefined,
): Record<string, TaskCompletionStats> {
  const grouped = new Map<
    string,
    { durations: Array<number | null>; estimatedMinutes: number | null }
  >();
  for (const row of rows || []) {
    let bucket = grouped.get(row.todo_id);
    if (!bucket) {
      bucket = {
        durations: [],
        estimatedMinutes: row.duration_minutes != null ? row.duration_minutes : null,
      };
      grouped.set(row.todo_id, bucket);
    }
    bucket.durations.push(row.duration_seconds != null ? row.duration_seconds : null);
  }

  const statsByTodoId: Record<string, TaskCompletionStats> = {};
  for (const [todoId, { durations, estimatedMinutes }] of grouped.entries()) {
    const summary = summarizeCompletionDurations(durations, estimatedMinutes);
    statsByTodoId[todoId] = {
      ...summary,
      entries: [],
    };
  }
  return statsByTodoId;
}

/**
 * Loads per-task completion timing summaries for every task in `listId`
 * scoped strictly to `callerUserId` (`COALESCE(started_by, user_id)`).
 */
export async function getListCompletionStats(
  db: D1Database,
  listId: string,
  callerUserId: string,
): Promise<Record<string, TaskCompletionStats>> {
  const { results } = await prepareListCompletionStats(
    db,
    listId,
    callerUserId,
  ).all<ListCompletionStatsRow>();
  return buildListCompletionStats(results);
}

/**
 * Loads a task's completion history and timing statistics attributed to `callerUserId`.
 * Entries longer than 12 hours are kept in `entries` / `count` but excluded from
 * averages, medians, and `lastDurationSeconds`.
 */
export async function getTodoCompletions(
  db: D1Database,
  todoId: string,
  listId: string,
  callerUserId: string,
  limit = 20,
): Promise<TaskCompletionStats> {
  const todoRow = await db
    .prepare('SELECT duration_minutes FROM todos WHERE id = ? AND list_id = ?')
    .bind(todoId, listId)
    .first<{ duration_minutes: number | null }>();
  if (!todoRow) {
    throw new Error(`Todo with id ${todoId} not found in this list`);
  }

  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit || 20)));
  const { results } = await db
    .prepare(
      `SELECT * FROM task_completions
       WHERE todo_id = ?
         AND list_id = ?
         AND voided_at IS NULL
         AND COALESCE(started_by, user_id) = ?
       ORDER BY completed_at DESC`,
    )
    .bind(todoId, listId, callerUserId)
    .all<TaskCompletionRow>();

  const rows = results || [];
  const summary = summarizeCompletionDurations(
    rows.map((r) => r.duration_seconds),
    todoRow.duration_minutes != null ? todoRow.duration_minutes : null,
  );
  const entries: TaskCompletionEntry[] = rows.slice(0, safeLimit).map((r) => ({
    id: r.id,
    todoId: r.todo_id,
    listId: r.list_id,
    taskText: r.task_text,
    userId: r.user_id,
    startedBy: r.started_by ?? null,
    startedAt: r.started_at != null ? r.started_at : null,
    completedAt: r.completed_at,
    durationSeconds: r.duration_seconds != null ? r.duration_seconds : null,
    estimatedMinutes: r.estimated_minutes != null ? r.estimated_minutes : null,
    timeZone: r.time_zone ?? null,
    source: toCompletionSource(r.source),
  }));

  return {
    ...summary,
    entries,
  };
}

export interface UserSettings {
  emailEnabled: boolean;
  smsEnabled: boolean;
  phoneNumber: string;
  phoneCarrier: string;
  discordWebhookUrl: string;
}

export interface PendingReminder {
  id: string;
  listId: string;
  listName?: string;
  text: string;
  reminderAt: number;
  userId: string;
  email?: string;
  emailEnabled?: boolean;
  smsEnabled?: boolean;
  phoneNumber?: string;
  phoneCarrier?: string;
  discordWebhookUrl?: string;
}

export class TodoNotFoundError extends Error {
  constructor(id?: string) {
    super(id ? `Todo with id ${id} not found in this list` : 'Todo not found');
    this.name = 'TodoNotFoundError';
  }
}

type StateFieldCheck = {
  field: string;
  sqlPredicate: string;
  sqlBindings: unknown[];
  matchesRow: (row: TodoRow) => boolean;
};

function buildStateBaseChecks(
  base?: {
    completed?: boolean;
    startedAt?: number | null;
    reminderAt?: number | null;
    recurrence?: RecurrencePattern | null;
    reminderSent?: boolean | null;
  },
  tableAlias = '',
): StateFieldCheck[] {
  if (!base) return [];
  const col = (name: string) => (tableAlias ? `${tableAlias}.${name}` : name);
  const checks: StateFieldCheck[] = [];

  if (base.completed !== undefined) {
    const expected = base.completed ? 1 : 0;
    checks.push({
      field: 'completed',
      sqlPredicate: `${col('completed')} = ?`,
      sqlBindings: [expected],
      matchesRow: (row) => (row.completed ? 1 : 0) === expected,
    });
  }

  if (Object.prototype.hasOwnProperty.call(base, 'startedAt') && base.startedAt !== undefined) {
    const expected = base.startedAt ?? null;
    checks.push({
      field: 'startedAt',
      sqlPredicate: `${col('started_at')} IS ?`,
      sqlBindings: [expected],
      matchesRow: (row) =>
        (row.started_at !== null && row.started_at !== undefined ? row.started_at : null) ===
        expected,
    });
  }

  if (Object.prototype.hasOwnProperty.call(base, 'reminderAt') && base.reminderAt !== undefined) {
    const expected = base.reminderAt ?? null;
    checks.push({
      field: 'reminderAt',
      sqlPredicate: `${col('reminder_at')} IS ?`,
      sqlBindings: [expected],
      matchesRow: (row) =>
        (row.reminder_at !== null && row.reminder_at !== undefined ? row.reminder_at : null) ===
        expected,
    });
  }

  if (Object.prototype.hasOwnProperty.call(base, 'recurrence') && base.recurrence !== undefined) {
    const expected = normalizeRecurrence(base.recurrence ?? 'none') ?? 'none';
    checks.push({
      field: 'recurrence',
      sqlPredicate: `COALESCE(${col('recurrence')}, 'none') IS ?`,
      sqlBindings: [expected],
      matchesRow: (row) => (normalizeRecurrence(row.recurrence || 'none') ?? 'none') === expected,
    });
  }

  if (
    Object.prototype.hasOwnProperty.call(base, 'reminderSent') &&
    base.reminderSent !== undefined
  ) {
    const expected = base.reminderSent ? 1 : 0;
    checks.push({
      field: 'reminderSent',
      sqlPredicate: `COALESCE(${col('reminder_sent')}, 0) = ?`,
      sqlBindings: [expected],
      matchesRow: (row) => (row.reminder_sent ? 1 : 0) === expected,
    });
  }

  return checks;
}

export const ALL_EDITABLE_TODO_FIELDS = [
  'text',
  'priority',
  'reminderAt',
  'recurrence',
  'durationMinutes',
] as const;

export class VersionConflictError extends Error {
  readonly code = 'version_conflict' as const;
  readonly currentTodo: Todo;
  readonly conflictingFields: string[];

  constructor(currentTodo: Todo, conflictingFields?: string[], message?: string) {
    super(message ?? 'Task was updated on another device');
    this.name = 'VersionConflictError';
    this.currentTodo = currentTodo;
    this.conflictingFields =
      conflictingFields && conflictingFields.length > 0
        ? conflictingFields
        : [...ALL_EDITABLE_TODO_FIELDS];
  }
}

const VALID_COMPLETION_SOURCES: ReadonlyMap<string, CompletionSource> = new Map<
  string,
  CompletionSource
>([
  ['app', 'app'],
  ['widget', 'widget'],
  ['web', 'web'],
  ['api', 'api'],
]);

const VALID_PRIORITY_LEVELS: ReadonlyMap<string, PriorityLevel> = new Map<string, PriorityLevel>([
  ['low', 'low'],
  ['medium', 'medium'],
  ['high', 'high'],
  ['none', 'none'],
]);

function toCompletionSource(raw: string | null | undefined): CompletionSource {
  return (raw && VALID_COMPLETION_SOURCES.get(raw)) || 'api';
}

function toPriorityLevel(raw: string | null | undefined): PriorityLevel {
  return (raw && VALID_PRIORITY_LEVELS.get(raw)) || 'none';
}

export function assertD1Success(result: unknown): void {
  if (result && typeof result === 'object' && 'success' in result && result.success === false) {
    throw new Error('D1 write operation failed');
  }
}

export function getStatementChanges(result: unknown): number {
  if (!result || typeof result !== 'object') return 0;
  const changes = (result as { meta?: { changes?: number } }).meta?.changes;
  return typeof changes === 'number' && Number.isFinite(changes) ? changes : 0;
}

export function hasStatementChanged(result: unknown): boolean {
  return getStatementChanges(result) > 0;
}

export async function runD1Batch(
  db: D1Database,
  statements: D1PreparedStatement[],
): Promise<Array<{ meta?: { changes?: number }; results?: Array<Record<string, unknown>> }>> {
  if (statements.length === 0) return [];
  const results = await db.batch<Record<string, unknown>>(statements);
  for (const r of results) {
    assertD1Success(r);
  }
  return results;
}

/**
 * Prepares a list revision increment statement inside a `db.batch`.
 * Note: SQLite `changes()` only reflects the immediately preceding statement in the
 * batch, so `{ onlyIfPreviousChanged: true }` must only be placed directly after
 * the single guarded write statement. Multi-statement batches (such as `reorder`)
 * should pre-filter no-ops and append an unconditional bump in the same batch.
 */
export function prepareBumpListRevision(
  db: D1Database,
  listId: string,
  options: { onlyIfPreviousChanged?: boolean; returning?: boolean } = {},
): D1PreparedStatement {
  const where = options.onlyIfPreviousChanged ? 'WHERE id = ? AND changes() > 0' : 'WHERE id = ?';
  const returning = options.returning ? ' RETURNING revision' : '';
  return db.prepare(`UPDATE lists SET revision = revision + 1 ${where}${returning}`).bind(listId);
}

export class CompletionAttributionError extends Error {
  constructor(message = 'Only the list owner or the user who completed this task can undo it.') {
    super(message);
    this.name = 'CompletionAttributionError';
  }
}

export class OpenSubtasksError extends Error {
  readonly code = 'open_subtasks' as const;
  readonly openSubtaskCount: number;
  readonly pendingDeleteCount: number;

  constructor(openSubtaskCount: number, pendingDeleteCount = 0) {
    super(
      openSubtaskCount === 1
        ? 'This task has 1 open subtask. Complete or promote subtasks first.'
        : `This task has ${openSubtaskCount} open subtasks. Complete or promote subtasks first.`,
    );
    this.name = 'OpenSubtasksError';
    this.openSubtaskCount = openSubtaskCount;
    this.pendingDeleteCount = Math.max(0, Math.min(openSubtaskCount, pendingDeleteCount));
  }
}

export type InvalidSubtaskParentReason = 'parent_not_found' | 'parent_completed' | 'nested_subtask';

export class InvalidSubtaskParentError extends Error {
  readonly reason: InvalidSubtaskParentReason;
  readonly statusCode: number;

  constructor(reason: InvalidSubtaskParentReason, message?: string) {
    const defaultMessage =
      reason === 'parent_not_found'
        ? 'Parent task not found'
        : reason === 'parent_completed'
          ? 'Cannot add or reopen subtasks under a completed parent task. Reopen the parent task first.'
          : 'Nested subtasks are not allowed.';
    super(message ?? defaultMessage);
    this.name = 'InvalidSubtaskParentError';
    this.reason = reason;
    this.statusCode = reason === 'parent_completed' ? 409 : 400;
  }
}

export class InvalidReorderTaskIdsError extends Error {
  constructor(message = 'Invalid reorder task IDs') {
    super(message);
    this.name = 'InvalidReorderTaskIdsError';
  }
}

/** Ensures a new subtask attaches only to an open, top-level task in the same list. */
export async function validateSubtaskParent(
  db: D1Database,
  listId: string,
  parentId: string,
): Promise<void> {
  const parent = await db
    .prepare('SELECT completed, parent_id FROM todos WHERE id = ? AND list_id = ?')
    .bind(parentId, listId)
    .first<{ completed: number | boolean; parent_id: string | null }>();
  if (!parent) {
    throw new InvalidSubtaskParentError('parent_not_found');
  }
  if (parent.parent_id) {
    throw new InvalidSubtaskParentError('nested_subtask');
  }
  if (parent.completed) {
    throw new InvalidSubtaskParentError('parent_completed');
  }
}

/**
 * Builds D1 statements that promote any open subtasks whose completed parent is
 * about to be deleted by Clear Completed, so CASCADE DELETE never removes them.
 */
export async function buildPromoteOrphanedSubtasksStatements(
  db: D1Database,
  listId: string,
  deletedParentIds?: readonly string[],
): Promise<D1PreparedStatement[]> {
  let orphanRows: Array<{ id: string }>;
  if (deletedParentIds) {
    if (deletedParentIds.length === 0) return [];
    const deletedSet = new Set(deletedParentIds);
    const { results } = await db
      .prepare(
        `SELECT id, parent_id FROM todos
         WHERE list_id = ? AND completed = 0 AND parent_id IS NOT NULL
         ORDER BY CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END ASC, sort_order ASC, created_at DESC`,
      )
      .bind(listId)
      .all<{ id: string; parent_id: string | null }>();
    orphanRows = (results || []).filter((r) => r.parent_id && deletedSet.has(r.parent_id));
  } else {
    const { results } = await db
      .prepare(
        `SELECT id FROM todos
         WHERE list_id = ? AND completed = 0
           AND parent_id IN (SELECT id FROM todos WHERE list_id = ? AND completed = 1)
         ORDER BY CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END ASC, sort_order ASC, created_at DESC`,
      )
      .bind(listId, listId)
      .all<{ id: string }>();
    orphanRows = results || [];
  }
  if (orphanRows.length === 0) return [];
  const minTopRow = await db
    .prepare(
      'SELECT MIN(sort_order) AS min_order FROM todos WHERE list_id = ? AND parent_id IS NULL',
    )
    .bind(listId)
    .first<{ min_order: number | null }>();
  const firstOrder =
    minTopRow?.min_order !== null && minTopRow?.min_order !== undefined
      ? minTopRow.min_order - orphanRows.length
      : 0;
  return orphanRows.map((row, index) =>
    db
      .prepare(
        'UPDATE todos SET parent_id = NULL, sort_order = ?, version = COALESCE(version, 1) + 1 WHERE id = ? AND list_id = ?',
      )
      .bind(firstOrder + index, row.id, listId),
  );
}

export class TodoManager {
  private db: D1Database;
  private listId: string;

  constructor(db: D1Database, listId: string, _expirationTtl?: number) {
    this.db = db;
    this.listId = listId;
  }

  private assertRunSucceeded(result: unknown): void {
    assertD1Success(result);
  }

  private async runBatch(
    statements: D1PreparedStatement[],
  ): Promise<Array<{ meta?: { changes?: number }; results?: Array<Record<string, unknown>> }>> {
    return runD1Batch(this.db, statements);
  }

  /**
   * Helper to map DB row to Todo object
   */
  private mapRow(t: TodoRow): Todo {
    return {
      id: t.id,
      listId: t.list_id || this.listId,
      text: t.text,
      completed: Boolean(t.completed),
      createdAt: t.created_at,
      priority: toPriorityLevel(t.priority),
      reminderAt: t.reminder_at ? t.reminder_at : undefined,
      reminderSent: t.reminder_sent !== null ? Boolean(t.reminder_sent) : undefined,
      reminderUserId: t.reminder_user_id || undefined,
      parentId: t.parent_id || undefined,
      recurrence: normalizeRecurrence(t.recurrence || 'none') ?? 'none',
      recurrenceAnchorAt: t.recurrence_anchor_at != null ? t.recurrence_anchor_at : undefined,
      durationMinutes:
        t.duration_minutes !== null && t.duration_minutes !== undefined
          ? t.duration_minutes
          : undefined,
      startedAt: t.started_at !== null && t.started_at !== undefined ? t.started_at : undefined,
      startedBy: t.started_by || undefined,
      sortOrder: t.sort_order !== null && t.sort_order !== undefined ? t.sort_order : undefined,
      createdBy: t.created_by || undefined,
      version: t.version ?? 1,
      itemUrl: t.item_url ?? null,
      itemPrice: t.item_price ?? null,
      itemImageUrl: t.item_image_url ?? null,
      itemNotes: t.item_notes ?? null,
      // Fail-closed: claim state is always stripped here; viewer-aware endpoints
      // explicitly project claim state via `projectTodoClaimState`.
      isClaimed: false,
      claimedByName: null,
      claimedAt: null,
      claimedByMe: false,
    };
  }

  /**
   * Starts a running timer for a task. If a timer is already running and matches
   * any supplied `baseFields`, keeps the earlier `started_at` / `started_by` unchanged.
   * Rejects with `VersionConflictError` only when checked base fields (`startedAt`,
   * `reminderAt`) changed on another device.
   */
  async startTodo(
    id: string,
    userId: string,
    startedAt?: number,
    options: { baseFields?: StartTodoBaseFields; expectedReminderAt?: number | null } = {},
  ): Promise<Todo> {
    const reminderFromBase =
      options.baseFields && Object.prototype.hasOwnProperty.call(options.baseFields, 'reminderAt')
        ? options.baseFields.reminderAt
        : undefined;
    const effectiveReminderAt =
      reminderFromBase !== undefined ? reminderFromBase : options.expectedReminderAt;
    const checks = buildStateBaseChecks({
      ...(options.baseFields ?? {}),
      ...(effectiveReminderAt !== undefined ? { reminderAt: effectiveReminderAt } : {}),
    });

    const todo = await this.db
      .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
      .bind(id, this.listId)
      .first<TodoRow>();
    if (!todo) {
      throw new TodoNotFoundError(id);
    }
    const preConflicts = checks.filter((c) => !c.matchesRow(todo)).map((c) => c.field);
    if (preConflicts.length > 0) {
      throw new VersionConflictError(this.mapRow(todo), preConflicts);
    }
    if (todo.started_at !== null && todo.started_at !== undefined) {
      return this.mapRow(todo);
    }
    const isRepeating = Boolean(todo.recurrence && todo.recurrence !== 'none');
    if (Boolean(todo.completed) && !isRepeating) {
      return this.mapRow(todo);
    }

    const effectiveStartedAt = clampClientTimestamp(startedAt, Date.now());
    const extraPredicates = checks.map((c) => c.sqlPredicate);
    const extraBindings = checks.flatMap((c) => c.sqlBindings);
    const sql = `UPDATE todos SET started_at = ?, started_by = ?, version = COALESCE(version, 1) + 1 WHERE id = ? AND list_id = ? AND started_at IS NULL AND (completed = 0 OR (recurrence IS NOT NULL AND recurrence != 'none'))${
      extraPredicates.length > 0 ? ` AND ${extraPredicates.join(' AND ')}` : ''
    }`;
    const results = await this.runBatch([
      this.db.prepare(sql).bind(effectiveStartedAt, userId, id, this.listId, ...extraBindings),
      prepareBumpListRevision(this.db, this.listId, { onlyIfPreviousChanged: true }),
    ]);
    if (!hasStatementChanged(results[0])) {
      const current = await this.db
        .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
        .bind(id, this.listId)
        .first<TodoRow>();
      if (!current) {
        throw new TodoNotFoundError(id);
      }
      const conflicts = checks.filter((c) => !c.matchesRow(current)).map((c) => c.field);
      if (conflicts.length > 0) {
        throw new VersionConflictError(this.mapRow(current), conflicts);
      }
      if (checks.some((c) => c.field === 'startedAt') && current.started_at != null) {
        throw new VersionConflictError(this.mapRow(current), ['startedAt']);
      }
      return this.mapRow(current);
    }

    const updated = await this.db
      .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
      .bind(id, this.listId)
      .first<TodoRow>();
    if (!updated) {
      throw new TodoNotFoundError(id);
    }
    return this.mapRow(updated);
  }

  /**
   * Clears a running task timer without completing the task.
   * Checks `baseStartedAt` (and optional `expectedReminderAt`) atomically in `WHERE`.
   * Returns 200 no-op when already idle (matching `startTodo` when already running).
   */
  async cancelStartTodo(
    id: string,
    options: { baseStartedAt?: number | null; expectedReminderAt?: number | null } = {},
  ): Promise<Todo> {
    const reminderChecks = buildStateBaseChecks(
      options.expectedReminderAt !== undefined
        ? { reminderAt: options.expectedReminderAt }
        : undefined,
    );
    const checks = buildStateBaseChecks({
      ...(Object.prototype.hasOwnProperty.call(options, 'baseStartedAt') &&
      options.baseStartedAt !== undefined
        ? { startedAt: options.baseStartedAt }
        : {}),
      ...(options.expectedReminderAt !== undefined
        ? { reminderAt: options.expectedReminderAt }
        : {}),
    });

    const todo = await this.db
      .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
      .bind(id, this.listId)
      .first<TodoRow>();
    if (!todo) {
      throw new TodoNotFoundError(id);
    }
    const reminderConflicts = reminderChecks.filter((c) => !c.matchesRow(todo)).map((c) => c.field);
    if (reminderConflicts.length > 0) {
      throw new VersionConflictError(this.mapRow(todo), reminderConflicts);
    }
    if (todo.started_at === null || todo.started_at === undefined) {
      return this.mapRow(todo);
    }
    const preConflicts = checks.filter((c) => !c.matchesRow(todo)).map((c) => c.field);
    if (preConflicts.length > 0) {
      throw new VersionConflictError(this.mapRow(todo), preConflicts);
    }

    const extraPredicates = checks.map((c) => c.sqlPredicate);
    const extraBindings = checks.flatMap((c) => c.sqlBindings);
    const sql = `UPDATE todos SET started_at = NULL, started_by = NULL, version = COALESCE(version, 1) + 1 WHERE id = ? AND list_id = ? AND started_at IS NOT NULL${
      extraPredicates.length > 0 ? ` AND ${extraPredicates.join(' AND ')}` : ''
    }`;
    const results = await this.runBatch([
      this.db.prepare(sql).bind(id, this.listId, ...extraBindings),
      prepareBumpListRevision(this.db, this.listId, { onlyIfPreviousChanged: true }),
    ]);
    if (!hasStatementChanged(results[0])) {
      const current = await this.db
        .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
        .bind(id, this.listId)
        .first<TodoRow>();
      if (!current) {
        throw new TodoNotFoundError(id);
      }
      const remConflictsAfter = reminderChecks
        .filter((c) => !c.matchesRow(current))
        .map((c) => c.field);
      if (remConflictsAfter.length > 0) {
        throw new VersionConflictError(this.mapRow(current), remConflictsAfter);
      }
      if (current.started_at === null || current.started_at === undefined) {
        return this.mapRow(current);
      }
      const conflicts = checks.filter((c) => !c.matchesRow(current)).map((c) => c.field);
      if (conflicts.length > 0) {
        throw new VersionConflictError(this.mapRow(current), conflicts);
      }
      return this.mapRow(current);
    }

    const updated = await this.db
      .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
      .bind(id, this.listId)
      .first<TodoRow>();
    if (!updated) {
      throw new TodoNotFoundError(id);
    }
    return this.mapRow(updated);
  }

  /**
   * Retrieves all todos from storage
   * @returns Promise containing an array of Todo items, sorted by custom order then creation date (newest first)
   */
  async list(): Promise<Todo[]> {
    const { results } = await this.db
      .prepare(
        'SELECT * FROM todos WHERE list_id = ? ORDER BY CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END ASC, sort_order ASC, created_at DESC',
      )
      .bind(this.listId)
      .all<TodoRow>();
    return results.map((t) => this.mapRow(t));
  }

  /**
   * Prepares a SELECT statement for raw D1 todo rows on a list.
   * When `authorize` is supplied, gates rows in SQL so unauthorized callers
   * never scan `todos`.
   */
  static prepareListRows(
    db: D1Database,
    listId: string,
    authorize?: { mode: 'user'; userId: string } | { mode: 'public_wishlist' },
  ): D1PreparedStatement {
    if (authorize?.mode === 'user') {
      return db
        .prepare(
          `SELECT * FROM todos
           WHERE list_id = ?
             AND EXISTS (
               SELECT 1 FROM lists
               WHERE id = ?
                 AND (owner_id = ? OR share_mode IN ('public_read', 'public_edit'))
             )
           ORDER BY CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END ASC, sort_order ASC, created_at DESC`,
        )
        .bind(listId, listId, authorize.userId);
    }
    if (authorize?.mode === 'public_wishlist') {
      return db
        .prepare(
          `SELECT * FROM todos
           WHERE list_id = ?
             AND EXISTS (
               SELECT 1 FROM lists
               WHERE id = ?
                 AND COALESCE(is_wishlist, 0) != 0
                 AND share_mode IN ('public_read', 'public_edit')
             )
           ORDER BY CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END ASC, sort_order ASC, created_at DESC`,
        )
        .bind(listId, listId);
    }
    return db
      .prepare(
        'SELECT * FROM todos WHERE list_id = ? ORDER BY CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END ASC, sort_order ASC, created_at DESC',
      )
      .bind(listId);
  }

  /**
   * Retrieves raw D1 todo rows for this list (used internally when applying
   * viewer-scoped projections such as Wishlist Mode claim state).
   */
  async listRows(): Promise<TodoRow[]> {
    const { results } = await TodoManager.prepareListRows(this.db, this.listId).all<TodoRow>();
    return results || [];
  }

  /**
   * Prepares chunked SELECT statements for raw D1 todo rows across multiple lists.
   */
  static prepareListRowsForLists(
    db: D1Database,
    listIds: readonly string[],
  ): D1PreparedStatement[] {
    const stmts: D1PreparedStatement[] = [];
    if (listIds.length === 0) return stmts;
    const CHUNK_SIZE = 90;
    for (let i = 0; i < listIds.length; i += CHUNK_SIZE) {
      const chunk = listIds.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(', ');
      stmts.push(
        db
          .prepare(
            `SELECT * FROM todos WHERE list_id IN (${placeholders}) ORDER BY CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END ASC, sort_order ASC, created_at DESC`,
          )
          .bind(...chunk),
      );
    }
    return stmts;
  }

  /**
   * Retrieves raw D1 todo rows across multiple lists in batched `IN (...)` queries.
   */
  static async listRowsForLists(db: D1Database, listIds: readonly string[]): Promise<TodoRow[]> {
    return executeD1Reads<TodoRow>(db, TodoManager.prepareListRowsForLists(db, listIds));
  }

  /** Map a raw D1 TodoRow into a fail-closed Todo object (claim state stripped). */
  mapRawRow(t: TodoRow): Todo {
    return this.mapRow(t);
  }

  /**
   * Retrieves todos across multiple lists in batched `IN (...)` queries (chunked at 90 IDs).
   */
  static async listForLists(db: D1Database, listIds: readonly string[]): Promise<Todo[]> {
    const rows = await TodoManager.listRowsForLists(db, listIds);
    if (rows.length === 0) return [];
    const mapper = new TodoManager(db, '');
    return rows.map((row) => mapper.mapRow(row));
  }

  /**
   * Creates a new todo item and returns both the item and the updated list revision
   * bumped atomically inside the same `db.batch`.
   */
  async createWithRevision(
    text: string,
    priority: 'low' | 'medium' | 'high' | 'none' = 'none',
    reminderAt?: number | null,
    parentId?: string,
    recurrence: RecurrencePattern = 'none',
    durationMinutes: number | null = null,
    reminderUserId?: string | null,
    createdBy?: string | null,
    wishlistFields?: WishlistItemMetadataInput,
    options?: { id?: string },
  ): Promise<{ todo: Todo; listRevision: number }> {
    const normalizedRecurrence = normalizeRecurrence(recurrence);
    if (!normalizedRecurrence) {
      throw new Error(`Invalid recurrence pattern: ${recurrence}`);
    }
    if (parentId) {
      await validateSubtaskParent(this.db, this.listId, parentId);
    }
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const id = options?.id && UUID_RE.test(options.id) ? options.id : crypto.randomUUID();
    const createdAt = Date.now();
    const effectiveReminderUserId = reminderAt ? (reminderUserId ?? null) : null;
    const recurrenceAnchorAt =
      isRecurring(normalizedRecurrence) && reminderAt != null ? reminderAt : null;
    const minOrderRow = await this.db
      .prepare(
        parentId
          ? 'SELECT MIN(sort_order) AS min_order FROM todos WHERE list_id = ? AND parent_id = ?'
          : 'SELECT MIN(sort_order) AS min_order FROM todos WHERE list_id = ? AND parent_id IS NULL',
      )
      .bind(...(parentId ? [this.listId, parentId] : [this.listId]))
      .first<{ min_order: number | null }>();
    const sortOrder =
      minOrderRow?.min_order !== null && minOrderRow?.min_order !== undefined
        ? minOrderRow.min_order - 1
        : 0;

    const itemUrl = wishlistFields?.itemUrl ?? null;
    const itemPrice = wishlistFields?.itemPrice ?? null;
    const itemImageUrl = wishlistFields?.itemImageUrl ?? null;
    const itemNotes = wishlistFields?.itemNotes ?? null;

    const insertStmt = this.db
      .prepare(
        'INSERT INTO todos (id, list_id, text, completed, created_at, updated_at, priority, reminder_at, reminder_sent, reminder_user_id, parent_id, recurrence, recurrence_anchor_at, duration_minutes, created_by, sort_order, item_url, item_price, item_image_url, item_notes, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)',
      )
      .bind(
        id,
        this.listId,
        text,
        0,
        createdAt,
        createdAt,
        priority === 'none' ? null : priority,
        reminderAt ?? null,
        reminderAt ? 0 : null,
        effectiveReminderUserId,
        parentId ?? null,
        normalizedRecurrence,
        recurrenceAnchorAt,
        durationMinutes,
        createdBy ?? null,
        sortOrder,
        itemUrl,
        itemPrice,
        itemImageUrl,
        itemNotes,
      );
    const bumpStmt = prepareBumpListRevision(this.db, this.listId, {
      onlyIfPreviousChanged: true,
      returning: true,
    });
    const results = await this.runBatch([insertStmt, bumpStmt]);
    const returnedRevision = results[1]?.results?.[0]?.revision;
    let listRevision: number;
    if (returnedRevision !== null && returnedRevision !== undefined) {
      listRevision = Number(returnedRevision);
    } else {
      const revRow = await this.db
        .prepare('SELECT revision FROM lists WHERE id = ?')
        .bind(this.listId)
        .first<{ revision: number | null }>();
      listRevision = revRow?.revision ?? 0;
    }

    return {
      todo: {
        id,
        listId: this.listId,
        text,
        completed: false,
        createdAt,
        priority,
        reminderAt: reminderAt || undefined,
        reminderSent: reminderAt ? false : undefined,
        reminderUserId: effectiveReminderUserId || undefined,
        parentId,
        recurrence: normalizedRecurrence,
        recurrenceAnchorAt: recurrenceAnchorAt ?? undefined,
        durationMinutes:
          durationMinutes !== null && durationMinutes !== undefined ? durationMinutes : undefined,
        sortOrder,
        createdBy: createdBy || undefined,
        version: 1,
        itemUrl,
        itemPrice,
        itemImageUrl,
        itemNotes,
        isClaimed: false,
        claimedByName: null,
        claimedAt: null,
        claimedByMe: false,
      },
      listRevision,
    };
  }

  /**
   * Creates a new todo item
   * @param text - The text content of the todo item
   * @param priority - The priority level of the todo item (defaults to "none")
   * @param reminderAt - Optional reminder timestamp (in ms)
   * @param parentId - Optional parent todo ID for subtasks
   * @param recurrence - Optional recurrence setting (defaults to "none")
   * @param durationMinutes - Optional estimated duration in minutes (defaults to null)
   * @param reminderUserId - Optional user ID who owns the reminder notification
   * @param createdBy - Signed-in user ID who added the task (null when unknown)
   * @returns Promise containing the newly created Todo item
   */
  async create(
    text: string,
    priority: 'low' | 'medium' | 'high' | 'none' = 'none',
    reminderAt?: number | null,
    parentId?: string,
    recurrence: RecurrencePattern = 'none',
    durationMinutes: number | null = null,
    reminderUserId?: string | null,
    createdBy?: string | null,
    wishlistFields?: WishlistItemMetadataInput,
  ): Promise<Todo> {
    const { todo } = await this.createWithRevision(
      text,
      priority,
      reminderAt,
      parentId,
      recurrence,
      durationMinutes,
      reminderUserId,
      createdBy,
      wishlistFields,
    );
    return todo;
  }

  private prepareCompletionInsert(params: {
    todo: TodoRow;
    userId: string;
    completedAt: number;
    timeZone?: string;
    source: CompletionSource;
    opId: string | null;
    onlyWhenTodoGate?: {
      id: string;
      expectedCompleted?: 0 | 1;
      expectedReminderAt?: number | null;
      baseChecks?: readonly StateFieldCheck[];
    };
    requireTodoExists?: {
      id: string;
      expectedCompleted?: 0 | 1;
    };
  }): { stmt: D1PreparedStatement; summary: CompletionSummary } {
    const completionId = crypto.randomUUID();
    const startedAt =
      params.todo.started_at !== null && params.todo.started_at !== undefined
        ? params.todo.started_at
        : null;
    const startedBy = startedAt !== null ? params.todo.started_by || params.userId : null;
    const durationSeconds =
      startedAt !== null ? Math.max(0, Math.round((params.completedAt - startedAt) / 1000)) : null;
    const prevReminderAt =
      params.todo.reminder_at !== null && params.todo.reminder_at !== undefined
        ? params.todo.reminder_at
        : null;
    const prevReminderSent =
      params.todo.reminder_sent !== null && params.todo.reminder_sent !== undefined
        ? Number(params.todo.reminder_sent)
        : null;
    const prevRecurrenceAnchorAt =
      params.todo.recurrence_anchor_at !== null && params.todo.recurrence_anchor_at !== undefined
        ? params.todo.recurrence_anchor_at
        : null;
    const estimatedMinutes =
      params.todo.duration_minutes !== null && params.todo.duration_minutes !== undefined
        ? params.todo.duration_minutes
        : null;

    const baseBindings = [
      completionId,
      params.todo.id,
      this.listId,
      params.todo.text,
      params.userId,
      startedBy,
      startedAt,
      params.completedAt,
      durationSeconds,
      prevReminderAt,
      prevReminderSent,
      prevRecurrenceAnchorAt,
      estimatedMinutes,
      params.timeZone ?? null,
      params.source,
      params.opId,
    ];

    const whereConditions: string[] = [];
    const whereBindings: unknown[] = [];
    if (params.requireTodoExists !== undefined) {
      const targetPredicates = ['id = ?', 'list_id = ?'];
      whereBindings.push(params.requireTodoExists.id, this.listId);
      if (params.requireTodoExists.expectedCompleted !== undefined) {
        targetPredicates.push('completed = ?');
        whereBindings.push(params.requireTodoExists.expectedCompleted);
      }
      whereConditions.push(`EXISTS (SELECT 1 FROM todos WHERE ${targetPredicates.join(' AND ')})`);
    }
    if (params.onlyWhenTodoGate !== undefined) {
      const gatePredicates = ['id = ?', 'list_id = ?'];
      whereBindings.push(params.onlyWhenTodoGate.id, this.listId);
      if (params.onlyWhenTodoGate.expectedCompleted !== undefined) {
        gatePredicates.push('completed = ?');
        whereBindings.push(params.onlyWhenTodoGate.expectedCompleted);
      }
      if (params.onlyWhenTodoGate.expectedReminderAt !== undefined) {
        gatePredicates.push('reminder_at IS ?');
        whereBindings.push(params.onlyWhenTodoGate.expectedReminderAt);
      }
      if (params.onlyWhenTodoGate.baseChecks) {
        for (const c of params.onlyWhenTodoGate.baseChecks) {
          gatePredicates.push(c.sqlPredicate);
          whereBindings.push(...c.sqlBindings);
        }
      }
      whereConditions.push(`EXISTS (SELECT 1 FROM todos WHERE ${gatePredicates.join(' AND ')})`);
    }

    const stmt =
      whereConditions.length > 0
        ? this.db
            .prepare(
              `INSERT INTO task_completions (
                id, todo_id, list_id, task_text, user_id, started_by, started_at,
                completed_at, duration_seconds, reminder_at, previous_reminder_sent,
                previous_recurrence_anchor_at, estimated_minutes, time_zone, source, op_id, voided_at
              )
              SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL
              WHERE ${whereConditions.join(' AND ')}`,
            )
            .bind(...baseBindings, ...whereBindings)
        : this.db
            .prepare(
              `INSERT INTO task_completions (
                id, todo_id, list_id, task_text, user_id, started_by, started_at,
                completed_at, duration_seconds, reminder_at, previous_reminder_sent,
                previous_recurrence_anchor_at, estimated_minutes, time_zone, source, op_id, voided_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
            )
            .bind(...baseBindings);

    return {
      stmt,
      summary: { id: completionId, durationSeconds },
    };
  }

  private async loadDescendantRows(rootId: string): Promise<TodoRow[]> {
    const descendants: TodoRow[] = [];
    const seen = new Set<string>([rootId]);
    let frontier: string[] = [rootId];
    while (frontier.length > 0) {
      const nextFrontier: string[] = [];
      for (const parentId of frontier) {
        const { results } = await this.db
          .prepare(
            'SELECT * FROM todos WHERE list_id = ? AND parent_id = ? ORDER BY CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END ASC, sort_order ASC, created_at DESC',
          )
          .bind(this.listId, parentId)
          .all<TodoRow>();
        for (const row of results || []) {
          if (!seen.has(row.id)) {
            seen.add(row.id);
            descendants.push(row);
            nextFrontier.push(row.id);
          }
        }
      }
      frontier = nextFrontier;
    }
    return descendants;
  }

  /**
   * Sets the completed status of a todo to an explicit value (idempotent).
   * Recurring tasks marked done advance the reminder and stay uncompleted.
   * Logs signed-in completions into `task_completions` atomically with `db.batch`,
   * supporting client `opId` idempotency and undo voiding/timer restore.
   * Rejects with `VersionConflictError` only when checked `baseFields` changed on
   * another device (ignoring unrelated edits such as `text` or `priority`).
   */
  async setCompleted(
    id: string,
    completed: boolean,
    options: {
      timeZone?: string;
      completerTimeZone?: string | null;
      subtaskAction?: 'complete' | 'promote';
      userId?: string;
      isOwner?: boolean;
      completedAt?: number;
      expectedReminderAt?: number | null;
      baseFields?: SetTodoCompletedBaseFields;
      source?: CompletionSource;
      opId?: string;
    } = {},
  ): Promise<{
    todo: Todo;
    rescheduled: boolean;
    alreadyCompleted?: boolean;
    updatedSubtasks?: Todo[];
    completion?: CompletionSummary | null;
  }> {
    const todo = await this.db
      .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
      .bind(id, this.listId)
      .first<TodoRow>();
    if (!todo) {
      throw new TodoNotFoundError(id);
    }

    const opId = options.opId?.trim() || null;
    if (opId) {
      const existing = await this.db
        .prepare('SELECT id, duration_seconds FROM task_completions WHERE op_id = ?')
        .bind(opId)
        .first<{ id: string; duration_seconds: number | null }>();
      if (existing) {
        return {
          todo: this.mapRow(todo),
          rescheduled: false,
          completion: {
            id: existing.id,
            durationSeconds:
              existing.duration_seconds !== null && existing.duration_seconds !== undefined
                ? existing.duration_seconds
                : null,
          },
        };
      }
    }

    if (!completed && todo.parent_id) {
      const parent = await this.db
        .prepare('SELECT completed FROM todos WHERE id = ? AND list_id = ?')
        .bind(todo.parent_id, this.listId)
        .first<{ completed: number | boolean }>();
      if (parent && Boolean(parent.completed)) {
        throw new InvalidSubtaskParentError(
          'parent_completed',
          'Cannot reopen a subtask while its parent task is completed. Reopen the parent task first.',
        );
      }
    }

    const serverNow = Date.now();
    const canLog = Boolean(options.userId && !isGuestId(options.userId));
    const currentlyCompleted = Boolean(todo.completed);
    const recurrence = todo.recurrence ?? undefined;
    const isRepeating = Boolean(recurrence && recurrence !== 'none');
    const effectiveCompletedAt = clampClientTimestamp(options.completedAt, serverNow);
    const completionTimeZone =
      options.completerTimeZone !== undefined
        ? (options.completerTimeZone ?? undefined)
        : options.timeZone;
    const source: CompletionSource = options.source ?? 'api';

    const executeBatchIdempotent = async (
      stmts: D1PreparedStatement[],
      pendingCompletion: CompletionSummary | null,
    ): Promise<{
      summary: CompletionSummary | null;
      idempotentHit: boolean;
      results: Array<{ meta?: { changes?: number } }>;
    }> => {
      try {
        const results = await this.runBatch(stmts);
        return {
          summary: pendingCompletion,
          idempotentHit: false,
          results,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (opId && /UNIQUE constraint failed.*op_id/i.test(msg)) {
          return { summary: null, idempotentHit: true, results: [] };
        }
        throw err;
      }
    };

    // Per Dec 8 decision: completing a task ends any running timer anyway, so
    // another device starting/cancelling the timer must NOT conflict with completion.
    const completionBaseFields = options.baseFields
      ? {
          ...(options.baseFields.completed !== undefined
            ? { completed: options.baseFields.completed }
            : {}),
          ...(Object.prototype.hasOwnProperty.call(options.baseFields, 'reminderAt')
            ? { reminderAt: options.baseFields.reminderAt }
            : {}),
          ...(Object.prototype.hasOwnProperty.call(options.baseFields, 'recurrence')
            ? { recurrence: options.baseFields.recurrence }
            : {}),
        }
      : undefined;
    const hasBaseReminder = Boolean(
      completionBaseFields &&
      Object.prototype.hasOwnProperty.call(completionBaseFields, 'reminderAt') &&
      completionBaseFields.reminderAt !== undefined,
    );
    const baseChecks = buildStateBaseChecks(completionBaseFields);
    const subtaskBaseChecks = buildStateBaseChecks(completionBaseFields, 'p');

    const hasCompletionForOccurrence = async (baseReminderAt: number | null): Promise<boolean> => {
      const row = await this.db
        .prepare(
          `SELECT id FROM task_completions
           WHERE todo_id = ? AND list_id = ? AND voided_at IS NULL
             AND (reminder_at IS ? OR (reminder_at IS NOT NULL AND ? IS NOT NULL AND reminder_at >= ?))
           LIMIT 1`,
        )
        .bind(id, this.listId, baseReminderAt, baseReminderAt, baseReminderAt)
        .first<{ id: string }>();
      return Boolean(row);
    };

    if (completed && isRepeating) {
      const currentReminderAt =
        todo.reminder_at !== null && todo.reminder_at !== undefined ? todo.reminder_at : null;

      if (hasBaseReminder && (completionBaseFields?.reminderAt ?? null) !== currentReminderAt) {
        const baseReminderAt = completionBaseFields?.reminderAt ?? null;
        if (await hasCompletionForOccurrence(baseReminderAt)) {
          return {
            todo: this.mapRow(todo),
            rescheduled: false,
            alreadyCompleted: true,
            completion: null,
          };
        }
        // Nobody completed this occurrence — another device edited the reminder time (including
        // moving it earlier) -> return 409 so the client refreshes and shows the conflict toast
        // rather than silently succeeding as alreadyCompleted. This is intentional.
        const preConflicts = baseChecks.filter((c) => !c.matchesRow(todo)).map((c) => c.field);
        throw new VersionConflictError(
          this.mapRow(todo),
          preConflicts.length > 0 ? preConflicts : ['reminderAt'],
        );
      }

      if (
        options.expectedReminderAt !== undefined &&
        !hasBaseReminder &&
        (options.expectedReminderAt ?? null) !== currentReminderAt
      ) {
        return {
          todo: this.mapRow(todo),
          rescheduled: false,
          alreadyCompleted: true,
          completion: null,
        };
      }

      const preConflicts = baseChecks.filter((c) => !c.matchesRow(todo)).map((c) => c.field);
      if (preConflicts.length > 0) {
        throw new VersionConflictError(this.mapRow(todo), preConflicts);
      }

      const latestCompletion = await this.db
        .prepare(
          `SELECT completed_at FROM task_completions
           WHERE todo_id = ? AND list_id = ? AND voided_at IS NULL
           ORDER BY completed_at DESC
           LIMIT 1`,
        )
        .bind(id, this.listId)
        .first<{ completed_at: number }>();
      if (latestCompletion && effectiveCompletedAt <= latestCompletion.completed_at) {
        return {
          todo: this.mapRow(todo),
          rescheduled: false,
          alreadyCompleted: true,
          completion: null,
        };
      }

      const currentReminder = currentReminderAt ?? serverNow;
      const nextReminder = nextReminderAt(
        currentReminder,
        recurrence ?? 'none',
        options.timeZone,
        todo.recurrence_anchor_at,
        effectiveCompletedAt,
      );
      const descendants = await this.loadDescendantRows(id);
      const rowsToReset = descendants.filter(
        (r) => Boolean(r.completed) || r.started_at != null || r.started_by != null,
      );

      const stmts: D1PreparedStatement[] = [];
      const extraSubtaskPredicates = subtaskBaseChecks.map((c) => c.sqlPredicate);
      const subtaskParentGateSql = ` AND EXISTS (SELECT 1 FROM todos AS p WHERE p.id = ? AND p.list_id = ? AND p.reminder_at IS ?${
        extraSubtaskPredicates.length > 0 ? ` AND ${extraSubtaskPredicates.join(' AND ')}` : ''
      })`;
      const subtaskParentGateBindings: unknown[] = [
        id,
        this.listId,
        currentReminderAt,
        ...subtaskBaseChecks.flatMap((c) => c.sqlBindings),
      ];

      for (const row of rowsToReset) {
        stmts.push(
          this.db
            .prepare(
              `UPDATE todos SET completed = 0, started_at = NULL, started_by = NULL, version = COALESCE(version, 1) + 1 WHERE id = ? AND list_id = ?${subtaskParentGateSql}`,
            )
            .bind(row.id, this.listId, ...subtaskParentGateBindings),
        );
      }

      let pendingCompletion: CompletionSummary | null = null;
      if (canLog && options.userId) {
        const prepared = this.prepareCompletionInsert({
          todo,
          userId: options.userId,
          completedAt: effectiveCompletedAt,
          timeZone: completionTimeZone,
          source,
          opId,
          onlyWhenTodoGate: {
            id,
            expectedReminderAt: currentReminderAt,
            baseChecks,
          },
        });
        stmts.push(prepared.stmt);
        pendingCompletion = prepared.summary;
      }

      const extraParentPredicates = baseChecks.map((c) => c.sqlPredicate);
      const updateSql = `UPDATE todos SET reminder_at = ?, recurrence_anchor_at = COALESCE(recurrence_anchor_at, ?), reminder_sent = 0, completed = 0, started_at = NULL, started_by = NULL, updated_at = ?, version = COALESCE(version, 1) + 1 WHERE id = ? AND list_id = ? AND reminder_at IS ?${
        extraParentPredicates.length > 0 ? ` AND ${extraParentPredicates.join(' AND ')}` : ''
      }`;
      const updateBindings: unknown[] = [
        nextReminder,
        currentReminder,
        Date.now(),
        id,
        this.listId,
        currentReminderAt,
        ...baseChecks.flatMap((c) => c.sqlBindings),
      ];
      stmts.push(this.db.prepare(updateSql).bind(...updateBindings));
      const parentResultIndex = stmts.length - 1;
      stmts.push(prepareBumpListRevision(this.db, this.listId, { onlyIfPreviousChanged: true }));

      const batchOutcome = await executeBatchIdempotent(stmts, pendingCompletion);
      if (batchOutcome.idempotentHit && opId) {
        const existing = await this.db
          .prepare('SELECT id, duration_seconds FROM task_completions WHERE op_id = ?')
          .bind(opId)
          .first<{ id: string; duration_seconds: number | null }>();
        const currentRow = await this.db
          .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
          .bind(id, this.listId)
          .first<TodoRow>();
        return {
          todo: this.mapRow(currentRow ?? todo),
          rescheduled: false,
          completion: existing
            ? {
                id: existing.id,
                durationSeconds:
                  existing.duration_seconds !== null && existing.duration_seconds !== undefined
                    ? existing.duration_seconds
                    : null,
              }
            : null,
        };
      }

      if (!hasStatementChanged(batchOutcome.results[parentResultIndex])) {
        if (opId) {
          const existing = await this.db
            .prepare('SELECT id, duration_seconds FROM task_completions WHERE op_id = ?')
            .bind(opId)
            .first<{ id: string; duration_seconds: number | null }>();
          if (existing) {
            const currentRow = await this.db
              .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
              .bind(id, this.listId)
              .first<TodoRow>();
            return {
              todo: this.mapRow(currentRow ?? todo),
              rescheduled: false,
              completion: {
                id: existing.id,
                durationSeconds:
                  existing.duration_seconds !== null && existing.duration_seconds !== undefined
                    ? existing.duration_seconds
                    : null,
              },
            };
          }
        }
        const currentRow = await this.db
          .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
          .bind(id, this.listId)
          .first<TodoRow>();
        if (!currentRow) {
          throw new TodoNotFoundError(id);
        }
        const nonReminderConflicts = baseChecks
          .filter((c) => c.field !== 'reminderAt' && !c.matchesRow(currentRow))
          .map((c) => c.field);
        if (nonReminderConflicts.length > 0) {
          throw new VersionConflictError(this.mapRow(currentRow), nonReminderConflicts);
        }
        if (hasBaseReminder) {
          const baseReminderAt = completionBaseFields?.reminderAt ?? null;
          if (!(await hasCompletionForOccurrence(baseReminderAt))) {
            const allConflicts = baseChecks
              .filter((c) => !c.matchesRow(currentRow))
              .map((c) => c.field);
            throw new VersionConflictError(
              this.mapRow(currentRow),
              allConflicts.length > 0 ? allConflicts : ['reminderAt'],
            );
          }
        }
        return {
          todo: this.mapRow(currentRow),
          rescheduled: false,
          alreadyCompleted: true,
          completion: null,
        };
      }

      const updated = await this.db
        .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
        .bind(id, this.listId)
        .first<TodoRow>();
      if (!updated) {
        throw new TodoNotFoundError(id);
      }
      const updatedSubtasks: Todo[] | undefined =
        rowsToReset.length > 0
          ? rowsToReset.map((row) => ({
              ...this.mapRow(row),
              completed: false,
              startedAt: undefined,
              startedBy: undefined,
              version: (row.version ?? 1) + 1,
            }))
          : undefined;
      return {
        todo: this.mapRow(updated),
        rescheduled: true,
        ...(updatedSubtasks ? { updatedSubtasks } : {}),
        completion: batchOutcome.summary,
      };
    }

    if (currentlyCompleted === completed && !(completed && options.subtaskAction)) {
      return { todo: this.mapRow(todo), rescheduled: false, completion: null };
    }

    const preConflicts = baseChecks.filter((c) => !c.matchesRow(todo)).map((c) => c.field);
    if (preConflicts.length > 0) {
      throw new VersionConflictError(this.mapRow(todo), preConflicts);
    }

    let completionSummary: CompletionSummary | null = null;
    let updatedSubtasks: Todo[] | undefined;

    if (completed) {
      const descendants = await this.loadDescendantRows(id);
      const openDescendants = descendants.filter((r) => !r.completed);

      if (!currentlyCompleted && openDescendants.length > 0 && !options.subtaskAction) {
        const { results: pendingRows } = await this.db
          .prepare(
            `SELECT target_id FROM pending_delete_requests
             WHERE list_id = ? AND target_type = 'task' AND target_id IN (SELECT value FROM json_each(?))`,
          )
          .bind(this.listId, JSON.stringify(openDescendants.map((r) => r.id)))
          .all<{ target_id: string }>();
        const pendingIds = new Set((pendingRows || []).map((r) => r.target_id));
        const pendingDeleteCount = openDescendants.filter((r) => pendingIds.has(r.id)).length;
        throw new OpenSubtasksError(openDescendants.length, pendingDeleteCount);
      }

      if (!currentlyCompleted || (openDescendants.length > 0 && options.subtaskAction)) {
        const stmts: D1PreparedStatement[] = [];
        const parentGate = !currentlyCompleted
          ? { id, expectedCompleted: 0 as const, baseChecks }
          : undefined;
        const extraSubPreds = subtaskBaseChecks.map((c) => c.sqlPredicate);
        const subtaskParentGateSql = !currentlyCompleted
          ? ` AND EXISTS (SELECT 1 FROM todos AS p WHERE p.id = ? AND p.list_id = ? AND p.completed = 0${
              extraSubPreds.length > 0 ? ` AND ${extraSubPreds.join(' AND ')}` : ''
            })`
          : '';
        const subtaskParentGateBindings: unknown[] = !currentlyCompleted
          ? [id, this.listId, ...subtaskBaseChecks.flatMap((c) => c.sqlBindings)]
          : [];

        if (options.subtaskAction === 'complete') {
          for (const subRow of openDescendants) {
            if (canLog && options.userId) {
              const subPrepared = this.prepareCompletionInsert({
                todo: subRow,
                userId: options.userId,
                completedAt: effectiveCompletedAt,
                timeZone: completionTimeZone,
                source,
                opId: null,
                requireTodoExists: { id: subRow.id, expectedCompleted: 0 },
                onlyWhenTodoGate: parentGate,
              });
              stmts.push(subPrepared.stmt);
            }
            stmts.push(
              this.db
                .prepare(
                  `UPDATE todos SET completed = 1, started_at = NULL, started_by = NULL, version = COALESCE(version, 1) + 1 WHERE id = ? AND list_id = ?${subtaskParentGateSql}`,
                )
                .bind(subRow.id, this.listId, ...subtaskParentGateBindings),
            );
          }
          updatedSubtasks = openDescendants.map((row) => ({
            ...this.mapRow(row),
            completed: true,
            startedAt: undefined,
            startedBy: undefined,
            version: (row.version ?? 1) + 1,
          }));
        } else if (options.subtaskAction === 'promote') {
          if (openDescendants.length > 0) {
            const minTopRow = await this.db
              .prepare(
                'SELECT MIN(sort_order) AS min_order FROM todos WHERE list_id = ? AND parent_id IS NULL',
              )
              .bind(this.listId)
              .first<{ min_order: number | null }>();
            const firstOrder =
              minTopRow?.min_order !== null && minTopRow?.min_order !== undefined
                ? minTopRow.min_order - openDescendants.length
                : 0;
            openDescendants.forEach((row, index) => {
              stmts.push(
                this.db
                  .prepare(
                    `UPDATE todos SET parent_id = NULL, sort_order = ?, version = COALESCE(version, 1) + 1 WHERE id = ? AND list_id = ?${subtaskParentGateSql}`,
                  )
                  .bind(firstOrder + index, row.id, this.listId, ...subtaskParentGateBindings),
              );
            });
            updatedSubtasks = openDescendants.map((row, index) => ({
              ...this.mapRow(row),
              parentId: undefined,
              sortOrder: firstOrder + index,
              version: (row.version ?? 1) + 1,
            }));
          } else {
            updatedSubtasks = [];
          }
        }

        let pendingCompletion: CompletionSummary | null = null;
        let parentResultIndex = -1;
        if (!currentlyCompleted) {
          if (canLog && options.userId) {
            const prepared = this.prepareCompletionInsert({
              todo,
              userId: options.userId,
              completedAt: effectiveCompletedAt,
              timeZone: completionTimeZone,
              source,
              opId,
              onlyWhenTodoGate: parentGate,
            });
            stmts.push(prepared.stmt);
            pendingCompletion = prepared.summary;
          }
          const extraParentPreds = baseChecks.map((c) => c.sqlPredicate);
          const parentSql = `UPDATE todos SET completed = 1, started_at = NULL, started_by = NULL, updated_at = ?, version = COALESCE(version, 1) + 1 WHERE id = ? AND list_id = ? AND completed = 0${
            extraParentPreds.length > 0 ? ` AND ${extraParentPreds.join(' AND ')}` : ''
          }`;
          const parentBindings: unknown[] = [
            Date.now(),
            id,
            this.listId,
            ...baseChecks.flatMap((c) => c.sqlBindings),
          ];
          stmts.push(this.db.prepare(parentSql).bind(...parentBindings));
          parentResultIndex = stmts.length - 1;
          stmts.push(
            prepareBumpListRevision(this.db, this.listId, { onlyIfPreviousChanged: true }),
          );
        } else if (stmts.length > 0) {
          stmts.push(prepareBumpListRevision(this.db, this.listId));
        }

        const batchOutcome = await executeBatchIdempotent(stmts, pendingCompletion);
        if (!batchOutcome.idempotentHit && !currentlyCompleted && parentResultIndex >= 0) {
          if (!hasStatementChanged(batchOutcome.results[parentResultIndex])) {
            if (opId) {
              const existing = await this.db
                .prepare('SELECT id, duration_seconds FROM task_completions WHERE op_id = ?')
                .bind(opId)
                .first<{ id: string; duration_seconds: number | null }>();
              if (existing) {
                const current = await this.db
                  .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
                  .bind(id, this.listId)
                  .first<TodoRow>();
                return {
                  todo: this.mapRow(current ?? todo),
                  rescheduled: false,
                  completion: {
                    id: existing.id,
                    durationSeconds:
                      existing.duration_seconds !== null && existing.duration_seconds !== undefined
                        ? existing.duration_seconds
                        : null,
                  },
                };
              }
            }
            const current = await this.db
              .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
              .bind(id, this.listId)
              .first<TodoRow>();
            if (!current) {
              throw new TodoNotFoundError(id);
            }
            const conflicts = baseChecks.filter((c) => !c.matchesRow(current)).map((c) => c.field);
            const realConflicts = current.completed
              ? conflicts.filter((f) => f !== 'completed')
              : conflicts;
            if (realConflicts.length > 0) {
              throw new VersionConflictError(this.mapRow(current), realConflicts);
            }
            return { todo: this.mapRow(current), rescheduled: false, completion: null };
          }
        }
        if (batchOutcome.idempotentHit && opId) {
          const existing = await this.db
            .prepare('SELECT id, duration_seconds FROM task_completions WHERE op_id = ?')
            .bind(opId)
            .first<{ id: string; duration_seconds: number | null }>();
          const current = await this.db
            .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
            .bind(id, this.listId)
            .first<TodoRow>();
          return {
            todo: this.mapRow(current ?? todo),
            rescheduled: false,
            completion: existing
              ? {
                  id: existing.id,
                  durationSeconds:
                    existing.duration_seconds !== null && existing.duration_seconds !== undefined
                      ? existing.duration_seconds
                      : null,
                }
              : null,
          };
        }
        completionSummary = batchOutcome.idempotentHit ? null : batchOutcome.summary;
      }
    } else if (currentlyCompleted) {
      // Undo of a completed one-time task: void latest completion row and restore timer.
      const latest = await this.db
        .prepare(
          `SELECT id, user_id, started_at, started_by
           FROM task_completions
           WHERE todo_id = ? AND list_id = ? AND voided_at IS NULL
           ORDER BY completed_at DESC, rowid DESC
           LIMIT 1`,
        )
        .bind(id, this.listId)
        .first<{
          id: string;
          user_id: string;
          started_at: number | null;
          started_by: string | null;
        }>();

      if (latest) {
        const attributedUserId = latest.started_by || latest.user_id;
        if (!options.isOwner && (!options.userId || attributedUserId !== options.userId)) {
          throw new CompletionAttributionError();
        }
      }

      const stmts: D1PreparedStatement[] = [];
      const extraPreds = baseChecks.map((c) => c.sqlPredicate);
      const extraBindings = baseChecks.flatMap((c) => c.sqlBindings);
      if (latest) {
        const voidSql = `UPDATE task_completions
               SET voided_at = ?
               WHERE id = ? AND voided_at IS NULL
                 AND EXISTS (SELECT 1 FROM todos WHERE id = ? AND list_id = ? AND completed = 1${
                   extraPreds.length > 0 ? ` AND ${extraPreds.join(' AND ')}` : ''
                 })`;
        stmts.push(
          this.db.prepare(voidSql).bind(serverNow, latest.id, id, this.listId, ...extraBindings),
        );
      }
      const uncompleteSql = `UPDATE todos SET completed = 0, started_at = ?, started_by = ?, updated_at = ?, version = COALESCE(version, 1) + 1 WHERE id = ? AND list_id = ? AND completed = 1${
        extraPreds.length > 0 ? ` AND ${extraPreds.join(' AND ')}` : ''
      }`;
      const uncompleteBindings: unknown[] = [
        latest?.started_at ?? null,
        latest?.started_by ?? null,
        serverNow,
        id,
        this.listId,
        ...extraBindings,
      ];
      stmts.push(this.db.prepare(uncompleteSql).bind(...uncompleteBindings));
      const todoResultIndex = stmts.length - 1;
      stmts.push(prepareBumpListRevision(this.db, this.listId, { onlyIfPreviousChanged: true }));

      const uncompleteResults = await this.runBatch(stmts);
      if (!hasStatementChanged(uncompleteResults[todoResultIndex])) {
        const current = await this.db
          .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
          .bind(id, this.listId)
          .first<TodoRow>();
        if (!current) {
          throw new TodoNotFoundError(id);
        }
        const conflicts = baseChecks.filter((c) => !c.matchesRow(current)).map((c) => c.field);
        const realConflicts = !current.completed
          ? conflicts.filter((f) => f !== 'completed')
          : conflicts;
        if (realConflicts.length > 0) {
          throw new VersionConflictError(this.mapRow(current), realConflicts);
        }
        return { todo: this.mapRow(current), rescheduled: false, completion: null };
      }
    }

    if (currentlyCompleted === completed) {
      const mapped = this.mapRow(todo);
      return updatedSubtasks
        ? { todo: mapped, rescheduled: false, updatedSubtasks, completion: null }
        : { todo: mapped, rescheduled: false, completion: null };
    }

    const updated = await this.db
      .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
      .bind(id, this.listId)
      .first<TodoRow>();
    if (!updated) {
      throw new TodoNotFoundError(id);
    }
    const mapped = this.mapRow(updated);
    return updatedSubtasks
      ? { todo: mapped, rescheduled: false, updatedSubtasks, completion: completionSummary }
      : { todo: mapped, rescheduled: false, completion: completionSummary };
  }

  /**
   * Undoes the most recent (or specified) completion entry on a task—primarily
   * repeating tasks—restoring `reminder_at` and `reminder_sent` (via
   * `previous_reminder_sent` or elapsed fallback) and voiding the log row.
   * Rejects with `VersionConflictError` only when checked completion/schedule
   * `baseFields` (`completed`, `reminderAt`, `reminderSent`, `startedAt`) changed
   * on another device.
   */
  async undoRepeatCompletion(
    id: string,
    options: {
      completionId?: string;
      userId?: string;
      isOwner?: boolean;
      now?: number;
      baseFields?: UndoRepeatBaseFields;
    } = {},
  ): Promise<{ todo: Todo; undone: boolean; voidedCompletionId: string | null }> {
    const baseChecks = buildStateBaseChecks(options.baseFields);
    const todo = await this.db
      .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
      .bind(id, this.listId)
      .first<TodoRow>();
    if (!todo) {
      throw new TodoNotFoundError(id);
    }

    const preConflicts = baseChecks.filter((c) => !c.matchesRow(todo)).map((c) => c.field);
    if (preConflicts.length > 0) {
      throw new VersionConflictError(this.mapRow(todo), preConflicts);
    }

    const latestRow = await this.db
      .prepare(
        `SELECT id, user_id, started_at, started_by, reminder_at, previous_reminder_sent, previous_recurrence_anchor_at
         FROM task_completions
         WHERE todo_id = ? AND list_id = ? AND voided_at IS NULL
         ORDER BY completed_at DESC, rowid DESC
         LIMIT 1`,
      )
      .bind(id, this.listId)
      .first<{
        id: string;
        user_id: string;
        started_at: number | null;
        started_by: string | null;
        reminder_at: number | null;
        previous_reminder_sent: number | null;
        previous_recurrence_anchor_at: number | null;
      }>();

    const row =
      latestRow && (!options.completionId || latestRow.id === options.completionId)
        ? latestRow
        : null;

    if (!row) {
      return { todo: this.mapRow(todo), undone: false, voidedCompletionId: null };
    }

    const attributedUserId = row.started_by || row.user_id;
    if (!options.isOwner && (!options.userId || attributedUserId !== options.userId)) {
      throw new CompletionAttributionError();
    }

    const serverNow = options.now ?? Date.now();
    const restoredReminderAt = row.reminder_at != null ? row.reminder_at : null;
    const restoredRecurrenceAnchorAt = isRecurring(todo.recurrence)
      ? row.previous_recurrence_anchor_at != null
        ? row.previous_recurrence_anchor_at
        : restoredReminderAt
      : null;
    const prevSentRaw = row.previous_reminder_sent != null ? row.previous_reminder_sent : null;
    const restoredReminderSent = resolveRestoredReminderSent(
      restoredReminderAt,
      prevSentRaw,
      serverNow,
    );
    const restoredStartedAt = row.started_at != null ? row.started_at : null;
    const restoredStartedBy = restoredStartedAt !== null ? row.started_by : null;

    const extraPreds = baseChecks.map((c) => c.sqlPredicate);
    const extraBindings = baseChecks.flatMap((c) => c.sqlBindings);
    const voidSql = `UPDATE task_completions
           SET voided_at = ?
           WHERE id = ? AND voided_at IS NULL
             AND id = (
               SELECT id FROM task_completions
               WHERE todo_id = ? AND list_id = ? AND voided_at IS NULL
               ORDER BY completed_at DESC, rowid DESC
               LIMIT 1
             )
             AND EXISTS (SELECT 1 FROM todos WHERE id = ? AND list_id = ?${
               extraPreds.length > 0 ? ` AND ${extraPreds.join(' AND ')}` : ''
             })`;
    const voidBindings: unknown[] = [
      serverNow,
      row.id,
      id,
      this.listId,
      id,
      this.listId,
      ...extraBindings,
    ];
    const undoSql = `UPDATE todos
           SET completed = 0, reminder_at = ?, recurrence_anchor_at = ?, reminder_sent = ?, started_at = ?, started_by = ?, version = COALESCE(version, 1) + 1
           WHERE id = ? AND list_id = ?${
             extraPreds.length > 0 ? ` AND ${extraPreds.join(' AND ')}` : ''
           } AND changes() > 0`;
    const undoBindings: unknown[] = [
      restoredReminderAt,
      restoredRecurrenceAnchorAt,
      restoredReminderSent,
      restoredStartedAt,
      restoredStartedBy,
      id,
      this.listId,
      ...extraBindings,
    ];
    const batchRes = await this.runBatch([
      this.db.prepare(voidSql).bind(...voidBindings),
      this.db.prepare(undoSql).bind(...undoBindings),
      prepareBumpListRevision(this.db, this.listId, { onlyIfPreviousChanged: true }),
    ]);
    if (!hasStatementChanged(batchRes[0]) || !hasStatementChanged(batchRes[1])) {
      const current = await this.db
        .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
        .bind(id, this.listId)
        .first<TodoRow>();
      if (!current) {
        throw new TodoNotFoundError(id);
      }
      const conflicts = baseChecks.filter((c) => !c.matchesRow(current)).map((c) => c.field);
      if (conflicts.length > 0) {
        throw new VersionConflictError(this.mapRow(current), conflicts);
      }
      return {
        todo: this.mapRow(current),
        undone: false,
        voidedCompletionId: null,
      };
    }

    const updated = await this.db
      .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
      .bind(id, this.listId)
      .first<TodoRow>();
    if (!updated) {
      throw new TodoNotFoundError(id);
    }
    return {
      todo: this.mapRow(updated),
      undone: true,
      voidedCompletionId: row.id,
    };
  }

  /**
   * Toggles the completed status of a todo item (legacy flip).
   * Prefer setCompleted for idempotent clients.
   */
  async toggle(
    id: string,
    options: {
      timeZone?: string;
      completerTimeZone?: string | null;
      userId?: string;
      isOwner?: boolean;
      source?: CompletionSource;
    } = {},
  ): Promise<Todo & { rescheduled: boolean }> {
    const todo = await this.db
      .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
      .bind(id, this.listId)
      .first<TodoRow>();
    if (!todo) {
      throw new TodoNotFoundError(id);
    }
    const result = await this.setCompleted(id, !todo.completed, options);
    return { ...result.todo, rescheduled: result.rescheduled };
  }

  /**
   * Deletes a todo item
   * @param id - The unique identifier of the todo item to delete
   * @returns Promise resolving to true when a row was deleted and revision bumped
   */
  async delete(id: string): Promise<boolean> {
    const results = await this.runBatch([
      this.db.prepare('DELETE FROM todos WHERE id = ? AND list_id = ?').bind(id, this.listId),
      prepareBumpListRevision(this.db, this.listId, { onlyIfPreviousChanged: true }),
    ]);
    return hasStatementChanged(results[0]);
  }

  /**
   * Atomically updates one or more editable fields on a todo item, optionally
   * checking field-level `baseFields` inside the SQL `WHERE` clause so concurrent
   * edits to different fields succeed without conflict while conflicting edits to
   * the same field throw `VersionConflictError`.
   */
  async updateFields(
    id: string,
    fields: {
      text?: string;
      priority?: PriorityLevel;
      reminderAt?: number | null;
      recurrence?: RecurrencePattern;
      durationMinutes?: number | null;
      itemUrl?: string | null;
      itemPrice?: string | null;
      itemImageUrl?: string | null;
      itemNotes?: string | null;
    },
    options: {
      reminderUserId?: string | null;
      baseFields?: TodoBaseFields;
      updateRecurrenceAnchor?: boolean;
    } = {},
  ): Promise<Todo> {
    const setClauses: string[] = [];
    const setBindings: unknown[] = [];
    const whereClauses: string[] = ['id = ?', 'list_id = ?'];
    const whereBindings: unknown[] = [id, this.listId];
    const diffClauses: string[] = [];
    const diffBindings: unknown[] = [];

    type CheckedField = {
      name: keyof TodoBaseFields;
      hasBase: boolean;
      normalizedBase: unknown;
      normalizedNew: unknown;
      matchesRow: (row: TodoRow, val: unknown) => boolean;
    };
    const checkedFields: CheckedField[] = [];
    const base = options.baseFields;

    if (fields.text !== undefined) {
      setClauses.push('text = ?');
      setBindings.push(fields.text);
      diffClauses.push('text IS NOT ?');
      diffBindings.push(fields.text);
      const hasBase = Boolean(base && base.text !== undefined);
      if (hasBase) {
        whereClauses.push('(text IS ? OR text IS ?)');
        whereBindings.push(base!.text!, fields.text);
      }
      checkedFields.push({
        name: 'text',
        hasBase,
        normalizedBase: base?.text,
        normalizedNew: fields.text,
        matchesRow: (row, val) => row.text === val,
      });
    }

    if (fields.priority !== undefined) {
      setClauses.push('priority = ?');
      setBindings.push(fields.priority);
      const newNorm = fields.priority || 'none';
      diffClauses.push("COALESCE(priority, 'none') IS NOT ?");
      diffBindings.push(newNorm);
      const hasBase = Boolean(base && base.priority !== undefined);
      const baseNorm = hasBase ? base!.priority || 'none' : undefined;
      if (hasBase) {
        whereClauses.push("(COALESCE(priority, 'none') IS ? OR COALESCE(priority, 'none') IS ?)");
        whereBindings.push(baseNorm, newNorm);
      }
      checkedFields.push({
        name: 'priority',
        hasBase,
        normalizedBase: baseNorm,
        normalizedNew: newNorm,
        matchesRow: (row, val) => (row.priority || 'none') === val,
      });
    }

    if (fields.reminderAt !== undefined) {
      const updatedReminderAt = fields.reminderAt ?? null;
      setClauses.push('reminder_at = ?', 'reminder_sent = ?', 'reminder_user_id = ?');
      setBindings.push(
        updatedReminderAt,
        updatedReminderAt !== null ? 0 : null,
        updatedReminderAt !== null ? (options.reminderUserId ?? null) : null,
      );
      diffClauses.push('reminder_at IS NOT ?');
      diffBindings.push(updatedReminderAt);
      const hasBase = Boolean(
        base &&
        Object.prototype.hasOwnProperty.call(base, 'reminderAt') &&
        base.reminderAt !== undefined,
      );
      const baseNorm = hasBase ? (base!.reminderAt ?? null) : undefined;
      if (hasBase) {
        whereClauses.push('(reminder_at IS ? OR reminder_at IS ?)');
        whereBindings.push(baseNorm, updatedReminderAt);
      }
      checkedFields.push({
        name: 'reminderAt',
        hasBase,
        normalizedBase: baseNorm,
        normalizedNew: updatedReminderAt,
        matchesRow: (row, val) =>
          (row.reminder_at !== null && row.reminder_at !== undefined ? row.reminder_at : null) ===
          val,
      });
    }

    let normalizedRecurrenceInput: RecurrencePattern | undefined;
    if (fields.recurrence !== undefined) {
      const normalized = normalizeRecurrence(fields.recurrence);
      if (!normalized) {
        throw new Error(`Invalid recurrence pattern: ${fields.recurrence}`);
      }
      normalizedRecurrenceInput = normalized;
      setClauses.push('recurrence = ?');
      setBindings.push(normalized);
      diffClauses.push("COALESCE(recurrence, 'none') IS NOT ?");
      diffBindings.push(normalized);
      const hasBase = Boolean(
        base &&
        Object.prototype.hasOwnProperty.call(base, 'recurrence') &&
        base.recurrence !== undefined,
      );
      const baseNorm = hasBase
        ? (normalizeRecurrence(base!.recurrence ?? 'none') ?? 'none')
        : undefined;
      if (hasBase) {
        whereClauses.push(
          "(COALESCE(recurrence, 'none') IS ? OR COALESCE(recurrence, 'none') IS ?)",
        );
        whereBindings.push(baseNorm, normalized);
      }
      checkedFields.push({
        name: 'recurrence',
        hasBase,
        normalizedBase: baseNorm,
        normalizedNew: normalized,
        matchesRow: (row, val) => (normalizeRecurrence(row.recurrence || 'none') ?? 'none') === val,
      });
    }

    if (fields.durationMinutes !== undefined) {
      const nextDuration = fields.durationMinutes ?? null;
      setClauses.push('duration_minutes = ?');
      setBindings.push(nextDuration);
      diffClauses.push('duration_minutes IS NOT ?');
      diffBindings.push(nextDuration);
      const hasBase = Boolean(
        base &&
        Object.prototype.hasOwnProperty.call(base, 'durationMinutes') &&
        base.durationMinutes !== undefined,
      );
      const baseNorm = hasBase ? (base!.durationMinutes ?? null) : undefined;
      if (hasBase) {
        whereClauses.push('(duration_minutes IS ? OR duration_minutes IS ?)');
        whereBindings.push(baseNorm, nextDuration);
      }
      checkedFields.push({
        name: 'durationMinutes',
        hasBase,
        normalizedBase: baseNorm,
        normalizedNew: nextDuration,
        matchesRow: (row, val) =>
          (row.duration_minutes !== null && row.duration_minutes !== undefined
            ? row.duration_minutes
            : null) === val,
      });
    }

    if (fields.itemUrl !== undefined) {
      const nextVal = fields.itemUrl ?? null;
      setClauses.push('item_url = ?');
      setBindings.push(nextVal);
      diffClauses.push('item_url IS NOT ?');
      diffBindings.push(nextVal);
    }

    if (fields.itemPrice !== undefined) {
      const nextVal = fields.itemPrice ?? null;
      setClauses.push('item_price = ?');
      setBindings.push(nextVal);
      diffClauses.push('item_price IS NOT ?');
      diffBindings.push(nextVal);
    }

    if (fields.itemImageUrl !== undefined) {
      const nextVal = fields.itemImageUrl ?? null;
      setClauses.push('item_image_url = ?');
      setBindings.push(nextVal);
      diffClauses.push('item_image_url IS NOT ?');
      diffBindings.push(nextVal);
    }

    if (fields.itemNotes !== undefined) {
      const nextVal = fields.itemNotes ?? null;
      setClauses.push('item_notes = ?');
      setBindings.push(nextVal);
      diffClauses.push('item_notes IS NOT ?');
      diffBindings.push(nextVal);
    }

    if (fields.reminderAt !== undefined || normalizedRecurrenceInput !== undefined) {
      const effectiveRecurrenceExpr =
        normalizedRecurrenceInput !== undefined ? '?' : "COALESCE(recurrence, 'none')";
      const effectiveRecurrenceBindings =
        normalizedRecurrenceInput !== undefined ? [normalizedRecurrenceInput] : [];
      const effectiveReminderExpr = fields.reminderAt !== undefined ? '?' : 'reminder_at';
      const effectiveReminderBindings =
        fields.reminderAt !== undefined ? [fields.reminderAt ?? null] : [];

      if (options.updateRecurrenceAnchor === false && normalizedRecurrenceInput === undefined) {
        setClauses.push(
          `recurrence_anchor_at = CASE WHEN ${effectiveRecurrenceExpr} = 'none' OR ${effectiveReminderExpr} IS NULL THEN NULL ELSE COALESCE(recurrence_anchor_at, reminder_at, ${effectiveReminderExpr}) END`,
        );
        setBindings.push(
          ...effectiveRecurrenceBindings,
          ...effectiveReminderBindings,
          ...effectiveReminderBindings,
        );
      } else if (
        options.updateRecurrenceAnchor === false &&
        normalizedRecurrenceInput !== undefined
      ) {
        setClauses.push(
          `recurrence_anchor_at = CASE WHEN ${effectiveRecurrenceExpr} = 'none' OR ${effectiveReminderExpr} IS NULL THEN NULL WHEN COALESCE(recurrence, 'none') IS NOT ? THEN ${effectiveReminderExpr} ELSE COALESCE(recurrence_anchor_at, reminder_at, ${effectiveReminderExpr}) END`,
        );
        setBindings.push(
          ...effectiveRecurrenceBindings,
          ...effectiveReminderBindings,
          normalizedRecurrenceInput,
          ...effectiveReminderBindings,
          ...effectiveReminderBindings,
        );
      } else if (fields.reminderAt !== undefined) {
        setClauses.push(
          `recurrence_anchor_at = CASE WHEN ${effectiveRecurrenceExpr} = 'none' OR ${effectiveReminderExpr} IS NULL THEN NULL ELSE ${effectiveReminderExpr} END`,
        );
        setBindings.push(
          ...effectiveRecurrenceBindings,
          ...effectiveReminderBindings,
          ...effectiveReminderBindings,
        );
      } else if (normalizedRecurrenceInput !== undefined) {
        setClauses.push(
          `recurrence_anchor_at = CASE WHEN ${effectiveRecurrenceExpr} = 'none' OR reminder_at IS NULL THEN NULL WHEN COALESCE(recurrence, 'none') IS NOT ? OR recurrence_anchor_at IS NULL THEN reminder_at ELSE recurrence_anchor_at END`,
        );
        setBindings.push(...effectiveRecurrenceBindings, normalizedRecurrenceInput);
      }
    }

    if (setClauses.length === 0) {
      const existing = await this.db
        .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
        .bind(id, this.listId)
        .first<TodoRow>();
      if (!existing) {
        throw new TodoNotFoundError(id);
      }
      return this.mapRow(existing);
    }

    const hasAnyBaseField = checkedFields.some((f) => f.hasBase);

    if (diffClauses.length > 0) {
      whereClauses.push(`(${diffClauses.join(' OR ')})`);
      whereBindings.push(...diffBindings);
    }

    setClauses.push('updated_at = ?', 'version = COALESCE(version, 1) + 1');
    setBindings.push(Date.now());

    const sql = `UPDATE todos SET ${setClauses.join(', ')} WHERE ${whereClauses.join(' AND ')}`;
    const results = await this.runBatch([
      this.db.prepare(sql).bind(...setBindings, ...whereBindings),
      prepareBumpListRevision(this.db, this.listId, { onlyIfPreviousChanged: true }),
    ]);

    if (!hasStatementChanged(results[0])) {
      const current = await this.db
        .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
        .bind(id, this.listId)
        .first<TodoRow>();
      if (!current) {
        throw new TodoNotFoundError(id);
      }
      if (checkedFields.every((f) => f.matchesRow(current, f.normalizedNew))) {
        return this.mapRow(current);
      }
      const computedConflicts = checkedFields
        .filter(
          (f) =>
            f.hasBase &&
            !f.matchesRow(current, f.normalizedBase) &&
            !f.matchesRow(current, f.normalizedNew),
        )
        .map((f) => f.name);
      const differingFields = checkedFields
        .filter((f) => !f.matchesRow(current, f.normalizedNew))
        .map((f) => f.name);
      const conflicts = hasAnyBaseField
        ? computedConflicts.length > 0
          ? computedConflicts
          : checkedFields.filter((f) => f.hasBase).map((f) => f.name)
        : differingFields;
      throw new VersionConflictError(this.mapRow(current), conflicts);
    }

    const todo = await this.db
      .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
      .bind(id, this.listId)
      .first<TodoRow>();
    if (!todo) {
      throw new TodoNotFoundError(id);
    }
    return this.mapRow(todo);
  }

  /**
   * Moves a task (and any subtasks) from `this.listId` to `targetListId`,
   * preserving all fields, reminders, `started_at`, and `task_completions`
   * references while bumping revisions on both lists.
   */
  async moveToList(id: string, targetListId: string): Promise<Todo> {
    if (!targetListId || targetListId === this.listId) {
      const existing = await this.db
        .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
        .bind(id, this.listId)
        .first<TodoRow>();
      if (!existing) {
        throw new TodoNotFoundError(id);
      }
      return this.mapRow(existing);
    }

    const movedAt = Date.now();
    const moveTaskStmt = this.db
      .prepare(
        'UPDATE todos SET list_id = ?, updated_at = ?, version = COALESCE(version, 1) + 1 WHERE id = ? AND list_id = ?',
      )
      .bind(targetListId, movedAt, id, this.listId);
    const moveSubtasksStmt = this.db
      .prepare(
        'UPDATE todos SET list_id = ?, updated_at = ?, version = COALESCE(version, 1) + 1 WHERE parent_id = ? AND list_id = ?',
      )
      .bind(targetListId, movedAt, id, this.listId);

    const results = await this.runBatch([
      moveTaskStmt,
      prepareBumpListRevision(this.db, this.listId, { onlyIfPreviousChanged: true }),
      prepareBumpListRevision(this.db, targetListId, { onlyIfPreviousChanged: true }),
      moveSubtasksStmt,
    ]);

    if (!hasStatementChanged(results[0])) {
      throw new TodoNotFoundError(id);
    }

    const moved = await this.db
      .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
      .bind(id, targetListId)
      .first<TodoRow>();
    if (!moved) {
      throw new TodoNotFoundError(id);
    }
    return this.mapRow(moved);
  }

  /**
   * Marks a reminder as sent
   * @param id - The unique identifier of the todo item
   * @returns Promise containing the updated Todo item
   * @throws Error if the todo item with the specified ID is not found
   */
  async markReminderSent(id: string): Promise<Todo> {
    const res = await this.db
      .prepare('UPDATE todos SET reminder_sent = 1 WHERE id = ? AND list_id = ?')
      .bind(id, this.listId)
      .run();
    this.assertRunSucceeded(res);
    const todo = await this.db
      .prepare('SELECT * FROM todos WHERE id = ? AND list_id = ?')
      .bind(id, this.listId)
      .first<TodoRow>();
    if (!todo) {
      throw new TodoNotFoundError(id);
    }
    return this.mapRow(todo);
  }

  /**
   * Reorders tasks or subtasks within `(this.listId, parentId)` using slot-preserving merge
   * and normalizes `sort_order` densely (`0..n-1`) for all siblings in that scope.
   */
  async reorder(orderedIds: string[], parentId: string | null = null): Promise<Todo[]> {
    const normalizedParentId = parentId && parentId.trim() ? parentId.trim() : null;
    if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
      throw new InvalidReorderTaskIdsError();
    }
    const seenRequested = new Set<string>();
    for (const rawId of orderedIds) {
      if (typeof rawId !== 'string' || !rawId.trim() || seenRequested.has(rawId)) {
        throw new InvalidReorderTaskIdsError();
      }
      seenRequested.add(rawId);
    }

    const { results: scopeRows } = await this.db
      .prepare(
        normalizedParentId
          ? 'SELECT id, sort_order FROM todos WHERE list_id = ? AND parent_id = ? ORDER BY CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END ASC, sort_order ASC, created_at DESC, id ASC'
          : 'SELECT id, sort_order FROM todos WHERE list_id = ? AND parent_id IS NULL ORDER BY CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END ASC, sort_order ASC, created_at DESC, id ASC',
      )
      .bind(...(normalizedParentId ? [this.listId, normalizedParentId] : [this.listId]))
      .all<{ id: string; sort_order: number | null }>();

    const scopeIds = new Set(scopeRows.map((r) => r.id));
    const validOrderedIds = orderedIds.filter((id) => scopeIds.has(id));
    if (validOrderedIds.length === 0) {
      throw new InvalidReorderTaskIdsError();
    }
    const validSet = new Set(validOrderedIds);

    const mergedIds: string[] = [];
    let queueIdx = 0;
    for (const row of scopeRows) {
      if (validSet.has(row.id)) {
        mergedIds.push(validOrderedIds[queueIdx++]);
      } else {
        mergedIds.push(row.id);
      }
    }

    const currentOrderById = new Map(
      scopeRows.map((r) => [
        r.id,
        r.sort_order !== null && r.sort_order !== undefined ? r.sort_order : null,
      ]),
    );
    const changedEntries: Array<{ id: string; sortOrder: number }> = [];
    mergedIds.forEach((id, index) => {
      if (currentOrderById.get(id) !== index) {
        changedEntries.push({ id, sortOrder: index });
      }
    });
    if (changedEntries.length === 0) {
      return await this.list();
    }
    const payloadJson = JSON.stringify(changedEntries);
    const updateStmt = this.db
      .prepare(
        `UPDATE todos
         SET sort_order = (
           SELECT CAST(json_extract(je.value, '$.sortOrder') AS INTEGER)
           FROM json_each(?) AS je
           WHERE json_extract(je.value, '$.id') = todos.id
         )
         WHERE list_id = ?
           AND parent_id IS ?
           AND id IN (SELECT json_extract(je.value, '$.id') FROM json_each(?) AS je)`,
      )
      .bind(payloadJson, this.listId, normalizedParentId, payloadJson);
    await this.runBatch([
      updateStmt,
      prepareBumpListRevision(this.db, this.listId, { onlyIfPreviousChanged: true }),
    ]);
    return await this.list();
  }

  /**
   * Removes all completed todos from storage
   * @returns Promise resolving to true when rows changed and revision bumped
   */
  async clearCompleted(): Promise<boolean> {
    const promoteStmts = await buildPromoteOrphanedSubtasksStatements(this.db, this.listId);
    const writeStatements: D1PreparedStatement[] = [
      ...promoteStmts,
      this.db.prepare('DELETE FROM todos WHERE list_id = ? AND completed = 1').bind(this.listId),
    ];
    const results = await this.runBatch([
      ...writeStatements,
      prepareBumpListRevision(this.db, this.listId, { onlyIfPreviousChanged: true }),
    ]);
    return results.slice(0, writeStatements.length).some(hasStatementChanged);
  }
}
