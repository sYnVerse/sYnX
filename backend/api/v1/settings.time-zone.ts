import type { ApiRouteArgs } from '../types';
import { UpdateTimeZoneSchema } from '@synx/shared';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import { setUserTimeZoneWithResult } from '../../services/user-profile.server';
import { internalServerError, parseJsonBody } from '../../services/request-body.server';
import { broadcastUserEvent, getRequestClientId } from '../../services/list-sync-broadcast.server';

/**
 * PUT /api/v1/settings/time-zone
 * Body: { timeZone: "America/Los_Angeles", onlyIfUnset?: boolean }
 * Sets the user's home time zone (IANA name), which keeps repeating reminders
 * at the same local time across daylight saving changes. With onlyIfUnset the
 * call only fills in a missing value (first run) and never replaces one.
 * Responds with the stored home zone. Only this field is touched.
 */
export async function action({ request, context }: ApiRouteArgs) {
  if (request.method !== 'PUT') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);
  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const bodyResult = await parseJsonBody(request, UpdateTimeZoneSchema);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const { timeZone, onlyIfUnset } = bodyResult.data;

  try {
    const { timeZone: stored, changed } = await setUserTimeZoneWithResult(
      db,
      user.userId,
      user.email,
      timeZone,
      { onlyIfUnset: onlyIfUnset === true },
    );
    if (!stored) {
      return Response.json({ error: 'Invalid time zone' }, { status: 400 });
    }

    if (changed) {
      broadcastUserEvent(getCloudflareContext(context).ctx, env, user.userId, {
        type: 'user_settings_changed',
        scope: 'account',
        actorClientId: getRequestClientId(request),
      });
    }

    return Response.json({ success: true, timeZone: stored });
  } catch (err: unknown) {
    return internalServerError('settings.time-zone', 'Failed to save time zone', err);
  }
}
