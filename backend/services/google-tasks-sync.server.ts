/**
 * Server-side Google Tasks two-way sync engine (issue #203).
 *
 * Design guarantees:
 * - All Google API calls run asynchronously (in `ctx.waitUntil` or cron) so
 *   opening the web/mobile app and saving tasks never wait on Google latency.
 * - Echo suppression: pulls apply changes with `reason: "google_tasks_sync"`
 *   so broadcast hooks never immediately push pulled changes back to Google.
 * - Repeating tasks: sYnX owns recurrence. When a repeating task is checked off
 *   in Google, sYnX advances it to its next occurrence and pushes the updated
 *   due date back to Google.
 * - Owner-only on shared lists; excludes archived and Wishlist lists by default.
 * - Per-user daily quota guard protects the Google Cloud project quota.
 */

import {
  GOOGLE_TASKS_CRON_PULL_INTERVAL_MS,
  GOOGLE_TASKS_DAILY_USER_QUOTA,
  GOOGLE_TASKS_MAX_RETRY_ATTEMPTS,
  GOOGLE_TASKS_PULL_COOLDOWN_MS,
  GOOGLE_TASKS_SYNC_REASON,
  applyGoogleDueDateToReminder,
  buildGoogleTaskNotesMetadata,
  computeGoogleSyncRetryDelayMs,
  formatDueRfc3339,
  formatGoogleListTitle,
  formatReminderDateInZone,
  getUtcDateKey,
  mergeGoogleTaskNotes,
  parseGoogleDueDate,
  resolveGoogleTaskConflict,
  stripGoogleListPrefix,
  type GoogleTaskListSummary,
  type GoogleTasksListSetting,
  type GoogleTasksStatus,
} from "@synx/shared";
import { decryptGoogleToken } from "./google-crypto.server";
import {
  GoogleApiError,
  createGoogleTaskList,
  deleteGoogleTask,
  deleteGoogleTaskList,
  getGoogleTask,
  getGoogleTasksConfig,
  insertGoogleTask,
  listGoogleTaskLists,
  listGoogleTasks,
  moveGoogleTask,
  patchGoogleTask,
  patchGoogleTaskList,
  refreshGoogleAccessToken,
  revokeGoogleToken,
  type GoogleTaskResource,
  type GoogleTasksConfig,
} from "./google-tasks-client.server";
import { TodoManager } from "./to-do-manager";
import {
  broadcastListUpdate,
  broadcastUserEvent,
} from "./list-sync-broadcast.server";
import type { ListSyncDO } from "../durable-objects/list-sync-do";

export interface GoogleTasksEnv {
  DB: D1Database;
  LIST_SYNC_DO?: DurableObjectNamespace<ListSyncDO>;
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
  GOOGLE_TASKS_CLIENT_ID?: string;
  GOOGLE_TASKS_CLIENT_SECRET?: string;
  GOOGLE_TASKS_TOKEN_KEY?: string;
  GOOGLE_TASKS_REDIRECT_URI?: string;
}

export type WaitUntilCtx = {
  waitUntil?: (promise: Promise<unknown>) => void;
} | null | undefined;

type GoogleConnectionRow = {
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

type GoogleListLinkRow = {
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

type GoogleTaskLinkRow = {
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

type SyncQueueRow = {
  id: string;
  user_id: string;
  op_type: "push_todo" | "delete_todo" | "push_list" | "delete_list" | "pull_user";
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

type ListEligibilityRow = {
  id: string;
  name: string;
  owner_id: string;
  is_wishlist: number | null;
  archived_at: number | null;
};

type TodoSyncRow = {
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

interface SessionTokenCache {
  accessToken: string;
  config: GoogleTasksConfig;
  userId: string;
  timeZone: string | null;
}

class QuotaExceededError extends Error {
  constructor() {
    super("Daily Google Tasks sync quota reached");
    this.name = "QuotaExceededError";
  }
}

export function runGoogleTaskAsync(ctx: WaitUntilCtx, work: Promise<unknown>): void {
  const guarded = work.catch((err) => {
    console.error("[GoogleTasks] Async task failed:", err);
  });
  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(guarded);
  }
}

async function getConnection(
  db: D1Database,
  userId: string
): Promise<GoogleConnectionRow | null> {
  return db
    .prepare("SELECT * FROM google_connections WHERE user_id = ?")
    .bind(userId)
    .first<GoogleConnectionRow>();
}

async function getUserTimeZone(db: D1Database, userId: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT time_zone FROM user_settings WHERE user_id = ?")
    .bind(userId)
    .first<{ time_zone: string | null }>();
  return row?.time_zone ?? null;
}

async function recordConnectionError(
  db: D1Database,
  userId: string,
  error: unknown,
  now: number = Date.now()
): Promise<void> {
  const message =
    error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300);
  const needsReconnect = error instanceof GoogleApiError && error.isInvalidGrant ? 1 : 0;
  await db
    .prepare(
      `UPDATE google_connections
       SET last_error = ?,
           last_error_at = ?,
           needs_reconnect = CASE WHEN ? = 1 THEN 1 ELSE needs_reconnect END,
           updated_at = ?
       WHERE user_id = ?`
    )
    .bind(message, now, needsReconnect, now, userId)
    .run();
}

async function clearConnectionError(
  db: D1Database,
  userId: string,
  now: number = Date.now()
): Promise<void> {
  await db
    .prepare(
      `UPDATE google_connections
       SET last_error = NULL,
           last_error_at = NULL,
           last_sync_at = ?,
           updated_at = ?
       WHERE user_id = ?`
    )
    .bind(now, now, userId)
    .run();
}

/**
 * Checks and increments the per-user daily Google API call counter.
 * Resets automatically on UTC date rollover.
 */
export async function consumeGoogleQuota(
  db: D1Database,
  userId: string,
  now: number = Date.now(),
  cost: number = 1
): Promise<boolean> {
  const today = getUtcDateKey(now);
  const res = await db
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
         )`
    )
    .bind(today, cost, cost, today, now, userId, today, cost, GOOGLE_TASKS_DAILY_USER_QUOTA)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

async function ensureQuota(db: D1Database, userId: string, now: number = Date.now()): Promise<void> {
  const ok = await consumeGoogleQuota(db, userId, now, 1);
  if (!ok) {
    throw new QuotaExceededError();
  }
}

async function openSyncSession(
  db: D1Database,
  env: GoogleTasksEnv,
  userId: string,
  now: number = Date.now()
): Promise<SessionTokenCache | null> {
  const config = getGoogleTasksConfig(env);
  if (!config) return null;
  const conn = await getConnection(db, userId);
  if (!conn || !conn.sync_enabled || conn.needs_reconnect) return null;

  let refreshToken: string;
  try {
    refreshToken = await decryptGoogleToken(conn.encrypted_refresh_token, config.tokenKey);
  } catch (err) {
    await recordConnectionError(db, userId, err, now);
    return null;
  }

  try {
    await ensureQuota(db, userId, now);
    const tokenRes = await refreshGoogleAccessToken({ config, refreshToken });
    const timeZone = await getUserTimeZone(db, userId);
    return {
      accessToken: tokenRes.access_token,
      config,
      userId,
      timeZone,
    };
  } catch (err) {
    await recordConnectionError(db, userId, err, now);
    throw err;
  }
}

function isListEligibleForSync(row: ListEligibilityRow, userId: string): boolean {
  if (row.owner_id !== userId) return false;
  if (row.is_wishlist) return false;
  if (row.archived_at != null) return false;
  return true;
}

async function getListEligibility(
  db: D1Database,
  listId: string,
  userId: string
): Promise<ListEligibilityRow | null> {
  return db
    .prepare(
      `SELECT l.id, l.name, l.owner_id, l.is_wishlist, la.archived_at
       FROM lists l
       LEFT JOIN list_archives la ON la.list_id = l.id AND la.user_id = ?
       WHERE l.id = ?`
    )
    .bind(userId, listId)
    .first<ListEligibilityRow>();
}

async function enqueueSyncOp(
  db: D1Database,
  op: {
    userId: string;
    opType: SyncQueueRow["op_type"];
    listId?: string | null;
    todoId?: string | null;
    googleListId?: string | null;
    googleTaskId?: string | null;
    lastError?: string | null;
    attempts?: number;
    nextRetryAt?: number;
  },
  now: number = Date.now()
): Promise<void> {
  // Deduplicate identical pending ops to keep queue compact.
  if (op.opType === "push_todo" && op.todoId) {
    await db
      .prepare(
        "DELETE FROM google_sync_queue WHERE user_id = ? AND op_type = 'push_todo' AND todo_id = ?"
      )
      .bind(op.userId, op.todoId)
      .run();
  } else if (op.opType === "push_list" && op.listId) {
    await db
      .prepare(
        "DELETE FROM google_sync_queue WHERE user_id = ? AND op_type = 'push_list' AND list_id = ?"
      )
      .bind(op.userId, op.listId)
      .run();
  } else if (op.opType === "pull_user") {
    await db
      .prepare("DELETE FROM google_sync_queue WHERE user_id = ? AND op_type = 'pull_user'")
      .bind(op.userId)
      .run();
  }

  const attempts = op.attempts ?? 0;
  const nextRetryAt = op.nextRetryAt ?? now + computeGoogleSyncRetryDelayMs(attempts);
  await db
    .prepare(
      `INSERT INTO google_sync_queue (
         id, user_id, op_type, list_id, todo_id, google_list_id, google_task_id,
         attempts, next_retry_at, last_error, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
      now
    )
    .run();
}

async function ensureGoogleListLink(
  db: D1Database,
  session: SessionTokenCache,
  listId: string,
  now: number = Date.now()
): Promise<GoogleListLinkRow | null> {
  const listRow = await getListEligibility(db, listId, session.userId);
  if (!listRow || !isListEligibleForSync(listRow, session.userId)) return null;

  const existing = await db
    .prepare("SELECT * FROM google_list_links WHERE list_id = ?")
    .bind(listId)
    .first<GoogleListLinkRow>();

  if (existing && !existing.sync_enabled) {
    return null;
  }

  const desiredTitle = existing?.is_imported
    ? listRow.name.trim() || existing.google_list_title
    : formatGoogleListTitle(listRow.name);

  if (existing) {
    if (existing.google_list_title !== desiredTitle) {
      await ensureQuota(db, session.userId, now);
      try {
        await patchGoogleTaskList(session.accessToken, existing.google_list_id, desiredTitle);
      } catch (err) {
        if (err instanceof GoogleApiError && err.isNotFound) {
          await ensureQuota(db, session.userId, now);
          const recreated = await createGoogleTaskList(session.accessToken, desiredTitle);
          await db
            .prepare(
              `UPDATE google_list_links
               SET google_list_id = ?, google_list_title = ?, last_updated_min = NULL,
                   last_synced_at = ?, last_error = NULL
               WHERE list_id = ?`
            )
            .bind(recreated.id, desiredTitle, now, listId)
            .run();
          await db.prepare("DELETE FROM google_task_links WHERE list_id = ?").bind(listId).run();
          return {
            ...existing,
            google_list_id: recreated.id,
            google_list_title: desiredTitle,
            last_updated_min: null,
            last_synced_at: now,
            last_error: null,
          };
        }
        throw err;
      }
      await db
        .prepare(
          `UPDATE google_list_links
           SET google_list_title = ?, last_synced_at = ?, last_error = NULL
           WHERE list_id = ?`
        )
        .bind(desiredTitle, now, listId)
        .run();
      return {
        ...existing,
        google_list_title: desiredTitle,
        last_synced_at: now,
        last_error: null,
      };
    }
    return existing;
  }

  await ensureQuota(db, session.userId, now);
  const created = await createGoogleTaskList(session.accessToken, desiredTitle);
  await db
    .prepare(
      `INSERT INTO google_list_links (
         list_id, user_id, google_list_id, google_list_title, sync_enabled, is_imported,
         last_updated_min, last_synced_at, last_error
       ) VALUES (?, ?, ?, ?, 1, 0, NULL, ?, NULL)
       ON CONFLICT(list_id) DO UPDATE SET
         google_list_id = excluded.google_list_id,
         google_list_title = excluded.google_list_title,
         last_synced_at = excluded.last_synced_at,
         last_error = NULL`
    )
    .bind(listId, session.userId, created.id, desiredTitle, now)
    .run();

  return {
    list_id: listId,
    user_id: session.userId,
    google_list_id: created.id,
    google_list_title: desiredTitle,
    sync_enabled: 1,
    is_imported: 0,
    last_updated_min: null,
    last_synced_at: now,
    last_error: null,
  };
}

function buildRemotePayloadForTodo(
  todo: TodoSyncRow,
  timeZone: string | null,
  existingNotes?: string | null
) {
  const dueDate =
    todo.reminder_at != null && Number.isFinite(todo.reminder_at)
      ? formatReminderDateInZone(todo.reminder_at, timeZone)
      : null;
  const metaLine = buildGoogleTaskNotesMetadata({
    reminderAt: todo.reminder_at,
    durationMinutes: todo.duration_minutes,
    priority: todo.priority,
    recurrence: todo.recurrence,
    timeZone,
  });
  const notes = mergeGoogleTaskNotes(existingNotes, metaLine);
  const completed = Boolean(todo.completed);
  return {
    dueDate,
    metaLine,
    completed,
    payload: {
      title: todo.text,
      notes: notes || null,
      due: dueDate ? formatDueRfc3339(dueDate) : null,
      status: completed ? ("completed" as const) : ("needsAction" as const),
      completed: completed ? new Date().toISOString() : null,
    },
  };
}

async function pushTodoWithSession(
  db: D1Database,
  session: SessionTokenCache,
  todoId: string,
  now: number = Date.now(),
  visited: Set<string> = new Set()
): Promise<boolean> {
  if (visited.has(todoId)) return false;
  visited.add(todoId);

  const todo = await db
    .prepare(
      `SELECT id, list_id, text, completed, created_at, updated_at, priority,
              reminder_at, parent_id, recurrence, duration_minutes
       FROM todos WHERE id = ?`
    )
    .bind(todoId)
    .first<TodoSyncRow>();
  if (!todo) return false;

  const listLink = await ensureGoogleListLink(db, session, todo.list_id, now);
  if (!listLink) return false;

  let parentGoogleTaskId: string | null = null;
  if (todo.parent_id) {
    let parentLink = await db
      .prepare("SELECT * FROM google_task_links WHERE todo_id = ?")
      .bind(todo.parent_id)
      .first<GoogleTaskLinkRow>();
    if (!parentLink || parentLink.google_list_id !== listLink.google_list_id) {
      await pushTodoWithSession(db, session, todo.parent_id, now, visited);
      parentLink = await db
        .prepare("SELECT * FROM google_task_links WHERE todo_id = ?")
        .bind(todo.parent_id)
        .first<GoogleTaskLinkRow>();
    }
    if (parentLink && parentLink.google_list_id === listLink.google_list_id) {
      parentGoogleTaskId = parentLink.google_task_id;
    }
  }

  const existingLink = await db
    .prepare("SELECT * FROM google_task_links WHERE todo_id = ?")
    .bind(todoId)
    .first<GoogleTaskLinkRow>();

  // If the task moved between sYnX lists, delete old Google task and re-insert into the new list.
  if (existingLink && existingLink.google_list_id !== listLink.google_list_id) {
    await ensureQuota(db, session.userId, now);
    await deleteGoogleTask(
      session.accessToken,
      existingLink.google_list_id,
      existingLink.google_task_id
    );
    await db.prepare("DELETE FROM google_task_links WHERE todo_id = ?").bind(todoId).run();
  }

  const activeLink =
    existingLink && existingLink.google_list_id === listLink.google_list_id
      ? existingLink
      : null;

  let existingNotes: string | null = null;
  if (activeLink) {
    await ensureQuota(db, session.userId, now);
    const remoteCurrent = await getGoogleTask(
      session.accessToken,
      activeLink.google_list_id,
      activeLink.google_task_id
    );
    if (!remoteCurrent || remoteCurrent.deleted) {
      await db.prepare("DELETE FROM google_task_links WHERE todo_id = ?").bind(todoId).run();
      return pushTodoWithSession(db, session, todoId, now, new Set([...visited].filter((v) => v !== todoId)));
    }
    existingNotes = remoteCurrent.notes ?? null;
  }

  const { dueDate, metaLine, completed, payload } = buildRemotePayloadForTodo(
    todo,
    session.timeZone,
    existingNotes
  );

  let saved: GoogleTaskResource;
  if (activeLink) {
    await ensureQuota(db, session.userId, now);
    saved = await patchGoogleTask(
      session.accessToken,
      activeLink.google_list_id,
      activeLink.google_task_id,
      payload
    );
    if ((activeLink.synced_parent_id ?? null) !== (todo.parent_id ?? null)) {
      await ensureQuota(db, session.userId, now);
      saved = await moveGoogleTask(
        session.accessToken,
        activeLink.google_list_id,
        activeLink.google_task_id,
        parentGoogleTaskId
      );
    }
  } else {
    await ensureQuota(db, session.userId, now);
    saved = await insertGoogleTask(
      session.accessToken,
      listLink.google_list_id,
      payload,
      parentGoogleTaskId
    );
  }

  await db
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
         last_synced_at = excluded.last_synced_at`
    )
    .bind(
      todoId,
      session.userId,
      todo.list_id,
      listLink.google_list_id,
      saved.id,
      saved.etag ?? null,
      todo.text,
      dueDate,
      completed ? 1 : 0,
      todo.parent_id ?? null,
      metaLine || null,
      now
    )
    .run();

  return true;
}

async function pushAllListTodosWithSession(
  db: D1Database,
  session: SessionTokenCache,
  listId: string,
  now: number = Date.now()
): Promise<void> {
  const listLink = await ensureGoogleListLink(db, session, listId, now);
  if (!listLink) return;

  const { results } = await db
    .prepare(
      `SELECT id, list_id, text, completed, created_at, updated_at, priority,
              reminder_at, parent_id, recurrence, duration_minutes
       FROM todos
       WHERE list_id = ?
       ORDER BY CASE WHEN parent_id IS NULL THEN 0 ELSE 1 END, created_at ASC`
    )
    .bind(listId)
    .all<TodoSyncRow>();

  for (const todo of results || []) {
    await pushTodoWithSession(db, session, todo.id, now);
  }
}

export async function pushListToGoogle(
  db: D1Database,
  env: GoogleTasksEnv,
  userId: string,
  listId: string,
  now: number = Date.now()
): Promise<void> {
  try {
    const session = await openSyncSession(db, env, userId, now);
    if (!session) return;
    await pushAllListTodosWithSession(db, session, listId, now);
    await clearConnectionError(db, userId, now);
  } catch (err) {
    if (err instanceof QuotaExceededError) return;
    await recordConnectionError(db, userId, err, now);
    if (err instanceof GoogleApiError && err.isRetryable) {
      await enqueueSyncOp(db, {
        userId,
        opType: "push_list",
        listId,
        lastError: err.message,
      }, now);
    }
  }
}

export async function captureAndEnqueueTodoDeletes(
  db: D1Database,
  ctx: WaitUntilCtx,
  env: GoogleTasksEnv,
  todoIds: readonly string[],
  now: number = Date.now()
): Promise<void> {
  if (!todoIds.length || !getGoogleTasksConfig(env)) return;
  const uniqueIds = [...new Set(todoIds)].filter(Boolean);
  if (!uniqueIds.length) return;

  const rows: GoogleTaskLinkRow[] = [];
  for (let i = 0; i < uniqueIds.length; i += 50) {
    const chunk = uniqueIds.slice(i, i + 50);
    const placeholders = chunk.map(() => "?").join(", ");
    const { results } = await db
      .prepare(`SELECT * FROM google_task_links WHERE todo_id IN (${placeholders})`)
      .bind(...chunk)
      .all<GoogleTaskLinkRow>();
    if (results?.length) rows.push(...results);
  }
  if (!rows.length) return;

  for (const link of rows) {
    await enqueueSyncOp(
      db,
      {
        userId: link.user_id,
        opType: "delete_todo",
        listId: link.list_id,
        todoId: link.todo_id,
        googleListId: link.google_list_id,
        googleTaskId: link.google_task_id,
        nextRetryAt: now,
      },
      now
    );
  }

  runGoogleTaskAsync(ctx, processUserDeleteOps(db, env, rows, now));
}

export async function captureAndEnqueueListDelete(
  db: D1Database,
  ctx: WaitUntilCtx,
  env: GoogleTasksEnv,
  listId: string,
  now: number = Date.now()
): Promise<void> {
  if (!listId || !getGoogleTasksConfig(env)) return;
  const link = await db
    .prepare("SELECT * FROM google_list_links WHERE list_id = ?")
    .bind(listId)
    .first<GoogleListLinkRow>();
  if (!link || link.google_list_id.startsWith("disabled:")) return;

  await enqueueSyncOp(
    db,
    {
      userId: link.user_id,
      opType: "delete_list",
      listId: link.list_id,
      googleListId: link.google_list_id,
      nextRetryAt: now,
    },
    now
  );

  runGoogleTaskAsync(
    ctx,
    (async () => {
      try {
        const session = await openSyncSession(db, env, link.user_id, now);
        if (!session) return;
        await ensureQuota(db, link.user_id, now);
        await deleteGoogleTaskList(session.accessToken, link.google_list_id);
        await db
          .prepare(
            "DELETE FROM google_sync_queue WHERE user_id = ? AND op_type = 'delete_list' AND google_list_id = ?"
          )
          .bind(link.user_id, link.google_list_id)
          .run();
        await clearConnectionError(db, link.user_id, now);
      } catch (err) {
        if (!(err instanceof QuotaExceededError)) {
          await recordConnectionError(db, link.user_id, err, now);
        }
      }
    })()
  );
}

async function processUserDeleteOps(
  db: D1Database,
  env: GoogleTasksEnv,
  links: readonly GoogleTaskLinkRow[],
  now: number
): Promise<void> {
  const byUser = new Map<string, GoogleTaskLinkRow[]>();
  for (const link of links) {
    const bucket = byUser.get(link.user_id) ?? [];
    bucket.push(link);
    byUser.set(link.user_id, bucket);
  }
  for (const [userId, items] of byUser) {
    try {
      const session = await openSyncSession(db, env, userId, now);
      if (!session) continue;
      for (const link of items) {
        await ensureQuota(db, userId, now);
        await deleteGoogleTask(session.accessToken, link.google_list_id, link.google_task_id);
        await db
          .prepare(
            "DELETE FROM google_sync_queue WHERE user_id = ? AND op_type = 'delete_todo' AND google_task_id = ?"
          )
          .bind(userId, link.google_task_id)
          .run();
      }
      await clearConnectionError(db, userId, now);
    } catch (err) {
      if (!(err instanceof QuotaExceededError)) {
        await recordConnectionError(db, userId, err, now);
      }
    }
  }
}

function parseIsoMs(iso?: string | null): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Pulls changes from Google Tasks for a single user and merges them into sYnX.
 * Updates `LIST_SYNC_DO` with `reason: "google_tasks_sync"` for any list modified
 * so open clients silently revalidate and show the non-blocking toast.
 */
export async function pullUserFromGoogle(
  db: D1Database,
  env: GoogleTasksEnv,
  ctx: WaitUntilCtx,
  userId: string,
  options?: { force?: boolean; throttleMs?: number; now?: number }
): Promise<{ changedListIds: string[]; skippedReason?: string }> {
  const now = options?.now ?? Date.now();
  const config = getGoogleTasksConfig(env);
  if (!config) return { changedListIds: [], skippedReason: "not_configured" };

  const conn = await getConnection(db, userId);
  if (!conn) return { changedListIds: [], skippedReason: "not_connected" };
  if (!conn.sync_enabled) return { changedListIds: [], skippedReason: "disabled" };
  if (conn.needs_reconnect) return { changedListIds: [], skippedReason: "needs_reconnect" };

  const throttleMs = options?.throttleMs ?? GOOGLE_TASKS_PULL_COOLDOWN_MS;
  if (!options?.force && conn.last_pull_at != null && now - conn.last_pull_at < throttleMs) {
    return { changedListIds: [], skippedReason: "throttled" };
  }

  // Record pull attempt immediately to prevent concurrent opens from duplicating calls.
  await db
    .prepare("UPDATE google_connections SET last_pull_at = ?, updated_at = ? WHERE user_id = ?")
    .bind(now, now, userId)
    .run();

  let session: SessionTokenCache | null;
  try {
    session = await openSyncSession(db, env, userId, now);
  } catch {
    return { changedListIds: [], skippedReason: "error" };
  }
  if (!session) return { changedListIds: [], skippedReason: "disabled" };

  const changedListIds = new Set<string>();
  const todosToPushBack = new Set<string>();

  try {
    // Ensure all owned, non-archived, non-Wishlist lists (not opted out) are linked & pushed.
    const { results: ownedLists } = await db
      .prepare(
        `SELECT l.id, l.name, l.owner_id, l.is_wishlist, la.archived_at,
                gll.sync_enabled AS g_sync_enabled
         FROM lists l
         LEFT JOIN list_archives la ON la.list_id = l.id AND la.user_id = ?
         LEFT JOIN google_list_links gll ON gll.list_id = l.id
         WHERE l.owner_id = ?`
      )
      .bind(userId, userId)
      .all<ListEligibilityRow & { g_sync_enabled: number | null }>();

    for (const row of ownedLists || []) {
      if (!isListEligibleForSync(row, userId)) continue;
      if (row.g_sync_enabled === 0) continue;
      await ensureGoogleListLink(db, session, row.id, now);
    }

    const { results: enabledLinks } = await db
      .prepare(
        `SELECT gll.*
         FROM google_list_links gll
         JOIN lists l ON l.id = gll.list_id
         LEFT JOIN list_archives la ON la.list_id = l.id AND la.user_id = gll.user_id
         WHERE gll.user_id = ?
           AND gll.sync_enabled = 1
           AND l.owner_id = gll.user_id
           AND COALESCE(l.is_wishlist, 0) = 0
           AND la.archived_at IS NULL`
      )
      .bind(userId)
      .all<GoogleListLinkRow>();

    for (const listLink of enabledLinks || []) {
      const pullStartedIso = new Date(now).toISOString();
      let remoteTasks: GoogleTaskResource[];
      try {
        remoteTasks = await listGoogleTasks(session.accessToken, listLink.google_list_id, {
          updatedMin: listLink.last_updated_min,
          showDeleted: true,
          showHidden: true,
          showCompleted: true,
          onCall: () => ensureQuota(db, userId, now),
        });
      } catch (err) {
        if (err instanceof GoogleApiError && err.isNotFound) {
          await db
            .prepare("DELETE FROM google_list_links WHERE list_id = ?")
            .bind(listLink.list_id)
            .run();
          await db
            .prepare("DELETE FROM google_task_links WHERE list_id = ?")
            .bind(listLink.list_id)
            .run();
          continue;
        }
        await db
          .prepare("UPDATE google_list_links SET last_error = ? WHERE list_id = ?")
          .bind(err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300), listLink.list_id)
          .run();
        throw err;
      }

      const manager = new TodoManager(db, listLink.list_id);

      // Process parents before children so newly created parent Google tasks exist locally.
      const ordered = [...remoteTasks].sort((a, b) => {
        const aChild = a.parent ? 1 : 0;
        const bChild = b.parent ? 1 : 0;
        return aChild - bChild;
      });

      const listLinksRes = await db
        .prepare("SELECT * FROM google_task_links WHERE user_id = ? AND google_list_id = ?")
        .bind(userId, listLink.google_list_id)
        .all<GoogleTaskLinkRow>();
      const linkByGoogleId = new Map<string, GoogleTaskLinkRow>();
      const linkByTodoId = new Map<string, GoogleTaskLinkRow>();
      for (const l of listLinksRes.results || []) {
        linkByGoogleId.set(l.google_task_id, l);
        linkByTodoId.set(l.todo_id, l);
      }

      const localTodosRes = await db
        .prepare(
          `SELECT id, list_id, text, completed, created_at, updated_at, priority,
                  reminder_at, parent_id, recurrence, duration_minutes
           FROM todos WHERE list_id = ?`
        )
        .bind(listLink.list_id)
        .all<TodoSyncRow>();
      const localById = new Map<string, TodoSyncRow>();
      for (const t of localTodosRes.results || []) {
        localById.set(t.id, t);
      }

      for (const remote of ordered) {
        if (!remote.id) continue;
        const existingLink = linkByGoogleId.get(remote.id);

        if (remote.deleted) {
          if (existingLink && localById.has(existingLink.todo_id)) {
            await manager.delete(existingLink.todo_id);
            localById.delete(existingLink.todo_id);
            changedListIds.add(listLink.list_id);
          }
          if (existingLink) {
            await db
              .prepare("DELETE FROM google_task_links WHERE todo_id = ?")
              .bind(existingLink.todo_id)
              .run();
            linkByGoogleId.delete(remote.id);
            linkByTodoId.delete(existingLink.todo_id);
          }
          continue;
        }

        const remoteTitle = (remote.title ?? "").trim();
        const remoteDue = parseGoogleDueDate(remote.due);
        const remoteCompleted = remote.status === "completed";
        const remoteParentTodoId = remote.parent
          ? linkByGoogleId.get(remote.parent)?.todo_id ?? null
          : null;
        const remoteUpdatedAt = parseIsoMs(remote.updated);

        if (!existingLink) {
          if (!remoteTitle) continue;
          const reminderAt = applyGoogleDueDateToReminder(remoteDue, null, session.timeZone);
          const created = await manager.create(
            remoteTitle,
            "none",
            reminderAt ?? undefined,
            remoteParentTodoId ?? undefined,
            "none",
            null,
            userId
          );
          if (remoteCompleted) {
            await manager.setCompleted(created.id, true, { source: "api" });
          }
          await db
            .prepare(
              `INSERT INTO google_task_links (
                 todo_id, user_id, list_id, google_list_id, google_task_id, etag,
                 synced_text, synced_due_date, synced_completed, synced_parent_id,
                 synced_notes_meta, last_synced_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
            )
            .bind(
              created.id,
              userId,
              listLink.list_id,
              listLink.google_list_id,
              remote.id,
              remote.etag ?? null,
              remoteTitle,
              remoteDue,
              remoteCompleted ? 1 : 0,
              remoteParentTodoId,
              now
            )
            .run();
          linkByGoogleId.set(remote.id, {
            todo_id: created.id,
            user_id: userId,
            list_id: listLink.list_id,
            google_list_id: listLink.google_list_id,
            google_task_id: remote.id,
            etag: remote.etag ?? null,
            synced_text: remoteTitle,
            synced_due_date: remoteDue,
            synced_completed: remoteCompleted ? 1 : 0,
            synced_parent_id: remoteParentTodoId,
            synced_notes_meta: null,
            last_synced_at: now,
          });
          localById.set(created.id, {
            id: created.id,
            list_id: listLink.list_id,
            text: created.text,
            completed: remoteCompleted ? 1 : 0,
            created_at: created.createdAt,
            updated_at: now,
            priority: created.priority,
            reminder_at: created.reminderAt ?? null,
            parent_id: created.parentId ?? null,
            recurrence: created.recurrence ?? null,
            duration_minutes: created.durationMinutes ?? null,
          });
          changedListIds.add(listLink.list_id);
          continue;
        }

        const local = localById.get(existingLink.todo_id);
        if (!local) {
          await db
            .prepare("DELETE FROM google_task_links WHERE todo_id = ?")
            .bind(existingLink.todo_id)
            .run();
          continue;
        }

        const localDue =
          local.reminder_at != null && Number.isFinite(local.reminder_at)
            ? formatReminderDateInZone(local.reminder_at, session.timeZone)
            : null;
        const conflict = resolveGoogleTaskConflict({
          local: {
            text: local.text,
            dueDate: localDue,
            completed: Boolean(local.completed),
            parentId: local.parent_id ?? null,
            updatedAt: Number(local.updated_at ?? local.created_at),
          },
          remote: {
            text: remoteTitle || local.text,
            dueDate: remoteDue,
            completed: remoteCompleted,
            parentId: remoteParentTodoId,
            updatedAt: remoteUpdatedAt,
          },
          base: {
            text: existingLink.synced_text,
            dueDate: existingLink.synced_due_date,
            completed: Boolean(existingLink.synced_completed),
            parentId: existingLink.synced_parent_id,
          },
        });

        let appliedChange = false;
        let finalText = conflict.resolved.text;
        let finalDue = conflict.resolved.dueDate;
        let finalCompleted = conflict.resolved.completed;
        let finalParent = conflict.resolved.parentId;

        if (
          conflict.applyToSynx.text !== undefined ||
          conflict.applyToSynx.dueDate !== undefined
        ) {
          const nextReminderAt =
            conflict.applyToSynx.dueDate !== undefined
              ? applyGoogleDueDateToReminder(
                  conflict.applyToSynx.dueDate,
                  local.reminder_at,
                  session.timeZone
                )
              : undefined;
          await manager.updateFields(local.id, {
            ...(conflict.applyToSynx.text !== undefined ? { text: conflict.applyToSynx.text } : {}),
            ...(nextReminderAt !== undefined ? { reminderAt: nextReminderAt } : {}),
          });
          appliedChange = true;
        }

        if (conflict.applyToSynx.parentId !== undefined) {
          await db
            .prepare(
              "UPDATE todos SET parent_id = ?, updated_at = ?, version = COALESCE(version, 1) + 1 WHERE id = ? AND list_id = ?"
            )
            .bind(conflict.applyToSynx.parentId, now, local.id, listLink.list_id)
            .run();
          appliedChange = true;
        }

        if (conflict.applyToSynx.completed !== undefined) {
          const outcome = await manager.setCompleted(local.id, conflict.applyToSynx.completed, {
            source: "api",
            userId,
            timeZone: session.timeZone ?? "UTC",
          });
          appliedChange = true;
          // Repeat hand-off: sYnX advances recurring task to the next occurrence and pushes back to Google!
          const isRepeating = Boolean(local.recurrence && local.recurrence !== "none");
          if (conflict.googleCheckedOff && isRepeating) {
            finalCompleted = Boolean(outcome.todo.completed);
            finalDue =
              outcome.todo.reminderAt != null
                ? formatReminderDateInZone(outcome.todo.reminderAt, session.timeZone)
                : null;
            finalText = outcome.todo.text;
            finalParent = outcome.todo.parentId ?? null;
            todosToPushBack.add(local.id);
          }
        }

        if (appliedChange) {
          changedListIds.add(listLink.list_id);
        }

        if (conflict.pushToGoogle) {
          todosToPushBack.add(local.id);
        }

        await db
          .prepare(
            `UPDATE google_task_links
             SET etag = ?, synced_text = ?, synced_due_date = ?, synced_completed = ?,
                 synced_parent_id = ?, last_synced_at = ?
             WHERE todo_id = ?`
          )
          .bind(
            remote.etag ?? existingLink.etag,
            finalText,
            finalDue,
            finalCompleted ? 1 : 0,
            finalParent,
            now,
            local.id
          )
          .run();
      }

      await db
        .prepare(
          `UPDATE google_list_links
           SET last_updated_min = ?, last_synced_at = ?, last_error = NULL
           WHERE list_id = ?`
        )
        .bind(pullStartedIso, now, listLink.list_id)
        .run();
    }

    // Push any local-win / repeat-hand-off updates back to Google.
    for (const todoId of todosToPushBack) {
      await pushTodoWithSession(db, session, todoId, now);
    }

    // Update last_pull_changed_at and notify connected web/mobile clients via LIST_SYNC_DO.
    if (changedListIds.size > 0) {
      await db
        .prepare("UPDATE google_connections SET last_pull_changed_at = ? WHERE user_id = ?")
        .bind(now, userId)
        .run();
      for (const listId of changedListIds) {
        broadcastListUpdate(ctx, env, {
          listId,
          ownerId: userId,
          reason: GOOGLE_TASKS_SYNC_REASON,
          pushUrgency: "none",
        });
      }
      broadcastUserEvent(ctx, env, userId, {
        type: "lists_changed",
        reason: GOOGLE_TASKS_SYNC_REASON,
      });
    }

    await clearConnectionError(db, userId, now);
    return { changedListIds: [...changedListIds] };
  } catch (err) {
    if (err instanceof QuotaExceededError) {
      return { changedListIds: [...changedListIds], skippedReason: "quota" };
    }
    await recordConnectionError(db, userId, err, now);
    return { changedListIds: [...changedListIds], skippedReason: "error" };
  }
}

/**
 * Schedules a non-blocking push for any list mutation coming from sYnX.
 * Always skips `reason === "google_tasks_sync"` to prevent echo loops.
 */
export function scheduleGoogleTasksPushForList(
  ctx: WaitUntilCtx,
  env: GoogleTasksEnv | null | undefined,
  options: { listId: string; ownerId?: string; reason?: string }
): void {
  if (!env || !options.listId) return;
  if (!getGoogleTasksConfig(env)) return;
  if (options.reason === GOOGLE_TASKS_SYNC_REASON) return;
  if (!options.ownerId) return;

  const ownerId = options.ownerId;
  runGoogleTaskAsync(
    ctx,
    (async () => {
      const conn = await getConnection(env.DB, ownerId);
      if (!conn || !conn.sync_enabled || conn.needs_reconnect) return;
      await pushListToGoogle(env.DB, env, ownerId, options.listId);
    })()
  );
}

/**
 * Non-blocking pull trigger invoked when web/mobile opens.
 * Returns immediately; Google calls execute inside `ctx.waitUntil`.
 */
export function scheduleGoogleTasksPull(
  ctx: WaitUntilCtx,
  env: GoogleTasksEnv,
  userId: string,
  options?: { force?: boolean }
): void {
  if (!getGoogleTasksConfig(env)) return;
  runGoogleTaskAsync(
    ctx,
    pullUserFromGoogle(env.DB, env, ctx, userId, { force: options?.force })
  );
}

export async function getGoogleTasksStatus(
  db: D1Database,
  env: GoogleTasksEnv,
  userId: string,
  now: number = Date.now()
): Promise<GoogleTasksStatus> {
  const configured = Boolean(getGoogleTasksConfig(env));
  const conn = await getConnection(db, userId);

  const { results: ownedLists } = await db
    .prepare(
      `SELECT l.id, l.name, l.is_wishlist, la.archived_at,
              gll.google_list_id, gll.google_list_title, gll.sync_enabled,
              gll.is_imported, gll.last_synced_at, gll.last_error
       FROM lists l
       LEFT JOIN list_archives la ON la.list_id = l.id AND la.user_id = ?
       LEFT JOIN google_list_links gll ON gll.list_id = l.id
       WHERE l.owner_id = ?
         AND COALESCE(l.is_wishlist, 0) = 0
         AND la.archived_at IS NULL
       ORDER BY l.created_at DESC`
    )
    .bind(userId, userId)
    .all<{
      id: string;
      name: string;
      google_list_id: string | null;
      google_list_title: string | null;
      sync_enabled: number | null;
      is_imported: number | null;
      last_synced_at: number | null;
      last_error: string | null;
    }>();

  const lists: GoogleTasksListSetting[] = (ownedLists || []).map((row) => {
    const isSentinel = Boolean(row.google_list_id?.startsWith("disabled:"));
    return {
      listId: row.id,
      listName: row.name,
      syncEnabled: row.sync_enabled === null ? true : Boolean(row.sync_enabled),
      linked: Boolean(row.google_list_id) && !isSentinel,
      googleListId: isSentinel ? null : (row.google_list_id ?? null),
      googleListTitle: isSentinel ? null : (row.google_list_title ?? null),
      isImported: Boolean(row.is_imported),
      lastSyncedAt: isSentinel ? null : (row.last_synced_at ?? null),
      lastError: isSentinel ? null : (row.last_error ?? null),
    };
  });

  const today = getUtcDateKey(now);
  const quotaUsed =
    conn && conn.daily_request_date === today ? Number(conn.daily_request_count ?? 0) : 0;

  return {
    configured,
    connected: Boolean(conn),
    googleEmail: conn?.google_email ?? null,
    syncEnabled: conn ? Boolean(conn.sync_enabled) : false,
    needsReconnect: conn ? Boolean(conn.needs_reconnect) : false,
    lastSyncAt: conn?.last_sync_at ?? null,
    lastPullChangedAt: conn?.last_pull_changed_at ?? null,
    lastError: conn?.last_error ?? null,
    quotaUsed,
    quotaLimit: GOOGLE_TASKS_DAILY_USER_QUOTA,
    lists,
  };
}

export async function listImportableGoogleLists(
  db: D1Database,
  env: GoogleTasksEnv,
  userId: string,
  now: number = Date.now()
): Promise<GoogleTaskListSummary[]> {
  const session = await openSyncSession(db, env, userId, now);
  if (!session) {
    throw new GoogleApiError("Google Tasks is not connected", 400);
  }
  const [remoteLists, linkedRes] = await Promise.all([
    listGoogleTaskLists(session.accessToken, () => ensureQuota(db, userId, now)),
    db
      .prepare("SELECT google_list_id FROM google_list_links WHERE user_id = ?")
      .bind(userId)
      .all<{ google_list_id: string }>(),
  ]);
  const linkedIds = new Set((linkedRes.results || []).map((r) => r.google_list_id));
  return remoteLists.map((list) => ({
    id: list.id,
    title: list.title,
    hasSynxPrefix: list.title.startsWith("sYnX · "),
    alreadyLinked: linkedIds.has(list.id),
  }));
}

export async function importGoogleTaskLists(
  db: D1Database,
  env: GoogleTasksEnv,
  ctx: WaitUntilCtx,
  userId: string,
  googleListIds: readonly string[],
  now: number = Date.now()
): Promise<{ importedListIds: string[]; importedTaskCount: number }> {
  const session = await openSyncSession(db, env, userId, now);
  if (!session) {
    throw new GoogleApiError("Google Tasks is not connected", 400);
  }

  const remoteLists = await listGoogleTaskLists(session.accessToken, () =>
    ensureQuota(db, userId, now)
  );
  const remoteById = new Map(remoteLists.map((l) => [l.id, l]));
  const existingLinks = await db
    .prepare("SELECT google_list_id FROM google_list_links WHERE user_id = ?")
    .bind(userId)
    .all<{ google_list_id: string }>();
  const alreadyLinked = new Set((existingLinks.results || []).map((r) => r.google_list_id));

  const importedListIds: string[] = [];
  let importedTaskCount = 0;

  for (const googleListId of [...new Set(googleListIds)]) {
    if (alreadyLinked.has(googleListId)) continue;
    const remoteList = remoteById.get(googleListId);
    if (!remoteList) continue;

    const listId = crypto.randomUUID();
    const listName = stripGoogleListPrefix(remoteList.title);
    await db
      .prepare(
        `INSERT INTO lists (id, name, owner_id, created_at, share_mode, category, revision)
         VALUES (?, ?, ?, ?, 'private', 'Checklist', 1)`
      )
      .bind(listId, listName, userId, now)
      .run();

    await db
      .prepare(
        `INSERT INTO google_list_links (
           list_id, user_id, google_list_id, google_list_title, sync_enabled, is_imported,
           last_updated_min, last_synced_at, last_error
         ) VALUES (?, ?, ?, ?, 1, 1, ?, ?, NULL)`
      )
      .bind(listId, userId, googleListId, remoteList.title, new Date(now).toISOString(), now)
      .run();

    const remoteTasks = await listGoogleTasks(session.accessToken, googleListId, {
      showDeleted: false,
      showHidden: true,
      showCompleted: true,
      onCall: () => ensureQuota(db, userId, now),
    });

    const ordered = [...remoteTasks].sort((a, b) => (a.parent ? 1 : 0) - (b.parent ? 1 : 0));
    const manager = new TodoManager(db, listId);
    const todoIdByGoogleId = new Map<string, string>();

    for (const remote of ordered) {
      if (!remote.id || remote.deleted) continue;
      const title = (remote.title ?? "").trim();
      if (!title) continue;
      const dueDate = parseGoogleDueDate(remote.due);
      const reminderAt = applyGoogleDueDateToReminder(dueDate, null, session.timeZone);
      const parentTodoId = remote.parent ? todoIdByGoogleId.get(remote.parent) ?? null : null;
      const completed = remote.status === "completed";

      const created = await manager.create(
        title,
        "none",
        reminderAt ?? undefined,
        parentTodoId ?? undefined,
        "none",
        null,
        userId
      );
      if (completed) {
        await manager.setCompleted(created.id, true, { source: "api" });
      }
      await db
        .prepare(
          `INSERT INTO google_task_links (
             todo_id, user_id, list_id, google_list_id, google_task_id, etag,
             synced_text, synced_due_date, synced_completed, synced_parent_id,
             synced_notes_meta, last_synced_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
        )
        .bind(
          created.id,
          userId,
          listId,
          googleListId,
          remote.id,
          remote.etag ?? null,
          title,
          dueDate,
          completed ? 1 : 0,
          parentTodoId,
          now
        )
        .run();

      todoIdByGoogleId.set(remote.id, created.id);
      importedTaskCount += 1;
    }

    importedListIds.push(listId);
    broadcastListUpdate(ctx, env, {
      listId,
      ownerId: userId,
      reason: GOOGLE_TASKS_SYNC_REASON,
      pushUrgency: "none",
    });
  }

  if (importedListIds.length > 0) {
    broadcastUserEvent(ctx, env, userId, {
      type: "lists_changed",
      reason: GOOGLE_TASKS_SYNC_REASON,
    });
  }
  await clearConnectionError(db, userId, now);
  return { importedListIds, importedTaskCount };
}

export async function disconnectGoogleTasks(
  db: D1Database,
  env: GoogleTasksEnv,
  userId: string
): Promise<void> {
  const conn = await getConnection(db, userId);
  const config = getGoogleTasksConfig(env);
  if (conn && config) {
    try {
      const refreshToken = await decryptGoogleToken(conn.encrypted_refresh_token, config.tokenKey);
      await revokeGoogleToken(refreshToken);
    } catch {
      // Best-effort revocation; always remove local credentials & links.
    }
  }

  await db.batch([
    db.prepare("DELETE FROM google_sync_queue WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM google_task_links WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM google_list_links WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM google_oauth_states WHERE user_id = ?").bind(userId),
    db.prepare("DELETE FROM google_connections WHERE user_id = ?").bind(userId),
  ]);
}

/**
 * Processes due retry-queue entries and polls a small batch of active connected
 * users from the every-minute cron trigger.
 */
export async function processGoogleSyncCron(
  db: D1Database,
  env: GoogleTasksEnv,
  ctx: WaitUntilCtx,
  now: number = Date.now(),
  options?: { pruneOAuthStates?: boolean }
): Promise<{ queueProcessed: number; usersPolled: number }> {
  if (!getGoogleTasksConfig(env)) {
    return { queueProcessed: 0, usersPolled: 0 };
  }

  if (options?.pruneOAuthStates) {
    await db.prepare("DELETE FROM google_oauth_states WHERE expires_at <= ?").bind(now).run();
  }

  const { results: dueOps } = await db
    .prepare(
      `SELECT * FROM google_sync_queue
       WHERE next_retry_at <= ? AND attempts < ?
       ORDER BY next_retry_at ASC
       LIMIT 25`
    )
    .bind(now, GOOGLE_TASKS_MAX_RETRY_ATTEMPTS)
    .all<SyncQueueRow>();

  let queueProcessed = 0;
  for (const op of dueOps || []) {
    queueProcessed += 1;
    try {
      const session = await openSyncSession(db, env, op.user_id, now);
      if (!session) {
        await db.prepare("DELETE FROM google_sync_queue WHERE id = ?").bind(op.id).run();
        continue;
      }
      if (op.op_type === "push_list" && op.list_id) {
        await pushAllListTodosWithSession(db, session, op.list_id, now);
      } else if (op.op_type === "push_todo" && op.todo_id) {
        await pushTodoWithSession(db, session, op.todo_id, now);
      } else if (op.op_type === "delete_todo" && op.google_list_id && op.google_task_id) {
        await ensureQuota(db, op.user_id, now);
        await deleteGoogleTask(session.accessToken, op.google_list_id, op.google_task_id);
      } else if (op.op_type === "delete_list" && op.google_list_id) {
        await ensureQuota(db, op.user_id, now);
        await deleteGoogleTaskList(session.accessToken, op.google_list_id);
      } else if (op.op_type === "pull_user") {
        await pullUserFromGoogle(db, env, ctx, op.user_id, { force: true, now });
      }
      await db.prepare("DELETE FROM google_sync_queue WHERE id = ?").bind(op.id).run();
      await clearConnectionError(db, op.user_id, now);
    } catch (err) {
      if (err instanceof QuotaExceededError) {
        await db
          .prepare("UPDATE google_sync_queue SET next_retry_at = ?, updated_at = ? WHERE id = ?")
          .bind(now + 60 * 60 * 1000, now, op.id)
          .run();
        continue;
      }
      const nextAttempts = op.attempts + 1;
      const msg = err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300);
      await recordConnectionError(db, op.user_id, err, now);
      if (
        (err instanceof GoogleApiError && err.isInvalidGrant) ||
        nextAttempts >= GOOGLE_TASKS_MAX_RETRY_ATTEMPTS
      ) {
        await db.prepare("DELETE FROM google_sync_queue WHERE id = ?").bind(op.id).run();
      } else {
        await db
          .prepare(
            `UPDATE google_sync_queue
             SET attempts = ?, next_retry_at = ?, last_error = ?, updated_at = ?
             WHERE id = ?`
          )
          .bind(nextAttempts, now + computeGoogleSyncRetryDelayMs(nextAttempts), msg, now, op.id)
          .run();
      }
    }
  }

  // Poll up to 5 connected users whose last pull is older than the cron interval.
  const pollCutoff = now - GOOGLE_TASKS_CRON_PULL_INTERVAL_MS;
  const { results: staleUsers } = await db
    .prepare(
      `SELECT user_id FROM google_connections
       WHERE sync_enabled = 1
         AND needs_reconnect = 0
         AND (last_pull_at IS NULL OR last_pull_at <= ?)
       ORDER BY COALESCE(last_pull_at, 0) ASC
       LIMIT 5`
    )
    .bind(pollCutoff)
    .all<{ user_id: string }>();

  let usersPolled = 0;
  for (const row of staleUsers || []) {
    usersPolled += 1;
    await pullUserFromGoogle(db, env, ctx, row.user_id, {
      force: true,
      throttleMs: 0,
      now,
    });
  }

  return { queueProcessed, usersPolled };
}
