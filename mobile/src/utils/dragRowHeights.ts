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

function getRowSpan(
  id: string,
  rowHeights: RowHeightMap,
  fallbackStepPx: number,
  extraSpanById?: RowHeightMap,
): number {
  const measured = rowHeights[id];
  const base = Number.isFinite(measured) && measured > 0 ? measured : fallbackStepPx;
  const extra = extraSpanById?.[id];
  return base + (extra !== undefined && Number.isFinite(extra) && extra > 0 ? extra : 0);
}

/**
 * Computes the target sibling index crossed by dragging `taskId` vertically by `dy` pixels
 * using actual measured row heights (including rows with badges and optional expanded subtasks).
 */
export function resolveTargetSiblingIndex(
  siblings: readonly { id: string }[],
  taskId: string,
  dy: number,
  rowHeights: RowHeightMap,
  fallbackStepPx: number,
  extraSpanById?: RowHeightMap,
): { idx: number; targetIndex: number; overflowPx: number } | null {
  const idx = siblings.findIndex((t) => t.id === taskId);
  if (idx === -1 || siblings.length === 0) return null;
  if (!Number.isFinite(dy) || dy === 0) {
    return { idx, targetIndex: idx, overflowPx: 0 };
  }

  let targetIndex = idx;
  let cumulative = 0;

  if (dy > 0) {
    for (let j = idx + 1; j < siblings.length; j++) {
      const span = getRowSpan(siblings[j].id, rowHeights, fallbackStepPx, extraSpanById);
      if (dy >= cumulative + span / 2) {
        cumulative += span;
        targetIndex = j;
      } else {
        return { idx, targetIndex, overflowPx: 0 };
      }
    }
    return { idx, targetIndex, overflowPx: Math.max(0, dy - cumulative) };
  }

  const absDy = -dy;
  for (let j = idx - 1; j >= 0; j--) {
    const span = getRowSpan(siblings[j].id, rowHeights, fallbackStepPx, extraSpanById);
    if (absDy >= cumulative + span / 2) {
      cumulative += span;
      targetIndex = j;
    } else {
      return { idx, targetIndex, overflowPx: 0 };
    }
  }
  return { idx, targetIndex, overflowPx: -Math.max(0, absDy - cumulative) };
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
  let currentParentId: string | null = null;
  for (const row of rows) {
    if (row.kind === 'task' && row.task) {
      currentParentId = row.task.id;
    } else if (row.kind === 'subtask' && row.task && currentParentId) {
      const measured = rowHeights[row.task.id];
      const span = Number.isFinite(measured) && measured > 0 ? measured : fallbackSubtaskStepPx;
      extra[currentParentId] = (extra[currentParentId] ?? 0) + span;
    } else if (row.kind === 'subtask-completed-header' && currentParentId) {
      extra[currentParentId] = (extra[currentParentId] ?? 0) + 34;
    } else {
      currentParentId = null;
    }
  }
  return extra;
}

/**
 * Resolves a Priority-mode drag using measured row heights within a priority tier,
 * promoting/demoting priority when dragging past the group boundary.
 */
export function resolvePriorityModeDragWithHeights(
  activeTasks: readonly Pick<TodoItem, 'id' | 'priority'>[],
  taskId: string,
  dy: number,
  rowHeights: RowHeightMap,
  fallbackStepPx = DEFAULT_TASK_ROW_HEIGHT,
  priorityStepPx = PRIORITY_STEP_PX,
  extraSpanById?: RowHeightMap,
): PriorityModeDragOutcome {
  const idx = activeTasks.findIndex((t) => t.id === taskId);
  if (idx === -1) return { kind: 'none' };

  const currentPriority: PriorityLevel = activeTasks[idx].priority || 'none';
  let groupStart = idx;
  while (groupStart > 0 && (activeTasks[groupStart - 1].priority || 'none') === currentPriority) {
    groupStart--;
  }
  let groupEnd = idx;
  while (
    groupEnd < activeTasks.length - 1 &&
    (activeTasks[groupEnd + 1].priority || 'none') === currentPriority
  ) {
    groupEnd++;
  }

  if (groupStart === groupEnd) {
    const nextPriority = resolvePriorityFromVerticalOffset(currentPriority, dy, priorityStepPx);
    return nextPriority !== currentPriority ? { kind: 'priority', nextPriority } : { kind: 'none' };
  }

  const groupSlice = activeTasks.slice(groupStart, groupEnd + 1);
  const groupIds = groupSlice.map((t) => t.id);
  const localIdx = idx - groupStart;
  const resolved = resolveTargetSiblingIndex(
    groupSlice,
    taskId,
    dy,
    rowHeights,
    fallbackStepPx,
    extraSpanById,
  );
  if (!resolved) return { kind: 'none' };

  if (resolved.overflowPx !== 0) {
    const nextPriority = resolvePriorityFromVerticalOffset(
      currentPriority,
      resolved.overflowPx,
      priorityStepPx,
    );
    if (nextPriority !== currentPriority) {
      return { kind: 'priority', nextPriority };
    }
  }

  if (resolved.targetIndex === localIdx) return { kind: 'none' };
  return {
    kind: 'reorder',
    targetIndex: groupStart + resolved.targetIndex,
    orderedGroupIds: moveItemInArray(groupIds, localIdx, resolved.targetIndex),
    positionInGroup: resolved.targetIndex + 1,
    groupSize: groupIds.length,
  };
}

/**
 * Resolves a reorder drag in Manual mode (free movement across active siblings) or non-Manual modes
 * (clamped to contiguous tied siblings) using measured row heights.
 */
export function resolveListReorderDragWithHeights<T extends SortableTask & { id: string }>(
  activeSiblings: readonly T[],
  taskId: string,
  dy: number,
  sortMode: TaskSortMode,
  rowHeights: RowHeightMap,
  fallbackStepPx = DEFAULT_TASK_ROW_HEIGHT,
  extraSpanById?: RowHeightMap,
): ListReorderDragOutcome {
  const idx = activeSiblings.findIndex((t) => t.id === taskId);
  if (idx === -1 || activeSiblings.length < 2) return { kind: 'none' };

  let groupStart = idx;
  let groupEnd = idx;
  if (sortMode === 'manual') {
    groupStart = 0;
    groupEnd = activeSiblings.length - 1;
  } else {
    while (
      groupStart > 0 &&
      areTasksTiedInSortMode(sortMode, activeSiblings[groupStart - 1], activeSiblings[idx])
    ) {
      groupStart--;
    }
    while (
      groupEnd < activeSiblings.length - 1 &&
      areTasksTiedInSortMode(sortMode, activeSiblings[groupEnd + 1], activeSiblings[idx])
    ) {
      groupEnd++;
    }
  }

  if (groupStart === groupEnd) return { kind: 'none' };

  const resolved = resolveTargetSiblingIndex(
    activeSiblings,
    taskId,
    dy,
    rowHeights,
    fallbackStepPx,
    extraSpanById,
  );
  if (!resolved) return { kind: 'none' };

  const clampedTarget = Math.max(groupStart, Math.min(groupEnd, resolved.targetIndex));
  if (clampedTarget === idx) return { kind: 'none' };

  return {
    kind: 'reorder',
    targetIndex: clampedTarget,
    orderedIds: moveItemInArray(
      activeSiblings.map((t) => t.id),
      idx,
      clampedTarget,
    ),
    positionInGroup: clampedTarget - groupStart + 1,
    groupSize: groupEnd - groupStart + 1,
  };
}
