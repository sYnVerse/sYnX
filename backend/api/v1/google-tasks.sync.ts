import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import { getGoogleTasksConfig } from '../../services/google-tasks-client.server';
import { scheduleGoogleTasksPull } from '../../services/google-tasks-sync.server';
import {
  GOOGLE_TASKS_PULL_COOLDOWN_MS,
  SyncGoogleTasksRequestSchema,
  type GoogleTasksSyncResponse,
} from '@synx/shared';
import * as v from 'valibot';

/**
 * Non-blocking sync trigger called on app/web open and manual "Sync now".
 * Always responds immediately (202 Accepted) and executes Google API work
 * inside `ctx.waitUntil` so opening sYnX never waits on Google.
 */
export async function action({ request, context }: ApiRouteArgs) {
  const cf = getCloudflareContext(context);
  const env = cf.env;
  const user = await getRequestApiAuth(request, context);
  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!getGoogleTasksConfig(env)) {
    const body: GoogleTasksSyncResponse = {
      ok: true,
      queued: false,
      reason: 'not_configured',
    };
    return Response.json(body, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  }

  let force = false;
  try {
    const raw = await request.text();
    if (raw.trim()) {
      const parsed = v.safeParse(SyncGoogleTasksRequestSchema, JSON.parse(raw));
      if (parsed.success) {
        force = Boolean(parsed.output.force);
      }
    }
  } catch {
    // Empty or malformed optional body defaults to throttled sync
  }

  const conn = await env.DB.prepare(
    'SELECT sync_enabled, needs_reconnect, last_pull_at FROM google_connections WHERE user_id = ?',
  )
    .bind(user.userId)
    .first<{ sync_enabled: number; needs_reconnect: number; last_pull_at: number | null }>();

  if (!conn) {
    return Response.json(
      { ok: true, queued: false, reason: 'not_connected' } satisfies GoogleTasksSyncResponse,
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  if (!conn.sync_enabled) {
    return Response.json(
      { ok: true, queued: false, reason: 'disabled' } satisfies GoogleTasksSyncResponse,
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  if (conn.needs_reconnect) {
    return Response.json(
      { ok: true, queued: false, reason: 'needs_reconnect' } satisfies GoogleTasksSyncResponse,
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const now = Date.now();
  if (
    !force &&
    conn.last_pull_at != null &&
    now - conn.last_pull_at < GOOGLE_TASKS_PULL_COOLDOWN_MS
  ) {
    return Response.json(
      { ok: true, queued: false, reason: 'throttled' } satisfies GoogleTasksSyncResponse,
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  scheduleGoogleTasksPull({ ctx: cf.ctx, env, userId: user.userId, force });
  return Response.json({ ok: true, queued: true } satisfies GoogleTasksSyncResponse, {
    status: 202,
    headers: { 'Cache-Control': 'no-store' },
  });
}
