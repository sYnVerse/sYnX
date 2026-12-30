import * as Notifications from 'expo-notifications';
import type { QueryClient } from '@tanstack/react-query';
import { callMobileApi } from '../api/callMobileApi';
import {
  executeWithAccountAuth,
  getActiveAccountId,
  resolveAccountRequestAuth,
  type AccountRequestAuth,
} from '../api/client';
import {
  API_ENDPOINTS,
  REMINDER_NOTIFICATION_ID_PREFIX,
  applySetCompletedLocal,
  extractSilentSyncPushData,
  isRecurring,
  reconcileOutboxOps,
  shouldCancelScheduledReminderOnSync,
  shouldDismissPresentedReminderOnSync,
  type OutboxOp,
  type SilentSyncPushData,
  type SilentSyncReminderSnapshot,
  type TodoItem,
  type TodoList,
} from '../shared';
import {
  purgeDeletedListTasksFromNativeCalendar,
  reconcileTasksWithNativeCalendar,
} from './calendar';
import { getCachedListName } from './listNames';
import { readOfflineOutboxOps } from './offlineOutbox';
import { syncAllWidgets } from './widgetSync';

const SILENT_SYNC_FETCH_TIMEOUT_MS = 8000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function getRecordProp(value: unknown, key: string): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  const nested = value[key];
  return isRecord(nested) ? nested : null;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function parseFiniteTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.getTime();
  if (typeof value === 'string' && value.trim().length > 0) {
    const num = Number(value.trim());
    if (Number.isFinite(num)) return num;
    const parsedDate = Date.parse(value);
    if (Number.isFinite(parsedDate)) return parsedDate;
  }
  return null;
}

function extractNotificationData(content: unknown): Record<string, unknown> | null {
  if (!isRecord(content)) return null;
  let data = isRecord(content.data) ? content.data : null;
  if (typeof content.dataString === 'string') {
    try {
      const parsed: unknown = JSON.parse(content.dataString);
      if (isRecord(parsed)) {
        data = { ...parsed, ...(data ?? {}) };
      }
    } catch {
      // Ignore malformed dataString
    }
  }
  return data;
}

function extractTriggerTimestampMs(trigger: unknown): number | null {
  if (!isRecord(trigger)) return null;
  return (
    parseFiniteTimestamp(trigger.value) ??
    parseFiniteTimestamp(trigger.date) ??
    parseFiniteTimestamp(trigger.timestamp)
  );
}

function toReminderSnapshot(
  identifier: string,
  content: unknown,
  trigger?: unknown,
): SilentSyncReminderSnapshot | null {
  const data = extractNotificationData(content);
  let todoId = nonEmptyString(data?.todoId);
  if (!todoId && identifier.startsWith(REMINDER_NOTIFICATION_ID_PREFIX)) {
    todoId = nonEmptyString(identifier.slice(REMINDER_NOTIFICATION_ID_PREFIX.length));
  }
  if (!todoId) return null;

  const expectedReminderAt = parseFiniteTimestamp(data?.expectedReminderAt ?? data?.reminderAt);
  const kind = nonEmptyString(data?.kind);
  const type = nonEmptyString(data?.type);

  return {
    todoId,
    listId: nonEmptyString(data?.listId),
    accountUserId: nonEmptyString(data?.accountUserId),
    ...(expectedReminderAt !== null ? { expectedReminderAt } : {}),
    triggerTimestampMs: extractTriggerTimestampMs(trigger),
    isSilentSync: type === 'sync_list',
    isSystemUpdate: kind === 'ota_update' || kind === 'native_update' || kind === 'subtask_prompt',
  };
}

function flattenTodos(todos: readonly TodoItem[]): TodoItem[] {
  const out: TodoItem[] = [];
  for (const item of todos) {
    out.push(item);
    if (Array.isArray(item.subtasks) && item.subtasks.length > 0) {
      out.push(...flattenTodos(item.subtasks));
    }
  }
  return out;
}

function collectCachedTaskIdsForList(
  queryClient: QueryClient | undefined,
  listId: string,
): Set<string> | undefined {
  if (!queryClient) return undefined;
  const ids = new Set<string>();
  const lists = [
    queryClient.getQueryData<TodoItem[]>(['todos', listId]),
    queryClient.getQueryData<TodoItem[]>(['active_list_todos_preview', listId]),
  ];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const task of flattenTodos(list)) {
      if (task?.id) ids.add(task.id);
    }
  }
  return ids.size > 0 ? ids : undefined;
}

function getErrorStatus(err: unknown): number | undefined {
  const response = getRecordProp(err, 'response');
  return typeof response?.status === 'number' ? response.status : undefined;
}

function isRequiresAuthError(err: unknown): boolean {
  const data = getRecordProp(getRecordProp(err, 'response'), 'data');
  return data?.requiresAuth === true;
}

type SilentSyncFetchResult = {
  listRemoved: boolean;
  listMeta: TodoList | null;
  todos: TodoItem[];
};

async function fetchListAndTodosForSync(
  listId: string,
  accountAuth: AccountRequestAuth,
): Promise<SilentSyncFetchResult | null> {
  let listMeta: TodoList | null = null;
  try {
    const listRes = await executeWithAccountAuth(accountAuth, (extra) =>
      callMobileApi<{ list?: TodoList }>(API_ENDPOINTS.lists.get(listId), undefined, {
        timeout: SILENT_SYNC_FETCH_TIMEOUT_MS,
        ...(extra ?? {}),
      }),
    );
    const maybeList = listRes?.data?.list;
    if (maybeList && typeof maybeList.id === 'string') {
      listMeta = maybeList;
    }
  } catch (err) {
    const status = getErrorStatus(err);
    if (status === 403 && isRequiresAuthError(err)) {
      return null;
    }
    if (status === 404 || status === 403) {
      return { listRemoved: true, listMeta: null, todos: [] };
    }
    return null;
  }

  try {
    const todosRes = await executeWithAccountAuth(accountAuth, (extra) =>
      callMobileApi<{ todos?: TodoItem[] }>(API_ENDPOINTS.todos.list(listId), undefined, {
        timeout: SILENT_SYNC_FETCH_TIMEOUT_MS,
        ...(extra ?? {}),
      }),
    );
    const todos = todosRes?.data?.todos;
    if (!Array.isArray(todos)) return null;
    return {
      listRemoved: false,
      listMeta,
      todos,
    };
  } catch (err) {
    const status = getErrorStatus(err);
    if (status === 403 && isRequiresAuthError(err)) {
      return null;
    }
    if (status === 404 || status === 403) {
      return { listRemoved: true, listMeta: null, todos: [] };
    }
    return null;
  }
}

function syncListsQueryCaches(
  queryClient: QueryClient,
  listId: string,
  opts: { removed: boolean; listMeta: TodoList | null },
): void {
  const entries = queryClient.getQueriesData<TodoList[]>({ queryKey: ['lists'] });
  for (const [queryKey, rows] of entries) {
    if (!Array.isArray(rows)) continue;
    if (opts.removed) {
      queryClient.setQueryData<TodoList[]>(
        queryKey,
        rows.filter((l) => l.id !== listId),
      );
      continue;
    }
    const meta = opts.listMeta;
    if (!meta) continue;
    const isArchivedBucket = queryKey[1] === 'archived';
    const isArchived = Boolean(meta.isArchived);
    if ((isArchived && !isArchivedBucket) || (!isArchived && isArchivedBucket)) {
      queryClient.setQueryData<TodoList[]>(
        queryKey,
        rows.filter((l) => l.id !== listId),
      );
    } else if (rows.some((l) => l.id === listId)) {
      queryClient.setQueryData<TodoList[]>(
        queryKey,
        rows.map((l) => (l.id === listId ? { ...l, ...meta } : l)),
      );
    }
  }
}

type PendingSyncEntry = {
  ping: SilentSyncPushData;
  queryClient?: QueryClient;
  promise: Promise<boolean>;
  resolve: (ok: boolean) => void;
};

type ActiveSyncEntry = {
  revision: number;
  queryClient?: QueryClient;
  currentPromise: Promise<boolean>;
  pending?: PendingSyncEntry;
};

const activeSyncByScope = new Map<string, ActiveSyncEntry>();

function patchTodoInTodosList(
  todos: readonly TodoItem[],
  todoId: string,
  updater: (item: TodoItem) => TodoItem,
): TodoItem[] {
  return todos.map((item) => {
    if (item.id === todoId) return updater(item);
    if (item.subtasks?.some((sub) => sub.id === todoId)) {
      return {
        ...item,
        subtasks: item.subtasks.map((sub) => (sub.id === todoId ? updater(sub) : sub)),
      };
    }
    return item;
  });
}

function applyPendingOutboxOpsToFetchedTodos(
  todos: TodoItem[],
  ops: readonly OutboxOp[],
  opts: {
    listId: string;
    accountUserId?: string;
    todoById: ReadonlyMap<string, TodoItem>;
    cachedTodoIds?: ReadonlySet<string>;
  },
): TodoItem[] {
  const scoped = ops.filter((op) => {
    if (op.accountUserId && opts.accountUserId && op.accountUserId !== opts.accountUserId) {
      return false;
    }
    if (op.listId) {
      return op.listId === opts.listId;
    }
    return opts.todoById.has(op.todoId) || Boolean(opts.cachedTodoIds?.has(op.todoId));
  });
  if (scoped.length === 0) return todos;

  let next = todos;
  for (const op of reconcileOutboxOps(scoped)) {
    next = patchTodoInTodosList(next, op.todoId, (item) => {
      if (op.kind === 'complete') {
        if (
          isRecurring(item.recurrence) &&
          op.expectedReminderAt !== undefined &&
          (item.reminderAt ?? null) !== (op.expectedReminderAt ?? null)
        ) {
          return item;
        }
        return applySetCompletedLocal(item, op.payload.completed).todo;
      }
      if (
        op.expectedReminderAt !== undefined &&
        (item.reminderAt ?? null) !== (op.expectedReminderAt ?? null)
      ) {
        return item;
      }
      return {
        ...item,
        reminderAt: op.payload.reminderAt,
        reminderSent: false,
      };
    });
  }
  return next;
}

async function applySilentSyncQueryCacheUpdates(
  queryClient: QueryClient,
  ping: SilentSyncPushData,
  resolvedAccountUserId: string | undefined,
  fetched: SilentSyncFetchResult,
  todoById: ReadonlyMap<string, TodoItem>,
): Promise<void> {
  if (fetched.listRemoved) {
    queryClient.removeQueries({ queryKey: ['todos', ping.listId] });
    queryClient.removeQueries({ queryKey: ['active_list_todos_preview', ping.listId] });
    queryClient.removeQueries({ queryKey: ['list_meta', ping.listId] });
    queryClient.removeQueries({ queryKey: ['delete-requests', ping.listId] });
  } else {
    const cachedTodoIds = collectCachedTaskIdsForList(queryClient, ping.listId);
    const outboxOps = await readOfflineOutboxOps().catch(() => []);
    const effectiveAccountUserId =
      ping.accountUserId ??
      resolvedAccountUserId ??
      (await getActiveAccountId().catch(() => null)) ??
      undefined;
    const todosForCache = applyPendingOutboxOpsToFetchedTodos(fetched.todos, outboxOps, {
      listId: ping.listId,
      accountUserId: effectiveAccountUserId,
      todoById,
      cachedTodoIds,
    });

    queryClient.setQueryData(['todos', ping.listId], todosForCache);
    if (fetched.listMeta) {
      queryClient.setQueryData(['list_meta', ping.listId], fetched.listMeta);
    }
    if (queryClient.getQueryData(['active_list_todos_preview', ping.listId]) !== undefined) {
      queryClient.setQueryData(['active_list_todos_preview', ping.listId], todosForCache);
    }
  }
  syncListsQueryCaches(queryClient, ping.listId, {
    removed: fetched.listRemoved,
    listMeta: fetched.listMeta,
  });
  void queryClient.invalidateQueries({ queryKey: ['lists'] });
}

async function executeSilentSyncPing(
  ping: SilentSyncPushData,
  getQueryClient: () => QueryClient | undefined,
): Promise<boolean> {
  const accountAuth = await resolveAccountRequestAuth(ping.accountUserId);
  if (accountAuth.isNonActiveAccount && !accountAuth.headers?.Authorization) {
    return false;
  }

  const fetched = await fetchListAndTodosForSync(ping.listId, accountAuth);
  if (!fetched) {
    return false;
  }

  const listArchived = !fetched.listRemoved && Boolean(fetched.listMeta?.isArchived);
  const skipUnattributed = accountAuth.isNonActiveAccount;
  const flattenedTodos = flattenTodos(fetched.todos);
  const todoById = new Map<string, TodoItem>();
  for (const todo of flattenedTodos) {
    if (todo?.id) todoById.set(todo.id, todo);
  }
  const liveTaskIds = new Set(todoById.keys());
  const nowMs = Date.now();

  try {
    if (
      typeof Notifications.getPresentedNotificationsAsync === 'function' &&
      typeof Notifications.dismissNotificationAsync === 'function'
    ) {
      const presented = await Notifications.getPresentedNotificationsAsync();
      for (const item of presented) {
        const snapshot = toReminderSnapshot(
          item.request?.identifier ?? '',
          item.request?.content,
          item.request?.trigger,
        );
        if (!snapshot) continue;
        if (
          shouldDismissPresentedReminderOnSync(snapshot, {
            listId: ping.listId,
            accountUserId: ping.accountUserId,
            skipUnattributed,
            listRemoved: fetched.listRemoved,
            listArchived,
            todoById,
            nowMs,
          })
        ) {
          await Notifications.dismissNotificationAsync(item.request.identifier).catch(() => {});
        }
      }
    }
  } catch {
    // Ignore presented notification enumeration failures or partial test mocks.
  }

  try {
    if (
      typeof Notifications.getAllScheduledNotificationsAsync === 'function' &&
      typeof Notifications.cancelScheduledNotificationAsync === 'function'
    ) {
      const scheduled = await Notifications.getAllScheduledNotificationsAsync();
      for (const req of scheduled) {
        const snapshot = toReminderSnapshot(req.identifier ?? '', req.content, req.trigger);
        if (!snapshot) continue;
        if (
          shouldCancelScheduledReminderOnSync(snapshot, {
            listId: ping.listId,
            accountUserId: ping.accountUserId,
            skipUnattributed,
            listRemoved: fetched.listRemoved,
            listArchived,
            todoById,
            nowMs,
          })
        ) {
          await Notifications.cancelScheduledNotificationAsync(req.identifier).catch(() => {});
        }
      }
    }
  } catch {
    // Ignore scheduled notification enumeration failures or partial test mocks.
  }

  if (!accountAuth.isNonActiveAccount) {
    const knownListTaskIds = collectCachedTaskIdsForList(getQueryClient(), ping.listId);
    await purgeDeletedListTasksFromNativeCalendar(
      ping.listId,
      fetched.listRemoved ? null : liveTaskIds,
      knownListTaskIds,
    ).catch(() => 0);

    if (!fetched.listRemoved && fetched.todos.length > 0) {
      await reconcileTasksWithNativeCalendar(fetched.todos, (id) => {
        const qc = getQueryClient();
        return id === ping.listId && fetched.listMeta?.name
          ? fetched.listMeta.name
          : qc
            ? getCachedListName(qc, id)
            : null;
      }).catch(() => 0);
    }

    let appliedQueryClient: QueryClient | undefined;
    while (true) {
      const targetQueryClient = getQueryClient();
      if (targetQueryClient && targetQueryClient !== appliedQueryClient) {
        appliedQueryClient = targetQueryClient;
        await applySilentSyncQueryCacheUpdates(
          targetQueryClient,
          ping,
          accountAuth.accountUserId,
          fetched,
          todoById,
        );
        await syncAllWidgets(targetQueryClient).catch(() => {});
        continue;
      }
      if (!appliedQueryClient) {
        await syncAllWidgets(undefined).catch(() => {});
        if (getQueryClient()) {
          continue;
        }
      }
      break;
    }
  }

  return true;
}

/**
 * Reconciles tray banners, scheduled local snoozes, native calendar events,
 * React Query caches, and Android home-screen widgets after a silent `sync_list` push.
 * Non-active multi-account slots use their own refresh token and only reconcile notifications.
 * Serializes concurrent pushes per (accountUserId, listId) so stale fetches cannot overwrite newer ones.
 */
export async function handleSilentSyncPing(
  rawEventOrData: unknown,
  queryClient?: QueryClient,
): Promise<boolean> {
  const ping = extractSilentSyncPushData(rawEventOrData);
  if (!ping) return false;

  const scopeKey = `${ping.accountUserId ?? ''}::${ping.listId}`;
  const active = activeSyncByScope.get(scopeKey);
  if (active) {
    if (queryClient) {
      active.queryClient = queryClient;
      if (active.pending) {
        active.pending.queryClient = queryClient;
      }
    }
    // Coalesce duplicate or stale versioned deliveries (e.g. NotificationReceivedListener +
    // TaskManager firing for the same revision, or an older revision arriving out of order)
    // without clobbering any queued follow-up (including a queued revision: 0 forced refresh).
    if (ping.revision > 0 && active.revision >= ping.revision) {
      return active.currentPromise;
    }
    if (active.pending) {
      if (
        ping.revision > active.pending.ping.revision ||
        (ping.revision === 0 && active.pending.ping.revision === 0)
      ) {
        active.pending.ping = ping;
      }
      return active.pending.promise;
    }
    let resolvePending!: (ok: boolean) => void;
    const pendingPromise = new Promise<boolean>((resolve) => {
      resolvePending = resolve;
    });
    active.pending = {
      ping,
      queryClient: queryClient ?? active.queryClient,
      promise: pendingPromise,
      resolve: resolvePending,
    };
    return pendingPromise;
  }

  let initialResolve!: (ok: boolean) => void;
  const initialPromise = new Promise<boolean>((resolve) => {
    initialResolve = resolve;
  });
  const entry: ActiveSyncEntry = {
    revision: ping.revision,
    queryClient,
    currentPromise: initialPromise,
  };
  activeSyncByScope.set(scopeKey, entry);

  let currentPing = ping;
  let resolveCurrent = initialResolve;

  try {
    while (true) {
      entry.revision = currentPing.revision;
      let ok = false;
      try {
        ok = await executeSilentSyncPing(currentPing, () => entry.queryClient);
      } catch {
        ok = false;
      }
      resolveCurrent(ok);

      const nextPending = entry.pending;
      if (!nextPending) break;
      entry.pending = undefined;
      currentPing = nextPending.ping;
      entry.queryClient = nextPending.queryClient;
      resolveCurrent = nextPending.resolve;
      entry.revision = nextPending.ping.revision;
      entry.currentPromise = nextPending.promise;
    }
  } finally {
    if (activeSyncByScope.get(scopeKey) === entry) {
      activeSyncByScope.delete(scopeKey);
    }
  }

  return initialPromise;
}
