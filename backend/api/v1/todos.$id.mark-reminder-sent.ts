import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import { TodoManager } from '../../services/to-do-manager';
import {
  getTodoWithListAccess,
  isTodoListIdRow,
  mapTodoConcurrencyError,
} from '../../services/api-helpers.server';

export async function action({ request, params, context }: ApiRouteArgs<{ id: string }>) {
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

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
  if (!access.canEdit) {
    return Response.json({ error: 'Edit permission denied for list' }, { status: 403 });
  }

  const manager = new TodoManager(db, todoRow.list_id);
  try {
    const updatedTodo = await manager.markReminderSent(todoId);
    return Response.json({ success: true, todo: updatedTodo });
  } catch (err) {
    const mapped = mapTodoConcurrencyError(err);
    if (mapped) return mapped;
    throw err;
  }
}
