import AsyncStorage from '@react-native-async-storage/async-storage';
import type { QueryClient } from '@tanstack/react-query';
import {
  API_ENDPOINTS,
  SYNX_OFFLINE_OUTBOX_KEY,
  SYNX_PENDING_NOTIFICATION_OPS_KEY,
  classifyOutboxReplayError,
  extractOutboxOps,
  extractPendingNotificationOps,
  fromPendingNotificationOp,
  getIncompleteSubtasks,
  isRecurring,
  reconcileOutboxOpGroups,
  reconcileOutboxOps,
  removeHandledOutboxOps,
  shouldPromptSubtaskCompletion,
  type OutboxOp,
  type OutboxReplayOutcome,
  type TodoItem,
} from '../shared';
import { callMobileApi } from '../api/callMobileApi';
import {
  executeWithAccountAuth,
  readMobileAccountStore,
  resolveAccountRequestAuth,
  type AccountRequestAuth,
} from '../api/client';
import { reconcileTasksWithNativeCalendar } from './calendar';
import { getCachedListName } from './listNames';
import { notifyOpenSubtasksForTask } from './subtaskPromptNotification';

const OUTBOX_SERVER_CHECK_TIMEOUT_MS = 5000;

let outboxQueueLock: Promise<unknown> = Promise.resolve();
let isDrainingOutbox = false;
let drainOutboxRequestedWhileBusy = false;
const inFlightSnoozeByScope = new Map<string, Extract<OutboxOp, { kind: 'snooze' }>>();
export interface OfflineOutboxStatus {
  pendingCount: number;
  hasReplayError: boolean;
  isDraining: boolean;
}

type OutboxCountListener = (count: number) => void;
type OutboxStatusListener = (status: OfflineOutboxStatus) => void;
const outboxCountListeners = new Set<OutboxCountListener>();
const outboxStatusListeners = new Set<OutboxStatusListener>();
let currentOutboxStatus: OfflineOutboxStatus = {
  pendingCount: 0,
  hasReplayError: false,
  isDraining: false,
};

export function getOfflineOutboxStatus(): OfflineOutboxStatus {
  return { ...currentOutboxStatus };
}

export function subscribeOfflineOutbox(listener: OutboxCountListener): () => void {
  outboxCountListeners.add(listener);
  return () => {
    outboxCountListeners.delete(listener);
  };
}

export function subscribeOfflineOutboxStatus(listener: OutboxStatusListener): () => void {
  outboxStatusListeners.add(listener);
  return () => {
    outboxStatusListeners.delete(listener);
  };
}

function notifyOutboxStatus(): void {
  const snapshot = getOfflineOutboxStatus();
  for (const listener of outboxStatusListeners) {
    try {
      listener(snapshot);
    } catch {
      // Ignore listener errors
    }
  }
}

function notifyOutboxCount(count: number): void {
  currentOutboxStatus = {
    ...currentOutboxStatus,
    pendingCount: count,
    hasReplayError: count === 0 ? false : currentOutboxStatus.hasReplayError,
  };
  for (const listener of outboxCountListeners) {
    try {
      listener(count);
    } catch {
      // Ignore listener errors
    }
  }
  notifyOutboxStatus();
}

/**
 * Hydrates `currentOutboxStatus` from AsyncStorage on cold start so listeners
 * and early drain error handlers see the persisted pending operation count.
 */
export async function hydrateOfflineOutboxStatus(): Promise<OfflineOutboxStatus> {
  const ops = await readOfflineOutboxOps();
  const count = ops.length;
  currentOutboxStatus = {
    ...currentOutboxStatus,
    pendingCount: count,
    hasReplayError: count === 0 ? false : currentOutboxStatus.hasReplayError,
  };
  notifyOutboxStatus();
  return getOfflineOutboxStatus();
}

function outboxScopeKey(op: Pick<OutboxOp, 'accountUserId' | 'todoId'>): string {
  return `${op.accountUserId ?? ''}::${op.todoId}`;
}

function withOutboxQueueLock<T>(work: () => Promise<T>): Promise<T> {
  const run = outboxQueueLock.then(work, work);
  outboxQueueLock = run.catch(() => undefined);
  return run;
}

function findTodoInList(
  list: readonly TodoItem[] | undefined,
  todoId: string,
): TodoItem | undefined {
  if (!list) return undefined;
  for (const item of list) {
    if (item.id === todoId) return item;
    const nested = item.subtasks?.find((s) => s.id === todoId);
    if (nested) return nested;
  }
  return undefined;
}

function patchTodoInQueryCaches(
  queryClient: QueryClient | undefined,
  listId: string | undefined,
  todoId: string,
  updater: (item: TodoItem) => TodoItem,
): void {
  if (!queryClient || !listId) return;
  const patchList = (old: TodoItem[] | undefined): TodoItem[] | undefined => {
    if (!old) return old;
    return old.map((t) => {
      if (t.id === todoId) return updater(t);
      if (t.subtasks?.some((s) => s.id === todoId)) {
        return {
          ...t,
          subtasks: t.subtasks.map((s) => (s.id === todoId ? updater(s) : s)),
        };
      }
      return t;
    });
  };
  queryClient.setQueryData<TodoItem[]>(['todos', listId], patchList);
  queryClient.setQueryData<TodoItem[]>(['active_list_todos_preview', listId], patchList);
}

/**
 * Reads queued ops from `SYNX_OFFLINE_OUTBOX`, transparently migrating any legacy
 * entries stored under `SYNX_PENDING_NOTIFICATION_OPS` without losing ops.
 */
export async function readOfflineOutboxOps(): Promise<OutboxOp[]> {
  let currentOps: OutboxOp[] = [];
  try {
    const raw = await AsyncStorage.getItem(SYNX_OFFLINE_OUTBOX_KEY);
    if (raw) {
      currentOps = extractOutboxOps(JSON.parse(raw));
    }
  } catch {
    currentOps = [];
  }

  let legacyOps: OutboxOp[] = [];
  let hadLegacyKey = false;
  try {
    const legacyRaw = await AsyncStorage.getItem(SYNX_PENDING_NOTIFICATION_OPS_KEY);
    if (legacyRaw !== null) {
      hadLegacyKey = true;
      legacyOps = extractPendingNotificationOps(JSON.parse(legacyRaw)).map(
        fromPendingNotificationOp,
      );
    }
  } catch {
    // Malformed legacy data; drop only if unreadable after migration below.
  }

  if (hadLegacyKey) {
    const merged = reconcileOutboxOps([...legacyOps, ...currentOps]);
    await writeOfflineOutboxOps(merged);
    await AsyncStorage.removeItem(SYNX_PENDING_NOTIFICATION_OPS_KEY).catch(() => {});
    return merged;
  }

  return currentOps;
}

export async function writeOfflineOutboxOps(ops: readonly OutboxOp[]): Promise<void> {
  if (ops.length === 0) {
    await AsyncStorage.removeItem(SYNX_OFFLINE_OUTBOX_KEY);
  } else {
    await AsyncStorage.setItem(SYNX_OFFLINE_OUTBOX_KEY, JSON.stringify(ops));
  }
  notifyOutboxCount(ops.length);
}

function ensureOutboxOpId(op: OutboxOp): OutboxOp {
  if (typeof op.opId === 'string' && op.opId.trim().length > 0) {
    return op;
  }
  const generated =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${op.kind}:${op.todoId}:${op.at}:${Math.random().toString(36).slice(2, 10)}`;
  return { ...op, opId: generated };
}

export async function enqueueOfflineOutboxOp(op: OutboxOp): Promise<void> {
  const identifiedOp = ensureOutboxOpId(op);
  await withOutboxQueueLock(async () => {
    const existing = await readOfflineOutboxOps();
    const scope = outboxScopeKey(identifiedOp);
    const inFlightSnooze = inFlightSnoozeByScope.get(scope);
    if (identifiedOp.kind === 'snooze' && inFlightSnooze) {
      const nextOp: Extract<OutboxOp, { kind: 'snooze' }> = {
        ...identifiedOp,
        expectedReminderAt: inFlightSnooze.payload.reminderAt,
      };
      const remaining = existing.filter((e) => e.opId !== inFlightSnooze.opId);
      const coalescedPending = reconcileOutboxOps([...remaining, nextOp]);
      await writeOfflineOutboxOps([inFlightSnooze, ...coalescedPending]);
    } else {
      const reconciled = reconcileOutboxOps([...existing, identifiedOp]);
      await writeOfflineOutboxOps(reconciled);
    }
    if (isDrainingOutbox) {
      drainOutboxRequestedWhileBusy = true;
    }
  });
}

async function fetchServerTodosForOutbox(
  listId: string,
  accountAuth: AccountRequestAuth,
): Promise<TodoItem[] | null> {
  if (!listId) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const controller = typeof AbortController === 'function' ? new AbortController() : undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller?.abort();
        reject(new Error('Timed out'));
      }, OUTBOX_SERVER_CHECK_TIMEOUT_MS);
    });
    const res = await Promise.race([
      executeWithAccountAuth(accountAuth, (extra) =>
        callMobileApi<{ todos?: TodoItem[] }>(API_ENDPOINTS.todos.list(listId), undefined, {
          timeout: OUTBOX_SERVER_CHECK_TIMEOUT_MS,
          ...(controller ? { signal: controller.signal } : {}),
          ...(extra ?? {}),
        }),
      ),
      timeout,
    ]);
    const todos = res?.data?.todos;
    return Array.isArray(todos) ? todos : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Replays a single canonical outbox op against the server with pre-flight guards:
 * - `"complete"` omits `baseFields` so cosmetic edits on another device never bounce
 *   queued offline check-offs, while respecting deleted/already-done tasks and open subtasks.
 * - `"snooze"` (#300 item 3) drops stale snoozes as `"rejected"` when the task was deleted,
 *   completed, or its `reminderAt` already moved away from `op.expectedReminderAt`. Legacy
 *   queued snoozes without `expectedReminderAt` still replay when the task is open.
 */
function isConflictTodo(value: unknown): value is TodoItem {
  return (
    value !== null && typeof value === 'object' && 'id' in value && typeof value.id === 'string'
  );
}

export async function replayOutboxOp(op: OutboxOp): Promise<OutboxReplayOutcome> {
  try {
    const accountAuth = await resolveAccountRequestAuth(op.accountUserId);
    if (op.kind === 'complete') {
      if (op.payload.completed && op.listId) {
        const serverTodos = await fetchServerTodosForOutbox(op.listId, accountAuth);
        if (serverTodos !== null) {
          const serverTask = findTodoInList(serverTodos, op.todoId);
          if (!serverTask) {
            return { op, status: 'rejected' };
          }
          if (!isRecurring(serverTask.recurrence) && serverTask.completed) {
            return { op, status: 'applied', todo: serverTask };
          }
          if (
            !op.payload.subtaskAction &&
            shouldPromptSubtaskCompletion(serverTask, true, serverTodos)
          ) {
            return {
              op,
              status: 'open_subtasks',
              todo: serverTask,
              openSubtaskCount: getIncompleteSubtasks(serverTask, serverTodos).length,
            };
          }
        }
      }

      const body = {
        completed: op.payload.completed,
        completedAt: op.at,
        ...(op.payload.subtaskAction ? { subtaskAction: op.payload.subtaskAction } : {}),
        ...(op.payload.source ? { source: op.payload.source } : {}),
        ...(op.opId ? { opId: op.opId } : {}),
        ...(op.expectedReminderAt !== undefined
          ? { expectedReminderAt: op.expectedReminderAt }
          : {}),
      };
      const res = await executeWithAccountAuth(accountAuth, (extra) =>
        callMobileApi<{ todo?: TodoItem }>(
          API_ENDPOINTS.todos.setCompleted(op.todoId),
          body,
          extra,
        ),
      );
      return { op, status: 'applied', todo: res.data?.todo };
    }

    // kind === "snooze"
    if (op.listId) {
      const serverTodos = await fetchServerTodosForOutbox(op.listId, accountAuth);
      if (serverTodos !== null) {
        const serverTask = findTodoInList(serverTodos, op.todoId);
        if (!serverTask || serverTask.completed) {
          return { op, status: 'rejected' };
        }
        if (
          op.expectedReminderAt !== undefined &&
          (serverTask.reminderAt ?? null) !== (op.expectedReminderAt ?? null)
        ) {
          return { op, status: 'rejected' };
        }
      }
    }

    const snoozeBody = {
      reminderAt: op.payload.reminderAt,
      ...(op.expectedReminderAt !== undefined
        ? { baseFields: { reminderAt: op.expectedReminderAt } }
        : {}),
    };
    const res = await executeWithAccountAuth(accountAuth, (extra) =>
      callMobileApi<{ todo?: TodoItem }>(API_ENDPOINTS.todos.update(op.todoId), snoozeBody, extra),
    );
    let todo = res.data?.todo;
    if (op.payload.reminderAt <= Date.now()) {
      try {
        const marked = await executeWithAccountAuth(accountAuth, (extra) =>
          callMobileApi<{ todo?: TodoItem }>(
            API_ENDPOINTS.todos.markReminderSent(op.todoId),
            undefined,
            extra,
          ),
        );
        if (marked.data?.todo) {
          todo = marked.data.todo;
        }
      } catch {
        // Non-fatal: snooze update already landed on the server.
      }
    }
    return { op, status: 'applied', todo };
  } catch (err: unknown) {
    const errObj = err && typeof err === 'object' ? Object.fromEntries(Object.entries(err)) : null;
    const responseData =
      errObj?.response && typeof errObj.response === 'object'
        ? Object.fromEntries(Object.entries(errObj.response))
        : undefined;
    const dataObj =
      responseData?.data && typeof responseData.data === 'object'
        ? Object.fromEntries(Object.entries(responseData.data))
        : undefined;
    const errStatus = typeof responseData?.status === 'number' ? responseData.status : undefined;
    const errCode = typeof dataObj?.code === 'string' ? dataObj.code : undefined;
    const status = classifyOutboxReplayError(errStatus, errCode);
    if (status === 'open_subtasks') {
      const countRaw = dataObj?.openSubtaskCount;
      return {
        op,
        status: 'open_subtasks',
        ...(typeof countRaw === 'number' && countRaw > 0 ? { openSubtaskCount: countRaw } : {}),
      };
    }
    if (status === 'conflict') {
      const conflictTodo = dataObj?.todo;
      return {
        op,
        status: 'conflict',
        ...(isConflictTodo(conflictTodo) ? { todo: conflictTodo } : {}),
      };
    }
    return { op, status };
  }
}

/**
 * Reconciles React Query caches, native calendar events, widgets, and open-subtask
 * notifications across ALL terminal replay outcomes (`applied`, `conflict`, `rejected`,
 * `open_subtasks`) for the active account (#300 item 2).
 */
export async function reconcileOutboxOutcomes(
  outcomes: readonly OutboxReplayOutcome[],
  options?: {
    queryClient?: QueryClient;
    syncWidgets?: () => Promise<void>;
    skipOpenSubtaskNotify?: boolean;
  },
): Promise<void> {
  if (outcomes.length === 0) return;

  const queryClient = options?.queryClient;
  const activeStore = await readMobileAccountStore().catch(() => null);
  const activeAccountId = activeStore?.activeUserId;
  const isForActiveAccount = (op: OutboxOp) =>
    !op.accountUserId || !activeAccountId || op.accountUserId === activeAccountId;

  const listsToRefresh = new Set<string>();
  const calendarTodos: TodoItem[] = [];
  const openSubtaskOutcomes: Extract<OutboxReplayOutcome, { status: 'open_subtasks' }>[] = [];
  let hasActiveTerminalOutcome = false;

  for (const outcome of outcomes) {
    if (outcome.status === 'retry') continue;
    const forActive = isForActiveAccount(outcome.op);

    if (outcome.status === 'open_subtasks') {
      openSubtaskOutcomes.push(outcome);
    }

    if (!forActive) continue;
    hasActiveTerminalOutcome = true;

    const listId =
      (outcome.status === 'applied' ||
      outcome.status === 'conflict' ||
      outcome.status === 'open_subtasks'
        ? outcome.todo?.listId
        : undefined) ?? outcome.op.listId;
    if (listId) {
      listsToRefresh.add(listId);
    }

    if ((outcome.status === 'applied' || outcome.status === 'conflict') && outcome.todo) {
      const syncedTodo = outcome.todo;
      calendarTodos.push(syncedTodo);
      patchTodoInQueryCaches(queryClient, listId, syncedTodo.id, (item) => ({
        ...item,
        ...syncedTodo,
        subtasks: item.subtasks,
      }));
      void queryClient?.invalidateQueries({
        queryKey: ['todo-completions', syncedTodo.id],
        refetchType: 'all',
      });
    }
  }

  if (queryClient && listsToRefresh.size > 0) {
    for (const listId of listsToRefresh) {
      void queryClient.invalidateQueries({ queryKey: ['todos', listId], refetchType: 'all' });
      void queryClient.invalidateQueries({ queryKey: ['list_meta', listId], refetchType: 'all' });
    }
    void queryClient.invalidateQueries({ queryKey: ['lists'] });
  }

  if (calendarTodos.length > 0) {
    await reconcileTasksWithNativeCalendar(
      calendarTodos,
      queryClient ? (listId) => getCachedListName(queryClient, listId) : undefined,
    ).catch(() => 0);
  }

  if (hasActiveTerminalOutcome && options?.syncWidgets) {
    await options.syncWidgets().catch(() => {});
  }

  if (!options?.skipOpenSubtaskNotify) {
    for (const outcome of openSubtaskOutcomes) {
      const listId = outcome.todo?.listId ?? outcome.op.listId;
      const cachedTask =
        outcome.todo ??
        (listId
          ? queryClient
              ?.getQueryData<TodoItem[]>(['todos', listId])
              ?.find((t) => t.id === outcome.op.todoId)
          : undefined);
      await notifyOpenSubtasksForTask({
        todoId: outcome.op.todoId,
        listId,
        ...(outcome.op.accountUserId ? { accountUserId: outcome.op.accountUserId } : {}),
        taskText: cachedTask?.text,
        openCount: outcome.openSubtaskCount,
        ...(outcome.op.kind === 'complete' && outcome.op.payload.source === 'widget'
          ? {}
          : { openInAppIfActive: isForActiveAccount(outcome.op) }),
      });
    }
  }
}

/**
 * Drains and replays all queued ops from `SYNX_OFFLINE_OUTBOX` (migrating legacy
 * `SYNX_PENDING_NOTIFICATION_OPS` automatically) and reconciles all terminal outcomes.
 */
export async function drainOfflineOutbox(
  queryClient?: QueryClient,
  options?: {
    syncWidgets?: () => Promise<void>;
    replayOp?: (op: OutboxOp) => Promise<OutboxReplayOutcome | undefined>;
  },
): Promise<OutboxReplayOutcome[]> {
  if (isDrainingOutbox) {
    drainOutboxRequestedWhileBusy = true;
    return [];
  }

  const allOutcomes: OutboxReplayOutcome[] = [];
  const replay = options?.replayOp ?? replayOutboxOp;
  isDrainingOutbox = true;
  currentOutboxStatus = { ...currentOutboxStatus, isDraining: true };
  notifyOutboxStatus();
  try {
    do {
      drainOutboxRequestedWhileBusy = false;

      const snapshot = await withOutboxQueueLock(() => readOfflineOutboxOps());
      if (snapshot.length === 0) {
        currentOutboxStatus = { ...currentOutboxStatus, pendingCount: 0, hasReplayError: false };
        continue;
      }

      const groups = reconcileOutboxOpGroups(snapshot);
      const reconciled = groups.map((g) => g.op);
      for (const op of reconciled) {
        if (op.kind === 'snooze') {
          inFlightSnoozeByScope.set(outboxScopeKey(op), op);
        }
      }
      const outcomes: OutboxReplayOutcome[] = [];
      let hadReplayError = false;
      try {
        try {
          for (const op of reconciled) {
            const outcome = await replay(op);
            if (!outcome) {
              hadReplayError = true;
              break;
            }
            outcomes.push(outcome);
            if (outcome.status === 'retry') {
              hadReplayError = true;
            }
          }
        } catch (err) {
          hadReplayError = true;
          console.warn('[offlineOutbox] Replay aborted early:', err);
        }
        allOutcomes.push(...outcomes);

        const handled = groups.flatMap((group, idx) =>
          outcomes[idx] != null && outcomes[idx].status !== 'retry' ? group.sourceOps : [],
        );

        let remainingCount = snapshot.length;
        if (handled.length > 0) {
          remainingCount = await withOutboxQueueLock(async () => {
            const latest = await readOfflineOutboxOps();
            const remaining = removeHandledOutboxOps(latest, handled);
            await writeOfflineOutboxOps(remaining);
            return remaining.length;
          });
        }
        currentOutboxStatus = {
          ...currentOutboxStatus,
          pendingCount: remainingCount,
          hasReplayError: remainingCount > 0 && hadReplayError,
        };
      } finally {
        for (const op of reconciled) {
          if (
            op.kind === 'snooze' &&
            inFlightSnoozeByScope.get(outboxScopeKey(op))?.opId === op.opId
          ) {
            inFlightSnoozeByScope.delete(outboxScopeKey(op));
          }
        }
      }

      await reconcileOutboxOutcomes(outcomes, {
        queryClient,
        syncWidgets: options?.syncWidgets,
      });
    } while (drainOutboxRequestedWhileBusy);
  } catch (e) {
    currentOutboxStatus = {
      ...currentOutboxStatus,
      hasReplayError: currentOutboxStatus.pendingCount > 0,
    };
    console.warn('[offlineOutbox] Error draining offline outbox:', e);
  } finally {
    isDrainingOutbox = false;
    currentOutboxStatus = { ...currentOutboxStatus, isDraining: false };
    notifyOutboxStatus();
  }
  return allOutcomes;
}
