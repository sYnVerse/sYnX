import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import { TodoManager } from '../../services/to-do-manager';
import {
  getTodoWithListAccess,
  isTodoListIdRow,
  mapTodoConcurrencyError,
  type ListAccessResult,
} from '../../services/api-helpers.server';
import { isRecordRow } from '../../services/d1-batch.server';
import { logListActivity } from '../../services/list-activity.server';
import { getUserTimeZone } from '../../services/user-profile.server';
import { SetTodoCompletedSchema } from '@synx/shared';
import { internalServerError, parseJsonBody } from '../../services/request-body.server';
import {
  broadcastListUpdate,
  getRequestClientId,
  getRequestDeviceId,
} from '../../services/list-sync-broadcast.server';

/**
 * POST /api/v1/todos/:id/completed
 * Idempotent explicit done-state. Body: { completed: boolean, completedAt?, source?, opId? }
 * Recurring tasks marked done are rescheduled and left uncompleted (rescheduled: true).
 */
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

  const isReminderOwnerRow = (
    row: unknown,
  ): row is { list_id: string; reminder_user_id: string | null } =>
    isTodoListIdRow(row) &&
    isRecordRow(row) &&
    (typeof row.reminder_user_id === 'string' || row.reminder_user_id === null);
  let todoRow: { list_id: string; reminder_user_id: string | null } | null;
  let access: ListAccessResult;
  try {
    const loaded = await getTodoWithListAccess(
      db,
      todoId,
      user.userId,
      't.list_id, t.reminder_user_id',
      isReminderOwnerRow,
    );
    if (!loaded.todo) {
      return Response.json({ error: 'Todo not found' }, { status: 404 });
    }
    todoRow = loaded.todo;
    access = loaded.access;
  } catch (err: unknown) {
    return internalServerError('todos.$id.completed', 'Failed to load todo', err);
  }
  if (!access.canEdit) {
    return Response.json({ error: 'Edit permission denied for list' }, { status: 403 });
  }

  const bodyResult = await parseJsonBody(request, SetTodoCompletedSchema);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const { completed, subtaskAction, completedAt, expectedReminderAt, source, opId, baseFields } =
    bodyResult.data;

  const manager = new TodoManager(db, todoRow.list_id);
  const reminderOwnerId = todoRow.reminder_user_id || user.userId;
  let todo: Awaited<ReturnType<TodoManager['setCompleted']>>['todo'];
  let rescheduled = false;
  let alreadyCompleted = false;
  let updatedSubtasks: Awaited<ReturnType<TodoManager['setCompleted']>>['updatedSubtasks'];
  let completion: Awaited<ReturnType<TodoManager['setCompleted']>>['completion'];
  try {
    // Repeats keep their local clock time in the reminder owner's (or caller's) stored time zone,
    // while the completion row records the caller's own stored time zone.
    const [timeZone, completerTimeZone] = await Promise.all([
      getUserTimeZone(db, reminderOwnerId),
      reminderOwnerId === user.userId ? undefined : getUserTimeZone(db, user.userId),
    ]);
    const result = await manager.setCompleted(todoId, completed, {
      timeZone,
      completerTimeZone: reminderOwnerId === user.userId ? timeZone : (completerTimeZone ?? null),
      subtaskAction,
      userId: user.userId,
      isOwner: access.isOwner,
      completedAt,
      expectedReminderAt,
      source: source ?? 'app',
      opId,
      baseFields,
    });
    todo = result.todo;
    rescheduled = result.rescheduled;
    alreadyCompleted = Boolean(result.alreadyCompleted);
    updatedSubtasks = result.updatedSubtasks;
    completion = result.completion;

    if (!alreadyCompleted) {
      const cfCtx = getCloudflareContext(context).ctx;
      const waitUntil = cfCtx?.waitUntil?.bind(cfCtx);
      const logPromise = logListActivity(db, {
        listId: todoRow.list_id,
        taskId: todoId,
        action: completed ? 'task_completed' : 'task_uncompleted',
        actorId: user.userId,
        isOwner: access.isOwner,
        shareMode: access.list?.share_mode,
        request,
        summary: todo?.text,
      });
      if (waitUntil) waitUntil(logPromise);
      else await logPromise;

      broadcastListUpdate(cfCtx, env, {
        listId: todoRow.list_id,
        ownerId: access.list?.owner_id,
        shareMode: access.list?.share_mode,
        actorClientId: getRequestClientId(request),
        actorDeviceId: getRequestDeviceId(request),
        reason: completed ? 'task_completed' : 'task_uncompleted',
        pushUrgency: todo?.reminderAt != null || rescheduled ? 'high' : 'normal',
      });
    }

    return Response.json({
      success: true,
      todo,
      rescheduled,
      alreadyCompleted,
      updatedSubtasks: updatedSubtasks ?? [],
      completion: completion ?? null,
    });
  } catch (err) {
    const mapped = mapTodoConcurrencyError(err);
    if (mapped) return mapped;
    return internalServerError('todos.$id.completed', 'Failed to update todo completion', err);
  }
}
