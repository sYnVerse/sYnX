/**
 * Public facade for server-side Google Tasks two-way sync (issue #203).
 */

import {
  GOOGLE_TASKS_DAILY_USER_QUOTA,
  GOOGLE_TASKS_SYNC_REASON,
  getUtcDateKey,
  type GoogleTasksListSetting,
  type GoogleTasksStatus,
} from "@synx/shared";
import { decryptGoogleToken } from "./google-crypto.server";
import { getGoogleTasksConfig, revokeGoogleToken } from "./google-tasks-client.server";
import {
  consumeGoogleQuota,
  getGoogleConnection,
  runGoogleTaskAsync,
  type GoogleTasksEnv,
  type WaitUntilCtx,
} from "./google-tasks-core.server";
import {
  captureAndEnqueueListDelete,
  captureAndEnqueueTodoDeletes,
  pushListToGoogle,
} from "./google-tasks-push.server";
import {
  importGoogleTaskLists,
  listImportableGoogleLists,
  processGoogleSyncCron,
  pullUserFromGoogle,
} from "./google-tasks-pull.server";

export {
  captureAndEnqueueListDelete,
  captureAndEnqueueTodoDeletes,
  consumeGoogleQuota,
  importGoogleTaskLists,
  listImportableGoogleLists,
  processGoogleSyncCron,
  pullUserFromGoogle,
  pushListToGoogle,
  runGoogleTaskAsync,
  type GoogleTasksEnv,
  type WaitUntilCtx,
};

export function scheduleGoogleTasksPushForList(
  ctx: WaitUntilCtx,
  env: GoogleTasksEnv | null | undefined,
  options: { listId: string; ownerId?: string; reason?: string }
): void {
  if (!env || !options.listId || !options.ownerId) return;
  if (!getGoogleTasksConfig(env) || options.reason === GOOGLE_TASKS_SYNC_REASON) return;
  const ownerId = options.ownerId;
  runGoogleTaskAsync(
    ctx,
    (async () => {
      const conn = await getGoogleConnection(env.DB, ownerId);
      if (!conn || !conn.sync_enabled || conn.needs_reconnect) return;
      await pushListToGoogle(env.DB, env, ownerId, options.listId);
    })()
  );
}

export function scheduleGoogleTasksPull(input: {
  ctx: WaitUntilCtx;
  env: GoogleTasksEnv;
  userId: string;
  force?: boolean;
}): void {
  if (!getGoogleTasksConfig(input.env)) return;
  runGoogleTaskAsync(
    input.ctx,
    pullUserFromGoogle({
      db: input.env.DB,
      env: input.env,
      ctx: input.ctx,
      userId: input.userId,
      force: input.force,
    })
  );
}

type StatusListRow = {
  id: string;
  name: string;
  google_list_id: string | null;
  google_list_title: string | null;
  sync_enabled: number | null;
  is_imported: number | null;
  last_synced_at: number | null;
  last_error: string | null;
};

function mapStatusListRow(row: StatusListRow): GoogleTasksListSetting {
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
}

export async function getGoogleTasksStatus(input: {
  db: D1Database;
  env: GoogleTasksEnv;
  userId: string;
  now?: number;
}): Promise<GoogleTasksStatus> {
  const now = input.now ?? Date.now();
  const configured = Boolean(getGoogleTasksConfig(input.env));
  const [conn, listRes] = await Promise.all([
    getGoogleConnection(input.db, input.userId),
    input.db
      .prepare(
        `SELECT l.id, l.name, gll.google_list_id, gll.google_list_title,
                gll.sync_enabled, gll.is_imported, gll.last_synced_at, gll.last_error
         FROM lists l
         LEFT JOIN list_archives la ON la.list_id = l.id AND la.user_id = ?
         LEFT JOIN google_list_links gll ON gll.list_id = l.id
         WHERE l.owner_id = ?
           AND COALESCE(l.is_wishlist, 0) = 0
           AND la.archived_at IS NULL
         ORDER BY l.created_at DESC`
      )
      .bind(input.userId, input.userId)
      .all<StatusListRow>(),
  ]);

  const today = getUtcDateKey(now);
  const quotaUsed = conn && conn.daily_request_date === today ? Number(conn.daily_request_count ?? 0) : 0;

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
    lists: (listRes.results || []).map(mapStatusListRow),
  };
}

export async function disconnectGoogleTasks(input: {
  db: D1Database;
  env: GoogleTasksEnv;
  userId: string;
}): Promise<void> {
  const conn = await getGoogleConnection(input.db, input.userId);
  const config = getGoogleTasksConfig(input.env);
  if (conn && config) {
    try {
      const refreshToken = await decryptGoogleToken({
        value: conn.encrypted_refresh_token,
        secret: config.tokenKey,
      });
      await revokeGoogleToken({ token: refreshToken });
    } catch {
      // Best-effort revocation; always remove local credentials & links.
    }
  }
  await input.db.batch([
    input.db.prepare("DELETE FROM google_sync_queue WHERE user_id = ?").bind(input.userId),
    input.db.prepare("DELETE FROM google_task_links WHERE user_id = ?").bind(input.userId),
    input.db.prepare("DELETE FROM google_list_links WHERE user_id = ?").bind(input.userId),
    input.db.prepare("DELETE FROM google_oauth_states WHERE user_id = ?").bind(input.userId),
    input.db.prepare("DELETE FROM google_connections WHERE user_id = ?").bind(input.userId),
  ]);
}
