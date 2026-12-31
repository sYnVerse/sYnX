import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import {
  buildListWidgetSnapshot,
  WIDGET_UNDO_WINDOW_MS,
  type ListWidgetSnapshot,
} from '../shared/widget-snapshot';
import type { TodoItem, TodoList } from '../shared';

const mocks = vi.hoisted(() => {
  const widgetSnapshots = new Map<string, Record<string, unknown>>();
  const interactionListeners = new Set<
    (event: { source: string; target: string; timestamp: number }) => void
  >();
  const appStateListeners = new Set<(nextState: string) => void>();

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

  const reactNative = {
    AppState: {
      currentState: 'active',
      addEventListener: vi.fn((_type: string, cb: (state: string) => void) => {
        appStateListeners.add(cb);
        return {
          remove: () => {
            appStateListeners.delete(cb);
          },
        };
      }),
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
    addUserInteractionListener: vi.fn(
      (cb: (event: { source: string; target: string; timestamp: number }) => void) => {
        interactionListeners.add(cb);
        return {
          remove: () => {
            interactionListeners.delete(cb);
          },
        };
      },
    ),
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
    padding: (start: number, top: number, end: number, bottom: number) => ({
      $type: 'padding',
      start,
      top,
      end,
      bottom,
    }),
    paddingAll: (all: number) => ({ $type: 'paddingAll', all }),
    fillMaxSize: () => ({ $type: 'fillMaxSize' }),
    fillMaxWidth: () => ({ $type: 'fillMaxWidth' }),
    size: (width: number, height: number) => ({ $type: 'size', width, height }),
    width: (width: number) => ({ $type: 'width', width }),
    background: (color: string) => ({ $type: 'background', color }),
    cornerRadius: (radius: number) => ({ $type: 'cornerRadius', radius }),
    openURL: (url: string) => ({ $type: 'openURL', url }),
  };

  const apiClient = {
    post: vi.fn(),
    get: vi.fn(),
    delete: vi.fn(),
  };

  return {
    widgetSnapshots,
    interactionListeners,
    appStateListeners,
    reactNative,
    expoWidgets,
    jetpackCompose,
    modifiers,
    apiClient,
    notifyOpenSubtasksForTask: vi.fn(async () => undefined),
    getLastActiveListId: vi.fn<() => Promise<string | null>>(async () => 'list-pinned'),
    setLastActiveListId: vi.fn<(listId: string | null) => Promise<void>>(async () => undefined),
    getPinnedWidgetConfig: vi.fn<
      (userId?: string) => Promise<{ mode: 'list' | 'reminders'; listId: string } | null>
    >(async () => ({ mode: 'list', listId: 'list-pinned' })),
    setPinnedWidgetConfig: vi.fn<
      (
        config: { mode: 'list' | 'reminders'; listId: string } | null,
        userId?: string,
      ) => Promise<void>
    >(async () => undefined),
    getPinnedWidgetConfigState: vi.fn<
      (
        userId?: string,
      ) => Promise<
        | { status: 'pinned'; config: { mode: 'list' | 'reminders'; listId: string } }
        | { status: 'unpinned' }
        | { status: 'missing' }
        | { status: 'error' }
      >
    >(async () => ({
      status: 'pinned',
      config: { mode: 'list', listId: 'list-pinned' },
    })),
    getWidgetSelectionsState: vi.fn(async () => ({
      status: 'ok' as const,
      selections: {
        PinnedListWidget: {
          selectedMode: 'list' as const,
          selectedListId: 'list-pinned',
          selectedChangedAt: 100,
        },
      },
    })),
    setWidgetSelection: vi.fn(async () => undefined),
    getDefaultWidgetSelection: (widgetName: string) =>
      widgetName === 'PinnedListWidget'
        ? { selectedMode: 'up-next' as const, selectedChangedAt: 0 }
        : { selectedMode: 'auto' as const, selectedChangedAt: 0 },
    getAccessToken: vi.fn<() => Promise<string | null>>(async () => 'mock-token'),
  };
});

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
  secureSessionStore: { getAccessToken: mocks.getAccessToken },
  getActiveAccountId: vi.fn().mockResolvedValue('user-1'),
  readMobileAccountStore: vi.fn(async () => ({ activeUserId: null, accounts: [] })),
  resolveAccountRequestAuth: vi.fn(async () => ({ isNonActiveAccount: false })),
  executeWithAccountAuth: vi.fn(async (_auth: unknown, fn: (cfg?: unknown) => Promise<unknown>) =>
    fn(undefined),
  ),
}));
vi.mock('../mobile/src/services/calendar', () => ({
  reconcileTasksWithNativeCalendar: vi.fn(async () => 0),
}));
vi.mock('../mobile/src/services/listNames', () => ({
  getCachedListName: vi.fn(() => 'Pinned'),
}));
vi.mock('../mobile/src/services/taskSortPreferences', () => ({
  getTaskSortPreferences: vi.fn(() => ({ appDefault: 'created', overrides: {} })),
  loadTaskSortPreferences: vi.fn(async () => undefined),
  subscribeTaskSortPreferences: vi.fn(() => () => undefined),
}));
vi.mock('../mobile/src/services/widgetPreferences', () => ({
  getLastActiveListId: mocks.getLastActiveListId,
  setLastActiveListId: mocks.setLastActiveListId,
  getPinnedWidgetConfig: mocks.getPinnedWidgetConfig,
  setPinnedWidgetConfig: mocks.setPinnedWidgetConfig,
  getPinnedWidgetConfigState: mocks.getPinnedWidgetConfigState,
  getWidgetSelectionsState: mocks.getWidgetSelectionsState,
  setWidgetSelection: mocks.setWidgetSelection,
  getDefaultWidgetSelection: mocks.getDefaultWidgetSelection,
  getAgendaIncludeSharedLists: vi.fn(async () => true),
}));
vi.mock('../mobile/src/services/subtaskPromptNotification', () => ({
  notifyOpenSubtasksForTask: mocks.notifyOpenSubtasksForTask,
}));

import pinnedListWidgetHandle, { PinnedListWidget } from '../mobile/src/widgets/PinnedListWidget';
import currentListWidgetHandle from '../mobile/src/widgets/CurrentListWidget';
import agendaWidgetHandle, { initialAgendaSnapshot } from '../mobile/src/widgets/AgendaWidget';
import {
  drainAndReplayPendingWidgetOps,
  startWidgetSyncService,
  syncAllWidgets,
  syncPinnedList,
} from '../mobile/src/services/widgetSync';

interface WidgetElementNode {
  type: unknown;
  props: Record<string, unknown> & {
    target?: string;
    onButtonPressed?: () => Record<string, unknown> | undefined;
    children?: unknown;
  };
}

function isWidgetElementNode(node: unknown): node is WidgetElementNode {
  return typeof node === 'object' && node !== null && 'type' in node && 'props' in node;
}

function isRenderFn(value: unknown): value is (props: Record<string, unknown>) => unknown {
  return typeof value === 'function';
}

function normalizeWidgetTree(node: unknown): unknown {
  while (isWidgetElementNode(node) && isRenderFn(node.type)) {
    node = node.type(node.props);
  }
  if (Array.isArray(node)) {
    return node.flat(Infinity).map((c) => normalizeWidgetTree(c));
  }
  if (isWidgetElementNode(node)) {
    const props = { ...node.props };
    if ('children' in props) {
      props.children = normalizeWidgetTree(props.children);
    }
    return { ...node, props };
  }
  return node;
}

function findButtonByTarget(node: unknown, target: string): WidgetElementNode | null {
  if (!node) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findButtonByTarget(item, target);
      if (hit) return hit;
    }
    return null;
  }
  if (isWidgetElementNode(node)) {
    if (node.type === 'Button' && node.props.target === target) return node;
    if ('children' in node.props) return findButtonByTarget(node.props.children, target);
  }
  return null;
}

function isListWidgetSnapshot(value: unknown): value is ListWidgetSnapshot {
  return typeof value === 'object' && value !== null && 'listId' in value && 'tasks' in value;
}

function getPinnedSnapshot(): ListWidgetSnapshot {
  const snap = mocks.widgetSnapshots.get('PinnedListWidget');
  if (!isListWidgetSnapshot(snap)) {
    throw new Error('Expected PinnedListWidget snapshot');
  }
  return snap;
}

function simulateNativeWidgetTap(target: string, at: number): void {
  const prevSnap = getPinnedSnapshot();
  const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(at);
  try {
    const tree = normalizeWidgetTree(
      PinnedListWidget(prevSnap, { colorScheme: 'dark', width: 320, height: 220 }),
    );
    const btn = findButtonByTarget(tree, target);
    expect(btn).not.toBeNull();
    const updated = btn?.props.onButtonPressed?.();
    if (updated) {
      pinnedListWidgetHandle.updateSnapshot({
        ...prevSnap,
        ...updated,
      });
    }
  } finally {
    nowSpy.mockRestore();
  }
}

function createFakeQueryClient(initialList: TodoList, initialTodos: TodoItem[]) {
  const qc = new QueryClient();
  qc.setQueryData(['lists', 'all'], [initialList]);
  qc.setQueryData(['list_meta', initialList.id], initialList);
  qc.setQueryData(['todos', initialList.id], initialTodos);
  const data = {
    get: (key: string) => {
      const parsed: unknown = JSON.parse(key);
      return Array.isArray(parsed) ? qc.getQueryData(parsed) : undefined;
    },
  };
  return { qc, data };
}

const sampleList: TodoList = {
  id: 'list-pinned',
  name: 'Errands',
  ownerId: 'u-1',
  createdAt: 1000,
  shareMode: 'private',
  isOwner: true,
  canEdit: true,
};

const sampleTodos: TodoItem[] = [
  {
    id: 'p-1',
    listId: 'list-pinned',
    text: 'Buy milk',
    completed: false,
    priority: 'none',
    recurrence: 'none',
    reminderSent: false,
    createdAt: 2000,
  },
  {
    id: 'p-2',
    listId: 'list-pinned',
    text: 'Mail package',
    completed: false,
    priority: 'none',
    recurrence: 'none',
    reminderSent: false,
    createdAt: 1000,
  },
];

describe('mobile widgetSync replay & undo window timing (#254)', () => {
  const baseTime = 1_700_000_000_000;

  beforeEach(() => {
    mocks.widgetSnapshots.clear();
    mocks.interactionListeners.clear();
    mocks.appStateListeners.clear();
    mocks.reactNative.AppState.currentState = 'background';
    vi.clearAllMocks();
    mocks.apiClient.get.mockReset();
    mocks.apiClient.get.mockImplementation(async (url: string) => {
      if (url === '/api/v1/lists') {
        return { data: { lists: [] } };
      }
      return { data: {} };
    });
    mocks.apiClient.post.mockReset();
    mocks.notifyOpenSubtasksForTask.mockReset();
    const initialSnap = buildListWidgetSnapshot(sampleList, sampleTodos, {
      now: baseTime,
      sortMode: 'created',
    });
    pinnedListWidgetHandle.updateSnapshot(initialSnap);
    currentListWidgetHandle.updateSnapshot({
      ...initialSnap,
      listId: '',
      isLoggedIn: false,
      tasks: [],
    });
    agendaWidgetHandle.updateSnapshot(initialAgendaSnapshot);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('clearing handled ops keeps taps made while the replay request is in flight', async () => {
    simulateNativeWidgetTap('complete:p-1', baseTime + 100);

    let resolveFirstPost!: (value: unknown) => void;
    mocks.apiClient.post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirstPost = resolve;
        }),
    );

    const drainPromise = drainAndReplayPendingWidgetOps(undefined, { flushPendingUndo: true });
    try {
      // Wait for async server check + p-1's POST to enter flight.
      await vi.waitFor(() => expect(mocks.apiClient.post).toHaveBeenCalledTimes(1));

      // While p-1 replay is in-flight, user taps p-2 on the widget (>800ms later).
      simulateNativeWidgetTap('complete:p-2', baseTime + 1_100);
    } finally {
      resolveFirstPost?.({
        data: { success: true, todo: { ...sampleTodos[0], completed: true } },
      });
      await drainPromise;
    }

    const after = getPinnedSnapshot();
    // p-1 was handled and cleared; p-2 was tapped during replay and stays queued for retry!
    expect(after.pendingOps.map((o) => o.todoId)).toEqual(['p-2']);
    expect(after.tasks.find((t) => t.id === 'p-2')).toMatchObject({
      id: 'p-2',
      completed: true,
      pendingCompletedAt: baseTime + 1_100,
    });
  });

  it('holds home-screen check-offs for the ~5s undo window and reconciles undo to completed:false', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(baseTime);
    const { qc } = createFakeQueryClient(sampleList, sampleTodos);
    mocks.apiClient.post.mockResolvedValue({
      data: { success: true, todo: { ...sampleTodos[0], completed: false } },
    });

    const stop = startWidgetSyncService(qc);
    try {
      // Launch drain resolves immediately since queue starts empty.
      await vi.advanceTimersByTimeAsync(10);
      mocks.apiClient.post.mockClear();

      // Re-seed snapshot (as startWidgetSyncService wrote it) and tap p-1 on the home screen.
      simulateNativeWidgetTap('complete:p-1', baseTime + 500);
      for (const listener of mocks.interactionListeners) {
        listener({ source: 'PinnedListWidget', target: 'complete:p-1', timestamp: baseTime + 500 });
      }
      await vi.advanceTimersByTimeAsync(2_000);
      expect(mocks.apiClient.post).not.toHaveBeenCalled();

      // Tap Undo inside the 5-second window.
      simulateNativeWidgetTap('undo:p-1', baseTime + 2_500);
      for (const listener of mocks.interactionListeners) {
        listener({ source: 'PinnedListWidget', target: 'undo:p-1', timestamp: baseTime + 2_500 });
      }
      await vi.advanceTimersByTimeAsync(50);

      expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);
      expect(mocks.apiClient.post).toHaveBeenCalledWith(
        '/api/v1/todos/p-1/completed',
        expect.objectContaining({ completed: false, source: 'widget' }),
      );
    } finally {
      stop();
    }
  });

  it('flushes pending check-offs immediately when opening the app instead of waiting 5s', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(baseTime);
    const { qc } = createFakeQueryClient(sampleList, sampleTodos);
    mocks.apiClient.post.mockResolvedValue({
      data: { success: true, todo: { ...sampleTodos[0], completed: true } },
    });

    const stop = startWidgetSyncService(qc);
    try {
      await vi.advanceTimersByTimeAsync(10);
      mocks.apiClient.post.mockClear();

      simulateNativeWidgetTap('complete:p-1', baseTime + 500);
      for (const listener of mocks.interactionListeners) {
        listener({ source: 'PinnedListWidget', target: 'complete:p-1', timestamp: baseTime + 500 });
      }
      await vi.advanceTimersByTimeAsync(1_000);
      expect(mocks.apiClient.post).not.toHaveBeenCalled();

      // User opens the app before 5 seconds elapse.
      mocks.reactNative.AppState.currentState = 'active';
      for (const cb of mocks.appStateListeners) {
        cb('active');
      }
      await vi.advanceTimersByTimeAsync(50);

      expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);
      expect(mocks.apiClient.post).toHaveBeenCalledWith(
        '/api/v1/todos/p-1/completed',
        expect.objectContaining({
          completed: true,
          completedAt: baseTime + 500,
          source: 'widget',
        }),
      );

      // Pinned widget now has p-1 flushed without waiting the remaining ~9s.
      const finalSnap = getPinnedSnapshot();
      expect(finalSnap.pendingOps).toEqual([]);
      expect(finalSnap.tasks.map((t) => t.id)).toEqual(['p-2']);
    } finally {
      stop();
    }
  });

  it('auto-drains pending check-offs once the 5s undo window timer elapses', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(baseTime);
    const { qc } = createFakeQueryClient(sampleList, sampleTodos);
    mocks.apiClient.post.mockResolvedValue({
      data: { success: true, todo: { ...sampleTodos[0], completed: true } },
    });

    const stop = startWidgetSyncService(qc);
    try {
      await vi.advanceTimersByTimeAsync(10);
      mocks.apiClient.post.mockClear();

      simulateNativeWidgetTap('complete:p-1', baseTime + 100);
      for (const listener of mocks.interactionListeners) {
        listener({ source: 'PinnedListWidget', target: 'complete:p-1', timestamp: baseTime + 100 });
      }

      await vi.advanceTimersByTimeAsync(WIDGET_UNDO_WINDOW_MS - 100);
      expect(mocks.apiClient.post).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(150);
      expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);
      const finalSnap = getPinnedSnapshot();
      expect(finalSnap.tasks.map((t) => t.id)).toEqual(['p-2']);
    } finally {
      stop();
    }
  });

  it('ignores toggle-picker without cancelling undo timer and immediately syncs select-list:/cycle-list:', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(baseTime);
    const { qc } = createFakeQueryClient(sampleList, sampleTodos);
    mocks.apiClient.post.mockResolvedValue({
      data: { success: true, todo: { ...sampleTodos[0], completed: true } },
    });

    const stop = startWidgetSyncService(qc);
    try {
      await vi.advanceTimersByTimeAsync(10);
      mocks.apiClient.post.mockClear();
      mocks.setWidgetSelection.mockClear();

      // Queue a complete tap with 5s undo window.
      simulateNativeWidgetTap('complete:p-1', baseTime + 100);
      for (const listener of mocks.interactionListeners) {
        listener({ source: 'PinnedListWidget', target: 'complete:p-1', timestamp: baseTime + 100 });
      }

      // Opening/closing the picker at +2s must neither flush nor reset the undo timer.
      await vi.advanceTimersByTimeAsync(2_000);
      for (const listener of mocks.interactionListeners) {
        listener({
          source: 'PinnedListWidget',
          target: 'toggle-picker',
          timestamp: baseTime + 2_100,
        });
      }
      expect(mocks.apiClient.post).not.toHaveBeenCalled();

      // Switching list triggers immediate syncAllWidgets (persists selectedChangedAt) without waiting 5s.
      pinnedListWidgetHandle.updateSnapshot({
        ...getPinnedSnapshot(),
        selectedMode: 'up-next',
        selectedListId: '',
        selectedChangedAt: baseTime + 2_500,
      });
      for (const listener of mocks.interactionListeners) {
        listener({
          source: 'PinnedListWidget',
          target: 'select-list:up-next',
          timestamp: baseTime + 2_500,
        });
      }
      await vi.advanceTimersByTimeAsync(20);
      expect(mocks.setWidgetSelection).toHaveBeenCalledWith(
        'PinnedListWidget',
        { selectedMode: 'up-next', selectedChangedAt: baseTime + 2_500 },
        'user-1',
      );
      // The pending complete tap is STILL waiting for its original 5s timer.
      expect(mocks.apiClient.post).not.toHaveBeenCalled();

      // Original 5s timer fires at +5s (only ~3s left after +2s).
      await vi.advanceTimersByTimeAsync(3_050);
      expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });

  it('adopts a newer home-screen widget selection via selectedChangedAt and switches to Up Next when selected', async () => {
    const { qc } = createFakeQueryClient(sampleList, sampleTodos);
    pinnedListWidgetHandle.updateSnapshot({
      ...buildListWidgetSnapshot(sampleList, sampleTodos, { now: baseTime }),
      selectedMode: 'up-next',
      selectedListId: '',
      selectedChangedAt: 500,
    });

    await syncAllWidgets(qc);
    expect(mocks.setWidgetSelection).toHaveBeenCalledWith(
      'PinnedListWidget',
      { selectedMode: 'up-next', selectedChangedAt: 500 },
      'user-1',
    );
    expect(getPinnedSnapshot().selectedMode).toBe('up-next');
    expect(getPinnedSnapshot().isLoggedIn).toBe(true);

    mocks.getAccessToken.mockResolvedValueOnce(null);
    await syncAllWidgets(qc);
    expect(getPinnedSnapshot().listId).toBe('');
    expect(getPinnedSnapshot().isLoggedIn).toBe(false);
  });

  it('checks the server before replaying widget check-off and restores the row open when open subtasks exist (#285)', async () => {
    const { qc } = createFakeQueryClient(sampleList, sampleTodos);
    pinnedListWidgetHandle.updateSnapshot(
      buildListWidgetSnapshot(sampleList, sampleTodos, { now: baseTime }),
    );
    simulateNativeWidgetTap('complete:p-1', baseTime + 100);

    mocks.apiClient.get.mockResolvedValueOnce({
      data: {
        todos: [
          sampleTodos[0],
          {
            id: 'sub-new',
            listId: 'list-pinned',
            parentId: 'p-1',
            text: 'Subtask added elsewhere',
            completed: false,
            priority: 'none',
            recurrence: 'none',
            reminderSent: false,
            createdAt: baseTime,
          },
          sampleTodos[1],
        ],
      },
    });
    mocks.notifyOpenSubtasksForTask.mockClear();

    await drainAndReplayPendingWidgetOps(qc, { flushPendingUndo: true, now: baseTime + 200 });

    expect(mocks.apiClient.get).toHaveBeenCalledWith(
      '/api/v1/todos?listId=list-pinned',
      expect.any(Object),
    );
    expect(mocks.apiClient.post).not.toHaveBeenCalled();
    expect(mocks.notifyOpenSubtasksForTask).toHaveBeenCalledWith({
      todoId: 'p-1',
      listId: 'list-pinned',
      taskText: 'Buy milk',
      openCount: 1,
    });
    const snapAfter = getPinnedSnapshot();
    expect(snapAfter.pendingOps).toHaveLength(0);
    const restored = snapAfter.tasks.find((t) => t.id === 'p-1');
    expect(restored?.completed).toBe(false);
    expect(restored?.pendingCompletedAt).toBeUndefined();
    expect(restored?.hasOpenSubtasks).toBe(true);
  });

  it('drops queued op and notifies user when widget replay POST returns 409 open_subtasks (#285)', async () => {
    const { qc } = createFakeQueryClient(sampleList, sampleTodos);
    pinnedListWidgetHandle.updateSnapshot(
      buildListWidgetSnapshot(sampleList, sampleTodos, { now: baseTime }),
    );
    simulateNativeWidgetTap('complete:p-1', baseTime + 100);

    mocks.apiClient.get.mockRejectedValueOnce(new Error('Temporary GET glitch'));
    mocks.apiClient.post.mockRejectedValueOnce({
      response: {
        status: 409,
        data: { code: 'open_subtasks', openSubtaskCount: 2 },
      },
    });
    mocks.notifyOpenSubtasksForTask.mockClear();

    await drainAndReplayPendingWidgetOps(qc, {
      flushPendingUndo: true,
      now: baseTime + WIDGET_UNDO_WINDOW_MS + 1,
    });

    expect(mocks.apiClient.post).toHaveBeenCalledTimes(1);
    expect(mocks.notifyOpenSubtasksForTask).toHaveBeenCalledWith({
      todoId: 'p-1',
      listId: 'list-pinned',
      taskText: 'Buy milk',
      openCount: 2,
    });
    const snapAfter = getPinnedSnapshot();
    expect(snapAfter.pendingOps).toHaveLength(0);
    expect(snapAfter.tasks.find((t) => t.id === 'p-1')?.completed).toBe(false);
  });

  it('does not unpin or clear widget on 403 requiresAuth: true, while unpinning on 403 requiresAuth: false and 404 (#355)', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const initialSnap = buildListWidgetSnapshot(sampleList, sampleTodos, {
      now: baseTime,
      sortMode: 'created',
    });

    try {
      // 403 with requiresAuth: true -> transient auth failure; preserve pinned config and snapshot
      mocks.apiClient.get.mockRejectedValueOnce({
        response: { status: 403, data: { code: 'PRIVATE_LIST', requiresAuth: true } },
      });
      await syncPinnedList('list-pinned');
      expect(mocks.setPinnedWidgetConfig).not.toHaveBeenCalled();
      expect(getPinnedSnapshot().listId).toBe('list-pinned');

      // syncAllWidgets with 403 requiresAuth: true on both active and pinned list preserves config & lastActiveListId
      mocks.apiClient.get.mockRejectedValue({
        response: { status: 403, data: { code: 'PRIVATE_LIST', requiresAuth: true } },
      });
      await syncAllWidgets();
      expect(mocks.setPinnedWidgetConfig).not.toHaveBeenCalled();
      expect(mocks.setLastActiveListId).not.toHaveBeenCalled();
      expect(getPinnedSnapshot().listId).toBe('list-pinned');

      // 403 with requiresAuth: false -> genuine access revocation; unpins and clears widget
      mocks.apiClient.get.mockRejectedValueOnce({
        response: { status: 403, data: { code: 'PRIVATE_LIST', requiresAuth: false } },
      });
      await syncPinnedList('list-pinned');
      expect(mocks.setPinnedWidgetConfig).toHaveBeenCalledWith(null, 'user-1');
      expect(getPinnedSnapshot().listId).toBe('');

      // Restore snapshot, then 404 -> deleted list; unpins and clears widget
      mocks.setPinnedWidgetConfig.mockClear();
      pinnedListWidgetHandle.updateSnapshot(initialSnap);
      mocks.apiClient.get.mockRejectedValueOnce({
        response: { status: 404 },
      });
      await syncPinnedList('list-pinned');
      expect(mocks.setPinnedWidgetConfig).toHaveBeenCalledWith(null, 'user-1');
      expect(getPinnedSnapshot().listId).toBe('');
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('leaves pinnedListWidget untouched when getPinnedWidgetConfigState returns error (#355)', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.apiClient.get.mockRejectedValue(new Error('Offline'));
    const updateSnapshotSpy = vi.spyOn(pinnedListWidgetHandle, 'updateSnapshot');
    updateSnapshotSpy.mockClear();

    try {
      mocks.getPinnedWidgetConfigState.mockResolvedValueOnce({ status: 'error' });
      await syncAllWidgets();
      expect(updateSnapshotSpy).not.toHaveBeenCalled();
      expect(mocks.setPinnedWidgetConfig).not.toHaveBeenCalled();
      expect(getPinnedSnapshot().listId).toBe('list-pinned');
    } finally {
      warnSpy.mockRestore();
    }
  });
});
