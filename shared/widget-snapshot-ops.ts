import type { TodoItem } from "./index";
import { formatWidgetReminderLabel } from "./mobile-ux";
import { applySetCompletedLocal } from "./todo-completed";
import type {
  AgendaWidgetSnapshot,
  ListWidgetSnapshot,
  WidgetPendingOp,
  WidgetTaskItem,
} from "./widget-snapshot";

/** How long checked-off tasks remain in place on a list widget with an Undo control (~10s). */
export const WIDGET_UNDO_WINDOW_MS = 10_000;
/** Minimum gap between two accepted complete taps on the same widget (~800ms). */
export const WIDGET_DOUBLE_TAP_GUARD_MS = 800;

const MAX_MERGED_WIDGET_ROWS = 20;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function nonEmptyTrimmed(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function parseWidgetPendingOp(rawItem: unknown): WidgetPendingOp | null {
  const item = rawItem as Record<string, unknown> | null | undefined;
  if (
    !item ||
    typeof item.todoId !== "string" ||
    typeof item.listId !== "string" ||
    typeof item.completed !== "boolean" ||
    typeof item.at !== "number"
  ) {
    return null;
  }
  const op: WidgetPendingOp = {
    todoId: item.todoId,
    listId: item.listId,
    completed: item.completed,
    at: item.at,
  };
  const opId = nonEmptyTrimmed(item.opId);
  if (opId) op.opId = opId;
  if (isFiniteNumber(item.expectedReminderAt) || item.expectedReminderAt === null) {
    op.expectedReminderAt = item.expectedReminderAt;
  }
  return op;
}

/**
 * Safely extracts validated pendingOps from raw widget props.
 */
export function extractPendingWidgetOps(
  rawProps: { pendingOps?: unknown } | Record<string, unknown> | null | undefined
): WidgetPendingOp[] {
  if (!rawProps || !Array.isArray(rawProps.pendingOps)) return [];
  const ops: WidgetPendingOp[] = [];
  for (const rawItem of rawProps.pendingOps) {
    const parsed = parseWidgetPendingOp(rawItem);
    if (parsed) ops.push(parsed);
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
  const ops = extractPendingWidgetOps(rawProps);
  if (!rawProps || !Array.isArray(rawProps.tasks)) return ops;

  const fallbackListId = nonEmptyTrimmed(rawProps.listId);
  const seenIds = new Set(ops.map((op) => op.todoId));
  for (const rawTask of rawProps.tasks) {
    const task = rawTask as WidgetTaskItem | null | undefined;
    const taskListId = nonEmptyTrimmed(task?.listId) ?? fallbackListId;
    if (
      !task ||
      !taskListId ||
      typeof task.id !== "string" ||
      seenIds.has(task.id) ||
      !isFiniteNumber(task.pendingCompletedAt)
    ) {
      continue;
    }
    seenIds.add(task.id);
    ops.push({
      todoId: task.id,
      listId: taskListId,
      completed: true,
      at: task.pendingCompletedAt,
      ...(isFiniteNumber(task.reminderAt) ? { expectedReminderAt: task.reminderAt } : {}),
    });
  }
  return ops;
}

/**
 * Deduplicates pending ops by todoId, preserving the latest action.
 */
export function reconcileWidgetPendingOps(ops: WidgetPendingOp[]): WidgetPendingOp[] {
  if (!ops.length) return [];
  const byId = new Map<string, WidgetPendingOp>();
  for (const op of [...ops].sort((a, b) => a.at - b.at)) {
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
    if (t.id !== todoId) {
      nextTasks.push(t);
      continue;
    }
    found = t;
    const res = applySetCompletedLocal(t, true, undefined, now);
    if (!res.rescheduled) continue;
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
  }

  return { updatedTasks: nextTasks, completedTask: found };
}

/**
 * Prepares snapshot props for the native widget bridge.
 * Drops undefined fields, removes undefined array items, and converts
 * non-finite numbers to null recursively.
 */
export function toNativeWidgetProps<T>(value: T): T {
  return sanitizeWidgetValue(value) as T;
}

function sanitizeWidgetValue(value: unknown): unknown {
  if (value === undefined || typeof value === "function") return undefined;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map(sanitizeWidgetValue).filter((item) => item !== undefined);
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
 * other client errors outside 401/408/426/429 are dropped. Everything else retries.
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
  const reminderMatches =
    a.expectedReminderAt === undefined ||
    b.expectedReminderAt === undefined ||
    a.expectedReminderAt === b.expectedReminderAt;
  return (
    a.todoId === b.todoId &&
    a.listId === b.listId &&
    a.completed === b.completed &&
    a.at === b.at &&
    (a.opId ?? undefined) === (b.opId ?? undefined) &&
    reminderMatches
  );
}

/**
 * Removes handled ops (applied or permanently rejected) from a widget's queue.
 */
export function removeHandledWidgetOps(
  pendingOps: WidgetPendingOp[],
  handled: WidgetPendingOp[]
): WidgetPendingOp[] {
  if (!handled.length) return pendingOps;
  return pendingOps.filter((op) => !handled.some((h) => sameWidgetOp(op, h)));
}

export interface MergePendingOpsOptions {
  previousSnapshot?: Partial<ListWidgetSnapshot> | null;
  now?: number;
  undoWindowMs?: number;
}

export interface MergeAgendaPendingOpsOptions {
  previousSnapshot?: Partial<AgendaWidgetSnapshot> | null;
  now?: number;
  undoWindowMs?: number;
}

function omitPendingCompletedAt(task: WidgetTaskItem): WidgetTaskItem {
  if (!("pendingCompletedAt" in task)) return task;
  const clean = { ...task };
  delete clean.pendingCompletedAt;
  return clean;
}

function indexLatestPendingOps(
  pendingOps: WidgetPendingOp[],
  listId?: string
): Map<string, WidgetPendingOp> {
  const latest = new Map<string, WidgetPendingOp>();
  for (const op of reconcileWidgetPendingOps(pendingOps)) {
    if (!listId || op.listId === listId) {
      latest.set(op.todoId, op);
    }
  }
  return latest;
}

function collectPendingCompleteTimes(
  latest: Map<string, WidgetPendingOp>,
  prevTasks: readonly WidgetTaskItem[]
): { byId: Map<string, number>; latestAt: number | null } {
  const byId = new Map<string, number>();
  for (const [todoId, op] of latest) {
    if (op.completed) byId.set(todoId, op.at);
  }
  for (const prevTask of prevTasks) {
    if (typeof prevTask.pendingCompletedAt !== "number") continue;
    const op = latest.get(prevTask.id);
    if (op && !op.completed) continue;
    const existing = byId.get(prevTask.id);
    byId.set(
      prevTask.id,
      existing !== undefined
        ? Math.max(existing, prevTask.pendingCompletedAt)
        : prevTask.pendingCompletedAt
    );
  }
  let latestAt: number | null = null;
  for (const at of byId.values()) {
    if (latestAt === null || at > latestAt) latestAt = at;
  }
  return { byId, latestAt };
}

function indexTasksById(tasks: readonly WidgetTaskItem[]): Map<string, WidgetTaskItem> {
  const map = new Map<string, WidgetTaskItem>();
  for (const task of tasks) map.set(task.id, task);
  return map;
}

interface MergedWidgetRowsContext {
  freshTasks: readonly WidgetTaskItem[];
  prevTasks: readonly WidgetTaskItem[];
  latest: Map<string, WidgetPendingOp>;
  now: number;
  undoWindowMs: number;
}

function materializeMergedTask(
  id: string,
  state: {
    freshById: Map<string, WidgetTaskItem>;
    prevById: Map<string, WidgetTaskItem>;
    latest: Map<string, WidgetPendingOp>;
    pendingCompleteAtById: Map<string, number>;
    insideUndoWindow: boolean;
  }
): WidgetTaskItem | null {
  const fresh = state.freshById.get(id);
  const prev = state.prevById.get(id);
  const op = state.latest.get(id);
  const pendingAt = state.pendingCompleteAtById.get(id);

  if (op && !op.completed) {
    const base = fresh ?? prev;
    return base ? omitPendingCompletedAt({ ...base, completed: false }) : null;
  }
  if (pendingAt !== undefined) {
    if (state.insideUndoWindow) {
      const base = prev ?? fresh;
      return base ? { ...base, completed: true, pendingCompletedAt: pendingAt } : null;
    }
    if (op?.completed) return null;
    return fresh ? omitPendingCompletedAt({ ...fresh, completed: false }) : null;
  }
  return fresh ? omitPendingCompletedAt(fresh) : null;
}

function mergeWidgetTaskRows(ctx: MergedWidgetRowsContext): {
  mergedTasks: WidgetTaskItem[];
  freshById: Map<string, WidgetTaskItem>;
  prevById: Map<string, WidgetTaskItem>;
} {
  const { byId: pendingCompleteAtById, latestAt } = collectPendingCompleteTimes(
    ctx.latest,
    ctx.prevTasks
  );
  const insideUndoWindow =
    ctx.undoWindowMs > 0 && latestAt !== null && latestAt + ctx.undoWindowMs > ctx.now;
  const freshById = indexTasksById(ctx.freshTasks);
  const prevById = indexTasksById(ctx.prevTasks);
  const hasUnreplayedComplete = Array.from(ctx.latest.values()).some((o) => o.completed);
  const preserveOrder = ctx.prevTasks.length > 0 && (insideUndoWindow || hasUnreplayedComplete);
  const matState = { freshById, prevById, latest: ctx.latest, pendingCompleteAtById, insideUndoWindow };

  const mergedTasks: WidgetTaskItem[] = [];
  const seenIds = new Set<string>();
  const append = (id: string, respectLimit: boolean) => {
    if (seenIds.has(id)) return;
    if (respectLimit && mergedTasks.length >= MAX_MERGED_WIDGET_ROWS) return;
    const item = materializeMergedTask(id, matState);
    if (!item) return;
    mergedTasks.push(item);
    seenIds.add(id);
  };

  if (preserveOrder) {
    for (const prev of ctx.prevTasks) append(prev.id, false);
    for (const fresh of ctx.freshTasks) append(fresh.id, true);
  } else {
    for (const fresh of ctx.freshTasks) append(fresh.id, false);
    for (const [todoId, op] of ctx.latest) {
      if (!op.completed) append(todoId, true);
    }
  }

  return { mergedTasks, freshById, prevById };
}

function extractLastTapAt(prevSnap: { lastTapAt?: number } | null): number | undefined {
  return typeof prevSnap?.lastTapAt === "number" && prevSnap.lastTapAt > 0
    ? prevSnap.lastTapAt
    : undefined;
}

function isRecurringWidgetTask(task: WidgetTaskItem): boolean {
  return Boolean(task.recurrence && task.recurrence !== "none");
}

/**
 * Carries a widget's still-queued checkoffs and in-place undo rows into a freshly
 * built snapshot.
 */
export function mergePendingOpsIntoSnapshot(
  snapshot: ListWidgetSnapshot,
  pendingOps: WidgetPendingOp[],
  options?: MergePendingOpsOptions
): ListWidgetSnapshot {
  if (!snapshot.isLoggedIn || !snapshot.listId) {
    return { ...snapshot, pendingOps: [] };
  }

  const prevSnap =
    options?.previousSnapshot?.listId === snapshot.listId ? options.previousSnapshot : null;
  const prevTasks = Array.isArray(prevSnap?.tasks) ? prevSnap.tasks : [];
  const latest = indexLatestPendingOps(pendingOps, snapshot.listId);
  const { mergedTasks, freshById, prevById } = mergeWidgetTaskRows({
    freshTasks: snapshot.tasks,
    prevTasks,
    latest,
    now: options?.now ?? Date.now(),
    undoWindowMs: options?.undoWindowMs ?? WIDGET_UNDO_WINDOW_MS,
  });

  let doneCount = snapshot.doneCount;
  for (const task of snapshot.tasks) {
    if (latest.get(task.id)?.completed && !isRecurringWidgetTask(task)) doneCount += 1;
  }
  for (const [todoId, op] of latest) {
    if (op.completed || freshById.has(todoId)) continue;
    const prev = prevById.get(todoId);
    if (prev && !isRecurringWidgetTask(prev)) doneCount = Math.max(0, doneCount - 1);
  }

  const lastTapAt = extractLastTapAt(prevSnap);
  return {
    ...snapshot,
    ...(lastTapAt !== undefined ? { lastTapAt } : {}),
    tasks: mergedTasks,
    doneCount: Math.min(Math.max(0, doneCount), snapshot.totalCount),
    pendingOps: [...pendingOps],
  };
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

  const prevSnap = options?.previousSnapshot ?? null;
  const prevTasks = Array.isArray(prevSnap?.tasks) ? prevSnap.tasks : [];
  const latest = indexLatestPendingOps(pendingOps);
  const { mergedTasks, freshById, prevById } = mergeWidgetTaskRows({
    freshTasks: snapshot.tasks,
    prevTasks,
    latest,
    now: options?.now ?? Date.now(),
    undoWindowMs: options?.undoWindowMs ?? WIDGET_UNDO_WINDOW_MS,
  });

  let overdueAdjustment = 0;
  let todayAdjustment = 0;
  for (const task of snapshot.tasks) {
    if (!latest.get(task.id)?.completed) continue;
    if (task.isOverdue) overdueAdjustment -= 1;
    else todayAdjustment -= 1;
  }
  for (const [todoId, op] of latest) {
    if (op.completed || freshById.has(todoId)) continue;
    const prev = prevById.get(todoId);
    if (!prev) continue;
    if (prev.isOverdue) overdueAdjustment += 1;
    else todayAdjustment += 1;
  }

  const lastTapAt = extractLastTapAt(prevSnap);
  return {
    ...snapshot,
    ...(lastTapAt !== undefined ? { lastTapAt } : {}),
    tasks: mergedTasks,
    overdueCount: Math.max(0, snapshot.overdueCount + overdueAdjustment),
    todayCount: Math.max(0, snapshot.todayCount + todayAdjustment),
    totalCount: Math.max(0, snapshot.totalCount + overdueAdjustment + todayAdjustment),
    pendingOps: [...pendingOps],
  };
}

/**
 * Applies successfully replayed widget checkoffs to a cached todo list.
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
    if (outcome.todo) return { ...item, ...outcome.todo, subtasks: item.subtasks } as T;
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
