import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import {
  PINNED_WIDGET_UNPINNED_SENTINEL,
  STORAGE_KEY_LAST_ACTIVE_LIST_ID,
  STORAGE_KEY_PINNED_WIDGET_CONFIG,
} from '../mobile/src/services/widgetPreferences';

const mocks = vi.hoisted(() => {
  Object.defineProperty(globalThis, '__DEV__', {
    value: false,
    writable: true,
    configurable: true,
  });
  const asyncMap = new Map<string, string>();
  const widgetSnapshots = new Map<string, Record<string, unknown>>();

  const makePrimitive =
    (type: string) => (props: Record<string, unknown> & { children?: ReactNode }) => ({
      type,
      props,
    });

  const Button = (
    props: Record<string, unknown> & {
      onClick?: () => unknown;
      target?: string;
      children?: ReactNode;
    },
  ) => {
    const { onClick, ...rest } = props;
    return {
      type: 'Button',
      props: {
        ...rest,
        onButtonPressed: onClick ? () => onClick() : undefined,
      },
    };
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
      multiRemove: vi.fn(async (keys: string[]) => {
        for (const k of keys) asyncMap.delete(k);
      }),
    },
  };

  const reactNative = {
    AppState: {
      currentState: 'active',
      addEventListener: vi.fn(() => ({ remove: vi.fn() })),
    },
    Platform: { OS: 'android' },
  };

  const expoWidgets = {
    createWidget: vi.fn(
      (name: string, _layout: unknown, initialProps?: Record<string, unknown>) => {
        if (initialProps && !widgetSnapshots.has(name)) {
          widgetSnapshots.set(name, { ...initialProps });
        }
        return {
          reload: vi.fn(),
          updateTimeline: vi.fn(),
          updateSnapshot: vi.fn((props: Record<string, unknown>) => {
            widgetSnapshots.set(name, props);
          }),
          getSnapshot: vi.fn(() => widgetSnapshots.get(name) ?? null),
        };
      },
    ),
    addUserInteractionListener: vi.fn(() => ({ remove: vi.fn() })),
  };

  const jetpackCompose = {
    Box: makePrimitive('Box'),
    Row: makePrimitive('Row'),
    Column: makePrimitive('Column'),
    Text: makePrimitive('Text'),
    Button,
    LazyColumn: makePrimitive('LazyColumn'),
    Image: makePrimitive('Image'),
    LinearProgressIndicator: makePrimitive('LinearProgressIndicator'),
  };

  const modifiers = {
    padding: () => ({}),
    paddingAll: () => ({}),
    fillMaxSize: () => ({}),
    fillMaxWidth: () => ({}),
    size: () => ({}),
    width: () => ({}),
    background: () => ({}),
    cornerRadius: () => ({}),
    openURL: (url: string) => ({ $type: 'openURL', url }),
  };

  const apiClient = {
    get: vi.fn(),
    post: vi.fn(),
    delete: vi.fn(),
  };
  const activeUserId = { value: 'user-a' };

  return {
    asyncMap,
    widgetSnapshots,
    asyncStorage,
    reactNative,
    expoWidgets,
    jetpackCompose,
    modifiers,
    apiClient,
    activeUserId,
    getAccessToken: vi.fn<() => Promise<string | null>>(async () => 'tok-active'),
  };
});

vi.mock('@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('../node_modules/@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native', () => mocks.reactNative);
vi.mock('expo-widgets', () => mocks.expoWidgets);
vi.mock('../node_modules/expo-widgets', () => mocks.expoWidgets);
vi.mock('@expo/ui/jetpack-compose', () => mocks.jetpackCompose);
vi.mock('../node_modules/@expo/ui/jetpack-compose', () => mocks.jetpackCompose);
vi.mock('../node_modules/@expo/ui/build/jetpack-compose/index.js', () => mocks.jetpackCompose);
vi.mock('@expo/ui/jetpack-compose/modifiers', () => mocks.modifiers);
vi.mock('../node_modules/@expo/ui/jetpack-compose/modifiers', () => mocks.modifiers);
vi.mock('../node_modules/@expo/ui/build/jetpack-compose/modifiers/index.js', () => mocks.modifiers);
vi.mock('../mobile/src/api/client', () => ({
  apiClient: mocks.apiClient,
  getActiveAccountId: vi.fn(async () => mocks.activeUserId.value),
  secureSessionStore: { getAccessToken: mocks.getAccessToken },
}));
vi.mock('../mobile/src/services/taskSortPreferences', () => ({
  getTaskSortPreferences: vi.fn(() => ({ appDefault: 'created', overrides: {} })),
  loadTaskSortPreferences: vi.fn(async () => undefined),
  subscribeTaskSortPreferences: vi.fn(() => () => undefined),
}));
vi.mock('../mobile/src/services/offlineOutbox', () => ({
  reconcileOutboxOutcomes: vi.fn(async () => {}),
  replayOutboxOp: vi.fn(async (op: unknown) => ({ op, status: 'applied' })),
}));

import currentListWidgetHandle, {
  initialSnapshot as initialCurrentListSnapshot,
} from '../mobile/src/widgets/CurrentListWidget';
import pinnedListWidgetHandle, {
  initialSnapshot as initialPinnedListSnapshot,
} from '../mobile/src/widgets/PinnedListWidget';
import listProgressWidgetHandle, {
  initialProgressSnapshot as initialListProgressSnapshot,
} from '../mobile/src/widgets/ListProgressWidget';
import { syncAllWidgets } from '../mobile/src/services/widgetSync';

describe('Stage 3B Mobile: widgetSync 404/403 purge vs transient error preservation', () => {
  beforeEach(() => {
    mocks.asyncMap.clear();
    mocks.activeUserId.value = 'user-a';
    vi.clearAllMocks();
    currentListWidgetHandle.updateSnapshot({
      ...initialCurrentListSnapshot,
      listId: 'list-gone',
      listName: 'Gone',
      tasks: [
        {
          id: 't1',
          text: 'Task 1',
          completed: false,
          priority: 'none',
          isDueToday: false,
          isOverdue: false,
        },
      ],
    });
    pinnedListWidgetHandle.updateSnapshot({
      ...initialPinnedListSnapshot,
      listId: 'list-pinned-gone',
      listName: 'Pinned Gone',
      tasks: [
        {
          id: 't2',
          text: 'Task 2',
          completed: false,
          priority: 'none',
          isDueToday: false,
          isOverdue: false,
        },
      ],
    });
    listProgressWidgetHandle.updateSnapshot({
      ...initialListProgressSnapshot,
      listId: 'list-gone',
      listName: 'Gone',
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('clears pinned config and active list snapshots when list endpoints return 404 or 403', async () => {
    mocks.asyncMap.set(STORAGE_KEY_LAST_ACTIVE_LIST_ID, 'list-gone');
    mocks.asyncMap.set(
      STORAGE_KEY_PINNED_WIDGET_CONFIG,
      JSON.stringify({ mode: 'list', listId: 'list-pinned-gone' }),
    );

    mocks.apiClient.get.mockImplementation(async (url: string) => {
      if (url === '/api/v1/lists/list-gone') {
        throw { response: { status: 404 } };
      }
      if (url === '/api/v1/lists/list-pinned-gone') {
        throw { response: { status: 403 } };
      }
      if (url === '/api/v1/lists') {
        return { data: { lists: [] } };
      }
      return { data: { todos: [] } };
    });

    await syncAllWidgets();

    expect(mocks.asyncMap.get(STORAGE_KEY_LAST_ACTIVE_LIST_ID)).toBeUndefined();
    expect(mocks.asyncMap.get(`${STORAGE_KEY_PINNED_WIDGET_CONFIG}:user-a`)).toBe(
      PINNED_WIDGET_UNPINNED_SENTINEL,
    );
    expect(mocks.asyncMap.has(STORAGE_KEY_PINNED_WIDGET_CONFIG)).toBe(false);
    expect(currentListWidgetHandle.getSnapshot()?.listId).toBe('');
    expect(pinnedListWidgetHandle.getSnapshot()?.listId).toBe('');
    expect(listProgressWidgetHandle.getSnapshot()?.listId).toBe('');
  });

  it('falls back active list widgets to another active list on 404/403 when one exists', async () => {
    mocks.asyncMap.set(STORAGE_KEY_LAST_ACTIVE_LIST_ID, 'list-gone');
    mocks.asyncMap.set(STORAGE_KEY_PINNED_WIDGET_CONFIG, PINNED_WIDGET_UNPINNED_SENTINEL);

    mocks.apiClient.get.mockImplementation(async (url: string) => {
      if (url === '/api/v1/lists/list-gone') {
        throw { response: { status: 404 } };
      }
      if (url === '/api/v1/lists') {
        return {
          data: {
            lists: [
              {
                id: 'list-fallback',
                name: 'Inbox',
                ownerId: 'u1',
                shareMode: 'private',
                createdAt: 1,
              },
            ],
          },
        };
      }
      if (url === '/api/v1/todos?listId=list-fallback') {
        return {
          data: {
            todos: [
              {
                id: 't-fb',
                listId: 'list-fallback',
                text: 'Survive',
                completed: false,
                priority: 'none',
                createdAt: 1,
              },
            ],
          },
        };
      }
      return { data: { todos: [] } };
    });

    await syncAllWidgets();

    expect(mocks.asyncMap.get(STORAGE_KEY_LAST_ACTIVE_LIST_ID)).toBe('list-fallback');
    expect(currentListWidgetHandle.getSnapshot()?.listId).toBe('list-fallback');
    expect(listProgressWidgetHandle.getSnapshot()?.listId).toBe('list-fallback');
  });

  it('preserves widget snapshots and preferences on transient 500 or network errors', async () => {
    mocks.asyncMap.set(STORAGE_KEY_LAST_ACTIVE_LIST_ID, 'list-gone');
    const pinnedRaw = JSON.stringify({ mode: 'list', listId: 'list-pinned-gone' });
    mocks.asyncMap.set(STORAGE_KEY_PINNED_WIDGET_CONFIG, pinnedRaw);

    mocks.apiClient.get.mockRejectedValue({ response: { status: 500 } });

    await syncAllWidgets();

    expect(mocks.asyncMap.get(STORAGE_KEY_LAST_ACTIVE_LIST_ID)).toBe('list-gone');
    expect(mocks.asyncMap.get(`${STORAGE_KEY_PINNED_WIDGET_CONFIG}:user-a`)).toBe(pinnedRaw);
    expect(currentListWidgetHandle.getSnapshot()?.listId).toBe('list-gone');
    expect(pinnedListWidgetHandle.getSnapshot()?.listId).toBe('list-pinned-gone');
  });

  it("does not purge an auth-expired 403 or another account's pin", async () => {
    const keyA = `${STORAGE_KEY_PINNED_WIDGET_CONFIG}:user-a`;
    const keyB = `${STORAGE_KEY_PINNED_WIDGET_CONFIG}:user-b`;
    const pinA = JSON.stringify({ mode: 'list', listId: 'needs-auth' });
    const pinB = JSON.stringify({ mode: 'list', listId: 'other-account' });
    mocks.asyncMap.set(keyA, pinA);
    mocks.asyncMap.set(keyB, pinB);
    mocks.apiClient.get.mockRejectedValue({
      response: { status: 403, data: { requiresAuth: true } },
    });

    await syncAllWidgets(undefined, undefined, 'user-a');

    expect(mocks.asyncMap.get(keyA)).toBe(pinA);
    expect(mocks.asyncMap.get(keyB)).toBe(pinB);
  });

  it("purges only the affected account's pin after a genuine 404", async () => {
    const keyA = `${STORAGE_KEY_PINNED_WIDGET_CONFIG}:user-a`;
    const keyB = `${STORAGE_KEY_PINNED_WIDGET_CONFIG}:user-b`;
    const pinA = JSON.stringify({ mode: 'list', listId: 'gone-for-a' });
    const pinB = JSON.stringify({ mode: 'list', listId: 'valid-for-b' });
    mocks.asyncMap.set(keyA, pinA);
    mocks.asyncMap.set(keyB, pinB);
    mocks.apiClient.get.mockImplementation(async (url: string) => {
      if (url === '/api/v1/lists/gone-for-a') throw { response: { status: 404 } };
      return { data: { lists: [] } };
    });

    await syncAllWidgets(undefined, undefined, 'user-a');

    expect(mocks.asyncMap.get(keyA)).toBe(PINNED_WIDGET_UNPINNED_SENTINEL);
    expect(mocks.asyncMap.get(keyB)).toBe(pinB);
  });

  it('preserves snapListId when AsyncStorage is missing unless isAccountSwitch is true', async () => {
    mocks.apiClient.get.mockImplementation(async (url: string) => {
      if (url === '/api/v1/lists/list-pinned-gone') {
        return { data: { id: 'list-pinned-gone', name: 'Pinned Gone' } };
      }
      if (url === '/api/v1/lists') {
        return { data: { lists: [] } };
      }
      return { data: { todos: [] } };
    });

    await syncAllWidgets(undefined, undefined, 'user-a');
    expect(pinnedListWidgetHandle.getSnapshot()?.listId).toBe('list-pinned-gone');

    await syncAllWidgets(undefined, { isAccountSwitch: true }, 'user-b');
    expect(pinnedListWidgetHandle.getSnapshot()?.listId).toBe('');
  });
});
