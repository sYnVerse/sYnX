import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import { ImportGoogleTaskListsSchema } from '@synx/shared';
import { internalServerError, parseJsonBody } from '../../services/request-body.server';
import {
  importGoogleTaskLists,
  listImportableGoogleLists,
} from '../../services/google-tasks-sync.server';
import { broadcastUserEvent } from '../../services/list-sync-broadcast.server';
import { GoogleApiError } from '../../services/google-tasks-client.server';

export async function loader({ request, context }: ApiRouteArgs) {
  const env = getCloudflareContext(context).env;
  const user = await getRequestApiAuth(request, context);
  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const lists = await listImportableGoogleLists({ db: env.DB, env, userId: user.userId });
    return Response.json({ lists }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    if (err instanceof GoogleApiError) {
      return Response.json(
        { error: err.message, needsReconnect: err.isInvalidGrant },
        { status: err.status === 400 ? 400 : 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return internalServerError(
      'google-tasks.import-lists',
      'Failed to list Google task lists',
      err,
    );
  }
}

export async function action({ request, context }: ApiRouteArgs) {
  const cf = getCloudflareContext(context);
  const env = cf.env;
  const user = await getRequestApiAuth(request, context);
  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const parsed = await parseJsonBody(request, ImportGoogleTaskListsSchema);
  if (!parsed.ok) return parsed.response;

  try {
    const result = await importGoogleTaskLists({
      db: env.DB,
      env,
      ctx: cf.ctx,
      userId: user.userId,
      googleListIds: parsed.data.googleListIds,
    });
    broadcastUserEvent(cf.ctx, env, user.userId, { type: 'google_tasks_changed' });
    return Response.json({ ok: true, ...result }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    if (err instanceof GoogleApiError) {
      return Response.json(
        { error: err.message, needsReconnect: err.isInvalidGrant },
        { status: err.status === 400 ? 400 : 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return internalServerError(
      'google-tasks.import-lists',
      'Failed to import Google task lists',
      err,
    );
  }
}
