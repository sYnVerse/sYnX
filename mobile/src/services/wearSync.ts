import { AppState, Platform } from 'react-native';
import type { QueryClient } from '@tanstack/react-query';
import {
  API_ENDPOINTS,
  WEAR_SCHEMA_VERSION,
  applyWearCompletionLocally,
  buildWearTodaySnapshot,
  fromWearCompleteMessage,
  parseWearCompleteMessage,
  serializeWearTodaySnapshot,
  type AgendaListEntry,
  type TodoItem,
  type TodoList,
  type WearTodaySnapshot,
} from '../shared';
import { callMobileApi } from '../api/callMobileApi';
import { getActiveAccountId, secureSessionStore } from '../api/client';
import {
  addWatchCompleteListener,
  addWatchRefreshListener,
  clearTodayTasksOnWatch,
  consumeWatchRefreshRequestedNative,
  drainPendingWatchCompletionsNative,
  isWearBridgeAvailable,
  pushTodayTasksToWatch,
} from '../../modules/synx-wear/src';
import { enqueueOfflineOutboxOp, reconcileOutboxOutcomes, replayOutboxOp } from './offlineOutbox';
import { getAgendaIncludeSharedLists } from './widgetPreferences';
import { resolveListTodos, syncAllWidgets } from './widgetSync';

const WEAR_SYNC_DEBOUNCE_MS = 500;
const WATCH_OP_DEDUPE_LIMIT = 200;
const WEAR_QUERY_KEYS = new Set(['todos', 'list_meta', 'lists', 'active_list_todos_preview']);

let wearSyncDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let lastPushedSignature: string | null = null;
const recentlyHandledOpIds = new Set<string>();

export interface WearSyncOptions {
  /** Wall-clock override (ms) for deterministic tests. */
  now?: number;
  /** Bypass in-memory unchanged payload deduplication and force a push. */
  force?: boolean;
  /** Locale override for formatted reminder labels. */
  locale?: string;
}

function isAndroidWearAvailable(): boolean {
  return Platform.OS === 'android' && isWearBridgeAvailable();
}

function buildPayloadSignature(snapshot: WearTodaySnapshot): string {
  return JSON.stringify({ ...snapshot, updatedAt: 0 });
}

function rememberHandledOpId(opId: string): boolean {
  if (recentlyHandledOpIds.has(opId)) return false;
  recentlyHandledOpIds.add(opId);
  if (recentlyHandledOpIds.size > WATCH_OP_DEDUPE_LIMIT) {
    const oldest = recentlyHandledOpIds.values().next().value;
    if (oldest !== undefined) recentlyHandledOpIds.delete(oldest);
  }
  return true;
}

function isWearRelevantQueryEvent(event: {
  type?: string;
  query?: { queryKey?: unknown };
}): boolean {
  if (event?.type !== 'updated') return false;
  const key = event.query?.queryKey;
  return Array.isArray(key) && WEAR_QUERY_KEYS.has(String(key[0]));
}

async function resolveListsForWear(
  queryClient: QueryClient | undefined,
  includeSharedLists: boolean,
): Promise<TodoList[] | null> {
  const cached =
    queryClient?.getQueryData<TodoList[]>(['lists', 'all']) ??
    queryClient?.getQueryData<TodoList[]>(['lists']);
  let lists = cached;
  if (!lists) {
    const res = await callMobileApi<{ lists?: TodoList[] }>(API_ENDPOINTS.lists.list());
    lists = res.data?.lists || [];
  }
  return lists.filter((l) => !l.isArchived && (includeSharedLists || l.isOwner !== false));
}

async function loadEntriesForWear(
  activeLists: readonly TodoList[],
  queryClient?: QueryClient,
): Promise<AgendaListEntry[]> {
  return await Promise.all(
    activeLists.map(async (list) => ({
      list,
      todos: await resolveListTodos(list.id, queryClient),
    })),
  );
}

/** Resets internal test/session deduplication state (used on logout and in tests). */
export function resetWearSyncCache(): void {
  lastPushedSignature = null;
  recentlyHandledOpIds.clear();
}

/**
 * Pushes a compact signed-out snapshot to the Wear OS watch so cached tasks
 * are cleared immediately when the user signs out.
 */
export async function clearWearTasksLoggedOut(now = Date.now()): Promise<boolean> {
  resetWearSyncCache();
  if (!isAndroidWearAvailable()) return false;

  const signedOutPayload = serializeWearTodaySnapshot({
    v: WEAR_SCHEMA_VERSION,
    isLoggedIn: false,
    updatedAt: now,
    overdueCount: 0,
    todayCount: 0,
    totalCount: 0,
    tasks: [],
    upNextTasks: [],
    upNextCount: 0,
  });
  try {
    return await clearTodayTasksOnWatch(signedOutPayload);
  } catch (err) {
    console.warn('[wearSync] Failed to clear Wear OS tasks on sign-out:', err);
    return false;
  }
}

async function buildSignedInWearSnapshot(
  queryClient: QueryClient | undefined,
  options: WearSyncOptions | undefined,
  userId: string | null | undefined,
  now: number,
): Promise<WearTodaySnapshot | null> {
  const accountId = userId === undefined ? await getActiveAccountId() : userId;
  const includeSharedLists = await getAgendaIncludeSharedLists(accountId ?? undefined);
  const activeLists = await resolveListsForWear(queryClient, includeSharedLists);
  if (!activeLists) return null;

  const entries = await loadEntriesForWear(activeLists, queryClient);
  return buildWearTodaySnapshot(entries, {
    includeSharedLists,
    isLoggedIn: true,
    now,
    locale: options?.locale,
  });
}

async function pushIfChanged(snapshot: WearTodaySnapshot, force?: boolean): Promise<boolean> {
  const signature = buildPayloadSignature(snapshot);
  if (!force && signature === lastPushedSignature) return false;
  const pushed = await pushTodayTasksToWatch(serializeWearTodaySnapshot(snapshot));
  if (pushed) lastPushedSignature = signature;
  return pushed;
}

/**
 * Builds and pushes today's active tasks (<100 KB JSON) to `/tasks/today`
 * over the Google Wearable Data Layer.
 */
export async function syncWearTodayTasks(
  queryClient?: QueryClient,
  options?: WearSyncOptions,
  userId?: string | null,
): Promise<boolean> {
  if (!isAndroidWearAvailable()) return false;

  try {
    const now = options?.now ?? Date.now();
    const token = await secureSessionStore.getAccessToken();
    if (!token) return await clearWearTasksLoggedOut(now);

    const snapshot = await buildSignedInWearSnapshot(queryClient, options, userId, now);
    if (!snapshot) return false;
    return await pushIfChanged(snapshot, options?.force);
  } catch (err) {
    console.warn('[wearSync] Error pushing tasks to Wear OS:', err);
    return false;
  }
}

/**
 * Processes a single `/tasks/complete` JSON payload sent from the Wear OS watch:
 * 1. Validates and deduplicates by `opId`
 * 2. Applies an optimistic update to the React Query cache immediately
 * 3. Replays via the unified offline outbox (queuing for retry on network errors)
 * 4. Reconciles caches, calendar, widgets, and pushes the refreshed watch snapshot
 */
export async function handleWatchCompleteMessage(
  rawPayload: string,
  queryClient?: QueryClient,
  options?: WearSyncOptions,
): Promise<boolean> {
  const msg = parseWearCompleteMessage(rawPayload);
  if (!msg) return false;

  const dedupeOpId = fromWearCompleteMessage(msg).opId;
  if (!rememberHandledOpId(dedupeOpId)) return false;

  const accountUserId = (await getActiveAccountId().catch(() => null)) ?? undefined;
  const op = fromWearCompleteMessage(msg, accountUserId);

  if (queryClient) {
    queryClient.setQueryData<TodoItem[]>(['todos', msg.listId], (old) =>
      applyWearCompletionLocally(old, msg),
    );
    queryClient.setQueryData<TodoItem[]>(['active_list_todos_preview', msg.listId], (old) =>
      applyWearCompletionLocally(old, msg),
    );
  }

  let outcome: Awaited<ReturnType<typeof replayOutboxOp>>;
  try {
    outcome = await replayOutboxOp(op);
    if (outcome.status === 'retry') {
      await enqueueOfflineOutboxOp(op);
      return true;
    }
  } catch (err) {
    // Allow subsequent retries if replay or fallback persistence threw unexpectedly.
    recentlyHandledOpIds.delete(dedupeOpId);
    throw err;
  }

  await reconcileOutboxOutcomes([outcome], {
    queryClient,
    syncWidgets: queryClient ? () => syncAllWidgets(queryClient) : undefined,
  });

  await syncWearTodayTasks(queryClient, { ...options, force: true }, accountUserId ?? null);
  return true;
}

/**
 * Drains watch completions buffered natively while the phone app was backgrounded
 * or stopped, and pushes a fresh `/tasks/today` payload if the watch requested one.
 */
export async function drainPendingWatchCompletions(
  queryClient?: QueryClient,
  options?: WearSyncOptions,
): Promise<number> {
  if (!isAndroidWearAvailable()) return 0;

  const payloads = await drainPendingWatchCompletionsNative();
  let processed = 0;
  for (const raw of payloads) {
    if (await handleWatchCompleteMessage(raw, queryClient, options)) {
      processed += 1;
    }
  }

  if (await consumeWatchRefreshRequestedNative()) {
    await syncWearTodayTasks(queryClient, { ...options, force: true });
  }
  return processed;
}

function scheduleDebouncedWearPush(queryClient: QueryClient, force = false): void {
  if (wearSyncDebounceTimer) clearTimeout(wearSyncDebounceTimer);
  wearSyncDebounceTimer = setTimeout(() => {
    wearSyncDebounceTimer = null;
    void syncWearTodayTasks(queryClient, { force });
  }, WEAR_SYNC_DEBOUNCE_MS);
}

function runDrainAndSync(queryClient: QueryClient): void {
  void drainPendingWatchCompletions(queryClient)
    .then(() => syncWearTodayTasks(queryClient))
    .catch((err) => {
      console.warn('[wearSync] drainAndSync failed:', err);
    });
}

function clearDebounceTimer(): void {
  if (!wearSyncDebounceTimer) return;
  clearTimeout(wearSyncDebounceTimer);
  wearSyncDebounceTimer = null;
}

/**
 * Starts the phone-to-watch sync service on Android:
 * - Drains queued watch completions and pushes an initial snapshot on launch
 * - Pushes updated `/tasks/today` snapshots whenever React Query list/todo caches change
 * - Listens for live `/tasks/complete` and `/tasks/refresh` messages from the watch
 * - Re-syncs on app foreground transitions
 */
export function startWearSyncService(queryClient: QueryClient): () => void {
  if (!isAndroidWearAvailable()) return () => {};

  runDrainAndSync(queryClient);

  const completeSub = addWatchCompleteListener((event) => {
    if (!event?.payload) return;
    void handleWatchCompleteMessage(event.payload, queryClient).catch((err) => {
      console.warn('[wearSync] Failed to handle watch completion:', err);
    });
  });

  const refreshSub = addWatchRefreshListener(() => {
    void syncWearTodayTasks(queryClient, { force: true }).catch((err) => {
      console.warn('[wearSync] Failed to handle watch refresh request:', err);
    });
  });

  const appStateSub = AppState.addEventListener('change', (nextState) => {
    if (nextState === 'active') runDrainAndSync(queryClient);
  });

  const queryCacheUnsub = queryClient.getQueryCache().subscribe((event) => {
    if (isWearRelevantQueryEvent(event)) scheduleDebouncedWearPush(queryClient);
  });

  return () => {
    completeSub.remove();
    refreshSub.remove();
    appStateSub.remove();
    queryCacheUnsub();
    clearDebounceTimer();
  };
}
