import { TodoItem, TodoList, type RecurrencePattern } from "./index";
import {
  formatWidgetReminderLabel,
  listOwnershipLabel,
  stripLeadingCategoryEmoji,
} from "./mobile-ux";
import { applySetCompletedLocal } from "./todo-completed";
import { DEFAULT_TASK_SORT_MODE, sortTasks, type TaskSortMode } from "./task-sort";
import { countTaskProgress } from "./task-progress";
import { getCategoryEmoji } from "./categories";

/** How long checked-off tasks remain in place on a list widget with an Undo control (~10s). */
export const WIDGET_UNDO_WINDOW_MS = 10_000;
/** Minimum gap between two accepted complete taps on the same widget (~800ms). */
export const WIDGET_DOUBLE_TAP_GUARD_MS = 800;

export interface WidgetTaskItem {
  id: string;
  text: string;
  completed: boolean;
  priority: "high" | "medium" | "low" | "none";
  recurrence: RecurrencePattern;
  recurrenceAnchorAt?: number;
  reminderAt?: number;
  reminderLabel?: string;
  isOverdue?: boolean;
  isRunning?: boolean;
  subtaskProgress?: string;
  /**
   * True when the task has open subtasks. The widget's checkbox then opens the
   * app to ask what to do with them instead of checking the task off directly.
   */
  hasOpenSubtasks?: boolean;
  /** Set while checked off on the widget and held in place for the undo window. */
  pendingCompletedAt?: number;
  /** Cross-list metadata used by AgendaWidget for deep links, badges, and replay. */
  listId?: string;
  listTitle?: string;
  listEmoji?: string;
  canEdit?: boolean;
}

export interface WidgetPendingOp {
  todoId: string;
  listId: string;
  completed: boolean;
  at: number;
  opId?: string;
  expectedReminderAt?: number | null;
}

export interface ListWidgetSnapshot {
  listId: string;
  listTitle: string;
  categoryEmoji: string;
  canEdit: boolean;
  isOwner: boolean;
  ownershipLabel: string;
  tasks: WidgetTaskItem[];
  doneCount: number;
  totalCount: number;
  pendingOps: WidgetPendingOp[];
  isLoggedIn: boolean;
  lastUpdated: number;
  /** Epoch ms of the last accepted complete tap on this widget (800ms double-tap guard). */
  lastTapAt?: number;
}

export interface ProgressWidgetSnapshot {
  listId: string;
  listTitle: string;
  canEdit: boolean;
  doneCount: number;
  totalCount: number;
  progressPercent: number;
  nextTaskText?: string;
  isLoggedIn: boolean;
  lastUpdated: number;
}

export interface AgendaWidgetSnapshot {
  tasks: WidgetTaskItem[];
  overdueCount: number;
  todayCount: number;
  totalCount: number;
  pendingOps: WidgetPendingOp[];
  isLoggedIn: boolean;
  includeSharedLists: boolean;
  lastUpdated: number;
  /** Epoch ms of the last accepted complete tap on this widget (800ms double-tap guard). */
  lastTapAt?: number;
}

export interface AgendaListEntry {
  list: TodoList;
  todos: TodoItem[];
}

export interface BuildAgendaSnapshotOptions {
  maxTasks?: number;
  now?: number;
  locale?: string;
  includeSharedLists?: boolean;
  isLoggedIn?: boolean;
}

export interface BuildSnapshotOptions {
  maxTasks?: number;
  now?: number;
  /**
   * How to order the list's open tasks, so the widget matches the app's list.
   * The caller resolves it (the list's own sort, else the app-wide setting).
   * Defaults to the app default, Reminder Time.
   */
  sortMode?: TaskSortMode;
  /**
   * Optional locale for formatting dates and times (e.g. "en-US").
   */
  locale?: string;
}

/**
 * Builds standard snapshot props for CurrentListWidget or PinnedListWidget.
 */
export function buildListWidgetSnapshot(
  listMeta: TodoList | null | undefined,
  todos: TodoItem[] | null | undefined,
  options?: BuildSnapshotOptions
): ListWidgetSnapshot {
  const now = options?.now ?? Date.now();
  const maxTasks = options?.maxTasks ?? 20;

  if (!listMeta) {
    return {
      listId: "",
      listTitle: "sYnX",
      categoryEmoji: "📋",
      canEdit: false,
      isOwner: false,
      ownershipLabel: "",
      tasks: [],
      doneCount: 0,
      totalCount: 0,
      pendingOps: [],
      isLoggedIn: false,
      lastUpdated: now,
    };
  }

  const allTodos = todos || [];
  const topLevelTasks: TodoItem[] = [];
  const subtasksByParent: Record<string, TodoItem[]> = {};

  let totalCount = 0;
  let doneCount = 0;

  for (const t of allTodos) {
    totalCount++;
    if (t.completed) {
      doneCount++;
    }
    if (t.parentId) {
      if (!subtasksByParent[t.parentId]) {
        subtasksByParent[t.parentId] = [];
      }
      subtasksByParent[t.parentId].push(t);
    } else {
      topLevelTasks.push(t);
    }
  }

  // Same order as the app's list for this sort.
  const openTopLevel = sortTasks(
    topLevelTasks.filter((t) => !t.completed),
    options?.sortMode ?? DEFAULT_TASK_SORT_MODE
  );

  const widgetTasks: WidgetTaskItem[] = openTopLevel.slice(0, maxTasks).map((t) => {
    const subtasks = subtasksByParent[t.id] || [];
    const doneSub = subtasks.filter((s) => s.completed).length;
    const subtaskProgress = subtasks.length > 0 ? `${doneSub}/${subtasks.length}` : undefined;
    const isOverdue = Boolean(t.reminderAt && t.reminderAt < now);
    const reminderLabel = t.reminderAt
      ? formatWidgetReminderLabel(t.reminderAt, now, options?.locale)
      : undefined;

    return {
      id: t.id,
      text: t.text,
      completed: false,
      priority: t.priority || "none",
      recurrence: t.recurrence || "none",
      ...(t.recurrenceAnchorAt != null ? { recurrenceAnchorAt: t.recurrenceAnchorAt } : {}),
      reminderAt: t.reminderAt,
      reminderLabel,
      isOverdue,
      isRunning: t.startedAt ? true : undefined,
      subtaskProgress,
      hasOpenSubtasks: hasOpenWidgetSubtasks(t, subtasks),
    };
  });

  const isOwner = listMeta.isOwner !== false;
  const ownership = listOwnershipLabel(isOwner, listMeta.owner?.displayName);

  return {
    listId: listMeta.id,
    // The widget header shows the emoji itself, so drop it from the name to avoid "📋 📋 Various".
    listTitle: stripLeadingCategoryEmoji(listMeta.name, getCategoryEmoji(listMeta.category)) || listMeta.name,
    categoryEmoji: getCategoryEmoji(listMeta.category),
    canEdit: listMeta.canEdit !== false,
    isOwner,
    ownershipLabel: ownership,
    tasks: widgetTasks,
    doneCount,
    totalCount,
    pendingOps: [],
    isLoggedIn: true,
    lastUpdated: now,
  };
}

/** Open (not done, including pending-delete) subtasks from the flat list or nested on the task. */
function hasOpenWidgetSubtasks(task: TodoItem, flatSubtasks: readonly TodoItem[]): true | undefined {
  const isOpen = (s: TodoItem) => !s.completed;
  return flatSubtasks.some(isOpen) || (task.subtasks ?? []).some(isOpen) ? true : undefined;
}

/**
 * Builds snapshot for Up Next reminders view (filters to tasks with future or overdue reminders).
 */
export function buildUpNextWidgetSnapshot(
  listMeta: TodoList | null | undefined,
  todos: TodoItem[] | null | undefined,
  options?: BuildSnapshotOptions
): ListWidgetSnapshot {
  const now = options?.now ?? Date.now();
  const maxTasks = options?.maxTasks ?? 20;

  const base = buildListWidgetSnapshot(listMeta, todos, options);
  if (!base.isLoggedIn) return base;

  // Filter tasks to those with reminders, sorted chronologically
  const reminderTasks = (todos || [])
    .filter((t) => !t.completed && t.reminderAt != null)
    .sort((a, b) => (a.reminderAt || 0) - (b.reminderAt || 0))
    .slice(0, maxTasks)
    .map((t) => {
      const isOverdue = Boolean(t.reminderAt && t.reminderAt < now);
      return {
        id: t.id,
        text: t.text,
        completed: false,
        priority: t.priority || "none",
        recurrence: t.recurrence || "none",
        ...(t.recurrenceAnchorAt != null ? { recurrenceAnchorAt: t.recurrenceAnchorAt } : {}),
        reminderAt: t.reminderAt,
        reminderLabel: t.reminderAt
          ? formatWidgetReminderLabel(t.reminderAt, now, options?.locale)
          : undefined,
        isOverdue,
        isRunning: t.startedAt ? true : undefined,
        hasOpenSubtasks: hasOpenWidgetSubtasks(
          t,
          (todos || []).filter((s) => s.parentId === t.id)
        ),
      };
    });

  return {
    ...base,
    listTitle: `${base.listTitle} — Up Next`,
    categoryEmoji: "⏰",
    tasks: reminderTasks,
  };
}

/**
 * Builds snapshot for ListProgressWidget (progress ring + next task).
 */
export function buildProgressWidgetSnapshot(
  listMeta: TodoList | null | undefined,
  todos: TodoItem[] | null | undefined,
  options?: { now?: number; sortMode?: TaskSortMode }
): ProgressWidgetSnapshot {
  const now = options?.now ?? Date.now();

  if (!listMeta) {
    return {
      listId: "",
      listTitle: "sYnX",
      canEdit: false,
      doneCount: 0,
      totalCount: 0,
      progressPercent: 0,
      isLoggedIn: false,
      lastUpdated: now,
    };
  }

  const allTodos = todos || [];
  const {
    done: doneCount,
    total: totalCount,
    percent: progressPercent,
  } = countTaskProgress(allTodos);

  // The next task is the first open task in the list's order, the one the app shows on top.
  const openTasks = sortTasks(
    allTodos.filter((t) => !t.completed && !t.parentId),
    options?.sortMode ?? DEFAULT_TASK_SORT_MODE
  );

  const nextTaskText = openTasks.length > 0 ? openTasks[0].text : undefined;

  return {
    listId: listMeta.id,
    listTitle: listMeta.name,
    canEdit: listMeta.canEdit !== false,
    doneCount,
    totalCount,
    progressPercent,
    nextTaskText,
    isLoggedIn: true,
    lastUpdated: now,
  };
}

const AGENDA_PRIORITY_RANK: Record<WidgetTaskItem["priority"], number> = {
  high: 3,
  medium: 2,
  low: 1,
  none: 0,
};

/**
 * Returns the local end-of-day (exclusive) epoch ms for the calendar day containing `now`.
 * Matches CalendarScreen's local year/month/day boundary.
 */
export function getLocalEndOfDayMs(now: number): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0).getTime();
}

/**
 * Builds snapshot for AgendaWidget (overdue and due-today incomplete tasks across active lists).
 */
export function buildAgendaWidgetSnapshot(
  entries: readonly AgendaListEntry[] | null | undefined,
  options?: BuildAgendaSnapshotOptions
): AgendaWidgetSnapshot {
  const now = options?.now ?? Date.now();
  const maxTasks = options?.maxTasks ?? 20;
  const includeSharedLists = options?.includeSharedLists ?? true;

  if (options?.isLoggedIn === false) {
    return {
      tasks: [],
      overdueCount: 0,
      todayCount: 0,
      totalCount: 0,
      pendingOps: [],
      isLoggedIn: false,
      includeSharedLists,
      lastUpdated: now,
    };
  }

  const endOfTodayMs = getLocalEndOfDayMs(now);
  const candidates: Array<{
    item: WidgetTaskItem;
    createdAt: number;
  }> = [];

  for (const entry of entries || []) {
    const list = entry?.list;
    if (!list || list.isArchived) continue;
    const isOwner = list.isOwner !== false;
    if (!includeSharedLists && !isOwner) continue;

    const listEmoji = getCategoryEmoji(list.category);
    const listTitle =
      stripLeadingCategoryEmoji(list.name, listEmoji) || list.name;
    const canEdit = list.canEdit !== false;

    const allTodos = entry.todos || [];
    const topLevelTasks: TodoItem[] = [];
    const subtasksByParent: Record<string, TodoItem[]> = {};

    for (const t of allTodos) {
      if (t.parentId) {
        if (!subtasksByParent[t.parentId]) {
          subtasksByParent[t.parentId] = [];
        }
        subtasksByParent[t.parentId].push(t);
      } else {
        topLevelTasks.push(t);
      }
    }

    for (const t of topLevelTasks) {
      if (t.completed) continue;
      if (typeof t.reminderAt !== "number" || !Number.isFinite(t.reminderAt) || t.reminderAt <= 0) {
        continue;
      }
      if (t.reminderAt >= endOfTodayMs) continue;

      const subtasks = subtasksByParent[t.id] || [];
      const doneSub = subtasks.filter((s) => s.completed).length;
      const subtaskProgress = subtasks.length > 0 ? `${doneSub}/${subtasks.length}` : undefined;
      const isOverdue = t.reminderAt < now;

      candidates.push({
        createdAt: typeof t.createdAt === "number" && Number.isFinite(t.createdAt) ? t.createdAt : 0,
        item: {
          id: t.id,
          text: t.text,
          completed: false,
          priority: t.priority || "none",
          recurrence: t.recurrence || "none",
          ...(t.recurrenceAnchorAt != null ? { recurrenceAnchorAt: t.recurrenceAnchorAt } : {}),
          reminderAt: t.reminderAt,
          reminderLabel: formatWidgetReminderLabel(t.reminderAt, now, options?.locale),
          isOverdue,
          isRunning: t.startedAt ? true : undefined,
          subtaskProgress,
          hasOpenSubtasks: hasOpenWidgetSubtasks(t, subtasks),
          listId: list.id,
          listTitle,
          listEmoji,
          canEdit,
        },
      });
    }
  }

  candidates.sort((a, b) => {
    const overdueA = a.item.isOverdue ? 1 : 0;
    const overdueB = b.item.isOverdue ? 1 : 0;
    if (overdueA !== overdueB) return overdueB - overdueA;

    const timeA = a.item.reminderAt ?? 0;
    const timeB = b.item.reminderAt ?? 0;
    if (timeA !== timeB) return timeA - timeB;

    const prioDiff = AGENDA_PRIORITY_RANK[b.item.priority] - AGENDA_PRIORITY_RANK[a.item.priority];
    if (prioDiff !== 0) return prioDiff;

    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.item.id.localeCompare(b.item.id);
  });

  let overdueCount = 0;
  let todayCount = 0;
  for (const c of candidates) {
    if (c.item.isOverdue) {
      overdueCount++;
    } else {
      todayCount++;
    }
  }

  return {
    tasks: candidates.slice(0, maxTasks).map((c) => c.item),
    overdueCount,
    todayCount,
    totalCount: candidates.length,
    pendingOps: [],
    isLoggedIn: true,
    includeSharedLists,
    lastUpdated: now,
  };
}

/**
 * Safely extracts validated pendingOps from raw widget props.
 */
export function extractPendingWidgetOps(rawProps: { pendingOps?: unknown } | Record<string, unknown> | null | undefined): WidgetPendingOp[] {
  if (!rawProps || !Array.isArray(rawProps.pendingOps)) {
    return [];
  }
  const ops: WidgetPendingOp[] = [];
  for (const rawItem of rawProps.pendingOps) {
    const item = rawItem as Record<string, unknown> | null | undefined;
    if (
      item &&
      typeof item.todoId === "string" &&
      typeof item.listId === "string" &&
      typeof item.completed === "boolean" &&
      typeof item.at === "number"
    ) {
      const op: WidgetPendingOp = {
        todoId: item.todoId,
        listId: item.listId,
        completed: item.completed,
        at: item.at,
      };
      if (typeof item.opId === "string" && item.opId.trim().length > 0) {
        op.opId = item.opId;
      }
      if (
        (typeof item.expectedReminderAt === "number" && Number.isFinite(item.expectedReminderAt)) ||
        item.expectedReminderAt === null
      ) {
        op.expectedReminderAt = item.expectedReminderAt;
      }
      ops.push(op);
    }
  }
  return ops;
}

/**
 * Prefer the explicit pendingOps queue. If that queue is missing/empty after a
 * process death or prefs round-trip, rebuild complete ops from tasks that still
 * carry `pendingCompletedAt` so cold-start drain can finish the check-off.
 */
export function extractReplayableWidgetOps(
  rawProps:
    | { pendingOps?: unknown; listId?: unknown; tasks?: unknown }
    | Record<string, unknown>
    | null
    | undefined
): WidgetPendingOp[] {
  const queued = extractPendingWidgetOps(rawProps);
  const ops = [...queued];
  if (!rawProps || !Array.isArray(rawProps.tasks)) {
    return ops;
  }
  const fallbackListId =
    typeof rawProps.listId === "string" && rawProps.listId.trim().length > 0
      ? rawProps.listId
      : null;
  const seenIds = new Set(queued.map((op) => op.todoId));
  for (const rawTask of rawProps.tasks) {
    const task = rawTask as WidgetTaskItem | null | undefined;
    const taskListId =
      task && typeof task.listId === "string" && task.listId.trim().length > 0
        ? task.listId
        : fallbackListId;
    if (
      task &&
      taskListId &&
      typeof task.id === "string" &&
      !seenIds.has(task.id) &&
      typeof task.pendingCompletedAt === "number" &&
      Number.isFinite(task.pendingCompletedAt)
    ) {
      seenIds.add(task.id);
      ops.push({
        todoId: task.id,
        listId: taskListId,
        completed: true,
        at: task.pendingCompletedAt,
        ...(typeof task.reminderAt === "number" && Number.isFinite(task.reminderAt)
          ? { expectedReminderAt: task.reminderAt }
          : {}),
      });
    }
  }
  return ops;
}

/**
 * Deduplicates pending ops by todoId, preserving the latest action.
 */
export function reconcileWidgetPendingOps(ops: WidgetPendingOp[]): WidgetPendingOp[] {
  if (!ops.length) return [];
  const sorted = [...ops].sort((a, b) => a.at - b.at);
  const byId = new Map<string, WidgetPendingOp>();
  for (const op of sorted) {
    byId.set(op.todoId, op);
  }
  return Array.from(byId.values());
}

/**
 * Pure function to apply a task checkoff inside widget interaction.
 */
export function applyWidgetTaskCompletion(
  tasks: WidgetTaskItem[],
  todoId: string,
  now?: number,
  locale?: string
): { updatedTasks: WidgetTaskItem[]; completedTask: WidgetTaskItem | null } {
  let found: WidgetTaskItem | null = null;
  const nextTasks: WidgetTaskItem[] = [];

  for (const t of tasks) {
    if (t.id === todoId) {
      found = t;
      const res = applySetCompletedLocal(t, true, undefined, now);
      if (!res.rescheduled) {
        // Normal completion: removed from open tasks in widget
        continue;
      }
      // Recurring task: reminder was advanced, keep in list with new reminderAt
      const nextAnchor = res.todo.recurrenceAnchorAt ?? t.recurrenceAnchorAt;
      nextTasks.push({
        ...t,
        reminderAt: res.todo.reminderAt,
        ...(nextAnchor != null ? { recurrenceAnchorAt: nextAnchor } : {}),
        reminderLabel: res.todo.reminderAt
          ? formatWidgetReminderLabel(res.todo.reminderAt, now, locale)
          : undefined,
        isRunning: undefined,
      });
    } else {
      nextTasks.push(t);
    }
  }

  return { updatedTasks: nextTasks, completedTask: found };
}

/**
 * Prepares snapshot props for the native widget bridge.
 *
 * Expo's Android bridge can't convert `undefined`. It rejects the whole
 * `updateSnapshot` call ("Value is undefined, expected an Object"), and the
 * widget never gets data. This drops undefined fields, removes undefined array
 * items, and turns non-finite numbers into null, recursing through nested
 * objects and arrays. Every `updateSnapshot` call should go through this.
 */
export function toNativeWidgetProps<T>(value: T): T {
  return sanitizeWidgetValue(value) as T;
}

function sanitizeWidgetValue(value: unknown): unknown {
  if (value === undefined || typeof value === "function") return undefined;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value
      .map(sanitizeWidgetValue)
      .filter((item) => item !== undefined);
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const clean = sanitizeWidgetValue(entry);
    if (clean !== undefined) out[key] = clean;
  }
  return out;
}

/** Result of replaying one queued widget checkoff against the API. */
export type WidgetReplayOutcome =
  | { op: WidgetPendingOp; status: "applied"; todo?: TodoItem }
  | { op: WidgetPendingOp; status: "open_subtasks"; openSubtaskCount?: number }
  | { op: WidgetPendingOp; status: "rejected" }
  | { op: WidgetPendingOp; status: "retry" };

/**
 * Classifies a failed replay. HTTP 409 `open_subtasks` requires user input in-app;
 * other client errors outside 401/408/426/429 (for example the task was deleted,
 * or edit access was removed) can never succeed, so they are dropped. Everything
 * else stays queued and is retried on the next drain.
 */
export function classifyWidgetReplayError(
  status: number | undefined | null,
  errorCode?: string | null
): "open_subtasks" | "rejected" | "retry" {
  if (status === 409 && errorCode === "open_subtasks") return "open_subtasks";
  if (typeof status !== "number") return "retry";
  if (status === 401 || status === 408 || status === 426 || status === 429) return "retry";
  return status >= 400 && status < 500 ? "rejected" : "retry";
}

function sameWidgetOp(a: WidgetPendingOp, b: WidgetPendingOp): boolean {
  return (
    a.todoId === b.todoId &&
    a.listId === b.listId &&
    a.completed === b.completed &&
    a.at === b.at &&
    (a.opId ?? undefined) === (b.opId ?? undefined) &&
    (a.expectedReminderAt === undefined ||
      b.expectedReminderAt === undefined ||
      a.expectedReminderAt === b.expectedReminderAt)
  );
}

/**
 * Removes the ops that were handled (applied or permanently rejected) from a
 * widget's queue, keeping anything queued while the replay was running and
 * anything that still needs a retry.
 */
export function removeHandledWidgetOps(
  pendingOps: WidgetPendingOp[],
  handled: WidgetPendingOp[]
): WidgetPendingOp[] {
  if (!handled.length) return pendingOps;
  return pendingOps.filter((op) => !handled.some((h) => sameWidgetOp(op, h)));
}

export interface MergePendingOpsOptions {
  /**
   * Currently displayed widget snapshot, used to keep recently checked rows in place,
   * preserve row order while check-offs are pending, and retain `lastTapAt`.
   */
  previousSnapshot?: Partial<ListWidgetSnapshot> | null;
  /** Current wall-clock timestamp (ms). Defaults to `Date.now()`. */
  now?: number;
  /**
   * How long recently checked tasks remain in place with Undo.
   * Defaults to `WIDGET_UNDO_WINDOW_MS` (10s). Pass `0` to flush immediately (e.g. when opening the app).
   */
  undoWindowMs?: number;
}

function omitPendingCompletedAt(task: WidgetTaskItem): WidgetTaskItem {
  if (!("pendingCompletedAt" in task)) return task;
  const clean = { ...task };
  delete clean.pendingCompletedAt;
  return clean;
}

/**
 * Carries a widget's still-queued checkoffs and in-place undo rows into a freshly
 * built snapshot.
 *
 * Rebuilding a widget from server or cache data must not erase taps that have
 * not reached the server yet, nor jump rows out from under the user's finger
 * during the ~10-second undo window.
 */
export function mergePendingOpsIntoSnapshot(
  snapshot: ListWidgetSnapshot,
  pendingOps: WidgetPendingOp[],
  options?: MergePendingOpsOptions
): ListWidgetSnapshot {
  if (!snapshot.isLoggedIn || !snapshot.listId) {
    return { ...snapshot, pendingOps: [] };
  }

  const now = options?.now ?? Date.now();
  const undoWindowMs = options?.undoWindowMs ?? WIDGET_UNDO_WINDOW_MS;
  const prevSnap =
    options?.previousSnapshot && options.previousSnapshot.listId === snapshot.listId
      ? options.previousSnapshot
      : null;
  const prevTasks: WidgetTaskItem[] = Array.isArray(prevSnap?.tasks) ? prevSnap.tasks : [];

  const latest = new Map<string, WidgetPendingOp>();
  for (const op of reconcileWidgetPendingOps(pendingOps)) {
    if (op.listId === snapshot.listId) latest.set(op.todoId, op);
  }

  const pendingCompleteAtById = new Map<string, number>();
  for (const [todoId, op] of latest) {
    if (op.completed) {
      pendingCompleteAtById.set(todoId, op.at);
    }
  }
  for (const prevTask of prevTasks) {
    if (typeof prevTask.pendingCompletedAt === "number") {
      const op = latest.get(prevTask.id);
      if (op && !op.completed) continue;
      const existing = pendingCompleteAtById.get(prevTask.id);
      pendingCompleteAtById.set(
        prevTask.id,
        existing !== undefined ? Math.max(existing, prevTask.pendingCompletedAt) : prevTask.pendingCompletedAt
      );
    }
  }

  let latestPendingCompleteAt: number | null = null;
  for (const at of pendingCompleteAtById.values()) {
    if (latestPendingCompleteAt === null || at > latestPendingCompleteAt) {
      latestPendingCompleteAt = at;
    }
  }

  const insideUndoWindow =
    undoWindowMs > 0 &&
    latestPendingCompleteAt !== null &&
    latestPendingCompleteAt + undoWindowMs > now;

  const freshById = new Map<string, WidgetTaskItem>();
  for (const t of snapshot.tasks) {
    freshById.set(t.id, t);
  }
  const prevById = new Map<string, WidgetTaskItem>();
  for (const t of prevTasks) {
    prevById.set(t.id, t);
  }

  let doneCount = snapshot.doneCount;
  for (const task of snapshot.tasks) {
    const op = latest.get(task.id);
    if (op?.completed && !isRecurringWidgetTask(task)) {
      doneCount += 1;
    }
  }
  for (const [todoId, op] of latest) {
    if (!op.completed && !freshById.has(todoId)) {
      const prev = prevById.get(todoId);
      if (prev && !isRecurringWidgetTask(prev)) {
        doneCount = Math.max(0, doneCount - 1);
      }
    }
  }

  const hasUnreplayedComplete = Array.from(latest.values()).some((o) => o.completed);
  const preserveOrder = prevTasks.length > 0 && (insideUndoWindow || hasUnreplayedComplete);

  const materializeTask = (id: string): WidgetTaskItem | null => {
    const fresh = freshById.get(id);
    const prev = prevById.get(id);
    const op = latest.get(id);
    const pendingAt = pendingCompleteAtById.get(id);

    if (op && !op.completed) {
      const base = fresh ?? prev;
      if (!base) return null;
      return omitPendingCompletedAt({ ...base, completed: false });
    }

    if (pendingAt !== undefined) {
      if (insideUndoWindow) {
        const base = prev ?? fresh;
        if (!base) return null;
        return { ...base, completed: true, pendingCompletedAt: pendingAt };
      }
      if (op?.completed) {
        return null;
      }
      return fresh ? omitPendingCompletedAt({ ...fresh, completed: false }) : null;
    }

    return fresh ? omitPendingCompletedAt(fresh) : null;
  };

  const mergedTasks: WidgetTaskItem[] = [];
  const seenIds = new Set<string>();
  const maxRows = 20;

  if (preserveOrder) {
    for (const prev of prevTasks) {
      const item = materializeTask(prev.id);
      if (item) {
        mergedTasks.push(item);
        seenIds.add(prev.id);
      }
    }
    for (const fresh of snapshot.tasks) {
      if (seenIds.has(fresh.id) || mergedTasks.length >= maxRows) continue;
      const item = materializeTask(fresh.id);
      if (item) {
        mergedTasks.push(item);
        seenIds.add(fresh.id);
      }
    }
  } else {
    for (const fresh of snapshot.tasks) {
      const item = materializeTask(fresh.id);
      if (item) {
        mergedTasks.push(item);
        seenIds.add(fresh.id);
      }
    }
    for (const [todoId, op] of latest) {
      if (seenIds.has(todoId) || op.completed || mergedTasks.length >= maxRows) continue;
      const item = materializeTask(todoId);
      if (item) {
        mergedTasks.push(item);
        seenIds.add(todoId);
      }
    }
  }

  const lastTapAt =
    typeof prevSnap?.lastTapAt === "number" && prevSnap.lastTapAt > 0
      ? prevSnap.lastTapAt
      : undefined;

  return {
    ...snapshot,
    ...(lastTapAt !== undefined ? { lastTapAt } : {}),
    tasks: mergedTasks,
    doneCount: Math.min(Math.max(0, doneCount), snapshot.totalCount),
    pendingOps: [...pendingOps],
  };
}

export interface MergeAgendaPendingOpsOptions {
  previousSnapshot?: Partial<AgendaWidgetSnapshot> | null;
  now?: number;
  undoWindowMs?: number;
}

/**
 * Carries the Agenda widget's still-queued checkoffs and in-place undo rows
 * into a freshly built cross-list snapshot.
 */
export function mergePendingOpsIntoAgendaSnapshot(
  snapshot: AgendaWidgetSnapshot,
  pendingOps: WidgetPendingOp[],
  options?: MergeAgendaPendingOpsOptions
): AgendaWidgetSnapshot {
  if (!snapshot.isLoggedIn) {
    return { ...snapshot, pendingOps: [] };
  }

  const now = options?.now ?? Date.now();
  const undoWindowMs = options?.undoWindowMs ?? WIDGET_UNDO_WINDOW_MS;
  const prevSnap = options?.previousSnapshot ?? null;
  const prevTasks: WidgetTaskItem[] = Array.isArray(prevSnap?.tasks) ? prevSnap.tasks : [];

  const latest = new Map<string, WidgetPendingOp>();
  for (const op of reconcileWidgetPendingOps(pendingOps)) {
    latest.set(op.todoId, op);
  }

  const pendingCompleteAtById = new Map<string, number>();
  for (const [todoId, op] of latest) {
    if (op.completed) {
      pendingCompleteAtById.set(todoId, op.at);
    }
  }
  for (const prevTask of prevTasks) {
    if (typeof prevTask.pendingCompletedAt === "number") {
      const op = latest.get(prevTask.id);
      if (op && !op.completed) continue;
      const existing = pendingCompleteAtById.get(prevTask.id);
      pendingCompleteAtById.set(
        prevTask.id,
        existing !== undefined ? Math.max(existing, prevTask.pendingCompletedAt) : prevTask.pendingCompletedAt
      );
    }
  }

  let latestPendingCompleteAt: number | null = null;
  for (const at of pendingCompleteAtById.values()) {
    if (latestPendingCompleteAt === null || at > latestPendingCompleteAt) {
      latestPendingCompleteAt = at;
    }
  }

  const insideUndoWindow =
    undoWindowMs > 0 &&
    latestPendingCompleteAt !== null &&
    latestPendingCompleteAt + undoWindowMs > now;

  const freshById = new Map<string, WidgetTaskItem>();
  for (const t of snapshot.tasks) {
    freshById.set(t.id, t);
  }
  const prevById = new Map<string, WidgetTaskItem>();
  for (const t of prevTasks) {
    prevById.set(t.id, t);
  }

  const hasUnreplayedComplete = Array.from(latest.values()).some((o) => o.completed);
  const preserveOrder = prevTasks.length > 0 && (insideUndoWindow || hasUnreplayedComplete);

  const materializeTask = (id: string): WidgetTaskItem | null => {
    const fresh = freshById.get(id);
    const prev = prevById.get(id);
    const op = latest.get(id);
    const pendingAt = pendingCompleteAtById.get(id);

    if (op && !op.completed) {
      const base = fresh ?? prev;
      if (!base) return null;
      return omitPendingCompletedAt({ ...base, completed: false });
    }

    if (pendingAt !== undefined) {
      if (insideUndoWindow) {
        const base = prev ?? fresh;
        if (!base) return null;
        return { ...base, completed: true, pendingCompletedAt: pendingAt };
      }
      if (op?.completed) {
        return null;
      }
      return fresh ? omitPendingCompletedAt({ ...fresh, completed: false }) : null;
    }

    return fresh ? omitPendingCompletedAt(fresh) : null;
  };

  const mergedTasks: WidgetTaskItem[] = [];
  const seenIds = new Set<string>();
  const maxRows = 20;

  if (preserveOrder) {
    for (const prev of prevTasks) {
      const item = materializeTask(prev.id);
      if (item) {
        mergedTasks.push(item);
        seenIds.add(prev.id);
      }
    }
    for (const fresh of snapshot.tasks) {
      if (seenIds.has(fresh.id) || mergedTasks.length >= maxRows) continue;
      const item = materializeTask(fresh.id);
      if (item) {
        mergedTasks.push(item);
        seenIds.add(fresh.id);
      }
    }
  } else {
    for (const fresh of snapshot.tasks) {
      const item = materializeTask(fresh.id);
      if (item) {
        mergedTasks.push(item);
        seenIds.add(fresh.id);
      }
    }
    for (const [todoId, op] of latest) {
      if (seenIds.has(todoId) || op.completed || mergedTasks.length >= maxRows) continue;
      const item = materializeTask(todoId);
      if (item) {
        mergedTasks.push(item);
        seenIds.add(todoId);
      }
    }
  }

  let overdueAdjustment = 0;
  let todayAdjustment = 0;
  for (const task of snapshot.tasks) {
    const op = latest.get(task.id);
    if (op?.completed) {
      if (task.isOverdue) overdueAdjustment -= 1;
      else todayAdjustment -= 1;
    }
  }
  for (const [todoId, op] of latest) {
    if (!op.completed && !freshById.has(todoId)) {
      const prev = prevById.get(todoId);
      if (prev) {
        if (prev.isOverdue) overdueAdjustment += 1;
        else todayAdjustment += 1;
      }
    }
  }

  const overdueCount = Math.max(0, snapshot.overdueCount + overdueAdjustment);
  const todayCount = Math.max(0, snapshot.todayCount + todayAdjustment);
  const totalCount = Math.max(0, snapshot.totalCount + overdueAdjustment + todayAdjustment);

  const lastTapAt =
    typeof prevSnap?.lastTapAt === "number" && prevSnap.lastTapAt > 0
      ? prevSnap.lastTapAt
      : undefined;

  return {
    ...snapshot,
    ...(lastTapAt !== undefined ? { lastTapAt } : {}),
    tasks: mergedTasks,
    overdueCount,
    todayCount,
    totalCount,
    pendingOps: [...pendingOps],
  };
}

function isRecurringWidgetTask(task: WidgetTaskItem): boolean {
  return Boolean(task.recurrence && task.recurrence !== "none");
}

/**
 * Applies successfully replayed widget checkoffs to a cached todo list so the
 * app (and the next widget rebuild) shows the same state the server now has.
 * Uses the server's returned todo when available (recurring tasks come back
 * rescheduled), otherwise applies the done state locally. Subtasks nested under
 * a parent are patched too.
 */
export function applyReplayedWidgetOpsToTodos<T extends TodoItem>(
  todos: T[] | undefined,
  outcomes: WidgetReplayOutcome[]
): T[] | undefined {
  if (!todos) return todos;
  const applied = outcomes.filter(
    (o): o is Extract<WidgetReplayOutcome, { status: "applied" }> => o.status === "applied"
  );
  if (!applied.length) return todos;

  const patch = (item: T): T => {
    const outcome = applied.find((o) => o.op.todoId === item.id);
    if (!outcome) return item;
    if (outcome.todo) {
      return { ...item, ...outcome.todo, subtasks: item.subtasks } as T;
    }
    return applySetCompletedLocal(item, outcome.op.completed).todo;
  };

  return todos.map((t) => {
    const next = patch(t);
    if (next.subtasks?.length) {
      return { ...next, subtasks: next.subtasks.map((s) => patch(s as T)) } as T;
    }
    return next;
  });
}
