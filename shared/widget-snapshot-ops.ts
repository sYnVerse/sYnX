import type { TodoItem } from './index';
import { formatWidgetReminderLabel } from './mobile-ux';
import { applySetCompletedLocal } from './todo-completed';
import type {
  AgendaWidgetSnapshot,
  ListWidgetSnapshot,
  WidgetBundledListEntry,
  WidgetPendingOp,
  WidgetTaskItem,
} from './widget-snapshot';

/** How long checked-off tasks remain in place on a list widget with an Undo control (~5s). */
export const WIDGET_UNDO_WINDOW_MS = 5_000;
/** Minimum gap between two accepted complete taps on the same widget (~800ms). */
export const WIDGET_DOUBLE_TAP_GUARD_MS = 800;

const MAX_MERGED_WIDGET_ROWS = 20;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function nonEmptyTrimmed(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function isValidPendingOpRecord(item: unknown): item is Record<string, unknown> & {
  todoId: string;
  listId: string;
  completed: boolean;
  at: number;
} {
  if (!isObjectRecord(item)) return false;
  const hasIds = typeof item.todoId === 'string' && typeof item.listId === 'string';
  const hasFields = typeof item.completed === 'boolean' && typeof item.at === 'number';
  return hasIds && hasFields;
}

function parseWidgetPendingOp(rawItem: unknown): WidgetPendingOp | null {
  if (!isValidPendingOpRecord(rawItem)) return null;
  const op: WidgetPendingOp = {
    todoId: rawItem.todoId,
    listId: rawItem.listId,
    completed: rawItem.completed,
    at: rawItem.at,
  };
  const opId = nonEmptyTrimmed(rawItem.opId);
  if (opId) op.opId = opId;
  if (isFiniteNumber(rawItem.expectedReminderAt) || rawItem.expectedReminderAt === null) {
    op.expectedReminderAt = rawItem.expectedReminderAt;
  }
  return op;
}

/**
 * Safely extracts validated pendingOps from raw widget props.
 */
export function extractPendingWidgetOps(
  rawProps: { pendingOps?: unknown } | Record<string, unknown> | null | undefined,
): WidgetPendingOp[] {
  if (!rawProps || !Array.isArray(rawProps.pendingOps)) return [];
  const ops: WidgetPendingOp[] = [];
  for (const rawItem of rawProps.pendingOps) {
    const parsed = parseWidgetPendingOp(rawItem);
    if (parsed) ops.push(parsed);
  }
  return ops;
}

function appendFallbackPendingOpsFromTasks(
  rawTasks: unknown,
  fallbackListId: string | null,
  seenIds: Set<string>,
  ops: WidgetPendingOp[],
): void {
  if (!Array.isArray(rawTasks)) return;
  for (const rawTask of rawTasks) {
    if (!isObjectRecord(rawTask)) continue;
    const taskListId = nonEmptyTrimmed(rawTask.listId) ?? fallbackListId;
    if (
      !taskListId ||
      typeof rawTask.id !== 'string' ||
      seenIds.has(rawTask.id) ||
      !isFiniteNumber(rawTask.pendingCompletedAt)
    ) {
      continue;
    }
    seenIds.add(rawTask.id);
    ops.push({
      todoId: rawTask.id,
      listId: taskListId,
      completed: true,
      at: rawTask.pendingCompletedAt,
      ...(isFiniteNumber(rawTask.reminderAt) ? { expectedReminderAt: rawTask.reminderAt } : {}),
    });
  }
}

/**
 * Prefer the explicit pendingOps queue. If that queue is missing/empty after a
 * process death or prefs round-trip, rebuild complete ops from tasks that still
 * carry `pendingCompletedAt` so cold-start drain can finish the check-off.
 */
export function extractReplayableWidgetOps(
  rawProps:
    | {
        pendingOps?: unknown;
        listId?: unknown;
        tasks?: unknown;
        availableLists?: unknown;
        upNextEntry?: unknown;
      }
    | Record<string, unknown>
    | null
    | undefined,
): WidgetPendingOp[] {
  const ops = extractPendingWidgetOps(rawProps);
  if (!rawProps) return ops;

  const seenIds = new Set(ops.map((op) => op.todoId));
  appendFallbackPendingOpsFromTasks(rawProps.tasks, nonEmptyTrimmed(rawProps.listId), seenIds, ops);
  if (Array.isArray(rawProps.availableLists)) {
    for (const rawEntry of rawProps.availableLists) {
      if (!isObjectRecord(rawEntry)) continue;
      appendFallbackPendingOpsFromTasks(
        rawEntry.tasks,
        nonEmptyTrimmed(rawEntry.listId),
        seenIds,
        ops,
      );
    }
  }
  if (isObjectRecord(rawProps.upNextEntry)) {
    appendFallbackPendingOpsFromTasks(rawProps.upNextEntry.tasks, null, seenIds, ops);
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
  locale?: string,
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
export function toNativeWidgetProps<T>(value: readonly T[]): T[];
export function toNativeWidgetProps<T extends object>(value: T): T;
export function toNativeWidgetProps(value: object): object {
  if (Array.isArray(value)) {
    return value.map(sanitizeWidgetValue).filter((item) => item !== undefined);
  }
  const out = { ...value };
  for (const key of Object.keys(out)) {
    const clean = sanitizeWidgetValue(Reflect.get(out, key));
    if (clean === undefined) {
      Reflect.deleteProperty(out, key);
    } else {
      Reflect.set(out, key, clean);
    }
  }
  return out;
}

function sanitizeWidgetRecord(record: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(record)) {
    const clean = sanitizeWidgetValue(entry);
    if (clean !== undefined) out[key] = clean;
  }
  return out;
}

function sanitizeWidgetValue(value: unknown): unknown {
  if (value === undefined || typeof value === 'function') return undefined;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (!isObjectRecord(value)) return value;
  if (Array.isArray(value)) {
    return value.map(sanitizeWidgetValue).filter((item) => item !== undefined);
  }
  return sanitizeWidgetRecord(value);
}

/** Result of replaying one queued widget checkoff against the API. */
export type WidgetReplayOutcome =
  | { op: WidgetPendingOp; status: 'applied'; todo?: TodoItem }
  | { op: WidgetPendingOp; status: 'open_subtasks'; openSubtaskCount?: number }
  | { op: WidgetPendingOp; status: 'rejected' }
  | { op: WidgetPendingOp; status: 'retry' };

/**
 * Classifies a failed replay. HTTP 409 `open_subtasks` requires user input in-app;
 * other client errors outside 401/408/426/429 are dropped. Everything else retries.
 */
export function classifyWidgetReplayError(
  status: number | undefined | null,
  errorCode?: string | null,
): 'open_subtasks' | 'rejected' | 'retry' {
  if (status === 409 && errorCode === 'open_subtasks') return 'open_subtasks';
  if (typeof status !== 'number') return 'retry';
  if (status === 401 || status === 408 || status === 426 || status === 429) return 'retry';
  return status >= 400 && status < 500 ? 'rejected' : 'retry';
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
  handled: WidgetPendingOp[],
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
  if (!('pendingCompletedAt' in task)) return task;
  const clean = { ...task };
  delete clean.pendingCompletedAt;
  return clean;
}

function indexLatestPendingOps(
  pendingOps: WidgetPendingOp[],
  listId?: string,
): Map<string, WidgetPendingOp> {
  const latest = new Map<string, WidgetPendingOp>();
  for (const op of reconcileWidgetPendingOps(pendingOps)) {
    if (!listId || op.listId === listId) {
      latest.set(op.todoId, op);
    }
  }
  return latest;
}

function mergePrevTaskCompleteTimes(
  byId: Map<string, number>,
  latest: Map<string, WidgetPendingOp>,
  prevTasks: readonly WidgetTaskItem[],
): void {
  for (const prevTask of prevTasks) {
    const completedAt = prevTask.pendingCompletedAt;
    if (typeof completedAt !== 'number') continue;
    const op = latest.get(prevTask.id);
    if (op && !op.completed) continue;
    const existing = byId.get(prevTask.id);
    byId.set(prevTask.id, existing !== undefined ? Math.max(existing, completedAt) : completedAt);
  }
}

function findMaxTimestamp(values: Iterable<number>): number | null {
  let latestAt: number | null = null;
  for (const at of values) {
    if (latestAt === null || at > latestAt) latestAt = at;
  }
  return latestAt;
}

function collectPendingCompleteTimes(
  latest: Map<string, WidgetPendingOp>,
  prevTasks: readonly WidgetTaskItem[],
): { byId: Map<string, number>; latestAt: number | null } {
  const byId = new Map<string, number>();
  for (const [todoId, op] of latest) {
    if (op.completed) byId.set(todoId, op.at);
  }
  mergePrevTaskCompleteTimes(byId, latest, prevTasks);
  return { byId, latestAt: findMaxTimestamp(byId.values()) };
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

interface MaterializeState {
  freshById: Map<string, WidgetTaskItem>;
  prevById: Map<string, WidgetTaskItem>;
  latest: Map<string, WidgetPendingOp>;
  pendingCompleteAtById: Map<string, number>;
  insideUndoWindow: boolean;
}

interface PendingCompleteInput {
  fresh: WidgetTaskItem | undefined;
  prev: WidgetTaskItem | undefined;
  op: WidgetPendingOp | undefined;
  pendingAt: number;
  insideUndoWindow: boolean;
}

function materializePendingComplete(input: PendingCompleteInput): WidgetTaskItem | null {
  if (input.insideUndoWindow) {
    const base = input.prev ?? input.fresh;
    return base ? { ...base, completed: true, pendingCompletedAt: input.pendingAt } : null;
  }
  if (input.op?.completed) return null;
  return input.fresh ? omitPendingCompletedAt({ ...input.fresh, completed: false }) : null;
}

function materializeMergedTask(id: string, state: MaterializeState): WidgetTaskItem | null {
  const fresh = state.freshById.get(id);
  const prev = state.prevById.get(id);
  const op = state.latest.get(id);
  const pendingAt = state.pendingCompleteAtById.get(id);

  if (op && !op.completed) {
    const base = fresh ?? prev;
    return base ? omitPendingCompletedAt({ ...base, completed: false }) : null;
  }
  if (pendingAt !== undefined) {
    return materializePendingComplete({
      fresh,
      prev,
      op,
      pendingAt,
      insideUndoWindow: state.insideUndoWindow,
    });
  }
  return fresh ? omitPendingCompletedAt(fresh) : null;
}

function collectPreservedOrderIds(
  ctx: MergedWidgetRowsContext,
): Array<{ id: string; respectLimit: boolean }> {
  const prevIds = ctx.prevTasks.map((prev) => ({ id: prev.id, respectLimit: false }));
  const freshIds = ctx.freshTasks.map((fresh) => ({ id: fresh.id, respectLimit: true }));
  return [...prevIds, ...freshIds];
}

function collectFreshOrderIds(
  ctx: MergedWidgetRowsContext,
): Array<{ id: string; respectLimit: boolean }> {
  const freshIds = ctx.freshTasks.map((fresh) => ({ id: fresh.id, respectLimit: false }));
  const undoneIds = Array.from(ctx.latest.entries())
    .filter(([, op]) => !op.completed)
    .map(([id]) => ({ id, respectLimit: true }));
  return [...freshIds, ...undoneIds];
}

function collectOrderedTaskIds(
  ctx: MergedWidgetRowsContext,
  preserveOrder: boolean,
): Array<{ id: string; respectLimit: boolean }> {
  return preserveOrder ? collectPreservedOrderIds(ctx) : collectFreshOrderIds(ctx);
}

function isWithinUndoWindow(latestAt: number | null, now: number, undoWindowMs: number): boolean {
  return undoWindowMs > 0 && latestAt !== null && latestAt + undoWindowMs > now;
}

function canAppendMergedRow(
  seenIds: Set<string>,
  count: number,
  entry: { id: string; respectLimit: boolean },
): boolean {
  if (seenIds.has(entry.id)) return false;
  return !(entry.respectLimit && count >= MAX_MERGED_WIDGET_ROWS);
}

function mergeWidgetTaskRows(ctx: MergedWidgetRowsContext): {
  mergedTasks: WidgetTaskItem[];
  freshById: Map<string, WidgetTaskItem>;
  prevById: Map<string, WidgetTaskItem>;
} {
  const { byId: pendingCompleteAtById, latestAt } = collectPendingCompleteTimes(
    ctx.latest,
    ctx.prevTasks,
  );
  const insideUndoWindow = isWithinUndoWindow(latestAt, ctx.now, ctx.undoWindowMs);
  const freshById = indexTasksById(ctx.freshTasks);
  const prevById = indexTasksById(ctx.prevTasks);
  const hasUnreplayedComplete = Array.from(ctx.latest.values()).some((o) => o.completed);
  const preserveOrder = ctx.prevTasks.length > 0 && (insideUndoWindow || hasUnreplayedComplete);
  const matState: MaterializeState = {
    freshById,
    prevById,
    latest: ctx.latest,
    pendingCompleteAtById,
    insideUndoWindow,
  };

  const mergedTasks: WidgetTaskItem[] = [];
  const seenIds = new Set<string>();
  for (const entry of collectOrderedTaskIds(ctx, preserveOrder)) {
    if (!canAppendMergedRow(seenIds, mergedTasks.length, entry)) continue;
    const item = materializeMergedTask(entry.id, matState);
    if (!item) continue;
    mergedTasks.push(item);
    seenIds.add(entry.id);
  }
  return { mergedTasks, freshById, prevById };
}

function extractLastTapAt(prevSnap: { lastTapAt?: number } | null): number | undefined {
  return typeof prevSnap?.lastTapAt === 'number' && prevSnap.lastTapAt > 0
    ? prevSnap.lastTapAt
    : undefined;
}

function isRecurringWidgetTask(task: WidgetTaskItem): boolean {
  return Boolean(task.recurrence) && task.recurrence !== 'none';
}

function countCompletedNonRecurring(
  tasks: readonly WidgetTaskItem[],
  latest: Map<string, WidgetPendingOp>,
): number {
  return tasks.filter((task) => latest.get(task.id)?.completed && !isRecurringWidgetTask(task))
    .length;
}

function countUndoneRemovedNonRecurring(params: {
  latest: Map<string, WidgetPendingOp>;
  freshById: Map<string, WidgetTaskItem>;
  prevById: Map<string, WidgetTaskItem>;
}): number {
  let count = 0;
  for (const [todoId, op] of params.latest) {
    if (op.completed || params.freshById.has(todoId)) continue;
    const prev = params.prevById.get(todoId);
    if (prev && !isRecurringWidgetTask(prev)) count += 1;
  }
  return count;
}

function computeAdjustedDoneCount(params: {
  initialDoneCount: number;
  freshTasks: readonly WidgetTaskItem[];
  latest: Map<string, WidgetPendingOp>;
  freshById: Map<string, WidgetTaskItem>;
  prevById: Map<string, WidgetTaskItem>;
}): number {
  const added = countCompletedNonRecurring(params.freshTasks, params.latest);
  const removed = countUndoneRemovedNonRecurring(params);
  return Math.max(0, params.initialDoneCount + added - removed);
}

function resolvePreviousListSnapshot(
  snapshot: ListWidgetSnapshot,
  previousSnapshot?: Partial<ListWidgetSnapshot> | null,
): Partial<ListWidgetSnapshot> | null {
  if (!previousSnapshot) return null;
  if (snapshot.listId) {
    return previousSnapshot.listId === snapshot.listId ? previousSnapshot : null;
  }
  // Cross-list Up Next snapshots share an empty listId; match by selectedMode.
  return snapshot.selectedMode === 'up-next' && previousSnapshot.selectedMode === 'up-next'
    ? previousSnapshot
    : null;
}

function mergeBundledEntryPendingOps(
  entry: WidgetBundledListEntry,
  prevEntry: WidgetBundledListEntry | undefined,
  pendingOps: WidgetPendingOp[],
  options: { now: number; undoWindowMs: number },
): WidgetBundledListEntry {
  const latest = indexLatestPendingOps(pendingOps, entry.listId || undefined);
  if (latest.size === 0 && !prevEntry?.tasks?.some((t) => t.pendingCompletedAt != null)) {
    return entry;
  }
  const prevTasks = Array.isArray(prevEntry?.tasks) ? prevEntry.tasks : [];
  const { mergedTasks, freshById, prevById } = mergeWidgetTaskRows({
    freshTasks: entry.tasks,
    prevTasks,
    latest,
    now: options.now,
    undoWindowMs: options.undoWindowMs,
  });
  const doneCount = entry.listId
    ? Math.min(
        computeAdjustedDoneCount({
          initialDoneCount: entry.doneCount,
          freshTasks: entry.tasks,
          latest,
          freshById,
          prevById,
        }),
        entry.totalCount,
      )
    : entry.doneCount;
  return { ...entry, tasks: mergedTasks, doneCount };
}

function mergeAllBundledListsPendingOps(params: {
  snapshot: ListWidgetSnapshot;
  previousSnapshot?: Partial<ListWidgetSnapshot> | null;
  pendingOps: WidgetPendingOp[];
  now: number;
  undoWindowMs: number;
}): Pick<ListWidgetSnapshot, 'availableLists' | 'upNextEntry'> {
  const out: Pick<ListWidgetSnapshot, 'availableLists' | 'upNextEntry'> = {};
  const prevAvailable = Array.isArray(params.previousSnapshot?.availableLists)
    ? params.previousSnapshot.availableLists
    : [];
  const prevByListId = new Map(prevAvailable.map((e) => [e.listId, e]));

  if (Array.isArray(params.snapshot.availableLists)) {
    out.availableLists = params.snapshot.availableLists.map((entry) =>
      mergeBundledEntryPendingOps(entry, prevByListId.get(entry.listId), params.pendingOps, {
        now: params.now,
        undoWindowMs: params.undoWindowMs,
      }),
    );
  }
  if (params.snapshot.upNextEntry) {
    out.upNextEntry = mergeBundledEntryPendingOps(
      params.snapshot.upNextEntry,
      params.previousSnapshot?.upNextEntry,
      params.pendingOps,
      { now: params.now, undoWindowMs: params.undoWindowMs },
    );
  }
  return out;
}

function computeListSnapshotResult(params: {
  snapshot: ListWidgetSnapshot;
  pendingOps: WidgetPendingOp[];
  prevSnap: Partial<ListWidgetSnapshot> | null;
  mergedTasks: WidgetTaskItem[];
  doneCount: number;
  bundled: Pick<ListWidgetSnapshot, 'availableLists' | 'upNextEntry'>;
}): ListWidgetSnapshot {
  const lastTapAt = extractLastTapAt(params.prevSnap);
  return {
    ...params.snapshot,
    ...(lastTapAt !== undefined ? { lastTapAt } : {}),
    tasks: params.mergedTasks,
    doneCount: Math.min(Math.max(0, params.doneCount), params.snapshot.totalCount),
    pendingOps: [...params.pendingOps],
    ...(params.bundled.availableLists !== undefined
      ? { availableLists: params.bundled.availableLists }
      : {}),
    ...(params.bundled.upNextEntry !== undefined
      ? { upNextEntry: params.bundled.upNextEntry }
      : {}),
  };
}

/**
 * Carries a widget's still-queued checkoffs and in-place undo rows into a freshly
 * built snapshot (including matching entries in the inline-picker bundle).
 */
export function mergePendingOpsIntoSnapshot(
  snapshot: ListWidgetSnapshot,
  pendingOps: WidgetPendingOp[],
  options?: MergePendingOpsOptions,
): ListWidgetSnapshot {
  const isCrossListUpNext = snapshot.selectedMode === 'up-next' && !snapshot.listId;
  if (!snapshot.isLoggedIn || (!snapshot.listId && !isCrossListUpNext)) {
    return { ...snapshot, pendingOps: [] };
  }

  const now = options?.now ?? Date.now();
  const undoWindowMs = options?.undoWindowMs ?? WIDGET_UNDO_WINDOW_MS;
  const prevSnap = resolvePreviousListSnapshot(snapshot, options?.previousSnapshot);
  const prevTasks = Array.isArray(prevSnap?.tasks) ? prevSnap.tasks : [];
  const latest = indexLatestPendingOps(pendingOps, snapshot.listId || undefined);
  const { mergedTasks, freshById, prevById } = mergeWidgetTaskRows({
    freshTasks: snapshot.tasks,
    prevTasks,
    latest,
    now,
    undoWindowMs,
  });

  const doneCount = isCrossListUpNext
    ? snapshot.doneCount
    : computeAdjustedDoneCount({
        initialDoneCount: snapshot.doneCount,
        freshTasks: snapshot.tasks,
        latest,
        freshById,
        prevById,
      });
  const bundled = mergeAllBundledListsPendingOps({
    snapshot,
    previousSnapshot: options?.previousSnapshot,
    pendingOps,
    now,
    undoWindowMs,
  });
  return computeListSnapshotResult({
    snapshot,
    pendingOps,
    prevSnap,
    mergedTasks,
    doneCount,
    bundled,
  });
}

function addTaskDelta(
  acc: { overdueAdjustment: number; todayAdjustment: number },
  isOverdue: boolean | undefined,
  delta: number,
): void {
  if (isOverdue) acc.overdueAdjustment += delta;
  else acc.todayAdjustment += delta;
}

function applyFreshAgendaDeltas(
  acc: { overdueAdjustment: number; todayAdjustment: number },
  freshTasks: readonly WidgetTaskItem[],
  latest: Map<string, WidgetPendingOp>,
): void {
  for (const task of freshTasks) {
    if (latest.get(task.id)?.completed) addTaskDelta(acc, task.isOverdue, -1);
  }
}

function applyUndoneAgendaDeltas(
  acc: { overdueAdjustment: number; todayAdjustment: number },
  params: {
    latest: Map<string, WidgetPendingOp>;
    freshById: Map<string, WidgetTaskItem>;
    prevById: Map<string, WidgetTaskItem>;
  },
): void {
  for (const [todoId, op] of params.latest) {
    if (op.completed || params.freshById.has(todoId)) continue;
    const prev = params.prevById.get(todoId);
    if (prev) addTaskDelta(acc, prev.isOverdue, 1);
  }
}

function computeAgendaAdjustments(params: {
  freshTasks: readonly WidgetTaskItem[];
  latest: Map<string, WidgetPendingOp>;
  freshById: Map<string, WidgetTaskItem>;
  prevById: Map<string, WidgetTaskItem>;
}): { overdueAdjustment: number; todayAdjustment: number } {
  const acc = { overdueAdjustment: 0, todayAdjustment: 0 };
  applyFreshAgendaDeltas(acc, params.freshTasks, params.latest);
  applyUndoneAgendaDeltas(acc, params);
  return acc;
}

/**
 * Carries the Agenda widget's still-queued checkoffs and in-place undo rows
 * into a freshly built cross-list snapshot.
 */
export function mergePendingOpsIntoAgendaSnapshot(
  snapshot: AgendaWidgetSnapshot,
  pendingOps: WidgetPendingOp[],
  options?: MergeAgendaPendingOpsOptions,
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

  const { overdueAdjustment, todayAdjustment } = computeAgendaAdjustments({
    freshTasks: snapshot.tasks,
    latest,
    freshById,
    prevById,
  });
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
  outcomes: WidgetReplayOutcome[],
): T[] | undefined {
  if (!todos) return todos;
  const applied = outcomes.filter(
    (o): o is Extract<WidgetReplayOutcome, { status: 'applied' }> => o.status === 'applied',
  );
  if (!applied.length) return todos;

  const patch = <Item extends TodoItem>(item: Item): Item => {
    const outcome = applied.find((o) => o.op.todoId === item.id);
    if (!outcome) return item;
    if (outcome.todo) return { ...item, ...outcome.todo, subtasks: item.subtasks };
    return applySetCompletedLocal(item, outcome.op.completed).todo;
  };

  return todos.map((t) => {
    const next = patch(t);
    if (next.subtasks?.length) {
      return { ...next, subtasks: next.subtasks.map((s) => patch(s)) };
    }
    return next;
  });
}
