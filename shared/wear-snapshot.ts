import type { TodoItem } from "./index";
import { getCategoryEmoji } from "./categories";
import {
  formatWidgetReminderLabel,
  stripLeadingCategoryEmoji,
} from "./mobile-ux";
import type { OutboxOp } from "./offline-outbox";
import { applySetCompletedLocal } from "./todo-completed";
import { getLocalEndOfDayMs, type AgendaListEntry } from "./widget-snapshot";

/** Wearable Data Layer path holding the latest compact active/today tasks payload. */
export const WEAR_TODAY_PATH = "/tasks/today";

/** Wearable Data Layer path used by the watch to send task-completion messages to the phone. */
export const WEAR_COMPLETE_PATH = "/tasks/complete";

/** Wearable Data Layer path used by the watch to request a fresh snapshot push from the phone. */
export const WEAR_REFRESH_PATH = "/tasks/refresh";

/** Hard UTF-8 budget for `/tasks/today` JSON, kept safely under the 100 KB Data Layer cap. */
export const WEAR_MAX_PAYLOAD_BYTES = 90_000;

/** Schema version for payloads exchanged between phone and watch. */
export const WEAR_SCHEMA_VERSION = 1;

/** Default maximum number of tasks sent to the watch. */
export const WEAR_MAX_TASKS = 40;

export type WearTaskPriority = "high" | "medium" | "low" | "none";

export interface WearTaskItem {
  id: string;
  listId: string;
  text: string;
  priority: WearTaskPriority;
  recurrence: string;
  reminderAt?: number;
  reminderLabel?: string;
  isOverdue: boolean;
  listTitle: string;
  listEmoji?: string;
  canEdit: boolean;
  hasOpenSubtasks?: boolean;
}

export interface WearTodaySnapshot {
  v: number;
  isLoggedIn: boolean;
  updatedAt: number;
  overdueCount: number;
  todayCount: number;
  totalCount: number;
  truncated?: boolean;
  tasks: WearTaskItem[];
}

export interface WearCompleteMessage {
  todoId: string;
  listId: string;
  completed: boolean;
  at: number;
  opId?: string;
  expectedReminderAt?: number | null;
}

export interface BuildWearTodaySnapshotOptions {
  now?: number;
  maxTasks?: number;
  locale?: string;
  includeSharedLists?: boolean;
  isLoggedIn?: boolean;
}

const WEAR_PRIORITY_RANK: Record<WearTaskPriority, number> = {
  high: 3,
  medium: 2,
  low: 1,
  none: 0,
};

function hasOpenSubtasksForTodo(
  task: TodoItem,
  flatSubtasks: readonly TodoItem[]
): true | undefined {
  const isOpen = (s: TodoItem) => !s.completed;
  return flatSubtasks.some(isOpen) || (task.subtasks ?? []).some(isOpen)
    ? true
    : undefined;
}

function collectListWearTasks(
  entry: AgendaListEntry,
  now: number,
  endOfTodayMs: number,
  includeSharedLists: boolean,
  locale?: string
): Array<{ item: WearTaskItem; createdAt: number }> {
  const list = entry?.list;
  if (!list || list.isArchived) return [];
  if (!includeSharedLists && list.isOwner === false) return [];

  const listEmoji = getCategoryEmoji(list.category);
  const listTitle = stripLeadingCategoryEmoji(list.name, listEmoji) || list.name;
  const canEdit = list.canEdit !== false;
  const allTodos = entry.todos || [];

  const subtasksByParent = new Map<string, TodoItem[]>();
  const topLevel: TodoItem[] = [];
  for (const todo of allTodos) {
    if (todo.parentId) {
      const bucket = subtasksByParent.get(todo.parentId);
      if (bucket) {
        bucket.push(todo);
      } else {
        subtasksByParent.set(todo.parentId, [todo]);
      }
    } else {
      topLevel.push(todo);
    }
  }

  const out: Array<{ item: WearTaskItem; createdAt: number }> = [];
  for (const todo of topLevel) {
    if (todo.completed) continue;
    if (
      typeof todo.reminderAt !== "number" ||
      !Number.isFinite(todo.reminderAt) ||
      todo.reminderAt <= 0 ||
      todo.reminderAt >= endOfTodayMs
    ) {
      continue;
    }

    const subtasks = subtasksByParent.get(todo.id) ?? [];
    const hasOpenSubtasks = hasOpenSubtasksForTodo(todo, subtasks);
    const isOverdue = todo.reminderAt < now;
    const item: WearTaskItem = {
      id: todo.id,
      listId: list.id,
      text: todo.text,
      priority: todo.priority || "none",
      recurrence: todo.recurrence || "none",
      reminderAt: todo.reminderAt,
      reminderLabel: formatWidgetReminderLabel(todo.reminderAt, now, locale),
      isOverdue,
      listTitle,
      ...(listEmoji ? { listEmoji } : {}),
      canEdit,
      ...(hasOpenSubtasks ? { hasOpenSubtasks: true } : {}),
    };

    out.push({
      item,
      createdAt:
        typeof todo.createdAt === "number" && Number.isFinite(todo.createdAt)
          ? todo.createdAt
          : 0,
    });
  }
  return out;
}

/**
 * Builds the compact active/due-today task snapshot pushed to `/tasks/today`.
 * Overdue tasks sort first, followed by earliest reminder time, highest
 * priority, oldest creation time, and task ID.
 */
export function buildWearTodaySnapshot(
  entries: readonly AgendaListEntry[] | null | undefined,
  options?: BuildWearTodaySnapshotOptions
): WearTodaySnapshot {
  const now = options?.now ?? Date.now();
  const maxTasks = options?.maxTasks ?? WEAR_MAX_TASKS;
  const includeSharedLists = options?.includeSharedLists ?? true;

  if (options?.isLoggedIn === false) {
    return {
      v: WEAR_SCHEMA_VERSION,
      isLoggedIn: false,
      updatedAt: now,
      overdueCount: 0,
      todayCount: 0,
      totalCount: 0,
      tasks: [],
    };
  }

  const endOfTodayMs = getLocalEndOfDayMs(now);
  const candidates: Array<{ item: WearTaskItem; createdAt: number }> = [];
  for (const entry of entries || []) {
    candidates.push(
      ...collectListWearTasks(entry, now, endOfTodayMs, includeSharedLists, options?.locale)
    );
  }

  candidates.sort((a, b) => {
    const overdueDiff = (b.item.isOverdue ? 1 : 0) - (a.item.isOverdue ? 1 : 0);
    if (overdueDiff !== 0) return overdueDiff;
    const reminderDiff = (a.item.reminderAt ?? 0) - (b.item.reminderAt ?? 0);
    if (reminderDiff !== 0) return reminderDiff;
    const priorityDiff =
      WEAR_PRIORITY_RANK[b.item.priority] - WEAR_PRIORITY_RANK[a.item.priority];
    if (priorityDiff !== 0) return priorityDiff;
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.item.id.localeCompare(b.item.id);
  });

  let overdueCount = 0;
  let todayCount = 0;
  for (const c of candidates) {
    if (c.item.isOverdue) overdueCount += 1;
    else todayCount += 1;
  }

  const tasks = candidates.slice(0, Math.max(0, maxTasks)).map((c) => c.item);
  const truncated = candidates.length > tasks.length;

  return {
    v: WEAR_SCHEMA_VERSION,
    isLoggedIn: true,
    updatedAt: now,
    overdueCount,
    todayCount,
    totalCount: candidates.length,
    ...(truncated ? { truncated: true } : {}),
    tasks,
  };
}

/** Pure JS UTF-8 byte length calculation (works across Hermes, Node, and browsers). */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Serializes a Wear OS snapshot strictly within `maxBytes` (default 90 KB) so
 * Wearable Data Layer `DataClient` updates never exceed the 100 KB limit.
 */
export function serializeWearTodaySnapshot(
  snapshot: WearTodaySnapshot,
  maxBytes = WEAR_MAX_PAYLOAD_BYTES
): string {
  const full = JSON.stringify(snapshot);
  if (utf8ByteLength(full) <= maxBytes) {
    return full;
  }

  // Binary search the largest task prefix that fits inside the byte budget.
  let low = 0;
  let high = snapshot.tasks.length;
  let best = JSON.stringify({
    ...snapshot,
    truncated: snapshot.tasks.length > 0 || snapshot.truncated ? true : undefined,
    tasks: [],
  });

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate: WearTodaySnapshot = {
      ...snapshot,
      ...(mid < snapshot.tasks.length || snapshot.truncated ? { truncated: true } : {}),
      tasks: snapshot.tasks.slice(0, mid),
    };
    const serialized = JSON.stringify(candidate);
    if (utf8ByteLength(serialized) <= maxBytes) {
      best = serialized;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  if (utf8ByteLength(best) <= maxBytes) {
    return best;
  }

  // Last-resort safeguard if an extreme non-task field exceeded maxBytes.
  return JSON.stringify({
    v: snapshot.v,
    isLoggedIn: snapshot.isLoggedIn,
    updatedAt: snapshot.updatedAt,
    overdueCount: snapshot.overdueCount,
    todayCount: snapshot.todayCount,
    totalCount: snapshot.totalCount,
    truncated: true,
    tasks: [],
  });
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Validates and parses an incoming JSON message received on `/tasks/complete`.
 */
export function parseWearCompleteMessage(raw: unknown): WearCompleteMessage | null {
  let obj: unknown = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return null;
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const rec = obj as Record<string, unknown>;
  const todoId = asNonEmptyString(rec.todoId);
  const listId = asNonEmptyString(rec.listId);
  if (!todoId || !listId) return null;

  const completed = typeof rec.completed === "boolean" ? rec.completed : true;
  const at =
    typeof rec.at === "number" && Number.isFinite(rec.at) && rec.at > 0
      ? rec.at
      : Date.now();
  const opId = asNonEmptyString(rec.opId) ?? undefined;
  const expectedReminderAt =
    (typeof rec.expectedReminderAt === "number" &&
      Number.isFinite(rec.expectedReminderAt)) ||
    rec.expectedReminderAt === null
      ? rec.expectedReminderAt
      : undefined;

  return {
    todoId,
    listId,
    completed,
    at,
    ...(opId ? { opId } : {}),
    ...(expectedReminderAt !== undefined ? { expectedReminderAt } : {}),
  };
}

/**
 * Adapts a validated watch completion message into a canonical `OutboxOp`.
 * Uses `source: "app"` for full compatibility with existing backend schemas.
 */
export function fromWearCompleteMessage(
  msg: WearCompleteMessage,
  accountUserId?: string
): OutboxOp {
  return {
    opId: msg.opId ?? `wear:${msg.listId}:${msg.todoId}:${msg.at}`,
    listId: msg.listId,
    todoId: msg.todoId,
    ...(accountUserId ? { accountUserId } : {}),
    ...(msg.expectedReminderAt !== undefined
      ? { expectedReminderAt: msg.expectedReminderAt }
      : {}),
    kind: "complete",
    at: msg.at,
    payload: {
      completed: msg.completed,
      source: "app",
    },
  };
}

/**
 * Optimistically applies a watch completion message to a cached list of todos.
 */
export function applyWearCompletionLocally(
  todos: TodoItem[] | undefined,
  msg: WearCompleteMessage
): TodoItem[] | undefined {
  if (!todos) return todos;
  let changed = false;
  const next = todos.map((item) => {
    if (item.id === msg.todoId) {
      changed = true;
      return applySetCompletedLocal(item, msg.completed, undefined, msg.at).todo;
    }
    if (item.subtasks?.some((sub) => sub.id === msg.todoId)) {
      changed = true;
      return {
        ...item,
        subtasks: item.subtasks.map((sub) =>
          sub.id === msg.todoId
            ? applySetCompletedLocal(sub, msg.completed, undefined, msg.at).todo
            : sub
        ),
      };
    }
    return item;
  });
  return changed ? next : todos;
}
