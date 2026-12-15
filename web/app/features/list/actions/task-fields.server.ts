import {
  mapConcurrencyError,
  parseConcurrencyOptions,
  type ListActionContext,
} from "./context";
import {
  formatRecurrenceLabel,
  normalizeRecurrence,
  TodoBaseFieldsSchema,
  type PriorityLevel,
  type RecurrencePattern,
} from "@synx/shared";
import { taskTextError } from "@synx/shared/write-limits";
import { canEditReminderText } from "@synx/shared/reminder-ownership";
import { broadcastListUpdate } from "@synx/backend/services/list-sync-broadcast.server";
import { getListAccess } from "@synx/backend/services/api-helpers.server";

const VALID_PRIORITIES = new Set(["none", "low", "medium", "high"]);

export async function handleUpdatePriority(ctx: ListActionContext) {
  const {
    formData,
    todoManager,
    scheduleActivityLog,
    activeListId,
    userId,
    hasOwnership,
    activeShareMode,
    env,
    waitUntil,
    listOwnerId,
    actorClientId,
    actorDeviceId,
  } = ctx;
  const id = formData.get("id");
  const priorityRaw = formData.get("priority");
  if (typeof id !== "string" || !id) {
    return Response.json({ error: "Invalid task id" }, { status: 400 });
  }
  if (typeof priorityRaw !== "string" || !VALID_PRIORITIES.has(priorityRaw)) {
    return Response.json({ error: "Invalid priority" }, { status: 400 });
  }
  const priority = priorityRaw as "low" | "medium" | "high" | "none";
  const concurrency = parseConcurrencyOptions(formData, TodoBaseFieldsSchema);
  if (!concurrency.ok) return concurrency.response;

  const rawTargetListId = formData.get("targetListId");
  const targetListId =
    typeof rawTargetListId === "string" &&
    rawTargetListId.trim() !== "" &&
    rawTargetListId.trim() !== activeListId
      ? rawTargetListId.trim()
      : null;

  let destAccess: Awaited<ReturnType<typeof getListAccess>> | null = null;
  if (targetListId) {
    destAccess = await getListAccess(db, targetListId, userId);
    if (!destAccess.list) {
      return Response.json({ error: "Destination list not found" }, { status: 404 });
    }
    if (!destAccess.canEdit) {
      return Response.json(
        { error: "Edit permission denied for destination list" },
        { status: 403 }
      );
    }
  }
  let todo;
  try {
    todo = await todoManager.updateFields(
      id,
      { priority },
      { baseFields: concurrency.baseFields }
    );
  } catch (err) {
    const mapped = mapConcurrencyError(err);
    if (mapped) return mapped;
    throw err;
  }
  scheduleActivityLog({
    listId: activeListId,
    taskId: id,
    action: "task_edited",
    actorId: userId,
    isOwner: hasOwnership,
    shareMode: activeShareMode,
    summary: `Priority → ${priority}`,
  });
  broadcastListUpdate({ waitUntil }, env, {
    listId: activeListId,
    ownerId: listOwnerId ?? undefined,
    shareMode: activeShareMode,
    actorClientId,
    actorDeviceId,
    reason: "task_edited",
  });
  return { success: true, todo };
}

export async function handleUpdateText(ctx: ListActionContext) {
  const {
    formData,
    db,
    activeListId,
    isLoggedIn,
    userId,
    listOwnerId,
    todoManager,
    scheduleActivityLog,
    hasOwnership,
    activeShareMode,
    env,
    waitUntil,
    actorClientId,
    actorDeviceId,
  } = ctx;
  const id = formData.get("id");
  const text = formData.get("text");
  if (typeof id !== "string" || !id) {
    return Response.json({ error: "Invalid task id" }, { status: 400 });
  }
  if (typeof text !== "string" || !text.trim()) {
    return Response.json({ error: "Invalid text" }, { status: 400 });
  }
  const textError = taskTextError(text.trim());
  if (textError) return Response.json({ error: textError }, { status: 400 });
  const previous = await db
    .prepare("SELECT text, reminder_at, reminder_user_id FROM todos WHERE id = ? AND list_id = ?")
    .bind(id, activeListId)
    .first<{ text: string; reminder_at: number | null; reminder_user_id: string | null }>();
  if (previous?.reminder_at != null) {
    if (!isLoggedIn) {
      // Reminder text goes to the user who set the reminder, so guests can't
      // reword a task that has a reminder.
      return Response.json({ error: "Sign in to edit tasks that have reminders." }, { status: 403 });
    }
    if (!canEditReminderText(previous.reminder_user_id, listOwnerId, userId)) {
      return Response.json({ error: "Only the user who set the reminder can edit this task's text." }, { status: 403 });
    }
  }
  const concurrency = parseConcurrencyOptions(formData, TodoBaseFieldsSchema);
  if (!concurrency.ok) return concurrency.response;

  const rawTargetListId = formData.get("targetListId");
  const targetListId =
    typeof rawTargetListId === "string" &&
    rawTargetListId.trim() !== "" &&
    rawTargetListId.trim() !== activeListId
      ? rawTargetListId.trim()
      : null;

  let destAccess: Awaited<ReturnType<typeof getListAccess>> | null = null;
  if (targetListId) {
    destAccess = await getListAccess(db, targetListId, userId);
    if (!destAccess.list) {
      return Response.json({ error: "Destination list not found" }, { status: 404 });
    }
    if (!destAccess.canEdit) {
      return Response.json(
        { error: "Edit permission denied for destination list" },
        { status: 403 }
      );
    }
  }
  let todo;
  try {
    todo = await todoManager.updateFields(
      id,
      { text: text.trim() },
      { baseFields: concurrency.baseFields }
    );
  } catch (err) {
    const mapped = mapConcurrencyError(err);
    if (mapped) return mapped;
    throw err;
  }
  scheduleActivityLog({
    listId: activeListId,
    taskId: id,
    action: "task_edited",
    actorId: userId,
    isOwner: hasOwnership,
    shareMode: activeShareMode,
    summary:
      previous?.text && previous.text !== text.trim()
        ? `${previous.text} → ${text.trim()}`
        : text.trim(),
  });
  broadcastListUpdate({ waitUntil }, env, {
    listId: activeListId,
    ownerId: listOwnerId ?? undefined,
    shareMode: activeShareMode,
    actorClientId,
    actorDeviceId,
    reason: "task_edited",
    pushUrgency: previous?.reminder_at != null ? "high" : "normal",
  });
  return { success: true, todo };
}

export async function handleUpdateReminder(ctx: ListActionContext) {
  const {
    formData,
    todoManager,
    isLoggedIn,
    userId,
    scheduleActivityLog,
    activeListId,
    hasOwnership,
    activeShareMode,
    env,
    waitUntil,
    listOwnerId,
    actorClientId,
    actorDeviceId,
  } = ctx;
  const id = formData.get("id") as string;
  const reminderAtVal = formData.get("reminderAt");
  const reminderAt = reminderAtVal ? Number(reminderAtVal) : undefined;
  const concurrency = parseConcurrencyOptions(formData, TodoBaseFieldsSchema);
  if (!concurrency.ok) return concurrency.response;

  const rawTargetListId = formData.get("targetListId");
  const targetListId =
    typeof rawTargetListId === "string" &&
    rawTargetListId.trim() !== "" &&
    rawTargetListId.trim() !== activeListId
      ? rawTargetListId.trim()
      : null;

  let destAccess: Awaited<ReturnType<typeof getListAccess>> | null = null;
  if (targetListId) {
    destAccess = await getListAccess(db, targetListId, userId);
    if (!destAccess.list) {
      return Response.json({ error: "Destination list not found" }, { status: 404 });
    }
    if (!destAccess.canEdit) {
      return Response.json(
        { error: "Edit permission denied for destination list" },
        { status: 403 }
      );
    }
  }
  try {
    await todoManager.updateFields(
      id,
      { reminderAt: reminderAt ?? null },
      {
        reminderUserId: isLoggedIn ? userId : null,
        baseFields: concurrency.baseFields,
      }
    );
  } catch (err) {
    const mapped = mapConcurrencyError(err);
    if (mapped) return mapped;
    throw err;
  }
  scheduleActivityLog({
    listId: activeListId,
    taskId: id,
    action: "task_edited",
    actorId: userId,
    isOwner: hasOwnership,
    shareMode: activeShareMode,
    summary: reminderAt ? "Reminder set" : "Reminder cleared",
  });
  broadcastListUpdate({ waitUntil }, env, {
    listId: activeListId,
    ownerId: listOwnerId ?? undefined,
    shareMode: activeShareMode,
    actorClientId,
    actorDeviceId,
    reason: "task_edited",
    pushUrgency: "high",
  });
  return { success: true };
}

export async function handleMarkReminderSent(ctx: ListActionContext) {
  const { formData, todoManager } = ctx;
  const id = formData.get("id") as string;
  await todoManager.markReminderSent(id);
  return { success: true };
}

export async function handleUpdateRecurrence(ctx: ListActionContext) {
  const {
    formData,
    todoManager,
    scheduleActivityLog,
    activeListId,
    userId,
    hasOwnership,
    activeShareMode,
    env,
    waitUntil,
    listOwnerId,
    actorClientId,
    actorDeviceId,
  } = ctx;
  const id = formData.get("id");
  const recurrence = normalizeRecurrence(formData.get("recurrence"));
  if (typeof id !== "string" || !id) {
    return Response.json({ error: "Invalid task id" }, { status: 400 });
  }
  if (!recurrence) {
    return Response.json({ error: "Invalid recurrence" }, { status: 400 });
  }
  const concurrency = parseConcurrencyOptions(formData, TodoBaseFieldsSchema);
  if (!concurrency.ok) return concurrency.response;

  const rawTargetListId = formData.get("targetListId");
  const targetListId =
    typeof rawTargetListId === "string" &&
    rawTargetListId.trim() !== "" &&
    rawTargetListId.trim() !== activeListId
      ? rawTargetListId.trim()
      : null;

  let destAccess: Awaited<ReturnType<typeof getListAccess>> | null = null;
  if (targetListId) {
    destAccess = await getListAccess(db, targetListId, userId);
    if (!destAccess.list) {
      return Response.json({ error: "Destination list not found" }, { status: 404 });
    }
    if (!destAccess.canEdit) {
      return Response.json(
        { error: "Edit permission denied for destination list" },
        { status: 403 }
      );
    }
  }
  try {
    await todoManager.updateFields(
      id,
      { recurrence },
      { baseFields: concurrency.baseFields }
    );
  } catch (err) {
    const mapped = mapConcurrencyError(err);
    if (mapped) return mapped;
    throw err;
  }
  scheduleActivityLog({
    listId: activeListId,
    taskId: id,
    action: "task_edited",
    actorId: userId,
    isOwner: hasOwnership,
    shareMode: activeShareMode,
    summary: `Repeat → ${formatRecurrenceLabel(recurrence)}`,
  });
  broadcastListUpdate({ waitUntil }, env, {
    listId: activeListId,
    ownerId: listOwnerId ?? undefined,
    shareMode: activeShareMode,
    actorClientId,
    actorDeviceId,
    reason: "task_edited",
  });
  return { success: true };
}

export async function handleUpdateDuration(ctx: ListActionContext) {
  const {
    formData,
    todoManager,
    scheduleActivityLog,
    activeListId,
    userId,
    hasOwnership,
    activeShareMode,
    env,
    waitUntil,
    listOwnerId,
    actorClientId,
    actorDeviceId,
  } = ctx;
  const id = formData.get("id") as string;
  const durationMinutesVal = formData.get("durationMinutes");
  const durationMinutes = durationMinutesVal ? Number(durationMinutesVal) : null;
  const concurrency = parseConcurrencyOptions(formData, TodoBaseFieldsSchema);
  if (!concurrency.ok) return concurrency.response;

  const rawTargetListId = formData.get("targetListId");
  const targetListId =
    typeof rawTargetListId === "string" &&
    rawTargetListId.trim() !== "" &&
    rawTargetListId.trim() !== activeListId
      ? rawTargetListId.trim()
      : null;

  let destAccess: Awaited<ReturnType<typeof getListAccess>> | null = null;
  if (targetListId) {
    destAccess = await getListAccess(db, targetListId, userId);
    if (!destAccess.list) {
      return Response.json({ error: "Destination list not found" }, { status: 404 });
    }
    if (!destAccess.canEdit) {
      return Response.json(
        { error: "Edit permission denied for destination list" },
        { status: 403 }
      );
    }
  }
  try {
    await todoManager.updateFields(
      id,
      { durationMinutes },
      { baseFields: concurrency.baseFields }
    );
  } catch (err) {
    const mapped = mapConcurrencyError(err);
    if (mapped) return mapped;
    throw err;
  }
  scheduleActivityLog({
    listId: activeListId,
    taskId: id,
    action: "task_edited",
    actorId: userId,
    isOwner: hasOwnership,
    shareMode: activeShareMode,
    summary:
      durationMinutes != null ? `Duration → ${durationMinutes}m` : "Duration cleared",
  });
  broadcastListUpdate({ waitUntil }, env, {
    listId: activeListId,
    ownerId: listOwnerId ?? undefined,
    shareMode: activeShareMode,
    actorClientId,
    actorDeviceId,
    reason: "task_edited",
  });
  return { success: true };
}

export async function handleUpdateTodoFields(ctx: ListActionContext) {
  const {
    formData,
    db,
    activeListId,
    isLoggedIn,
    userId,
    listOwnerId,
    todoManager,
    scheduleActivityLog,
    hasOwnership,
    activeShareMode,
    env,
    waitUntil,
    actorClientId,
    actorDeviceId,
  } = ctx;

  const id = formData.get("id");
  if (typeof id !== "string" || !id) {
    return Response.json({ error: "Invalid task id" }, { status: 400 });
  }

  let text: string | undefined;
  if (formData.has("text")) {
    const rawText = formData.get("text");
    if (typeof rawText !== "string" || !rawText.trim()) {
      return Response.json({ error: "Invalid text" }, { status: 400 });
    }
    const trimmed = rawText.trim();
    const textError = taskTextError(trimmed);
    if (textError) {
      return Response.json({ error: textError }, { status: 400 });
    }
    text = trimmed;
  }

  let priority: PriorityLevel | undefined;
  if (formData.has("priority")) {
    const rawPriority = formData.get("priority");
    if (typeof rawPriority !== "string" || !VALID_PRIORITIES.has(rawPriority)) {
      return Response.json({ error: "Invalid priority" }, { status: 400 });
    }
    priority = rawPriority as PriorityLevel;
  }

  let reminderAt: number | null | undefined;
  if (formData.has("reminderAt")) {
    const rawReminder = formData.get("reminderAt");
    if (typeof rawReminder !== "string") {
      return Response.json({ error: "Invalid reminderAt" }, { status: 400 });
    }
    const trimmed = rawReminder.trim();
    if (trimmed === "" || trimmed === "null") {
      reminderAt = null;
    } else {
      const parsedReminder = Number(trimmed);
      if (!Number.isFinite(parsedReminder) || parsedReminder <= 0) {
        return Response.json({ error: "Invalid reminderAt" }, { status: 400 });
      }
      reminderAt = parsedReminder;
    }
  }

  let recurrence: RecurrencePattern | undefined;
  if (formData.has("recurrence")) {
    const normalized = normalizeRecurrence(formData.get("recurrence"));
    if (!normalized) {
      return Response.json({ error: "Invalid recurrence" }, { status: 400 });
    }
    recurrence = normalized;
  }

  let durationMinutes: number | null | undefined;
  if (formData.has("durationMinutes")) {
    const rawDuration = formData.get("durationMinutes");
    if (typeof rawDuration !== "string") {
      return Response.json({ error: "Invalid duration" }, { status: 400 });
    }
    const trimmed = rawDuration.trim();
    if (trimmed === "" || trimmed === "null") {
      durationMinutes = null;
    } else {
      const parsedDuration = Number(trimmed);
      if (!Number.isFinite(parsedDuration) || parsedDuration < 0) {
        return Response.json({ error: "Invalid duration" }, { status: 400 });
      }
      durationMinutes = parsedDuration;
    }
  }

  const concurrency = parseConcurrencyOptions(formData, TodoBaseFieldsSchema);
  if (!concurrency.ok) return concurrency.response;

  const rawTargetListId = formData.get("targetListId");
  const targetListId =
    typeof rawTargetListId === "string" &&
    rawTargetListId.trim() !== "" &&
    rawTargetListId.trim() !== activeListId
      ? rawTargetListId.trim()
      : null;

  let destAccess: Awaited<ReturnType<typeof getListAccess>> | null = null;
  if (targetListId) {
    destAccess = await getListAccess(db, targetListId, userId);
    if (!destAccess.list) {
      return Response.json({ error: "Destination list not found" }, { status: 404 });
    }
    if (!destAccess.canEdit) {
      return Response.json(
        { error: "Edit permission denied for destination list" },
        { status: 403 }
      );
    }
  }

  const existing = await db
    .prepare(
      "SELECT text, priority, reminder_at, reminder_user_id, recurrence, duration_minutes, version FROM todos WHERE id = ? AND list_id = ?"
    )
    .bind(id, activeListId)
    .first<{
      text: string;
      priority: string | null;
      reminder_at: number | null;
      reminder_user_id: string | null;
      recurrence: string | null;
      duration_minutes: number | null;
      version: number | null;
    }>();

  if (!existing) {
    return Response.json({ error: "Task not found", code: "not_found" }, { status: 404 });
  }

  const textChanged = text !== undefined && text !== existing.text.trim();
  const reminderChanged =
    reminderAt !== undefined &&
    (reminderAt ?? null) !== (existing.reminder_at ?? null);

  if (textChanged && existing.reminder_at != null) {
    if (!isLoggedIn) {
      return Response.json(
        { error: "Sign in to edit tasks that have reminders." },
        { status: 403 }
      );
    }
    if (!canEditReminderText(existing.reminder_user_id, listOwnerId, userId)) {
      return Response.json(
        { error: "Only the user who set the reminder can edit this task's text." },
        { status: 403 }
      );
    }
  }

  let todo;
  try {
    todo = await todoManager.updateFields(
      id,
      {
        text: textChanged ? text : undefined,
        priority,
        reminderAt: reminderChanged ? reminderAt : undefined,
        recurrence,
        durationMinutes,
      },
      {
        reminderUserId: isLoggedIn ? userId : null,
        baseFields: concurrency.baseFields,
      }
    );
    if (targetListId) {
      todo = await todoManager.moveToList(id, targetListId);
    }
  } catch (err) {
    const mapped = mapConcurrencyError(err);
    if (mapped) return mapped;
    throw err;
  }

  const existingRecurrence = normalizeRecurrence(existing.recurrence || "none") ?? "none";
  const recurrenceChanged = recurrence !== undefined && recurrence !== existingRecurrence;

  if (Number(todo.version ?? 1) !== Number(existing.version ?? 1)) {
    const summaryParts: string[] = [];
    if (textChanged && text !== undefined) {
      summaryParts.push(existing.text ? `${existing.text} → ${text}` : text);
    }
    if (priority !== undefined && priority !== (existing.priority || "none")) {
      summaryParts.push(`Priority → ${priority}`);
    }
    if (reminderChanged) {
      summaryParts.push(reminderAt ? "Reminder set" : "Reminder cleared");
    }
    if (recurrenceChanged && recurrence !== undefined) {
      summaryParts.push(`Repeat → ${formatRecurrenceLabel(recurrence)}`);
    }
    const existingDuration = existing.duration_minutes ?? null;
    if (durationMinutes !== undefined && durationMinutes !== existingDuration) {
      summaryParts.push(
        durationMinutes != null ? `Duration → ${durationMinutes}m` : "Duration cleared"
      );
    }

    if (summaryParts.length > 0) {
      scheduleActivityLog({
        listId: activeListId,
        taskId: id,
        action: "task_edited",
        actorId: userId,
        isOwner: hasOwnership,
        shareMode: activeShareMode,
        summary: summaryParts.join(", "),
      });
    }

    if (targetListId && destAccess?.list) {
      const sourceRow = await db
        .prepare("SELECT name FROM lists WHERE id = ?")
        .bind(activeListId)
        .first<{ name: string }>();
      const sourceName = sourceRow?.name ?? "another list";
      scheduleActivityLog({
        listId: activeListId,
        taskId: id,
        action: "task_edited",
        actorId: userId,
        isOwner: hasOwnership,
        shareMode: activeShareMode,
        summary: `Moved to "${destAccess.list.name}"`,
      });
      scheduleActivityLog({
        listId: targetListId,
        taskId: id,
        action: "task_edited",
        actorId: userId,
        isOwner: destAccess.isOwner,
        shareMode: destAccess.list.share_mode,
        summary: `Moved from "${sourceName}"`,
      });
      broadcastListUpdate(
        waitUntil ? { waitUntil } : undefined,
        env,
        {
          listId: targetListId,
          ownerId: destAccess.list.owner_id,
          shareMode: destAccess.list.share_mode,
          actorClientId,
          actorDeviceId,
          reason: "task_edited",
          pushUrgency:
            existing.reminder_at != null || reminderChanged ? "high" : "normal",
        }
      );
    }

    const reminderAffected =
      reminderChanged ||
      Boolean(existing.reminder_at != null && (recurrenceChanged || textChanged));
    broadcastListUpdate({ waitUntil }, env, {
      listId: activeListId,
      ownerId: listOwnerId ?? undefined,
      shareMode: activeShareMode,
      actorClientId,
      actorDeviceId,
      reason: "task_edited",
      pushUrgency: reminderAffected ? "high" : "normal",
    });
  }

  return { success: true, todo };
}
