import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findFirst, collectText } from './helpers/jsxTree';

const mocks = vi.hoisted(() => {
  Object.defineProperty(globalThis, '__DEV__', {
    value: false,
    writable: true,
    configurable: true,
  });
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };

  const isInitializer = <T>(value: T | (() => T)): value is () => T => typeof value === 'function';
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: <T>(initial: T | (() => T)) => [
      isInitializer(initial) ? initial() : initial,
      vi.fn(),
    ],
    useEffect: () => {},
    useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
    useMemo: <T>(fn: () => T) => fn(),
    useRef: <T>(initial: T) => ({ current: initial }),
  };
  react.default = react;

  const storage = new Map<string, string>();
  const retrySync = vi.fn().mockResolvedValue(undefined);
  const hookState = {
    isOnline: true,
    pendingCount: 0,
    hasReplayError: false,
    isDraining: false,
    bannerText: null as string | null,
    retrySync,
  };

  const View = function View() {
    return null;
  };
  const Text = function Text() {
    return null;
  };
  const TouchableOpacity = function TouchableOpacity() {
    return null;
  };
  const ActivityIndicator = function ActivityIndicator() {
    return null;
  };
  const IconMock = function IconMock() {
    return null;
  };

  return {
    jsxRuntime,
    react,
    storage,
    retrySync,
    hookState,
    View,
    Text,
    TouchableOpacity,
    ActivityIndicator,
    IconMock,
  };
});

vi.mock('react', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('react-native', () => ({
  View: mocks.View,
  Text: mocks.Text,
  TouchableOpacity: mocks.TouchableOpacity,
  ActivityIndicator: mocks.ActivityIndicator,
  StyleSheet: { create: <T>(styles: T) => styles },
  Platform: { OS: 'android' },
}));
vi.mock('lucide-react-native', () => ({
  AlertCircle: mocks.IconMock,
  CloudOff: mocks.IconMock,
  RefreshCw: mocks.IconMock,
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => mocks.storage.get(key) ?? null),
    setItem: vi.fn(async (key: string, val: string) => {
      mocks.storage.set(key, val);
    }),
    removeItem: vi.fn(async (key: string) => {
      mocks.storage.delete(key);
    }),
  },
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({}),
}));
vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn().mockResolvedValue(null),
  setItemAsync: vi.fn().mockResolvedValue(undefined),
  deleteItemAsync: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('expo-updates', () => ({}));
vi.mock('expo-application', () => ({}));
vi.mock('expo-constants', () => ({ default: { expoConfig: {} } }));
vi.mock('../mobile/src/services/calendar', () => ({
  reconcileTasksWithNativeCalendar: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../mobile/src/services/listNames', () => ({
  getCachedListName: vi.fn().mockResolvedValue(null),
}));
vi.mock('../mobile/src/services/subtaskPromptNotification', () => ({
  notifyOpenSubtasksForTask: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../mobile/src/services/widgetSync', () => ({
  syncAllWidgets: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../mobile/src/utils/feedback', () => ({
  triggerImpactHaptic: vi.fn(),
}));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      accent: '#6366f1',
      cardBg: '#1e293b',
      cardBorder: '#334155',
      danger: '#ef4444',
      textSecondary: '#cbd5e1',
    },
  }),
}));
vi.mock('../mobile/src/hooks/useOfflineQueueStatus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../mobile/src/hooks/useOfflineQueueStatus')>();
  return {
    ...actual,
    useOfflineQueueStatus: () => mocks.hookState,
  };
});

import {
  drainOfflineOutbox,
  enqueueOfflineOutboxOp,
  getOfflineOutboxStatus,
  hydrateOfflineOutboxStatus,
  subscribeOfflineOutboxStatus,
  writeOfflineOutboxOps,
  type OfflineOutboxStatus,
} from '../mobile/src/services/offlineOutbox';
import { SYNX_OFFLINE_OUTBOX_KEY } from '../shared';
import { formatOfflineQueueBanner } from '../mobile/src/hooks/useOfflineQueueStatus';
import { OfflineQueueBanner } from '../mobile/src/components/OfflineQueueBanner';

describe('mobile offline queue status indicator & manual retry (#399)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mocks.storage.clear();
    await writeOfflineOutboxOps([]);
    mocks.hookState.isOnline = true;
    mocks.hookState.pendingCount = 0;
    mocks.hookState.hasReplayError = false;
    mocks.hookState.isDraining = false;
    mocks.hookState.bannerText = null;
  });

  it('formats banner text across online, offline, draining, and error states', () => {
    expect(
      formatOfflineQueueBanner({
        isOnline: true,
        pendingCount: 0,
        hasReplayError: false,
        isDraining: false,
      }),
    ).toBeNull();

    expect(
      formatOfflineQueueBanner({
        isOnline: false,
        pendingCount: 3,
        hasReplayError: false,
        isDraining: false,
      }),
    ).toBe('Offline · 3 changes waiting to sync');

    expect(
      formatOfflineQueueBanner({
        isOnline: false,
        pendingCount: 1,
        hasReplayError: false,
        isDraining: false,
      }),
    ).toBe('Offline · 1 change waiting to sync');

    expect(
      formatOfflineQueueBanner({
        isOnline: false,
        pendingCount: 0,
        hasReplayError: false,
        isDraining: false,
      }),
    ).toBe('Offline · Changes will sync when reconnected');

    expect(
      formatOfflineQueueBanner({
        isOnline: true,
        pendingCount: 2,
        hasReplayError: true,
        isDraining: false,
      }),
    ).toBe('Sync failed · Tap to retry');

    expect(
      formatOfflineQueueBanner({
        isOnline: true,
        pendingCount: 0,
        hasReplayError: true,
        isDraining: false,
      }),
    ).toBeNull();

    expect(
      formatOfflineQueueBanner({
        isOnline: false,
        pendingCount: 2,
        hasReplayError: true,
        isDraining: false,
      }),
    ).toBe('Offline · 2 changes waiting to sync');

    expect(
      formatOfflineQueueBanner({
        isOnline: true,
        pendingCount: 2,
        hasReplayError: false,
        isDraining: true,
      }),
    ).toBe('Syncing 2 changes...');
  });

  it('hydrates cold-start pendingCount from AsyncStorage so early drain failures set hasReplayError', async () => {
    mocks.storage.set(
      SYNX_OFFLINE_OUTBOX_KEY,
      JSON.stringify([
        {
          opId: 'cold-op-1',
          kind: 'complete',
          todoId: 'todo-cold',
          listId: 'list-1',
          accountUserId: 'user-1',
          at: 1000,
          payload: { completed: true },
        },
      ]),
    );

    const hydrated = await hydrateOfflineOutboxStatus();
    expect(hydrated.pendingCount).toBe(1);
    expect(getOfflineOutboxStatus().pendingCount).toBe(1);

    await drainOfflineOutbox(undefined, {
      replayOp: async () => {
        throw new Error('boom');
      },
    });

    expect(getOfflineOutboxStatus().pendingCount).toBe(1);
    expect(getOfflineOutboxStatus().hasReplayError).toBe(true);
  });

  it('tracks pending count, failed replay state, and clean reconnect drain in offlineOutbox', async () => {
    const snapshots: OfflineOutboxStatus[] = [];
    const unsub = subscribeOfflineOutboxStatus((status) => {
      snapshots.push(status);
    });

    const sampleOp = {
      opId: 'op-1',
      kind: 'complete' as const,
      todoId: 'todo-1',
      listId: 'list-1',
      accountUserId: 'user-1',
      at: 1000,
      payload: { completed: true },
    };
    await enqueueOfflineOutboxOp(sampleOp);
    expect(getOfflineOutboxStatus().pendingCount).toBe(1);
    expect(getOfflineOutboxStatus().hasReplayError).toBe(false);

    // Simulate failed replay on reconnect
    await drainOfflineOutbox(undefined, {
      replayOp: async (op) => ({
        op,
        status: 'retry',
      }),
    });

    expect(getOfflineOutboxStatus().pendingCount).toBe(1);
    expect(getOfflineOutboxStatus().hasReplayError).toBe(true);
    expect(getOfflineOutboxStatus().isDraining).toBe(false);

    // Manual retry succeeds and drains queue cleanly
    await drainOfflineOutbox(undefined, {
      replayOp: async (op) => ({ op, status: 'applied' }),
    });

    expect(getOfflineOutboxStatus()).toEqual({
      pendingCount: 0,
      hasReplayError: false,
      isDraining: false,
    });
    expect(snapshots.length).toBeGreaterThan(0);
    unsub();
  });

  it('renders OfflineQueueBanner only when needed and triggers retrySync on tap', () => {
    expect(OfflineQueueBanner({})).toBeNull();

    mocks.hookState.isOnline = true;
    mocks.hookState.pendingCount = 2;
    mocks.hookState.hasReplayError = true;
    mocks.hookState.bannerText = 'Sync failed · Tap to retry';

    const tree = OfflineQueueBanner({});
    expect(tree).not.toBeNull();
    expect(collectText(tree)).toContain('Sync failed · Tap to retry');
    expect(collectText(tree)).toContain('Retry');

    const btn = findFirst(tree, (node) => node.props.testID === 'offline-queue-banner');
    expect(btn).toBeTruthy();
    const onPress = btn?.props.onPress;
    expect(typeof onPress).toBe('function');
    if (typeof onPress === 'function') {
      onPress();
    }
    expect(mocks.retrySync).toHaveBeenCalledTimes(1);
  });
});
