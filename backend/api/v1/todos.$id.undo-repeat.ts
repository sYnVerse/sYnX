import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import { TodoManager } from '../../services/to-do-manager';
import { getTodoWithListAccess, mapTodoConcurrencyError } from '../../services/api-helpers.server';
import { logListActivity } from '../../services/list-activity.server';
import { UndoRepeatSchema } from '@synx/shared';
import { internalServerError, parseJsonBody } from '../../services/request-body.server';
import {
  broadcastListUpdate,
  getRequestClientId,
  getRequestDeviceId,
} from '../../services/list-sync-broadcast.server';

/**
 * POST /api/v1/todos/:id/undo-repeat
 * Voids the latest (or specified) completion entry on a repeating task and restores
 * its previous reminder_at and reminder_sent flag so already-fired alerts do not resend.
 */
export async function action({ request, params, context }: ApiRouteArgs<{ id: string }>) {
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const todoId = params.id;
  if (!todoId) {
    return Response.json({ error: 'Todo ID is required' }, { status: 400 });
  }

  let todoRow: { list_id: string } | null;
  let access: Awaited<ReturnType<typeof getTodoWithListAccess>>['access'];
  try {
    const loaded = await getTodoWithListAccess<{ list_id: string }>(
      db,
      todoId,
      user.userId,
      't.list_id',
    );
    if (!loaded.todo) {
      return Response.json({ error: 'Todo not found' }, { status: 404 });
    }
    todoRow = loaded.todo;
    access = loaded.access;
  } catch (err: unknown) {
    return internalServerError('todos.$id.undo-repeat', 'Failed to load todo', err);
  }
  if (!access.canEdit) {
    return Response.json({ error: 'Edit permission denied for list' }, { status: 403 });
  }

  const bodyResult = await parseJsonBody(request, UndoRepeatSchema, { allowEmpty: true });
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const { completionId, baseFields } = bodyResult.data;

  const manager = new TodoManager(db, todoRow.list_id);
  let todo: Awaited<ReturnType<TodoManager['undoRepeatCompletion']>>['todo'];
  let undone = false;
  try {
    ({ todo, undone } = await manager.undoRepeatCompletion(todoId, {
      completionId,
      userId: user.userId,
      isOwner: access.isOwner,
      baseFields,
    }));

    if (undone) {
      const cfCtx = getCloudflareContext(context).ctx;
      const waitUntil = cfCtx?.waitUntil?.bind(cfCtx);
      const logPromise = logListActivity(db, {
        listId: todoRow.list_id,
        taskId: todoId,
        action: 'task_uncompleted',
        actorId: user.userId,
        isOwner: access.isOwner,
        shareMode: access.list?.share_mode,
        request,
        summary: todo.text,
      });
      if (waitUntil) waitUntil(logPromise);
      else await logPromise;

      broadcastListUpdate(cfCtx, env, {
        listId: todoRow.list_id,
        ownerId: access.list?.owner_id,
        shareMode: access.list?.share_mode,
        actorClientId: getRequestClientId(request),
        actorDeviceId: getRequestDeviceId(request),
        reason: 'task_uncompleted',
        pushUrgency: todo.reminderAt != null ? 'high' : 'normal',
      });
    }

    return Response.json({ success: true, todo, undone });
  } catch (err) {
    const mapped = mapTodoConcurrencyError(err);
    if (mapped) return mapped;
    return internalServerError('todos.$id.undo-repeat', 'Failed to undo repeat completion', err);
  }
}
