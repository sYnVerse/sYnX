import { describe, expect, it, vi, beforeEach } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { AppStateStatus } from 'react-native';

const mocks = vi.hoisted(() => {
  const appStateListeners = new Set<(state: AppStateStatus) => void>();
  const mockAppState = {
    currentState: 'active' as AppStateStatus,
    addEventListener: vi.fn((_event: string, listener: (state: AppStateStatus) => void) => {
      appStateListeners.add(listener);
      return {
        remove: () => {
          appStateListeners.delete(listener);
        },
      };
    }),
  };
  const effectCleanups: Array<() => void> = [];
  const refs: Array<{ current: unknown }> = [];
  let refCursor = 0;

  return {
    appStateListeners,
    mockAppState,
    effectCleanups,
    refs,
    mockCallMobileApi:
      vi.fn<(endpoint: { path: string }, body?: unknown) => Promise<{ data: unknown }>>(),
    resetHooks() {
      while (effectCleanups.length > 0) {
        effectCleanups.pop()?.();
      }
      refs.length = 0;
      refCursor = 0;
    },
    useRef<T>(initial: T): { current: T } {
      const ref = { current: initial };
      refs[refCursor++] = ref;
      return ref;
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T) {
      return fn;
    },
    useEffect(effect: () => void | (() => void)) {
      const cleanup = effect();
      if (typeof cleanup === 'function') effectCleanups.push(cleanup);
    },
    emitAppState(next: AppStateStatus) {
      mockAppState.currentState = next;
      for (const listener of [...appStateListeners]) listener(next);
    },
  };
});

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useRef: <T>(initial: T) => mocks.useRef(initial),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => mocks.useCallback(fn),
    useEffect: (effect: () => void | (() => void)) => mocks.useEffect(effect),
  };
});

vi.mock('react-native', () => ({
  AppState: mocks.mockAppState,
}));

vi.mock('../mobile/src/api/callMobileApi', () => ({
  callMobileApi: (...args: unknown[]) => Reflect.apply(mocks.mockCallMobileApi, undefined, args),
}));

vi.mock('../mobile/src/services/realtimeSync', () => ({
  useMobileRealtimeSync: vi.fn(),
  verifyMobileSessionAfterRevoke: vi.fn(),
}));

import {
  googleTasksStatusQueryKey,
  isGoogleTasksActiveInCache,
  useGoogleTasksMobileIntegration,
} from '../mobile/src/hooks/useGoogleTasksMobileIntegration';
import {
  notifyGoogleTasksChanged,
  subscribeGoogleTasksChanged,
} from '../mobile/src/services/googleTasksSync';
import { API_ENDPOINTS, GOOGLE_TASKS_PULL_COOLDOWN_MS, type GoogleTasksStatus } from '../shared';

function makeStatus(overrides?: Partial<GoogleTasksStatus>): GoogleTasksStatus {
  return {
    configured: true,
    connected: true,
    googleEmail: 'user@example.com',
    syncEnabled: true,
    needsReconnect: false,
    lastSyncAt: null,
    lastPullChangedAt: null,
    lastError: null,
    quotaUsed: 0,
    quotaLimit: 1000,
    lists: [],
    ...overrides,
  };
}

describe('Google Tasks mobile foreground sync integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resetHooks();
    mocks.appStateListeners.clear();
    mocks.mockAppState.currentState = 'active';
    mocks.mockCallMobileApi.mockImplementation(async (endpoint: { path: string }) => {
      if (endpoint.path === API_ENDPOINTS.googleTasks.status().path) {
        return { data: makeStatus() };
      }
      return { data: { ok: true, queued: true } };
    });
  });

  it('uses a 30-second cooldown and checks cached connection state accurately', () => {
    expect(GOOGLE_TASKS_PULL_COOLDOWN_MS).toBe(30_000);
    const qc = new QueryClient();
    expect(isGoogleTasksActiveInCache(qc, 'u-1')).toBe(false);

    qc.setQueryData(googleTasksStatusQueryKey('u-1'), makeStatus({ connected: false }));
    expect(isGoogleTasksActiveInCache(qc, 'u-1')).toBe(false);

    qc.setQueryData(googleTasksStatusQueryKey('u-1'), makeStatus({ needsReconnect: true }));
    expect(isGoogleTasksActiveInCache(qc, 'u-1')).toBe(false);

    qc.setQueryData(googleTasksStatusQueryKey('u-1'), makeStatus({ syncEnabled: false }));
    expect(isGoogleTasksActiveInCache(qc, 'u-1')).toBe(false);

    qc.setQueryData(googleTasksStatusQueryKey('u-1'), makeStatus());
    expect(isGoogleTasksActiveInCache(qc, 'u-1')).toBe(true);
  });

  it('triggers throttled sync on cold launch and again on foreground resume from background', async () => {
    const qc = new QueryClient();
    useGoogleTasksMobileIntegration({
      token: 'tok-123',
      isLoading: false,
      user: { userId: 'u-1' },
      activeListId: 'l-1',
      queryClient: qc,
      showToast: () => {},
    });

    const syncCalls = () =>
      mocks.mockCallMobileApi.mock.calls.filter(
        ([ep]) => ep.path === API_ENDPOINTS.googleTasks.sync().path,
      );

    await vi.waitFor(() => {
      expect(syncCalls()).toHaveLength(1);
      expect(isGoogleTasksActiveInCache(qc, 'u-1')).toBe(true);
    });
    expect(syncCalls()[0][1]).toEqual({ force: false });

    // Duplicate active event without leaving foreground should NOT trigger another pull.
    mocks.emitAppState('active');
    await new Promise((r) => setTimeout(r, 10));
    expect(syncCalls()).toHaveLength(1);

    // Transition background -> active triggers another non-blocking throttled pull.
    mocks.emitAppState('background');
    mocks.emitAppState('active');
    await vi.waitFor(() => {
      expect(syncCalls()).toHaveLength(2);
    });
    expect(syncCalls()[1][1]).toEqual({ force: false });

    mocks.resetHooks();
    expect(mocks.appStateListeners.size).toBe(0);
  });

  it('notifies and unsubscribes Google Tasks change listeners cleanly', () => {
    const onChanged = vi.fn();
    const unsubscribe = subscribeGoogleTasksChanged(onChanged);

    notifyGoogleTasksChanged();
    expect(onChanged).toHaveBeenCalledTimes(1);

    unsubscribe();
    notifyGoogleTasksChanged();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });
});
