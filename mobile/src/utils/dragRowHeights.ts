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

export const TASK_ROW_MARGIN_BOTTOM = 6;
export const DEFAULT_TASK_ROW_HEIGHT = 48;
export const DEFAULT_SUBTASK_ROW_HEIGHT = 42;
export const PRIORITY_STEP_PX = 44;

export type RowHeightMap = Readonly<Record<string, number>>;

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

function getRowSpan(id: string, options: DragMeasurementOptions): number {
  const base = options.rowHeights[id] || options.fallbackStepPx || DEFAULT_TASK_ROW_HEIGHT;
  return base + (options.extraSpanById?.[id] ?? 0);
}

/**
 * Computes the target sibling index crossed by dragging `taskId` vertically by `dy` pixels
 * using actual measured row heights (including rows with badges and expanded subtasks).
 */
export function resolveTargetSiblingIndex(
  siblings: readonly { id: string }[],
  taskId: string,
  dy: number,
  options: DragMeasurementOptions,
): TargetSiblingResult | null {
  const idx = siblings.findIndex((t) => t.id === taskId);
  if (idx === -1) return null;
  if (!dy) return { idx, targetIndex: idx, overflowPx: 0 };

  const direction = dy > 0 ? 1 : -1;
  const distance = Math.abs(dy);
  let targetIndex = idx;
  let cumulative = 0;

  for (let j = idx + direction; j >= 0 && j < siblings.length; j += direction) {
    const span = getRowSpan(siblings[j].id, options);
    if (distance < cumulative + span / 2) {
      return { idx, targetIndex, overflowPx: 0 };
    }
    cumulative += span;
    targetIndex = j;
  }

  return { idx, targetIndex, overflowPx: direction * Math.max(0, distance - cumulative) };
}

function getSubtaskExtraSpan(
  row: { kind: string; task?: { id: string } },
  rowHeights: RowHeightMap,
  fallbackSubtaskStepPx: number,
): number {
  if (row.kind === 'subtask' && row.task) {
    return rowHeights[row.task.id] || fallbackSubtaskStepPx;
  }
  return row.kind === 'subtask-completed-header' ? 34 : 0;
}

/**
 * Sums the vertical height of inline subtask rows rendered between top-level parent tasks.
 */
export function buildExpandedSubtaskSpanMap(
  rows: readonly { kind: string; task?: { id: string } }[],
  rowHeights: RowHeightMap,
  fallbackSubtaskStepPx = DEFAULT_SUBTASK_ROW_HEIGHT,
): Record<string, number> {
  const extra: Record<string, number> = {};
  let parentId: string | null = null;
  for (const row of rows) {
    if (row.kind === 'task') {
      parentId = row.task?.id ?? null;
      continue;
    }
    const span = parentId ? getSubtaskExtraSpan(row, rowHeights, fallbackSubtaskStepPx) : 0;
    if (parentId && span) extra[parentId] = (extra[parentId] ?? 0) + span;
    else parentId = null;
  }
  return extra;
}

function findGroupBounds<T>(
  items: readonly T[],
  idx: number,
  sameGroup: (a: T, b: T) => boolean,
): { start: number; end: number } {
  let start = idx;
  let end = idx;
  while (start > 0 && sameGroup(items[start - 1], items[idx])) start--;
  while (end < items.length - 1 && sameGroup(items[end + 1], items[idx])) end++;
  return { start, end };
}

function buildReorderOutcome(
  items: readonly { id: string }[],
  fromIdx: number,
  toIdx: number,
  start = 0,
  groupSize = items.length,
): { targetIndex: number; orderedIds: string[]; positionInGroup: number; groupSize: number } {
  return {
    targetIndex: toIdx,
    orderedIds: moveItemInArray(
      items.map((t) => t.id),
      fromIdx,
      toIdx,
    ),
    positionInGroup: toIdx - start + 1,
    groupSize,
  };
}

export function resolvePriorityModeDragWithHeights(
  activeTasks: readonly Pick<TodoItem, 'id' | 'priority'>[],
  taskId: string,
  dy: number,
  options: DragMeasurementOptions,
): PriorityModeDragOutcome {
  const idx = activeTasks.findIndex((t) => t.id === taskId);
  if (idx === -1) return { kind: 'none' };

  const currentPriority: PriorityLevel = activeTasks[idx].priority || 'none';
  const { start, end } = findGroupBounds(
    activeTasks,
    idx,
    (a, b) => (a.priority || 'none') === (b.priority || 'none'),
  );
  const groupSlice = activeTasks.slice(start, end + 1);
  const resolved = resolveTargetSiblingIndex(groupSlice, taskId, dy, options);
  if (!resolved) return { kind: 'none' };

  const nextPriority = resolvePriorityFromVerticalOffset(
    currentPriority,
    resolved.overflowPx,
    options.priorityStepPx ?? PRIORITY_STEP_PX,
  );
  if (nextPriority !== currentPriority) return { kind: 'priority', nextPriority };

  const localIdx = idx - start;
  if (resolved.targetIndex === localIdx) return { kind: 'none' };
  const result = buildReorderOutcome(groupSlice, localIdx, resolved.targetIndex);
  return {
    kind: 'reorder',
    targetIndex: start + result.targetIndex,
    orderedGroupIds: result.orderedIds,
    positionInGroup: result.positionInGroup,
    groupSize: result.groupSize,
  };
}

export function resolveListReorderDragWithHeights(
  activeSiblings: readonly (SortableTask & { id: string })[],
  taskId: string,
  dy: number,
  options: ListReorderDragOptions,
): ListReorderDragOutcome {
  const idx = activeSiblings.findIndex((t) => t.id === taskId);
  if (idx === -1 || activeSiblings.length < 2) return { kind: 'none' };

  const { start, end } =
    options.sortMode === 'manual'
      ? { start: 0, end: activeSiblings.length - 1 }
      : findGroupBounds(activeSiblings, idx, (a, b) =>
          areTasksTiedInSortMode(options.sortMode, a, b),
        );
  const resolved = resolveTargetSiblingIndex(activeSiblings, taskId, dy, options);
  if (!resolved || start === end) return { kind: 'none' };

  const clamped = Math.max(start, Math.min(end, resolved.targetIndex));
  if (clamped === idx) return { kind: 'none' };
  return {
    kind: 'reorder',
    ...buildReorderOutcome(activeSiblings, idx, clamped, start, end - start + 1),
  };
}
