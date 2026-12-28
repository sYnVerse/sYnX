import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import { TodoManager } from '../../services/to-do-manager';
import { getTodoWithListAccess, mapTodoConcurrencyError } from '../../services/api-helpers.server';
import * as v from 'valibot';
import { CancelStartTodoSchema, StartTodoSchema } from '@synx/shared';
import { broadcastListUpdate, getRequestClientId } from '../../services/list-sync-broadcast.server';
import {
  internalServerError,
  parseJsonBody,
  validationErrorResponse,
} from '../../services/request-body.server';

/**
 * POST /api/v1/todos/:id/start — starts a running timer on a task.
 * DELETE /api/v1/todos/:id/start — clears a running timer without completing.
 */
export async function action({ request, params, context }: ApiRouteArgs<{ id: string }>) {
  if (request.method !== 'POST' && request.method !== 'DELETE') {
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
    return internalServerError('todos.$id.start', 'Failed to load todo', err);
  }
  if (!access.canEdit) {
    return Response.json({ error: 'Edit permission denied for list' }, { status: 403 });
  }

  const manager = new TodoManager(db, todoRow.list_id);

  if (request.method === 'DELETE') {
    const bodyResult = await parseJsonBody(request, CancelStartTodoSchema, { allowEmpty: true });
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    const url = new URL(request.url);
    const rawStartedAt = url.searchParams.get('baseStartedAt');
    const rawReminderAt = url.searchParams.get('expectedReminderAt');
    const queryPayload: Record<string, unknown> = {};
    if (rawStartedAt !== null) {
      queryPayload.baseStartedAt =
        rawStartedAt === 'null' || rawStartedAt === '' ? null : Number(rawStartedAt);
    }
    if (rawReminderAt !== null) {
      queryPayload.expectedReminderAt =
        rawReminderAt === 'null' || rawReminderAt === '' ? null : Number(rawReminderAt);
    }
    const queryParsed = v.safeParse(CancelStartTodoSchema, queryPayload);
    if (!queryParsed.success) {
      return validationErrorResponse(queryParsed.issues);
    }
    const { baseStartedAt, expectedReminderAt } = {
      ...bodyResult.data,
      ...queryParsed.output,
    };

    try {
      const todo = await manager.cancelStartTodo(todoId, {
        baseStartedAt,
        expectedReminderAt,
      });
      broadcastListUpdate(getCloudflareContext(context).ctx, env, {
        listId: todoRow.list_id,
        ownerId: access.list?.owner_id,
        shareMode: access.list?.share_mode,
        actorClientId: getRequestClientId(request),
        reason: 'task_start_canceled',
        skipUserBroadcast: true,
      });
      return Response.json({ success: true, todo });
    } catch (err) {
      const mapped = mapTodoConcurrencyError(err);
      if (mapped) return mapped;
      return internalServerError('todos.$id.start', 'Failed to cancel task timer', err);
    }
  }

  const bodyResult = await parseJsonBody(request, StartTodoSchema, { allowEmpty: true });
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const { startedAt, baseFields, expectedReminderAt } = bodyResult.data;

  try {
    const todo = await manager.startTodo(todoId, user.userId, startedAt, {
      baseFields,
      expectedReminderAt,
    });
    broadcastListUpdate(getCloudflareContext(context).ctx, env, {
      listId: todoRow.list_id,
      ownerId: access.list?.owner_id,
      shareMode: access.list?.share_mode,
      actorClientId: getRequestClientId(request),
      reason: 'task_started',
      skipUserBroadcast: true,
    });
    return Response.json({ success: true, todo });
  } catch (err) {
    const mapped = mapTodoConcurrencyError(err);
    if (mapped) return mapped;
    return internalServerError('todos.$id.start', 'Failed to start task timer', err);
  }
}
