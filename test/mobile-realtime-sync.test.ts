import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { AxiosHeaders } from 'axios';
import {
  SYNC_STATUS_OFFLINE_TEXT,
  SYNC_STATUS_RECONNECTING_TEXT,
  X_SYNX_CLIENT_ID_HEADER,
} from '../mobile/src/shared';

const mocks = vi.hoisted(() => {
  const secureMap = new Map<string, string>();
  const asyncMap = new Map<string, string>();
  let appStateListeners: Array<(state: string) => void> = [];

  const secureStore = {
    getItemAsync: vi.fn(async (key: string) => secureMap.get(key) ?? null),
    setItemAsync: vi.fn(async (key: string, val: string) => {
      secureMap.set(key, val);
    }),
    deleteItemAsync: vi.fn(async (key: string) => {
      secureMap.delete(key);
    }),
  };

  const asyncStorage = {
    default: {
      getItem: vi.fn(async (k: string) => asyncMap.get(k) ?? null),
      setItem: vi.fn(async (k: string, v: string) => {
        asyncMap.set(k, v);
      }),
      removeItem: vi.fn(async (k: string) => {
        asyncMap.delete(k);
      }),
    },
  };

  const reactNative = {
    Platform: { OS: 'android' },
    Linking: { openSettings: vi.fn(async () => {}) },
    AppState: {
      currentState: 'active',
      addEventListener: vi.fn((_ev: string, cb: (state: string) => void) => {
        appStateListeners.push(cb);
        return {
          remove: vi.fn(() => {
            appStateListeners = appStateListeners.filter((l) => l !== cb);
          }),
        };
      }),
    },
  };

  return {
    secureMap,
    asyncMap,
    secureStore,
    asyncStorage,
    reactNative,
    emitAppState: (state: string) => {
      reactNative.AppState.currentState = state;
      for (const cb of [...appStateListeners]) cb(state);
    },
  };
});

vi.mock('expo-secure-store', () => mocks.secureStore);
vi.mock('../node_modules/expo-secure-store', () => mocks.secureStore);
vi.mock('@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('../node_modules/@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native', () => mocks.reactNative);
vi.mock('expo-updates', () => ({
  runtimeVersion: '1.0.0',
  channel: 'production',
  updateId: null,
  isEmergencyLaunch: false,
}));
vi.mock('../node_modules/expo-updates', () => ({
  runtimeVersion: '1.0.0',
  channel: 'production',
  updateId: null,
  isEmergencyLaunch: false,
}));
vi.mock('expo-application', () => ({
  nativeApplicationVersion: '5.0.0',
  nativeBuildVersion: '35',
}));
vi.mock('../node_modules/expo-application', () => ({
  nativeApplicationVersion: '5.0.0',
  nativeBuildVersion: '35',
}));
vi.mock('expo-constants', () => ({
  default: { expoConfig: { version: '5.0.0' } },
}));
vi.mock('../node_modules/expo-constants', () => ({
  default: { expoConfig: { version: '5.0.0' } },
}));
vi.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 3, HIGH: 4, NONE: 0 },
  SchedulableTriggerInputTypes: { DATE: 'date' },
  DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
  setNotificationHandler: vi.fn(),
  setNotificationChannelAsync: vi.fn(async () => ({})),
  setNotificationCategoryAsync: vi.fn(async () => ({})),
  getPermissionsAsync: vi.fn(async () => ({ status: 'granted', canAskAgain: true })),
  getNotificationChannelAsync: vi.fn(async () => ({ importance: 4 })),
  getDevicePushTokenAsync: vi.fn(async () => ({ data: 'fcm-tok' })),
  addNotificationResponseReceivedListener: vi.fn(() => ({ remove: vi.fn() })),
}));
vi.mock('../node_modules/expo-notifications', () => ({}));
vi.mock('expo-task-manager', () => ({ defineTask: vi.fn() }));
vi.mock('../node_modules/expo-task-manager', () => ({ defineTask: vi.fn() }));
vi.mock('expo-network', () => ({
  NetworkStateType: { WIFI: 'WIFI', CELLULAR: 'CELLULAR', NONE: 'NONE' },
  getNetworkStateAsync: vi.fn(async () => ({ isConnected: true, isInternetReachable: true })),
  addNetworkStateListener: vi.fn(() => ({ remove: vi.fn() })),
}));
vi.mock('../node_modules/expo-network', () => ({
  NetworkStateType: { WIFI: 'WIFI', CELLULAR: 'CELLULAR', NONE: 'NONE' },
  getNetworkStateAsync: vi.fn(async () => ({ isConnected: true, isInternetReachable: true })),
  addNetworkStateListener: vi.fn(() => ({ remove: vi.fn() })),
}));
vi.mock('../mobile/src/services/calendar', () => ({}));
vi.mock('../mobile/src/services/widgetSync', () => ({ syncAllWidgets: vi.fn(async () => {}) }));
vi.mock('../mobile/src/services/listNames', () => ({ getCachedListName: vi.fn(() => 'List') }));
vi.mock('../mobile/src/services/storage', () => ({
  QUERY_CACHE_STORAGE_KEY: 'REACT_QUERY_OFFLINE_CACHE',
}));

class MockWebSocket implements WebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  binaryType: BinaryType = 'blob';
  readonly bufferedAmount = 0;
  readonly extensions = '';
  readonly protocol = '';
  readyState: 0 | 1 | 2 | 3 = 0; // CONNECTING
  sent: string[] = [];
  closedWith: Array<{ code?: number; reason?: string }> = [];
  onopen: ((ev: Event) => unknown) | null = null;
  onmessage: ((ev: MessageEvent) => unknown) | null = null;
  onclose: ((ev: CloseEvent) => unknown) | null = null;
  onerror: ((ev: Event) => unknown) | null = null;

  constructor(
    public readonly url: string,
    public readonly headers: Record<string, string>,
  ) {}

  addEventListener() {}
  removeEventListener() {}
  dispatchEvent() {
    return true;
  }
  ping() {}

  send(data: string) {
    this.sent.push(data);
  }

  close(code?: number, reason?: string) {
    this.readyState = 3;
    this.closedWith.push({ code, reason });
  }

  triggerOpen() {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }

  triggerMessage(payload: unknown) {
    this.onmessage?.(
      new MessageEvent('message', {
        data: typeof payload === 'string' ? payload : JSON.stringify(payload),
      }),
    );
  }

  triggerClose(code: number, reason = '') {
    this.readyState = 3;
    this.onclose?.(new CloseEvent('close', { code, reason }));
  }
}

describe('Stage 2 mobile: 426 gate, X-sYnX-Client-Id, and realtimeSync controller', () => {
  beforeEach(() => {
    mocks.secureMap.clear();
    mocks.asyncMap.clear();
    mocks.reactNative.AppState.currentState = 'active';
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("gates 426 native update trigger on X-sYnX-Native-Update-Required === '1' or code === 'UPGRADE_REQUIRED' and attaches X-sYnX-Client-Id", async () => {
    vi.resetModules();
    const clientMod = await import('../mobile/src/api/client');
    const nativeGateSpy = vi.fn();
    clientMod.onNativeUpdateRequired(nativeGateSpy);

    const requestFulfilled = clientMod.apiClient.interceptors.request.handlers?.[0]?.fulfilled;
    expect(requestFulfilled).toBeDefined();
    if (!requestFulfilled) throw new Error('Missing request interceptor');
    const reqCfg = await requestFulfilled({
      headers: new AxiosHeaders(),
    });
    expect(reqCfg.headers[X_SYNX_CLIENT_ID_HEADER]).toBe(clientMod.getMobileSyncClientId());

    const rejectedHandler = clientMod.apiClient.interceptors.response.handlers?.[0]?.rejected;
    expect(rejectedHandler).toBeDefined();
    if (!rejectedHandler) throw new Error('Missing response interceptor');

    // Generic 426 without header or code -> must NOT trigger native update gate!
    await expect(
      rejectedHandler({
        response: { status: 426, headers: {}, data: { error: 'Upgrade to WS' } },
      }),
    ).rejects.toBeTruthy();
    expect(nativeGateSpy).not.toHaveBeenCalled();

    // 426 with code === "UPGRADE_REQUIRED" -> triggers gate
    await expect(
      rejectedHandler({
        response: {
          status: 426,
          headers: {},
          data: {
            code: 'UPGRADE_REQUIRED',
            downloadUrl: 'https://synx.christran.io/download/android',
          },
        },
      }),
    ).rejects.toBeTruthy();
    expect(nativeGateSpy).toHaveBeenCalledTimes(1);

    // 426 with X-sYnX-Native-Update-Required: "1" -> triggers gate
    await expect(
      rejectedHandler({
        response: {
          status: 426,
          headers: { 'x-synx-native-update-required': '1' },
          data: {},
        },
      }),
    ).rejects.toBeTruthy();
    expect(nativeGateSpy).toHaveBeenCalledTimes(2);
  });

  it('manages dual channels, lastSeenRevision catch-up, self-echo skip, AppState background/active, network outbox flush, and terminal closes', async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { createMobileRealtimeSyncController, resolveMobileSyncStatusText } =
      await import('../mobile/src/services/realtimeSync');

    expect(
      resolveMobileSyncStatusText({ hasQueuedSaves: false, isReconnectingSlow: false }),
    ).toBeNull();
    expect(resolveMobileSyncStatusText({ hasQueuedSaves: true, isReconnectingSlow: false })).toBe(
      SYNC_STATUS_OFFLINE_TEXT,
    );
    expect(resolveMobileSyncStatusText({ hasQueuedSaves: false, isReconnectingSlow: true })).toBe(
      SYNC_STATUS_RECONNECTING_TEXT,
    );

    const queryClient = new QueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    queryClient.setQueryData(['todos', 'list-1'], []);
    queryClient.setQueryData(['list_meta', 'list-1'], { id: 'list-1', revision: 4 });
    const unsubTodos = new QueryObserver(queryClient, {
      queryKey: ['todos', 'list-1'],
      queryFn: async () => [],
      staleTime: Infinity,
    }).subscribe(() => {});

    const createdSockets: MockWebSocket[] = [];
    const onDrainOutbox = vi.fn(async () => []);
    const onListRemoved = vi.fn();
    const onSessionRevoked = vi.fn();
    const statusChanges: boolean[] = [];

    const ctrl = createMobileRealtimeSyncController({
      queryClient,
      wsBaseUrl: 'wss://synx.christran.io',
      getClientId: () => 'mobile-client-1',
      getAccessToken: async () => 'bearer-abc',
      createWebSocket: (url, headers) => {
        const ws = new MockWebSocket(url, headers);
        createdSockets.push(ws);
        return ws;
      },
      onDrainOutbox,
      onListRemoved,
      onSessionRevoked,
      onStatusChange: ({ isReconnectingSlow }) => statusChanges.push(isReconnectingSlow),
    });

    ctrl.setSession({ userId: 'user-1', listId: 'list-1' });
    await vi.advanceTimersByTimeAsync(0);

    expect(createdSockets).toHaveLength(2);
    const listSock = createdSockets[0];
    const userSock = createdSockets[1];
    expect(listSock.url).toContain('/api/v1/lists/list-1/ws');
    expect(listSock.url).toContain('lastSeenRevision=4');
    expect(listSock.headers.Authorization).toBe('Bearer bearer-abc');
    expect(listSock.headers[X_SYNX_CLIENT_ID_HEADER]).toBe('mobile-client-1');
    expect(userSock.url).toContain('/api/v1/sync/ws');

    listSock.triggerOpen();
    userSock.triggerOpen();

    // Server replies with revision 7 (> lastSeenRevision 4) -> catch-up invalidation!
    listSock.triggerMessage({
      type: 'connected',
      listId: 'list-1',
      revision: 7,
      catchUpNeeded: true,
    });
    userSock.triggerMessage({ type: 'connected', channel: 'user' });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['todos', 'list-1'] });

    invalidateSpy.mockClear();

    // Self-echo skipped
    listSock.triggerMessage({
      type: 'list_updated',
      listId: 'list-1',
      revision: 8,
      actorClientId: 'mobile-client-1',
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(invalidateSpy).not.toHaveBeenCalled();

    // Remote update invalidates queries after 120ms debounce
    listSock.triggerMessage({
      type: 'list_updated',
      listId: 'list-1',
      revision: 9,
      actorClientId: 'web-tab-2',
    });
    await vi.advanceTimersByTimeAsync(150);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['todos', 'list-1'] });

    // Backgrounding closes both sockets cleanly with 1000
    ctrl.handleAppStateChange('background');
    expect(listSock.closedWith[0]?.code).toBe(1000);
    expect(userSock.closedWith[0]?.code).toBe(1000);

    // Returning to active reconnects with lastSeenRevision=9 and drains outbox
    ctrl.handleAppStateChange('active');
    await vi.advanceTimersByTimeAsync(0);
    expect(onDrainOutbox).toHaveBeenCalledTimes(1);
    expect(createdSockets).toHaveLength(4);
    const listSock2 = createdSockets[2];
    const userSock2 = createdSockets[3];
    expect(listSock2.url).toContain('lastSeenRevision=9');
    listSock2.triggerOpen();
    userSock2.triggerOpen();

    // Terminal 4403 on list channel stops list reconnects and notifies removal
    listSock2.triggerClose(4403, 'Access revoked');
    expect(onListRemoved).toHaveBeenCalledWith('list-1', 4403);
    await vi.advanceTimersByTimeAsync(35_000);
    expect(createdSockets).toHaveLength(4);

    // Terminal 4401 on user channel invokes onSessionRevoked and stops reconnecting
    userSock2.triggerClose(4401, 'Session revoked');
    expect(onSessionRevoked).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(35_000);
    expect(createdSockets).toHaveLength(4);

    ctrl.dispose();
    unsubTodos();
  });

  it('closes both sockets on account switch and sign-out, verifies token owner, defers lastSeenRevision on failed refetch, and stops after 3-failure probe', async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { createMobileRealtimeSyncController, extractRealtimeTokenUserId } =
      await import('../mobile/src/services/realtimeSync');

    const makeJwt = (uid: string) => {
      const encode = (obj: Record<string, unknown>) =>
        btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
      return `${encode({ alg: 'HS256' })}.${encode({ sub: uid, email: `${uid}@test.local` })}.sig`;
    };

    expect(extractRealtimeTokenUserId(makeJwt('user-a'))).toBe('user-a');
    expect(extractRealtimeTokenUserId('e2e_test_session:user-b:user-b%40test.local')).toBe(
      'user-b',
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    let failTodosRefetch = true;
    queryClient.setQueryData(['todos', 'shared-1'], []);
    queryClient.setQueryData(['list_meta', 'shared-1'], { id: 'shared-1', revision: 4 });
    const unsubTodos = new QueryObserver(queryClient, {
      queryKey: ['todos', 'shared-1'],
      queryFn: async () => {
        if (failTodosRefetch) throw new Error('Network failure');
        return [];
      },
      retry: false,
      staleTime: Infinity,
    }).subscribe(() => {});

    let activeToken = makeJwt('user-1');
    let activeAcc = 'user-1';
    const createdSockets: MockWebSocket[] = [];
    const probeResults = new Map<string, number>();
    const onListRemoved = vi.fn();
    const onSessionRevoked = vi.fn();

    const ctrl = createMobileRealtimeSyncController({
      queryClient,
      wsBaseUrl: 'wss://synx.christran.io',
      getClientId: () => 'mob-1',
      getAccessToken: async () => activeToken,
      getActiveAccountId: async () => activeAcc,
      createWebSocket: (url, headers) => {
        const ws = new MockWebSocket(url, headers);
        createdSockets.push(ws);
        return ws;
      },
      probeChannel: async (channel, listId) =>
        probeResults.get(`${channel}:${listId ?? ''}`) ?? 200,
      onListRemoved,
      onSessionRevoked,
    });

    ctrl.setSession({ userId: 'user-1', listId: 'shared-1' });
    await vi.advanceTimersByTimeAsync(0);
    expect(createdSockets).toHaveLength(2);
    const list1 = createdSockets[0];
    const user1 = createdSockets[1];
    list1.triggerOpen();
    user1.triggerOpen();

    // Catch-up arrives while todos refetch fails -> lastSeenRevision MUST stay 4
    list1.triggerMessage({
      type: 'connected',
      listId: 'shared-1',
      revision: 9,
      catchUpNeeded: true,
    });
    await vi.advanceTimersByTimeAsync(50);

    list1.triggerClose(1006, 'drop');
    await vi.advanceTimersByTimeAsync(2000);
    const listAfterFail = [...createdSockets]
      .reverse()
      .find((s) => s.url.includes('/lists/shared-1/ws'))!;
    expect(listAfterFail.url).toContain('lastSeenRevision=4');
    listAfterFail.triggerOpen();

    // Now refetch succeeds -> next reconnect carries revision 9
    failTodosRefetch = false;
    listAfterFail.triggerMessage({
      type: 'list_updated',
      listId: 'shared-1',
      revision: 9,
      actorClientId: 'other',
    });
    await vi.advanceTimersByTimeAsync(200);
    listAfterFail.triggerClose(1006, 'drop2');
    await vi.advanceTimersByTimeAsync(2000);
    const listAfterOk = [...createdSockets]
      .reverse()
      .find((s) => s.url.includes('/lists/shared-1/ws'))!;
    expect(listAfterOk.url).toContain('lastSeenRevision=9');

    // Account switch to user-2 on the SAME shared-1 list closes BOTH user-1 sockets!
    // While token still belongs to user-1, user-2 sockets must NOT connect.
    ctrl.setSession({ userId: 'user-2', listId: 'shared-1' });
    await vi.advanceTimersByTimeAsync(0);
    expect(listAfterOk.closedWith[0]?.code).toBe(1000);
    expect(user1.closedWith[0]?.code).toBe(1000);
    const countWithMismatchedToken = createdSockets.length;

    // Update token & active account to user-2 -> reconnect opens user-2 sockets cleanly
    activeToken = makeJwt('user-2');
    activeAcc = 'user-2';
    await vi.advanceTimersByTimeAsync(2000);
    expect(createdSockets.length).toBe(countWithMismatchedToken + 2);
    const listUser2 = [...createdSockets]
      .reverse()
      .find((s) => s.url.includes('/lists/shared-1/ws'))!;
    const user2Sock = [...createdSockets].reverse().find((s) => s.url.includes('/sync/ws'))!;
    // Revision map cleared on account switch -> does not reuse user-1's lastSeenRevision=9
    expect(listUser2.url).not.toContain('lastSeenRevision=9');
    listUser2.triggerOpen();
    user2Sock.triggerOpen();

    // Sign-out closes both sockets and stops reconnecting
    ctrl.setSession({ userId: null, listId: null });
    expect(listUser2.closedWith[0]?.code).toBe(1000);
    expect(user2Sock.closedWith[0]?.code).toBe(1000);
    const countSignedOut = createdSockets.length;
    await vi.advanceTimersByTimeAsync(35_000);
    expect(createdSockets).toHaveLength(countSignedOut);

    // Sign back in and trigger 3 consecutive list failures -> probe returns 404 -> calls onListRemoved and stops looping
    probeResults.set('list:shared-1', 404);
    ctrl.setSession({ userId: 'user-2', listId: 'shared-1' });
    await vi.advanceTimersByTimeAsync(0);
    const latestList = () =>
      [...createdSockets].reverse().find((s) => s.url.includes('/lists/shared-1/ws'))!;
    latestList().triggerClose(1006, 'f1');
    await vi.advanceTimersByTimeAsync(2000);
    latestList().triggerClose(1006, 'f2');
    await vi.advanceTimersByTimeAsync(5000);
    latestList().triggerClose(1006, 'f3');
    await vi.advanceTimersByTimeAsync(0);

    expect(onListRemoved).toHaveBeenCalledWith('shared-1', 404);
    const countAfter404 = createdSockets.length;
    await vi.advanceTimersByTimeAsync(35_000);
    expect(createdSockets).toHaveLength(countAfter404);

    // 3 failures on user channel -> probe returns 401 -> calls onSessionRevoked and stops looping
    probeResults.set('user:', 401);
    const latestUser = () => [...createdSockets].reverse().find((s) => s.url.includes('/sync/ws'))!;
    latestUser().triggerClose(1006, 'u1');
    await vi.advanceTimersByTimeAsync(2000);
    latestUser().triggerClose(1006, 'u2');
    await vi.advanceTimersByTimeAsync(5000);
    latestUser().triggerClose(1006, 'u3');
    await vi.advanceTimersByTimeAsync(0);
    expect(onSessionRevoked).toHaveBeenCalledTimes(1);

    ctrl.dispose();
    unsubTodos();
  });

  it('uses globalThis.fetch HTTP probe when probeChannel is omitted for 403/404 list and 401/429 user termination', async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { createMobileRealtimeSyncController } =
      await import('../mobile/src/services/realtimeSync');

    const makeJwt = (uid: string) => {
      const encode = (obj: Record<string, unknown>) =>
        btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
      return `${encode({ alg: 'HS256' })}.${encode({ sub: uid, email: `${uid}@test.local` })}.sig`;
    };

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const createdSockets: MockWebSocket[] = [];
    const onListRemoved = vi.fn();
    const onSessionRevoked = vi.fn();
    const fetchResponses: Array<{ status: number }> = [
      { status: 403 },
      { status: 429 },
      { status: 401 },
    ];
    const fetchCalls: Array<{
      url: string;
      method: string | undefined;
      auth: string | null;
      clientId: string | null;
    }> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const headers = new Headers(init?.headers);
      fetchCalls.push({
        url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        method: init?.method,
        auth: headers.get('Authorization'),
        clientId: headers.get('X-sYnX-Client-Id'),
      });
      const next = fetchResponses.shift() ?? { status: 200 };
      return new Response(null, { status: next.status });
    });

    const token = makeJwt('user-probe');
    const ctrl = createMobileRealtimeSyncController({
      queryClient,
      wsBaseUrl: 'wss://synx.christran.io',
      getClientId: () => 'mob-probe',
      getAccessToken: async () => token,
      getActiveAccountId: async () => 'user-probe',
      createWebSocket: (url, headers) => {
        const ws = new MockWebSocket(url, headers);
        createdSockets.push(ws);
        return ws;
      },
      onListRemoved,
      onSessionRevoked,
    });

    try {
      ctrl.setSession({ userId: 'user-probe', listId: 'shared-1' });
      await vi.advanceTimersByTimeAsync(0);
      const latestList = () =>
        [...createdSockets].reverse().find((s) => s.url.includes('/lists/shared-1/ws'))!;
      const latestUser = () =>
        [...createdSockets].reverse().find((s) => s.url.includes('/sync/ws'))!;

      // 3 consecutive list failures -> default fetch probe GET /api/v1/lists/shared-1 returns 403
      latestList().triggerClose(1006, 'l1');
      await vi.advanceTimersByTimeAsync(2000);
      latestList().triggerClose(1006, 'l2');
      await vi.advanceTimersByTimeAsync(5000);
      latestList().triggerClose(1006, 'l3');
      await vi.advanceTimersByTimeAsync(0);

      expect(fetchCalls[0]).toEqual({
        url: 'https://synx.christran.io/api/v1/lists/shared-1',
        method: 'GET',
        auth: `Bearer ${token}`,
        clientId: 'mob-probe',
      });
      expect(onListRemoved).toHaveBeenCalledWith('shared-1', 403);
      const listSocketsBefore = createdSockets.filter((s) =>
        s.url.includes('/lists/shared-1/ws'),
      ).length;
      await vi.advanceTimersByTimeAsync(35_000);
      expect(createdSockets.filter((s) => s.url.includes('/lists/shared-1/ws')).length).toBe(
        listSocketsBefore,
      );

      // 3 consecutive user failures -> default fetch probe GET /api/v1/lists returns 429 (rate-limited: retries with backoff, no revoke)
      latestUser().triggerClose(1006, 'u1');
      await vi.advanceTimersByTimeAsync(2000);
      latestUser().triggerClose(1006, 'u2');
      await vi.advanceTimersByTimeAsync(5000);
      latestUser().triggerClose(1006, 'u3');
      await vi.advanceTimersByTimeAsync(0);

      expect(fetchCalls[1]).toEqual({
        url: 'https://synx.christran.io/api/v1/lists',
        method: 'GET',
        auth: `Bearer ${token}`,
        clientId: 'mob-probe',
      });
      expect(onSessionRevoked).not.toHaveBeenCalled();
      const userSocketsBefore = createdSockets.filter((s) => s.url.includes('/sync/ws')).length;
      await vi.advanceTimersByTimeAsync(35_000);
      expect(createdSockets.filter((s) => s.url.includes('/sync/ws')).length).toBeGreaterThan(
        userSocketsBefore,
      );

      // Sign out and back in so the user socket reconnects fresh, then 3 failures probe 401 -> stops all and triggers onSessionRevoked
      ctrl.setSession({ userId: null, listId: null });
      ctrl.setSession({ userId: 'user-probe', listId: 'shared-2' });
      await vi.advanceTimersByTimeAsync(0);
      const latestUser2 = () =>
        [...createdSockets].reverse().find((s) => s.url.includes('/sync/ws'))!;
      latestUser2().triggerClose(1006, 'u4');
      await vi.advanceTimersByTimeAsync(2000);
      latestUser2().triggerClose(1006, 'u5');
      await vi.advanceTimersByTimeAsync(5000);
      latestUser2().triggerClose(1006, 'u6');
      await vi.advanceTimersByTimeAsync(0);

      expect(fetchCalls[2].url).toBe('https://synx.christran.io/api/v1/lists');
      expect(onSessionRevoked).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
      ctrl.dispose();
    }
  });

  it('does not advance lastSeenRevision without an active QueryObserver and closes both sockets on user-channel session_revoked', async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { createMobileRealtimeSyncController } =
      await import('../mobile/src/services/realtimeSync');

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(['todos', 'list-bg'], []);
    queryClient.setQueryData(['list_meta', 'list-bg'], { id: 'list-bg', revision: 4 });

    const createdSockets: MockWebSocket[] = [];
    const onSessionRevoked = vi.fn();

    const ctrl = createMobileRealtimeSyncController({
      queryClient,
      wsBaseUrl: 'wss://synx.christran.io',
      getClientId: () => 'mob-obs',
      getAccessToken: async () => 'bearer-obs',
      createWebSocket: (url, headers) => {
        const ws = new MockWebSocket(url, headers);
        createdSockets.push(ws);
        return ws;
      },
      onSessionRevoked,
    });

    try {
      ctrl.setSession({ userId: 'user-obs', listId: 'list-bg' });
      await vi.advanceTimersByTimeAsync(0);

      const listSock1 = createdSockets.find((s) => s.url.includes('/lists/list-bg/ws'))!;
      const userSock1 = createdSockets.find((s) => s.url.includes('/sync/ws'))!;
      listSock1.triggerOpen();
      userSock1.triggerOpen();

      // 1. No QueryObserver mounted -> query becomes invalidated, but lastSeenRevision MUST stay 4
      listSock1.triggerMessage({
        type: 'connected',
        listId: 'list-bg',
        revision: 7,
        catchUpNeeded: true,
      });
      await vi.advanceTimersByTimeAsync(200);
      expect(queryClient.getQueryState(['todos', 'list-bg'])?.isInvalidated).toBe(true);

      listSock1.triggerMessage({
        type: 'list_updated',
        listId: 'list-bg',
        revision: 9,
        actorClientId: 'other-device',
      });
      await vi.advanceTimersByTimeAsync(200);

      listSock1.triggerClose(1006, 'drop-no-obs');
      await vi.advanceTimersByTimeAsync(2000);
      const listSockAfterNoObs = [...createdSockets]
        .reverse()
        .find((s) => s.url.includes('/lists/list-bg/ws'))!;
      expect(listSockAfterNoObs.url).toContain('lastSeenRevision=4');
      listSockAfterNoObs.triggerOpen();

      // 2. Disabled QueryObserver (enabled: false) -> still inactive, so lastSeenRevision stays 4
      const disabledUnsub = new QueryObserver(queryClient, {
        queryKey: ['todos', 'list-bg'],
        queryFn: async () => [],
        enabled: false,
      }).subscribe(() => {});
      listSockAfterNoObs.triggerMessage({
        type: 'list_updated',
        listId: 'list-bg',
        revision: 10,
        actorClientId: 'other-device',
      });
      await vi.advanceTimersByTimeAsync(200);
      disabledUnsub();

      listSockAfterNoObs.triggerClose(1006, 'drop-disabled-obs');
      await vi.advanceTimersByTimeAsync(2000);
      const listSockAfterDisabled = [...createdSockets]
        .reverse()
        .find((s) => s.url.includes('/lists/list-bg/ws'))!;
      expect(listSockAfterDisabled.url).toContain('lastSeenRevision=4');
      listSockAfterDisabled.triggerOpen();

      // 3. Active QueryObserver mounted and refetches cleanly -> lastSeenRevision advances to 11
      const todosFetchSpy = vi.fn(async () => [{ id: 't1', listId: 'list-bg', text: 'Fresh' }]);
      const activeUnsub = new QueryObserver(queryClient, {
        queryKey: ['todos', 'list-bg'],
        queryFn: todosFetchSpy,
        staleTime: Infinity,
      }).subscribe(() => {});
      await vi.advanceTimersByTimeAsync(0);
      todosFetchSpy.mockClear();

      listSockAfterDisabled.triggerMessage({
        type: 'list_updated',
        listId: 'list-bg',
        revision: 11,
        actorClientId: 'other-device',
      });
      await vi.advanceTimersByTimeAsync(200);
      expect(todosFetchSpy).toHaveBeenCalledTimes(1);

      listSockAfterDisabled.triggerClose(1006, 'drop-active-obs');
      await vi.advanceTimersByTimeAsync(2000);
      const listSockAfterActive = [...createdSockets]
        .reverse()
        .find((s) => s.url.includes('/lists/list-bg/ws'))!;
      expect(listSockAfterActive.url).toContain('lastSeenRevision=11');
      listSockAfterActive.triggerOpen();
      activeUnsub();

      // 4. google_tasks_changed on user channel notifies Settings subscribers & callback without closing sockets
      const { subscribeGoogleTasksChanged } =
        await import('../mobile/src/services/googleTasksSync');
      const { subscribeUserSettingsChanged } =
        await import('../mobile/src/services/userSettingsSync');
      const onGtListener = vi.fn();
      const onSettingsListener = vi.fn();
      const unsubGt = subscribeGoogleTasksChanged(onGtListener);
      const unsubSettings = subscribeUserSettingsChanged(onSettingsListener);
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

      // 4a. Initial user-channel connect does NOT trigger settings refresh; reconnect DOES
      userSock1.triggerMessage({ type: 'connected', channel: 'user' });
      expect(onSettingsListener).not.toHaveBeenCalled();
      expect(onGtListener).not.toHaveBeenCalled();
      expect(invalidateSpy).not.toHaveBeenCalledWith({ queryKey: ['user_settings'] });
      expect(invalidateSpy).not.toHaveBeenCalledWith({ queryKey: ['settings'] });

      userSock1.triggerMessage({ type: 'connected', channel: 'user' });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['lists'] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['user_settings'] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['settings'] });
      expect(onSettingsListener).toHaveBeenCalledWith('all');
      expect(onGtListener).toHaveBeenCalledTimes(1);
      onSettingsListener.mockClear();
      onGtListener.mockClear();
      invalidateSpy.mockClear();

      userSock1.triggerMessage({ type: 'google_tasks_changed' });
      expect(onGtListener).toHaveBeenCalledTimes(1);

      // 4b. user_settings_changed invalidates settings caches, notifies listeners, skips self-echoes
      userSock1.triggerMessage({
        type: 'user_settings_changed',
        scope: 'notifications',
        actorClientId: 'mob-obs',
      });
      expect(onSettingsListener).not.toHaveBeenCalled();
      userSock1.triggerMessage({
        type: 'user_settings_changed',
        scope: 'notifications',
        actorClientId: 'other-web-tab',
      });
      expect(onSettingsListener).toHaveBeenCalledWith('notifications');
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['user_settings'] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['settings'] });
      expect(onGtListener).toHaveBeenCalledTimes(1);
      userSock1.triggerMessage({
        type: 'user_settings_changed',
        scope: 'all',
        actorClientId: 'other-web-tab',
      });
      expect(onSettingsListener).toHaveBeenCalledWith('all');
      expect(onGtListener).toHaveBeenCalledTimes(2);
      invalidateSpy.mockRestore();
      unsubSettings();
      unsubGt();

      // 5. session_revoked on user channel closes BOTH user and list sockets and stops reconnecting
      const socketsBeforeRevoke = createdSockets.length;
      userSock1.triggerMessage({ type: 'session_revoked' });
      expect(userSock1.closedWith[0]?.code).toBe(1000);
      expect(listSockAfterActive.closedWith[0]?.code).toBe(1000);
      expect(onSessionRevoked).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(40_000);
      ctrl.handleAppStateChange('background');
      ctrl.handleAppStateChange('active');
      expect(createdSockets).toHaveLength(socketsBeforeRevoke);
    } finally {
      ctrl.dispose();
    }
  });

  it('ignores stale cached list_meta revision during catchUpNeeded when list_meta has no active observer', async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { createMobileRealtimeSyncController } =
      await import('../mobile/src/services/realtimeSync');

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(['todos', 'list-meta-sym'], []);
    const unsubTodos = new QueryObserver(queryClient, {
      queryKey: ['todos', 'list-meta-sym'],
      queryFn: async () => [],
      staleTime: Infinity,
    }).subscribe(() => {});

    // Seed stale cached list_meta revision=99 WITHOUT an active observer on ["list_meta", ...]
    queryClient.setQueryData(['list_meta', 'list-meta-sym'], {
      id: 'list-meta-sym',
      revision: 99,
    });

    const createdSockets: MockWebSocket[] = [];
    const ctrl = createMobileRealtimeSyncController({
      queryClient,
      wsBaseUrl: 'wss://synx.christran.io',
      getClientId: () => 'mob-meta',
      getAccessToken: async () => 'bearer-meta',
      createWebSocket: (url, headers) => {
        const ws = new MockWebSocket(url, headers);
        createdSockets.push(ws);
        return ws;
      },
    });

    try {
      ctrl.setSession({ userId: 'user-meta', listId: 'list-meta-sym' });
      await vi.advanceTimersByTimeAsync(0);

      const sock1 = createdSockets.find((s) => s.url.includes('/lists/list-meta-sym/ws'))!;
      sock1.triggerOpen();

      // Server asks for catch-up at revision 12 while cached list_meta (unobserved) holds stale 99
      sock1.triggerMessage({
        type: 'connected',
        listId: 'list-meta-sym',
        revision: 12,
        catchUpNeeded: true,
      });
      await vi.advanceTimersByTimeAsync(50);

      sock1.triggerClose(1006, 'drop-1');
      await vi.advanceTimersByTimeAsync(2000);
      const sock2 = [...createdSockets]
        .reverse()
        .find((s) => s.url.includes('/lists/list-meta-sym/ws'))!;
      expect(sock2.url).toContain('lastSeenRevision=12');
      expect(sock2.url).not.toContain('lastSeenRevision=99');
      sock2.triggerOpen();

      // Now mount an active observer on ["list_meta", "list-meta-sym"] that refetches fresh revision=15
      const unsubMeta = new QueryObserver(queryClient, {
        queryKey: ['list_meta', 'list-meta-sym'],
        queryFn: async () => ({ id: 'list-meta-sym', revision: 15 }),
        staleTime: Infinity,
      }).subscribe(() => {});
      await vi.advanceTimersByTimeAsync(0);

      sock2.triggerMessage({
        type: 'connected',
        listId: 'list-meta-sym',
        revision: 14,
        catchUpNeeded: true,
      });
      await vi.advanceTimersByTimeAsync(50);
      unsubMeta();

      sock2.triggerClose(1006, 'drop-2');
      await vi.advanceTimersByTimeAsync(2000);
      const sock3 = [...createdSockets]
        .reverse()
        .find((s) => s.url.includes('/lists/list-meta-sym/ws'))!;
      expect(sock3.url).toContain('lastSeenRevision=15');
    } finally {
      unsubTodos();
      ctrl.dispose();
    }
  });

  it('emits online status and coalesces outbox drain on WebSocket reconnect recovery without draining on clean initial mount', async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { subscribeMobileNetworkStatus } = await import('../mobile/src/api/client');
    const { createMobileRealtimeSyncController } =
      await import('../mobile/src/services/realtimeSync');

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const createdSockets: MockWebSocket[] = [];
    const onDrainOutbox = vi.fn(async () => []);
    const networkEvents: boolean[] = [];
    const unsubNet = subscribeMobileNetworkStatus((online) => {
      networkEvents.push(online);
    });

    const ctrl = createMobileRealtimeSyncController({
      queryClient,
      wsBaseUrl: 'wss://synx.christran.io',
      getClientId: () => 'mob-bridge',
      getAccessToken: async () => 'bearer-bridge',
      createWebSocket: (url, headers) => {
        const ws = new MockWebSocket(url, headers);
        createdSockets.push(ws);
        return ws;
      },
      onDrainOutbox,
    });

    try {
      // 1. Clean initial mount connect must NOT trigger a redundant recovery drain
      ctrl.setSession({ userId: 'user-bridge', listId: 'list-bridge' });
      await vi.advanceTimersByTimeAsync(0);
      const list1 = createdSockets.find((s) => s.url.includes('/lists/list-bridge/ws'))!;
      const user1 = createdSockets.find((s) => s.url.includes('/sync/ws'))!;
      list1.triggerOpen();
      user1.triggerOpen();
      expect(onDrainOutbox).not.toHaveBeenCalled();
      expect(networkEvents).toEqual([]);

      // 2. Simultaneous list + user disconnect and reconnect emits online once and coalesces to 1 drain
      list1.triggerClose(1006, 'drop-list');
      user1.triggerClose(1006, 'drop-user');
      await vi.advanceTimersByTimeAsync(2000);

      const list2 = [...createdSockets]
        .reverse()
        .find((s) => s.url.includes('/lists/list-bridge/ws'))!;
      const user2 = [...createdSockets].reverse().find((s) => s.url.includes('/sync/ws'))!;
      expect(list2).not.toBe(list1);
      expect(user2).not.toBe(user1);

      list2.triggerOpen();
      user2.triggerOpen();
      await vi.advanceTimersByTimeAsync(0);

      expect(networkEvents).toContain(true);
      expect(onDrainOutbox).toHaveBeenCalledTimes(1);

      // 3. Reconnect/network recovery immediately after AppState foreground wake coalesces to 1 drain
      await vi.advanceTimersByTimeAsync(2000);
      onDrainOutbox.mockClear();
      networkEvents.length = 0;

      ctrl.handleAppStateChange('background');
      ctrl.handleNetworkChange(false);
      ctrl.handleAppStateChange('active');
      ctrl.handleNetworkChange(true);
      await vi.advanceTimersByTimeAsync(0);

      const list3 = [...createdSockets]
        .reverse()
        .find((s) => s.url.includes('/lists/list-bridge/ws'))!;
      const user3 = [...createdSockets].reverse().find((s) => s.url.includes('/sync/ws'))!;
      list3.triggerOpen();
      user3.triggerOpen();
      await vi.advanceTimersByTimeAsync(0);

      expect(onDrainOutbox).toHaveBeenCalledTimes(1);

      // 4. Subsequent disconnect/reconnect after cooldown drains again
      await vi.advanceTimersByTimeAsync(2000);
      onDrainOutbox.mockClear();
      networkEvents.length = 0;

      list3.triggerClose(1006, 'drop-again');
      await vi.advanceTimersByTimeAsync(2000);
      const list4 = [...createdSockets]
        .reverse()
        .find((s) => s.url.includes('/lists/list-bridge/ws'))!;
      list4.triggerOpen();
      await vi.advanceTimersByTimeAsync(0);

      expect(networkEvents).toEqual([true]);
      expect(onDrainOutbox).toHaveBeenCalledTimes(1);
    } finally {
      unsubNet();
      ctrl.dispose();
    }
  });

  it('catches synchronous onDrainOutbox throws and schedules one trailing drain for reconnects during an in-flight drain', async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { createMobileRealtimeSyncController } =
      await import('../mobile/src/services/realtimeSync');

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const createdSockets: MockWebSocket[] = [];
    let mode: 'sync_throw' | 'deferred' | 'resolved' = 'sync_throw';
    let releaseDeferred!: () => void;
    const onDrainOutbox = vi.fn(() => {
      if (mode === 'sync_throw') {
        throw new Error('sync boom');
      }
      if (mode === 'deferred') {
        return new Promise<void>((resolve) => {
          releaseDeferred = resolve;
        });
      }
      return Promise.resolve([]);
    });

    const ctrl = createMobileRealtimeSyncController({
      queryClient,
      wsBaseUrl: 'wss://synx.christran.io',
      getClientId: () => 'mob-trail',
      getAccessToken: async () => 'bearer-trail',
      createWebSocket: (url, headers) => {
        const ws = new MockWebSocket(url, headers);
        createdSockets.push(ws);
        return ws;
      },
      onDrainOutbox,
    });

    try {
      ctrl.setSession({ userId: 'user-trail', listId: 'list-trail' });
      await vi.advanceTimersByTimeAsync(0);
      const list1 = createdSockets.find((s) => s.url.includes('/lists/list-trail/ws'))!;
      const user1 = createdSockets.find((s) => s.url.includes('/sync/ws'))!;
      list1.triggerOpen();
      user1.triggerOpen();

      // 1. Synchronous throw inside non-async onDrainOutbox must not escape handleChannelOpen
      list1.triggerClose(1006, 'drop-1');
      await vi.advanceTimersByTimeAsync(2000);
      const list2 = [...createdSockets]
        .reverse()
        .find((s) => s.url.includes('/lists/list-trail/ws'))!;
      expect(() => list2.triggerOpen()).not.toThrow();
      await vi.advanceTimersByTimeAsync(0);
      expect(onDrainOutbox).toHaveBeenCalledTimes(1);

      // 2. Reconnect triggers arriving while drain #1 is in flight coalesce into ONE trailing drain
      await vi.advanceTimersByTimeAsync(2000);
      onDrainOutbox.mockClear();
      mode = 'deferred';

      ctrl.handleAppStateChange('background');
      ctrl.handleAppStateChange('active');
      await vi.advanceTimersByTimeAsync(0);
      expect(onDrainOutbox).toHaveBeenCalledTimes(1);

      const list3 = [...createdSockets]
        .reverse()
        .find((s) => s.url.includes('/lists/list-trail/ws'))!;
      const user2 = [...createdSockets].reverse().find((s) => s.url.includes('/sync/ws'))!;

      // Both sockets drop and reconnect while the deferred drain is still in flight
      list3.triggerClose(1006, 'drop-mid-drain');
      user2.triggerClose(1006, 'drop-user-mid-drain');
      await vi.advanceTimersByTimeAsync(2000);
      const list4 = [...createdSockets]
        .reverse()
        .find((s) => s.url.includes('/lists/list-trail/ws'))!;
      const user3 = [...createdSockets].reverse().find((s) => s.url.includes('/sync/ws'))!;

      mode = 'resolved';
      list4.triggerOpen();
      user3.triggerOpen();
      // Trailing drain has not fired yet because drain #1 is still in flight
      expect(onDrainOutbox).toHaveBeenCalledTimes(1);

      releaseDeferred();
      await vi.advanceTimersByTimeAsync(0);
      // Both concurrent reconnect triggers coalesced to a single trailing drain
      expect(onDrainOutbox).toHaveBeenCalledTimes(2);

      // 3. Trailing drain is cancelled if the client is closed/backgrounded before in-flight drain finishes
      await vi.advanceTimersByTimeAsync(2000);
      onDrainOutbox.mockClear();
      mode = 'deferred';

      list4.triggerClose(1006, 'drop-before-bg');
      await vi.advanceTimersByTimeAsync(2000);
      const list5 = [...createdSockets]
        .reverse()
        .find((s) => s.url.includes('/lists/list-trail/ws'))!;
      list5.triggerOpen();
      await vi.advanceTimersByTimeAsync(0);
      expect(onDrainOutbox).toHaveBeenCalledTimes(1);

      // Another reconnect arrives during in-flight drain, then client goes background before it finishes
      list5.triggerClose(1006, 'drop-again-bg');
      await vi.advanceTimersByTimeAsync(2000);
      const list6 = [...createdSockets]
        .reverse()
        .find((s) => s.url.includes('/lists/list-trail/ws'))!;
      list6.triggerOpen();
      ctrl.handleAppStateChange('background');

      mode = 'resolved';
      releaseDeferred();
      await vi.advanceTimersByTimeAsync(0);
      expect(onDrainOutbox).toHaveBeenCalledTimes(1);
    } finally {
      ctrl.dispose();
    }
  });

  it('classifies expo-network states via isNetworkStateOnline including Android null/undefined handoff', async () => {
    vi.resetModules();
    const { isNetworkStateOnline } = await import('../mobile/src/services/realtimeSync');

    expect(isNetworkStateOnline({ isConnected: true, isInternetReachable: true })).toBe(true);
    expect(isNetworkStateOnline({ isConnected: false, isInternetReachable: true })).toBe(false);
    expect(isNetworkStateOnline({ isConnected: true, isInternetReachable: false })).toBe(false);
    expect(isNetworkStateOnline({ isConnected: false, isInternetReachable: false })).toBe(false);
    expect(isNetworkStateOnline({ isConnected: null, isInternetReachable: null })).toBe(true);
    expect(isNetworkStateOnline({ isConnected: true, isInternetReachable: null })).toBe(true);
    expect(isNetworkStateOnline({ isConnected: undefined, isInternetReachable: undefined })).toBe(
      true,
    );
    expect(isNetworkStateOnline({})).toBe(true);
  });

  it('surfaces immediate offline status while idle in foreground and clears it on reconnect without double-draining', async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const { emitMobileNetworkStatus, subscribeMobileNetworkStatus } =
      await import('../mobile/src/api/client');
    const { createMobileRealtimeSyncController, resolveMobileSyncStatusText } =
      await import('../mobile/src/services/realtimeSync');

    expect(
      resolveMobileSyncStatusText({
        hasQueuedSaves: false,
        isReconnectingSlow: false,
        isOffline: true,
      }),
    ).toBe(SYNC_STATUS_OFFLINE_TEXT);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const createdSockets: MockWebSocket[] = [];
    let releaseDeferred: () => void = () => {};
    let mode: 'resolved' | 'deferred' = 'resolved';
    const onDrainOutbox = vi.fn(async () => {
      if (mode === 'deferred') {
        await new Promise<void>((resolve) => {
          releaseDeferred = resolve;
        });
      }
      return [];
    });
    const statusHistory: Array<{ isReconnectingSlow: boolean; isOffline: boolean }> = [];

    const ctrl = createMobileRealtimeSyncController({
      queryClient,
      wsBaseUrl: 'wss://synx.christran.io',
      getClientId: () => 'mob-net',
      getAccessToken: async () => 'bearer-net',
      createWebSocket: (url, headers) => {
        const ws = new MockWebSocket(url, headers);
        createdSockets.push(ws);
        return ws;
      },
      onDrainOutbox,
      onStatusChange: (status) => statusHistory.push(status),
    });
    const unsubNet = subscribeMobileNetworkStatus((online) => {
      ctrl.handleNetworkChange(online);
    });

    try {
      ctrl.setSession({ userId: 'user-net', listId: 'list-net' });
      await vi.advanceTimersByTimeAsync(0);
      const list1 = createdSockets.find((s) => s.url.includes('/lists/list-net/ws'))!;
      const user1 = createdSockets.find((s) => s.url.includes('/sync/ws'))!;
      list1.triggerOpen();
      user1.triggerOpen();
      expect(onDrainOutbox).not.toHaveBeenCalled();

      // 1. Idle in foreground goes offline -> immediately surfaces offline status and closes active sockets
      emitMobileNetworkStatus(false);
      expect(statusHistory.at(-1)).toEqual({ isReconnectingSlow: false, isOffline: true });
      expect(list1.closedWith.length).toBeGreaterThan(0);
      expect(user1.closedWith.length).toBeGreaterThan(0);
      expect(
        resolveMobileSyncStatusText({
          hasQueuedSaves: false,
          isReconnectingSlow: statusHistory.at(-1)!.isReconnectingSlow,
          isOffline: statusHistory.at(-1)!.isOffline,
        }),
      ).toBe(SYNC_STATUS_OFFLINE_TEXT);

      // 2. Native offline -> online transition clears offline status immediately, reconnects channels, and drains once
      mode = 'deferred';
      emitMobileNetworkStatus(true);
      expect(statusHistory.at(-1)).toEqual({ isReconnectingSlow: false, isOffline: false });
      await vi.advanceTimersByTimeAsync(0);
      expect(onDrainOutbox).toHaveBeenCalledTimes(1);

      const list2 = [...createdSockets]
        .reverse()
        .find((s) => s.url.includes('/lists/list-net/ws'))!;
      const user2 = [...createdSockets].reverse().find((s) => s.url.includes('/sync/ws'))!;
      expect(list2).not.toBe(list1);
      expect(user2).not.toBe(user1);

      // WebSockets open while outbox drain is still in flight -> must NOT schedule a trailing duplicate drain
      mode = 'resolved';
      list2.triggerOpen();
      user2.triggerOpen();
      releaseDeferred();
      await vi.advanceTimersByTimeAsync(0);
      expect(onDrainOutbox).toHaveBeenCalledTimes(1);

      // 3. Background while offline hides indicator, returning to foreground while still offline shows it again
      await vi.advanceTimersByTimeAsync(2000);
      onDrainOutbox.mockClear();
      statusHistory.length = 0;

      ctrl.handleAppStateChange('background');
      emitMobileNetworkStatus(false);
      expect(statusHistory.some((s) => s.isOffline)).toBe(false);

      ctrl.handleAppStateChange('active');
      expect(statusHistory.at(-1)).toEqual({ isReconnectingSlow: false, isOffline: true });
      expect(onDrainOutbox).not.toHaveBeenCalled();

      // Returning online after AppState wake drains once
      emitMobileNetworkStatus(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(statusHistory.at(-1)).toEqual({ isReconnectingSlow: false, isOffline: false });
      expect(onDrainOutbox).toHaveBeenCalledTimes(1);
    } finally {
      unsubNet();
      ctrl.dispose();
    }
  });

  it('subscribes to expo-network, respects initial probe race guard, re-probes on active, and removes listener on cleanup', async () => {
    vi.resetModules();
    const Network = await import('expo-network');
    const { subscribeMobileNetworkStatus } = await import('../mobile/src/api/client');
    const { subscribeExpoNetworkStatus } = await import('../mobile/src/services/realtimeSync');

    let listenerCb: Parameters<typeof Network.addNetworkStateListener>[0] | null = null;
    const removeMock = vi.fn();
    vi.mocked(Network.addNetworkStateListener).mockImplementationOnce((cb) => {
      listenerCb = cb;
      return { remove: removeMock };
    });

    let resolveInitialProbe: (state: {
      isConnected: boolean;
      isInternetReachable: boolean;
    }) => void = () => {};
    vi.mocked(Network.getNetworkStateAsync).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveInitialProbe = resolve;
        }),
    );

    const observed: boolean[] = [];
    const unsub = subscribeMobileNetworkStatus((online) => observed.push(online));

    const handle = subscribeExpoNetworkStatus();
    expect(Network.addNetworkStateListener).toHaveBeenCalledTimes(1);
    expect(Network.getNetworkStateAsync).toHaveBeenCalledTimes(1);

    // Live OS transition arrives before initial getNetworkStateAsync resolves -> sets hasReceivedNetworkEvent
    listenerCb!({ isConnected: false, isInternetReachable: false });
    expect(observed).toEqual([false]);

    // Stale initial probe resolves with online -> ignored because a live event already arrived
    resolveInitialProbe({ isConnected: true, isInternetReachable: true });
    await Promise.resolve();
    expect(observed).toEqual([false]);

    // Foreground re-probe (ignoreIfEventReceived = false) reconciles connectivity even after prior listener events
    vi.mocked(Network.getNetworkStateAsync).mockResolvedValueOnce({
      isConnected: true,
      isInternetReachable: true,
      type: Network.NetworkStateType.WIFI,
    });
    handle.probeNetworkState(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(observed).toEqual([false, true]);

    // Cleanup removes subscription and ignores subsequent events
    handle.cleanup();
    expect(removeMock).toHaveBeenCalledTimes(1);
    listenerCb!({ isConnected: false, isInternetReachable: false });
    expect(observed).toEqual([false, true]);

    unsub();
  });
});
