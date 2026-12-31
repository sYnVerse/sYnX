import { AppState, Platform } from 'react-native';
import type { QueryClient } from '@tanstack/react-query';
import { addUserInteractionListener } from 'expo-widgets';
import currentListWidget, {
  initialSnapshot as initialCurrentSnapshot,
} from '../widgets/CurrentListWidget';
import pinnedListWidget, {
  initialSnapshot as initialPinnedSnapshot,
} from '../widgets/PinnedListWidget';
import listProgressWidget, { initialProgressSnapshot } from '../widgets/ListProgressWidget';
import agendaWidget, { initialAgendaSnapshot } from '../widgets/AgendaWidget';
import {
  getAgendaIncludeSharedLists,
  getDefaultWidgetSelection,
  getLastActiveListId,
  getPinnedWidgetConfig,
  getWidgetSelectionsState,
  setLastActiveListId,
  setPinnedWidgetConfig,
  setWidgetSelection,
  type WidgetSelectionConfig,
} from './widgetPreferences';
import {
  WIDGET_UNDO_WINDOW_MS,
  buildAgendaWidgetSnapshot,
  buildListWidgetSnapshot,
  buildUpNextWidgetSnapshot,
  buildProgressWidgetSnapshot,
  buildWidgetListBundles,
  extractPendingWidgetOps,
  extractReplayableWidgetOps,
  reconcileWidgetPendingOps,
  toNativeWidgetProps,
  removeHandledWidgetOps,
  mergePendingOpsIntoAgendaSnapshot,
  mergePendingOpsIntoSnapshot,
  applyReplayedWidgetOpsToTodos,
  resolveTaskSortMode,
  fromWidgetPendingOp,
  type AgendaListEntry,
  type AgendaWidgetSnapshot,
  type ListWidgetSnapshot,
  type OutboxReplayOutcome,
  type ProgressWidgetSnapshot,
  type SelectableWidgetName,
  type TaskSortMode,
  type WidgetBundledListEntry,
  type WidgetListBundles,
  type WidgetPendingOp,
  type WidgetReplayOutcome,
  type WidgetSelectionMode,
  type WidgetTaskItem,
  type TodoItem,
  type TodoList,
  API_ENDPOINTS,
} from '../shared';
import { callMobileApi } from '../api/callMobileApi';
import { getActiveAccountId, secureSessionStore } from '../api/client';
import { MOBILE_VERSION } from '../constants/version';
import type { DeviceDiagnostics } from '../utils/clipboard';
import { reconcileOutboxOutcomes, replayOutboxOp } from './offlineOutbox';
import {
  getTaskSortPreferences,
  loadTaskSortPreferences,
  subscribeTaskSortPreferences,
} from './taskSortPreferences';

let isDrainingOps = false;
let drainRequestedWhileBusy = false;
let syncDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let undoExpiryTimer: ReturnType<typeof setTimeout> | null = null;

type ListWidgetHandle = typeof currentListWidget;

export interface WidgetSyncOptions {
  /** Flush pending check-offs immediately instead of keeping them in place for the undo window. */
  flushPendingUndo?: boolean;
  /** Wall-clock override (ms), mainly for deterministic tests. */
  now?: number;
  /** True when syncing immediately after an explicit account switch, bypassing cold-start snapshot fallback. */
  isAccountSwitch?: boolean;
  /** Optional observer invoked when a drain/sync step catches an error (used by diagnostics). */
  onError?: (scope: string, error: unknown) => void;
}

export interface WidgetPreRefreshSnapshot {
  snapshotReadable: boolean;
  listId?: string | null;
  listTitle?: string | null;
  itemCount?: number;
  doneCount?: number;
  totalCount?: number;
  pendingOpsCount: number;
  lastUpdated: number | null;
  error?: string;
}

export interface WidgetDiagnosticEntry {
  widgetName: 'CurrentListWidget' | 'PinnedListWidget' | 'AgendaWidget' | 'ListProgressWidget';
  snapshotReadable: boolean;
  isLoggedIn?: boolean;
  selectedMode?: WidgetSelectionMode;
  listId?: string | null;
  listTitle?: string | null;
  itemCount?: number;
  doneCount?: number;
  totalCount?: number;
  pendingOpsCount: number;
  lastUpdated: number | null;
  error?: string;
  before?: WidgetPreRefreshSnapshot;
}

export interface WidgetDiagnosticsReport {
  timestamp: string;
  appVersion: string;
  device?: DeviceDiagnostics;
  drainError?: string;
  syncError?: string;
  widgets: {
    currentListWidget: WidgetDiagnosticEntry;
    pinnedListWidget: WidgetDiagnosticEntry;
    agendaWidget: WidgetDiagnosticEntry;
    listProgressWidget: WidgetDiagnosticEntry;
  };
  summary: string;
}

export interface RefreshWidgetsWithDiagnosticsOptions {
  /** Optional device/OS info (e.g. from `getDeviceDiagnostics()` in `utils/clipboard`). */
  device?: DeviceDiagnostics;
  /** Wall-clock override (ms), mainly for deterministic tests. */
  now?: number;
}

/**
 * Resets all widgets to the logged-out state (used on logout).
 */
export function resetWidgetsLoggedOut(): void {
  try {
    currentListWidget.updateSnapshot(toNativeWidgetProps(initialCurrentSnapshot));
    pinnedListWidget.updateSnapshot(toNativeWidgetProps(initialPinnedSnapshot));
    listProgressWidget.updateSnapshot(toNativeWidgetProps(initialProgressSnapshot));
    agendaWidget.updateSnapshot(toNativeWidgetProps(initialAgendaSnapshot));
  } catch (e) {
    console.warn('[widgetSync] Error resetting widgets to logged-out state:', e);
  }
}

// Number of in-flight startup waits for native widget snapshots to become readable.
let awaitingNativeSnapshotCount = 0;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function getRecordProp(value: unknown, key: string): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  const nested = value[key];
  return isRecord(nested) ? nested : null;
}

function getWidgetErrorMessage(err: unknown): string | undefined {
  if (err instanceof Error) return err.message;
  return isRecord(err) && typeof err.message === 'string' ? err.message : undefined;
}

function isRemovedListError(err: unknown): boolean {
  const response = getRecordProp(err, 'response');
  const status = response?.status;
  const data = getRecordProp(response, 'data');
  return status === 404 || (status === 403 && data?.requiresAuth !== true);
}

function readWidgetSnapshot(widget: {
  getSnapshot?: () => unknown;
}): Record<string, unknown> | null {
  if (Platform.OS !== 'android') return null;
  try {
    const snap: unknown = widget.getSnapshot?.();
    return isRecord(snap) ? snap : null;
  } catch {
    return null;
  }
}

function isBundledListEntry(value: unknown): value is WidgetBundledListEntry {
  return (
    isRecord(value) &&
    typeof value.listId === 'string' &&
    typeof value.listTitle === 'string' &&
    typeof value.categoryEmoji === 'string' &&
    typeof value.canEdit === 'boolean' &&
    typeof value.isOwner === 'boolean' &&
    typeof value.ownershipLabel === 'string' &&
    Array.isArray(value.tasks) &&
    typeof value.doneCount === 'number' &&
    typeof value.totalCount === 'number'
  );
}

function readPrevListBundleFields(
  prevSnap: Record<string, unknown> | null,
): Pick<ListWidgetSnapshot, 'availableLists' | 'upNextEntry' | 'hasMoreLists'> {
  return {
    ...(Array.isArray(prevSnap?.availableLists)
      ? { availableLists: prevSnap.availableLists.filter(isBundledListEntry) }
      : {}),
    ...(isBundledListEntry(prevSnap?.upNextEntry) ? { upNextEntry: prevSnap.upNextEntry } : {}),
    ...(typeof prevSnap?.hasMoreLists === 'boolean' ? { hasMoreLists: prevSnap.hasMoreLists } : {}),
  };
}

function isValidSelectionMode(value: unknown): value is WidgetSelectionMode {
  return value === 'auto' || value === 'up-next' || value === 'list';
}

function readSelectionFromSnapshot(
  prevSnap: Record<string, unknown> | null,
): WidgetSelectionConfig | null {
  if (!prevSnap || !isValidSelectionMode(prevSnap.selectedMode)) return null;
  const changedAt =
    typeof prevSnap.selectedChangedAt === 'number' && Number.isFinite(prevSnap.selectedChangedAt)
      ? prevSnap.selectedChangedAt
      : 0;
  if (changedAt <= 0) return null;
  const listId =
    typeof prevSnap.selectedListId === 'string' && prevSnap.selectedListId.trim().length > 0
      ? prevSnap.selectedListId.trim()
      : undefined;
  if (prevSnap.selectedMode === 'list' && !listId) return null;
  return {
    selectedMode: prevSnap.selectedMode,
    ...(listId ? { selectedListId: listId } : {}),
    selectedChangedAt: changedAt,
  };
}

interface ReconcileSelectionParams {
  widgetName: SelectableWidgetName;
  stored: WidgetSelectionConfig;
  prevSnap: Record<string, unknown> | null;
  accountId?: string;
  isAccountSwitch?: boolean;
}

/**
 * Reconciles the persisted widget selection against the native widget snapshot
 * using `selectedChangedAt`. If the user switched lists directly on the home
 * screen while backgrounded/offline, adopt and persist that newer choice.
 */
async function reconcileWidgetSelectionWithSnapshot(
  params: ReconcileSelectionParams,
): Promise<WidgetSelectionConfig> {
  if (params.isAccountSwitch) return params.stored;
  const snapSel = readSelectionFromSnapshot(params.prevSnap);
  if (!snapSel || snapSel.selectedChangedAt <= params.stored.selectedChangedAt) {
    return params.stored;
  }
  await setWidgetSelection(params.widgetName, snapSel, params.accountId);
  return snapSel;
}

function resolvePickerOpenForWrite(
  prevSnap: Record<string, unknown> | null,
  options?: WidgetSyncOptions,
): boolean {
  if (options?.flushPendingUndo || options?.isAccountSwitch) return false;
  return prevSnap?.pickerOpen === true;
}

/**
 * Writes a freshly built list snapshot to a widget without losing taps that
 * are still waiting to be replayed or breaking row order during the undo window.
 */
function writeListWidgetSnapshot(
  widget: ListWidgetHandle,
  snapshot: ListWidgetSnapshot,
  options?: WidgetSyncOptions,
): void {
  const prevSnap = readWidgetSnapshot(widget);
  // Cold start can briefly return null from getSnapshot(). Writing over that
  // would clobber SharedPreferences rows that still hold pending check-offs.
  // Only skip while the launch wait is still running; the sync that follows it
  // rewrites the widget, and a widget that is still empty afterwards is new.
  if (Platform.OS === 'android' && prevSnap == null && awaitingNativeSnapshotCount > 0) {
    console.warn('[widgetSync] Skipping widget write; native snapshot unreadable');
    return;
  }
  const queued = extractReplayableWidgetOps(prevSnap);
  const merged = mergePendingOpsIntoSnapshot(snapshot, queued, {
    previousSnapshot: prevSnap,
    now: options?.now,
    undoWindowMs: options?.flushPendingUndo ? 0 : WIDGET_UNDO_WINDOW_MS,
  });
  widget.updateSnapshot(toNativeWidgetProps(merged));
}

function writeAgendaWidgetSnapshot(
  snapshot: AgendaWidgetSnapshot,
  options?: WidgetSyncOptions,
): void {
  if (options?.isAccountSwitch) {
    agendaWidget.updateSnapshot(toNativeWidgetProps(snapshot));
    return;
  }
  const prevSnap = readWidgetSnapshot(agendaWidget);
  if (Platform.OS === 'android' && prevSnap == null && awaitingNativeSnapshotCount > 0) {
    console.warn('[widgetSync] Skipping agenda widget write; native snapshot unreadable');
    return;
  }
  const queued = extractReplayableWidgetOps(prevSnap);
  const merged = mergePendingOpsIntoAgendaSnapshot(snapshot, queued, {
    previousSnapshot: prevSnap,
    now: options?.now,
    undoWindowMs: options?.flushPendingUndo ? 0 : WIDGET_UNDO_WINDOW_MS,
  });
  agendaWidget.updateSnapshot(toNativeWidgetProps(merged));
}

function getLatestPendingCompletedAt(tasks: unknown): number | null {
  if (!Array.isArray(tasks)) return null;
  let latest: number | null = null;
  for (const item of tasks) {
    const pendingAt = isRecord(item) ? item.pendingCompletedAt : undefined;
    if (typeof pendingAt === 'number' && (latest === null || pendingAt > latest)) {
      latest = pendingAt;
    }
  }
  return latest;
}

function hasActivePendingWidgetTasks(): boolean {
  return (
    getLatestPendingCompletedAt(readWidgetSnapshot(currentListWidget)?.tasks) !== null ||
    getLatestPendingCompletedAt(readWidgetSnapshot(pinnedListWidget)?.tasks) !== null ||
    getLatestPendingCompletedAt(readWidgetSnapshot(agendaWidget)?.tasks) !== null
  );
}

/**
 * Removes handled ops from a widget's queue. Re-reads the stored snapshot so
 * taps made while the replay was running are kept, and keeps checked rows in
 * place until the ~5-second undo window ends (or is flushed on app open).
 */
function readTypedWidgetSnapshot<T>(widget: { getSnapshot?: () => T | null }): T | null {
  if (Platform.OS !== 'android') return null;
  try {
    const snap = widget.getSnapshot?.();
    return snap && typeof snap === 'object' ? snap : null;
  } catch {
    return null;
  }
}

function flushWidgetTasksArray(
  tasks: WidgetTaskItem[] | undefined,
  shouldFlushRows: boolean,
  handledCompletedIds: Set<string>,
  remainingTodoIds: Set<string>,
  restoreOpenSubtasksIds?: Set<string>,
): WidgetTaskItem[] | undefined {
  if (!Array.isArray(tasks)) return tasks;
  return tasks.flatMap((rawTask: WidgetTaskItem) => {
    if (rawTask && restoreOpenSubtasksIds?.has(rawTask.id) && !remainingTodoIds.has(rawTask.id)) {
      const restored = { ...rawTask, completed: false, hasOpenSubtasks: true };
      delete restored.pendingCompletedAt;
      return [restored];
    }
    if (
      shouldFlushRows &&
      rawTask &&
      typeof rawTask.pendingCompletedAt === 'number' &&
      handledCompletedIds.has(rawTask.id) &&
      !remainingTodoIds.has(rawTask.id)
    ) {
      if (!rawTask.recurrence || rawTask.recurrence === 'none') {
        return [];
      }
      const restored = { ...rawTask, completed: false };
      delete restored.pendingCompletedAt;
      return [restored];
    }
    return [rawTask];
  });
}

function flushBundledEntryTasks(
  entry: WidgetBundledListEntry,
  shouldFlushRows: boolean,
  handledCompletedIds: Set<string>,
  remainingTodoIds: Set<string>,
  restoreOpenSubtasksIds?: Set<string>,
): WidgetBundledListEntry {
  const nextTasks = flushWidgetTasksArray(
    entry.tasks,
    shouldFlushRows,
    handledCompletedIds,
    remainingTodoIds,
    restoreOpenSubtasksIds,
  );
  return { ...entry, tasks: nextTasks ?? [] };
}

function clearHandledWidgetOps<
  T extends {
    tasks?: WidgetTaskItem[];
    pendingOps?: WidgetPendingOp[];
    availableLists?: WidgetBundledListEntry[];
    upNextEntry?: WidgetBundledListEntry;
  },
>(
  widget: { getSnapshot?: () => T | null; updateSnapshot: (props: T) => void },
  handled: WidgetPendingOp[],
  options?: WidgetSyncOptions & { restoreOpenSubtasksIds?: Set<string> },
): void {
  if (!handled.length) return;
  const snap = readTypedWidgetSnapshot(widget);
  if (!snap || !Array.isArray(snap.pendingOps) || snap.pendingOps.length === 0) return;

  const now = options?.now ?? Date.now();
  const remaining = removeHandledWidgetOps(extractPendingWidgetOps(snap), handled);
  const remainingTodoIds = new Set(remaining.map((o) => o.todoId));
  const restoreOpenSubtasksIds = options?.restoreOpenSubtasksIds;
  const handledCompletedIds = new Set(
    handled
      .filter((o) => o.completed && !restoreOpenSubtasksIds?.has(o.todoId))
      .map((o) => o.todoId),
  );
  const latestPendingAt = getLatestPendingCompletedAt(snap.tasks);
  const shouldFlushRows =
    Boolean(options?.flushPendingUndo) ||
    (latestPendingAt !== null && latestPendingAt + WIDGET_UNDO_WINDOW_MS <= now);
  const hasRestores = Boolean(restoreOpenSubtasksIds && restoreOpenSubtasksIds.size > 0);

  const shouldUpdateRows = shouldFlushRows || hasRestores;
  const nextTasks = shouldUpdateRows
    ? flushWidgetTasksArray(
        snap.tasks,
        shouldFlushRows,
        handledCompletedIds,
        remainingTodoIds,
        restoreOpenSubtasksIds,
      )
    : snap.tasks;
  const nextAvailableLists =
    shouldUpdateRows && Array.isArray(snap.availableLists)
      ? snap.availableLists.map((entry) =>
          flushBundledEntryTasks(
            entry,
            shouldFlushRows,
            handledCompletedIds,
            remainingTodoIds,
            restoreOpenSubtasksIds,
          ),
        )
      : snap.availableLists;
  const nextUpNextEntry =
    shouldUpdateRows && snap.upNextEntry
      ? flushBundledEntryTasks(
          snap.upNextEntry,
          shouldFlushRows,
          handledCompletedIds,
          remainingTodoIds,
          restoreOpenSubtasksIds,
        )
      : snap.upNextEntry;

  widget.updateSnapshot(
    toNativeWidgetProps({
      ...snap,
      tasks: nextTasks,
      pendingOps: remaining,
      ...(nextAvailableLists !== undefined ? { availableLists: nextAvailableLists } : {}),
      ...(nextUpNextEntry !== undefined ? { upNextEntry: nextUpNextEntry } : {}),
    }),
  );
}

/**
 * Replays every checkoff queued in the Current and Pinned list widgets
 * (stored in Android SharedPreferences and read with getSnapshot()).
 *
 * Routes replay and terminal reconciliation through the unified offline outbox
 * while keeping Android Glance snapshot storage and the ~5-second undo window.
 * Ops that fail for a temporary reason stay queued for the next drain.
 */
export async function drainAndReplayPendingWidgetOps(
  queryClient?: QueryClient,
  options?: WidgetSyncOptions,
): Promise<void> {
  if (Platform.OS !== 'android') {
    return;
  }
  if (isDrainingOps) {
    drainRequestedWhileBusy = true;
    return;
  }

  isDrainingOps = true;
  try {
    do {
      drainRequestedWhileBusy = false;

      const allOps = [
        ...extractReplayableWidgetOps(readWidgetSnapshot(currentListWidget)),
        ...extractReplayableWidgetOps(readWidgetSnapshot(pinnedListWidget)),
        ...extractReplayableWidgetOps(readWidgetSnapshot(agendaWidget)),
      ];
      if (allOps.length === 0) continue;

      // Replay only the latest action per task, but clear every queued copy of it.
      const reconciled = reconcileWidgetPendingOps(allOps);
      const outboxOutcomes: OutboxReplayOutcome[] = [];
      const widgetOutcomes: WidgetReplayOutcome[] = [];

      for (const widgetOp of reconciled) {
        const outboxOp = fromWidgetPendingOp(widgetOp);
        const outcome = await replayOutboxOp(outboxOp);
        outboxOutcomes.push(outcome);
        if (outcome.status === 'applied') {
          widgetOutcomes.push({ op: widgetOp, status: 'applied', todo: outcome.todo });
        } else if (outcome.status === 'open_subtasks') {
          widgetOutcomes.push({
            op: widgetOp,
            status: 'open_subtasks',
            ...(outcome.openSubtaskCount ? { openSubtaskCount: outcome.openSubtaskCount } : {}),
          });
        } else if (outcome.status === 'retry') {
          widgetOutcomes.push({ op: widgetOp, status: 'retry' });
        } else {
          widgetOutcomes.push({ op: widgetOp, status: 'rejected' });
        }
      }

      const handledTodoIds = new Set(
        outboxOutcomes.filter((o) => o.status !== 'retry').map((o) => o.op.todoId),
      );
      const handled = allOps.filter((op) => handledTodoIds.has(op.todoId));

      const restoreOpenSubtasksIds = new Set(
        outboxOutcomes.filter((o) => o.status === 'open_subtasks').map((o) => o.op.todoId),
      );

      if (queryClient) {
        // Apply optimistic fallback patch for applied outcomes even when the server
        // response omits `todo` (or before the background refetch settles).
        const appliedByList = new Map<string, WidgetReplayOutcome[]>();
        for (const outcome of widgetOutcomes) {
          if (outcome.status === 'applied') {
            const list = appliedByList.get(outcome.op.listId) ?? [];
            list.push(outcome);
            appliedByList.set(outcome.op.listId, list);
          }
        }
        for (const [listId, listOutcomes] of appliedByList) {
          queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
            applyReplayedWidgetOpsToTodos(old, listOutcomes),
          );
          queryClient.setQueryData<TodoItem[]>(['active_list_todos_preview', listId], (old) =>
            applyReplayedWidgetOpsToTodos(old, listOutcomes),
          );
        }
      }

      clearHandledWidgetOps(currentListWidget, handled, {
        ...options,
        restoreOpenSubtasksIds,
      });
      clearHandledWidgetOps(pinnedListWidget, handled, {
        ...options,
        restoreOpenSubtasksIds,
      });
      clearHandledWidgetOps(agendaWidget, handled, {
        ...options,
        restoreOpenSubtasksIds,
      });

      const hasRejectedOrConflict = outboxOutcomes.some(
        (o) => o.status === 'rejected' || o.status === 'conflict',
      );
      await reconcileOutboxOutcomes(outboxOutcomes, {
        queryClient,
        // Trigger widget refresh when rejected/conflict outcomes stale-out cached rows.
        syncWidgets: hasRejectedOrConflict ? () => syncAllWidgets(queryClient, options) : undefined,
      });
    } while (drainRequestedWhileBusy);
  } catch (e) {
    console.warn('[widgetSync] Error draining widget pending ops:', e);
    options?.onError?.('drain', e);
  } finally {
    isDrainingOps = false;
  }
}

type ResolveListMetaResult =
  | { status: 'found'; list: TodoList }
  | { status: 'removed' }
  | { status: 'error'; error?: unknown };

async function resolveListMetaWithStatus(
  listId: string,
  queryClient?: QueryClient,
): Promise<ResolveListMetaResult> {
  if (queryClient) {
    const cached = queryClient.getQueryData<TodoList>(['list_meta', listId]);
    if (cached) return { status: 'found', list: cached };

    // Check if it exists in the lists list queries
    const listsAll = queryClient.getQueryData<TodoList[]>(['lists', 'all']);
    const foundAll = listsAll?.find((l) => l.id === listId);
    if (foundAll) {
      queryClient.setQueryData(['list_meta', listId], foundAll);
      return { status: 'found', list: foundAll };
    }

    const listsGeneric = queryClient.getQueryData<TodoList[]>(['lists']);
    const foundGeneric = listsGeneric?.find((l) => l.id === listId);
    if (foundGeneric) {
      queryClient.setQueryData(['list_meta', listId], foundGeneric);
      return { status: 'found', list: foundGeneric };
    }
  }

  // If no auth token, avoid making unauthenticated API calls
  const token = await secureSessionStore.getAccessToken();
  if (!token) return { status: 'error', error: 'Not signed in' };

  try {
    const res = await callMobileApi<{ list?: TodoList }>(API_ENDPOINTS.lists.get(listId));
    const list = res.data?.list;
    if (list) {
      queryClient?.setQueryData(['list_meta', listId], list);
      return { status: 'found', list };
    }
  } catch (err: unknown) {
    if (isRemovedListError(err)) {
      return { status: 'removed' };
    }
    console.warn(
      `[widgetSync] Failed to resolve list meta for ${listId}:`,
      getWidgetErrorMessage(err),
    );
    return { status: 'error', error: err };
  }

  return { status: 'error', error: 'Failed to resolve list metadata' };
}

/**
 * Resolves list metadata from React Query cache if present; otherwise fetches from API.
 */
export async function resolveListMeta(
  listId: string,
  queryClient?: QueryClient,
): Promise<TodoList | null> {
  const result = await resolveListMetaWithStatus(listId, queryClient);
  return result.status === 'found' ? result.list : null;
}

/**
 * Resolves list todos from React Query cache if present; otherwise fetches from API.
 */
export async function resolveListTodos(
  listId: string,
  queryClient?: QueryClient,
): Promise<TodoItem[]> {
  if (queryClient) {
    const cached = queryClient.getQueryData<TodoItem[]>(['todos', listId]);
    if (cached) return cached;

    const preview = queryClient.getQueryData<TodoItem[]>(['active_list_todos_preview', listId]);
    if (preview) {
      queryClient.setQueryData(['todos', listId], preview);
      return preview;
    }
  }

  const token = await secureSessionStore.getAccessToken();
  if (!token) return [];

  try {
    const res = await callMobileApi<{ todos?: TodoItem[] }>(API_ENDPOINTS.todos.list(listId));
    const todos = res.data?.todos || [];
    queryClient?.setQueryData(['todos', listId], todos);
    return todos;
  } catch (err: unknown) {
    console.warn(`[widgetSync] Failed to resolve todos for ${listId}:`, getWidgetErrorMessage(err));
    return [];
  }
}

/**
 * The sort a list uses in the app: its own override if set, otherwise the
 * app-wide setting (Reminder Time by default). Widgets use it so they show
 * tasks in the same order as the app.
 */
async function resolveWidgetSortMode(listId: string): Promise<TaskSortMode> {
  await loadTaskSortPreferences();
  const prefs = getTaskSortPreferences();
  return resolveTaskSortMode(prefs.appDefault, prefs.overrides[listId]);
}

function writeAutoCurrentAndProgress(params: {
  meta: TodoList;
  todos: TodoItem[];
  sortMode: TaskSortMode;
  updateCurrent: boolean;
  updateProgress: boolean;
  currentSel: WidgetSelectionConfig;
  progressSel: WidgetSelectionConfig;
  currentPrevSnap: Record<string, unknown> | null;
  progressPrevSnap: Record<string, unknown> | null;
  options?: WidgetSyncOptions;
}): void {
  const { meta, todos, sortMode, options } = params;
  if (params.updateCurrent) {
    writeListWidgetSnapshot(
      currentListWidget,
      {
        ...buildListWidgetSnapshot(meta, todos, { sortMode, now: options?.now }),
        widgetName: 'CurrentListWidget',
        selectedMode: 'auto',
        selectedListId: '',
        selectedChangedAt: params.currentSel.selectedChangedAt,
        autoListId: meta.id,
        ...readPrevListBundleFields(params.currentPrevSnap),
        pickerOpen: resolvePickerOpenForWrite(params.currentPrevSnap, options),
      },
      options,
    );
  }
  if (!params.updateProgress) return;
  const progressSnap: ProgressWidgetSnapshot = {
    ...buildProgressWidgetSnapshot(meta, todos, { sortMode, now: options?.now }),
    widgetName: 'ListProgressWidget',
    selectedMode: 'auto',
    selectedListId: '',
    selectedChangedAt: params.progressSel.selectedChangedAt,
    autoListId: meta.id,
    ...(Array.isArray(params.progressPrevSnap?.availableLists)
      ? {
          availableLists: params.progressPrevSnap
            .availableLists as ProgressWidgetSnapshot['availableLists'],
        }
      : {}),
    ...(typeof params.progressPrevSnap?.hasMoreLists === 'boolean'
      ? { hasMoreLists: params.progressPrevSnap.hasMoreLists }
      : {}),
    pickerOpen: resolvePickerOpenForWrite(params.progressPrevSnap, options),
  };
  try {
    listProgressWidget.updateSnapshot(toNativeWidgetProps(progressSnap));
  } catch (err) {
    console.warn('[widgetSync] Error syncing progress widget snapshot:', err);
    options?.onError?.('ListProgressWidget', err);
  }
}

function resetAutoWidgets(
  updateCurrent: boolean,
  updateProgress: boolean,
  options?: WidgetSyncOptions,
): void {
  if (updateCurrent) {
    currentListWidget.updateSnapshot(toNativeWidgetProps(initialCurrentSnapshot));
  }
  if (!updateProgress) return;
  try {
    listProgressWidget.updateSnapshot(toNativeWidgetProps(initialProgressSnapshot));
  } catch (err) {
    console.warn('[widgetSync] Error resetting progress widget snapshot:', err);
    options?.onError?.('ListProgressWidget', err);
  }
}

async function resolveActiveFallbackList(
  excludedId: string,
  queryClient?: QueryClient,
): Promise<TodoList | undefined> {
  const cached = queryClient
    ?.getQueryData<TodoList[]>(['lists', 'all'])
    ?.find((l) => !l.isArchived && l.id !== excludedId);
  if (cached) return cached;
  const token = await secureSessionStore.getAccessToken();
  if (!token) return undefined;
  try {
    const res = await callMobileApi<{ lists?: TodoList[] }>(API_ENDPOINTS.lists.list());
    return (res.data?.lists || []).find((l) => !l.isArchived && l.id !== excludedId);
  } catch {
    return undefined;
  }
}

/**
 * Syncs the active list to CurrentListWidget and ListProgressWidget snapshots
 * for whichever of those widgets is currently in `auto` mode.
 */
export async function syncActiveList(
  listId?: string | null,
  providedMeta?: TodoList,
  providedTodos?: TodoItem[],
  queryClient?: QueryClient,
  options?: WidgetSyncOptions,
): Promise<void> {
  try {
    const targetId = listId || (await getLastActiveListId());
    if (!targetId) return;

    const accountId = (await getActiveAccountId().catch(() => null)) ?? undefined;
    const selectionsState = await getWidgetSelectionsState(accountId);
    const currentPrevSnap = readWidgetSnapshot(currentListWidget);
    const progressPrevSnap = readWidgetSnapshot(listProgressWidget);
    const storedSelections = selectionsState.status === 'ok' ? selectionsState.selections : {};

    const [currentSel, progressSel] = await Promise.all([
      reconcileWidgetSelectionWithSnapshot({
        widgetName: 'CurrentListWidget',
        stored:
          storedSelections.CurrentListWidget ?? getDefaultWidgetSelection('CurrentListWidget'),
        prevSnap: currentPrevSnap,
        accountId,
        isAccountSwitch: options?.isAccountSwitch,
      }),
      reconcileWidgetSelectionWithSnapshot({
        widgetName: 'ListProgressWidget',
        stored:
          storedSelections.ListProgressWidget ?? getDefaultWidgetSelection('ListProgressWidget'),
        prevSnap: progressPrevSnap,
        accountId,
        isAccountSwitch: options?.isAccountSwitch,
      }),
    ]);

    const updateCurrent = currentSel.selectedMode === 'auto';
    const updateProgress = progressSel.selectedMode === 'auto';
    if (!updateCurrent && !updateProgress) return;

    const metaResult = providedMeta
      ? ({ status: 'found', list: providedMeta } as const)
      : await resolveListMetaWithStatus(targetId, queryClient);
    if (metaResult.status === 'error') {
      options?.onError?.(
        'CurrentListWidget',
        metaResult.error ?? 'Failed to resolve active list metadata',
      );
      return;
    }

    if (metaResult.status === 'removed' || metaResult.list.isArchived) {
      const fallbackList = await resolveActiveFallbackList(targetId, queryClient);
      if (metaResult.status === 'removed') {
        await setLastActiveListId(fallbackList?.id ?? null);
      }
      if (!fallbackList) {
        resetAutoWidgets(updateCurrent, updateProgress, options);
        return;
      }
      writeAutoCurrentAndProgress({
        meta: fallbackList,
        todos: await resolveListTodos(fallbackList.id, queryClient),
        sortMode: await resolveWidgetSortMode(fallbackList.id),
        updateCurrent,
        updateProgress,
        currentSel,
        progressSel,
        currentPrevSnap,
        progressPrevSnap,
        options,
      });
      return;
    }

    writeAutoCurrentAndProgress({
      meta: metaResult.list,
      todos:
        providedTodos !== undefined ? providedTodos : await resolveListTodos(targetId, queryClient),
      sortMode: await resolveWidgetSortMode(targetId),
      updateCurrent,
      updateProgress,
      currentSel,
      progressSel,
      currentPrevSnap,
      progressPrevSnap,
      options,
    });
  } catch (e) {
    console.warn('[widgetSync] Error syncing active list widgets:', e);
    options?.onError?.('CurrentListWidget', e);
  }
}

async function buildEmptyPinnedSnapshot(): Promise<ListWidgetSnapshot> {
  const token = await secureSessionStore.getAccessToken().catch(() => null);
  return {
    ...initialPinnedSnapshot,
    isLoggedIn: Boolean(token),
  };
}

/**
 * Syncs the pinned list to PinnedListWidget snapshot.
 * Pass listId: null to reset PinnedListWidget to its empty/unpinned state.
 */
export async function syncPinnedList(
  listId?: string | null,
  providedMeta?: TodoList,
  providedTodos?: TodoItem[],
  queryClient?: QueryClient,
  options?: WidgetSyncOptions,
  userId?: string | null,
): Promise<void> {
  try {
    const accountId = userId === undefined ? await getActiveAccountId() : userId;
    if (listId === null) {
      pinnedListWidget.updateSnapshot(toNativeWidgetProps(await buildEmptyPinnedSnapshot()));
      return;
    }

    const pinnedConfig = await getPinnedWidgetConfig(accountId ?? undefined);
    const targetId = listId || pinnedConfig?.listId;
    if (!targetId) {
      pinnedListWidget.updateSnapshot(toNativeWidgetProps(await buildEmptyPinnedSnapshot()));
      return;
    }

    const metaResult = providedMeta
      ? ({ status: 'found', list: providedMeta } as const)
      : await resolveListMetaWithStatus(targetId, queryClient);
    if (metaResult.status === 'error') {
      options?.onError?.(
        'PinnedListWidget',
        metaResult.error ?? 'Failed to resolve pinned list metadata',
      );
      return;
    }

    if (metaResult.status === 'removed' || metaResult.list.isArchived) {
      await setPinnedWidgetConfig(null, accountId ?? undefined);
      pinnedListWidget.updateSnapshot(toNativeWidgetProps(await buildEmptyPinnedSnapshot()));
      return;
    }

    const meta = metaResult.list;

    const todos =
      providedTodos !== undefined ? providedTodos : await resolveListTodos(targetId, queryClient);

    // The Up Next view stays earliest reminder first; the list view follows the list's sort.
    writeListWidgetSnapshot(
      pinnedListWidget,
      pinnedConfig?.mode === 'reminders'
        ? buildUpNextWidgetSnapshot(meta, todos, { now: options?.now })
        : buildListWidgetSnapshot(meta, todos, {
            sortMode: await resolveWidgetSortMode(targetId),
            now: options?.now,
          }),
      options,
    );
  } catch (e) {
    console.warn('[widgetSync] Error syncing pinned list widget:', e);
    options?.onError?.('PinnedListWidget', e);
  }
}

/**
 * Syncs today's agenda (overdue + due-today incomplete tasks across active lists)
 * to AgendaWidget.
 */
export async function syncAgendaWidget(
  queryClient?: QueryClient,
  options?: WidgetSyncOptions,
  userId?: string | null,
): Promise<void> {
  try {
    const token = await secureSessionStore.getAccessToken();
    if (!token) {
      agendaWidget.updateSnapshot(toNativeWidgetProps(initialAgendaSnapshot));
      return;
    }

    const accountId = userId === undefined ? await getActiveAccountId() : userId;
    const includeSharedLists = await getAgendaIncludeSharedLists(accountId ?? undefined);

    let lists =
      queryClient?.getQueryData<TodoList[]>(['lists', 'all']) ??
      queryClient?.getQueryData<TodoList[]>(['lists']);

    if (!lists) {
      try {
        const res = await callMobileApi<{ lists?: TodoList[] }>(API_ENDPOINTS.lists.list());
        lists = res.data?.lists || [];
      } catch (err: unknown) {
        console.warn(
          '[widgetSync] Failed to fetch lists for agenda widget:',
          getWidgetErrorMessage(err),
        );
        options?.onError?.('AgendaWidget', err);
        return;
      }
    }

    const activeLists = lists.filter(
      (l) => !l.isArchived && (includeSharedLists || l.isOwner !== false),
    );

    const entries: AgendaListEntry[] = await Promise.all(
      activeLists.map(async (list) => ({
        list,
        todos: await resolveListTodos(list.id, queryClient),
      })),
    );

    const snapshot = buildAgendaWidgetSnapshot(entries, {
      includeSharedLists,
      now: options?.now,
      isLoggedIn: true,
    });
    writeAgendaWidgetSnapshot(snapshot, options);
  } catch (e) {
    console.warn('[widgetSync] Error syncing agenda widget:', e);
    options?.onError?.('AgendaWidget', e);
  }
}

async function fetchOrReadActiveLists(
  queryClient?: QueryClient,
): Promise<{ lists: TodoList[]; error?: unknown }> {
  const cached =
    queryClient?.getQueryData<TodoList[]>(['lists', 'all']) ??
    queryClient?.getQueryData<TodoList[]>(['lists']);
  if (cached) {
    return { lists: cached.filter((l) => !l.isArchived) };
  }
  const token = await secureSessionStore.getAccessToken();
  if (!token) return { lists: [] };
  try {
    const res = await callMobileApi<{ lists?: TodoList[] }>(API_ENDPOINTS.lists.list());
    return { lists: (res.data?.lists || []).filter((l) => !l.isArchived) };
  } catch (err: unknown) {
    return { lists: [], error: err };
  }
}

function buildCrossListUpNextSnapshot(
  widgetName: SelectableWidgetName,
  selection: WidgetSelectionConfig,
  bundles: WidgetListBundles,
  autoListId: string,
  pickerOpen: boolean,
  now: number,
): ListWidgetSnapshot {
  const entry = bundles.upNextEntry;
  return {
    widgetName,
    selectedMode: 'up-next',
    selectedListId: '',
    selectedChangedAt: selection.selectedChangedAt,
    pickerOpen,
    autoListId,
    listId: '',
    listTitle: entry.listTitle,
    categoryEmoji: entry.categoryEmoji,
    canEdit: entry.canEdit,
    isOwner: entry.isOwner,
    ownershipLabel: entry.ownershipLabel,
    tasks: entry.tasks,
    doneCount: entry.doneCount,
    totalCount: entry.totalCount,
    pendingOps: [],
    isLoggedIn: true,
    lastUpdated: now,
    availableLists: bundles.availableLists,
    upNextEntry: bundles.upNextEntry,
    hasMoreLists: bundles.hasMoreLists,
  };
}

async function resolveListSlotSnapshot(params: {
  widgetName: SelectableWidgetName;
  selection: WidgetSelectionConfig;
  activeLists: TodoList[];
  todosByListId: Map<string, TodoItem[]>;
  sortModeByListId: Map<string, TaskSortMode>;
  bundles: WidgetListBundles;
  autoListId: string;
  pickerOpen: boolean;
  now: number;
  accountId?: string;
}): Promise<ListWidgetSnapshot> {
  const {
    widgetName,
    selection,
    activeLists,
    todosByListId,
    sortModeByListId,
    bundles,
    autoListId,
  } = params;
  const byId = new Map(activeLists.map((l) => [l.id, l]));

  if (selection.selectedMode === 'up-next') {
    if (selection.selectedListId) {
      const scopedList = byId.get(selection.selectedListId);
      if (scopedList) {
        const snap = buildUpNextWidgetSnapshot(scopedList, todosByListId.get(scopedList.id) ?? [], {
          now: params.now,
        });
        return {
          ...snap,
          widgetName,
          selectedMode: 'up-next',
          selectedListId: scopedList.id,
          selectedChangedAt: selection.selectedChangedAt,
          pickerOpen: params.pickerOpen,
          autoListId,
          availableLists: bundles.availableLists,
          upNextEntry: bundles.upNextEntry,
          hasMoreLists: bundles.hasMoreLists,
        };
      }
    }
    return buildCrossListUpNextSnapshot(
      widgetName,
      selection,
      bundles,
      autoListId,
      params.pickerOpen,
      params.now,
    );
  }

  let targetList =
    selection.selectedMode === 'list' && selection.selectedListId
      ? byId.get(selection.selectedListId)
      : undefined;
  let effectiveSelection = selection;

  if (selection.selectedMode === 'list' && !targetList) {
    // Selected list was removed or archived: fall back to widget default.
    effectiveSelection = {
      ...getDefaultWidgetSelection(widgetName),
      selectedChangedAt: params.now,
    };
    await setWidgetSelection(widgetName, effectiveSelection, params.accountId);
    if (effectiveSelection.selectedMode === 'up-next') {
      return buildCrossListUpNextSnapshot(
        widgetName,
        effectiveSelection,
        bundles,
        autoListId,
        params.pickerOpen,
        params.now,
      );
    }
  }

  if (!targetList) {
    targetList = (autoListId && byId.get(autoListId)) || activeLists[0];
  }

  if (!targetList) {
    return {
      ...(widgetName === 'PinnedListWidget' ? initialPinnedSnapshot : initialCurrentSnapshot),
      widgetName,
      selectedMode: effectiveSelection.selectedMode,
      selectedListId: '',
      selectedChangedAt: effectiveSelection.selectedChangedAt,
      pickerOpen: params.pickerOpen,
      autoListId,
      isLoggedIn: true,
      lastUpdated: params.now,
      availableLists: bundles.availableLists,
      upNextEntry: bundles.upNextEntry,
      hasMoreLists: bundles.hasMoreLists,
    };
  }

  const snap = buildListWidgetSnapshot(targetList, todosByListId.get(targetList.id) ?? [], {
    sortMode: sortModeByListId.get(targetList.id),
    now: params.now,
  });
  return {
    ...snap,
    widgetName,
    selectedMode: effectiveSelection.selectedMode,
    selectedListId: effectiveSelection.selectedMode === 'list' ? targetList.id : '',
    selectedChangedAt: effectiveSelection.selectedChangedAt,
    pickerOpen: params.pickerOpen,
    autoListId,
    availableLists: bundles.availableLists,
    upNextEntry: bundles.upNextEntry,
    hasMoreLists: bundles.hasMoreLists,
  };
}

async function resolveProgressSlotSnapshot(params: {
  selection: WidgetSelectionConfig;
  activeLists: TodoList[];
  todosByListId: Map<string, TodoItem[]>;
  sortModeByListId: Map<string, TaskSortMode>;
  bundles: WidgetListBundles;
  autoListId: string;
  pickerOpen: boolean;
  now: number;
  accountId?: string;
}): Promise<ProgressWidgetSnapshot> {
  const { selection, activeLists, todosByListId, sortModeByListId, bundles, autoListId } = params;
  const byId = new Map(activeLists.map((l) => [l.id, l]));
  let effectiveSelection = selection;
  let targetList =
    selection.selectedMode === 'list' && selection.selectedListId
      ? byId.get(selection.selectedListId)
      : undefined;

  if (selection.selectedMode === 'list' && !targetList) {
    effectiveSelection = { selectedMode: 'auto', selectedChangedAt: params.now };
    await setWidgetSelection('ListProgressWidget', effectiveSelection, params.accountId);
  }
  if (!targetList) {
    targetList = (autoListId && byId.get(autoListId)) || activeLists[0];
  }

  if (!targetList) {
    return {
      ...initialProgressSnapshot,
      widgetName: 'ListProgressWidget',
      selectedMode: effectiveSelection.selectedMode,
      selectedListId: '',
      selectedChangedAt: effectiveSelection.selectedChangedAt,
      pickerOpen: params.pickerOpen,
      autoListId,
      isLoggedIn: true,
      lastUpdated: params.now,
      availableLists: bundles.progressLists,
      hasMoreLists: bundles.hasMoreLists,
    };
  }

  const snap = buildProgressWidgetSnapshot(targetList, todosByListId.get(targetList.id) ?? [], {
    sortMode: sortModeByListId.get(targetList.id),
    now: params.now,
  });
  return {
    ...snap,
    widgetName: 'ListProgressWidget',
    selectedMode: effectiveSelection.selectedMode,
    selectedListId: effectiveSelection.selectedMode === 'list' ? targetList.id : '',
    selectedChangedAt: effectiveSelection.selectedChangedAt,
    pickerOpen: params.pickerOpen,
    autoListId,
    availableLists: bundles.progressLists,
    hasMoreLists: bundles.hasMoreLists,
  };
}

/**
 * Syncs all widgets (Task List 1, Task List 2, Progress, and Agenda).
 * Reconciles home-screen inline list switches via `selectedChangedAt` and
 * builds the bounded multi-list bundle once per pass.
 */
export async function syncAllWidgets(
  queryClient?: QueryClient,
  options?: WidgetSyncOptions,
  userId?: string | null,
): Promise<void> {
  try {
    const accountWasExplicitlySelected = Boolean(options?.isAccountSwitch);
    const accountId = userId === undefined ? await getActiveAccountId() : userId;
    const now = options?.now ?? Date.now();
    const token = await secureSessionStore.getAccessToken();
    if (!token) {
      resetWidgetsLoggedOut();
      return;
    }

    const currentPrevSnap = readWidgetSnapshot(currentListWidget);
    const pinnedPrevSnap = readWidgetSnapshot(pinnedListWidget);
    const progressPrevSnap = readWidgetSnapshot(listProgressWidget);

    const selectionsState = await getWidgetSelectionsState(accountId ?? undefined);
    if (selectionsState.status === 'error') {
      options?.onError?.('syncAll', 'Failed to read widget selections');
      return;
    }

    const storedCurrent =
      selectionsState.selections.CurrentListWidget ??
      getDefaultWidgetSelection('CurrentListWidget');
    const storedPinned =
      selectionsState.selections.PinnedListWidget ?? getDefaultWidgetSelection('PinnedListWidget');
    const storedProgress =
      selectionsState.selections.ListProgressWidget ??
      getDefaultWidgetSelection('ListProgressWidget');

    const [currentSel, pinnedSel, progressSel] = await Promise.all([
      reconcileWidgetSelectionWithSnapshot({
        widgetName: 'CurrentListWidget',
        stored: storedCurrent,
        prevSnap: currentPrevSnap,
        accountId: accountId ?? undefined,
        isAccountSwitch: accountWasExplicitlySelected,
      }),
      reconcileWidgetSelectionWithSnapshot({
        widgetName: 'PinnedListWidget',
        stored: storedPinned,
        prevSnap: pinnedPrevSnap,
        accountId: accountId ?? undefined,
        isAccountSwitch: accountWasExplicitlySelected,
      }),
      reconcileWidgetSelectionWithSnapshot({
        widgetName: 'ListProgressWidget',
        stored: storedProgress,
        prevSnap: progressPrevSnap,
        accountId: accountId ?? undefined,
        isAccountSwitch: accountWasExplicitlySelected,
      }),
    ]);

    const { lists: activeLists, error: listsError } = await fetchOrReadActiveLists(queryClient);
    if (listsError) {
      options?.onError?.('syncAll', listsError);
      return;
    }

    const lastActiveListId = (await getLastActiveListId()) ?? '';
    const autoListId =
      activeLists.find((l) => l.id === lastActiveListId)?.id ?? activeLists[0]?.id ?? '';
    if (!accountWasExplicitlySelected && lastActiveListId && lastActiveListId !== autoListId) {
      await setLastActiveListId(autoListId || null);
    }

    const entries: AgendaListEntry[] = await Promise.all(
      activeLists.map(async (list) => ({
        list,
        todos: await resolveListTodos(list.id, queryClient),
      })),
    );
    const todosByListId = new Map(entries.map((e) => [e.list.id, e.todos]));
    const sortModeEntries = await Promise.all(
      activeLists.map(async (list) => [list.id, await resolveWidgetSortMode(list.id)] as const),
    );
    const sortModeByListId = new Map<string, TaskSortMode>(sortModeEntries);

    const bundles = buildWidgetListBundles(entries, {
      now,
      getSortMode: (id) => sortModeByListId.get(id) ?? 'manual',
      prioritizeListIds: [
        autoListId,
        currentSel.selectedListId ?? '',
        pinnedSel.selectedListId ?? '',
        progressSel.selectedListId ?? '',
      ],
    });

    const [currentSnap, pinnedSnap, progressSnap] = await Promise.all([
      resolveListSlotSnapshot({
        widgetName: 'CurrentListWidget',
        selection: currentSel,
        activeLists,
        todosByListId,
        sortModeByListId,
        bundles,
        autoListId,
        pickerOpen: resolvePickerOpenForWrite(currentPrevSnap, options),
        now,
        accountId: accountId ?? undefined,
      }),
      resolveListSlotSnapshot({
        widgetName: 'PinnedListWidget',
        selection: pinnedSel,
        activeLists,
        todosByListId,
        sortModeByListId,
        bundles,
        autoListId,
        pickerOpen: resolvePickerOpenForWrite(pinnedPrevSnap, options),
        now,
        accountId: accountId ?? undefined,
      }),
      resolveProgressSlotSnapshot({
        selection: progressSel,
        activeLists,
        todosByListId,
        sortModeByListId,
        bundles,
        autoListId,
        pickerOpen: resolvePickerOpenForWrite(progressPrevSnap, options),
        now,
        accountId: accountId ?? undefined,
      }),
    ]);

    try {
      writeListWidgetSnapshot(currentListWidget, currentSnap, options);
    } catch (err) {
      console.warn('[widgetSync] Error syncing CurrentListWidget snapshot:', err);
      options?.onError?.('CurrentListWidget', err);
    }
    try {
      writeListWidgetSnapshot(pinnedListWidget, pinnedSnap, options);
    } catch (err) {
      console.warn('[widgetSync] Error syncing PinnedListWidget snapshot:', err);
      options?.onError?.('PinnedListWidget', err);
    }
    try {
      listProgressWidget.updateSnapshot(toNativeWidgetProps(progressSnap));
    } catch (err) {
      console.warn('[widgetSync] Error syncing ListProgressWidget snapshot:', err);
      options?.onError?.('ListProgressWidget', err);
    }

    await syncAgendaWidget(queryClient, options, accountId);
  } catch (e) {
    console.warn('[widgetSync] Error syncing all widgets:', e);
    options?.onError?.('syncAll', e);
  }
}

function getDiagnosticErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  if (typeof err === 'string' && err.trim()) return err.trim();
  try {
    return String(err);
  } catch {
    return 'Unknown error';
  }
}

function cleanDiagnosticPart(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === 'unknown') return null;
  return trimmed;
}

function formatDiagnosticDeviceLine(device?: DeviceDiagnostics): string | null {
  if (!device) return null;
  const manufacturer = cleanDiagnosticPart(device.manufacturer);
  const modelName = cleanDiagnosticPart(device.modelName);
  const osName = cleanDiagnosticPart(device.osName);
  const osVersion = cleanDiagnosticPart(device.osVersion);

  let hardware = '';
  if (manufacturer && modelName) {
    hardware = modelName.toLowerCase().startsWith(manufacturer.toLowerCase())
      ? modelName
      : `${manufacturer} ${modelName}`;
  } else {
    hardware = manufacturer ?? modelName ?? '';
  }
  const os = [osName, osVersion].filter(Boolean).join(' ');
  if (hardware && os) return `Device: ${hardware} (${os})`;
  if (hardware) return `Device: ${hardware}`;
  if (os) return `Device: ${os}`;
  return null;
}

function readSnapshotForDiagnostics(widget: { getSnapshot?: () => unknown }): {
  snapshot: Record<string, unknown> | null;
  error?: string;
} {
  if (Platform.OS !== 'android') {
    return { snapshot: null, error: 'Widgets are only supported on Android' };
  }
  if (typeof widget.getSnapshot !== 'function') {
    return { snapshot: null, error: 'getSnapshot() unavailable' };
  }
  try {
    const snap: unknown = widget.getSnapshot();
    return { snapshot: isRecord(snap) ? snap : null };
  } catch (err) {
    return { snapshot: null, error: getDiagnosticErrorMessage(err) };
  }
}

function buildWidgetDiagnosticEntry(
  widgetName: WidgetDiagnosticEntry['widgetName'],
  widget: { getSnapshot?: () => unknown },
  syncErrors: string[],
  before?: WidgetPreRefreshSnapshot,
): WidgetDiagnosticEntry {
  const { snapshot, error: readError } = readSnapshotForDiagnostics(widget);
  const combinedErrors = [...syncErrors];
  if (readError) combinedErrors.push(readError);

  if (!snapshot) {
    return {
      widgetName,
      snapshotReadable: false,
      pendingOpsCount: 0,
      lastUpdated: null,
      ...(combinedErrors.length > 0 ? { error: combinedErrors.join('; ') } : {}),
      ...(before !== undefined ? { before } : {}),
    };
  }

  const isAgenda = widgetName === 'AgendaWidget';
  const listId =
    !isAgenda && typeof snapshot.listId === 'string' ? snapshot.listId || null : undefined;
  const listTitle =
    !isAgenda && typeof snapshot.listTitle === 'string' ? snapshot.listTitle || null : undefined;
  const itemCount = Array.isArray(snapshot.tasks) ? snapshot.tasks.length : undefined;
  const doneCount = typeof snapshot.doneCount === 'number' ? snapshot.doneCount : undefined;
  const totalCount = typeof snapshot.totalCount === 'number' ? snapshot.totalCount : undefined;
  const pendingOpsCount = Array.isArray(snapshot.pendingOps) ? snapshot.pendingOps.length : 0;
  const lastUpdated =
    typeof snapshot.lastUpdated === 'number' && snapshot.lastUpdated > 0
      ? snapshot.lastUpdated
      : null;
  const selectedMode = isValidSelectionMode(snapshot.selectedMode)
    ? snapshot.selectedMode
    : undefined;

  return {
    widgetName,
    snapshotReadable: true,
    ...(typeof snapshot.isLoggedIn === 'boolean' ? { isLoggedIn: snapshot.isLoggedIn } : {}),
    ...(selectedMode !== undefined ? { selectedMode } : {}),
    ...(listId !== undefined ? { listId } : {}),
    ...(listTitle !== undefined ? { listTitle } : {}),
    ...(isAgenda && itemCount !== undefined ? { itemCount } : {}),
    ...(doneCount !== undefined ? { doneCount } : {}),
    ...(totalCount !== undefined ? { totalCount } : {}),
    pendingOpsCount,
    lastUpdated,
    ...(combinedErrors.length > 0 ? { error: combinedErrors.join('; ') } : {}),
    ...(before !== undefined ? { before } : {}),
  };
}

function toPreRefreshSnapshot(entry: WidgetDiagnosticEntry): WidgetPreRefreshSnapshot {
  return {
    snapshotReadable: entry.snapshotReadable,
    ...(entry.listId !== undefined ? { listId: entry.listId } : {}),
    ...(entry.listTitle !== undefined ? { listTitle: entry.listTitle } : {}),
    ...(entry.itemCount !== undefined ? { itemCount: entry.itemCount } : {}),
    ...(entry.doneCount !== undefined ? { doneCount: entry.doneCount } : {}),
    ...(entry.totalCount !== undefined ? { totalCount: entry.totalCount } : {}),
    pendingOpsCount: entry.pendingOpsCount,
    lastUpdated: entry.lastUpdated,
    ...(entry.error !== undefined ? { error: entry.error } : {}),
  };
}

function formatBeforeRefreshLine(entry: WidgetDiagnosticEntry): string | null {
  const before = entry.before;
  if (!before) return null;
  if (!before.snapshotReadable) {
    return before.error
      ? `  Before refresh: unreadable (${before.error})`
      : '  Before refresh: unreadable';
  }
  const lastUpdated = before.lastUpdated ? new Date(before.lastUpdated).toISOString() : 'never';
  if (entry.widgetName === 'AgendaWidget') {
    const items = before.itemCount ?? 0;
    const total = before.totalCount ?? items;
    return `  Before refresh: items ${items} (total: ${total}) | pending ops: ${before.pendingOpsCount} | last updated: ${lastUpdated}`;
  }
  const progress =
    before.doneCount !== undefined && before.totalCount !== undefined
      ? `${before.doneCount}/${before.totalCount}`
      : 'n/a';
  const listSuffix =
    before.listId && entry.listId && before.listId !== entry.listId
      ? ` | list: ${before.listTitle ?? before.listId}`
      : '';
  return `  Before refresh: ${progress} | pending ops: ${before.pendingOpsCount} | last updated: ${lastUpdated}${listSuffix}`;
}

function formatWidgetDiagnosticTitle(name: WidgetDiagnosticEntry['widgetName']): string {
  if (name === 'CurrentListWidget') return 'CurrentListWidget (Task List 1)';
  if (name === 'PinnedListWidget') return 'PinnedListWidget (Task List 2)';
  return name;
}

function formatWidgetEntryLines(entry: WidgetDiagnosticEntry): string[] {
  const lines: string[] = [
    `${formatWidgetDiagnosticTitle(entry.widgetName)}: ${entry.snapshotReadable ? 'readable' : 'unreadable'}`,
  ];
  if (entry.snapshotReadable) {
    if (entry.widgetName === 'AgendaWidget') {
      const items = entry.itemCount ?? 0;
      const total = entry.totalCount ?? items;
      lines.push(`  Items: ${items} (total: ${total}) | Pending ops: ${entry.pendingOpsCount}`);
    } else {
      const listLabel = entry.listTitle
        ? entry.listId
          ? `${entry.listTitle} (${entry.listId})`
          : entry.listTitle
        : entry.listId || 'none';
      const modeSuffix = entry.selectedMode ? ` [mode: ${entry.selectedMode}]` : '';
      const progress =
        entry.doneCount !== undefined && entry.totalCount !== undefined
          ? `${entry.doneCount}/${entry.totalCount}`
          : 'n/a';
      lines.push(`  List: ${listLabel}${modeSuffix}`);
      lines.push(`  Progress: ${progress} | Pending ops: ${entry.pendingOpsCount}`);
    }
    lines.push(
      `  Last updated: ${entry.lastUpdated ? new Date(entry.lastUpdated).toISOString() : 'never'}`,
    );
  }
  if (entry.error) {
    lines.push(`  Error: ${entry.error}`);
  }
  const beforeLine = formatBeforeRefreshLine(entry);
  if (beforeLine) {
    lines.push(beforeLine);
  }
  return lines;
}

export function formatWidgetDiagnosticsSummary(
  report: Omit<WidgetDiagnosticsReport, 'summary'>,
): string {
  const lines: string[] = [
    `sYnX Widget Diagnostics (${report.appVersion})`,
    `Timestamp: ${report.timestamp}`,
  ];
  const deviceLine = formatDiagnosticDeviceLine(report.device);
  if (deviceLine) lines.push(deviceLine);
  if (report.drainError) lines.push(`Drain Error: ${report.drainError}`);
  if (report.syncError) lines.push(`Sync Error: ${report.syncError}`);

  const entries: WidgetDiagnosticEntry[] = [
    report.widgets.currentListWidget,
    report.widgets.pinnedListWidget,
    report.widgets.listProgressWidget,
    report.widgets.agendaWidget,
  ];
  for (const entry of entries) {
    lines.push('', ...formatWidgetEntryLines(entry));
  }
  return lines.join('\n');
}

/**
 * Forces a pending-op drain and full widget snapshot refresh, reads back every
 * widget's persisted snapshot, and returns a structured diagnostic report with
 * a concise, copyable summary string.
 */
export async function refreshWidgetsWithDiagnostics(
  queryClient: QueryClient,
  options?: RefreshWidgetsWithDiagnosticsOptions,
): Promise<WidgetDiagnosticsReport> {
  const now = options?.now ?? Date.now();
  const drainErrors: string[] = [];
  const syncErrors: string[] = [];
  const perWidgetErrors = new Map<string, string[]>();

  const pushWidgetError = (scope: string, msg: string) => {
    const existing = perWidgetErrors.get(scope) ?? [];
    existing.push(msg);
    perWidgetErrors.set(scope, existing);
  };

  const captureBeforeSnapshot = (
    widgetName: WidgetDiagnosticEntry['widgetName'],
    widget: { getSnapshot?: () => unknown },
  ): WidgetPreRefreshSnapshot =>
    toPreRefreshSnapshot(buildWidgetDiagnosticEntry(widgetName, widget, []));

  const beforeSnapshots = {
    currentListWidget: captureBeforeSnapshot('CurrentListWidget', currentListWidget),
    pinnedListWidget: captureBeforeSnapshot('PinnedListWidget', pinnedListWidget),
    listProgressWidget: captureBeforeSnapshot('ListProgressWidget', listProgressWidget),
    agendaWidget: captureBeforeSnapshot('AgendaWidget', agendaWidget),
  };

  try {
    await drainAndReplayPendingWidgetOps(queryClient, {
      flushPendingUndo: true,
      now,
      onError: (_scope, err) => {
        drainErrors.push(getDiagnosticErrorMessage(err));
      },
    });
  } catch (err) {
    drainErrors.push(getDiagnosticErrorMessage(err));
  }

  try {
    await syncAllWidgets(queryClient, {
      flushPendingUndo: true,
      now,
      onError: (scope, err) => {
        const msg = getDiagnosticErrorMessage(err);
        if (scope === 'syncAll') {
          syncErrors.push(msg);
        } else {
          pushWidgetError(scope, msg);
          syncErrors.push(`${scope}: ${msg}`);
        }
      },
    });
  } catch (err) {
    syncErrors.push(getDiagnosticErrorMessage(err));
  }

  const baseReport: Omit<WidgetDiagnosticsReport, 'summary'> = {
    timestamp: new Date(now).toISOString(),
    appVersion: MOBILE_VERSION,
    ...(options?.device ? { device: options.device } : {}),
    ...(drainErrors.length > 0 ? { drainError: drainErrors.join('; ') } : {}),
    ...(syncErrors.length > 0 ? { syncError: syncErrors.join('; ') } : {}),
    widgets: {
      currentListWidget: buildWidgetDiagnosticEntry(
        'CurrentListWidget',
        currentListWidget,
        perWidgetErrors.get('CurrentListWidget') ?? [],
        beforeSnapshots.currentListWidget,
      ),
      pinnedListWidget: buildWidgetDiagnosticEntry(
        'PinnedListWidget',
        pinnedListWidget,
        perWidgetErrors.get('PinnedListWidget') ?? [],
        beforeSnapshots.pinnedListWidget,
      ),
      listProgressWidget: buildWidgetDiagnosticEntry(
        'ListProgressWidget',
        listProgressWidget,
        perWidgetErrors.get('ListProgressWidget') ?? [],
        beforeSnapshots.listProgressWidget,
      ),
      agendaWidget: buildWidgetDiagnosticEntry(
        'AgendaWidget',
        agendaWidget,
        perWidgetErrors.get('AgendaWidget') ?? [],
        beforeSnapshots.agendaWidget,
      ),
    },
  };

  return {
    ...baseReport,
    summary: formatWidgetDiagnosticsSummary(baseReport),
  };
}

/**
 * Syncs the current React Query cached list and todo state into widget snapshots.
 */
export async function syncWidgetsFromCache(
  queryClient: QueryClient,
  options?: WidgetSyncOptions,
): Promise<void> {
  await syncAllWidgets(queryClient, options);
}

/**
 * Starts the real-time widget synchronization service.
 * - Drains pending ops and pushes initial widget snapshots on launch
 * - Holds home-screen widget check-offs for the ~5-second undo window before draining, or flushes immediately when opening the app
 * - Immediately syncs inline list switches (`select-list:` / `cycle-list:`) while ignoring `toggle-picker`
 * - Observes React Query cache mutations to update widget snapshots without shifting pending rows
 * - Listens for AppState foreground transitions to replay pending ops and refresh widgets
 * - Re-syncs when the app-wide task sort or a list's sort override changes
 */
export function startWidgetSyncService(queryClient: QueryClient): () => void {
  const clearUndoExpiryTimer = () => {
    if (undoExpiryTimer) {
      clearTimeout(undoExpiryTimer);
      undoExpiryTimer = null;
    }
  };

  const flushAndSync = () => {
    clearUndoExpiryTimer();
    void (async () => {
      // After a process death, getSnapshot() can be briefly unreadable even though
      // SharedPreferences already hold pendingCompletedAt from the BroadcastReceiver.
      awaitingNativeSnapshotCount += 1;
      try {
        for (let attempt = 0; attempt < 5; attempt++) {
          const pinned = readWidgetSnapshot(pinnedListWidget);
          const current = readWidgetSnapshot(currentListWidget);
          const agenda = readWidgetSnapshot(agendaWidget);
          if (pinned != null && current != null && agenda != null) break;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      } finally {
        awaitingNativeSnapshotCount = Math.max(0, awaitingNativeSnapshotCount - 1);
      }
      await drainAndReplayPendingWidgetOps(queryClient, { flushPendingUndo: true });
      await syncAllWidgets(queryClient, { flushPendingUndo: true });
    })().catch((e) => {
      console.warn('[widgetSync] Error during flushAndSync:', e);
    });
  };

  // 1. Opening/launching the app ends any active widget undo window and drains immediately.
  flushAndSync();

  // 2. Listen for widget taps:
  //    - `toggle-picker`: UI-only inline picker toggle (no network sync, never resets undo timer)
  //    - `select-list:` / `cycle-list:`: skip undo delay and immediately persist + refresh
  //    - `complete:` / `undo:`: hold check-offs for the ~5s undo window (or flush immediately if undone with none remaining)
  let widgetInteractionSub: { remove: () => void } | null = null;
  try {
    widgetInteractionSub = addUserInteractionListener((event) => {
      const target = typeof event?.target === 'string' ? event.target : '';
      if (target === 'toggle-picker') {
        return;
      }

      if (target.startsWith('select-list:') || target.startsWith('cycle-list:')) {
        void syncAllWidgets(queryClient).catch((e) => {
          console.warn('[widgetSync] Error syncing widget list switch:', e);
        });
        return;
      }

      if (AppState.currentState === 'active') {
        flushAndSync();
        return;
      }

      clearUndoExpiryTimer();
      if (target.startsWith('undo:') && !hasActivePendingWidgetTasks()) {
        flushAndSync();
        return;
      }

      undoExpiryTimer = setTimeout(() => {
        undoExpiryTimer = null;
        flushAndSync();
      }, WIDGET_UNDO_WINDOW_MS);
    });
  } catch (e) {
    console.warn('[widgetSync] Could not register user interaction listener:', e);
  }

  // 3. Listen for app foregrounding
  const appStateSub = AppState.addEventListener('change', (nextState) => {
    if (nextState === 'active') {
      flushAndSync();
    }
  });

  // 4. Subscribe to React Query cache changes (debounced by 300ms)
  const scheduleSync = () => {
    if (syncDebounceTimer) {
      clearTimeout(syncDebounceTimer);
    }
    syncDebounceTimer = setTimeout(() => {
      void syncAllWidgets(queryClient);
    }, 300);
  };
  const queryCacheUnsub = queryClient.getQueryCache().subscribe((event) => {
    if (
      event?.type === 'updated' &&
      Array.isArray(event.query.queryKey) &&
      ['todos', 'list_meta', 'lists', 'active_list_todos_preview'].includes(
        String(event.query.queryKey[0]),
      )
    ) {
      scheduleSync();
    }
  });

  // 5. Re-sync when the task sort changes in Settings or on a list, so widgets keep the app's order
  const taskSortUnsub = subscribeTaskSortPreferences(scheduleSync);

  return () => {
    widgetInteractionSub?.remove();
    appStateSub.remove();
    queryCacheUnsub();
    taskSortUnsub();
    clearUndoExpiryTimer();
    if (syncDebounceTimer) {
      clearTimeout(syncDebounceTimer);
    }
  };
}
