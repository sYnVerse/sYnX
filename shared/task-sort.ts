import type { PriorityLevel, TodoItem } from './index';

export type TaskSortMode = 'created' | 'priority' | 'reminder' | 'alphabetical' | 'manual';
export type TaskSortOverride = TaskSortMode | 'app_default';

export const DEFAULT_TASK_SORT_MODE: TaskSortMode = 'reminder';

export const TASK_SORT_OPTIONS: { value: TaskSortMode; label: string; description: string }[] = [
  { value: 'created', label: 'Date Created', description: 'Newest first.' },
  { value: 'priority', label: 'Priority', description: 'High to low.' },
  {
    value: 'reminder',
    label: 'Reminder Time',
    description: 'Soonest reminder first. Tasks without one follow by priority.',
  },
  { value: 'alphabetical', label: 'Alphabetical', description: 'A to Z.' },
  { value: 'manual', label: 'Manual', description: 'Your custom order.' },
];

const TASK_SORT_MODES = new Set<string>([
  'created',
  'priority',
  'reminder',
  'alphabetical',
  'manual',
]);

export function isTaskSortMode(value: unknown): value is TaskSortMode {
  return typeof value === 'string' && TASK_SORT_MODES.has(value);
}

export function resolveTaskSortMode(fallback: TaskSortMode, override: unknown): TaskSortMode {
  return isTaskSortMode(override) ? override : fallback;
}

export function taskSortStorageKey(listId: string): string {
  return `synx_task_sort:${listId}`;
}

const PRIORITY_RANK: Record<PriorityLevel, number> = { high: 3, medium: 2, low: 1, none: 0 };

function priorityRank(priority: PriorityLevel | null | undefined): number {
  return priority ? (PRIORITY_RANK[priority] ?? 0) : 0;
}

function reminderTime(task: { reminderAt?: number | null }): number | null {
  const at = task.reminderAt;
  return typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : null;
}

function createdTime(task: { createdAt?: number | null }): number {
  return typeof task.createdAt === 'number' && Number.isFinite(task.createdAt) ? task.createdAt : 0;
}

function compareSortOrder(
  a: { sortOrder?: number | null },
  b: { sortOrder?: number | null },
): number {
  const ao = typeof a.sortOrder === 'number' && Number.isFinite(a.sortOrder) ? a.sortOrder : null;
  const bo = typeof b.sortOrder === 'number' && Number.isFinite(b.sortOrder) ? b.sortOrder : null;
  if (ao !== null && bo !== null) return ao - bo;
  if (ao !== null) return -1;
  return bo !== null ? 1 : 0;
}

export type SortableTask = Pick<TodoItem, 'text' | 'priority' | 'createdAt'> & {
  reminderAt?: number | null;
  sortOrder?: number | null;
};

function compareByReminder(a: SortableTask, b: SortableTask): number {
  const ar = reminderTime(a);
  const br = reminderTime(b);
  if (ar !== null && br !== null) return ar - br;
  if (ar !== null) return -1;
  if (br !== null) return 1;
  return priorityRank(b.priority) - priorityRank(a.priority);
}

/** Compares two tasks on the primary sort key for `mode` (0 when tied or Manual). */
export function compareTaskPrimarySort(
  mode: TaskSortMode,
  a: SortableTask,
  b: SortableTask,
): number {
  switch (mode) {
    case 'created':
      return createdTime(b) - createdTime(a);
    case 'priority':
      return priorityRank(b.priority) - priorityRank(a.priority);
    case 'alphabetical':
      return (a.text ?? '').localeCompare(b.text ?? '', undefined, { sensitivity: 'base' });
    case 'reminder':
      return compareByReminder(a, b);
    default:
      return 0;
  }
}

function stableSort<U>(items: readonly U[], compare: (a: U, b: U) => number): U[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((x, y) => compare(x.item, y.item) || x.index - y.index)
    .map(({ item }) => item);
}

/**
 * Returns a sorted copy of tasks without changing the input.
 */
export function sortTasks<T extends SortableTask & { subtasks?: SortableTask[] }>(
  tasks: readonly T[],
  mode: TaskSortMode,
): T[] {
  return stableSort(
    tasks,
    (a, b) =>
      compareTaskPrimarySort(mode, a, b) ||
      compareSortOrder(a, b) ||
      createdTime(b) - createdTime(a),
  ).map((task) =>
    task.subtasks?.length ? ({ ...task, subtasks: sortTasks(task.subtasks, mode) } as T) : task,
  );
}

export function areTasksTiedInSortMode(
  mode: TaskSortMode,
  a: SortableTask,
  b: SortableTask,
): boolean {
  return mode === 'manual' || compareTaskPrimarySort(mode, a, b) === 0;
}

export function moveItemInArray<T>(items: readonly T[], fromIndex: number, toIndex: number): T[] {
  const outOfBounds =
    fromIndex < 0 || toIndex < 0 || fromIndex >= items.length || toIndex >= items.length;
  if (outOfBounds || fromIndex === toIndex) return [...items];
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function canMoveTaskInDirection<T extends SortableTask & { id: string }>(
  orderedSiblings: readonly T[],
  taskId: string,
  direction: 'up' | 'down',
  mode: TaskSortMode,
): { canMove: boolean; swapWithId: string | null; orderedIds: string[] | null } {
  const index = orderedSiblings.findIndex((t) => t.id === taskId);
  const neighborIndex = direction === 'up' ? index - 1 : index + 1;
  if (index === -1 || neighborIndex < 0 || neighborIndex >= orderedSiblings.length) {
    return { canMove: false, swapWithId: null, orderedIds: null };
  }
  const neighbor = orderedSiblings[neighborIndex];
  if (!areTasksTiedInSortMode(mode, orderedSiblings[index], neighbor)) {
    return { canMove: false, swapWithId: null, orderedIds: null };
  }
  const orderedIds = moveItemInArray(
    orderedSiblings.map((t) => t.id),
    index,
    neighborIndex,
  );
  return { canMove: true, swapWithId: neighbor.id, orderedIds };
}

export function hasTiedNeighborInSortMode<T extends SortableTask & { id: string }>(
  orderedSiblings: readonly T[],
  taskId: string,
  mode: TaskSortMode,
): boolean {
  return (
    canMoveTaskInDirection(orderedSiblings, taskId, 'up', mode).canMove ||
    canMoveTaskInDirection(orderedSiblings, taskId, 'down', mode).canMove
  );
}

function dedupeIdsInScope(
  orderedIds: readonly string[],
  scopeIdSet: Set<string>,
): { seen: Set<string>; uniqueOrdered: string[] } {
  const seen = new Set<string>();
  const uniqueOrdered: string[] = [];
  for (const id of orderedIds) {
    if (!seen.has(id) && scopeIdSet.has(id)) {
      seen.add(id);
      uniqueOrdered.push(id);
    }
  }
  return { seen, uniqueOrdered };
}

/**
 * Optimistically applies a slot-preserving reorder within `(parentId ?? null)` scope.
 */
export function applyOptimisticReorder<
  T extends {
    id: string;
    parentId?: string | null;
    sortOrder?: number | null;
    createdAt?: number | null;
  },
>(
  todos: readonly T[] | undefined,
  orderedIds: readonly string[],
  parentId?: string | null,
): T[] | undefined {
  if (!todos || orderedIds.length === 0) return todos ? [...todos] : todos;
  const targetParent = parentId ?? null;
  const scopeTasks = stableSort(
    todos.filter((t) => (t.parentId ?? null) === targetParent),
    (a, b) => compareSortOrder(a, b) || createdTime(b) - createdTime(a),
  );
  if (scopeTasks.length === 0) return [...todos];

  const { seen, uniqueOrdered } = dedupeIdsInScope(
    orderedIds,
    new Set(scopeTasks.map((t) => t.id)),
  );
  if (uniqueOrdered.length === 0) return [...todos];

  let queueIdx = 0;
  const orderMap = new Map<string, number>();
  scopeTasks.forEach((row, idx) => {
    orderMap.set(seen.has(row.id) ? uniqueOrdered[queueIdx++] : row.id, idx);
  });

  return todos.map((item) => {
    const nextOrder = orderMap.get(item.id);
    return nextOrder !== undefined ? { ...item, sortOrder: nextOrder } : item;
  });
}
