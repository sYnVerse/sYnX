import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import { setCompletionDuration, updateCompletionDuration } from '../../services/to-do-manager';
import { SetCompletionDurationSchema, UpdateCompletionDurationSchema } from '@synx/shared';
import { broadcastListUpdate, getRequestClientId } from '../../services/list-sync-broadcast.server';
import { internalServerError, parseJsonBody } from '../../services/request-body.server';

/**
 * POST /api/v1/completions/:id/duration
 * Records a quick-pick duration (in minutes) on the caller's own untimed completion row.
 * PATCH /api/v1/completions/:id/duration
 * Adjusts or clears duration (in minutes, or null) on the caller's own completion row.
 */
export async function action({ request, params, context }: ApiRouteArgs<{ id: string }>) {
  if (request.method !== 'POST' && request.method !== 'PATCH') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const completionId = params.id;
  if (!completionId) {
    return Response.json({ error: 'Completion ID is required' }, { status: 400 });
  }

  if (request.method === 'PATCH') {
    const bodyResult = await parseJsonBody(request, UpdateCompletionDurationSchema);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }
    const { durationMinutes } = bodyResult.data;

    let completion: Awaited<ReturnType<typeof updateCompletionDuration>>;
    try {
      completion = await updateCompletionDuration(db, completionId, user.userId, durationMinutes);
    } catch (err: unknown) {
      return internalServerError(
        'completions.$id.duration',
        'Failed to update completion duration',
        err,
      );
    }
    if (!completion) {
      return Response.json({ error: 'Completion entry not found' }, { status: 404 });
    }

    broadcastListUpdate(getCloudflareContext(context).ctx, env, {
      listId: completion.listId,
      actorClientId: getRequestClientId(request),
      reason: 'completion_duration_updated',
      skipUserBroadcast: true,
    });

    return Response.json({ success: true, completion });
  }

  const bodyResult = await parseJsonBody(request, SetCompletionDurationSchema);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const { durationMinutes } = bodyResult.data;

  let completion: Awaited<ReturnType<typeof setCompletionDuration>>;
  try {
    completion = await setCompletionDuration(db, completionId, user.userId, durationMinutes);
  } catch (err: unknown) {
    return internalServerError(
      'completions.$id.duration',
      'Failed to update completion duration',
      err,
    );
  }
  if (!completion) {
    return Response.json({ error: 'Completion entry not found or already timed' }, { status: 404 });
  }

  broadcastListUpdate(getCloudflareContext(context).ctx, env, {
    listId: completion.listId,
    actorClientId: getRequestClientId(request),
    reason: 'completion_duration_updated',
    skipUserBroadcast: true,
  });

  return Response.json({ success: true, completion });
}
