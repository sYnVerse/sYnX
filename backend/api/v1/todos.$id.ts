import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import { TodoManager } from '../../services/to-do-manager';
import {
  getListAccess,
  getTodoWithListAccess,
  isTodoListIdRow,
  mapTodoConcurrencyError,
} from '../../services/api-helpers.server';
import { isRecordRow } from '../../services/d1-batch.server';
import { isListArchivedForUser } from '../../services/list-archives.server';
import { deleteRequestActivitySummary, logListActivity } from '../../services/list-activity.server';
import { requestOrPerformDelete } from '../../services/pending-deletes.server';
import { UpdateTodoSchema } from '@synx/shared';
import { internalServerError, parseJsonBody } from '../../services/request-body.server';
import { taskTextError } from '@synx/shared/write-limits';
import { canEditReminderText } from '@synx/shared/reminder-ownership';
import {
  getWishlistClaimerTokenHash,
  projectTodoClaimState,
  validateWishlistItemFields,
} from '../../services/wishlist.server';
import {
  broadcastListUpdate,
  getRequestClientId,
  getRequestDeviceId,
} from '../../services/list-sync-broadcast.server';

interface LoadedTodoRow {
  list_id: string;
  parent_id: string | null;
  text: string;
  reminder_at: number | null;
  reminder_user_id: string | null;
  version: number | null;
  claimed_at: number | null;
  claimed_by_user_id: string | null;
  claimed_by_name: string | null;
  claimer_token_hash: string | null;
}

type ListAccessResult = Awaited<ReturnType<typeof getListAccess>>;
type CloudflareCtx = ReturnType<typeof getCloudflareContext>['ctx'];
type CloudflareEnv = ReturnType<typeof getCloudflareContext>['env'];

async function runOrDefer(cfCtx: CloudflareCtx, promise: Promise<unknown>): Promise<void> {
  const waitUntil = cfCtx?.waitUntil?.bind(cfCtx);
  if (waitUntil) {
    waitUntil(promise);
    return;
  }
  await promise;
}

async function validateMoveDestination(
  db: D1Database,
  userId: string,
  todoRow: LoadedTodoRow,
  targetListId: string,
): Promise<{ ok: true; destAccess: ListAccessResult } | { ok: false; response: Response }> {
  if (todoRow.parent_id != null) {
    return {
      ok: false,
      response: Response.json({ error: 'Subtasks cannot be moved independently' }, { status: 400 }),
    };
  }
  let destAccess: ListAccessResult;
  try {
    destAccess = await getListAccess(db, targetListId, userId);
  } catch (err: unknown) {
    return {
      ok: false,
      response: internalServerError('todos.$id', 'Failed to load destination list', err),
    };
  }
  if (!destAccess.list) {
    return {
      ok: false,
      response: Response.json({ error: 'Destination list not found' }, { status: 404 }),
    };
  }
  if (!destAccess.canEdit) {
    return {
      ok: false,
      response: Response.json(
        { error: 'Edit permission denied for destination list' },
        { status: 403 },
      ),
    };
  }
  if ((await isListArchivedForUser(db, userId, targetListId)) != null) {
    return {
      ok: false,
      response: Response.json({ error: 'Cannot move tasks to an archived list' }, { status: 400 }),
    };
  }
  return { ok: true, destAccess };
}

async function emitMoveActivityAndBroadcast(params: {
  db: D1Database;
  env: CloudflareEnv;
  cfCtx: CloudflareCtx;
  request: Request;
  userId: string;
  todoId: string;
  todoRow: LoadedTodoRow;
  access: ListAccessResult;
  targetListId: string;
  destAccess: ListAccessResult;
  reminderChanged: boolean;
}): Promise<void> {
  const { db, env, cfCtx, request, userId, todoId, todoRow, access, targetListId, destAccess } =
    params;
  const sourceListName = access.list?.name ?? 'another list';
  const destListName = destAccess.list?.name ?? 'another list';
  await runOrDefer(
    cfCtx,
    Promise.all([
      logListActivity(db, {
        listId: todoRow.list_id,
        taskId: todoId,
        action: 'task_edited',
        actorId: userId,
        isOwner: access.isOwner,
        shareMode: access.list?.share_mode,
        request,
        summary: `Moved to "${destListName}"`,
      }),
      logListActivity(db, {
        listId: targetListId,
        taskId: todoId,
        action: 'task_edited',
        actorId: userId,
        isOwner: destAccess.isOwner,
        shareMode: destAccess.list?.share_mode,
        request,
        summary: `Moved from "${sourceListName}"`,
      }),
    ]),
  );

  const actorClientId = getRequestClientId(request);
  const actorDeviceId = getRequestDeviceId(request);
  const pushUrgency = todoRow.reminder_at != null || params.reminderChanged ? 'high' : 'normal';
  for (const target of [
    { listId: todoRow.list_id, list: access.list },
    { listId: targetListId, list: destAccess.list },
  ]) {
    broadcastListUpdate(cfCtx, env, {
      listId: target.listId,
      ownerId: target.list?.owner_id,
      shareMode: target.list?.share_mode,
      actorClientId,
      actorDeviceId,
      reason: 'task_edited',
      pushUrgency,
    });
  }
}

async function emitEditActivityAndBroadcast(params: {
  db: D1Database;
  env: CloudflareEnv;
  cfCtx: CloudflareCtx;
  request: Request;
  userId: string;
  todoId: string;
  todoRow: LoadedTodoRow;
  access: ListAccessResult;
  textChanged: boolean;
  trimmedText: string | undefined;
  reminderChanged: boolean;
  recurrenceProvided: boolean;
}): Promise<void> {
  const { db, env, cfCtx, request, userId, todoId, todoRow, access } = params;
  await runOrDefer(
    cfCtx,
    logListActivity(db, {
      listId: todoRow.list_id,
      taskId: todoId,
      action: 'task_edited',
      actorId: userId,
      isOwner: access.isOwner,
      shareMode: access.list?.share_mode,
      request,
      summary: params.textChanged ? params.trimmedText : undefined,
    }),
  );
  const reminderAffected =
    params.reminderChanged ||
    (todoRow.reminder_at != null && (params.recurrenceProvided || params.textChanged));
  broadcastListUpdate(cfCtx, env, {
    listId: todoRow.list_id,
    ownerId: access.list?.owner_id,
    shareMode: access.list?.share_mode,
    actorClientId: getRequestClientId(request),
    actorDeviceId: getRequestDeviceId(request),
    reason: 'task_edited',
    pushUrgency: reminderAffected ? 'high' : 'normal',
  });
}

async function handleUpdateTodo(params: {
  db: D1Database;
  env: CloudflareEnv;
  cfCtx: CloudflareCtx;
  request: Request;
  userId: string;
  todoId: string;
  todoRow: LoadedTodoRow;
  access: ListAccessResult;
}): Promise<Response> {
  const { db, env, cfCtx, request, userId, todoId, todoRow, access } = params;
  const bodyResult = await parseJsonBody(request, UpdateTodoSchema);
  if (!bodyResult.ok) return bodyResult.response;
  const parsed = bodyResult.data;

  const trimmedText = parsed.text !== undefined ? parsed.text.trim() : undefined;
  if (trimmedText !== undefined && trimmedText.length === 0) {
    return Response.json({ error: 'Text cannot be empty' }, { status: 400 });
  }
  const textError = trimmedText !== undefined ? taskTextError(trimmedText) : null;
  if (textError) return Response.json({ error: textError }, { status: 400 });

  const wishlistValidation = validateWishlistItemFields({
    itemUrl: parsed.itemUrl,
    itemPrice: parsed.itemPrice,
    itemImageUrl: parsed.itemImageUrl,
    itemNotes: parsed.itemNotes,
  });
  if (!wishlistValidation.ok) {
    return Response.json({ error: wishlistValidation.error }, { status: 400 });
  }

  const textChanged = trimmedText !== undefined && trimmedText !== todoRow.text.trim();
  const reminderChanged =
    parsed.reminderAt !== undefined &&
    (parsed.reminderAt ?? null) !== (todoRow.reminder_at ?? null);
  if (
    textChanged &&
    todoRow.reminder_at != null &&
    !canEditReminderText(todoRow.reminder_user_id, access.list?.owner_id, userId)
  ) {
    return Response.json(
      { error: "Only the user who set the reminder can edit this task's text." },
      { status: 403 },
    );
  }

  const targetListId =
    parsed.listId !== undefined && parsed.listId !== todoRow.list_id ? parsed.listId : null;
  let destAccess: ListAccessResult | null = null;
  if (targetListId) {
    const moveCheck = await validateMoveDestination(db, userId, todoRow, targetListId);
    if (!moveCheck.ok) return moveCheck.response;
    destAccess = moveCheck.destAccess;
  }

  const manager = new TodoManager(db, todoRow.list_id);
  try {
    let updatedTodo = await manager.updateFields(
      todoId,
      {
        text: textChanged ? trimmedText : undefined,
        priority: parsed.priority,
        reminderAt: reminderChanged ? parsed.reminderAt : undefined,
        recurrence: parsed.recurrence,
        durationMinutes: parsed.durationMinutes,
        ...wishlistValidation.values,
      },
      {
        reminderUserId: userId,
        baseFields: parsed.baseFields,
        updateRecurrenceAnchor: parsed.updateRecurrenceAnchor,
      },
    );
    if (targetListId) {
      updatedTodo = await manager.moveToList(todoId, targetListId);
    }

    if (targetListId && destAccess?.list) {
      await emitMoveActivityAndBroadcast({
        db,
        env,
        cfCtx,
        request,
        userId,
        todoId,
        todoRow,
        access,
        targetListId,
        destAccess,
        reminderChanged,
      });
    } else if ((updatedTodo.version ?? 1) !== (todoRow.version ?? 1)) {
      await emitEditActivityAndBroadcast({
        db,
        env,
        cfCtx,
        request,
        userId,
        todoId,
        todoRow,
        access,
        textChanged,
        trimmedText,
        reminderChanged,
        recurrenceProvided: parsed.recurrence !== undefined,
      });
    }

    const claimerTokenHash = await getWishlistClaimerTokenHash(request);
    const effectiveList = targetListId && destAccess?.list ? destAccess.list : access.list;
    return Response.json({
      success: true,
      todo: {
        ...updatedTodo,
        ...projectTodoClaimState(todoRow, effectiveList, {
          userId,
          isLoggedIn: true,
          claimerTokenHash,
        }),
      },
    });
  } catch (err: unknown) {
    const mapped = mapTodoConcurrencyError(err);
    if (mapped) return mapped;
    return internalServerError('todos.$id', 'Failed to update todo', err);
  }
}

async function handleDeleteTodo(params: {
  db: D1Database;
  env: CloudflareEnv;
  cfCtx: CloudflareCtx;
  request: Request;
  userId: string;
  todoId: string;
  todoRow: LoadedTodoRow;
  access: ListAccessResult;
}): Promise<Response> {
  const { db, env, cfCtx, request, userId, todoId, todoRow, access } = params;
  const result = await requestOrPerformDelete(db, {
    listId: todoRow.list_id,
    userId,
    isOwner: access.isOwner,
    canEdit: access.canEdit,
    targetType: 'task',
    targetId: todoId,
    env,
    waitUntil: cfCtx?.waitUntil?.bind(cfCtx),
  });

  if (result.kind === 'deleted' || result.kind === 'requested') {
    const isRequested = result.kind === 'requested';
    await runOrDefer(
      cfCtx,
      logListActivity(db, {
        listId: todoRow.list_id,
        taskId: todoId,
        action: isRequested ? 'delete_requested' : 'task_deleted',
        actorId: userId,
        isOwner: access.isOwner,
        shareMode: access.list?.share_mode,
        request,
        summary: isRequested ? deleteRequestActivitySummary('task', todoRow.text) : todoRow.text,
      }),
    );
    if (!isRequested || !result.alreadyExisted) {
      broadcastListUpdate(cfCtx, env, {
        listId: todoRow.list_id,
        ownerId: access.list?.owner_id,
        shareMode: access.list?.share_mode,
        actorClientId: getRequestClientId(request),
        actorDeviceId: getRequestDeviceId(request),
        reason: isRequested ? 'delete_requested' : 'task_deleted',
        pushUrgency: !isRequested && todoRow.reminder_at != null ? 'high' : 'normal',
        ...(isRequested ? { userEventType: 'delete_requests_changed' } : {}),
      });
    }
  }

  if (result.kind === 'deleted') return Response.json({ success: true });
  if (result.kind === 'requested') {
    return Response.json({
      success: true,
      pendingApproval: true,
      alreadyRequested: result.alreadyExisted,
      requestId: result.requestId,
      message: result.message,
    });
  }
  const status = result.kind === 'not_found' ? 404 : result.kind === 'bad_request' ? 400 : 403;
  return Response.json({ error: result.error }, { status });
}

export async function action({ request, params, context }: ApiRouteArgs<{ id: string }>) {
  const { env, ctx: cfCtx } = getCloudflareContext(context);
  const db = env.DB;
  const user = await getRequestApiAuth(request, context);
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

  const todoId = params.id;
  if (!todoId) return Response.json({ error: 'Todo ID is required' }, { status: 400 });

  let todoRow: LoadedTodoRow | null;
  let access: ListAccessResult;
  try {
    const isLoadedTodoRow = (row: unknown): row is LoadedTodoRow =>
      isTodoListIdRow(row) && isRecordRow(row) && typeof row.text === 'string';
    const loaded = await getTodoWithListAccess(
      db,
      todoId,
      user.userId,
      't.list_id, t.parent_id, t.text, t.reminder_at, t.reminder_user_id, t.version, t.claimed_at, t.claimed_by_user_id, t.claimed_by_name, t.claimer_token_hash',
      isLoadedTodoRow,
    );
    if (!loaded.todo) return Response.json({ error: 'Todo not found' }, { status: 404 });
    todoRow = loaded.todo;
    access = loaded.access;
  } catch (err: unknown) {
    return internalServerError('todos.$id', 'Failed to load todo', err);
  }
  if (!access.canEdit) {
    return Response.json({ error: 'Edit permission denied for list' }, { status: 403 });
  }

  const handlerParams = { db, env, cfCtx, request, userId: user.userId, todoId, todoRow, access };
  if (request.method === 'PUT' || request.method === 'PATCH') {
    return handleUpdateTodo(handlerParams);
  }
  if (request.method === 'DELETE') {
    return handleDeleteTodo(handlerParams);
  }
  return Response.json({ error: 'Method not allowed' }, { status: 405 });
}
