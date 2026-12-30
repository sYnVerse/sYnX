import { sortTasks, type TaskSortMode, type SortableTask } from './task-sort';
import { splitCompletedTasks } from './task-sections';

export interface PreviewTaskItem<T> {
  task: T;
  openSubtasks: T[];
  completedSubtaskCount: number;
}

export interface ListPreviewTasksResult<T> {
  openTasks: PreviewTaskItem<T>[];
  completedMainCount: number;
  totalMainCount: number;
}

function groupTopLevelWithSubtasks<T extends { id: string; parentId?: string | null }>(
  todos: readonly T[],
): (T & { subtasks: T[] })[] {
  const parentMap = new Map<string, T & { subtasks: T[] }>();
  const topLevel: (T & { subtasks: T[] })[] = [];

  for (const t of todos) {
    if (t.parentId) continue;
    const item = { ...t, subtasks: [] as T[] };
    parentMap.set(t.id, item);
    topLevel.push(item);
  }
  for (const st of todos) {
    const parent = st.parentId ? parentMap.get(st.parentId) : undefined;
    if (parent) parent.subtasks.push(st);
  }
  return topLevel;
}

function toSortableKey(item: Partial<SortableTask>): SortableTask {
  return {
    text: item.text ?? '',
    priority: item.priority ?? 'none',
    createdAt: item.createdAt ?? 0,
    reminderAt: item.reminderAt,
    sortOrder: item.sortOrder,
  };
}

function sortBySortableKey<T>(
  items: readonly T[],
  sortMode: TaskSortMode,
  toKey: (item: T) => SortableTask,
): T[] {
  const sorted = sortTasks(
    items.map((item, idx) => ({ idx, ...toKey(item) })),
    sortMode,
  );
  return sorted.map((entry) => items[entry.idx]);
}

/**
 * Groups and filters tasks for the Lists screen inline preview (#131).
 */
export function buildListPreviewTasks<
  T extends {
    id: string;
    parentId?: string | null;
    completed: boolean;
    subtasks?: T[];
  } & Partial<SortableTask>,
>(todos: readonly T[], sortMode?: TaskSortMode): ListPreviewTasksResult<T> {
  const topLevel = groupTopLevelWithSubtasks(todos);

  const sortedTopLevel = sortMode
    ? sortBySortableKey(topLevel, sortMode, toSortableKey).map((parent) =>
        parent.subtasks.length
          ? { ...parent, subtasks: sortBySortableKey(parent.subtasks, sortMode, toSortableKey) }
          : parent,
      )
    : topLevel;
  const { active: openMain, completed: completedMain } = splitCompletedTasks(sortedTopLevel);

  const openTasks: PreviewTaskItem<T>[] = openMain.map((parent) => {
    const { active: openSubtasks, completed: doneSubtasks } = splitCompletedTasks(
      parent.subtasks || [],
    );
    return { task: parent, openSubtasks, completedSubtaskCount: doneSubtasks.length };
  });

  return {
    openTasks,
    completedMainCount: completedMain.length,
    totalMainCount: sortedTopLevel.length,
  };
}

export type InlineTaskListRow<T> =
  | { kind: 'task'; task: T; isSubtask: false }
  | {
      kind: 'subtask';
      task: T;
      parentId: string;
      parentTitle: string;
      parentCompleted: boolean;
      isSubtask: true;
      activeSiblings: T[];
    }
  | {
      kind: 'subtask-completed-header';
      parentId: string;
      parentTitle: string;
      count: number;
      expanded: boolean;
    }
  | { kind: 'completed-header'; count: number };

type InlineRowTaskBase = {
  id: string;
  text: string;
  completed: boolean;
  parentId?: string | null;
} & SortableTask;

type InlineRowTask = InlineRowTaskBase & {
  subtasks?: readonly InlineRowTask[];
};

interface AppendSubtasksContext<T extends InlineRowTaskBase & { subtasks?: readonly T[] }> {
  rows: InlineTaskListRow<T>[];
  parent: T;
  q: string;
  isSearching: boolean;
  sortMode: TaskSortMode;
  expandedParentIds: ReadonlySet<string>;
  expandedCompletedSubtaskParentIds: ReadonlySet<string>;
  hiddenIds?: ReadonlySet<string>;
}

function makeSubtaskRow<T extends InlineRowTaskBase & { subtasks?: readonly T[] }>(
  parent: T,
  task: T,
  activeSiblings: T[],
): InlineTaskListRow<T> {
  return {
    kind: 'subtask',
    task,
    parentId: parent.id,
    parentTitle: parent.text,
    parentCompleted: parent.completed,
    isSubtask: true,
    activeSiblings,
  };
}

function sortSubtaskList<T extends InlineRowTaskBase & { subtasks?: readonly T[] }>(
  items: readonly T[],
  sortMode: TaskSortMode,
): T[] {
  return sortTasks(items, sortMode);
}

function resolveSubtasksForParent<T extends InlineRowTaskBase & { subtasks?: readonly T[] }>(
  ctx: AppendSubtasksContext<T>,
): { allActiveSubs: T[]; activeSubs: T[]; completedSubs: T[] } | null {
  const { parent, q, isSearching, sortMode, hiddenIds } = ctx;
  const rawSubs = (parent.subtasks ?? []).filter((st) => !hiddenIds?.has(st.id));
  if (rawSubs.length === 0) return null;

  const matchingSubs = isSearching
    ? rawSubs.filter((st) => st.text.toLowerCase().includes(q))
    : rawSubs;
  if (matchingSubs.length === 0) return null;
  if (!isSearching && !ctx.expandedParentIds.has(parent.id)) return null;

  const sortedAllSubs = sortSubtaskList(rawSubs, sortMode);
  const { active: allActiveSubs } = splitCompletedTasks(sortedAllSubs);
  const sortedDisplaySubs = isSearching ? sortSubtaskList(matchingSubs, sortMode) : sortedAllSubs;
  const { active: activeSubs, completed: completedSubs } = splitCompletedTasks(sortedDisplaySubs);
  return { allActiveSubs, activeSubs, completedSubs };
}

function appendCompletedSubtasks<T extends InlineRowTaskBase & { subtasks?: readonly T[] }>(
  ctx: AppendSubtasksContext<T>,
  completedSubs: T[],
  allActiveSubs: T[],
): void {
  if (completedSubs.length === 0) return;
  const completedExpanded =
    ctx.isSearching || ctx.expandedCompletedSubtaskParentIds.has(ctx.parent.id);
  ctx.rows.push({
    kind: 'subtask-completed-header',
    parentId: ctx.parent.id,
    parentTitle: ctx.parent.text,
    count: completedSubs.length,
    expanded: completedExpanded,
  });
  if (!completedExpanded) return;
  for (const sub of completedSubs) ctx.rows.push(makeSubtaskRow(ctx.parent, sub, allActiveSubs));
}

function appendParentWithSubtasks<T extends InlineRowTaskBase & { subtasks?: readonly T[] }>(
  ctx: AppendSubtasksContext<T>,
): void {
  ctx.rows.push({ kind: 'task', task: ctx.parent, isSubtask: false });
  const resolved = resolveSubtasksForParent(ctx);
  if (!resolved) return;

  for (const sub of resolved.activeSubs) {
    ctx.rows.push(makeSubtaskRow(ctx.parent, sub, resolved.allActiveSubs));
  }
  appendCompletedSubtasks(ctx, resolved.completedSubs, resolved.allActiveSubs);
}

function matchesSearchParent(
  parent: InlineRowTask,
  q: string,
  hiddenIds?: ReadonlySet<string>,
): boolean {
  if (parent.text.toLowerCase().includes(q)) return true;
  return (parent.subtasks ?? []).some(
    (st) => !hiddenIds?.has(st.id) && st.text.toLowerCase().includes(q),
  );
}

/**
 * Flattens top-level tasks and their inline subtasks for Mobile's TasksScreen FlatList.
 */
export function buildInlineTaskRows<
  T extends {
    id: string;
    text: string;
    completed: boolean;
    parentId?: string | null;
    subtasks?: readonly T[];
  } & SortableTask,
>(params: {
  structuredTodos: readonly T[];
  searchQuery?: string;
  sortMode: TaskSortMode;
  expandedParentIds: ReadonlySet<string>;
  expandedCompletedSubtaskParentIds: ReadonlySet<string>;
  completedOpen: boolean;
  hiddenIds?: ReadonlySet<string>;
}): InlineTaskListRow<T>[] {
  const { structuredTodos, searchQuery = '', sortMode, hiddenIds } = params;
  const q = searchQuery.trim().toLowerCase();
  const isSearching = q.length > 0;

  const filteredParents = structuredTodos.filter(
    (parent) =>
      !hiddenIds?.has(parent.id) && (!isSearching || matchesSearchParent(parent, q, hiddenIds)),
  );
  const { active: activeParents, completed: completedParents } =
    splitCompletedTasks(filteredParents);
  const rows: InlineTaskListRow<T>[] = [];
  const baseCtx = {
    rows,
    q,
    isSearching,
    sortMode,
    expandedParentIds: params.expandedParentIds,
    expandedCompletedSubtaskParentIds: params.expandedCompletedSubtaskParentIds,
    hiddenIds,
  };

  for (const parent of activeParents) appendParentWithSubtasks({ ...baseCtx, parent });
  if (completedParents.length === 0) return rows;

  rows.push({ kind: 'completed-header', count: completedParents.length });
  if (isSearching || params.completedOpen) {
    for (const parent of completedParents) appendParentWithSubtasks({ ...baseCtx, parent });
  }
  return rows;
}
