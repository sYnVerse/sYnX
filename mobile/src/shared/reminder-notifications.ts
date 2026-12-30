import type { SubtaskCompletionAction } from './index';

export const REMINDER_NOTIFICATION_CATEGORY = 'task_reminder';
export const REMINDER_ACTION_COMPLETE = 'complete_task';
export const REMINDER_ACTION_SNOOZE = 'snooze_task';

export const SUBTASK_CONFIRM_NOTIFICATION_CATEGORY = 'task_reminder_subtask_confirm';
export const REMINDER_ACTION_COMPLETE_ALL = 'complete_task_and_subtasks';
export const REMINDER_ACTION_COMPLETE_PARENT_ONLY = 'complete_task_only';
export const REMINDER_ACTION_CANCEL_SUBTASK_PROMPT = 'cancel_subtask_prompt';

const REMINDER_ACTION_IDS = new Set([
  REMINDER_ACTION_COMPLETE,
  REMINDER_ACTION_SNOOZE,
  REMINDER_ACTION_COMPLETE_ALL,
  REMINDER_ACTION_COMPLETE_PARENT_ONLY,
  REMINDER_ACTION_CANCEL_SUBTASK_PROMPT,
]);

export function isReminderActionIdentifier(actionIdentifier: string): boolean {
  return REMINDER_ACTION_IDS.has(actionIdentifier);
}

export const DEFAULT_REMINDER_SNOOZE_MINUTES = 10;
export const DEFAULT_REMINDER_SNOOZE_MS = DEFAULT_REMINDER_SNOOZE_MINUTES * 60 * 1000;
export const MIN_REMINDER_SNOOZE_MINUTES = 1;
export const MAX_REMINDER_SNOOZE_MINUTES = 1440;
export const REMINDER_SNOOZE_PRESET_MINUTES = [5, 10, 15, 30, 60] as const;

export const REMINDER_NOTIFICATION_ID_PREFIX = 'reminder_';
export const SUBTASK_PROMPT_NOTIFICATION_KIND = 'subtask_prompt';
export const SUBTASK_PROMPT_NOTIFICATION_ID_PREFIX = 'subtask_prompt_';

export function isValidReminderSnoozeMinutes(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= MIN_REMINDER_SNOOZE_MINUTES &&
    value <= MAX_REMINDER_SNOOZE_MINUTES
  );
}

function parseIntegerMinutesString(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return isValidReminderSnoozeMinutes(parsed) ? parsed : null;
}

export function resolveReminderSnoozeMinutes(value: unknown): number {
  if (isValidReminderSnoozeMinutes(value)) return value;
  if (typeof value === 'string') {
    const parsed = parseIntegerMinutesString(value);
    if (parsed !== null) return parsed;
  }
  return DEFAULT_REMINDER_SNOOZE_MINUTES;
}

export function parseReminderSnoozeMinutesInput(
  value: unknown,
): { ok: true; minutes: number | null } | { ok: false; error: string } {
  if (value === null) return { ok: true, minutes: null };
  if (isValidReminderSnoozeMinutes(value)) return { ok: true, minutes: value };
  return {
    ok: false,
    error: 'Snooze duration must be a whole number of minutes between 1 and 1,440',
  };
}

export function parseCustomSnoozeMinutesInput(
  raw: string,
): { ok: true; minutes: number } | { ok: false; error: string } {
  const parsed = parseIntegerMinutesString(raw);
  if (parsed !== null) return { ok: true, minutes: parsed };
  return { ok: false, error: 'Enter a whole number between 1 and 1,440 minutes' };
}

export function reminderSnoozeDurationMs(minutes?: number | null): number {
  return resolveReminderSnoozeMinutes(minutes) * 60 * 1000;
}

export function formatReminderSnoozeLabel(minutes?: number | null): string {
  const m = resolveReminderSnoozeMinutes(minutes);
  return m === 1 ? '1 min' : `${m} min`;
}

export function reminderNotificationIdentifier(todoId: string): string {
  return `${REMINDER_NOTIFICATION_ID_PREFIX}${todoId}`;
}

export function subtaskPromptNotificationIdentifier(todoId: string): string {
  return `${SUBTASK_PROMPT_NOTIFICATION_ID_PREFIX}${todoId}`;
}

export function computeSnoozedReminderAt(
  now: number = Date.now(),
  durationMs: number = DEFAULT_REMINDER_SNOOZE_MS,
): number {
  return now + durationMs;
}

export interface ReminderNotificationActionPayload {
  actionIdentifier: string;
  notificationId: string;
  todoId: string;
  listId?: string;
  accountUserId?: string;
  recurrence?: string;
  reminderAt?: number;
  title?: string;
  body?: string;
}

export function isRepeatingTaskRecurrence(recurrence: unknown): boolean {
  return typeof recurrence === 'string' && recurrence.length > 0 && recurrence !== 'none';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

interface UnwrappedNotificationEvent {
  actionIdentifier: string;
  notificationId: string;
  content: Record<string, unknown> | null;
  data: Record<string, unknown> | null;
}

function parseDataStringJson(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== 'string') return null;
  try {
    return asRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

function unwrapNotificationEvent(
  rawEvent: unknown,
  mergeDataString: boolean,
): UnwrappedNotificationEvent | null {
  const root = asRecord(rawEvent);
  if (!root) return null;
  const event = typeof root.actionIdentifier === 'string' ? root : asRecord(root.data);
  const actionIdentifier = event ? nonEmptyString(event.actionIdentifier) : undefined;
  if (!event || !actionIdentifier) return null;

  const request = asRecord(asRecord(event.notification)?.request);
  const content = asRecord(request?.content);
  const notificationId = typeof request?.identifier === 'string' ? request.identifier : '';
  let data = asRecord(content?.data);

  const shouldParseString = mergeDataString ? !data || !nonEmptyString(data.todoId) : !data;
  if (shouldParseString) {
    const parsed = parseDataStringJson(content?.dataString);
    if (parsed) {
      data = mergeDataString ? { ...(data ?? {}), ...parsed } : parsed;
    }
  }
  return { actionIdentifier, notificationId, content, data };
}

function parseOptionalReminderTimestamp(rawValue: unknown): number | undefined {
  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) return rawValue;
  if (typeof rawValue === 'string' && rawValue.trim().length > 0) {
    const parsed = Number(rawValue);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function resolveTodoIdFromNotification(
  data: Record<string, unknown> | null,
  notificationId: string,
): string | undefined {
  const direct = nonEmptyString(data?.todoId);
  if (direct) return direct;
  if (notificationId.startsWith(REMINDER_NOTIFICATION_ID_PREFIX)) {
    return nonEmptyString(notificationId.slice(REMINDER_NOTIFICATION_ID_PREFIX.length));
  }
  if (notificationId.startsWith(SUBTASK_PROMPT_NOTIFICATION_ID_PREFIX)) {
    return nonEmptyString(notificationId.slice(SUBTASK_PROMPT_NOTIFICATION_ID_PREFIX.length));
  }
  return undefined;
}

/**
 * Extracts normalized task reminder action details from either an interactive
 * `NotificationResponse` listener event or a background `TaskManager` payload.
 */
export function extractReminderNotificationActionPayload(
  rawEvent: unknown,
): ReminderNotificationActionPayload | null {
  const unwrapped = unwrapNotificationEvent(rawEvent, true);
  if (!unwrapped || !isReminderActionIdentifier(unwrapped.actionIdentifier)) return null;

  const todoId = resolveTodoIdFromNotification(unwrapped.data, unwrapped.notificationId);
  if (!todoId) return null;

  const data = unwrapped.data;
  const content = unwrapped.content;
  const recurrence = nonEmptyString(data?.recurrence);
  const accountUserId = nonEmptyString(data?.accountUserId);
  const parsedReminderAt = parseOptionalReminderTimestamp(
    data?.expectedReminderAt ?? data?.reminderAt,
  );

  return {
    actionIdentifier: unwrapped.actionIdentifier,
    notificationId: unwrapped.notificationId,
    todoId,
    listId: nonEmptyString(data?.listId),
    ...(accountUserId ? { accountUserId } : {}),
    ...(recurrence ? { recurrence } : {}),
    ...(parsedReminderAt !== undefined ? { reminderAt: parsedReminderAt } : {}),
    title: nonEmptyString(content?.title) ?? nonEmptyString(data?.title),
    body:
      nonEmptyString(content?.body) ?? nonEmptyString(data?.message) ?? nonEmptyString(data?.body),
  };
}

export type PendingNotificationOp =
  | {
      kind: 'complete';
      opId?: string;
      todoId: string;
      listId?: string;
      accountUserId?: string;
      completed: true;
      subtaskAction?: SubtaskCompletionAction;
      at: number;
      expectedReminderAt?: number | null;
    }
  | {
      kind: 'snooze';
      opId?: string;
      todoId: string;
      listId?: string;
      accountUserId?: string;
      reminderAt: number;
      expectedReminderAt?: number | null;
      title?: string;
      body?: string;
      at: number;
    };

function parsePendingNotificationOp(entry: unknown): PendingNotificationOp | null {
  const item = asRecord(entry);
  if (!item) return null;
  const todoId = nonEmptyString(item.todoId);
  const at = typeof item.at === 'number' && Number.isFinite(item.at) ? item.at : null;
  if (!todoId || at === null) return null;

  const opId = nonEmptyString(item.opId);
  const listId = nonEmptyString(item.listId);
  const accountUserId = nonEmptyString(item.accountUserId);
  const expectedReminderAt =
    item.expectedReminderAt === null
      ? null
      : typeof item.expectedReminderAt === 'number' && Number.isFinite(item.expectedReminderAt)
        ? item.expectedReminderAt
        : undefined;
  const common = {
    ...(opId ? { opId } : {}),
    todoId,
    ...(listId ? { listId } : {}),
    ...(accountUserId ? { accountUserId } : {}),
    ...(expectedReminderAt !== undefined ? { expectedReminderAt } : {}),
    at,
  };

  if (item.kind === 'complete' && item.completed === true) {
    const subtaskAction =
      item.subtaskAction === 'complete' || item.subtaskAction === 'promote'
        ? item.subtaskAction
        : undefined;
    return {
      ...common,
      kind: 'complete',
      completed: true,
      ...(subtaskAction ? { subtaskAction } : {}),
    };
  }
  if (
    item.kind === 'snooze' &&
    typeof item.reminderAt === 'number' &&
    Number.isFinite(item.reminderAt)
  ) {
    const title = nonEmptyString(item.title);
    const body = nonEmptyString(item.body);
    return {
      ...common,
      kind: 'snooze',
      reminderAt: item.reminderAt,
      ...(title ? { title } : {}),
      ...(body ? { body } : {}),
    };
  }
  return null;
}

export function extractPendingNotificationOps(raw: unknown): PendingNotificationOp[] {
  if (!Array.isArray(raw)) return [];
  const ops: PendingNotificationOp[] = [];
  for (const entry of raw) {
    const op = parsePendingNotificationOp(entry);
    if (op) ops.push(op);
  }
  return ops;
}

/** Copy for the follow-up notification. */
export function formatSubtaskPromptNotification(
  taskTitle: string | undefined,
  openSubtaskCount?: number,
): { title: string; body: string } {
  const name = taskTitle?.trim();
  const title = name ? `Finish "${name}"?` : 'Finish this task?';
  if (openSubtaskCount === undefined) {
    return { title, body: "We couldn't check its subtasks. Tap to finish it in the app." };
  }
  const count = openSubtaskCount === 1 ? '1 open subtask' : `${openSubtaskCount} open subtasks`;
  return { title, body: `It still has ${count}. Tap to choose whether to complete them too.` };
}

export interface SubtaskPromptNotificationTap {
  notificationId: string;
  todoId: string;
  listId?: string;
  accountUserId?: string;
}

/**
 * Returns the task to ask about when the user tapped the follow-up subtask notification.
 */
export function extractSubtaskPromptNotificationTap(
  rawEvent: unknown,
): SubtaskPromptNotificationTap | null {
  const unwrapped = unwrapNotificationEvent(rawEvent, false);
  if (!unwrapped || isReminderActionIdentifier(unwrapped.actionIdentifier)) return null;
  if (unwrapped.data?.kind !== SUBTASK_PROMPT_NOTIFICATION_KIND) return null;

  const todoId = nonEmptyString(unwrapped.data.todoId);
  if (!todoId) return null;
  const listId = nonEmptyString(unwrapped.data.listId);
  const accountUserId = nonEmptyString(unwrapped.data.accountUserId);
  return {
    notificationId: unwrapped.notificationId,
    todoId,
    ...(listId ? { listId } : {}),
    ...(accountUserId ? { accountUserId } : {}),
  };
}

export interface NotificationTapTarget {
  notificationId: string;
  accountUserId?: string;
  listId?: string;
  todoId?: string;
}

/**
 * Extracts account/list/task navigation metadata from a default notification tap.
 */
export function extractNotificationTapTarget(rawEvent: unknown): NotificationTapTarget | null {
  const unwrapped = unwrapNotificationEvent(rawEvent, false);
  if (!unwrapped || isReminderActionIdentifier(unwrapped.actionIdentifier)) return null;
  const data = unwrapped.data;
  if (
    !data ||
    data.kind === 'ota_update' ||
    data.kind === 'native_update' ||
    data.type === 'sync_list'
  ) {
    return null;
  }

  const accountUserId = nonEmptyString(data.accountUserId);
  const listId = nonEmptyString(data.listId);
  const todoId = nonEmptyString(data.todoId);
  if (!accountUserId && !listId && !todoId) return null;

  return {
    notificationId: unwrapped.notificationId,
    ...(accountUserId ? { accountUserId } : {}),
    ...(listId ? { listId } : {}),
    ...(todoId ? { todoId } : {}),
  };
}
