import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import { getTodoCompletions } from '../../services/to-do-manager';
import { getTodoWithListAccess, isTodoListIdRow } from '../../services/api-helpers.server';

/**
 * GET /api/v1/todos/:id/completions?limit=20
 * Returns completion entries and timing stats attributed to the caller.
 */
export async function loader({ request, params, context }: ApiRouteArgs<{ id: string }>) {
  const env = getCloudflareContext(context).env;
  const db = env.DB;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const todoId = params.id;
  if (!todoId) {
    return Response.json({ error: 'Todo ID is required' }, { status: 400 });
  }

  const { todo: todoRow, access } = await getTodoWithListAccess(
    db,
    todoId,
    user.userId,
    't.list_id',
    isTodoListIdRow,
  );
  if (!todoRow) {
    return Response.json({ error: 'Todo not found' }, { status: 404 });
  }
  if (!access.hasAccess) {
    return Response.json({ error: 'Access denied for list' }, { status: 403 });
  }

  const url = new URL(request.url);
  const rawLimit = url.searchParams.get('limit');
  const parsedLimit = rawLimit ? Number(rawLimit) : 20;
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : 20;

  const stats = await getTodoCompletions(db, todoId, todoRow.list_id, user.userId, limit);
  return Response.json({ success: true, stats });
}
