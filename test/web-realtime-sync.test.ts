import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SYNC_STATUS_OFFLINE_TEXT, SYNC_STATUS_RECONNECTING_TEXT } from '../shared/sync-events';

class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;

  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;

  readyState = MockWebSocket.CONNECTING;
  url: string;
  sent: string[] = [];
  closedWith: Array<{ code: number; reason: string }> = [];
  private listeners = new Map<string, Array<(event: any) => void>>();

  constructor(url: string) {
    this.url = url;
  }

  addEventListener(type: string, listener: (event: any) => void) {
    const arr = this.listeners.get(type) ?? [];
    arr.push(listener);
    this.listeners.set(type, arr);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close(code = 1000, reason = '') {
    if (this.readyState === MockWebSocket.CLOSED) return;
    this.readyState = MockWebSocket.CLOSED;
    this.closedWith.push({ code, reason });
    this.emit('close', { code, reason });
  }

  triggerOpen() {
    this.readyState = MockWebSocket.OPEN;
    this.emit('open', {});
  }

  triggerMessage(data: unknown) {
    this.emit('message', {
      data: typeof data === 'string' ? data : JSON.stringify(data),
    });
  }

  triggerError() {
    this.emit('error', {});
  }

  triggerClose(code = 1006, reason = '') {
    this.readyState = MockWebSocket.CLOSED;
    this.emit('close', { code, reason });
  }

  private emit(type: string, event: any) {
    for (const cb of [...(this.listeners.get(type) ?? [])]) {
      cb(event);
    }
  }
}

const mocks = vi.hoisted(() => {
  type HookEffect = { deps?: any[]; cleanup?: () => void; fn: () => void | (() => void) };
  type HookState = { hooks: any[]; effects: HookEffect[] };

  let hookInst: HookState = { hooks: [], effects: [] };
  let hookIdx = 0;
  let pendingEffects: number[] = [];
  let renderFn: (() => void) | null = null;
  let latestResult: any = null;

  const isSameDeps = (a?: any[], b?: any[]) => {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  };

  function isInitializer<T>(value: T | (() => T)): value is () => T {
    return typeof value === 'function';
  }

  function isUpdater<T>(value: T | ((prev: T) => T)): value is (prev: T) => T {
    return typeof value === 'function';
  }

  function useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
    const idx = hookIdx++;
    if (!(idx in hookInst.hooks)) {
      hookInst.hooks[idx] = isInitializer(initial) ? initial() : initial;
    }
    const setState = (next: T | ((prev: T) => T)) => {
      const prev = hookInst.hooks[idx];
      const val = isUpdater(next) ? next(prev) : next;
      if (!Object.is(prev, val)) {
        hookInst.hooks[idx] = val;
        renderFn?.();
      }
    };
    return [hookInst.hooks[idx], setState];
  }

  function useRef<T>(initial: T): { current: T } {
    const idx = hookIdx++;
    if (!(idx in hookInst.hooks)) {
      hookInst.hooks[idx] = { current: initial };
    }
    return hookInst.hooks[idx];
  }

  function useCallback<T extends (...args: any[]) => any>(fn: T, deps: any[]): T {
    const idx = hookIdx++;
    const prev = hookInst.hooks[idx];
    if (!prev || !isSameDeps(prev.deps, deps)) {
      hookInst.hooks[idx] = { value: fn, deps };
      return fn;
    }
    return prev.value;
  }

  function useEffect(fn: () => void | (() => void), deps?: any[]) {
    const idx = hookIdx++;
    const prev = hookInst.hooks[idx];
    if (!prev || !deps || !isSameDeps(prev.deps, deps)) {
      hookInst.hooks[idx] = { deps };
      hookInst.effects[idx] = { deps, cleanup: hookInst.effects[idx]?.cleanup, fn };
      pendingEffects.push(idx);
    }
  }

  function flushEffects() {
    while (pendingEffects.length > 0) {
      const batch = pendingEffects;
      pendingEffects = [];
      for (const idx of batch) {
        const eff = hookInst.effects[idx];
        if (!eff) continue;
        eff.cleanup?.();
        eff.cleanup = eff.fn() || undefined;
      }
    }
  }

  function unmountAll() {
    for (let i = hookInst.effects.length - 1; i >= 0; i--) {
      hookInst.effects[i]?.cleanup?.();
    }
    hookInst = { hooks: [], effects: [] };
    pendingEffects = [];
    renderFn = null;
    latestResult = null;
  }

  const revalidator = {
    state: 'idle' as 'idle' | 'loading',
    revalidate: vi.fn<() => Promise<void>>(async () => {}),
  };

  return {
    reactMock: {
      useState,
      useRef,
      useCallback,
      useEffect,
    },
    revalidator,
    mountHook: (render: () => any) => {
      renderFn = () => {
        hookIdx = 0;
        latestResult = render();
      };
      renderFn();
      flushEffects();
      return {
        rerender: (nextRender: () => any) => {
          renderFn = () => {
            hookIdx = 0;
            latestResult = nextRender();
          };
          renderFn();
          flushEffects();
        },
        getResult: () => latestResult,
        unmount: () => unmountAll(),
      };
    },
    unmountAll,
  };
});

vi.mock('react', () => mocks.reactMock);
vi.mock('react-router', () => ({
  useRevalidator: () => mocks.revalidator,
}));

import {
  useRealtimeSync,
  type UseRealtimeSyncOptions,
} from '../web/app/features/list/hooks/useRealtimeSync';

describe('Web useRealtimeSync hook', () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  const origNavigator = globalThis.navigator;
  const origWebSocket = globalThis.WebSocket;
  const origFetch = globalThis.fetch;

  let sockets: MockWebSocket[] = [];
  let winListeners = new Map<string, Set<(...args: any[]) => void>>();
  let docListeners = new Map<string, Set<(...args: any[]) => void>>();
  let mockOnline = true;
  let mockVisibility: 'visible' | 'hidden' = 'visible';
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    sockets = [];
    winListeners = new Map();
    docListeners = new Map();
    mockOnline = true;
    mockVisibility = 'visible';
    mocks.revalidator.state = 'idle';
    mocks.revalidator.revalidate = vi.fn(async () => {});
    fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));

    class TrackingWebSocket extends MockWebSocket {
      constructor(url: string) {
        super(url);
        sockets.push(this);
      }
    }

    Object.defineProperty(globalThis, 'WebSocket', {
      value: TrackingWebSocket,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'fetch', {
      value: fetchMock,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        get onLine() {
          return mockOnline;
        },
      },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: {
        get visibilityState() {
          return mockVisibility;
        },
        addEventListener(type: string, cb: (...args: any[]) => void) {
          const set = docListeners.get(type) ?? new Set();
          set.add(cb);
          docListeners.set(type, set);
        },
        removeEventListener(type: string, cb: (...args: any[]) => void) {
          docListeners.get(type)?.delete(cb);
        },
      },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: {
        location: { protocol: 'https:', host: 'synx.christran.io' },
        addEventListener(type: string, cb: (...args: any[]) => void) {
          const set = winListeners.get(type) ?? new Set();
          set.add(cb);
          winListeners.set(type, set);
        },
        removeEventListener(type: string, cb: (...args: any[]) => void) {
          winListeners.get(type)?.delete(cb);
        },
      },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    mocks.unmountAll();
    vi.useRealTimers();
    Object.defineProperty(globalThis, 'window', {
      value: origWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: origDocument,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: origNavigator,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'WebSocket', {
      value: origWebSocket,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'fetch', {
      value: origFetch,
      configurable: true,
      writable: true,
    });
  });

  function emitWindow(type: string) {
    for (const cb of [...(winListeners.get(type) ?? [])]) cb({});
  }

  function emitVisibility(next: 'visible' | 'hidden') {
    mockVisibility = next;
    for (const cb of [...(docListeners.get('visibilitychange') ?? [])]) cb({});
  }

  function mountWithProps(initial: UseRealtimeSyncOptions) {
    return mocks.mountHook(() => useRealtimeSync(initial));
  }

  it('keeps the user socket open across list switches while reconnecting the list socket', () => {
    const view = mountWithProps({
      enabled: true,
      isLoggedIn: true,
      userId: 'user-1',
      activeListId: 'list-1',
      activeListRevision: 3,
      isSharedServerList: false,
      hasQueuedSaves: false,
    });

    expect(sockets).toHaveLength(2);
    const userSock = sockets.find((s) => s.url.includes('/api/v1/sync/ws'))!;
    const listSock1 = sockets.find((s) => s.url.includes('/api/v1/lists/list-1/ws'))!;
    expect(listSock1.url).toContain('lastSeenRevision=3');
    userSock.triggerOpen();
    listSock1.triggerOpen();

    // Switch activeListId -> ONLY list socket swaps; user socket stays open!
    view.rerender(() =>
      useRealtimeSync({
        enabled: true,
        isLoggedIn: true,
        userId: 'user-1',
        activeListId: 'list-2',
        activeListRevision: 9,
        isSharedServerList: false,
        hasQueuedSaves: false,
      }),
    );

    expect(listSock1.closedWith).toHaveLength(1);
    expect(userSock.closedWith).toHaveLength(0);
    expect(sockets).toHaveLength(3);
    const listSock2 = sockets[2];
    expect(listSock2.url).toContain('/api/v1/lists/list-2/ws');
    expect(listSock2.url).toContain('lastSeenRevision=9');
  });

  it('handles visibility hide/show, online/offline transitions, 5s reconnecting status, and backoff', async () => {
    let currentProps: UseRealtimeSyncOptions = {
      enabled: true,
      isLoggedIn: true,
      userId: 'user-1',
      activeListId: 'list-1',
      activeListRevision: 1,
      isSharedServerList: false,
      hasQueuedSaves: true,
    };
    const view = mountWithProps(currentProps);

    expect(sockets).toHaveLength(2);
    sockets[0].triggerOpen();
    sockets[1].triggerOpen();

    // Going offline with queued saves surfaces quiet offline copy
    mockOnline = false;
    emitWindow('offline');
    await vi.advanceTimersByTimeAsync(0);
    expect(view.getResult().isOnline).toBe(false);
    expect(view.getResult().syncStatusText).toBe(SYNC_STATUS_OFFLINE_TEXT);

    // Returning online clears offline indicator and schedules revalidate
    mockOnline = true;
    emitWindow('online');
    await vi.advanceTimersByTimeAsync(150);
    expect(view.getResult().isOnline).toBe(true);
    expect(view.getResult().syncStatusText).toBeNull();
    expect(mocks.revalidator.revalidate).toHaveBeenCalled();

    // Hiding tab closes both sockets cleanly; showing reconnects
    emitVisibility('hidden');
    expect(sockets[0].closedWith).toHaveLength(1);
    expect(sockets[1].closedWith).toHaveLength(1);

    emitVisibility('visible');
    expect(sockets).toHaveLength(4);
    const userSock2 = sockets[2];
    const listSock2 = sockets[3];
    userSock2.triggerOpen();
    listSock2.triggerOpen();

    // Closing abnormally starts the 5s reconnecting indicator timer & backoff
    listSock2.triggerClose(1006, 'drop');
    expect(view.getResult().syncStatusText).toBeNull();
    await vi.advanceTimersByTimeAsync(4999);
    expect(view.getResult().syncStatusText).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(view.getResult().syncStatusText).toBe(SYNC_STATUS_RECONNECTING_TEXT);

    // Wait for backoff reconnect and open -> indicator clears
    await vi.advanceTimersByTimeAsync(5000);
    const listSock3 = sockets.find((s, i) => i >= 4 && s.url.includes('/lists/'))!;
    expect(listSock3).toBeDefined();
    listSock3.triggerOpen();
    expect(view.getResult().syncStatusText).toBeNull();

    // Unmount with no pending queued saves keeps clean
    currentProps = { ...currentProps, hasQueuedSaves: false };
    view.rerender(() => useRealtimeSync(currentProps));
  });

  it('defers lastSeenRevision until revalidation succeeds and stops after terminal close codes or 3-failure probe', async () => {
    const revalidateGate: { shouldFail: boolean } = { shouldFail: true };
    mocks.revalidator.revalidate = vi.fn(async () => {
      if (revalidateGate.shouldFail) {
        throw new Error('Network down');
      }
    });

    const view = mountWithProps({
      enabled: true,
      isLoggedIn: true,
      userId: 'user-1',
      activeListId: 'list-1',
      activeListRevision: 4,
      isSharedServerList: false,
    });

    const userSock = sockets.find((s) => s.url.includes('/sync/ws'))!;
    const listSock1 = sockets.find((s) => s.url.includes('/lists/list-1/ws'))!;
    userSock.triggerOpen();
    listSock1.triggerOpen();

    // Remote list_updated pushes revision 8 while revalidator fails -> lastSeenRevision must stay 4
    listSock1.triggerMessage({
      type: 'list_updated',
      listId: 'list-1',
      revision: 8,
      actorClientId: 'other-device',
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(mocks.revalidator.revalidate).toHaveBeenCalledTimes(1);

    // Reconnect after drop still sends lastSeenRevision=4
    listSock1.triggerClose(1006, 'drop');
    await vi.advanceTimersByTimeAsync(2000);
    const listSock2 = sockets[sockets.length - 1];
    expect(listSock2.url).toContain('lastSeenRevision=4');
    listSock2.triggerOpen();

    // Now revalidation succeeds for revision 8 -> subsequent reconnect sends lastSeenRevision=8
    revalidateGate.shouldFail = false;
    listSock2.triggerMessage({
      type: 'connected',
      listId: 'list-1',
      revision: 8,
      catchUpNeeded: true,
    });
    await vi.advanceTimersByTimeAsync(200);

    listSock2.triggerClose(1006, 'drop2');
    await vi.advanceTimersByTimeAsync(2000);
    const listSock3 = sockets[sockets.length - 1];
    expect(listSock3.url).toContain('lastSeenRevision=8');
    listSock3.triggerOpen();

    // Terminal 4403 on list channel stops list reconnects without closing user socket
    listSock3.triggerClose(4403, 'Access revoked');
    const countAfter4403 = sockets.length;
    await vi.advanceTimersByTimeAsync(35_000);
    expect(sockets).toHaveLength(countAfter4403);
    expect(userSock.closedWith).toHaveLength(0);

    // Now test 3 consecutive failures on user channel probing once and stopping on 401
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
    );
    view.rerender(() =>
      useRealtimeSync({
        enabled: true,
        isLoggedIn: true,
        userId: 'user-1',
        activeListId: 'list-1',
        activeListRevision: 8,
        isSharedServerList: false,
      }),
    );

    const findLatestUserSock = () =>
      [...sockets].reverse().find((s) => s.url.includes('/sync/ws'))!;
    findLatestUserSock().triggerClose(1006, 'fail-1');
    await vi.advanceTimersByTimeAsync(2000);
    findLatestUserSock().triggerClose(1006, 'fail-2');
    await vi.advanceTimersByTimeAsync(5000);
    findLatestUserSock().triggerClose(1006, 'fail-3');
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/lists', {
      method: 'GET',
      credentials: 'same-origin',
    });
    const countAfter401Probe = sockets.length;
    await vi.advanceTimersByTimeAsync(40_000);
    expect(sockets).toHaveLength(countAfter401Probe);

    // 429 probe on list channel should retry with backoff instead of permanently stopping
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: 'Rate limited' }), { status: 429 }),
    );
    view.rerender(() =>
      useRealtimeSync({
        enabled: true,
        isLoggedIn: true,
        userId: 'user-2',
        activeListId: 'list-9',
        activeListRevision: 1,
        isSharedServerList: false,
      }),
    );
    const findLatestList9 = () =>
      [...sockets].reverse().find((s) => s.url.includes('/lists/list-9/ws'))!;
    findLatestList9().triggerClose(1006, 'rate-1');
    await vi.advanceTimersByTimeAsync(2000);
    findLatestList9().triggerClose(1006, 'rate-2');
    await vi.advanceTimersByTimeAsync(5000);
    findLatestList9().triggerClose(1006, 'rate-3');
    await vi.advanceTimersByTimeAsync(0);

    expect(fetchMock).toHaveBeenCalledWith('/api/v1/lists/list-9', {
      method: 'GET',
      credentials: 'same-origin',
    });
    const countAfter429Probe = sockets.length;
    await vi.advanceTimersByTimeAsync(40_000);
    expect(sockets.length).toBeGreaterThan(countAfter429Probe);
  });

  it('ignores stale socket close events, revalidates user channel on visibility return, and closes replaced controllers on unmount', async () => {
    const view = mountWithProps({
      enabled: true,
      isLoggedIn: true,
      userId: 'user-1',
      activeListId: 'list-1',
      activeListRevision: 1,
      isSharedServerList: true,
    });

    const userSock1 = sockets.find((s) => s.url.includes('/api/v1/sync/ws'))!;
    const listSock1 = sockets.find((s) => s.url.includes('/lists/list-1/ws'))!;
    userSock1.triggerOpen();
    listSock1.triggerOpen();

    // Hide and return visible so new sockets replace the old ones
    emitVisibility('hidden');
    emitVisibility('visible');

    const userSock2 = [...sockets].reverse().find((s) => s.url.includes('/api/v1/sync/ws'))!;
    const listSock2 = [...sockets].reverse().find((s) => s.url.includes('/lists/list-1/ws'))!;
    expect(userSock2).not.toBe(userSock1);
    expect(listSock2).not.toBe(listSock1);
    userSock2.triggerOpen();
    listSock2.triggerOpen();

    // Late close events from stale sockets must NOT stop active heartbeat timers
    userSock1.triggerClose(1006, 'stale-user');
    listSock1.triggerClose(1006, 'stale-list');
    await vi.advanceTimersByTimeAsync(30_000);

    expect(userSock2.sent).toContain('ping');
    expect(listSock2.sent).toContain('ping');
    expect(view.getResult().isOnline).toBe(true);
    expect(view.getResult().syncStatusText).toBeNull();

    // Visibility return on user-only channel triggers revalidation
    view.rerender(() =>
      useRealtimeSync({
        enabled: true,
        isLoggedIn: true,
        userId: 'user-2',
        activeListId: undefined,
        activeListRevision: 1,
        isSharedServerList: false,
      }),
    );
    const user2Sock = [...sockets].reverse().find((s) => s.url.includes('/api/v1/sync/ws'))!;
    user2Sock.triggerOpen();
    mocks.revalidator.revalidate.mockClear();

    emitVisibility('hidden');
    emitVisibility('visible');
    await vi.advanceTimersByTimeAsync(200);
    expect(mocks.revalidator.revalidate).toHaveBeenCalledTimes(1);

    // Rerender with another list controller, then unmount and verify latest sockets close cleanly
    view.rerender(() =>
      useRealtimeSync({
        enabled: true,
        isLoggedIn: true,
        userId: 'user-2',
        activeListId: 'list-2',
        activeListRevision: 2,
        isSharedServerList: true,
      }),
    );
    const latestUserSock = [...sockets].reverse().find((s) => s.url.includes('/api/v1/sync/ws'))!;
    const latestListSock = [...sockets].reverse().find((s) => s.url.includes('/lists/list-2/ws'))!;
    latestUserSock.triggerOpen();
    latestListSock.triggerOpen();

    view.unmount();
    await Promise.resolve();

    expect(latestUserSock.closedWith.length).toBeGreaterThan(0);
    expect(latestListSock.closedWith.length).toBeGreaterThan(0);
  });

  it('closes both user and list sockets immediately on user-channel session_revoked', async () => {
    const view = mountWithProps({
      enabled: true,
      isLoggedIn: true,
      userId: 'user-rev',
      activeListId: 'public-list-1',
      activeListRevision: 1,
      isSharedServerList: true,
    });

    const userSock = sockets.find((s) => s.url.includes('/api/v1/sync/ws'))!;
    const listSock = sockets.find((s) => s.url.includes('/lists/public-list-1/ws'))!;
    userSock.triggerOpen();
    listSock.triggerOpen();

    const socketsBeforeRevoke = sockets.length;
    mocks.revalidator.revalidate.mockClear();

    userSock.triggerMessage({ type: 'session_revoked' });
    await vi.advanceTimersByTimeAsync(0);

    expect(userSock.closedWith[0]?.code).toBe(1000);
    expect(listSock.closedWith[0]?.code).toBe(1000);
    expect(mocks.revalidator.revalidate).toHaveBeenCalledTimes(1);

    // Neither channel reconnects on timer advances, visibility return, or online event
    await vi.advanceTimersByTimeAsync(40_000);
    emitVisibility('hidden');
    emitVisibility('visible');
    emitWindow('online');
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets).toHaveLength(socketsBeforeRevoke);

    view.unmount();
  });

  it('handles user_settings_changed by revalidating, dispatching scope event, triggering google tasks refresh when appropriate, and skipping self-echoes', async () => {
    const onUserSettingsChanged = vi.fn();
    const onGoogleTasksChanged = vi.fn();
    const view = mountWithProps({
      enabled: true,
      isLoggedIn: true,
      userId: 'user-settings',
      activeListId: 'list-1',
      activeListRevision: 1,
      isSharedServerList: false,
      onUserSettingsChanged,
      onGoogleTasksChanged,
    });

    const userSock = sockets.find((s) => s.url.includes('/api/v1/sync/ws'))!;
    userSock.triggerOpen();
    mocks.revalidator.revalidate.mockClear();

    const { getWebSyncClientId } = await import('../web/app/features/list/realtime-client-id');
    const ownClientId = getWebSyncClientId();

    // Self-echo is ignored
    userSock.triggerMessage({
      type: 'user_settings_changed',
      scope: 'notifications',
      actorClientId: ownClientId,
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(onUserSettingsChanged).not.toHaveBeenCalled();
    expect(mocks.revalidator.revalidate).not.toHaveBeenCalled();

    // Remote notifications update revalidates and reports scope without refreshing Google Tasks
    userSock.triggerMessage({
      type: 'user_settings_changed',
      scope: 'notifications',
      actorClientId: 'other-device',
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(onUserSettingsChanged).toHaveBeenCalledWith('notifications');
    expect(onGoogleTasksChanged).not.toHaveBeenCalled();
    expect(mocks.revalidator.revalidate).toHaveBeenCalledTimes(1);

    // Remote integrations update also triggers Google Tasks refresh
    userSock.triggerMessage({
      type: 'user_settings_changed',
      scope: 'integrations',
      actorClientId: 'other-device',
    });
    await vi.advanceTimersByTimeAsync(200);
    expect(onUserSettingsChanged).toHaveBeenCalledWith('integrations');
    expect(onGoogleTasksChanged).toHaveBeenCalledTimes(1);
    expect(mocks.revalidator.revalidate).toHaveBeenCalledTimes(2);

    view.unmount();
  });
});
