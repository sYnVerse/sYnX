import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  SYNX_OFFLINE_OUTBOX_KEY,
  SYNX_PENDING_NOTIFICATION_OPS_KEY,
  classifyOutboxReplayError,
  extractOutboxOps,
  fromPendingNotificationOp,
  fromWidgetPendingOp,
  reconcileOutboxOps,
  removeHandledOutboxOps,
  type OutboxOp,
  type TodoItem,
} from '../shared';
import {
  MAX_MOBILE_ACCOUNTS,
  MOBILE_ACCESS_TOKEN_KEY,
  MOBILE_ACCOUNTS_STORE_KEY,
  MOBILE_SESSION_ID_KEY,
  parseMobileAccountStore,
  serializeMobileAccountStore,
  upsertMobileAccount,
} from '../shared/mobile-session';

const mocks = vi.hoisted(() => {
  const asyncStore = new Map<string, string>();
  const secureStoreMap = new Map<string, string>();

  const asyncStorage = {
    getItem: vi.fn(async (key: string) => asyncStore.get(key) ?? null),
    setItem: vi.fn(async (key: string, val: string) => {
      asyncStore.set(key, val);
    }),
    removeItem: vi.fn(async (key: string) => {
      asyncStore.delete(key);
    }),
  };

  const secureStore = {
    getItemAsync: vi.fn(async (key: string) => secureStoreMap.get(key) ?? null),
    setItemAsync: vi.fn(async (key: string, val: string) => {
      secureStoreMap.set(key, val);
    }),
    deleteItemAsync: vi.fn(async (key: string) => {
      secureStoreMap.delete(key);
    }),
  };

  const reactNative = {
    Platform: { OS: 'android' },
    Alert: { alert: vi.fn() },
  };

  const calendar = {
    reconcileTasksWithNativeCalendar: vi.fn(async () => 0),
    syncTaskToNativeCalendar: vi.fn(async () => null),
  };

  const listNames = {
    getCachedListName: vi.fn(() => 'Inbox'),
  };

  const subtaskPrompt = {
    notifyOpenSubtasksForTask: vi.fn(async () => undefined),
  };

  const toast = {
    showError: vi.fn(),
    showSuccess: vi.fn(),
    showToast: vi.fn(),
  };

  return {
    asyncStore,
    secureStoreMap,
    asyncStorage,
    secureStore,
    reactNative,
    calendar,
    listNames,
    subtaskPrompt,
    toast,
  };
});

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: mocks.asyncStorage,
  ...mocks.asyncStorage,
}));
vi.mock('expo-secure-store', () => mocks.secureStore);
vi.mock('expo-updates', () => ({
  runtimeVersion: '1.0.0',
  channel: 'preview',
  updateId: 'upd-1',
  isEmergencyLaunch: false,
}));
vi.mock('expo-application', () => ({
  nativeApplicationVersion: '5.0.0',
  nativeBuildVersion: '42',
}));
vi.mock('expo-constants', () => ({
  default: { expoConfig: { version: '5.0.0' } },
}));
vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
  impactAsync: vi.fn(async () => {}),
  notificationAsync: vi.fn(async () => {}),
}));
vi.mock('react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native', () => mocks.reactNative);
vi.mock('../mobile/src/services/calendar', () => mocks.calendar);
vi.mock('../mobile/src/services/listNames', () => mocks.listNames);
vi.mock('../mobile/src/services/subtaskPromptNotification', () => mocks.subtaskPrompt);

import * as clientModule from '../mobile/src/api/client';
import {
  apiClient,
  executeWithAccountAuth,
  mutateMobileAccountStore,
  resolveAccountRequestAuth,
  updateStoredMobileAccountTokens,
} from '../mobile/src/api/client';
import {
  drainOfflineOutbox,
  enqueueOfflineOutboxOp,
  readOfflineOutboxOps,
  reconcileOutboxOutcomes,
  replayOutboxOp,
} from '../mobile/src/services/offlineOutbox';

function makeTodo(overrides: Partial<TodoItem> & { id: string }): TodoItem {
  return {
    listId: 'list-1',
    text: 'Task',
    completed: false,
    createdAt: 1000,
    priority: 'none',
    recurrence: 'none',
    reminderSent: false,
    version: 1,
    ...overrides,
  };
}

describe('Stage 1b: shared offline outbox, migration, #300 items 2 & 3, and per-account refresh', () => {
  beforeEach(() => {
    mocks.asyncStore.clear();
    mocks.secureStoreMap.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('classifies outbox errors, reconciles latest op per scope, and adapts widget/notification ops', () => {
    expect(classifyOutboxReplayError(409, 'open_subtasks')).toBe('open_subtasks');
    expect(classifyOutboxReplayError(409, 'version_conflict')).toBe('conflict');
    expect(classifyOutboxReplayError(404)).toBe('rejected');
    expect(classifyOutboxReplayError(403)).toBe('rejected');
    expect(classifyOutboxReplayError(500)).toBe('retry');
    expect(classifyOutboxReplayError(undefined)).toBe('retry');

    const widgetOp = fromWidgetPendingOp({
      todoId: 't1',
      listId: 'l1',
      completed: true,
      at: 100,
      opId: 'w-1',
    });
    expect(widgetOp).toMatchObject({
      opId: 'w-1',
      kind: 'complete',
      todoId: 't1',
      listId: 'l1',
      payload: { completed: true, source: 'widget' },
    });

    const legacySnooze = fromPendingNotificationOp({
      kind: 'snooze',
      todoId: 't2',
      listId: 'l1',
      reminderAt: 5000,
      at: 200,
    });
    expect(legacySnooze.expectedReminderAt).toBeUndefined();
    expect(legacySnooze.opId).toBe('notif:snooze:t2:200');

    const laterComplete: OutboxOp = {
      opId: 'w-2',
      kind: 'complete',
      todoId: widgetOp.todoId,
      listId: widgetOp.listId,
      at: 300,
      payload: { completed: false, source: 'widget' },
    };
    const reconciled = reconcileOutboxOps([widgetOp, legacySnooze, laterComplete]);
    expect(reconciled.map((o) => o.opId)).toEqual(['notif:snooze:t2:200', 'w-2']);

    // Newer op queued while draining is preserved by removeHandledOutboxOps
    const newerTap: OutboxOp = { ...laterComplete, opId: 'w-3', at: 400 };
    const remaining = removeHandledOutboxOps([widgetOp, laterComplete, newerTap], [laterComplete]);
    expect(remaining.map((o) => o.opId)).toEqual(['w-3']);

    expect(extractOutboxOps([widgetOp, { invalid: true }])).toHaveLength(1);
  });

  it('migrates legacy SYNX_PENDING_NOTIFICATION_OPS to SYNX_OFFLINE_OUTBOX without losing ops and replays legacy snooze (Q7)', async () => {
    // Seed legacy queue with a snooze that has no expectedReminderAt and no opId
    mocks.asyncStore.set(
      SYNX_PENDING_NOTIFICATION_OPS_KEY,
      JSON.stringify([
        {
          kind: 'snooze',
          todoId: 'legacy-snooze',
          listId: 'list-1',
          reminderAt: Date.now() + 600_000,
          at: 1000,
        },
      ]),
    );

    const migrated = await readOfflineOutboxOps();
    expect(migrated).toHaveLength(1);
    expect(migrated[0].kind).toBe('snooze');
    expect(migrated[0].expectedReminderAt).toBeUndefined();
    expect(mocks.asyncStore.has(SYNX_PENDING_NOTIFICATION_OPS_KEY)).toBe(false);
    expect(mocks.asyncStore.has(SYNX_OFFLINE_OUTBOX_KEY)).toBe(true);

    const openTask = makeTodo({ id: 'legacy-snooze', reminderAt: Date.now() - 10_000 });
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: { todos: [openTask] },
    });
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({
      data: {
        todo: {
          ...openTask,
          reminderAt: migrated[0].kind === 'snooze' ? migrated[0].payload.reminderAt : 0,
        },
      },
    });

    const qc = new QueryClient();
    const syncWidgets = vi.fn(async () => {});
    const outcomes = await drainOfflineOutbox(qc, { syncWidgets });

    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(putSpy).toHaveBeenCalledTimes(1);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].status).toBe('applied');
    expect(mocks.asyncStore.has(SYNX_OFFLINE_OUTBOX_KEY)).toBe(false);
    expect(syncWidgets).toHaveBeenCalledTimes(1);
  });

  it('#300 item 3: drops stale queued snooze as rejected when task was deleted, completed, or rescheduled', async () => {
    const originalReminder = Date.now() + 300_000;
    const snoozeTarget = Date.now() + 900_000;
    const makeSnoozeOp = (todoId: string): OutboxOp => ({
      opId: `snooze-${todoId}`,
      kind: 'snooze',
      todoId,
      listId: 'list-1',
      expectedReminderAt: originalReminder,
      at: Date.now(),
      payload: { reminderAt: snoozeTarget },
    });

    const putSpy = vi.spyOn(apiClient, 'put');

    // 1. Deleted on server -> rejected without PUT
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: { todos: [] } });
    expect((await replayOutboxOp(makeSnoozeOp('t-deleted'))).status).toBe('rejected');

    // 2. Completed on server -> rejected without PUT
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: { todos: [makeTodo({ id: 't-done', completed: true, reminderAt: originalReminder })] },
    });
    expect((await replayOutboxOp(makeSnoozeOp('t-done'))).status).toBe('rejected');

    // 3. Rescheduled on server (reminderAt moved) -> rejected without PUT
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: {
        todos: [
          makeTodo({ id: 't-moved', completed: false, reminderAt: originalReminder + 3_600_000 }),
        ],
      },
    });
    expect((await replayOutboxOp(makeSnoozeOp('t-moved'))).status).toBe('rejected');

    expect(putSpy).not.toHaveBeenCalled();

    // 4. Unchanged open task -> replays PUT cleanly
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: {
        todos: [makeTodo({ id: 't-fresh', completed: false, reminderAt: originalReminder })],
      },
    });
    putSpy.mockResolvedValueOnce({
      data: { todo: makeTodo({ id: 't-fresh', reminderAt: snoozeTarget }) },
    });
    const freshOutcome = await replayOutboxOp(makeSnoozeOp('t-fresh'));
    expect(freshOutcome.status).toBe('applied');
    expect(putSpy).toHaveBeenCalledTimes(1);
  });

  it('#300 item 2: reconciles caches, widgets, and calendar across rejected and conflict outcomes for active account only', async () => {
    mocks.secureStoreMap.set(
      MOBILE_ACCOUNTS_STORE_KEY,
      serializeMobileAccountStore({
        activeUserId: 'user-active',
        accounts: [
          {
            userId: 'user-active',
            email: 'active@example.com',
            accessToken: 'tok-active',
            refreshToken: 'ref-active',
            updatedAt: 1000,
          },
          {
            userId: 'user-other',
            email: 'other@example.com',
            accessToken: 'tok-other',
            refreshToken: 'ref-other',
            updatedAt: 1001,
          },
        ],
      }),
    );

    const qc = new QueryClient();
    const serverTodo = makeTodo({
      id: 't-conflict',
      listId: 'list-2',
      text: 'Latest server text',
      version: 3,
    });
    qc.setQueryData(
      ['todos', 'list-2'],
      [makeTodo({ id: 't-conflict', listId: 'list-2', text: 'Old text', version: 1 })],
    );
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
    const syncWidgets = vi.fn(async () => {});

    await reconcileOutboxOutcomes(
      [
        {
          op: {
            opId: 'rej-1',
            kind: 'complete',
            todoId: 't-deleted',
            listId: 'list-1',
            accountUserId: 'user-active',
            at: 100,
            payload: { completed: true, source: 'widget' },
          },
          status: 'rejected',
        },
        {
          op: {
            opId: 'conf-1',
            kind: 'complete',
            todoId: 't-conflict',
            listId: 'list-2',
            accountUserId: 'user-active',
            at: 101,
            payload: { completed: true, source: 'notification' },
          },
          status: 'conflict',
          todo: serverTodo,
        },
        {
          op: {
            opId: 'other-rej',
            kind: 'complete',
            todoId: 't-other',
            listId: 'list-other',
            accountUserId: 'user-other',
            at: 102,
            payload: { completed: true, source: 'notification' },
          },
          status: 'rejected',
        },
      ],
      { queryClient: qc, syncWidgets },
    );

    // Active-account rejected & conflict lists are invalidated; non-active list is NOT
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['todos', 'list-1'] }),
    );
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['list_meta', 'list-1'] }),
    );
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['todos', 'list-2'] }),
    );
    expect(invalidateSpy).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['lists'] }));
    expect(invalidateSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['todos', 'list-other'] }),
    );

    // Conflict serverTodo patched into cache & synced to calendar
    const cached = qc.getQueryData<TodoItem[]>(['todos', 'list-2']);
    expect(cached?.[0].text).toBe('Latest server text');
    expect(mocks.calendar.reconcileTasksWithNativeCalendar).toHaveBeenCalledWith(
      [serverTodo],
      expect.any(Function),
    );
    expect(syncWidgets).toHaveBeenCalledTimes(1);
  });

  it('refreshes expired non-active account tokens without altering active account token or device session id', async () => {
    mocks.secureStoreMap.set(MOBILE_ACCESS_TOKEN_KEY, 'active-access-token');
    mocks.secureStoreMap.set(MOBILE_SESSION_ID_KEY, 'session-for-active-A');
    mocks.secureStoreMap.set(
      MOBILE_ACCOUNTS_STORE_KEY,
      serializeMobileAccountStore({
        activeUserId: 'user-active',
        accounts: [
          {
            userId: 'user-active',
            email: 'active@example.com',
            accessToken: 'active-access-token',
            refreshToken: 'active-refresh-token',
            sessionId: 'session-for-active-A',
            updatedAt: 1000,
          },
          {
            userId: 'user-bg',
            email: 'bg@example.com',
            accessToken: 'expired-bg-token',
            refreshToken: 'bg-refresh-token',
            updatedAt: 1001,
          },
        ],
      }),
    );

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          access_token: 'fresh-bg-token',
          refresh_token: 'fresh-bg-refresh',
          sessionId: 'session-for-bg-B',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    // Even if /api/v1/sessions would return a new sessionId, background refresh must NOT call it
    const sessionPostSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: { ok: true, sessionId: 'session-for-bg-B' },
    });

    const auth = await resolveAccountRequestAuth('user-bg');
    expect(auth.isNonActiveAccount).toBe(true);
    expect(auth.headers?.Authorization).toBe('Bearer expired-bg-token');

    let attempt = 0;
    const seenAuthHeaders: Array<string | undefined> = [];
    const result = await executeWithAccountAuth(auth, async (cfg) => {
      attempt += 1;
      seenAuthHeaders.push(
        typeof cfg?.headers?.Authorization === 'string' ? cfg.headers.Authorization : undefined,
      );
      if (attempt === 1) {
        const err: any = new Error('Unauthorized');
        err.response = { status: 401 };
        throw err;
      }
      return 'ok-after-refresh';
    });

    expect(seenAuthHeaders).toEqual(['Bearer expired-bg-token', 'Bearer fresh-bg-token']);

    expect(result).toBe('ok-after-refresh');
    expect(attempt).toBe(2);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(sessionPostSpy).not.toHaveBeenCalled();

    // Active account's token and device session ID must be untouched
    expect(mocks.secureStoreMap.get(MOBILE_ACCESS_TOKEN_KEY)).toBe('active-access-token');
    expect(mocks.secureStoreMap.get(MOBILE_SESSION_ID_KEY)).toBe('session-for-active-A');

    const parsedStore = parseMobileAccountStore(
      mocks.secureStoreMap.get(MOBILE_ACCOUNTS_STORE_KEY),
    );
    const activeAcc = parsedStore.accounts.find((a) => a.userId === 'user-active');
    const bgAcc = parsedStore.accounts.find((a) => a.userId === 'user-bg');
    expect(activeAcc?.sessionId).toBe('session-for-active-A');
    expect(bgAcc?.accessToken).toBe('fresh-bg-token');
    expect(bgAcc?.refreshToken).toBe('fresh-bg-refresh');
  });

  it('serializes concurrent account-store token updates so a rotated refresh token is never wiped', async () => {
    mocks.secureStoreMap.set(
      MOBILE_ACCOUNTS_STORE_KEY,
      serializeMobileAccountStore({
        activeUserId: 'user-active',
        accounts: [
          {
            userId: 'user-active',
            email: 'active@example.com',
            accessToken: 'old-access',
            refreshToken: 'old-refresh',
            updatedAt: 1000,
          },
        ],
      }),
    );

    // Inject async yield on setItemAsync to simulate overlapping SecureStore writes
    mocks.secureStore.setItemAsync.mockImplementation(async (key: string, val: string) => {
      await Promise.resolve();
      mocks.secureStoreMap.set(key, val);
    });

    await Promise.all([
      updateStoredMobileAccountTokens('user-active', { accessToken: 'new-access' }),
      updateStoredMobileAccountTokens('user-active', { refreshToken: 'rotated-refresh' }),
    ]);

    const parsedStore = parseMobileAccountStore(
      mocks.secureStoreMap.get(MOBILE_ACCOUNTS_STORE_KEY),
    );
    const acc = parsedStore.accounts.find((a) => a.userId === 'user-active');
    expect(acc?.accessToken).toBe('new-access');
    expect(acc?.refreshToken).toBe('rotated-refresh');
  });

  it('serializes AuthContext store writes with overlapping background token refresh so both survive', async () => {
    mocks.secureStoreMap.set(
      MOBILE_ACCOUNTS_STORE_KEY,
      serializeMobileAccountStore({
        activeUserId: 'user-active',
        accounts: [
          {
            userId: 'user-active',
            email: 'active@example.com',
            accessToken: 'active-access',
            refreshToken: 'active-refresh',
            updatedAt: 1000,
          },
          {
            userId: 'user-bg',
            email: 'bg@example.com',
            accessToken: 'bg-old-access',
            refreshToken: 'bg-old-refresh',
            updatedAt: 1000,
          },
        ],
      }),
    );

    mocks.secureStore.setItemAsync.mockImplementation(async (key: string, val: string) => {
      await Promise.resolve();
      mocks.secureStoreMap.set(key, val);
    });

    await Promise.all([
      // Simulates AuthContext adding/updating a 3rd account via mutateMobileAccountStore
      mutateMobileAccountStore((existing) => {
        const res = upsertMobileAccount(
          existing,
          {
            userId: 'user-3',
            email: 'u3@example.com',
            accessToken: 'u3-access',
            refreshToken: 'u3-refresh',
            updatedAt: 2000,
          },
          MAX_MOBILE_ACCOUNTS,
        );
        return { store: res.ok ? res.store : existing, result: existing };
      }),
      // Overlapping background token refresh rotating user-bg's refresh token
      updateStoredMobileAccountTokens('user-bg', {
        accessToken: 'bg-fresh-access',
        refreshToken: 'bg-fresh-refresh',
      }),
    ]);

    const parsedStore = parseMobileAccountStore(
      mocks.secureStoreMap.get(MOBILE_ACCOUNTS_STORE_KEY),
    );
    expect(parsedStore.accounts.find((a) => a.userId === 'user-3')?.accessToken).toBe('u3-access');
    expect(parsedStore.accounts.find((a) => a.userId === 'user-bg')?.refreshToken).toBe(
      'bg-fresh-refresh',
    );
  });

  it("queues a second offline snooze while the first is draining using the first snooze's target as expectedReminderAt", async () => {
    const serverT0 = Date.now() + 60_000;
    const snoozeT1 = serverT0 + 600_000;
    const snoozeT2 = serverT0 + 1_200_000;

    await enqueueOfflineOutboxOp({
      opId: 'snooze-inflight-1',
      kind: 'snooze',
      todoId: 't-drain-snooze',
      listId: 'list-1',
      expectedReminderAt: serverT0,
      at: 1000,
      payload: { reminderAt: snoozeT1 },
    });

    let resolveFirstPut!: (val: unknown) => void;
    const firstPutPromise = new Promise((res) => {
      resolveFirstPut = res;
    });
    let notifyFirstPutStarted!: () => void;
    const firstPutStarted = new Promise<void>((res) => {
      notifyFirstPutStarted = res;
    });

    const getSpy = vi
      .spyOn(apiClient, 'get')
      .mockResolvedValueOnce({
        data: { todos: [makeTodo({ id: 't-drain-snooze', reminderAt: serverT0 })] },
      })
      .mockResolvedValueOnce({
        data: { todos: [makeTodo({ id: 't-drain-snooze', reminderAt: snoozeT1 })] },
      });

    const putSpy = vi
      .spyOn(apiClient, 'put')
      .mockImplementationOnce(() => {
        notifyFirstPutStarted();
        return firstPutPromise;
      })
      .mockResolvedValueOnce({
        data: { todo: makeTodo({ id: 't-drain-snooze', reminderAt: snoozeT2 }) },
      });

    const drainPromise = drainOfflineOutbox(new QueryClient());
    let outcomes: Awaited<ReturnType<typeof drainOfflineOutbox>> = [];
    try {
      await firstPutStarted;
      expect(putSpy).toHaveBeenCalledTimes(1);

      // Enqueue a second snooze while the first is still in flight
      await enqueueOfflineOutboxOp({
        opId: 'snooze-inflight-2',
        kind: 'snooze',
        todoId: 't-drain-snooze',
        listId: 'list-1',
        expectedReminderAt: serverT0,
        at: 2000,
        payload: { reminderAt: snoozeT2 },
      });

      // Finish first PUT -> drain loops and replays second snooze with expectedReminderAt = snoozeT1
      resolveFirstPut({ data: { todo: makeTodo({ id: 't-drain-snooze', reminderAt: snoozeT1 }) } });
      outcomes = await drainPromise;
    } finally {
      resolveFirstPut({ data: { todo: makeTodo({ id: 't-drain-snooze', reminderAt: snoozeT1 }) } });
      await drainPromise.catch(() => {});
    }

    expect(getSpy).toHaveBeenCalledTimes(2);
    expect(putSpy).toHaveBeenCalledTimes(2);
    expect(putSpy).toHaveBeenNthCalledWith(1, '/api/v1/todos/t-drain-snooze', {
      reminderAt: snoozeT1,
      baseFields: { reminderAt: serverT0 },
    });
    expect(putSpy).toHaveBeenNthCalledWith(2, '/api/v1/todos/t-drain-snooze', {
      reminderAt: snoozeT2,
      baseFields: { reminderAt: snoozeT1 },
    });
    expect(outcomes.map((o) => o.status)).toEqual(['applied', 'applied']);
    expect(mocks.asyncStore.has(SYNX_OFFLINE_OUTBOX_KEY)).toBe(false);
  });

  it('coalesces double offline snooze keeping original expectedReminderAt and applies final snooze time', async () => {
    const serverT0 = Date.now() + 60_000;
    const snoozeT1 = serverT0 + 600_000;
    const snoozeT2 = serverT0 + 1_200_000;

    await enqueueOfflineOutboxOp({
      opId: 'snooze-1',
      kind: 'snooze',
      todoId: 't-double',
      listId: 'list-1',
      expectedReminderAt: serverT0,
      at: 1000,
      payload: { reminderAt: snoozeT1 },
    });
    // Second offline snooze saw optimistic snoozeT1 in cache as its expectedReminderAt
    await enqueueOfflineOutboxOp({
      opId: 'snooze-2',
      kind: 'snooze',
      todoId: 't-double',
      listId: 'list-1',
      expectedReminderAt: snoozeT1,
      at: 2000,
      payload: { reminderAt: snoozeT2 },
    });

    const queued = await readOfflineOutboxOps();
    expect(queued).toHaveLength(1);
    expect(queued[0].expectedReminderAt).toBe(serverT0);
    expect(queued[0].kind === 'snooze' ? queued[0].payload.reminderAt : null).toBe(snoozeT2);

    const serverTask = makeTodo({ id: 't-double', reminderAt: serverT0 });
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: { todos: [serverTask] } });
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({
      data: { todo: { ...serverTask, reminderAt: snoozeT2 } },
    });

    const outcomes = await drainOfflineOutbox(new QueryClient());
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].status).toBe('applied');
    expect(putSpy).toHaveBeenCalledWith('/api/v1/todos/t-double', {
      reminderAt: snoozeT2,
      baseFields: { reminderAt: serverT0 },
    });
    expect(mocks.asyncStore.has(SYNX_OFFLINE_OUTBOX_KEY)).toBe(false);
  });

  it('handles atomic snooze race when server reminderAt changes between GET and PUT (409 conflict)', async () => {
    const t0 = Date.now() + 60_000;
    const snoozeTarget = t0 + 600_000;
    const serverMovedTodo = makeTodo({ id: 't-race', reminderAt: t0 + 3_600_000, version: 2 });

    // Pre-flight GET sees t0, then server moves reminderAt before PUT lands -> server returns 409
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: { todos: [makeTodo({ id: 't-race', reminderAt: t0 })] },
    });
    const conflictErr: any = new Error('Conflict');
    conflictErr.response = {
      status: 409,
      data: {
        code: 'version_conflict',
        conflictingFields: ['reminderAt'],
        todo: serverMovedTodo,
      },
    };
    const putSpy = vi.spyOn(apiClient, 'put').mockRejectedValueOnce(conflictErr);

    const outcome = await replayOutboxOp({
      opId: 'snooze-race',
      kind: 'snooze',
      todoId: 't-race',
      listId: 'list-1',
      expectedReminderAt: t0,
      at: Date.now(),
      payload: { reminderAt: snoozeTarget },
    });

    expect(putSpy).toHaveBeenCalledWith('/api/v1/todos/t-race', {
      reminderAt: snoozeTarget,
      baseFields: { reminderAt: t0 },
    });
    expect(outcome.status).toBe('conflict');
    expect(outcome.status).toBe('conflict');
    expect(outcome.status === 'conflict' ? outcome.todo : null).toEqual(serverMovedTodo);
  });

  it('returns retry when account auth lookup throws during replayOutboxOp', async () => {
    const lookupSpy = vi
      .spyOn(clientModule, 'resolveAccountRequestAuth')
      .mockRejectedValueOnce(new Error('Keychain locked'));
    const getSpy = vi.spyOn(clientModule.apiClient, 'get');
    const postSpy = vi.spyOn(clientModule.apiClient, 'post');
    const putSpy = vi.spyOn(clientModule.apiClient, 'put');

    const outcome = await replayOutboxOp({
      opId: 'retry-auth-1',
      kind: 'complete',
      todoId: 't-retry',
      accountUserId: 'user-bg',
      at: Date.now(),
      payload: { completed: true, source: 'notification' },
    });
    expect(outcome.status).toBe('retry');
    expect(lookupSpy).toHaveBeenCalledWith('user-bg');
    expect(getSpy).not.toHaveBeenCalled();
    expect(postSpy).not.toHaveBeenCalled();
    expect(putSpy).not.toHaveBeenCalled();
  });

  it('reconciles caches, calendar, widgets, and subtask notifications for applied and open_subtasks outcomes', async () => {
    const qc = new QueryClient();
    const appliedTodo = makeTodo({
      id: 't-applied',
      listId: 'list-a',
      completed: true,
      version: 2,
    });
    const parentTodo = makeTodo({ id: 't-parent', listId: 'list-b', text: 'Parent task' });
    qc.setQueryData(
      ['todos', 'list-a'],
      [makeTodo({ id: 't-applied', listId: 'list-a', completed: false })],
    );
    qc.setQueryData(['todos', 'list-b'], [parentTodo]);

    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
    const syncWidgets = vi.fn(async () => {});

    await reconcileOutboxOutcomes(
      [
        {
          op: {
            opId: 'app-1',
            kind: 'complete',
            todoId: 't-applied',
            listId: 'list-a',
            at: 100,
            payload: { completed: true, source: 'notification' },
          },
          status: 'applied',
          todo: appliedTodo,
        },
        {
          op: {
            opId: 'sub-1',
            kind: 'complete',
            todoId: 't-parent',
            listId: 'list-b',
            at: 101,
            payload: { completed: true, source: 'notification' },
          },
          status: 'open_subtasks',
          todo: parentTodo,
          openSubtaskCount: 2,
        },
      ],
      { queryClient: qc, syncWidgets },
    );

    expect(qc.getQueryData<TodoItem[]>(['todos', 'list-a'])?.[0].completed).toBe(true);
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['todos', 'list-a'] }),
    );
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: ['todos', 'list-b'] }),
    );
    expect(invalidateSpy).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['lists'] }));
    expect(mocks.calendar.reconcileTasksWithNativeCalendar).toHaveBeenCalledWith(
      [appliedTodo],
      expect.any(Function),
    );
    expect(syncWidgets).toHaveBeenCalledTimes(1);
    expect(mocks.subtaskPrompt.notifyOpenSubtasksForTask).toHaveBeenCalledWith(
      expect.objectContaining({
        todoId: 't-parent',
        listId: 'list-b',
        taskText: 'Parent task',
        openCount: 2,
        openInAppIfActive: true,
      }),
    );
  });

  it('preserves causal ordering across differing op kinds and protects same-ms ops during removeHandledOutboxOps', async () => {
    const complete1: OutboxOp = {
      opId: 'c-1',
      kind: 'complete',
      todoId: 't-causal',
      listId: 'l-causal',
      accountUserId: 'user-1',
      at: 1000,
      payload: { completed: true, source: 'notification' },
    };
    const snooze1: OutboxOp = {
      opId: 's-1',
      kind: 'snooze',
      todoId: 't-causal',
      listId: 'l-causal',
      accountUserId: 'user-1',
      expectedReminderAt: 5000,
      at: 1100,
      payload: { reminderAt: 5600 },
    };
    const snooze2: OutboxOp = {
      opId: 's-2',
      kind: 'snooze',
      todoId: 't-causal',
      listId: 'l-causal',
      accountUserId: 'user-1',
      expectedReminderAt: 5600,
      at: 1200,
      payload: { reminderAt: 6200 },
    };

    // complete -> snooze -> snooze collapses consecutive snoozes while preserving complete before snooze
    const reconciledCompleteFirst = reconcileOutboxOps([complete1, snooze1, snooze2]);
    expect(reconciledCompleteFirst.map((o) => [o.kind, o.opId])).toEqual([
      ['complete', 'c-1'],
      ['snooze', 's-2'],
    ]);
    expect(
      reconciledCompleteFirst[1].kind === 'snooze'
        ? reconciledCompleteFirst[1].expectedReminderAt
        : undefined,
    ).toBe(5000);

    // snooze -> complete preserves both in causal order too
    const snoozeThenComplete = reconcileOutboxOps([
      { ...snooze1, at: 1000 },
      { ...complete1, at: 1100 },
    ]);
    expect(snoozeThenComplete.map((o) => o.kind)).toEqual(['snooze', 'complete']);

    // removeHandledOutboxOps: same-ms op (with or without opId) or different-kind op is never dropped
    const sameMsWithoutId = {
      opId: '',
      kind: 'complete' as const,
      todoId: 't-causal',
      accountUserId: 'user-1',
      at: 1000,
      payload: { completed: false, source: 'app' as const },
    } as OutboxOp;
    const sameMsWithNewId: OutboxOp = {
      opId: 'c-same-ms',
      kind: 'complete',
      todoId: 't-causal',
      accountUserId: 'user-1',
      at: 1000,
      payload: { completed: false, source: 'app' },
    };
    const olderWithoutId = {
      opId: '',
      kind: 'complete' as const,
      todoId: 't-causal',
      accountUserId: 'user-1',
      at: 999,
      payload: { completed: true, source: 'app' as const },
    } as OutboxOp;
    const queuedSnoozeBeforeMaxAt: OutboxOp = {
      opId: 's-keep',
      kind: 'snooze',
      todoId: 't-causal',
      accountUserId: 'user-1',
      at: 900,
      payload: { reminderAt: 7000 },
    };

    const remaining = removeHandledOutboxOps(
      [olderWithoutId, complete1, sameMsWithoutId, sameMsWithNewId, queuedSnoozeBeforeMaxAt],
      [complete1],
    );
    expect(remaining).toEqual([sameMsWithoutId, sameMsWithNewId, queuedSnoozeBeforeMaxAt]);

    // enqueueOfflineOutboxOp ensures every enqueued op always gets an opId
    await enqueueOfflineOutboxOp(sameMsWithoutId);
    const stored = await readOfflineOutboxOps();
    expect(stored).toHaveLength(1);
    expect(stored[0].opId.trim().length).toBeGreaterThan(0);

    // drainOfflineOutbox: complete succeeds while snooze on the same task returns retry -> only complete is removed
    mocks.asyncStore.clear();
    await enqueueOfflineOutboxOp(complete1);
    await enqueueOfflineOutboxOp(snooze1);
    const openRepeating = makeTodo({
      id: 't-causal',
      listId: 'l-causal',
      reminderAt: 5000,
      recurrence: 'daily',
    });
    vi.spyOn(apiClient, 'get').mockResolvedValue({ data: { todos: [openRepeating] } });
    vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      data: { todo: { ...openRepeating, reminderAt: 95000 } },
    });
    vi.spyOn(apiClient, 'put').mockRejectedValueOnce({ response: { status: 500 } });

    const outcomes = await drainOfflineOutbox();
    expect(outcomes.map((o) => [o.op.kind, o.status])).toEqual([
      ['complete', 'applied'],
      ['snooze', 'retry'],
    ]);
    const leftInQueue = await readOfflineOutboxOps();
    expect(leftInQueue.map((o) => o.opId)).toEqual(['s-1']);
  });

  it('leaves unexecuted ops queued when outcomes has missing entries from an early abort', async () => {
    const op1: OutboxOp = {
      opId: 'partial-1',
      kind: 'complete',
      todoId: 't-p1',
      listId: 'l-partial',
      at: 1000,
      payload: { completed: true, source: 'notification' },
    };
    const op2: OutboxOp = {
      opId: 'partial-2',
      kind: 'complete',
      todoId: 't-p2',
      listId: 'l-partial',
      at: 1100,
      payload: { completed: true, source: 'notification' },
    };
    const op3: OutboxOp = {
      opId: 'partial-3',
      kind: 'snooze',
      todoId: 't-p3',
      listId: 'l-partial',
      at: 1200,
      payload: { reminderAt: 9000 },
    };

    await enqueueOfflineOutboxOp(op1);
    await enqueueOfflineOutboxOp(op2);
    await enqueueOfflineOutboxOp(op3);

    const outcomes = await drainOfflineOutbox(undefined, {
      replayOp: async (op) => {
        if (op.opId === 'partial-1') {
          return { op, status: 'applied' };
        }
        // Simulate partial replay abort leaving outcomes[1] and outcomes[2] missing
        return undefined;
      },
    });

    expect(outcomes).toHaveLength(1);
    const remaining = await readOfflineOutboxOps();
    expect(remaining.map((o) => o.opId)).toEqual(['partial-2', 'partial-3']);
  });
});
