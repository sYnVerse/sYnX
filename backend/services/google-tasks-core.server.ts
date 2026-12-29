/**
 * Core types, quota accounting, session management, queue helpers, and list-link
 * lifecycle shared by Google Tasks push, pull, import, and cron modules.
 */

import {
  GOOGLE_TASKS_DAILY_USER_QUOTA,
  buildGoogleTaskNotesMetadata,
  computeGoogleSyncRetryDelayMs,
  formatDueRfc3339,
  formatGoogleListTitle,
  formatReminderDateInZone,
  getUtcDateKey,
  mergeGoogleTaskNotes,
} from '@synx/shared';
import { decryptGoogleToken } from './google-crypto.server';
import {
  GoogleApiError,
  createGoogleTaskList,
  getGoogleTasksConfig,
  patchGoogleTaskList,
  refreshGoogleAccessToken,
  type GoogleTasksConfig,
} from './google-tasks-client.server';
import type { ListSyncDO } from '../durable-objects/list-sync-do';
import type { ApnsEnv } from './apns.server';

export interface GoogleTasksEnv extends ApnsEnv {
  DB: D1Database;
  LIST_SYNC_DO?: DurableObjectNamespace<ListSyncDO>;
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
  GOOGLE_TASKS_CLIENT_ID?: string;
  GOOGLE_TASKS_CLIENT_SECRET?: string;
  GOOGLE_TASKS_TOKEN_KEY?: string;
  GOOGLE_TASKS_REDIRECT_URI?: string;
}

export type WaitUntilCtx =
  | {
      waitUntil?: (promise: Promise<unknown>) => void;
    }
  | null
  | undefined;

export type GoogleConnectionRow = {
  user_id: string;
  google_account_id: string;
  google_email: string | null;
  encrypted_refresh_token: string;
  scope: string;
  sync_enabled: number;
  needs_reconnect: number;
  last_sync_at: number | null;
  last_pull_at: number | null;
  last_pull_changed_at: number | null;
  last_error: string | null;
  last_error_at: number | null;
  daily_request_date: string | null;
  daily_request_count: number;
  connected_at: number;
  updated_at: number;
};

export type GoogleListLinkRow = {
  list_id: string;
  user_id: string;
  google_list_id: string;
  google_list_title: string;
  sync_enabled: number;
  is_imported: number;
  last_updated_min: string | null;
  last_synced_at: number | null;
  last_error: string | null;
};

export type GoogleTaskLinkRow = {
  todo_id: string;
  user_id: string;
  list_id: string;
  google_list_id: string;
  google_task_id: string;
  etag: string | null;
  synced_text: string | null;
  synced_due_date: string | null;
  synced_completed: number;
  synced_parent_id: string | null;
  synced_notes_meta: string | null;
  last_synced_at: number;
};

export type SyncQueueRow = {
  id: string;
  user_id: string;
  op_type: 'push_todo' | 'delete_todo' | 'push_list' | 'delete_list' | 'pull_user';
  list_id: string | null;
  todo_id: string | null;
  google_list_id: string | null;
  google_task_id: string | null;
  attempts: number;
  next_retry_at: number;
  last_error: string | null;
  created_at: number;
  updated_at: number;
};

export type ListEligibilityRow = {
  id: string;
  name: string;
  owner_id: string;
  is_wishlist: number | null;
  archived_at: number | null;
};

export type TodoSyncRow = {
  id: string;
  list_id: string;
  text: string;
  completed: number;
  created_at: number;
  updated_at: number | null;
  priority: string | null;
  reminder_at: number | null;
  parent_id: string | null;
  recurrence: string | null;
  duration_minutes: number | null;
};

export interface SessionTokenCache {
  accessToken: string;
  config: GoogleTasksConfig;
  userId: string;
  timeZone: string | null;
}

export interface SyncRuntime {
  db: D1Database;
  env: GoogleTasksEnv;
  ctx?: WaitUntilCtx;
  now: number;
}

const ACCESS_TOKEN_BUFFER_MS = 60 * 1000;
const DEFAULT_ACCESS_TOKEN_TTL_SECONDS = 3600;
export const MAX_ACCESS_TOKEN_CACHE_ENTRIES = 500;
const accessTokenCache = new Map<string, { accessToken: string; expiresAt: number }>();

function evictForCacheInsert(input: { now: number }): void {
  if (accessTokenCache.size < MAX_ACCESS_TOKEN_CACHE_ENTRIES) return;
  for (const [key, entry] of accessTokenCache) {
    if (entry.expiresAt <= input.now) accessTokenCache.delete(key);
  }
  if (accessTokenCache.size < MAX_ACCESS_TOKEN_CACHE_ENTRIES) return;
  const oldestKey = accessTokenCache.keys().next().value;
  if (oldestKey !== undefined) accessTokenCache.delete(oldestKey);
}

export function clearGoogleAccessTokenCache(userId?: string): void {
  if (userId) {
    accessTokenCache.delete(userId);
  } else {
    accessTokenCache.clear();
  }
}

function getCachedAccessToken(input: { userId: string; now: number }): string | null {
  const cached = accessTokenCache.get(input.userId);
  if (!cached) return null;
  if (cached.expiresAt <= input.now) {
    accessTokenCache.delete(input.userId);
    return null;
  }
  return cached.accessToken;
}

function cacheAccessToken(input: {
  userId: string;
  tokenRes: { access_token: string; expires_in?: number };
  now: number;
}): string {
  const rawTtlSec = input.tokenRes.expires_in;
  const ttlMs =
    typeof rawTtlSec === 'number' && Number.isFinite(rawTtlSec) && rawTtlSec > 0
      ? rawTtlSec * 1000
      : DEFAULT_ACCESS_TOKEN_TTL_SECONDS * 1000;
  const expiresAt = input.now + ttlMs - ACCESS_TOKEN_BUFFER_MS;
  accessTokenCache.delete(input.userId);
  if (expiresAt > input.now) {
    evictForCacheInsert({ now: input.now });
    accessTokenCache.set(input.userId, { accessToken: input.tokenRes.access_token, expiresAt });
  }
  return input.tokenRes.access_token;
}

export class QuotaExceededError extends Error {
  constructor() {
    super('Daily Google Tasks sync quota reached');
    this.name = 'QuotaExceededError';
  }
}

export function runGoogleTaskAsync(ctx: WaitUntilCtx, work: Promise<unknown>): void {
  const guarded = work.catch((err) => {
    console.error('[GoogleTasks] Async task failed:', err);
  });
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(guarded);
  }
}

export function getGoogleConnection(
  db: D1Database,
  userId: string,
): Promise<GoogleConnectionRow | null> {
  return db
    .prepare('SELECT * FROM google_connections WHERE user_id = ?')
    .bind(userId)
    .first<GoogleConnectionRow>();
}

async function getUserTimeZone(db: D1Database, userId: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT time_zone FROM user_settings WHERE user_id = ?')
    .bind(userId)
    .first<{ time_zone: string | null }>();
  return row?.time_zone ?? null;
}

function formatErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.slice(0, 300);
}

export async function recordConnectionError(input: {
  db: D1Database;
  userId: string;
  error: unknown;
  now?: number;
}): Promise<void> {
  const now = input.now ?? Date.now();
  const isInvalidGrant = input.error instanceof GoogleApiError && input.error.isInvalidGrant;
  const isUnauthorized = input.error instanceof GoogleApiError && input.error.status === 401;
  if (isInvalidGrant || isUnauthorized) {
    clearGoogleAccessTokenCache(input.userId);
  }
  const needsReconnect = isInvalidGrant ? 1 : 0;
  await input.db
    .prepare(
      `UPDATE google_connections
       SET last_error = ?, last_error_at = ?,
           needs_reconnect = CASE WHEN ? = 1 THEN 1 ELSE needs_reconnect END,
           updated_at = ?
       WHERE user_id = ?`,
    )
    .bind(formatErrorMessage(input.error), now, needsReconnect, now, input.userId)
    .run();
}

export async function clearConnectionError(input: {
  db: D1Database;
  userId: string;
  now?: number;
}): Promise<void> {
  const now = input.now ?? Date.now();
  await input.db
    .prepare(
      `UPDATE google_connections
       SET last_error = NULL, last_error_at = NULL, last_sync_at = ?, updated_at = ?
       WHERE user_id = ?`,
    )
    .bind(now, now, input.userId)
    .run();
}

export async function consumeGoogleQuota(input: {
  db: D1Database;
  userId: string;
  now?: number;
  cost?: number;
}): Promise<boolean> {
  const now = input.now ?? Date.now();
  const cost = input.cost ?? 1;
  const today = getUtcDateKey(now);
  const res = await input.db
    .prepare(
      `UPDATE google_connections
       SET daily_request_count = CASE
             WHEN daily_request_date = ? THEN daily_request_count + ?
             ELSE ?
           END,
           daily_request_date = ?,
           updated_at = ?
       WHERE user_id = ?
         AND (
           daily_request_date IS NULL
           OR daily_request_date != ?
           OR daily_request_count + ? <= ?
         )`,
    )
    .bind(today, cost, cost, today, now, input.userId, today, cost, GOOGLE_TASKS_DAILY_USER_QUOTA)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function ensureQuota(
  runtime: Pick<SyncRuntime, 'db' | 'now'>,
  userId: string,
): Promise<void> {
  const ok = await consumeGoogleQuota({ db: runtime.db, userId, now: runtime.now, cost: 1 });
  if (!ok) throw new QuotaExceededError();
}

function isDailyQuotaExhausted(conn: GoogleConnectionRow, now: number): boolean {
  return (
    conn.daily_request_date === getUtcDateKey(now) &&
    (conn.daily_request_count ?? 0) >= GOOGLE_TASKS_DAILY_USER_QUOTA
  );
}

async function resolveAccessToken(input: {
  runtime: SyncRuntime;
  conn: GoogleConnectionRow;
  config: GoogleTasksConfig;
  userId: string;
}): Promise<string | null> {
  const { runtime, conn, config, userId } = input;
  const cachedToken = getCachedAccessToken({ userId, now: runtime.now });
  if (cachedToken) return cachedToken;

  let refreshToken: string;
  try {
    refreshToken = await decryptGoogleToken({
      value: conn.encrypted_refresh_token,
      secret: config.tokenKey,
    });
  } catch (err) {
    clearGoogleAccessTokenCache(userId);
    await recordConnectionError({ db: runtime.db, userId, error: err, now: runtime.now });
    return null;
  }

  try {
    const tokenRes = await refreshGoogleAccessToken({ config, refreshToken });
    return cacheAccessToken({ userId, tokenRes, now: runtime.now });
  } catch (err) {
    clearGoogleAccessTokenCache(userId);
    await recordConnectionError({ db: runtime.db, userId, error: err, now: runtime.now });
    throw err;
  }
}

function isConnectionActive(conn: GoogleConnectionRow | null): conn is GoogleConnectionRow {
  return Boolean(conn && conn.sync_enabled && !conn.needs_reconnect);
}

export async function openSyncSession(
  runtime: SyncRuntime,
  userId: string,
): Promise<SessionTokenCache | null> {
  const config = getGoogleTasksConfig(runtime.env);
  if (!config) return null;
  const conn = await getGoogleConnection(runtime.db, userId);
  if (!isConnectionActive(conn)) {
    clearGoogleAccessTokenCache(userId);
    return null;
  }
  if (isDailyQuotaExhausted(conn, runtime.now)) throw new QuotaExceededError();

  const accessToken = await resolveAccessToken({ runtime, conn, config, userId });
  if (!accessToken) return null;
  const timeZone = await getUserTimeZone(runtime.db, userId);
  return { accessToken, config, userId, timeZone };
}

export function isSentinelGoogleListId(googleListId: string | null | undefined): boolean {
  if (!googleListId) return false;
  return googleListId.startsWith('disabled:') || googleListId.startsWith('pending:');
}

export function isListEligibleForSync(row: ListEligibilityRow, userId: string): boolean {
  return row.owner_id === userId && !row.is_wishlist && row.archived_at == null;
}

function getListEligibility(
  db: D1Database,
  listId: string,
  userId: string,
): Promise<ListEligibilityRow | null> {
  return db
    .prepare(
      `SELECT l.id, l.name, l.owner_id, l.is_wishlist, la.archived_at
       FROM lists l
       LEFT JOIN list_archives la ON la.list_id = l.id AND la.user_id = ?
       WHERE l.id = ?`,
    )
    .bind(userId, listId)
    .first<ListEligibilityRow>();
}

export interface EnqueueSyncOpInput {
  userId: string;
  opType: SyncQueueRow['op_type'];
  listId?: string | null;
  todoId?: string | null;
  googleListId?: string | null;
  googleTaskId?: string | null;
  lastError?: string | null;
  attempts?: number;
  nextRetryAt?: number;
}

async function deduplicateQueueOp(db: D1Database, op: EnqueueSyncOpInput): Promise<void> {
  if (op.opType === 'push_todo' && op.todoId) {
    await db
      .prepare(
        "DELETE FROM google_sync_queue WHERE user_id = ? AND op_type = 'push_todo' AND todo_id = ?",
      )
      .bind(op.userId, op.todoId)
      .run();
  } else if (op.opType === 'push_list' && op.listId) {
    await db
      .prepare(
        "DELETE FROM google_sync_queue WHERE user_id = ? AND op_type = 'push_list' AND list_id = ?",
      )
      .bind(op.userId, op.listId)
      .run();
  } else if (op.opType === 'pull_user') {
    await db
      .prepare("DELETE FROM google_sync_queue WHERE user_id = ? AND op_type = 'pull_user'")
      .bind(op.userId)
      .run();
  }
}

export async function enqueueSyncOp(
  db: D1Database,
  op: EnqueueSyncOpInput,
  now: number = Date.now(),
): Promise<void> {
  await deduplicateQueueOp(db, op);
  const attempts = op.attempts ?? 0;
  const nextRetryAt = op.nextRetryAt ?? now + computeGoogleSyncRetryDelayMs(attempts);
  await db
    .prepare(
      `INSERT INTO google_sync_queue (
         id, user_id, op_type, list_id, todo_id, google_list_id, google_task_id,
         attempts, next_retry_at, last_error, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      op.userId,
      op.opType,
      op.listId ?? null,
      op.todoId ?? null,
      op.googleListId ?? null,
      op.googleTaskId ?? null,
      attempts,
      nextRetryAt,
      op.lastError ? op.lastError.slice(0, 300) : null,
      now,
      now,
    )
    .run();
}

async function createAndStoreListLink(input: {
  runtime: SyncRuntime;
  session: SessionTokenCache;
  listId: string;
  title: string;
}): Promise<GoogleListLinkRow> {
  const { runtime, session, listId, title } = input;
  await ensureQuota(runtime, session.userId);
  const created = await createGoogleTaskList({ accessToken: session.accessToken, title });
  await runtime.db
    .prepare(
      `INSERT INTO google_list_links (
         list_id, user_id, google_list_id, google_list_title, sync_enabled, is_imported,
         last_updated_min, last_synced_at, last_error
       ) VALUES (?, ?, ?, ?, 1, 0, NULL, ?, NULL)
       ON CONFLICT(list_id) DO UPDATE SET
         google_list_id = excluded.google_list_id,
         google_list_title = excluded.google_list_title,
         sync_enabled = 1,
         last_synced_at = excluded.last_synced_at,
         last_error = NULL`,
    )
    .bind(listId, session.userId, created.id, title, runtime.now)
    .run();
  return {
    list_id: listId,
    user_id: session.userId,
    google_list_id: created.id,
    google_list_title: title,
    sync_enabled: 1,
    is_imported: 0,
    last_updated_min: null,
    last_synced_at: runtime.now,
    last_error: null,
  };
}

async function renameExistingListLink(input: {
  runtime: SyncRuntime;
  session: SessionTokenCache;
  existing: GoogleListLinkRow;
  title: string;
}): Promise<GoogleListLinkRow> {
  const { runtime, session, existing, title } = input;
  await ensureQuota(runtime, session.userId);
  try {
    await patchGoogleTaskList({
      ref: { accessToken: session.accessToken, googleListId: existing.google_list_id },
      title,
    });
  } catch (err) {
    if (err instanceof GoogleApiError && err.isNotFound) {
      await runtime.db
        .prepare('DELETE FROM google_task_links WHERE list_id = ?')
        .bind(existing.list_id)
        .run();
      return createAndStoreListLink({ runtime, session, listId: existing.list_id, title });
    }
    throw err;
  }
  await runtime.db
    .prepare(
      'UPDATE google_list_links SET google_list_title = ?, last_synced_at = ?, last_error = NULL WHERE list_id = ?',
    )
    .bind(title, runtime.now, existing.list_id)
    .run();
  return { ...existing, google_list_title: title, last_synced_at: runtime.now, last_error: null };
}

export async function ensureGoogleListLink(input: {
  runtime: SyncRuntime;
  session: SessionTokenCache;
  listId: string;
  createIfMissing?: boolean;
}): Promise<GoogleListLinkRow | null> {
  const { runtime, session, listId, createIfMissing = false } = input;
  const listRow = await getListEligibility(runtime.db, listId, session.userId);
  if (!listRow || !isListEligibleForSync(listRow, session.userId)) return null;

  const existing = await runtime.db
    .prepare('SELECT * FROM google_list_links WHERE list_id = ?')
    .bind(listId)
    .first<GoogleListLinkRow>();
  if (!existing) {
    if (!createIfMissing) return null;
    return createAndStoreListLink({
      runtime,
      session,
      listId,
      title: formatGoogleListTitle(listRow.name),
    });
  }
  if (!existing.sync_enabled) return null;

  const title = existing.is_imported
    ? listRow.name.trim() || existing.google_list_title
    : formatGoogleListTitle(listRow.name);

  if (existing.google_list_id.startsWith('pending:')) {
    return createAndStoreListLink({ runtime, session, listId, title });
  }
  if (existing.google_list_title === title) return existing;
  return renameExistingListLink({ runtime, session, existing, title });
}

export function buildRemotePayloadForTodo(input: {
  todo: TodoSyncRow;
  timeZone: string | null;
  existingNotes?: string | null;
}) {
  const { todo, timeZone, existingNotes } = input;
  const dueDate =
    todo.reminder_at != null && Number.isFinite(todo.reminder_at)
      ? formatReminderDateInZone({ epochMs: todo.reminder_at, timeZone })
      : null;
  const metaLine = buildGoogleTaskNotesMetadata({
    reminderAt: todo.reminder_at,
    durationMinutes: todo.duration_minutes,
    priority: todo.priority,
    recurrence: todo.recurrence,
    timeZone,
  });
  const notes = mergeGoogleTaskNotes({ existingNotes, metaLine });
  const completed = Boolean(todo.completed);
  return {
    dueDate,
    metaLine,
    completed,
    payload: {
      title: todo.text,
      notes: notes || null,
      due: dueDate ? formatDueRfc3339(dueDate) : null,
      status: completed ? ('completed' as const) : ('needsAction' as const),
      completed: completed ? new Date().toISOString() : null,
    },
  };
}

export async function upsertTaskLinkRow(input: {
  db: D1Database;
  todoId: string;
  userId: string;
  listId: string;
  googleListId: string;
  googleTaskId: string;
  etag: string | null;
  text: string;
  dueDate: string | null;
  completed: boolean;
  parentId: string | null;
  metaLine: string | null;
  now: number;
}): Promise<void> {
  await input.db
    .prepare(
      `INSERT INTO google_task_links (
         todo_id, user_id, list_id, google_list_id, google_task_id, etag,
         synced_text, synced_due_date, synced_completed, synced_parent_id,
         synced_notes_meta, last_synced_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(todo_id) DO UPDATE SET
         list_id = excluded.list_id,
         google_list_id = excluded.google_list_id,
         google_task_id = excluded.google_task_id,
         etag = excluded.etag,
         synced_text = excluded.synced_text,
         synced_due_date = excluded.synced_due_date,
         synced_completed = excluded.synced_completed,
         synced_parent_id = excluded.synced_parent_id,
         synced_notes_meta = excluded.synced_notes_meta,
         last_synced_at = excluded.last_synced_at`,
    )
    .bind(
      input.todoId,
      input.userId,
      input.listId,
      input.googleListId,
      input.googleTaskId,
      input.etag,
      input.text,
      input.dueDate,
      input.completed ? 1 : 0,
      input.parentId,
      input.metaLine,
      input.now,
    )
    .run();
}
