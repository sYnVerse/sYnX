import type { TodoItem, TodoList, RecurrencePattern } from './index';
import {
  formatWidgetReminderLabel,
  listOwnershipLabel,
  stripLeadingCategoryEmoji,
} from './mobile-ux';
import { DEFAULT_TASK_SORT_MODE, sortTasks, type TaskSortMode } from './task-sort';
import { countTaskProgress } from './task-progress';
import { getCategoryEmoji } from './categories';

export {
  WIDGET_UNDO_WINDOW_MS,
  WIDGET_DOUBLE_TAP_GUARD_MS,
  extractPendingWidgetOps,
  extractReplayableWidgetOps,
  reconcileWidgetPendingOps,
  applyWidgetTaskCompletion,
  toNativeWidgetProps,
  classifyWidgetReplayError,
  removeHandledWidgetOps,
  mergePendingOpsIntoSnapshot,
  mergePendingOpsIntoAgendaSnapshot,
  applyReplayedWidgetOpsToTodos,
  type WidgetReplayOutcome,
  type MergePendingOpsOptions,
  type MergeAgendaPendingOpsOptions,
} from './widget-snapshot-ops';

export interface WidgetTaskItem {
  id: string;
  text: string;
  completed: boolean;
  priority: 'high' | 'medium' | 'low' | 'none';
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

export type WidgetSelectionMode = 'auto' | 'up-next' | 'list';

export type SelectableWidgetName = 'CurrentListWidget' | 'PinnedListWidget' | 'ListProgressWidget';

export const SELECTABLE_WIDGET_NAMES: readonly SelectableWidgetName[] = [
  'CurrentListWidget',
  'PinnedListWidget',
  'ListProgressWidget',
];

export const WIDGET_BUNDLE_MAX_LISTS = 12;
export const WIDGET_BUNDLE_MAX_TASKS_PER_LIST = 10;

export interface WidgetSelectionState {
  selectedMode?: WidgetSelectionMode;
  selectedListId?: string;
  selectedChangedAt?: number;
  pickerOpen?: boolean;
}

export interface WidgetBundledListEntry {
  listId: string;
  listTitle: string;
  categoryEmoji: string;
  canEdit: boolean;
  isOwner: boolean;
  ownershipLabel: string;
  tasks: WidgetTaskItem[];
  doneCount: number;
  totalCount: number;
}

export interface ProgressBundledListSummary {
  listId: string;
  listTitle: string;
  categoryEmoji: string;
  canEdit: boolean;
  doneCount: number;
  totalCount: number;
  progressPercent: number;
  nextTaskText?: string;
}

export interface ListWidgetSnapshot extends WidgetSelectionState {
  widgetName?: SelectableWidgetName;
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
  /** Bounded bundle of switchable lists for the inline widget picker. */
  availableLists?: WidgetBundledListEntry[];
  /** Bounded cross-list Up Next (reminders) entry for the inline widget picker. */
  upNextEntry?: WidgetBundledListEntry;
  /** True when more active lists exist than fit in `availableLists`. */
  hasMoreLists?: boolean;
  /** Last active list ID so `Active List (Auto)` switches immediately inline. */
  autoListId?: string;
}

export interface ProgressWidgetSnapshot extends WidgetSelectionState {
  widgetName?: SelectableWidgetName;
  listId: string;
  listTitle: string;
  categoryEmoji?: string;
  canEdit: boolean;
  doneCount: number;
  totalCount: number;
  progressPercent: number;
  nextTaskText?: string;
  isLoggedIn: boolean;
  lastUpdated: number;
  /** Lightweight summary bundle (no task arrays) for the inline widget picker. */
  availableLists?: ProgressBundledListSummary[];
  /** True when more active lists exist than fit in `availableLists`. */
  hasMoreLists?: boolean;
  /** Last active list ID so `Active List (Auto)` switches immediately inline. */
  autoListId?: string;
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
  sortMode?: TaskSortMode;
  locale?: string;
}

const AGENDA_PRIORITY_RANK: Record<WidgetTaskItem['priority'], number> = {
  high: 3,
  medium: 2,
  low: 1,
  none: 0,
};

interface GroupedTodos {
  topLevelTasks: TodoItem[];
  subtasksByParent: Record<string, TodoItem[]>;
  doneCount: number;
  totalCount: number;
}

function groupTodosByParent(allTodos: readonly TodoItem[]): GroupedTodos {
  const topLevelTasks: TodoItem[] = [];
  const subtasksByParent: Record<string, TodoItem[]> = {};
  let doneCount = 0;

  for (const t of allTodos) {
    if (t.completed) doneCount++;
    if (t.parentId) {
      if (!subtasksByParent[t.parentId]) subtasksByParent[t.parentId] = [];
      subtasksByParent[t.parentId].push(t);
    } else {
      topLevelTasks.push(t);
    }
  }
  return { topLevelTasks, subtasksByParent, doneCount, totalCount: allTodos.length };
}

/** Open (not done, including pending-delete) subtasks from the flat list or nested on the task. */
function hasOpenWidgetSubtasks(
  task: TodoItem,
  flatSubtasks: readonly TodoItem[],
): true | undefined {
  const isOpen = (s: TodoItem) => !s.completed;
  return flatSubtasks.some(isOpen) || (task.subtasks ?? []).some(isOpen) ? true : undefined;
}

function formatSubtaskProgress(subtasks: readonly TodoItem[]): string | undefined {
  if (subtasks.length === 0) return undefined;
  const doneSub = subtasks.filter((s) => s.completed).length;
  return `${doneSub}/${subtasks.length}`;
}

interface WidgetTaskMapContext {
  now: number;
  locale?: string;
  includeSubtaskProgress: boolean;
}

function mapTodoToWidgetTask(
  task: TodoItem,
  subtasks: readonly TodoItem[],
  ctx: WidgetTaskMapContext,
): WidgetTaskItem {
  const isOverdue = Boolean(task.reminderAt && task.reminderAt < ctx.now);
  const reminderLabel = task.reminderAt
    ? formatWidgetReminderLabel(task.reminderAt, ctx.now, ctx.locale)
    : undefined;
  const base: WidgetTaskItem = {
    id: task.id,
    text: task.text,
    completed: false,
    priority: task.priority || 'none',
    recurrence: task.recurrence || 'none',
    ...(task.recurrenceAnchorAt != null ? { recurrenceAnchorAt: task.recurrenceAnchorAt } : {}),
    reminderAt: task.reminderAt,
    reminderLabel,
    isOverdue,
    isRunning: task.startedAt ? true : undefined,
    hasOpenSubtasks: hasOpenWidgetSubtasks(task, subtasks),
  };
  if (ctx.includeSubtaskProgress) {
    base.subtaskProgress = formatSubtaskProgress(subtasks);
  }
  return base;
}

/**
 * Builds standard snapshot props for CurrentListWidget or PinnedListWidget.
 */
export function buildListWidgetSnapshot(
  listMeta: TodoList | null | undefined,
  todos: TodoItem[] | null | undefined,
  options?: BuildSnapshotOptions,
): ListWidgetSnapshot {
  const now = options?.now ?? Date.now();
  const maxTasks = options?.maxTasks ?? 20;

  if (!listMeta) {
    return {
      listId: '',
      listTitle: 'sYnX',
      categoryEmoji: '📋',
      canEdit: false,
      isOwner: false,
      ownershipLabel: '',
      tasks: [],
      doneCount: 0,
      totalCount: 0,
      pendingOps: [],
      isLoggedIn: false,
      lastUpdated: now,
    };
  }

  const grouped = groupTodosByParent(todos || []);
  const openTopLevel = sortTasks(
    grouped.topLevelTasks.filter((t) => !t.completed),
    options?.sortMode ?? DEFAULT_TASK_SORT_MODE,
  );
  const mapCtx = { now, locale: options?.locale, includeSubtaskProgress: true };
  const widgetTasks = openTopLevel
    .slice(0, maxTasks)
    .map((t) => mapTodoToWidgetTask(t, grouped.subtasksByParent[t.id] || [], mapCtx));

  const isOwner = listMeta.isOwner !== false;
  const categoryEmoji = getCategoryEmoji(listMeta.category);

  return {
    listId: listMeta.id,
    // The widget header shows the emoji itself, so drop it from the name to avoid "📋 📋 Various".
    listTitle: stripLeadingCategoryEmoji(listMeta.name, categoryEmoji) || listMeta.name,
    categoryEmoji,
    canEdit: listMeta.canEdit !== false,
    isOwner,
    ownershipLabel: listOwnershipLabel(isOwner, listMeta.owner?.displayName),
    tasks: widgetTasks,
    doneCount: grouped.doneCount,
    totalCount: grouped.totalCount,
    pendingOps: [],
    isLoggedIn: true,
    lastUpdated: now,
  };
}

/**
 * Builds snapshot for Up Next reminders view (filters to tasks with future or overdue reminders).
 */
export function buildUpNextWidgetSnapshot(
  listMeta: TodoList | null | undefined,
  todos: TodoItem[] | null | undefined,
  options?: BuildSnapshotOptions,
): ListWidgetSnapshot {
  const now = options?.now ?? Date.now();
  const maxTasks = options?.maxTasks ?? 20;

  const base = buildListWidgetSnapshot(listMeta, todos, options);
  if (!base.isLoggedIn) return base;

  const allTodos = todos || [];
  const { subtasksByParent } = groupTodosByParent(allTodos);
  const mapCtx = { now, locale: options?.locale, includeSubtaskProgress: false };
  const reminderTasks = allTodos
    .filter((t) => !t.completed && t.reminderAt != null)
    .sort((a, b) => (a.reminderAt || 0) - (b.reminderAt || 0))
    .slice(0, maxTasks)
    .map((t) => mapTodoToWidgetTask(t, subtasksByParent[t.id] || [], mapCtx));

  return {
    ...base,
    listTitle: `${base.listTitle} — Up Next`,
    categoryEmoji: '⏰',
    tasks: reminderTasks,
  };
}

/**
 * Builds snapshot for ListProgressWidget (progress ring + next task).
 */
export function buildProgressWidgetSnapshot(
  listMeta: TodoList | null | undefined,
  todos: TodoItem[] | null | undefined,
  options?: { now?: number; sortMode?: TaskSortMode },
): ProgressWidgetSnapshot {
  const now = options?.now ?? Date.now();

  if (!listMeta) {
    return {
      listId: '',
      listTitle: 'sYnX',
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
  const openTasks = sortTasks(
    allTodos.filter((t) => !t.completed && !t.parentId),
    options?.sortMode ?? DEFAULT_TASK_SORT_MODE,
  );
  const categoryEmoji = getCategoryEmoji(listMeta.category);

  return {
    listId: listMeta.id,
    listTitle: listMeta.name,
    categoryEmoji,
    canEdit: listMeta.canEdit !== false,
    doneCount,
    totalCount,
    progressPercent,
    nextTaskText: openTasks.length > 0 ? openTasks[0].text : undefined,
    isLoggedIn: true,
    lastUpdated: now,
  };
}

export interface BuildWidgetBundleOptions {
  maxLists?: number;
  maxTasksPerList?: number;
  now?: number;
  locale?: string;
  getSortMode?: (listId: string) => TaskSortMode;
  prioritizeListIds?: readonly string[];
}

export interface WidgetListBundles {
  availableLists: WidgetBundledListEntry[];
  progressLists: ProgressBundledListSummary[];
  upNextEntry: WidgetBundledListEntry;
  hasMoreLists: boolean;
}

export function buildBundledListEntry(
  listMeta: TodoList,
  todos: TodoItem[] | null | undefined,
  options?: BuildSnapshotOptions,
): WidgetBundledListEntry {
  const snap = buildListWidgetSnapshot(listMeta, todos, {
    ...options,
    maxTasks: options?.maxTasks ?? WIDGET_BUNDLE_MAX_TASKS_PER_LIST,
  });
  return {
    listId: snap.listId,
    listTitle: snap.listTitle,
    categoryEmoji: snap.categoryEmoji,
    canEdit: snap.canEdit,
    isOwner: snap.isOwner,
    ownershipLabel: snap.ownershipLabel,
    tasks: snap.tasks,
    doneCount: snap.doneCount,
    totalCount: snap.totalCount,
  };
}

export function buildProgressBundledListSummary(
  listMeta: TodoList,
  todos: TodoItem[] | null | undefined,
  options?: { now?: number; sortMode?: TaskSortMode },
): ProgressBundledListSummary {
  const snap = buildProgressWidgetSnapshot(listMeta, todos, options);
  const categoryEmoji = getCategoryEmoji(listMeta.category);
  return {
    listId: snap.listId,
    listTitle: stripLeadingCategoryEmoji(listMeta.name, categoryEmoji) || listMeta.name,
    categoryEmoji,
    canEdit: snap.canEdit,
    doneCount: snap.doneCount,
    totalCount: snap.totalCount,
    progressPercent: snap.progressPercent,
    ...(snap.nextTaskText !== undefined ? { nextTaskText: snap.nextTaskText } : {}),
  };
}

interface UpNextCandidate {
  item: WidgetTaskItem;
  reminderAt: number;
}

function collectUpNextCandidates(
  entry: AgendaListEntry,
  mapCtx: WidgetTaskMapContext,
): UpNextCandidate[] {
  const list = entry.list;
  if (!list || list.isArchived) return [];
  const listEmoji = getCategoryEmoji(list.category);
  const listTitle = stripLeadingCategoryEmoji(list.name, listEmoji) || list.name;
  const canEdit = list.canEdit !== false;
  const { subtasksByParent } = groupTodosByParent(entry.todos || []);
  const results: UpNextCandidate[] = [];

  for (const task of entry.todos || []) {
    if (
      task.completed ||
      typeof task.reminderAt !== 'number' ||
      !Number.isFinite(task.reminderAt)
    ) {
      continue;
    }
    const item = mapTodoToWidgetTask(task, subtasksByParent[task.id] || [], mapCtx);
    results.push({
      reminderAt: task.reminderAt,
      item: { ...item, listId: list.id, listTitle, listEmoji, canEdit },
    });
  }
  return results;
}

/**
 * Builds the bounded cross-list Up Next (reminders) entry used by the unified
 * inline list picker and Slot 2's default view.
 */
export function buildCrossListUpNextEntry(
  entries: readonly AgendaListEntry[] | null | undefined,
  options?: { maxTasks?: number; now?: number; locale?: string },
): WidgetBundledListEntry {
  const now = options?.now ?? Date.now();
  const maxTasks = options?.maxTasks ?? WIDGET_BUNDLE_MAX_TASKS_PER_LIST;
  const mapCtx = { now, locale: options?.locale, includeSubtaskProgress: false };
  const candidates: UpNextCandidate[] = [];

  for (const entry of entries || []) {
    candidates.push(...collectUpNextCandidates(entry, mapCtx));
  }
  candidates.sort((a, b) => a.reminderAt - b.reminderAt || a.item.id.localeCompare(b.item.id));

  return {
    listId: '',
    listTitle: 'Up Next',
    categoryEmoji: '⏰',
    canEdit: true,
    isOwner: true,
    ownershipLabel: '',
    tasks: candidates.slice(0, maxTasks).map((c) => c.item),
    doneCount: 0,
    totalCount: candidates.length,
  };
}

function orderBundleEntries(
  activeEntries: readonly AgendaListEntry[],
  prioritizeListIds?: readonly string[],
): AgendaListEntry[] {
  if (!prioritizeListIds?.length) return [...activeEntries];
  const prioritySet = new Set(prioritizeListIds.filter(Boolean));
  const prioritized: AgendaListEntry[] = [];
  const rest: AgendaListEntry[] = [];
  for (const entry of activeEntries) {
    if (prioritySet.has(entry.list.id)) prioritized.push(entry);
    else rest.push(entry);
  }
  return [...prioritized, ...rest];
}

/**
 * Builds bounded multi-list bundles for both list widgets and progress widgets
 * in a single pass.
 */
export function buildWidgetListBundles(
  entries: readonly AgendaListEntry[] | null | undefined,
  options?: BuildWidgetBundleOptions,
): WidgetListBundles {
  const maxLists = options?.maxLists ?? WIDGET_BUNDLE_MAX_LISTS;
  const maxTasksPerList = options?.maxTasksPerList ?? WIDGET_BUNDLE_MAX_TASKS_PER_LIST;
  const now = options?.now ?? Date.now();
  const activeEntries = (entries || []).filter((e) => e?.list && !e.list.isArchived);
  const ordered = orderBundleEntries(activeEntries, options?.prioritizeListIds);
  const capped = ordered.slice(0, maxLists);

  const availableLists = capped.map((entry) =>
    buildBundledListEntry(entry.list, entry.todos, {
      maxTasks: maxTasksPerList,
      now,
      locale: options?.locale,
      sortMode: options?.getSortMode?.(entry.list.id) ?? DEFAULT_TASK_SORT_MODE,
    }),
  );
  const progressLists = capped.map((entry) =>
    buildProgressBundledListSummary(entry.list, entry.todos, {
      now,
      sortMode: options?.getSortMode?.(entry.list.id) ?? DEFAULT_TASK_SORT_MODE,
    }),
  );
  const upNextEntry = buildCrossListUpNextEntry(activeEntries, {
    maxTasks: maxTasksPerList,
    now,
    locale: options?.locale,
  });

  return {
    availableLists,
    progressLists,
    upNextEntry,
    hasMoreLists: activeEntries.length > maxLists,
  };
}

/**
 * Returns the local end-of-day (exclusive) epoch ms for the calendar day containing `now`.
 */
export function getLocalEndOfDayMs(now: number): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0).getTime();
}

interface AgendaCandidate {
  item: WidgetTaskItem;
  createdAt: number;
}

function isDueByEndOfDay(task: TodoItem, endOfTodayMs: number): boolean {
  if (task.completed) return false;
  if (
    typeof task.reminderAt !== 'number' ||
    !Number.isFinite(task.reminderAt) ||
    task.reminderAt <= 0
  ) {
    return false;
  }
  return task.reminderAt < endOfTodayMs;
}

function collectAgendaCandidates(
  entry: AgendaListEntry | null | undefined,
  includeSharedLists: boolean,
  endOfTodayMs: number,
  mapCtx: WidgetTaskMapContext,
): AgendaCandidate[] {
  const list = entry?.list;
  if (!list || list.isArchived) return [];
  if (!includeSharedLists && list.isOwner === false) return [];

  const listEmoji = getCategoryEmoji(list.category);
  const listTitle = stripLeadingCategoryEmoji(list.name, listEmoji) || list.name;
  const canEdit = list.canEdit !== false;
  const grouped = groupTodosByParent(entry.todos || []);
  const results: AgendaCandidate[] = [];

  for (const t of grouped.topLevelTasks) {
    if (!isDueByEndOfDay(t, endOfTodayMs)) continue;
    const item = mapTodoToWidgetTask(t, grouped.subtasksByParent[t.id] || [], mapCtx);
    results.push({
      createdAt: typeof t.createdAt === 'number' && Number.isFinite(t.createdAt) ? t.createdAt : 0,
      item: { ...item, listId: list.id, listTitle, listEmoji, canEdit },
    });
  }
  return results;
}

function compareAgendaCandidates(a: AgendaCandidate, b: AgendaCandidate): number {
  const overdueDiff = Number(Boolean(b.item.isOverdue)) - Number(Boolean(a.item.isOverdue));
  if (overdueDiff !== 0) return overdueDiff;

  const timeDiff = (a.item.reminderAt ?? 0) - (b.item.reminderAt ?? 0);
  if (timeDiff !== 0) return timeDiff;

  const prioDiff = AGENDA_PRIORITY_RANK[b.item.priority] - AGENDA_PRIORITY_RANK[a.item.priority];
  if (prioDiff !== 0) return prioDiff;

  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.item.id.localeCompare(b.item.id);
}

/**
 * Builds snapshot for AgendaWidget (overdue and due-today incomplete tasks across active lists).
 */
export function buildAgendaWidgetSnapshot(
  entries: readonly AgendaListEntry[] | null | undefined,
  options?: BuildAgendaSnapshotOptions,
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
  const mapCtx = { now, locale: options?.locale, includeSubtaskProgress: true };
  const candidates: AgendaCandidate[] = [];
  for (const entry of entries || []) {
    candidates.push(...collectAgendaCandidates(entry, includeSharedLists, endOfTodayMs, mapCtx));
  }
  candidates.sort(compareAgendaCandidates);

  let overdueCount = 0;
  let todayCount = 0;
  for (const c of candidates) {
    if (c.item.isOverdue) overdueCount++;
    else todayCount++;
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
