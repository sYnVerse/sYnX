import { sortTasks, type TaskSortMode, type SortableTask } from "./task-sort";
import { splitCompletedTasks } from "./task-sections";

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
  const parentMap: Record<string, T & { subtasks: T[] }> = {};
  const topLevel: (T & { subtasks: T[] })[] = [];

  for (const t of todos) {
    if (!t.parentId) {
      const item = { ...t, subtasks: [] as T[] };
      parentMap[t.id] = item;
      topLevel.push(item);
    }
  }
  for (const st of todos) {
    if (st.parentId && parentMap[st.parentId]) {
      parentMap[st.parentId].subtasks.push(st as T);
    }
  }

  type PreviewSortItem = SortableTask & { subtasks?: SortableTask[] };
  const sortedTopLevel = sortMode
    ? (sortTasks(topLevel as unknown as PreviewSortItem[], sortMode) as unknown as (T & {
        subtasks: T[];
      })[])
    : topLevel;
  const { active: openMain, completed: completedMain } = splitCompletedTasks(sortedTopLevel);

  const openTasks: PreviewTaskItem<T>[] = openMain.map((parent) => {
    const { active: openSubtasks, completed: doneSubtasks } = splitCompletedTasks(
      parent.subtasks || []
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
  | { kind: "task"; task: T; isSubtask: false }
  | {
      kind: "subtask";
      task: T;
      parentId: string;
      parentTitle: string;
      parentCompleted: boolean;
      isSubtask: true;
      activeSiblings: T[];
    }
  | {
      kind: "subtask-completed-header";
      parentId: string;
      parentTitle: string;
      count: number;
      expanded: boolean;
    }
  | { kind: "completed-header"; count: number };

type InlineRowTask = {
  id: string;
  text: string;
  completed: boolean;
  parentId?: string | null;
  subtasks?: readonly InlineRowTask[];
} & SortableTask;

interface AppendSubtasksContext<T extends InlineRowTask> {
  rows: InlineTaskListRow<T>[];
  parent: T;
  q: string;
  isSearching: boolean;
  sortMode: TaskSortMode;
  expandedParentIds: ReadonlySet<string>;
  expandedCompletedSubtaskParentIds: ReadonlySet<string>;
  hiddenIds?: ReadonlySet<string>;
}

function makeSubtaskRow<T extends InlineRowTask>(
  parent: T,
  task: T,
  activeSiblings: T[]
): InlineTaskListRow<T> {
  return {
    kind: "subtask",
    task,
    parentId: parent.id,
    parentTitle: parent.text,
    parentCompleted: parent.completed,
    isSubtask: true,
    activeSiblings,
  };
}

function sortSubtaskList<T extends InlineRowTask>(items: readonly T[], sortMode: TaskSortMode): T[] {
  return sortTasks(items as (T & SortableTask & { subtasks?: SortableTask[] })[], sortMode) as T[];
}

function appendParentWithSubtasks<T extends InlineRowTask>(ctx: AppendSubtasksContext<T>): void {
  const { rows, parent, q, isSearching, sortMode, hiddenIds } = ctx;
  rows.push({ kind: "task", task: parent, isSubtask: false });

  const rawSubs = ((parent.subtasks ?? []) as readonly T[]).filter((st) => !hiddenIds?.has(st.id));
  if (rawSubs.length === 0) return;

  const matchingSubs = isSearching
    ? rawSubs.filter((st) => st.text.toLowerCase().includes(q))
    : rawSubs;
  const shouldExpand = isSearching ? matchingSubs.length > 0 : ctx.expandedParentIds.has(parent.id);
  if (!shouldExpand || matchingSubs.length === 0) return;

  const sortedAllSubs = sortSubtaskList(rawSubs, sortMode);
  const { active: allActiveSubs } = splitCompletedTasks(sortedAllSubs);
  const sortedDisplaySubs = isSearching ? sortSubtaskList(matchingSubs, sortMode) : sortedAllSubs;
  const { active: activeSubs, completed: completedSubs } = splitCompletedTasks(sortedDisplaySubs);

  for (const sub of activeSubs) rows.push(makeSubtaskRow(parent, sub, allActiveSubs));
  if (completedSubs.length === 0) return;

  const completedExpanded = isSearching || ctx.expandedCompletedSubtaskParentIds.has(parent.id);
  rows.push({
    kind: "subtask-completed-header",
    parentId: parent.id,
    parentTitle: parent.text,
    count: completedSubs.length,
    expanded: completedExpanded,
  });
  if (completedExpanded) {
    for (const sub of completedSubs) rows.push(makeSubtaskRow(parent, sub, allActiveSubs));
  }
}

function matchesSearchParent<T extends InlineRowTask>(
  parent: T,
  q: string,
  hiddenIds?: ReadonlySet<string>
): boolean {
  if (parent.text.toLowerCase().includes(q)) return true;
  return ((parent.subtasks ?? []) as readonly T[]).some(
    (st) => !hiddenIds?.has(st.id) && st.text.toLowerCase().includes(q)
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
  const { structuredTodos, searchQuery = "", sortMode, hiddenIds } = params;
  const q = searchQuery.trim().toLowerCase();
  const isSearching = q.length > 0;

  const filteredParents = structuredTodos.filter(
    (parent) => !hiddenIds?.has(parent.id) && (!isSearching || matchesSearchParent(parent, q, hiddenIds))
  );
  const { active: activeParents, completed: completedParents } = splitCompletedTasks(filteredParents);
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

  rows.push({ kind: "completed-header", count: completedParents.length });
  if (isSearching || params.completedOpen) {
    for (const parent of completedParents) appendParentWithSubtasks({ ...baseCtx, parent });
  }
  return rows;
}
