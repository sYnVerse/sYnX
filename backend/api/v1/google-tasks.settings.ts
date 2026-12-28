import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import { UpdateGoogleTasksSettingsSchema } from '@synx/shared';
import { internalServerError, parseJsonBody } from '../../services/request-body.server';
import {
  getGoogleTasksStatus,
  pushListToGoogle,
  runGoogleTaskAsync,
  type GoogleTasksEnv,
  type WaitUntilCtx,
} from '../../services/google-tasks-sync.server';

async function updateListSyncPreference(input: {
  db: D1Database;
  env: GoogleTasksEnv;
  ctx: WaitUntilCtx;
  userId: string;
  listId: string;
  enabled: boolean;
}): Promise<boolean> {
  const { db, env, ctx, userId, listId, enabled } = input;
  const list = await db
    .prepare('SELECT id, name, owner_id FROM lists WHERE id = ?')
    .bind(listId)
    .first<{ id: string; name: string; owner_id: string }>();
  if (!list || list.owner_id !== userId) return false;

  const existing = await db
    .prepare('SELECT list_id FROM google_list_links WHERE list_id = ?')
    .bind(listId)
    .first<{ list_id: string }>();

  if (existing) {
    await db
      .prepare('UPDATE google_list_links SET sync_enabled = ? WHERE list_id = ? AND user_id = ?')
      .bind(enabled ? 1 : 0, listId, userId)
      .run();
  } else if (!enabled) {
    await db
      .prepare(
        `INSERT INTO google_list_links (
           list_id, user_id, google_list_id, google_list_title, sync_enabled, is_imported,
           last_updated_min, last_synced_at, last_error
         ) VALUES (?, ?, ?, ?, 0, 0, NULL, NULL, NULL)`,
      )
      .bind(listId, userId, `disabled:${listId}`, list.name)
      .run();
  }

  if (enabled) {
    await db
      .prepare(
        "DELETE FROM google_list_links WHERE list_id = ? AND google_list_id LIKE 'disabled:%'",
      )
      .bind(listId)
      .run();
    runGoogleTaskAsync(ctx, pushListToGoogle(db, env, userId, listId));
  }
  return true;
}

export async function action({ request, context }: ApiRouteArgs) {
  const cf = getCloudflareContext(context);
  const env = cf.env;
  const user = await getRequestApiAuth(request, context);
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const parsed = await parseJsonBody(request, UpdateGoogleTasksSettingsSchema);
  if (!parsed.ok) return parsed.response;

  const now = Date.now();
  try {
    const conn = await env.DB.prepare('SELECT user_id FROM google_connections WHERE user_id = ?')
      .bind(user.userId)
      .first<{ user_id: string }>();
    if (!conn) return Response.json({ error: 'Google Tasks is not connected' }, { status: 400 });

    if (parsed.data.syncEnabled !== undefined) {
      await env.DB.prepare(
        'UPDATE google_connections SET sync_enabled = ?, updated_at = ? WHERE user_id = ?',
      )
        .bind(parsed.data.syncEnabled ? 1 : 0, now, user.userId)
        .run();
    }

    if (parsed.data.listSync) {
      const ok = await updateListSyncPreference({
        db: env.DB,
        env,
        ctx: cf.ctx,
        userId: user.userId,
        listId: parsed.data.listSync.listId,
        enabled: parsed.data.listSync.enabled,
      });
      if (!ok)
        return Response.json({ error: 'List not found or not owned by user' }, { status: 404 });
    }

    const status = await getGoogleTasksStatus({ db: env.DB, env, userId: user.userId, now });
    return Response.json(status, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return internalServerError(
      'google-tasks.settings',
      'Failed to update Google Tasks settings',
      err,
    );
  }
}
