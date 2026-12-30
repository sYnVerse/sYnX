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
  getLastActiveListId,
  getPinnedWidgetConfig,
  getPinnedWidgetConfigState,
  setLastActiveListId,
  setPinnedWidgetConfig,
} from './widgetPreferences';
import {
  WIDGET_UNDO_WINDOW_MS,
  buildAgendaWidgetSnapshot,
  buildListWidgetSnapshot,
  buildUpNextWidgetSnapshot,
  buildProgressWidgetSnapshot,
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
  type TaskSortMode,
  type WidgetPendingOp,
  type WidgetReplayOutcome,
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
type InteractiveWidgetHandle = ListWidgetHandle | typeof agendaWidget;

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

function readWidgetSnapshot(widget: InteractiveWidgetHandle): Record<string, unknown> | null {
  if (Platform.OS !== 'android') return null;
  try {
    const snap: unknown = widget.getSnapshot?.();
    return isRecord(snap) ? snap : null;
  } catch {
    return null;
  }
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
 * place until the ~10-second undo window ends (or is flushed on app open).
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

function clearHandledWidgetOps<
  T extends { tasks?: WidgetTaskItem[]; pendingOps?: WidgetPendingOp[] },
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

  let nextTasks = snap.tasks;
  if ((shouldFlushRows || hasRestores) && Array.isArray(snap.tasks)) {
    nextTasks = snap.tasks.flatMap((rawTask: WidgetTaskItem) => {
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

  widget.updateSnapshot(
    toNativeWidgetProps({
      ...snap,
      tasks: nextTasks,
      pendingOps: remaining,
    }),
  );
}

/**
 * Replays every checkoff queued in the Current and Pinned list widgets
 * (stored in Android SharedPreferences and read with getSnapshot()).
 *
 * Routes replay and terminal reconciliation through the unified offline outbox
 * while keeping Android Glance snapshot storage and the ~10-second undo window.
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

/**
 * Syncs the active list to CurrentListWidget and ListProgressWidget snapshots.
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
      const excludedId = targetId;
      let fallbackList: TodoList | undefined = queryClient
        ?.getQueryData<TodoList[]>(['lists', 'all'])
        ?.find((l) => !l.isArchived && l.id !== excludedId);
      if (!fallbackList) {
        const token = await secureSessionStore.getAccessToken();
        if (token) {
          try {
            const res = await callMobileApi<{ lists?: TodoList[] }>(API_ENDPOINTS.lists.list());
            const activeLists = res.data?.lists || [];
            fallbackList = activeLists.find((l) => !l.isArchived && l.id !== excludedId);
          } catch {
            // Fall through and clear active widgets if no active fallback can be fetched.
          }
        }
      }

      if (metaResult.status === 'removed') {
        await setLastActiveListId(fallbackList?.id ?? null);
      }

      if (!fallbackList) {
        currentListWidget.updateSnapshot(toNativeWidgetProps(initialCurrentSnapshot));
        try {
          listProgressWidget.updateSnapshot(toNativeWidgetProps(initialProgressSnapshot));
        } catch (err) {
          console.warn('[widgetSync] Error resetting progress widget snapshot:', err);
          options?.onError?.('ListProgressWidget', err);
        }
        return;
      }

      const fallbackTodos = await resolveListTodos(fallbackList.id, queryClient);
      const fallbackSortMode = await resolveWidgetSortMode(fallbackList.id);
      writeListWidgetSnapshot(
        currentListWidget,
        buildListWidgetSnapshot(fallbackList, fallbackTodos, {
          sortMode: fallbackSortMode,
          now: options?.now,
        }),
        options,
      );
      const fallbackProgressSnap = buildProgressWidgetSnapshot(fallbackList, fallbackTodos, {
        sortMode: fallbackSortMode,
        now: options?.now,
      });
      try {
        listProgressWidget.updateSnapshot(toNativeWidgetProps(fallbackProgressSnap));
      } catch (err) {
        console.warn('[widgetSync] Error syncing progress widget snapshot:', err);
        options?.onError?.('ListProgressWidget', err);
      }
      return;
    }

    const meta = metaResult.list;

    const todos =
      providedTodos !== undefined ? providedTodos : await resolveListTodos(targetId, queryClient);

    const sortMode = await resolveWidgetSortMode(targetId);

    writeListWidgetSnapshot(
      currentListWidget,
      buildListWidgetSnapshot(meta, todos, { sortMode, now: options?.now }),
      options,
    );

    const progressSnap = buildProgressWidgetSnapshot(meta, todos, { sortMode, now: options?.now });
    try {
      listProgressWidget.updateSnapshot(toNativeWidgetProps(progressSnap));
    } catch (err) {
      console.warn('[widgetSync] Error syncing progress widget snapshot:', err);
      options?.onError?.('ListProgressWidget', err);
    }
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

/**
 * Syncs both active and pinned widgets immediately.
 */
export async function syncAllWidgets(
  queryClient?: QueryClient,
  options?: WidgetSyncOptions,
  userId?: string | null,
): Promise<void> {
  try {
    const accountWasExplicitlySelected = Boolean(options?.isAccountSwitch);
    const accountId = userId === undefined ? await getActiveAccountId() : userId;
    const pinnedState =
      typeof getPinnedWidgetConfigState === 'function'
        ? await getPinnedWidgetConfigState(accountId ?? undefined)
        : null;
    const pinnedSnap = readWidgetSnapshot(pinnedListWidget);
    const snapListId =
      typeof pinnedSnap?.listId === 'string' && pinnedSnap.listId.trim().length > 0
        ? pinnedSnap.listId
        : null;

    let pinnedSync: Promise<void>;
    if (pinnedState) {
      if (pinnedState.status === 'pinned') {
        pinnedSync = syncPinnedList(
          pinnedState.config.listId,
          undefined,
          undefined,
          queryClient,
          options,
          accountId,
        );
      } else if (pinnedState.status === 'unpinned') {
        pinnedSync = syncPinnedList(null, undefined, undefined, queryClient, options, accountId);
      } else if (pinnedState.status === 'error') {
        pinnedSync = Promise.resolve();
      } else {
        // Missing / unreadable on cold start: preserve snapListId if native snapshot still has one.
        pinnedSync =
          !accountWasExplicitlySelected && snapListId
            ? syncPinnedList(snapListId, undefined, undefined, queryClient, options, accountId)
            : syncPinnedList(null, undefined, undefined, queryClient, options, accountId);
      }
    } else {
      const pinnedConfig = await getPinnedWidgetConfig(accountId ?? undefined);
      const pinnedListId =
        pinnedConfig?.listId ?? (accountWasExplicitlySelected ? null : snapListId);
      pinnedSync = pinnedListId
        ? syncPinnedList(pinnedListId, undefined, undefined, queryClient, options, accountId)
        : pinnedConfig === null && (!snapListId || accountWasExplicitlySelected)
          ? syncPinnedList(null, undefined, undefined, queryClient, options, accountId)
          : Promise.resolve();
    }

    await Promise.allSettled([
      syncActiveList(undefined, undefined, undefined, queryClient, options),
      pinnedSync,
      syncAgendaWidget(queryClient, options, accountId),
    ]);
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

  return {
    widgetName,
    snapshotReadable: true,
    ...(typeof snapshot.isLoggedIn === 'boolean' ? { isLoggedIn: snapshot.isLoggedIn } : {}),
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

function formatWidgetEntryLines(entry: WidgetDiagnosticEntry): string[] {
  const lines: string[] = [
    `${entry.widgetName}: ${entry.snapshotReadable ? 'readable' : 'unreadable'}`,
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
      const progress =
        entry.doneCount !== undefined && entry.totalCount !== undefined
          ? `${entry.doneCount}/${entry.totalCount}`
          : 'n/a';
      lines.push(`  List: ${listLabel}`);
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
 * - Holds home-screen widget check-offs for the ~10-second undo window before draining, or flushes immediately when opening the app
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

  // 2. Listen for widget taps: hold home-screen check-offs for the ~10s undo window so
  //    Undo can cancel before hitting the server and rows don't jump mid-batch.
  let widgetInteractionSub: { remove: () => void } | null = null;
  try {
    widgetInteractionSub = addUserInteractionListener((event) => {
      if (AppState.currentState === 'active') {
        flushAndSync();
        return;
      }

      clearUndoExpiryTimer();
      if (
        typeof event?.target === 'string' &&
        event.target.startsWith('undo:') &&
        !hasActivePendingWidgetTasks()
      ) {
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
