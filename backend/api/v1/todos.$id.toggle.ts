import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import { TodoManager } from '../../services/to-do-manager';
import {
  getTodoWithListAccess,
  isTodoListIdRow,
  mapTodoConcurrencyError,
} from '../../services/api-helpers.server';
import { isRecordRow } from '../../services/d1-batch.server';
import { logListActivity } from '../../services/list-activity.server';
import { getUserTimeZone } from '../../services/user-profile.server';
import {
  broadcastListUpdate,
  getRequestClientId,
  getRequestDeviceId,
} from '../../services/list-sync-broadcast.server';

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

  const isToggleRow = (row: unknown): row is { list_id: string; reminder_user_id: string | null } =>
    isTodoListIdRow(row) &&
    isRecordRow(row) &&
    (typeof row.reminder_user_id === 'string' || row.reminder_user_id === null);
  const { todo: todoRow, access } = await getTodoWithListAccess(
    db,
    todoId,
    user.userId,
    't.list_id, t.reminder_user_id',
    isToggleRow,
  );
  if (!todoRow) {
    return Response.json({ error: 'Todo not found' }, { status: 404 });
  }
  if (!access.canEdit) {
    return Response.json({ error: 'Edit permission denied for list' }, { status: 403 });
  }

  const manager = new TodoManager(db, todoRow.list_id);
  const reminderOwnerId = todoRow.reminder_user_id || user.userId;
  // Repeats keep their local clock time in the reminder owner's (or caller's) stored time zone.
  const [timeZone, completerTimeZone] = await Promise.all([
    getUserTimeZone(db, reminderOwnerId),
    reminderOwnerId === user.userId ? undefined : getUserTimeZone(db, user.userId),
  ]);
  let updatedTodo: Awaited<ReturnType<TodoManager['toggle']>>;
  try {
    updatedTodo = await manager.toggle(todoId, {
      timeZone,
      completerTimeZone: reminderOwnerId === user.userId ? timeZone : (completerTimeZone ?? null),
      userId: user.userId,
      isOwner: access.isOwner,
      source: 'api',
    });
  } catch (err) {
    const mapped = mapTodoConcurrencyError(err);
    if (mapped) return mapped;
    throw err;
  }

  const cfCtx = getCloudflareContext(context).ctx;
  const waitUntil = cfCtx?.waitUntil?.bind(cfCtx);
  const logPromise = logListActivity(db, {
    listId: todoRow.list_id,
    taskId: todoId,
    action:
      updatedTodo.completed || updatedTodo.rescheduled ? 'task_completed' : 'task_uncompleted',
    actorId: user.userId,
    isOwner: access.isOwner,
    shareMode: access.list?.share_mode,
    request,
    summary: updatedTodo.text,
  });
  if (waitUntil) waitUntil(logPromise);
  else await logPromise;

  broadcastListUpdate(cfCtx, env, {
    listId: todoRow.list_id,
    ownerId: access.list?.owner_id,
    shareMode: access.list?.share_mode,
    actorClientId: getRequestClientId(request),
    actorDeviceId: getRequestDeviceId(request),
    reason:
      updatedTodo.completed || updatedTodo.rescheduled ? 'task_completed' : 'task_uncompleted',
    pushUrgency: updatedTodo.reminderAt != null || updatedTodo.rescheduled ? 'high' : 'normal',
  });

  return Response.json({ success: true, todo: updatedTodo });
}
