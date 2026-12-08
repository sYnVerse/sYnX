import {
  mapConcurrencyError,
  parseConcurrencyOptions,
  type ListActionContext,
} from "./context";
import { formatRecurrenceLabel, normalizeRecurrence } from "@synx/shared";
import { taskTextError } from "@synx/shared/write-limits";
import { canEditReminderText } from "@synx/shared/reminder-ownership";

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
  const concurrency = parseConcurrencyOptions(formData, { includeBaseFields: true });
  if (!concurrency.ok) return concurrency.response;
  let todo;
  try {
    todo = await todoManager.updateFields(
      id,
      { priority },
      { expectedVersion: concurrency.expectedVersion, baseFields: concurrency.baseFields }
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
  const concurrency = parseConcurrencyOptions(formData, { includeBaseFields: true });
  if (!concurrency.ok) return concurrency.response;
  let todo;
  try {
    todo = await todoManager.updateFields(
      id,
      { text: text.trim() },
      { expectedVersion: concurrency.expectedVersion, baseFields: concurrency.baseFields }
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
  } = ctx;
  const id = formData.get("id") as string;
  const reminderAtVal = formData.get("reminderAt");
  const reminderAt = reminderAtVal ? Number(reminderAtVal) : undefined;
  const concurrency = parseConcurrencyOptions(formData, { includeBaseFields: true });
  if (!concurrency.ok) return concurrency.response;
  try {
    await todoManager.updateFields(
      id,
      { reminderAt: reminderAt ?? null },
      {
        reminderUserId: isLoggedIn ? userId : null,
        expectedVersion: concurrency.expectedVersion,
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
  } = ctx;
  const id = formData.get("id");
  const recurrence = normalizeRecurrence(formData.get("recurrence"));
  if (typeof id !== "string" || !id) {
    return Response.json({ error: "Invalid task id" }, { status: 400 });
  }
  if (!recurrence) {
    return Response.json({ error: "Invalid recurrence" }, { status: 400 });
  }
  const concurrency = parseConcurrencyOptions(formData, { includeBaseFields: true });
  if (!concurrency.ok) return concurrency.response;
  try {
    await todoManager.updateFields(
      id,
      { recurrence },
      { expectedVersion: concurrency.expectedVersion, baseFields: concurrency.baseFields }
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
  } = ctx;
  const id = formData.get("id") as string;
  const durationMinutesVal = formData.get("durationMinutes");
  const durationMinutes = durationMinutesVal ? Number(durationMinutesVal) : null;
  const concurrency = parseConcurrencyOptions(formData, { includeBaseFields: true });
  if (!concurrency.ok) return concurrency.response;
  try {
    await todoManager.updateFields(
      id,
      { durationMinutes },
      { expectedVersion: concurrency.expectedVersion, baseFields: concurrency.baseFields }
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
  return { success: true };
}
