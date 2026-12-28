import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import { disconnectGoogleTasks } from '../../services/google-tasks-sync.server';
import { broadcastUserEvent } from '../../services/list-sync-broadcast.server';
import { internalServerError } from '../../services/request-body.server';

export async function action({ request, context }: ApiRouteArgs) {
  if (request.method !== 'DELETE' && request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }
  const cf = getCloudflareContext(context);
  const env = cf.env;
  const user = await getRequestApiAuth(request, context);
  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await disconnectGoogleTasks({ db: env.DB, env, userId: user.userId });
    broadcastUserEvent(cf.ctx, env, user.userId, { type: 'google_tasks_changed' });
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return internalServerError('google-tasks.disconnect', 'Failed to disconnect Google Tasks', err);
  }
}
