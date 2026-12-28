/**
 * Inbound pull, conflict merging, opt-in list import, and cron queue processing
 * for Google Tasks two-way sync.
 */

import {
  GOOGLE_TASKS_CRON_PULL_INTERVAL_MS,
  GOOGLE_TASKS_MAX_RETRY_ATTEMPTS,
  GOOGLE_TASKS_PULL_COOLDOWN_MS,
  GOOGLE_TASKS_SYNC_REASON,
  applyGoogleDueDateToReminder,
  computeGoogleSyncRetryDelayMs,
  formatReminderDateInZone,
  parseGoogleDueDate,
  resolveGoogleTaskConflict,
  stripGoogleListPrefix,
  type GoogleTaskListSummary,
} from '@synx/shared';
import {
  GoogleApiError,
  deleteGoogleTask,
  deleteGoogleTaskList,
  getGoogleTasksConfig,
  listGoogleTaskLists,
  listGoogleTasks,
  type GoogleTaskResource,
} from './google-tasks-client.server';
import {
  QuotaExceededError,
  clearConnectionError,
  ensureGoogleListLink,
  ensureQuota,
  getGoogleConnection,
  isListEligibleForSync,
  isSentinelGoogleListId,
  openSyncSession,
  recordConnectionError,
  upsertTaskLinkRow,
  type GoogleListLinkRow,
  type GoogleTaskLinkRow,
  type GoogleTasksEnv,
  type ListEligibilityRow,
  type SessionTokenCache,
  type SyncQueueRow,
  type SyncRuntime,
  type TodoSyncRow,
  type WaitUntilCtx,
} from './google-tasks-core.server';
import { pushAllListTodosWithSession, pushTodoWithSession } from './google-tasks-push.server';
import { TodoManager } from './to-do-manager';
import { broadcastListUpdate, broadcastUserEvent } from './list-sync-broadcast.server';

interface PullListState {
  runtime: SyncRuntime;
  session: SessionTokenCache;
  listLink: GoogleListLinkRow;
  manager: TodoManager;
  linkByGoogleId: Map<string, GoogleTaskLinkRow>;
  localById: Map<string, TodoSyncRow>;
  todosToPushBack: Set<string>;
}

function parseIsoMs(iso?: string | null): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function sortParentsFirst(tasks: readonly GoogleTaskResource[]): GoogleTaskResource[] {
  return [...tasks].sort((a, b) => (a.parent ? 1 : 0) - (b.parent ? 1 : 0));
}

async function syncOwnedListLinks(runtime: SyncRuntime, session: SessionTokenCache): Promise<void> {
  const { results } = await runtime.db
    .prepare(
      `SELECT l.id, l.name, l.owner_id, l.is_wishlist, la.archived_at,
              gll.sync_enabled AS g_sync_enabled,
              gll.google_list_id AS g_google_list_id
       FROM lists l
       LEFT JOIN list_archives la ON la.list_id = l.id AND la.user_id = ?
       LEFT JOIN google_list_links gll ON gll.list_id = l.id
       WHERE l.owner_id = ?`,
    )
    .bind(session.userId, session.userId)
    .all<
      ListEligibilityRow & {
        g_sync_enabled: number | null;
        g_google_list_id: string | null;
      }
    >();

  for (const row of results || []) {
    if (!isListEligibleForSync(row, session.userId)) continue;
    if (row.g_sync_enabled !== 1) continue;
    if (!row.g_google_list_id || isSentinelGoogleListId(row.g_google_list_id)) continue;
    await ensureGoogleListLink({ runtime, session, listId: row.id });
  }
}

async function loadEnabledListLinks(db: D1Database, userId: string): Promise<GoogleListLinkRow[]> {
  const { results } = await db
    .prepare(
      `SELECT gll.*
       FROM google_list_links gll
       JOIN lists l ON l.id = gll.list_id
       LEFT JOIN list_archives la ON la.list_id = l.id AND la.user_id = gll.user_id
       WHERE gll.user_id = ?
         AND gll.sync_enabled = 1
         AND gll.google_list_id NOT LIKE 'disabled:%'
         AND gll.google_list_id NOT LIKE 'pending:%'
         AND l.owner_id = gll.user_id
         AND COALESCE(l.is_wishlist, 0) = 0
         AND la.archived_at IS NULL`,
    )
    .bind(userId)
    .all<GoogleListLinkRow>();
  return results || [];
}

async function loadListMaps(state: {
  db: D1Database;
  userId: string;
  listId: string;
  googleListId: string;
}) {
  const [linksRes, todosRes] = await Promise.all([
    state.db
      .prepare('SELECT * FROM google_task_links WHERE user_id = ? AND google_list_id = ?')
      .bind(state.userId, state.googleListId)
      .all<GoogleTaskLinkRow>(),
    state.db
      .prepare(
        `SELECT id, list_id, text, completed, created_at, updated_at, priority,
                reminder_at, parent_id, recurrence, duration_minutes
         FROM todos WHERE list_id = ?`,
      )
      .bind(state.listId)
      .all<TodoSyncRow>(),
  ]);

  const linkByGoogleId = new Map<string, GoogleTaskLinkRow>();
  for (const link of linksRes.results || []) linkByGoogleId.set(link.google_task_id, link);
  const localById = new Map<string, TodoSyncRow>();
  for (const todo of todosRes.results || []) localById.set(todo.id, todo);
  return { linkByGoogleId, localById };
}

async function handleRemoteDeletedTask(
  ctx: PullListState,
  remoteId: string,
  existingLink: GoogleTaskLinkRow | undefined,
): Promise<boolean> {
  if (!existingLink) return false;
  let changed = false;
  if (ctx.localById.has(existingLink.todo_id)) {
    await ctx.manager.delete(existingLink.todo_id);
    ctx.localById.delete(existingLink.todo_id);
    changed = true;
  }
  await ctx.runtime.db
    .prepare('DELETE FROM google_task_links WHERE todo_id = ?')
    .bind(existingLink.todo_id)
    .run();
  ctx.linkByGoogleId.delete(remoteId);
  return changed;
}

async function createLocalFromRemoteTask(
  ctx: PullListState,
  remote: GoogleTaskResource,
): Promise<boolean> {
  const title = (remote.title ?? '').trim();
  if (!remote.id || !title) return false;
  const dueDate = parseGoogleDueDate(remote.due);
  const completed = remote.status === 'completed';
  const parentTodoId = remote.parent
    ? (ctx.linkByGoogleId.get(remote.parent)?.todo_id ?? null)
    : null;
  const reminderAt = applyGoogleDueDateToReminder({
    newDateStr: dueDate,
    existingReminderAt: null,
    timeZone: ctx.session.timeZone,
  });

  const created = await ctx.manager.create(
    title,
    'none',
    reminderAt ?? undefined,
    parentTodoId ?? undefined,
    'none',
    null,
    ctx.session.userId,
  );
  if (completed) {
    await ctx.manager.setCompleted(created.id, true, { source: 'api' });
  }

  await upsertTaskLinkRow({
    db: ctx.runtime.db,
    todoId: created.id,
    userId: ctx.session.userId,
    listId: ctx.listLink.list_id,
    googleListId: ctx.listLink.google_list_id,
    googleTaskId: remote.id,
    etag: remote.etag ?? null,
    text: title,
    dueDate,
    completed,
    parentId: parentTodoId,
    metaLine: null,
    now: ctx.runtime.now,
  });

  ctx.linkByGoogleId.set(remote.id, {
    todo_id: created.id,
    user_id: ctx.session.userId,
    list_id: ctx.listLink.list_id,
    google_list_id: ctx.listLink.google_list_id,
    google_task_id: remote.id,
    etag: remote.etag ?? null,
    synced_text: title,
    synced_due_date: dueDate,
    synced_completed: completed ? 1 : 0,
    synced_parent_id: parentTodoId,
    synced_notes_meta: null,
    last_synced_at: ctx.runtime.now,
  });
  return true;
}

async function applyTextAndDueUpdate(input: {
  ctx: PullListState;
  local: TodoSyncRow;
  text?: string;
  dueDate?: string | null;
}): Promise<boolean> {
  if (input.text === undefined && input.dueDate === undefined) return false;
  const nextReminderAt =
    input.dueDate !== undefined
      ? applyGoogleDueDateToReminder({
          newDateStr: input.dueDate,
          existingReminderAt: input.local.reminder_at,
          timeZone: input.ctx.session.timeZone,
        })
      : undefined;
  await input.ctx.manager.updateFields(input.local.id, {
    ...(input.text !== undefined ? { text: input.text } : {}),
    ...(nextReminderAt !== undefined ? { reminderAt: nextReminderAt } : {}),
  });
  return true;
}

async function applyCompletionUpdate(input: {
  ctx: PullListState;
  local: TodoSyncRow;
  completed: boolean;
  googleCheckedOff: boolean;
  snapshot: { text: string; due: string | null; completed: boolean; parent: string | null };
}): Promise<void> {
  const { ctx, local, completed, googleCheckedOff, snapshot } = input;
  const outcome = await ctx.manager.setCompleted(local.id, completed, {
    source: 'api',
    userId: ctx.session.userId,
    timeZone: ctx.session.timeZone ?? 'UTC',
  });
  const isRepeating = Boolean(local.recurrence && local.recurrence !== 'none');
  if (!googleCheckedOff || !isRepeating) return;
  snapshot.completed = Boolean(outcome.todo.completed);
  snapshot.due =
    outcome.todo.reminderAt != null
      ? formatReminderDateInZone({
          epochMs: outcome.todo.reminderAt,
          timeZone: ctx.session.timeZone,
        })
      : null;
  snapshot.text = outcome.todo.text;
  snapshot.parent = outcome.todo.parentId ?? null;
  ctx.todosToPushBack.add(local.id);
}

async function applyConflictUpdates(
  ctx: PullListState,
  local: TodoSyncRow,
  conflict: ReturnType<typeof resolveGoogleTaskConflict>,
): Promise<{
  changed: boolean;
  snapshot: { text: string; due: string | null; completed: boolean; parent: string | null };
}> {
  const { applyToSynx, resolved, googleCheckedOff } = conflict;
  const snapshot = {
    text: resolved.text,
    due: resolved.dueDate,
    completed: resolved.completed,
    parent: resolved.parentId,
  };
  let changed = await applyTextAndDueUpdate({
    ctx,
    local,
    text: applyToSynx.text,
    dueDate: applyToSynx.dueDate,
  });

  if (applyToSynx.parentId !== undefined) {
    await ctx.runtime.db
      .prepare(
        'UPDATE todos SET parent_id = ?, updated_at = ?, version = COALESCE(version, 1) + 1 WHERE id = ? AND list_id = ?',
      )
      .bind(applyToSynx.parentId, ctx.runtime.now, local.id, ctx.listLink.list_id)
      .run();
    changed = true;
  }

  if (applyToSynx.completed !== undefined) {
    await applyCompletionUpdate({
      ctx,
      local,
      completed: applyToSynx.completed,
      googleCheckedOff,
      snapshot,
    });
    changed = true;
  }
  return { changed, snapshot };
}

async function reconcileExistingLink(
  ctx: PullListState,
  existingLink: GoogleTaskLinkRow,
  remote: GoogleTaskResource,
): Promise<boolean> {
  const local = ctx.localById.get(existingLink.todo_id);
  if (!local) {
    await ctx.runtime.db
      .prepare('DELETE FROM google_task_links WHERE todo_id = ?')
      .bind(existingLink.todo_id)
      .run();
    return false;
  }

  const localDue =
    local.reminder_at != null && Number.isFinite(local.reminder_at)
      ? formatReminderDateInZone({ epochMs: local.reminder_at, timeZone: ctx.session.timeZone })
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
      text: (remote.title ?? '').trim() || local.text,
      dueDate: parseGoogleDueDate(remote.due),
      completed: remote.status === 'completed',
      parentId: remote.parent ? (ctx.linkByGoogleId.get(remote.parent)?.todo_id ?? null) : null,
      updatedAt: parseIsoMs(remote.updated),
    },
    base: {
      text: existingLink.synced_text,
      dueDate: existingLink.synced_due_date,
      completed: Boolean(existingLink.synced_completed),
      parentId: existingLink.synced_parent_id,
    },
  });

  const { changed, snapshot } = await applyConflictUpdates(ctx, local, conflict);
  if (conflict.pushToGoogle) ctx.todosToPushBack.add(local.id);

  await ctx.runtime.db
    .prepare(
      `UPDATE google_task_links
       SET etag = ?, synced_text = ?, synced_due_date = ?, synced_completed = ?,
           synced_parent_id = ?, last_synced_at = ?
       WHERE todo_id = ?`,
    )
    .bind(
      remote.etag ?? existingLink.etag,
      snapshot.text,
      snapshot.due,
      snapshot.completed ? 1 : 0,
      snapshot.parent,
      ctx.runtime.now,
      local.id,
    )
    .run();

  return changed;
}

async function fetchRemoteTasksForList(input: {
  runtime: SyncRuntime;
  session: SessionTokenCache;
  listLink: GoogleListLinkRow;
}): Promise<GoogleTaskResource[] | null> {
  const { runtime, session, listLink } = input;
  try {
    return await listGoogleTasks(
      { accessToken: session.accessToken, googleListId: listLink.google_list_id },
      {
        updatedMin: listLink.last_updated_min,
        showDeleted: true,
        showHidden: true,
        showCompleted: true,
        onCall: () => ensureQuota(runtime, session.userId),
      },
    );
  } catch (err) {
    if (err instanceof GoogleApiError && err.isNotFound) {
      await runtime.db.batch([
        runtime.db
          .prepare('DELETE FROM google_list_links WHERE list_id = ?')
          .bind(listLink.list_id),
        runtime.db
          .prepare('DELETE FROM google_task_links WHERE list_id = ?')
          .bind(listLink.list_id),
      ]);
      return null;
    }
    const msg = (err instanceof Error ? err.message : String(err)).slice(0, 300);
    await runtime.db
      .prepare('UPDATE google_list_links SET last_error = ? WHERE list_id = ?')
      .bind(msg, listLink.list_id)
      .run();
    throw err;
  }
}

function applyRemoteTaskItem(ctx: PullListState, remote: GoogleTaskResource): Promise<boolean> {
  if (!remote.id) return Promise.resolve(false);
  const existing = ctx.linkByGoogleId.get(remote.id);
  if (remote.deleted) return handleRemoteDeletedTask(ctx, remote.id, existing);
  if (!existing) return createLocalFromRemoteTask(ctx, remote);
  return reconcileExistingLink(ctx, existing, remote);
}

async function pullSingleList(input: {
  runtime: SyncRuntime;
  session: SessionTokenCache;
  listLink: GoogleListLinkRow;
  todosToPushBack: Set<string>;
}): Promise<boolean> {
  const { runtime, session, listLink, todosToPushBack } = input;
  const pullStartedIso = new Date(runtime.now).toISOString();
  const remoteTasks = await fetchRemoteTasksForList({ runtime, session, listLink });
  if (!remoteTasks) return false;

  const maps = await loadListMaps({
    db: runtime.db,
    userId: session.userId,
    listId: listLink.list_id,
    googleListId: listLink.google_list_id,
  });
  const ctx: PullListState = {
    runtime,
    session,
    listLink,
    manager: new TodoManager(runtime.db, listLink.list_id),
    linkByGoogleId: maps.linkByGoogleId,
    localById: maps.localById,
    todosToPushBack,
  };

  let changed = false;
  for (const remote of sortParentsFirst(remoteTasks)) {
    const itemChanged = await applyRemoteTaskItem(ctx, remote);
    if (itemChanged) changed = true;
  }

  await runtime.db
    .prepare(
      'UPDATE google_list_links SET last_updated_min = ?, last_synced_at = ?, last_error = NULL WHERE list_id = ?',
    )
    .bind(pullStartedIso, runtime.now, listLink.list_id)
    .run();
  return changed;
}

async function notifyPulledChanges(input: {
  runtime: SyncRuntime;
  userId: string;
  changedListIds: readonly string[];
}): Promise<void> {
  if (!input.changedListIds.length) return;
  await input.runtime.db
    .prepare('UPDATE google_connections SET last_pull_changed_at = ? WHERE user_id = ?')
    .bind(input.runtime.now, input.userId)
    .run();
  for (const listId of input.changedListIds) {
    broadcastListUpdate(input.runtime.ctx, input.runtime.env, {
      listId,
      ownerId: input.userId,
      reason: GOOGLE_TASKS_SYNC_REASON,
      pushUrgency: 'none',
    });
  }
  broadcastUserEvent(input.runtime.ctx, input.runtime.env, input.userId, {
    type: 'lists_changed',
    reason: GOOGLE_TASKS_SYNC_REASON,
  });
}

function getSkipReason(input: {
  conn: Awaited<ReturnType<typeof getGoogleConnection>>;
  force?: boolean;
  throttleMs: number;
  now: number;
}): string | null {
  if (!input.conn) return 'not_connected';
  if (!input.conn.sync_enabled) return 'disabled';
  if (input.conn.needs_reconnect) return 'needs_reconnect';
  const withinCooldown =
    !input.force &&
    input.conn.last_pull_at != null &&
    input.now - input.conn.last_pull_at < input.throttleMs;
  return withinCooldown ? 'throttled' : null;
}

export async function pullUserFromGoogle(input: {
  db: D1Database;
  env: GoogleTasksEnv;
  ctx: WaitUntilCtx;
  userId: string;
  force?: boolean;
  throttleMs?: number;
  now?: number;
}): Promise<{ changedListIds: string[]; skippedReason?: string }> {
  const now = input.now ?? Date.now();
  if (!getGoogleTasksConfig(input.env))
    return { changedListIds: [], skippedReason: 'not_configured' };

  const conn = await getGoogleConnection(input.db, input.userId);
  const skip = getSkipReason({
    conn,
    force: input.force,
    throttleMs: input.throttleMs ?? GOOGLE_TASKS_PULL_COOLDOWN_MS,
    now,
  });
  if (skip) return { changedListIds: [], skippedReason: skip };

  await input.db
    .prepare('UPDATE google_connections SET last_pull_at = ?, updated_at = ? WHERE user_id = ?')
    .bind(now, now, input.userId)
    .run();

  const runtime: SyncRuntime = { db: input.db, env: input.env, ctx: input.ctx, now };
  let session: SessionTokenCache | null;
  try {
    session = await openSyncSession(runtime, input.userId);
  } catch {
    return { changedListIds: [], skippedReason: 'error' };
  }
  if (!session) return { changedListIds: [], skippedReason: 'disabled' };

  const changedListIds: string[] = [];
  const todosToPushBack = new Set<string>();
  try {
    await syncOwnedListLinks(runtime, session);
    const links = await loadEnabledListLinks(input.db, input.userId);
    for (const listLink of links) {
      if (await pullSingleList({ runtime, session, listLink, todosToPushBack })) {
        changedListIds.push(listLink.list_id);
      }
    }
    for (const todoId of todosToPushBack) {
      await pushTodoWithSession({ runtime, session, todoId });
    }
    await notifyPulledChanges({ runtime, userId: input.userId, changedListIds });
    await clearConnectionError({ db: input.db, userId: input.userId, now });
    return { changedListIds };
  } catch (err) {
    if (err instanceof QuotaExceededError) return { changedListIds, skippedReason: 'quota' };
    await recordConnectionError({ db: input.db, userId: input.userId, error: err, now });
    return { changedListIds, skippedReason: 'error' };
  }
}

export async function listImportableGoogleLists(input: {
  db: D1Database;
  env: GoogleTasksEnv;
  userId: string;
  now?: number;
}): Promise<GoogleTaskListSummary[]> {
  const runtime: SyncRuntime = { db: input.db, env: input.env, now: input.now ?? Date.now() };
  const session = await openSyncSession(runtime, input.userId);
  if (!session) throw new GoogleApiError('Google Tasks is not connected', 400);

  const [remoteLists, linkedRes] = await Promise.all([
    listGoogleTaskLists({
      accessToken: session.accessToken,
      onCall: () => ensureQuota(runtime, input.userId),
    }),
    input.db
      .prepare('SELECT google_list_id FROM google_list_links WHERE user_id = ?')
      .bind(input.userId)
      .all<{ google_list_id: string }>(),
  ]);
  const linkedIds = new Set((linkedRes.results || []).map((r) => r.google_list_id));
  return remoteLists.map((list) => ({
    id: list.id,
    title: list.title,
    hasSynxPrefix: list.title.startsWith('sYnX · '),
    alreadyLinked: linkedIds.has(list.id),
  }));
}

async function importSingleGoogleList(input: {
  runtime: SyncRuntime;
  session: SessionTokenCache;
  googleListId: string;
  title: string;
}): Promise<{ listId: string; taskCount: number }> {
  const { runtime, session, googleListId, title } = input;
  const listId = crypto.randomUUID();
  await runtime.db.batch([
    runtime.db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode, category, revision) VALUES (?, ?, ?, ?, 'private', 'Checklist', 1)",
      )
      .bind(listId, stripGoogleListPrefix(title), session.userId, runtime.now),
    runtime.db
      .prepare(
        `INSERT INTO google_list_links (
           list_id, user_id, google_list_id, google_list_title, sync_enabled, is_imported,
           last_updated_min, last_synced_at, last_error
         ) VALUES (?, ?, ?, ?, 1, 1, ?, ?, NULL)`,
      )
      .bind(
        listId,
        session.userId,
        googleListId,
        title,
        new Date(runtime.now).toISOString(),
        runtime.now,
      ),
  ]);

  const remoteTasks = await listGoogleTasks(
    { accessToken: session.accessToken, googleListId },
    {
      showDeleted: false,
      showHidden: true,
      showCompleted: true,
      onCall: () => ensureQuota(runtime, session.userId),
    },
  );

  const maps = {
    linkByGoogleId: new Map<string, GoogleTaskLinkRow>(),
    localById: new Map<string, TodoSyncRow>(),
  };
  const state: PullListState = {
    runtime,
    session,
    listLink: {
      list_id: listId,
      user_id: session.userId,
      google_list_id: googleListId,
      google_list_title: title,
      sync_enabled: 1,
      is_imported: 1,
      last_updated_min: null,
      last_synced_at: runtime.now,
      last_error: null,
    },
    manager: new TodoManager(runtime.db, listId),
    linkByGoogleId: maps.linkByGoogleId,
    localById: maps.localById,
    todosToPushBack: new Set(),
  };

  let taskCount = 0;
  for (const remote of sortParentsFirst(remoteTasks)) {
    if (!remote.id || remote.deleted) continue;
    if (await createLocalFromRemoteTask(state, remote)) taskCount += 1;
  }
  return { listId, taskCount };
}

export async function importGoogleTaskLists(input: {
  db: D1Database;
  env: GoogleTasksEnv;
  ctx: WaitUntilCtx;
  userId: string;
  googleListIds: readonly string[];
  now?: number;
}): Promise<{ importedListIds: string[]; importedTaskCount: number }> {
  const now = input.now ?? Date.now();
  const runtime: SyncRuntime = { db: input.db, env: input.env, ctx: input.ctx, now };
  const session = await openSyncSession(runtime, input.userId);
  if (!session) throw new GoogleApiError('Google Tasks is not connected', 400);

  const [remoteLists, existingLinks] = await Promise.all([
    listGoogleTaskLists({
      accessToken: session.accessToken,
      onCall: () => ensureQuota(runtime, input.userId),
    }),
    input.db
      .prepare('SELECT google_list_id FROM google_list_links WHERE user_id = ?')
      .bind(input.userId)
      .all<{ google_list_id: string }>(),
  ]);
  const remoteById = new Map(remoteLists.map((l) => [l.id, l]));
  const alreadyLinked = new Set((existingLinks.results || []).map((r) => r.google_list_id));

  const importedListIds: string[] = [];
  let importedTaskCount = 0;
  for (const googleListId of [...new Set(input.googleListIds)]) {
    const remoteList = remoteById.get(googleListId);
    if (!remoteList || alreadyLinked.has(googleListId)) continue;
    const res = await importSingleGoogleList({
      runtime,
      session,
      googleListId,
      title: remoteList.title,
    });
    importedListIds.push(res.listId);
    importedTaskCount += res.taskCount;
  }

  await notifyPulledChanges({ runtime, userId: input.userId, changedListIds: importedListIds });
  await clearConnectionError({ db: input.db, userId: input.userId, now });
  return { importedListIds, importedTaskCount };
}

async function executeQueueOp(
  runtime: SyncRuntime,
  session: SessionTokenCache,
  op: SyncQueueRow,
): Promise<void> {
  if (op.op_type === 'push_list' && op.list_id) {
    await pushAllListTodosWithSession({ runtime, session, listId: op.list_id });
  } else if (op.op_type === 'push_todo' && op.todo_id) {
    await pushTodoWithSession({ runtime, session, todoId: op.todo_id });
  } else if (op.op_type === 'delete_todo' && op.google_list_id && op.google_task_id) {
    await ensureQuota(runtime, op.user_id);
    await deleteGoogleTask({
      accessToken: session.accessToken,
      googleListId: op.google_list_id,
      googleTaskId: op.google_task_id,
    });
  } else if (op.op_type === 'delete_list' && op.google_list_id) {
    await ensureQuota(runtime, op.user_id);
    await deleteGoogleTaskList({
      accessToken: session.accessToken,
      googleListId: op.google_list_id,
    });
  } else if (op.op_type === 'pull_user') {
    await pullUserFromGoogle({
      db: runtime.db,
      env: runtime.env,
      ctx: runtime.ctx,
      userId: op.user_id,
      force: true,
      now: runtime.now,
    });
  }
}

async function handleQueueOpFailure(
  runtime: SyncRuntime,
  op: SyncQueueRow,
  err: unknown,
): Promise<void> {
  if (err instanceof QuotaExceededError) {
    await runtime.db
      .prepare('UPDATE google_sync_queue SET next_retry_at = ?, updated_at = ? WHERE id = ?')
      .bind(runtime.now + 60 * 60 * 1000, runtime.now, op.id)
      .run();
    return;
  }
  const nextAttempts = op.attempts + 1;
  await recordConnectionError({ db: runtime.db, userId: op.user_id, error: err, now: runtime.now });
  const dropOp =
    (err instanceof GoogleApiError && err.isInvalidGrant) ||
    nextAttempts >= GOOGLE_TASKS_MAX_RETRY_ATTEMPTS;
  if (dropOp) {
    await runtime.db.prepare('DELETE FROM google_sync_queue WHERE id = ?').bind(op.id).run();
    return;
  }
  const msg = (err instanceof Error ? err.message : String(err)).slice(0, 300);
  await runtime.db
    .prepare(
      'UPDATE google_sync_queue SET attempts = ?, next_retry_at = ?, last_error = ?, updated_at = ? WHERE id = ?',
    )
    .bind(
      nextAttempts,
      runtime.now + computeGoogleSyncRetryDelayMs(nextAttempts),
      msg,
      runtime.now,
      op.id,
    )
    .run();
}

export async function processGoogleSyncCron(input: {
  db: D1Database;
  env: GoogleTasksEnv;
  ctx: WaitUntilCtx;
  now?: number;
  pruneOAuthStates?: boolean;
}): Promise<{ queueProcessed: number; usersPolled: number }> {
  if (!getGoogleTasksConfig(input.env)) return { queueProcessed: 0, usersPolled: 0 };
  const now = input.now ?? Date.now();
  const runtime: SyncRuntime = { db: input.db, env: input.env, ctx: input.ctx, now };

  if (input.pruneOAuthStates) {
    await input.db.prepare('DELETE FROM google_oauth_states WHERE expires_at <= ?').bind(now).run();
  }

  const { results: dueOps } = await input.db
    .prepare(
      `SELECT * FROM google_sync_queue
       WHERE next_retry_at <= ? AND attempts < ?
       ORDER BY next_retry_at ASC LIMIT 25`,
    )
    .bind(now, GOOGLE_TASKS_MAX_RETRY_ATTEMPTS)
    .all<SyncQueueRow>();

  let queueProcessed = 0;
  for (const op of dueOps || []) {
    queueProcessed += 1;
    try {
      const session = await openSyncSession(runtime, op.user_id);
      if (session) {
        await executeQueueOp(runtime, session, op);
        await clearConnectionError({ db: input.db, userId: op.user_id, now });
      }
      await input.db.prepare('DELETE FROM google_sync_queue WHERE id = ?').bind(op.id).run();
    } catch (err) {
      await handleQueueOpFailure(runtime, op, err);
    }
  }

  const { results: staleUsers } = await input.db
    .prepare(
      `SELECT user_id FROM google_connections
       WHERE sync_enabled = 1 AND needs_reconnect = 0
         AND (last_pull_at IS NULL OR last_pull_at <= ?)
       ORDER BY COALESCE(last_pull_at, 0) ASC LIMIT 5`,
    )
    .bind(now - GOOGLE_TASKS_CRON_PULL_INTERVAL_MS)
    .all<{ user_id: string }>();

  let usersPolled = 0;
  for (const row of staleUsers || []) {
    usersPolled += 1;
    await pullUserFromGoogle({
      db: input.db,
      env: input.env,
      ctx: input.ctx,
      userId: row.user_id,
      force: true,
      throttleMs: 0,
      now,
    });
  }
  return { queueProcessed, usersPolled };
}
