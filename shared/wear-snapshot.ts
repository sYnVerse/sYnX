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

interface WearCandidate {
  item: WearTaskItem;
  createdAt: number;
}

interface CollectListWearTasksInput {
  entry: AgendaListEntry;
  now: number;
  endOfTodayMs: number;
  includeSharedLists: boolean;
  locale?: string;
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
  if (flatSubtasks.some(isOpen)) return true;
  return (task.subtasks ?? []).some(isOpen) ? true : undefined;
}

function isValidFinitePositive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isEligibleWearTodo(todo: TodoItem, endOfTodayMs: number): boolean {
  if (todo.completed) return false;
  return isValidFinitePositive(todo.reminderAt) && todo.reminderAt < endOfTodayMs;
}

function partitionTodosByParent(allTodos: readonly TodoItem[]): {
  topLevel: TodoItem[];
  subtasksByParent: Map<string, TodoItem[]>;
} {
  const subtasksByParent = new Map<string, TodoItem[]>();
  const topLevel: TodoItem[] = [];
  for (const todo of allTodos) {
    if (!todo.parentId) {
      topLevel.push(todo);
      continue;
    }
    const bucket = subtasksByParent.get(todo.parentId) ?? [];
    bucket.push(todo);
    subtasksByParent.set(todo.parentId, bucket);
  }
  return { topLevel, subtasksByParent };
}

function toWearCandidate(
  todo: TodoItem,
  meta: {
    listId: string;
    listTitle: string;
    listEmoji?: string;
    canEdit: boolean;
    now: number;
    locale?: string;
  },
  subtasks: readonly TodoItem[]
): WearCandidate {
  const reminderAt = todo.reminderAt as number;
  const hasOpenSubtasks = hasOpenSubtasksForTodo(todo, subtasks);
  const item: WearTaskItem = {
    id: todo.id,
    listId: meta.listId,
    text: todo.text,
    priority: todo.priority || "none",
    recurrence: todo.recurrence || "none",
    reminderAt,
    reminderLabel: formatWidgetReminderLabel(reminderAt, meta.now, meta.locale),
    isOverdue: reminderAt < meta.now,
    listTitle: meta.listTitle,
    ...(meta.listEmoji ? { listEmoji: meta.listEmoji } : {}),
    canEdit: meta.canEdit,
    ...(hasOpenSubtasks ? { hasOpenSubtasks: true } : {}),
  };
  return {
    item,
    createdAt: isValidFinitePositive(todo.createdAt) ? todo.createdAt : 0,
  };
}

function collectListWearTasks(input: CollectListWearTasksInput): WearCandidate[] {
  const list = input.entry?.list;
  if (!list || list.isArchived) return [];
  if (!input.includeSharedLists && list.isOwner === false) return [];

  const listEmoji = getCategoryEmoji(list.category);
  const listTitle = stripLeadingCategoryEmoji(list.name, listEmoji) || list.name;
  const meta = {
    listId: list.id,
    listTitle,
    listEmoji,
    canEdit: list.canEdit !== false,
    now: input.now,
    locale: input.locale,
  };
  const { topLevel, subtasksByParent } = partitionTodosByParent(input.entry.todos || []);
  return topLevel
    .filter((todo) => isEligibleWearTodo(todo, input.endOfTodayMs))
    .map((todo) => toWearCandidate(todo, meta, subtasksByParent.get(todo.id) ?? []));
}

function compareWearCandidates(a: WearCandidate, b: WearCandidate): number {
  const overdueDiff = (b.item.isOverdue ? 1 : 0) - (a.item.isOverdue ? 1 : 0);
  if (overdueDiff !== 0) return overdueDiff;
  const reminderDiff = (a.item.reminderAt ?? 0) - (b.item.reminderAt ?? 0);
  if (reminderDiff !== 0) return reminderDiff;
  const priorityDiff =
    WEAR_PRIORITY_RANK[b.item.priority] - WEAR_PRIORITY_RANK[a.item.priority];
  if (priorityDiff !== 0) return priorityDiff;
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.item.id.localeCompare(b.item.id);
}

function buildSignedOutWearSnapshot(now: number): WearTodaySnapshot {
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

function countOverdueAndToday(candidates: readonly WearCandidate[]): {
  overdueCount: number;
  todayCount: number;
} {
  let overdueCount = 0;
  for (const c of candidates) {
    if (c.item.isOverdue) overdueCount += 1;
  }
  return { overdueCount, todayCount: candidates.length - overdueCount };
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
  if (options?.isLoggedIn === false) {
    return buildSignedOutWearSnapshot(now);
  }

  const maxTasks = Math.max(0, options?.maxTasks ?? WEAR_MAX_TASKS);
  const endOfTodayMs = getLocalEndOfDayMs(now);
  const includeSharedLists = options?.includeSharedLists ?? true;

  const candidates = (entries || []).flatMap((entry) =>
    collectListWearTasks({
      entry,
      now,
      endOfTodayMs,
      includeSharedLists,
      locale: options?.locale,
    })
  );
  candidates.sort(compareWearCandidates);

  const { overdueCount, todayCount } = countOverdueAndToday(candidates);
  const tasks = candidates.slice(0, maxTasks).map((c) => c.item);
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

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function codeUnitUtf8Step(text: string, index: number): { bytes: number; advance: number } {
  const code = text.charCodeAt(index);
  if (code < 0x80) return { bytes: 1, advance: 1 };
  if (code < 0x800) return { bytes: 2, advance: 1 };
  const isHighSurrogate = code >= 0xd800 && code <= 0xdbff;
  const hasPair = isHighSurrogate && index + 1 < text.length && isLowSurrogate(text.charCodeAt(index + 1));
  return hasPair ? { bytes: 4, advance: 2 } : { bytes: 3, advance: 1 };
}

/** Pure JS UTF-8 byte length calculation (works across Hermes, Node, and browsers). */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  let i = 0;
  while (i < text.length) {
    const step = codeUnitUtf8Step(text, i);
    bytes += step.bytes;
    i += step.advance;
  }
  return bytes;
}

function emptyTruncatedSnapshot(snapshot: WearTodaySnapshot): string {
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

function serializePrefix(snapshot: WearTodaySnapshot, count: number): string {
  const isTruncated = count < snapshot.tasks.length || Boolean(snapshot.truncated);
  return JSON.stringify({
    ...snapshot,
    ...(isTruncated ? { truncated: true } : {}),
    tasks: snapshot.tasks.slice(0, count),
  });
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
  if (utf8ByteLength(full) <= maxBytes) return full;

  let low = 0;
  let high = snapshot.tasks.length;
  let best = emptyTruncatedSnapshot(snapshot);

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const serialized = serializePrefix(snapshot, mid);
    if (utf8ByteLength(serialized) <= maxBytes) {
      best = serialized;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return utf8ByteLength(best) <= maxBytes ? best : emptyTruncatedSnapshot(snapshot);
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseJsonRecord(raw: unknown): Record<string, unknown> | null {
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

function parseOptionalReminderAt(value: unknown): number | null | undefined {
  if (value === null) return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return undefined;
}

/**
 * Validates and parses an incoming JSON message received on `/tasks/complete`.
 */
export function parseWearCompleteMessage(raw: unknown): WearCompleteMessage | null {
  const rec = parseJsonRecord(raw);
  if (!rec) return null;

  const todoId = asNonEmptyString(rec.todoId);
  const listId = asNonEmptyString(rec.listId);
  if (!todoId || !listId) return null;

  const opId = asNonEmptyString(rec.opId) ?? undefined;
  const expectedReminderAt = parseOptionalReminderAt(rec.expectedReminderAt);

  return {
    todoId,
    listId,
    completed: typeof rec.completed === "boolean" ? rec.completed : true,
    at: isValidFinitePositive(rec.at) ? rec.at : Date.now(),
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

function patchSubtasksForWear(
  subtasks: TodoItem[],
  msg: WearCompleteMessage
): { changed: boolean; next: TodoItem[] } {
  let changed = false;
  const next = subtasks.map((sub) => {
    if (sub.id !== msg.todoId) return sub;
    changed = true;
    return applySetCompletedLocal(sub, msg.completed, undefined, msg.at).todo;
  });
  return { changed, next };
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
    if (!item.subtasks?.length) return item;
    const subResult = patchSubtasksForWear(item.subtasks, msg);
    if (!subResult.changed) return item;
    changed = true;
    return { ...item, subtasks: subResult.next };
  });
  return changed ? next : todos;
}
