import {
  mapConcurrencyError,
  parseOptionalExpectedVersion,
  type ListActionContext,
} from "./context";
import { normalizeRecurrence } from "@synx/shared";
import { taskTextError, TASK_LIMIT_ERROR } from "@synx/shared/write-limits";
import { GUEST_REMINDER_DENIAL, isListFull } from "@synx/backend/services/guest-access.server";
import { getUserTimeZone } from "@synx/backend/services/user-profile.server";
import { unarchiveListIfArchivedOnTaskAdd } from "@synx/backend/services/list-archives.server";
import { requestOrPerformDelete } from "@synx/backend/services/pending-deletes.server";
import { deleteRequestActivitySummary } from "@synx/backend/services/list-activity.server";
import {
  CompletionAttributionError,
  InvalidSubtaskParentError,
  MAX_STAT_DURATION_SECONDS,
  OpenSubtasksError,
  setCompletionDuration,
  validateSubtaskParent,
} from "@synx/backend/services/to-do-manager";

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
  } = ctx;
  const text = formData.get("text");
  const priority =
    (formData.get("priority") as "low" | "medium" | "high" | "none") || "none";
  const reminderAtVal = formData.get("reminderAt");
  const reminderAt = reminderAtVal ? Number(reminderAtVal) : undefined;
  const parentId = (formData.get("parentId") as string) || undefined;
  const rawRecurrence = formData.get("recurrence");
  const recurrence =
    rawRecurrence === null || rawRecurrence === ""
      ? "none"
      : normalizeRecurrence(rawRecurrence);
  if (!recurrence) {
    return Response.json({ error: "Invalid recurrence" }, { status: 400 });
  }
  const durationMinutesVal = formData.get("durationMinutes");
  const durationMinutes = durationMinutesVal ? Number(durationMinutesVal) : null;

  if (typeof text !== "string" || !text)
    return Response.json({ error: "Invalid text" }, { status: 400 });
  const textError = taskTextError(text);
  if (textError) return Response.json({ error: textError }, { status: 400 });
  if (!isLoggedIn && (reminderAt !== undefined || recurrence !== "none")) {
    return Response.json({ error: GUEST_REMINDER_DENIAL }, { status: 403 });
  }
  if (parentId) {
    try {
      await validateSubtaskParent(db, activeListId, parentId);
    } catch (err) {
      if (err instanceof InvalidSubtaskParentError) {
        return Response.json(
          err.reason === "parent_not_found"
            ? { error: err.message }
            : { error: err.message, code: err.reason },
          { status: err.statusCode }
        );
      }
      throw err;
    }
  }
  if (await isListFull(db, activeListId)) {
    return Response.json({ error: TASK_LIMIT_ERROR }, { status: 400 });
  }

  const created = await todoManager.create(
    text,
    priority,
    reminderAt,
    parentId,
    recurrence,
    durationMinutes,
    isLoggedIn ? userId : null,
    isLoggedIn ? userId : null
  );
  scheduleActivityLog({
    listId: activeListId,
    taskId: created.id,
    action: "task_created",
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
  return { success: true, unarchivedList };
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
  } = ctx;
  const id = formData.get("id") as string;
  const reminderRow = await db
    .prepare("SELECT reminder_user_id FROM todos WHERE id = ? AND list_id = ?")
    .bind(id, activeListId)
    .first<{ reminder_user_id: string | null }>();
  const tzUserId = reminderRow?.reminder_user_id || (isLoggedIn ? userId : "");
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
      source: "web",
    });
  } catch (err) {
    if (err instanceof CompletionAttributionError) {
      return Response.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof OpenSubtasksError) {
      return Response.json(
        { error: err.message, code: err.code, openSubtaskCount: err.openSubtaskCount },
        { status: 409 }
      );
    }
    if (err instanceof InvalidSubtaskParentError) {
      return Response.json({ error: err.message, code: err.reason }, { status: err.statusCode });
    }
    throw err;
  }
  scheduleActivityLog({
    listId: activeListId,
    taskId: id,
    action: todo.completed || todo.rescheduled ? "task_completed" : "task_uncompleted",
    actorId: userId,
    isOwner: hasOwnership,
    shareMode: activeShareMode,
    summary: todo.text,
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
  } = ctx;
  const id = formData.get("id");
  const completedRaw = formData.get("completed");
  const subtaskActionRaw = formData.get("subtaskAction");
  if (typeof id !== "string" || !id) {
    return Response.json({ error: "Invalid task id" }, { status: 400 });
  }
  if (
    completedRaw !== "true" &&
    completedRaw !== "false" &&
    completedRaw !== "1" &&
    completedRaw !== "0"
  ) {
    return Response.json({ error: "Invalid completed state" }, { status: 400 });
  }
  let subtaskAction: "complete" | "promote" | undefined;
  if (subtaskActionRaw !== null && subtaskActionRaw !== "") {
    if (subtaskActionRaw !== "complete" && subtaskActionRaw !== "promote") {
      return Response.json({ error: "Invalid subtaskAction" }, { status: 400 });
    }
    subtaskAction = subtaskActionRaw;
  }
  const completed = completedRaw === "true" || completedRaw === "1";
  const expectedReminderRaw = formData.get("expectedReminderAt");
  let expectedReminderAt: number | null | undefined;
  if (expectedReminderRaw !== null) {
    if (expectedReminderRaw === "") {
      expectedReminderAt = null;
    } else {
      const parsedExpected = Number(expectedReminderRaw);
      if (!Number.isFinite(parsedExpected)) {
        return Response.json({ error: "Invalid expectedReminderAt" }, { status: 400 });
      }
      expectedReminderAt = parsedExpected;
    }
  }
  const reminderRow = await db
    .prepare("SELECT reminder_user_id FROM todos WHERE id = ? AND list_id = ?")
    .bind(id, activeListId)
    .first<{ reminder_user_id: string | null }>();
  const tzUserId = reminderRow?.reminder_user_id || (isLoggedIn ? userId : "");
  const [timeZone, completerTimeZone] = await Promise.all([
    tzUserId ? getUserTimeZone(db, tzUserId) : undefined,
    isLoggedIn && userId !== tzUserId ? getUserTimeZone(db, userId) : undefined,
  ]);
  const expectedVersion = parseOptionalExpectedVersion(formData);
  let result: Awaited<ReturnType<typeof todoManager.setCompleted>>;
  try {
    result = await todoManager.setCompleted(id, completed, {
      timeZone,
      completerTimeZone: isLoggedIn && userId !== tzUserId ? (completerTimeZone ?? null) : timeZone,
      subtaskAction,
      userId: isLoggedIn ? userId : undefined,
      isOwner: hasOwnership,
      expectedReminderAt,
      expectedVersion,
      source: "web",
    });
  } catch (err) {
    const mapped = mapConcurrencyError(err);
    if (mapped) return mapped;
    if (err instanceof CompletionAttributionError) {
      return Response.json({ error: err.message }, { status: 403 });
    }
    if (err instanceof OpenSubtasksError) {
      return Response.json(
        { error: err.message, code: err.code, openSubtaskCount: err.openSubtaskCount },
        { status: 409 }
      );
    }
    if (err instanceof InvalidSubtaskParentError) {
      return Response.json({ error: err.message, code: err.reason }, { status: err.statusCode });
    }
    throw err;
  }
  const { todo, rescheduled, alreadyCompleted, updatedSubtasks, completion } = result;
  if (!alreadyCompleted) {
    scheduleActivityLog({
      listId: activeListId,
      taskId: id,
      action: completed ? "task_completed" : "task_uncompleted",
      actorId: userId,
      isOwner: hasOwnership,
      shareMode: activeShareMode,
      summary: todo.text,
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
  const { formData, userId, todoManager } = ctx;
  const id = formData.get("id");
  if (typeof id !== "string" || !id) {
    return Response.json({ error: "Invalid task id" }, { status: 400 });
  }
  const rawStartedAt = formData.get("startedAt");
  const startedAt =
    typeof rawStartedAt === "string" && rawStartedAt.trim() !== ""
      ? Number(rawStartedAt)
      : undefined;
  if (startedAt !== undefined && !Number.isFinite(startedAt)) {
    return Response.json({ error: "Invalid startedAt timestamp" }, { status: 400 });
  }
  const expectedVersion = parseOptionalExpectedVersion(formData);
  const rawExpectedReminderAt = formData.get("expectedReminderAt");
  const expectedReminderAt =
    typeof rawExpectedReminderAt === "string" && rawExpectedReminderAt.trim() !== ""
      ? rawExpectedReminderAt === "null"
        ? null
        : Number(rawExpectedReminderAt)
      : undefined;
  try {
    const todo = await todoManager.startTodo(id, userId, startedAt, {
      expectedVersion,
      expectedReminderAt,
    });
    return { success: true, todo };
  } catch (err) {
    const mapped = mapConcurrencyError(err);
    if (mapped) return mapped;
    throw err;
  }
}

export async function handleCancelStartTask(ctx: ListActionContext) {
  const { formData, todoManager } = ctx;
  const id = formData.get("id");
  if (typeof id !== "string" || !id) {
    return Response.json({ error: "Invalid task id" }, { status: 400 });
  }
  const expectedVersion = parseOptionalExpectedVersion(formData);
  const rawExpectedReminderAt = formData.get("expectedReminderAt");
  const expectedReminderAt =
    typeof rawExpectedReminderAt === "string" && rawExpectedReminderAt.trim() !== ""
      ? rawExpectedReminderAt === "null"
        ? null
        : Number(rawExpectedReminderAt)
      : undefined;
  try {
    const todo = await todoManager.cancelStartTodo(id, {
      expectedVersion,
      expectedReminderAt,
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
  } = ctx;
  const id = formData.get("id");
  if (typeof id !== "string" || !id) {
    return Response.json({ error: "Invalid task id" }, { status: 400 });
  }
  const rawCompletionId = formData.get("completionId");
  const completionId =
    typeof rawCompletionId === "string" && rawCompletionId.trim() !== ""
      ? rawCompletionId.trim()
      : undefined;

  const expectedVersion = parseOptionalExpectedVersion(formData);
  let todo: Awaited<ReturnType<typeof todoManager.undoRepeatCompletion>>["todo"];
  let undone = false;
  try {
    ({ todo, undone } = await todoManager.undoRepeatCompletion(id, {
      completionId,
      userId: isLoggedIn ? userId : undefined,
      isOwner: hasOwnership,
      expectedVersion,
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
      action: "task_uncompleted",
      actorId: userId,
      isOwner: hasOwnership,
      shareMode: activeShareMode,
      summary: todo.text,
    });
  }

  return { success: true, todo, undone };
}

export async function handleSetCompletionDuration(ctx: ListActionContext) {
  const { isLoggedIn, formData, db, userId } = ctx;
  if (!isLoggedIn) {
    return Response.json({ error: "Sign in required" }, { status: 401 });
  }
  const completionId = formData.get("completionId");
  const rawDuration = formData.get("durationMinutes");
  if (typeof completionId !== "string" || !completionId.trim()) {
    return Response.json({ error: "Invalid completionId" }, { status: 400 });
  }
  const durationMinutes =
    typeof rawDuration === "string" && rawDuration.trim() !== ""
      ? Number(rawDuration)
      : NaN;
  const maxMinutes = MAX_STAT_DURATION_SECONDS / 60;
  if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > maxMinutes) {
    return Response.json({ error: "Invalid durationMinutes" }, { status: 400 });
  }
  const completion = await setCompletionDuration(
    db,
    completionId.trim(),
    userId,
    durationMinutes
  );
  if (!completion) {
    return Response.json({ error: "Completion entry not found or already timed" }, { status: 404 });
  }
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
  } = ctx;
  const id = formData.get("id") as string;
  const existing = await db
    .prepare("SELECT text FROM todos WHERE id = ? AND list_id = ?")
    .bind(id, activeListId)
    .first<{ text: string }>();
  const result = await requestOrPerformDelete(db, {
    listId: activeListId,
    userId,
    isOwner: hasOwnership,
    canEdit: hasOwnership || isCollaborative,
    targetType: "task",
    targetId: id,
    env,
    waitUntil,
  });
  if (result.kind === "deleted" || result.kind === "requested") {
    scheduleActivityLog({
      listId: activeListId,
      taskId: id,
      action: result.kind === "requested" ? "delete_requested" : "task_deleted",
      actorId: userId,
      isOwner: hasOwnership,
      shareMode: activeShareMode,
      summary:
        result.kind === "requested"
          ? deleteRequestActivitySummary("task", existing?.text)
          : existing?.text,
    });
  }
  if (result.kind === "deleted") return { success: true };
  if (result.kind === "requested") {
    return {
      success: true,
      pendingApproval: true,
      alreadyRequested: result.alreadyExisted,
      message: result.message,
    };
  }
  if (result.kind === "not_found") {
    return Response.json({ error: result.error }, { status: 404 });
  }
  return Response.json({ error: result.error }, { status: 403 });
}

export async function handleReorderTasks(ctx: ListActionContext) {
  const { formData, db, activeListId, todoManager } = ctx;
  const rawOrderedIds = formData.get("orderedIds");
  if (typeof rawOrderedIds !== "string" || !rawOrderedIds.trim()) {
    return Response.json({ error: "orderedIds is required" }, { status: 400 });
  }
  let parsedIds: unknown;
  try {
    parsedIds = JSON.parse(rawOrderedIds);
  } catch {
    return Response.json({ error: "Invalid orderedIds JSON" }, { status: 400 });
  }
  if (
    !Array.isArray(parsedIds) ||
    parsedIds.length === 0 ||
    !parsedIds.every((id): id is string => typeof id === "string" && id.trim().length > 0)
  ) {
    return Response.json({ error: "orderedIds must be a non-empty array of task IDs" }, { status: 400 });
  }

  const rawParentId = formData.get("parentId");
  const parentId =
    typeof rawParentId === "string" && rawParentId.trim() !== ""
      ? rawParentId.trim()
      : null;
  if (parentId) {
    const parentRow = await db
      .prepare("SELECT id FROM todos WHERE id = ? AND list_id = ?")
      .bind(parentId, activeListId)
      .first();
    if (!parentRow) {
      return Response.json({ error: "Parent task not found" }, { status: 400 });
    }
  }

  try {
    const todos = await todoManager.reorder(parsedIds, parentId);
    return { success: true, todos };
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : "Invalid reorder task IDs" },
      { status: 400 }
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
  } = ctx;
  const result = await requestOrPerformDelete(db, {
    listId: activeListId,
    userId,
    isOwner: hasOwnership,
    canEdit: hasOwnership || isCollaborative,
    targetType: "clear_completed",
    env,
    waitUntil,
  });
  if (result.kind === "requested" && result.deletedOwnCount) {
    // The collaborator's own completed tasks were cleared right away.
    scheduleActivityLog({
      listId: activeListId,
      action: "clear_completed",
      actorId: userId,
      isOwner: hasOwnership,
      shareMode: activeShareMode,
    });
  }
  if (result.kind === "deleted" || result.kind === "requested") {
    scheduleActivityLog({
      listId: activeListId,
      action: result.kind === "requested" ? "delete_requested" : "clear_completed",
      actorId: userId,
      isOwner: hasOwnership,
      shareMode: activeShareMode,
      summary:
        result.kind === "requested"
          ? deleteRequestActivitySummary("clear_completed")
          : undefined,
    });
  }
  if (result.kind === "deleted") return { success: true };
  if (result.kind === "requested") {
    return {
      success: true,
      pendingApproval: true,
      alreadyRequested: result.alreadyExisted,
      message: result.message,
    };
  }
  return Response.json({ error: result.error }, { status: 403 });
}
