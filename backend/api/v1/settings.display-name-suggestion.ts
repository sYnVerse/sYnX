import type { ApiRouteArgs } from '../types';
import { DisplayNameSuggestionActionSchema } from '@synx/shared';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import {
  acceptSuggestedDisplayName,
  dismissSuggestedDisplayName,
} from '../../services/provider-profile.server';
import { resolveDisplayName } from '../../services/user-profile.server';
import { internalServerError, parseJsonBody } from '../../services/request-body.server';
import { broadcastUserEvent, getRequestClientId } from '../../services/list-sync-broadcast.server';

/**
 * POST /api/v1/settings/display-name-suggestion
 * Body: { action: "accept" | "dismiss" }
 * Answers the "Use 'Name' as your display name?" prompt. "accept" copies the name
 * sYnX stored from sYnID (never a client-supplied value) into the display name, but
 * only when none is set yet. Both answers stop the suggestion from being offered
 * again. Responds with { success, displayName, displayNameSet }.
 */
function broadcastSuggestionUpdate(
  context: ApiRouteArgs['context'],
  env: ReturnType<typeof getCloudflareContext>['env'],
  request: Request,
  userId: string,
  shouldBroadcast: boolean,
): void {
  if (!shouldBroadcast) return;
  broadcastUserEvent(getCloudflareContext(context).ctx, env, userId, {
    type: 'user_settings_changed',
    scope: 'account',
    actorClientId: getRequestClientId(request),
  });
}

export async function action({ request, context }: ApiRouteArgs) {
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);
  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const bodyResult = await parseJsonBody(request, DisplayNameSuggestionActionSchema);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const { action: decision } = bodyResult.data;

  try {
    const saved = decision === 'accept' ? await acceptSuggestedDisplayName(db, user.userId) : false;
    if (decision === 'dismiss') await dismissSuggestedDisplayName(db, user.userId);

    const row = await db
      .prepare('SELECT display_name FROM user_settings WHERE user_id = ?')
      .bind(user.userId)
      .first<{ display_name?: string | null }>();
    const displayNameSet = Boolean(row?.display_name && String(row.display_name).trim());
    const success = decision === 'dismiss' || saved;

    broadcastSuggestionUpdate(context, env, request, user.userId, success);

    return Response.json({
      success,
      displayName: resolveDisplayName(row?.display_name),
      displayNameSet,
    });
  } catch (err: unknown) {
    return internalServerError(
      'settings.display-name-suggestion',
      'Failed to update display name suggestion',
      err,
    );
  }
}
