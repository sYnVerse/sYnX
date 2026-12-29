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
export const DEFAULT_TASK_ROW_HEIGHT = 48; // ~42pt plain task row + 6pt marginBottom
export const DEFAULT_SUBTASK_ROW_HEIGHT = 42; // ~36pt plain subtask row + 6pt marginBottom
export const PRIORITY_STEP_PX = 44;

export type RowHeightMap = Readonly<Record<string, number>>;

export interface DragMeasurementOptions {
  rowHeights: RowHeightMap;
  fallbackStepPx?: number;
  priorityStepPx?: number;
  extraSpanById?: RowHeightMap;
}

interface TargetSiblingResult {
  idx: number;
  targetIndex: number;
  overflowPx: number;
}

function getRowSpan(id: string, options: DragMeasurementOptions): number {
  const fallback = options.fallbackStepPx ?? DEFAULT_TASK_ROW_HEIGHT;
  const measured = options.rowHeights[id];
  const base = Number.isFinite(measured) && measured > 0 ? measured : fallback;
  const extra = options.extraSpanById?.[id];
  return base + (extra !== undefined && Number.isFinite(extra) && extra > 0 ? extra : 0);
}

function stepSiblings(
  siblings: readonly { id: string }[],
  startIdx: number,
  distance: number,
  direction: 1 | -1,
  options: DragMeasurementOptions,
): TargetSiblingResult {
  let targetIndex = startIdx;
  let cumulative = 0;

  for (let j = startIdx + direction; j >= 0 && j < siblings.length; j += direction) {
    const span = getRowSpan(siblings[j].id, options);
    if (distance < cumulative + span / 2) {
      return { idx: startIdx, targetIndex, overflowPx: 0 };
    }
    cumulative += span;
    targetIndex = j;
  }

  const overflow = Math.max(0, distance - cumulative);
  return { idx: startIdx, targetIndex, overflowPx: direction * overflow };
}

/**
 * Computes the target sibling index crossed by dragging `taskId` vertically by `dy` pixels
 * using actual measured row heights (including rows with badges and optional expanded subtasks).
 */
export function resolveTargetSiblingIndex(
  siblings: readonly { id: string }[],
  taskId: string,
  dy: number,
  options: DragMeasurementOptions,
): TargetSiblingResult | null {
  const idx = siblings.findIndex((t) => t.id === taskId);
  if (idx === -1 || siblings.length === 0) return null;
  if (!Number.isFinite(dy) || dy === 0) {
    return { idx, targetIndex: idx, overflowPx: 0 };
  }
  const direction: 1 | -1 = dy > 0 ? 1 : -1;
  return stepSiblings(siblings, idx, Math.abs(dy), direction, options);
}

/**
 * Accumulates the vertical span of any inline subtask rows (and completed-subtask headers)
 * rendered between top-level parent tasks so dragging past an expanded parent reflects real height.
 */
export function buildExpandedSubtaskSpanMap(
  rows: readonly { kind: string; parentId?: string; task?: { id: string } }[],
  rowHeights: RowHeightMap,
  fallbackSubtaskStepPx = DEFAULT_SUBTASK_ROW_HEIGHT,
): Record<string, number> {
  const extra: Record<string, number> = {};
  const opts: DragMeasurementOptions = { rowHeights, fallbackStepPx: fallbackSubtaskStepPx };
  let currentParentId: string | null = null;
  for (const row of rows) {
    if (row.kind === 'task' && row.task) {
      currentParentId = row.task.id;
    } else if (row.kind === 'subtask' && row.task && currentParentId) {
      extra[currentParentId] = (extra[currentParentId] ?? 0) + getRowSpan(row.task.id, opts);
    } else if (row.kind === 'subtask-completed-header' && currentParentId) {
      extra[currentParentId] = (extra[currentParentId] ?? 0) + 34;
    } else {
      currentParentId = null;
    }
  }
  return extra;
}

function findContiguousBounds<T>(
  items: readonly T[],
  idx: number,
  sameGroup: (a: T, b: T) => boolean,
): { start: number; end: number } {
  let start = idx;
  while (start > 0 && sameGroup(items[start - 1], items[idx])) {
    start--;
  }
  let end = idx;
  while (end < items.length - 1 && sameGroup(items[end + 1], items[idx])) {
    end++;
  }
  return { start, end };
}

function resolveOverflowPriority(
  currentPriority: PriorityLevel,
  overflowPx: number,
  priorityStepPx: number,
): PriorityLevel | null {
  if (overflowPx === 0) return null;
  const nextPriority = resolvePriorityFromVerticalOffset(
    currentPriority,
    overflowPx,
    priorityStepPx,
  );
  return nextPriority !== currentPriority ? nextPriority : null;
}

/**
 * Resolves a Priority-mode drag using measured row heights within a priority tier,
 * promoting/demoting priority when dragging past the group boundary.
 */
export function resolvePriorityModeDragWithHeights(
  activeTasks: readonly Pick<TodoItem, 'id' | 'priority'>[],
  taskId: string,
  dy: number,
  options: DragMeasurementOptions,
): PriorityModeDragOutcome {
  const idx = activeTasks.findIndex((t) => t.id === taskId);
  if (idx === -1) return { kind: 'none' };

  const currentPriority: PriorityLevel = activeTasks[idx].priority || 'none';
  const priorityStepPx = options.priorityStepPx ?? PRIORITY_STEP_PX;
  const { start, end } = findContiguousBounds(
    activeTasks,
    idx,
    (a, b) => (a.priority || 'none') === (b.priority || 'none'),
  );

  if (start === end) {
    const promoted = resolveOverflowPriority(currentPriority, dy, priorityStepPx);
    return promoted ? { kind: 'priority', nextPriority: promoted } : { kind: 'none' };
  }

  const groupSlice = activeTasks.slice(start, end + 1);
  const resolved = resolveTargetSiblingIndex(groupSlice, taskId, dy, options);
  if (!resolved) return { kind: 'none' };

  const nextPriority = resolveOverflowPriority(
    currentPriority,
    resolved.overflowPx,
    priorityStepPx,
  );
  if (nextPriority) return { kind: 'priority', nextPriority };

  const localIdx = idx - start;
  if (resolved.targetIndex === localIdx) return { kind: 'none' };
  return {
    kind: 'reorder',
    targetIndex: start + resolved.targetIndex,
    orderedGroupIds: moveItemInArray(
      groupSlice.map((t) => t.id),
      localIdx,
      resolved.targetIndex,
    ),
    positionInGroup: resolved.targetIndex + 1,
    groupSize: groupSlice.length,
  };
}

export interface ListReorderDragOptions extends DragMeasurementOptions {
  sortMode: TaskSortMode;
}

/**
 * Resolves a reorder drag in Manual mode (free movement across active siblings) or non-Manual modes
 * (clamped to contiguous tied siblings) using measured row heights.
 */
export function resolveListReorderDragWithHeights<T extends SortableTask & { id: string }>(
  activeSiblings: readonly T[],
  taskId: string,
  dy: number,
  options: ListReorderDragOptions,
): ListReorderDragOutcome {
  const { sortMode } = options;
  const idx = activeSiblings.findIndex((t) => t.id === taskId);
  if (idx === -1 || activeSiblings.length < 2) return { kind: 'none' };

  const { start, end } =
    sortMode === 'manual'
      ? { start: 0, end: activeSiblings.length - 1 }
      : findContiguousBounds(activeSiblings, idx, (a, b) => areTasksTiedInSortMode(sortMode, a, b));
  if (start === end) return { kind: 'none' };

  const resolved = resolveTargetSiblingIndex(activeSiblings, taskId, dy, options);
  if (!resolved) return { kind: 'none' };

  const clampedTarget = Math.max(start, Math.min(end, resolved.targetIndex));
  if (clampedTarget === idx) return { kind: 'none' };

  return {
    kind: 'reorder',
    targetIndex: clampedTarget,
    orderedIds: moveItemInArray(
      activeSiblings.map((t) => t.id),
      idx,
      clampedTarget,
    ),
    positionInGroup: clampedTarget - start + 1,
    groupSize: end - start + 1,
  };
}
