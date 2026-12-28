/**
 * Outbound push and delete synchronization helpers for Google Tasks.
 */

import { GOOGLE_TASKS_SYNC_REASON } from '@synx/shared';
import {
  GoogleApiError,
  deleteGoogleTask,
  deleteGoogleTaskList,
  getGoogleTask,
  getGoogleTasksConfig,
  insertGoogleTask,
  moveGoogleTask,
  patchGoogleTask,
  type GoogleTaskPayload,
  type GoogleTaskResource,
} from './google-tasks-client.server';
import {
  QuotaExceededError,
  buildRemotePayloadForTodo,
  clearConnectionError,
  enqueueSyncOp,
  ensureGoogleListLink,
  ensureQuota,
  getGoogleConnection,
  isSentinelGoogleListId,
  openSyncSession,
  recordConnectionError,
  runGoogleTaskAsync,
  upsertTaskLinkRow,
  type GoogleListLinkRow,
  type GoogleTaskLinkRow,
  type GoogleTasksEnv,
  type SessionTokenCache,
  type SyncRuntime,
  type TodoSyncRow,
  type WaitUntilCtx,
} from './google-tasks-core.server';

function canScheduleGoogleTasksPush(
  env: GoogleTasksEnv | null | undefined,
  options: { listId: string; ownerId?: string; reason?: string },
): env is GoogleTasksEnv {
  if (!env) return false;
  if (!options.listId) return false;
  if (!options.ownerId) return false;
  if (options.reason === GOOGLE_TASKS_SYNC_REASON) return false;
  return Boolean(getGoogleTasksConfig(env));
}

async function runScheduledGoogleTasksPush(input: {
  ctx: WaitUntilCtx;
  env: GoogleTasksEnv;
  ownerId: string;
  listId: string;
  reason?: string;
}): Promise<void> {
  const conn = await getGoogleConnection(input.env.DB, input.ownerId);
  if (!conn) return;
  if (!conn.sync_enabled) return;
  if (conn.needs_reconnect) return;
  if (input.reason === 'list_renamed') {
    await renameListInGoogle(input.env.DB, input.env, input.ownerId, input.listId);
    return;
  }
  await pushListToGoogleWithOptions({
    db: input.env.DB,
    env: input.env,
    userId: input.ownerId,
    listId: input.listId,
    ctx: input.ctx,
  });
}

export function scheduleGoogleTasksPushForList(
  ctx: WaitUntilCtx,
  env: GoogleTasksEnv | null | undefined,
  options: { listId: string; ownerId?: string; reason?: string },
): void {
  if (!canScheduleGoogleTasksPush(env, options) || !options.ownerId) return;
  runGoogleTaskAsync(
    ctx,
    runScheduledGoogleTasksPush({
      ctx,
      env,
      ownerId: options.ownerId,
      listId: options.listId,
      reason: options.reason,
    }),
  );
}

async function loadTodoRow(db: D1Database, todoId: string): Promise<TodoSyncRow | null> {
  return db
    .prepare(
      `SELECT id, list_id, text, completed, created_at, updated_at, priority,
              reminder_at, parent_id, recurrence, duration_minutes
       FROM todos WHERE id = ?`,
    )
    .bind(todoId)
    .first<TodoSyncRow>();
}

async function resolveParentGoogleTaskId(input: {
  runtime: SyncRuntime;
  session: SessionTokenCache;
  todo: TodoSyncRow;
  googleListId: string;
  visited: Set<string>;
}): Promise<string | null> {
  if (!input.todo.parent_id) return null;
  const loadParent = () =>
    input.runtime.db
      .prepare('SELECT * FROM google_task_links WHERE todo_id = ?')
      .bind(input.todo.parent_id)
      .first<GoogleTaskLinkRow>();

  let link = await loadParent();
  if (!link || link.google_list_id !== input.googleListId) {
    await pushTodoWithSession({
      runtime: input.runtime,
      session: input.session,
      todoId: input.todo.parent_id,
      visited: input.visited,
    });
    link = await loadParent();
  }
  return link && link.google_list_id === input.googleListId ? link.google_task_id : null;
}

async function handleMissingRemoteTask(input: {
  runtime: SyncRuntime;
  session: SessionTokenCache;
  todo: TodoSyncRow;
  existingLink: GoogleTaskLinkRow;
}): Promise<{
  activeLink: GoogleTaskLinkRow | null;
  existingNotes: string | null;
  needsReinsert: boolean;
  deletedLocally: boolean;
}> {
  const { runtime, session, todo, existingLink } = input;
  const localModifiedAt = todo.updated_at ?? todo.created_at ?? 0;
  const modifiedAfterSync = localModifiedAt > (existingLink.last_synced_at ?? 0);
  if (modifiedAfterSync) {
    await runtime.db.prepare('DELETE FROM google_task_links WHERE todo_id = ?').bind(todo.id).run();
    return { activeLink: null, existingNotes: null, needsReinsert: true, deletedLocally: false };
  }
  const [{ TodoManager }, { broadcastListUpdate }] = await Promise.all([
    import('./to-do-manager'),
    import('./list-sync-broadcast.server'),
  ]);
  const manager = new TodoManager(runtime.db, todo.list_id);
  await manager.delete(todo.id);
  await runtime.db.prepare('DELETE FROM google_task_links WHERE todo_id = ?').bind(todo.id).run();
  broadcastListUpdate(runtime.ctx ?? null, runtime.env, {
    listId: todo.list_id,
    ownerId: session.userId,
    reason: GOOGLE_TASKS_SYNC_REASON,
    pushUrgency: 'none',
  });
  return { activeLink: null, existingNotes: null, needsReinsert: false, deletedLocally: true };
}

async function fetchActiveLinkNotes(input: {
  runtime: SyncRuntime;
  session: SessionTokenCache;
  existingLink: GoogleTaskLinkRow | null;
  googleListId: string;
  todo: TodoSyncRow;
}): Promise<{
  activeLink: GoogleTaskLinkRow | null;
  existingNotes: string | null;
  needsReinsert: boolean;
  deletedLocally: boolean;
}> {
  const { runtime, session, existingLink, googleListId, todo } = input;
  if (!existingLink) {
    return { activeLink: null, existingNotes: null, needsReinsert: false, deletedLocally: false };
  }
  if (existingLink.google_list_id !== googleListId) {
    await ensureQuota(runtime, session.userId);
    await deleteGoogleTask({
      accessToken: session.accessToken,
      googleListId: existingLink.google_list_id,
      googleTaskId: existingLink.google_task_id,
    });
    await runtime.db.prepare('DELETE FROM google_task_links WHERE todo_id = ?').bind(todo.id).run();
    return { activeLink: null, existingNotes: null, needsReinsert: false, deletedLocally: false };
  }
  await ensureQuota(runtime, session.userId);
  const remote = await getGoogleTask({
    accessToken: session.accessToken,
    googleListId: existingLink.google_list_id,
    googleTaskId: existingLink.google_task_id,
  });
  if (!remote || remote.deleted) {
    return handleMissingRemoteTask({ runtime, session, todo, existingLink });
  }
  return {
    activeLink: existingLink,
    existingNotes: remote.notes ?? null,
    needsReinsert: false,
    deletedLocally: false,
  };
}

async function writeRemoteTask(input: {
  runtime: SyncRuntime;
  session: SessionTokenCache;
  activeLink: GoogleTaskLinkRow | null;
  googleListId: string;
  payload: GoogleTaskPayload;
  parentGoogleTaskId: string | null;
  parentChanged: boolean;
}): Promise<GoogleTaskResource> {
  const { runtime, session, activeLink, googleListId, payload, parentGoogleTaskId, parentChanged } =
    input;
  await ensureQuota(runtime, session.userId);
  if (!activeLink) {
    return insertGoogleTask({
      ref: { accessToken: session.accessToken, googleListId },
      payload,
      parentGoogleTaskId,
    });
  }
  const ref = {
    accessToken: session.accessToken,
    googleListId: activeLink.google_list_id,
    googleTaskId: activeLink.google_task_id,
  };
  const saved = await patchGoogleTask({ ref, payload });
  if (!parentChanged) return saved;
  await ensureQuota(runtime, session.userId);
  return moveGoogleTask({ ref, parentGoogleTaskId });
}

export async function pushTodoWithSession(input: {
  runtime: SyncRuntime;
  session: SessionTokenCache;
  todoId: string;
  visited?: Set<string>;
  createIfMissing?: boolean;
}): Promise<boolean> {
  const { runtime, session, todoId, createIfMissing } = input;
  const visited = input.visited ?? new Set<string>();
  if (visited.has(todoId)) return false;
  visited.add(todoId);

  const todo = await loadTodoRow(runtime.db, todoId);
  if (!todo) return false;
  const listLink = await ensureGoogleListLink({
    runtime,
    session,
    listId: todo.list_id,
    createIfMissing,
  });
  if (!listLink) return false;

  const parentGoogleTaskId = await resolveParentGoogleTaskId({
    runtime,
    session,
    todo,
    googleListId: listLink.google_list_id,
    visited,
  });
  const existingLink = await runtime.db
    .prepare('SELECT * FROM google_task_links WHERE todo_id = ?')
    .bind(todoId)
    .first<GoogleTaskLinkRow>();
  const { activeLink, existingNotes, deletedLocally } = await fetchActiveLinkNotes({
    runtime,
    session,
    existingLink,
    googleListId: listLink.google_list_id,
    todo,
  });
  if (deletedLocally) return false;

  const built = buildRemotePayloadForTodo({ todo, timeZone: session.timeZone, existingNotes });
  const parentChanged = activeLink
    ? (activeLink.synced_parent_id ?? null) !== (todo.parent_id ?? null)
    : false;
  const saved = await writeRemoteTask({
    runtime,
    session,
    activeLink,
    googleListId: listLink.google_list_id,
    payload: built.payload,
    parentGoogleTaskId,
    parentChanged,
  });

  await upsertTaskLinkRow({
    db: runtime.db,
    todoId,
    userId: session.userId,
    listId: todo.list_id,
    googleListId: listLink.google_list_id,
    googleTaskId: saved.id,
    etag: saved.etag ?? null,
    text: todo.text,
    dueDate: built.dueDate,
    completed: built.completed,
    parentId: todo.parent_id ?? null,
    metaLine: built.metaLine || null,
    now: runtime.now,
  });
  return true;
}

export async function pushAllListTodosWithSession(input: {
  runtime: SyncRuntime;
  session: SessionTokenCache;
  listId: string;
  createIfMissing?: boolean;
}): Promise<void> {
  const { runtime, session, listId, createIfMissing } = input;
  const listLink = await ensureGoogleListLink({ runtime, session, listId, createIfMissing });
  if (!listLink) return;

  const { results } = await runtime.db
    .prepare(
      `SELECT id FROM todos
       WHERE list_id = ?
       ORDER BY CASE WHEN parent_id IS NULL THEN 0 ELSE 1 END, created_at ASC`,
    )
    .bind(listId)
    .all<{ id: string }>();

  for (const row of results || []) {
    await pushTodoWithSession({ runtime, session, todoId: row.id });
  }
}

export async function renameListInGoogle(
  db: D1Database,
  env: GoogleTasksEnv,
  userId: string,
  listId: string,
): Promise<void> {
  const runtime: SyncRuntime = { db, env, now: Date.now() };
  try {
    const session = await openSyncSession(runtime, userId);
    if (!session) return;
    await ensureGoogleListLink({ runtime, session, listId });
    await clearConnectionError({ db, userId, now: runtime.now });
  } catch (err) {
    if (err instanceof QuotaExceededError) return;
    await recordConnectionError({ db, userId, error: err, now: runtime.now });
  }
}

export async function pushListToGoogleWithOptions(input: {
  db: D1Database;
  env: GoogleTasksEnv;
  userId: string;
  listId: string;
  createIfMissing?: boolean;
  ctx?: WaitUntilCtx;
}): Promise<void> {
  const runtime: SyncRuntime = {
    db: input.db,
    env: input.env,
    ctx: input.ctx,
    now: Date.now(),
  };
  try {
    const session = await openSyncSession(runtime, input.userId);
    if (!session) return;
    await pushAllListTodosWithSession({
      runtime,
      session,
      listId: input.listId,
      createIfMissing: input.createIfMissing,
    });
    await clearConnectionError({ db: input.db, userId: input.userId, now: runtime.now });
  } catch (err) {
    if (err instanceof QuotaExceededError) return;
    await recordConnectionError({
      db: input.db,
      userId: input.userId,
      error: err,
      now: runtime.now,
    });
    if (err instanceof GoogleApiError && err.isRetryable) {
      await enqueueSyncOp(
        input.db,
        {
          userId: input.userId,
          opType: 'push_list',
          listId: input.listId,
          lastError: err.message,
        },
        runtime.now,
      );
    }
  }
}

export async function pushListToGoogle(
  db: D1Database,
  env: GoogleTasksEnv,
  userId: string,
  listId: string,
): Promise<void> {
  await pushListToGoogleWithOptions({ db, env, userId, listId });
}

async function processUserDeleteOps(
  runtime: SyncRuntime,
  links: readonly GoogleTaskLinkRow[],
): Promise<void> {
  const byUser = new Map<string, GoogleTaskLinkRow[]>();
  for (const link of links) {
    const bucket = byUser.get(link.user_id) ?? [];
    bucket.push(link);
    byUser.set(link.user_id, bucket);
  }
  for (const [userId, items] of byUser) {
    try {
      const session = await openSyncSession(runtime, userId);
      if (!session) continue;
      for (const link of items) {
        await ensureQuota(runtime, userId);
        await deleteGoogleTask({
          accessToken: session.accessToken,
          googleListId: link.google_list_id,
          googleTaskId: link.google_task_id,
        });
        await runtime.db
          .prepare(
            "DELETE FROM google_sync_queue WHERE user_id = ? AND op_type = 'delete_todo' AND google_task_id = ?",
          )
          .bind(userId, link.google_task_id)
          .run();
      }
      await clearConnectionError({ db: runtime.db, userId, now: runtime.now });
    } catch (err) {
      if (!(err instanceof QuotaExceededError)) {
        await recordConnectionError({ db: runtime.db, userId, error: err, now: runtime.now });
      }
    }
  }
}

async function loadTaskLinksByIds(
  db: D1Database,
  todoIds: readonly string[],
): Promise<GoogleTaskLinkRow[]> {
  const rows: GoogleTaskLinkRow[] = [];
  for (let i = 0; i < todoIds.length; i += 50) {
    const chunk = todoIds.slice(i, i + 50);
    const placeholders = chunk.map(() => '?').join(', ');
    const { results } = await db
      .prepare(`SELECT * FROM google_task_links WHERE todo_id IN (${placeholders})`)
      .bind(...chunk)
      .all<GoogleTaskLinkRow>();
    if (results?.length) rows.push(...results);
  }
  return rows;
}

export async function captureAndEnqueueTodoDeletes(input: {
  db: D1Database;
  ctx: WaitUntilCtx;
  env: GoogleTasksEnv;
  todoIds: readonly string[];
  now?: number;
}): Promise<void> {
  const uniqueIds = [...new Set(input.todoIds)].filter(Boolean);
  if (!uniqueIds.length || !getGoogleTasksConfig(input.env)) return;

  const links = await loadTaskLinksByIds(input.db, uniqueIds);
  if (!links.length) return;
  const now = input.now ?? Date.now();

  for (const link of links) {
    await enqueueSyncOp(
      input.db,
      {
        userId: link.user_id,
        opType: 'delete_todo',
        listId: link.list_id,
        todoId: link.todo_id,
        googleListId: link.google_list_id,
        googleTaskId: link.google_task_id,
        nextRetryAt: now,
      },
      now,
    );
  }
  runGoogleTaskAsync(input.ctx, processUserDeleteOps({ db: input.db, env: input.env, now }, links));
}

export async function captureAndEnqueueListDelete(input: {
  db: D1Database;
  ctx: WaitUntilCtx;
  env: GoogleTasksEnv;
  listId: string;
  now?: number;
}): Promise<void> {
  if (!input.listId || !getGoogleTasksConfig(input.env)) return;
  const link = await input.db
    .prepare('SELECT * FROM google_list_links WHERE list_id = ?')
    .bind(input.listId)
    .first<GoogleListLinkRow>();
  if (!link || isSentinelGoogleListId(link.google_list_id)) return;

  const now = input.now ?? Date.now();
  await enqueueSyncOp(
    input.db,
    {
      userId: link.user_id,
      opType: 'delete_list',
      listId: link.list_id,
      googleListId: link.google_list_id,
      nextRetryAt: now,
    },
    now,
  );

  runGoogleTaskAsync(
    input.ctx,
    (async () => {
      const runtime: SyncRuntime = { db: input.db, env: input.env, now };
      try {
        const session = await openSyncSession(runtime, link.user_id);
        if (!session) return;
        await ensureQuota(runtime, link.user_id);
        await deleteGoogleTaskList({
          accessToken: session.accessToken,
          googleListId: link.google_list_id,
        });
        await input.db
          .prepare(
            "DELETE FROM google_sync_queue WHERE user_id = ? AND op_type = 'delete_list' AND google_list_id = ?",
          )
          .bind(link.user_id, link.google_list_id)
          .run();
        await clearConnectionError({ db: input.db, userId: link.user_id, now });
      } catch (err) {
        if (!(err instanceof QuotaExceededError)) {
          await recordConnectionError({ db: input.db, userId: link.user_id, error: err, now });
        }
      }
    })(),
  );
}
