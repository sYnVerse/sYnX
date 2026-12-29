import {
  mapConcurrencyError,
  parseConcurrencyOptions,
  parseOptionalBaseStartedAt,
  parseOptionalExpectedReminderAt,
  type ListActionContext,
} from './context';
import {
  canDeleteTaskDirectly,
  normalizeRecurrence,
  SetTodoCompletedBaseFieldsSchema,
  StartTodoBaseFieldsSchema,
  UndoRepeatBaseFieldsSchema,
} from '@synx/shared';
import { taskTextError, TASK_LIMIT_ERROR } from '@synx/shared/write-limits';
import { GUEST_REMINDER_DENIAL, isListFull } from '@synx/backend/services/guest-access.server';
import { getUserTimeZone } from '@synx/backend/services/user-profile.server';
import { unarchiveListIfArchivedOnTaskAdd } from '@synx/backend/services/list-archives.server';
import { requestOrPerformDelete } from '@synx/backend/services/pending-deletes.server';
import { deleteRequestActivitySummary } from '@synx/backend/services/list-activity.server';
import {
  InvalidSubtaskParentError,
  MAX_STAT_DURATION_SECONDS,
  setCompletionDuration,
  validateSubtaskParent,
} from '@synx/backend/services/to-do-manager';
import {
  broadcastListUpdate,
  broadcastUserEvent,
} from '@synx/backend/services/list-sync-broadcast.server';
import { validateWishlistItemFields } from '@synx/backend/services/wishlist.server';

function getFormString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

function getOptionalFormString(formData: FormData, key: string): string | undefined {
  if (!formData.has(key)) return undefined;
  return getFormString(formData, key);
}

function toPriorityLevel(value: FormDataEntryValue | null): 'low' | 'medium' | 'high' | 'none' {
  if (value === 'low' || value === 'medium' || value === 'high' || value === 'none') {
    return value;
  }
  return 'none';
}

export async function handleCreateTask(ctx: ListActionContext) {
  const {
    formData,
    isLoggedIn,
    db,
    activeListId,
    todoManager,
    userId,
    hasOwnership,
    activeShareMode,
    scheduleActivityLog,
    waitUntil,
    env,
    listOwnerId,
    actorClientId,
    actorDeviceId,
  } = ctx;
  const text = formData.get('text');
  const priority = toPriorityLevel(formData.get('priority'));
  const reminderAtVal = formData.get('reminderAt');
  const reminderAt = reminderAtVal ? Number(reminderAtVal) : undefined;
  const parentId = getFormString(formData, 'parentId') || undefined;
  const rawRecurrence = formData.get('recurrence');
  const recurrence =
    rawRecurrence === null || rawRecurrence === '' ? 'none' : normalizeRecurrence(rawRecurrence);
  if (!recurrence) {
    return Response.json({ error: 'Invalid recurrence' }, { status: 400 });
  }
  const durationMinutesVal = formData.get('durationMinutes');
  const durationMinutes = durationMinutesVal ? Number(durationMinutesVal) : null;

  if (typeof text !== 'string' || !text)
    return Response.json({ error: 'Invalid text' }, { status: 400 });
  const textError = taskTextError(text);
  if (textError) return Response.json({ error: textError }, { status: 400 });
  if (!isLoggedIn && (reminderAt !== undefined || recurrence !== 'none')) {
    return Response.json({ error: GUEST_REMINDER_DENIAL }, { status: 403 });
  }
  if (parentId) {
    try {
      await validateSubtaskParent(db, activeListId, parentId);
    } catch (err) {
      if (err instanceof InvalidSubtaskParentError) {
        return Response.json(
          err.reason === 'parent_not_found'
            ? { error: err.message }
            : { error: err.message, code: err.reason },
          { status: err.statusCode },
        );
      }
      throw err;
    }
  }
  if (await isListFull(db, activeListId)) {
    return Response.json({ error: TASK_LIMIT_ERROR }, { status: 400 });
  }

  const wishlistValidation = validateWishlistItemFields({
    itemUrl: getOptionalFormString(formData, 'itemUrl'),
    itemPrice: getOptionalFormString(formData, 'itemPrice'),
    itemImageUrl: getOptionalFormString(formData, 'itemImageUrl'),
    itemNotes: getOptionalFormString(formData, 'itemNotes'),
  });
  if (!wishlistValidation.ok) {
    return Response.json({ error: wishlistValidation.error }, { status: 400 });
  }

  const rawClientTodoId = formData.get('clientTodoId');
  const clientTodoId =
    typeof rawClientTodoId === 'string' && rawClientTodoId.trim() !== ''
      ? rawClientTodoId.trim()
      : undefined;

  const { todo: created, listRevision } = await todoManager.createWithRevision(
    text,
    priority,
    reminderAt,
    parentId,
    recurrence,
    durationMinutes,
    isLoggedIn ? userId : null,
    isLoggedIn ? userId : null,
    wishlistValidation.values,
    clientTodoId ? { id: clientTodoId } : undefined,
  );
  scheduleActivityLog({
    listId: activeListId,
    taskId: created.id,
    action: 'task_created',
    actorId: userId,
    isOwner: hasOwnership,
    shareMode: activeShareMode,
    summary: text,
  });
  let unarchivedList = false;
  if (isLoggedIn) {
    unarchivedList = await unarchiveListIfArchivedOnTaskAdd(db, {
      userId,
      listId: activeListId,
      isOwner: hasOwnership,
      shareMode: activeShareMode,
      request: ctx.request,
      waitUntil,
    });
  }
  broadcastListUpdate({ waitUntil }, env, {
    listId: activeListId,
    ownerId: listOwnerId ?? undefined,
    shareMode: activeShareMode,
    actorClientId,
    actorDeviceId,
    reason: 'task_created',
    pushUrgency: reminderAt != null ? 'high' : 'normal',
  });
  if (unarchivedList && isLoggedIn) {
    broadcastUserEvent({ waitUntil }, env, userId, {
      type: 'list_archived',
      listId: activeListId,
      archived: false,
      actorClientId,
    });
  }
  const canEdit = hasOwnership || (isLoggedIn && activeShareMode === 'public_edit');
  const todo = {
    ...created,
    canDeleteDirectly: canDeleteTaskDirectly({
      tasks: [
        {
          id: created.id,
          parentId: created.parentId ?? null,
          createdBy: created.createdBy ?? null,
        },
      ],
      taskId: created.id,
      userId: isLoggedIn ? userId : null,
      isOwner: hasOwnership,
      canEdit,
    }),
  };
  return { success: true, todo, listRevision, unarchivedList };
}

export async function handleToggleTask(ctx: ListActionContext) {
  const {
    formData,
    db,
    activeListId,
    isLoggedIn,
    userId,
    todoManager,
    scheduleActivityLog,
    hasOwnership,
    activeShareMode,
    env,
    waitUntil,
    listOwnerId,
    actorClientId,
    actorDeviceId,
  } = ctx;
  const id = getFormString(formData, 'id');
  const reminderRow = await db
    .prepare('SELECT reminder_user_id FROM todos WHERE id = ? AND list_id = ?')
    .bind(id, activeListId)
    .first<{ reminder_user_id: string | null }>();
  const tzUserId = reminderRow?.reminder_user_id || (isLoggedIn ? userId : '');
  const [timeZone, completerTimeZone] = await Promise.all([
    tzUserId ? getUserTimeZone(db, tzUserId) : undefined,
    isLoggedIn && userId !== tzUserId ? getUserTimeZone(db, userId) : undefined,
  ]);
  let todo: Awaited<ReturnType<typeof todoManager.toggle>>;
  try {
    todo = await todoManager.toggle(id, {
      timeZone,
      completerTimeZone: isLoggedIn && userId !== tzUserId ? (completerTimeZone ?? null) : timeZone,
      userId: isLoggedIn ? userId : undefined,
      isOwner: hasOwnership,
      source: 'web',
    });
  } catch (err) {
    const mapped = mapConcurrencyError(err);
    if (mapped) return mapped;
    throw err;
  }
  scheduleActivityLog({
    listId: activeListId,
    taskId: id,
    action: todo.completed || todo.rescheduled ? 'task_completed' : 'task_uncompleted',
    actorId: userId,
    isOwner: hasOwnership,
    shareMode: activeShareMode,
    summary: todo.text,
  });
  broadcastListUpdate({ waitUntil }, env, {
    listId: activeListId,
    ownerId: listOwnerId ?? undefined,
    shareMode: activeShareMode,
    actorClientId,
    actorDeviceId,
    reason: todo.completed || todo.rescheduled ? 'task_completed' : 'task_uncompleted',
    pushUrgency: todo.reminderAt != null || todo.rescheduled ? 'high' : 'normal',
  });
  return { success: true, todo };
}

export async function handleSetCompleted(ctx: ListActionContext) {
  const {
    formData,
    db,
    activeListId,
    isLoggedIn,
    userId,
    todoManager,
    scheduleActivityLog,
    hasOwnership,
    activeShareMode,
    env,
    waitUntil,
    listOwnerId,
    actorClientId,
    actorDeviceId,
  } = ctx;
  const id = formData.get('id');
  const completedRaw = formData.get('completed');
  const subtaskActionRaw = formData.get('subtaskAction');
  if (typeof id !== 'string' || !id) {
    return Response.json({ error: 'Invalid task id' }, { status: 400 });
  }
  if (
    completedRaw !== 'true' &&
    completedRaw !== 'false' &&
    completedRaw !== '1' &&
    completedRaw !== '0'
  ) {
    return Response.json({ error: 'Invalid completed state' }, { status: 400 });
  }
  let subtaskAction: 'complete' | 'promote' | undefined;
  if (subtaskActionRaw !== null && subtaskActionRaw !== '') {
    if (subtaskActionRaw !== 'complete' && subtaskActionRaw !== 'promote') {
      return Response.json({ error: 'Invalid subtaskAction' }, { status: 400 });
    }
    subtaskAction = subtaskActionRaw;
  }
  const completed = completedRaw === 'true' || completedRaw === '1';
  const expectedReminderParsed = parseOptionalExpectedReminderAt(formData, { emptyAsNull: true });
  if (!expectedReminderParsed.ok) return expectedReminderParsed.response;
  const concurrency = parseConcurrencyOptions(formData, SetTodoCompletedBaseFieldsSchema);
  if (!concurrency.ok) return concurrency.response;
  const reminderRow = await db
    .prepare('SELECT reminder_user_id FROM todos WHERE id = ? AND list_id = ?')
    .bind(id, activeListId)
    .first<{ reminder_user_id: string | null }>();
  const tzUserId = reminderRow?.reminder_user_id || (isLoggedIn ? userId : '');
  const [timeZone, completerTimeZone] = await Promise.all([
    tzUserId ? getUserTimeZone(db, tzUserId) : undefined,
    isLoggedIn && userId !== tzUserId ? getUserTimeZone(db, userId) : undefined,
  ]);
  let result: Awaited<ReturnType<typeof todoManager.setCompleted>>;
  try {
    result = await todoManager.setCompleted(id, completed, {
      timeZone,
      completerTimeZone: isLoggedIn && userId !== tzUserId ? (completerTimeZone ?? null) : timeZone,
      subtaskAction,
      userId: isLoggedIn ? userId : undefined,
      isOwner: hasOwnership,
      expectedReminderAt: expectedReminderParsed.value,
      baseFields: concurrency.baseFields,
      source: 'web',
    });
  } catch (err) {
    const mapped = mapConcurrencyError(err);
    if (mapped) return mapped;
    throw err;
  }
  const { todo, rescheduled, alreadyCompleted, updatedSubtasks, completion } = result;
  if (!alreadyCompleted) {
    scheduleActivityLog({
      listId: activeListId,
      taskId: id,
      action: completed ? 'task_completed' : 'task_uncompleted',
      actorId: userId,
      isOwner: hasOwnership,
      shareMode: activeShareMode,
      summary: todo.text,
    });
    broadcastListUpdate({ waitUntil }, env, {
      listId: activeListId,
      ownerId: listOwnerId ?? undefined,
      shareMode: activeShareMode,
      actorClientId,
      actorDeviceId,
      reason: completed ? 'task_completed' : 'task_uncompleted',
      pushUrgency: todo.reminderAt != null || rescheduled ? 'high' : 'normal',
    });
  }
  return {
    success: true,
    todo,
    rescheduled,
    alreadyCompleted: Boolean(alreadyCompleted),
    updatedSubtasks: updatedSubtasks ?? [],
    completion: completion ?? null,
  };
}

export async function handleStartTask(ctx: ListActionContext) {
  const {
    formData,
    userId,
    todoManager,
    env,
    waitUntil,
    activeListId,
    listOwnerId,
    activeShareMode,
    actorClientId,
    actorDeviceId,
  } = ctx;
  const id = formData.get('id');
  if (typeof id !== 'string' || !id) {
    return Response.json({ error: 'Invalid task id' }, { status: 400 });
  }
  const rawStartedAt = formData.get('startedAt');
  const startedAt =
    typeof rawStartedAt === 'string' && rawStartedAt.trim() !== ''
      ? Number(rawStartedAt)
      : undefined;
  if (startedAt !== undefined && !Number.isFinite(startedAt)) {
    return Response.json({ error: 'Invalid startedAt timestamp' }, { status: 400 });
  }
  const concurrency = parseConcurrencyOptions(formData, StartTodoBaseFieldsSchema);
  if (!concurrency.ok) return concurrency.response;
  const expectedReminderParsed = parseOptionalExpectedReminderAt(formData);
  if (!expectedReminderParsed.ok) return expectedReminderParsed.response;
  try {
    const todo = await todoManager.startTodo(id, userId, startedAt, {
      baseFields: concurrency.baseFields,
      expectedReminderAt: expectedReminderParsed.value,
    });
    broadcastListUpdate({ waitUntil }, env, {
      listId: activeListId,
      ownerId: listOwnerId ?? undefined,
      shareMode: activeShareMode,
      actorClientId,
      actorDeviceId,
      reason: 'task_started',
      skipUserBroadcast: true,
    });
    return { success: true, todo };
  } catch (err) {
    const mapped = mapConcurrencyError(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handleCancelStartTask(ctx: ListActionContext) {
  const {
    formData,
    todoManager,
    env,
    waitUntil,
    activeListId,
    listOwnerId,
    activeShareMode,
    actorClientId,
    actorDeviceId,
  } = ctx;
  const id = formData.get('id');
  if (typeof id !== 'string' || !id) {
    return Response.json({ error: 'Invalid task id' }, { status: 400 });
  }
  const baseStartedAtParsed = parseOptionalBaseStartedAt(formData);
  if (!baseStartedAtParsed.ok) return baseStartedAtParsed.response;
  const expectedReminderParsed = parseOptionalExpectedReminderAt(formData);
  if (!expectedReminderParsed.ok) return expectedReminderParsed.response;
  try {
    const todo = await todoManager.cancelStartTodo(id, {
      baseStartedAt: baseStartedAtParsed.baseStartedAt,
      expectedReminderAt: expectedReminderParsed.value,
    });
    broadcastListUpdate({ waitUntil }, env, {
      listId: activeListId,
      ownerId: listOwnerId ?? undefined,
      shareMode: activeShareMode,
      actorClientId,
      actorDeviceId,
      reason: 'task_start_canceled',
      skipUserBroadcast: true,
    });
    return { success: true, todo };
  } catch (err) {
    const mapped = mapConcurrencyError(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handleUndoRepeatTask(ctx: ListActionContext) {
  const {
    formData,
    activeListId,
    isLoggedIn,
    userId,
    todoManager,
    scheduleActivityLog,
    hasOwnership,
    activeShareMode,
    env,
    waitUntil,
    listOwnerId,
    actorClientId,
    actorDeviceId,
  } = ctx;
  const id = formData.get('id');
  if (typeof id !== 'string' || !id) {
    return Response.json({ error: 'Invalid task id' }, { status: 400 });
  }
  const rawCompletionId = formData.get('completionId');
  const completionId =
    typeof rawCompletionId === 'string' && rawCompletionId.trim() !== ''
      ? rawCompletionId.trim()
      : undefined;

  const concurrency = parseConcurrencyOptions(formData, UndoRepeatBaseFieldsSchema);
  if (!concurrency.ok) return concurrency.response;
  let todo: Awaited<ReturnType<typeof todoManager.undoRepeatCompletion>>['todo'];
  let undone = false;
  try {
    ({ todo, undone } = await todoManager.undoRepeatCompletion(id, {
      completionId,
      userId: isLoggedIn ? userId : undefined,
      isOwner: hasOwnership,
      baseFields: concurrency.baseFields,
    }));
  } catch (err) {
    const mapped = mapConcurrencyError(err);
    if (mapped) return mapped;
    throw err;
  }

  if (undone) {
    scheduleActivityLog({
      listId: activeListId,
      taskId: id,
      action: 'task_uncompleted',
      actorId: userId,
      isOwner: hasOwnership,
      shareMode: activeShareMode,
      summary: todo.text,
    });
    broadcastListUpdate({ waitUntil }, env, {
      listId: activeListId,
      ownerId: listOwnerId ?? undefined,
      shareMode: activeShareMode,
      actorClientId,
      actorDeviceId,
      reason: 'task_uncompleted',
      pushUrgency: todo.reminderAt != null ? 'high' : 'normal',
    });
  }

  return { success: true, todo, undone };
}

export async function handleSetCompletionDuration(ctx: ListActionContext) {
  const { isLoggedIn, formData, db, userId, env, waitUntil, actorClientId } = ctx;
  if (!isLoggedIn) {
    return Response.json({ error: 'Sign in required' }, { status: 401 });
  }
  const completionId = formData.get('completionId');
  const rawDuration = formData.get('durationMinutes');
  if (typeof completionId !== 'string' || !completionId.trim()) {
    return Response.json({ error: 'Invalid completionId' }, { status: 400 });
  }
  const durationMinutes =
    typeof rawDuration === 'string' && rawDuration.trim() !== '' ? Number(rawDuration) : NaN;
  const maxMinutes = MAX_STAT_DURATION_SECONDS / 60;
  if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > maxMinutes) {
    return Response.json({ error: 'Invalid durationMinutes' }, { status: 400 });
  }
  const completion = await setCompletionDuration(db, completionId.trim(), userId, durationMinutes);
  if (!completion) {
    return Response.json({ error: 'Completion entry not found or already timed' }, { status: 404 });
  }
  broadcastListUpdate({ waitUntil }, env, {
    listId: completion.listId,
    actorClientId,
    reason: 'completion_duration_updated',
    skipUserBroadcast: true,
  });
  return { success: true, completion };
}

export async function handleDeleteTask(ctx: ListActionContext) {
  const {
    formData,
    db,
    activeListId,
    userId,
    hasOwnership,
    isCollaborative,
    env,
    waitUntil,
    scheduleActivityLog,
    activeShareMode,
    listOwnerId,
    actorClientId,
    actorDeviceId,
  } = ctx;
  const id = getFormString(formData, 'id');
  const existing = await db
    .prepare('SELECT text, reminder_at FROM todos WHERE id = ? AND list_id = ?')
    .bind(id, activeListId)
    .first<{ text: string; reminder_at: number | null }>();
  const result = await requestOrPerformDelete(db, {
    listId: activeListId,
    userId,
    isOwner: hasOwnership,
    canEdit: hasOwnership || isCollaborative,
    targetType: 'task',
    targetId: id,
    env,
    waitUntil,
  });
  if (result.kind === 'deleted' || result.kind === 'requested') {
    scheduleActivityLog({
      listId: activeListId,
      taskId: id,
      action: result.kind === 'requested' ? 'delete_requested' : 'task_deleted',
      actorId: userId,
      isOwner: hasOwnership,
      shareMode: activeShareMode,
      summary:
        result.kind === 'requested'
          ? deleteRequestActivitySummary('task', existing?.text)
          : existing?.text,
    });
    if (result.kind === 'deleted' || !result.alreadyExisted) {
      broadcastListUpdate({ waitUntil }, env, {
        listId: activeListId,
        ownerId: listOwnerId ?? undefined,
        shareMode: activeShareMode,
        actorClientId,
        actorDeviceId,
        reason: result.kind === 'requested' ? 'delete_requested' : 'task_deleted',
        pushUrgency: result.kind === 'deleted' && existing?.reminder_at != null ? 'high' : 'normal',
        ...(result.kind === 'requested' ? { userEventType: 'delete_requests_changed' } : {}),
      });
    }
  }
  if (result.kind === 'deleted') return { success: true, deletedId: id };
  if (result.kind === 'requested') {
    return {
      success: true,
      pendingApproval: true,
      alreadyRequested: result.alreadyExisted,
      message: result.message,
    };
  }
  if (result.kind === 'not_found') {
    return Response.json({ error: result.error }, { status: 404 });
  }
  return Response.json({ error: result.error }, { status: 403 });
}

export async function handleReorderTasks(ctx: ListActionContext) {
  const {
    formData,
    db,
    activeListId,
    todoManager,
    env,
    waitUntil,
    listOwnerId,
    activeShareMode,
    actorClientId,
    actorDeviceId,
  } = ctx;
  const rawOrderedIds = formData.get('orderedIds');
  if (typeof rawOrderedIds !== 'string' || !rawOrderedIds.trim()) {
    return Response.json({ error: 'orderedIds is required' }, { status: 400 });
  }
  let parsedIds: unknown;
  try {
    parsedIds = JSON.parse(rawOrderedIds);
  } catch {
    return Response.json({ error: 'Invalid orderedIds JSON' }, { status: 400 });
  }
  if (
    !Array.isArray(parsedIds) ||
    parsedIds.length === 0 ||
    !parsedIds.every((id): id is string => typeof id === 'string' && id.trim().length > 0)
  ) {
    return Response.json(
      { error: 'orderedIds must be a non-empty array of task IDs' },
      { status: 400 },
    );
  }

  const rawParentId = formData.get('parentId');
  const parentId =
    typeof rawParentId === 'string' && rawParentId.trim() !== '' ? rawParentId.trim() : null;
  if (parentId) {
    const parentRow = await db
      .prepare('SELECT id FROM todos WHERE id = ? AND list_id = ?')
      .bind(parentId, activeListId)
      .first();
    if (!parentRow) {
      return Response.json({ error: 'Parent task not found' }, { status: 400 });
    }
  }

  try {
    const todos = await todoManager.reorder(parsedIds, parentId);
    broadcastListUpdate({ waitUntil }, env, {
      listId: activeListId,
      ownerId: listOwnerId ?? undefined,
      shareMode: activeShareMode,
      actorClientId,
      actorDeviceId,
      reason: 'tasks_reordered',
      skipUserBroadcast: true,
    });
    return { success: true, todos };
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : 'Invalid reorder task IDs' },
      { status: 400 },
    );
  }
}

export async function handleClearCompleted(ctx: ListActionContext) {
  const {
    db,
    activeListId,
    userId,
    hasOwnership,
    isCollaborative,
    env,
    waitUntil,
    scheduleActivityLog,
    activeShareMode,
    listOwnerId,
    actorClientId,
    actorDeviceId,
  } = ctx;
  const result = await requestOrPerformDelete(db, {
    listId: activeListId,
    userId,
    isOwner: hasOwnership,
    canEdit: hasOwnership || isCollaborative,
    targetType: 'clear_completed',
    env,
    waitUntil,
  });
  if (result.kind === 'requested' && result.deletedOwnCount) {
    // The collaborator's own completed tasks were cleared right away.
    scheduleActivityLog({
      listId: activeListId,
      action: 'clear_completed',
      actorId: userId,
      isOwner: hasOwnership,
      shareMode: activeShareMode,
    });
  }
  if (result.kind === 'deleted' || result.kind === 'requested') {
    scheduleActivityLog({
      listId: activeListId,
      action: result.kind === 'requested' ? 'delete_requested' : 'clear_completed',
      actorId: userId,
      isOwner: hasOwnership,
      shareMode: activeShareMode,
      summary:
        result.kind === 'requested' ? deleteRequestActivitySummary('clear_completed') : undefined,
    });
    if (result.kind === 'deleted' || result.deletedOwnCount || !result.alreadyExisted) {
      broadcastListUpdate({ waitUntil }, env, {
        listId: activeListId,
        ownerId: listOwnerId ?? undefined,
        shareMode: activeShareMode,
        actorClientId,
        actorDeviceId,
        reason: result.kind === 'requested' ? 'delete_requested' : 'clear_completed',
        ...(result.kind === 'requested' && !result.alreadyExisted
          ? { userEventType: 'delete_requests_changed' }
          : {}),
      });
    }
  }
  if (result.kind === 'deleted') return { success: true };
  if (result.kind === 'requested') {
    return {
      success: true,
      pendingApproval: true,
      alreadyRequested: result.alreadyExisted,
      message: result.message,
    };
  }
  return Response.json({ error: result.error }, { status: 403 });
}
