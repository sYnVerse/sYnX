import {
  areTasksTiedInSortMode,
  moveItemInArray,
  resolvePriorityFromVerticalOffset,
  type ListReorderDragOutcome,
  type PriorityLevel,
  type PriorityModeDragOutcome,
  type SortableTask,
  type TaskSortMode,
  type TodoItem,
} from '../shared';
import { MIN_TOUCH_TARGET } from '../theme/theme';

export const DEFAULT_TASK_ROW_HEIGHT = 48;
export const DEFAULT_SUBTASK_ROW_HEIGHT = 42;
export const COMPLETED_SECTION_HEADER_MARGIN_BOTTOM = 4;
export const SUBTASK_COMPLETED_HEADER_HEIGHT =
  MIN_TOUCH_TARGET + COMPLETED_SECTION_HEADER_MARGIN_BOTTOM;
export const PRIORITY_STEP_PX = 44;

export type TaskId = TodoItem['id'];
export type RowHeightMap = Readonly<Record<TaskId, number>>;
export type IdentifiableTask = Pick<TodoItem, 'id'>;
export type PrioritySortableTask = Pick<TodoItem, 'id' | 'priority'>;
export type DragVisualRowKind =
  | 'task'
  | 'subtask'
  | 'completed-header'
  | 'subtask-completed-header';

export interface SubtaskRowShape {
  kind: DragVisualRowKind;
  task?: IdentifiableTask;
}

export interface IndexBounds {
  start: number;
  end: number;
}

export interface ReorderSliceInput {
  fromIdx: number;
  toIdx: number;
  bounds: IndexBounds;
}

export interface DragMeasurementOptions {
  rowHeights: RowHeightMap;
  fallbackStepPx?: number;
  priorityStepPx?: number;
  extraSpanById?: RowHeightMap;
}

export interface ListReorderDragOptions extends DragMeasurementOptions {
  sortMode: TaskSortMode;
}

interface TargetSiblingResult {
  idx: number;
  targetIndex: number;
  overflowPx: number;
}

interface ReorderOutcomeFields {
  targetIndex: number;
  orderedIds: TaskId[];
  positionInGroup: number;
  groupSize: number;
}

function getBaseRowSpan(id: TaskId, options: DragMeasurementOptions): number {
  const fallback = options.fallbackStepPx ?? DEFAULT_TASK_ROW_HEIGHT;
  return options.rowHeights[id] ?? fallback;
}

function getStepSpan(
  siblings: readonly IdentifiableTask[],
  fromIdx: number,
  toIdx: number,
  options: DragMeasurementOptions,
): { betweenExtra: number; targetBase: number } {
  const extraOwnerId = toIdx > fromIdx ? siblings[fromIdx].id : siblings[toIdx].id;
  const betweenExtra = options.extraSpanById?.[extraOwnerId] ?? 0;
  const targetBase = getBaseRowSpan(siblings[toIdx].id, options);
  return { betweenExtra, targetBase };
}

function hasIndex(siblings: readonly IdentifiableTask[], index: number): boolean {
  return index >= 0 && index < siblings.length;
}

function getOverflow(direction: 1 | -1, distance: number, cumulative: number): number {
  return direction * Math.max(0, distance - cumulative);
}

/**
 * Computes the target sibling index crossed by dragging `taskId` vertically by `dy` pixels
 * using actual measured row heights and the expanded subtask rows sitting between siblings.
 */
export function resolveTargetSiblingIndex(
  siblings: readonly IdentifiableTask[],
  taskId: TaskId,
  dy: number,
  options: DragMeasurementOptions,
): TargetSiblingResult | null {
  const idx = siblings.findIndex((t) => t.id === taskId);
  if (idx < 0) return null;
  if (dy === 0) return { idx, targetIndex: idx, overflowPx: 0 };

  const direction: 1 | -1 = dy > 0 ? 1 : -1;
  const distance = Math.abs(dy);
  let targetIndex = idx;
  let cumulative = 0;
  let nextIdx = idx + direction;

  while (hasIndex(siblings, nextIdx)) {
    const { betweenExtra, targetBase } = getStepSpan(siblings, targetIndex, nextIdx, options);
    if (distance < cumulative + betweenExtra + targetBase / 2) {
      return { idx, targetIndex, overflowPx: 0 };
    }
    cumulative += betweenExtra + targetBase;
    targetIndex = nextIdx;
    nextIdx += direction;
  }

  return { idx, targetIndex, overflowPx: getOverflow(direction, distance, cumulative) };
}

function getSubtaskSpan(row: SubtaskRowShape, options: DragMeasurementOptions): number {
  if (row.kind === 'subtask-completed-header') return SUBTASK_COMPLETED_HEADER_HEIGHT;
  if (row.kind !== 'subtask') return 0;
  if (!row.task) return 0;
  return getBaseRowSpan(row.task.id, options);
}

function addParentSpan(extra: Record<TaskId, number>, parentId: TaskId, span: number): void {
  extra[parentId] = (extra[parentId] ?? 0) + span;
}

/**
 * Sums the vertical height of inline subtask rows rendered between top-level parent tasks.
 */
export function buildExpandedSubtaskSpanMap(
  rows: readonly SubtaskRowShape[],
  rowHeights: RowHeightMap,
  fallbackSubtaskStepPx = DEFAULT_SUBTASK_ROW_HEIGHT,
): Record<TaskId, number> {
  const extra: Record<TaskId, number> = {};
  const spanOptions: DragMeasurementOptions = {
    rowHeights,
    fallbackStepPx: fallbackSubtaskStepPx,
  };
  let parentId: TaskId | null = null;
  for (const row of rows) {
    if (row.kind === 'task') {
      parentId = row.task?.id ?? null;
      continue;
    }
    if (row.kind === 'completed-header') {
      parentId = null;
      continue;
    }
    if (parentId !== null) {
      addParentSpan(extra, parentId, getSubtaskSpan(row, spanOptions));
    }
  }
  return extra;
}

function findGroupStart<T>(
  items: readonly T[],
  idx: number,
  same: (a: T, b: T) => boolean,
): number {
  let start = idx;
  while (start > 0 && same(items[start - 1], items[idx])) start -= 1;
  return start;
}

function findGroupEnd<T>(items: readonly T[], idx: number, same: (a: T, b: T) => boolean): number {
  let end = idx;
  while (end < items.length - 1 && same(items[end + 1], items[idx])) end += 1;
  return end;
}

function findGroupBounds<T>(
  items: readonly T[],
  idx: number,
  sameGroup: (a: T, b: T) => boolean,
): IndexBounds {
  return {
    start: findGroupStart(items, idx, sameGroup),
    end: findGroupEnd(items, idx, sameGroup),
  };
}

function isSamePriority(a: PrioritySortableTask, b: PrioritySortableTask): boolean {
  return (a.priority || 'none') === (b.priority || 'none');
}

function resolveListBounds(
  siblings: readonly (SortableTask & IdentifiableTask)[],
  idx: number,
  sortMode: TaskSortMode,
): IndexBounds {
  if (sortMode === 'manual') {
    return { start: 0, end: siblings.length - 1 };
  }
  return findGroupBounds(siblings, idx, (a, b) => areTasksTiedInSortMode(sortMode, a, b));
}

function buildReorderOutcome(
  items: readonly IdentifiableTask[],
  slice: ReorderSliceInput,
): ReorderOutcomeFields {
  const { fromIdx, toIdx, bounds } = slice;
  return {
    targetIndex: toIdx,
    orderedIds: moveItemInArray(
      items.map((t) => t.id),
      fromIdx,
      toIdx,
    ),
    positionInGroup: toIdx - bounds.start + 1,
    groupSize: bounds.end - bounds.start + 1,
  };
}

function clampTarget(targetIndex: number, bounds: IndexBounds): number {
  return Math.max(bounds.start, Math.min(bounds.end, targetIndex));
}

function toPriorityReorderOutcome(
  groupSlice: readonly PrioritySortableTask[],
  slice: ReorderSliceInput,
  offsetStart: number,
): PriorityModeDragOutcome {
  const result = buildReorderOutcome(groupSlice, slice);
  return {
    kind: 'reorder',
    targetIndex: offsetStart + result.targetIndex,
    orderedGroupIds: result.orderedIds,
    positionInGroup: result.positionInGroup,
    groupSize: result.groupSize,
  };
}

export function resolvePriorityModeDragWithHeights(
  activeTasks: readonly PrioritySortableTask[],
  taskId: TaskId,
  dy: number,
  options: DragMeasurementOptions,
): PriorityModeDragOutcome {
  const idx = activeTasks.findIndex((t) => t.id === taskId);
  if (idx < 0) return { kind: 'none' };

  const currentPriority: PriorityLevel = activeTasks[idx].priority || 'none';
  const bounds = findGroupBounds(activeTasks, idx, isSamePriority);
  const groupSlice = activeTasks.slice(bounds.start, bounds.end + 1);
  const resolved = resolveTargetSiblingIndex(groupSlice, taskId, dy, options);
  if (!resolved) return { kind: 'none' };

  const stepPx = options.priorityStepPx ?? PRIORITY_STEP_PX;
  const nextPriority = resolvePriorityFromVerticalOffset(
    currentPriority,
    resolved.overflowPx,
    stepPx,
  );
  if (nextPriority !== currentPriority) return { kind: 'priority', nextPriority };

  const localIdx = idx - bounds.start;
  if (resolved.targetIndex === localIdx) return { kind: 'none' };

  const slice: ReorderSliceInput = {
    fromIdx: localIdx,
    toIdx: resolved.targetIndex,
    bounds: { start: 0, end: groupSlice.length - 1 },
  };
  return toPriorityReorderOutcome(groupSlice, slice, bounds.start);
}

export function resolveListReorderDragWithHeights(
  activeSiblings: readonly (SortableTask & IdentifiableTask)[],
  taskId: TaskId,
  dy: number,
  options: ListReorderDragOptions,
): ListReorderDragOutcome {
  const idx = activeSiblings.findIndex((t) => t.id === taskId);
  if (idx < 0) return { kind: 'none' };
  if (activeSiblings.length < 2) return { kind: 'none' };

  const bounds = resolveListBounds(activeSiblings, idx, options.sortMode);
  if (bounds.start === bounds.end) return { kind: 'none' };

  const resolved = resolveTargetSiblingIndex(activeSiblings, taskId, dy, options);
  if (!resolved) return { kind: 'none' };

  const clamped = clampTarget(resolved.targetIndex, bounds);
  if (clamped === idx) return { kind: 'none' };
  return {
    kind: 'reorder',
    ...buildReorderOutcome(activeSiblings, { fromIdx: idx, toIdx: clamped, bounds }),
  };
}
