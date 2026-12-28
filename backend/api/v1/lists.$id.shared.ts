import type { ApiRouteArgs } from '../types';
import { UpdateSharedListPreferencesSchema } from '@synx/shared';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import { parseJsonBody } from '../../services/request-body.server';
import {
  removeSharedListAccess,
  setSharedListNotificationsMuted,
} from '../../services/shared-lists.server';
import { broadcastUserEvent, getRequestClientId } from '../../services/list-sync-broadcast.server';

/**
 * PATCH /api/v1/lists/:id/shared — update per-user preferences (e.g. mute notifications)
 * for a non-owned shared list without removing shared access.
 *
 * DELETE /api/v1/lists/:id/shared — remove a list from the caller's "Shared with me" view.
 * Does not delete the list itself or change share mode.
 */
export async function action({ request, params, context }: ApiRouteArgs<{ id: string }>) {
  if (request.method !== 'DELETE' && request.method !== 'PATCH') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const listId = params.id;
  if (!listId) {
    return Response.json({ error: 'List ID is required' }, { status: 400 });
  }

  if (request.method === 'PATCH') {
    const bodyResult = await parseJsonBody(request, UpdateSharedListPreferencesSchema);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }
    const { notificationsMuted } = bodyResult.data;

    const updated = await setSharedListNotificationsMuted(
      db,
      user.userId,
      listId,
      notificationsMuted,
    );
    if (!updated) {
      return Response.json({ error: 'Shared list access not found' }, { status: 404 });
    }

    broadcastUserEvent(getCloudflareContext(context).ctx, env, user.userId, {
      type: 'lists_changed',
      listId,
      reason: 'shared_list_preferences_updated',
      actorClientId: getRequestClientId(request),
    });

    return Response.json({ success: true, notificationsMuted });
  }

  const removed = await removeSharedListAccess(db, user.userId, listId);
  if (removed) {
    broadcastUserEvent(getCloudflareContext(context).ctx, env, user.userId, {
      type: 'lists_changed',
      listId,
      reason: 'shared_list_removed',
      actorClientId: getRequestClientId(request),
    });
  }

  return Response.json({ success: true });
}
