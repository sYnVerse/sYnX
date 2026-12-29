import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import {
  buildAgendaWidgetSnapshot,
  extractReplayableWidgetOps,
  getLocalEndOfDayMs,
  mergePendingOpsIntoAgendaSnapshot,
  type AgendaWidgetSnapshot,
} from '../shared/widget-snapshot';
import { OPEN_CALENDAR_URL, parseDeepLinkUrl } from '../shared/deep-link';
import type { TodoItem, TodoList } from '../shared';

const mocks = vi.hoisted(() => {
  const storage = new Map<string, string>();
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

  const asyncStorage = {
    getItem: vi.fn(async (key: string) => storage.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      storage.set(key, value);
    }),
    removeItem: vi.fn(async (key: string) => {
      storage.delete(key);
    }),
    getAllKeys: vi.fn(async () => Array.from(storage.keys())),
    multiRemove: vi.fn(async (keys: string[]) => {
      for (const k of keys) storage.delete(k);
    }),
  };

  const reactNative = {
    AppState: {
      currentState: 'active',
      addEventListener: vi.fn((_type: string, cb: (state: string) => void) => {
        appStateListeners.add(cb);
        return { remove: () => appStateListeners.delete(cb) };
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
        return { remove: () => interactionListeners.delete(cb) };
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
    post: vi.fn(async () => ({ data: { todo: { id: 't-1', completed: true } } })),
    get: vi.fn(),
    delete: vi.fn(),
  };

  const accessToken = { value: 'token-user-1' as string | null };
  const activeAccountId = { value: 'user-1' as string | null };

  return {
    storage,
    widgetSnapshots,
    asyncStorage,
    reactNative,
    expoWidgets,
    jetpackCompose,
    modifiers,
    apiClient,
    accessToken,
    activeAccountId,
  };
});

vi.mock('@react-native-async-storage/async-storage', () => ({ default: mocks.asyncStorage }));
vi.mock('react-native', () => mocks.reactNative);
vi.mock('expo-widgets', () => mocks.expoWidgets);
vi.mock('@expo/ui/jetpack-compose', () => mocks.jetpackCompose);
vi.mock('@expo/ui/jetpack-compose/modifiers', () => mocks.modifiers);

vi.mock('../mobile/src/api/client', () => ({
  apiClient: mocks.apiClient,
  getActiveAccountId: vi.fn(async () => mocks.activeAccountId.value),
  secureSessionStore: {
    getAccessToken: vi.fn(async () => mocks.accessToken.value),
    clearSessionTokens: vi.fn(async () => {
      mocks.accessToken.value = null;
    }),
  },
  revokeMobileSession: vi.fn(async () => {}),
  readMobileAccountStore: vi.fn(async () => ({
    activeUserId: mocks.activeAccountId.value,
    accounts: [],
  })),
  resolveAccountRequestAuth: vi.fn(async () => ({ isNonActiveAccount: false })),
  executeWithAccountAuth: vi.fn(async (_auth: unknown, fn: (cfg?: unknown) => Promise<unknown>) =>
    fn(undefined),
  ),
}));

vi.mock('../mobile/src/services/notifications', () => ({
  releasePushTokenForSignOut: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/storage', () => ({
  clearPersistedQueryCache: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/wearSync', () => ({
  clearWearTasksLoggedOut: vi.fn(async () => true),
}));
vi.mock('../mobile/src/services/snoozePreferences', () => ({
  clearSnoozePreferences: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/recoveredDraftStorage', () => ({
  clearRecoveredDraftsForUser: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/calendar', async () =>
  (await import('./helpers/mobileMocks')).createCalendarServiceMock(),
);
vi.mock('../mobile/src/services/listNames', () => ({
  getCachedListName: vi.fn(),
}));
vi.mock('../mobile/src/services/subtaskPromptNotification', () => ({
  notifyOpenSubtasksForTask: vi.fn(),
}));

import { AgendaWidget, initialAgendaSnapshot } from '../mobile/src/widgets/AgendaWidget';
import {
  getAgendaIncludeSharedLists,
  setAgendaIncludeSharedLists,
} from '../mobile/src/services/widgetPreferences';
import {
  drainAndReplayPendingWidgetOps,
  resetWidgetsLoggedOut,
  syncAgendaWidget,
} from '../mobile/src/services/widgetSync';
import { clearSignedOutDeviceData } from '../mobile/src/services/signOutCleanup';

type TreeNode = {
  type?: string;
  props?: Record<string, unknown> & { children?: TreeNode | TreeNode[] };
};

function isCallableNode(
  value: unknown,
): value is { type: (p: Record<string, unknown>) => unknown; props: Record<string, unknown> } {
  return (
    value !== null &&
    typeof value === 'object' &&
    'type' in value &&
    typeof value.type === 'function' &&
    'props' in value &&
    value.props !== null &&
    typeof value.props === 'object'
  );
}

function normalizeNode(node: unknown): unknown {
  let cur = node;
  while (isCallableNode(cur)) {
    cur = cur.type(cur.props);
  }
  return cur;
}

function collectNodes(
  node: unknown,
  predicate: (n: TreeNode) => boolean,
  out: TreeNode[] = [],
): TreeNode[] {
  const cur = normalizeNode(node);
  if (!cur || typeof cur !== 'object') return out;
  if (Array.isArray(cur)) {
    for (const child of cur) collectNodes(child, predicate, out);
    return out;
  }
  const treeNode = cur as TreeNode;
  if (predicate(treeNode)) out.push(treeNode);
  if (treeNode.props?.children !== undefined) {
    collectNodes(treeNode.props.children, predicate, out);
  }
  return out;
}

function collectText(node: unknown): string[] {
  const cur = normalizeNode(node);
  const texts: string[] = [];
  if (typeof cur === 'string' || typeof cur === 'number') {
    texts.push(String(cur));
    return texts;
  }
  if (!cur || typeof cur !== 'object') return texts;
  if (Array.isArray(cur)) {
    for (const child of cur) texts.push(...collectText(child));
    return texts;
  }
  const treeNode = cur as TreeNode;
  if (treeNode.props?.children !== undefined) {
    texts.push(...collectText(treeNode.props.children));
  }
  return texts;
}

function makeList(overrides: Partial<TodoList> & { id: string; name: string }): TodoList {
  return {
    ownerId: 'user-1',
    createdAt: 1_000,
    shareMode: 'private',
    category: 'personal',
    isOwner: true,
    canEdit: true,
    isArchived: false,
    ...overrides,
  };
}

function makeTodo(overrides: Partial<TodoItem> & { id: string; text: string }): TodoItem {
  return {
    listId: 'l-1',
    completed: false,
    priority: 'none',
    recurrence: 'none',
    reminderSent: false,
    createdAt: 1_000,
    ...overrides,
  };
}

function getOpenUrl(node: TreeNode): string | undefined {
  const mods = node.props?.modifiers;
  if (!Array.isArray(mods)) return undefined;
  const mod = mods.find(
    (m): m is { $type?: string; url?: string } =>
      m !== null && typeof m === 'object' && '$type' in m && m.$type === 'openURL',
  );
  return typeof mod?.url === 'string' ? mod.url : undefined;
}

function makeAgendaFixture(now: number): AgendaWidgetSnapshot {
  return {
    ...initialAgendaSnapshot,
    isLoggedIn: true,
    overdueCount: 1,
    todayCount: 1,
    totalCount: 2,
    tasks: [
      {
        id: 't-1',
        text: 'Overdue item',
        completed: false,
        priority: 'high',
        recurrence: 'none',
        reminderAt: now - 60_000,
        isOverdue: true,
        listId: 'list-a',
        listTitle: 'Work',
        listEmoji: '💼',
        canEdit: true,
      },
      {
        id: 't-2',
        text: 'Read-only shared item',
        completed: false,
        priority: 'none',
        recurrence: 'none',
        reminderAt: now + 60_000,
        isOverdue: false,
        listId: 'list-b',
        listTitle: 'Shared',
        listEmoji: '🛒',
        canEdit: false,
      },
    ],
  };
}

function findButtonByTarget(tree: unknown, target: string): TreeNode | undefined {
  return collectNodes(tree, (n) => n.type === 'Button' && n.props?.target === target)[0];
}

function countOpenUrlButtons(tree: unknown, url: string): number {
  return collectNodes(tree, (n) => n.type === 'Button' && getOpenUrl(n) === url).length;
}

function buildAgendaFilterInput(now: number) {
  const endOfToday = getLocalEndOfDayMs(now);
  return [
    {
      list: makeList({ id: 'l-owned', name: '💼 Work', category: 'work', isOwner: true }),
      todos: [
        makeTodo({ id: 't-done', text: 'Done today', completed: true, reminderAt: now + 10_000 }),
        makeTodo({ id: 't-future', text: 'Tomorrow', reminderAt: endOfToday }), // exact midnight tomorrow = excluded
        makeTodo({ id: 't-nodate', text: 'No reminder' }),
        makeTodo({
          id: 't-today-low',
          text: 'Today 5pm low',
          priority: 'low',
          reminderAt: now + 3 * 3600_000,
        }),
        makeTodo({
          id: 't-today-high',
          text: 'Today 5pm high',
          priority: 'high',
          reminderAt: now + 3 * 3600_000,
        }),
        makeTodo({ id: 't-overdue-late', text: 'Overdue 11am', reminderAt: now - 3 * 3600_000 }),
        makeTodo({
          id: 't-sub',
          text: 'Subtask with reminder',
          parentId: 't-today-high',
          reminderAt: now - 1000,
        }),
      ],
    },
    {
      list: makeList({ id: 'l-shared', name: '🛒 Shared', category: 'shopping', isOwner: false }),
      todos: [
        makeTodo({
          id: 't-overdue-early',
          text: 'Overdue yesterday',
          reminderAt: now - 24 * 3600_000,
        }),
        makeTodo({ id: 't-today-soon', text: 'Today 3pm', reminderAt: now + 3600_000 }),
      ],
    },
    {
      list: makeList({ id: 'l-archived', name: 'Old', isArchived: true }),
      todos: [makeTodo({ id: 't-archived', text: 'Archived overdue', reminderAt: now - 3600_000 })],
    },
  ];
}

describe('AgendaWidget (#346)', () => {
  beforeEach(() => {
    mocks.storage.clear();
    mocks.widgetSnapshots.clear();
    mocks.apiClient.post.mockClear();
    mocks.apiClient.get.mockReset();
    mocks.accessToken.value = 'token-user-1';
    mocks.activeAccountId.value = 'user-1';
  });

  it('filters overdue and due-today incomplete tasks across active lists and sorts overdue first, then due time, then priority', () => {
    const now = new Date(2026, 11, 13, 14, 0, 0, 0).getTime(); // Dec 13, 2026 2:00 PM local
    const snap = buildAgendaWidgetSnapshot(buildAgendaFilterInput(now), {
      now,
      locale: 'en-US',
      includeSharedLists: true,
      isLoggedIn: true,
    });

    expect(snap.isLoggedIn).toBe(true);
    expect(snap.overdueCount).toBe(2);
    expect(snap.todayCount).toBe(3);
    expect(snap.totalCount).toBe(5);
    expect(snap.tasks.map((t) => t.id)).toEqual([
      't-overdue-early',
      't-overdue-late',
      't-today-soon',
      't-today-high',
      't-today-low',
    ]);
    expect(snap.tasks[0].listId).toBe('l-shared');
    expect(snap.tasks[0].listTitle).toBe('Shared');
    expect(snap.tasks[0].isOverdue).toBe(true);
    expect(snap.tasks[3].subtaskProgress).toBe('0/1');
    expect(snap.tasks[3].hasOpenSubtasks).toBe(true);
  });

  it('respects per-account includeSharedLists preference and clears it on sign-out', async () => {
    expect(await getAgendaIncludeSharedLists('user-1')).toBe(true);
    await setAgendaIncludeSharedLists(false, 'user-1');
    expect(await getAgendaIncludeSharedLists('user-1')).toBe(false);
    // Isolated per account: user-2 still defaults to true
    expect(await getAgendaIncludeSharedLists('user-2')).toBe(true);

    const now = new Date(2026, 11, 13, 14, 0, 0, 0).getTime();
    const snap = buildAgendaWidgetSnapshot(
      [
        {
          list: makeList({ id: 'l-owned', name: 'Owned', isOwner: true }),
          todos: [makeTodo({ id: 't-1', text: 'Owned today', reminderAt: now + 60_000 })],
        },
        {
          list: makeList({ id: 'l-shared', name: 'Shared', isOwner: false }),
          todos: [makeTodo({ id: 't-2', text: 'Shared today', reminderAt: now + 60_000 })],
        },
      ],
      { now, includeSharedLists: false, isLoggedIn: true },
    );
    expect(snap.tasks.map((t) => t.id)).toEqual(['t-1']);

    await clearSignedOutDeviceData({ signedOutUserId: 'user-1' });
    expect(await getAgendaIncludeSharedLists('user-1')).toBe(true);
  });

  it('renders empty state, Calendar header deep link, and no quick-add button', () => {
    const emptyTree = AgendaWidget(
      { ...initialAgendaSnapshot, isLoggedIn: true },
      { colorScheme: 'dark', width: 320 },
    );
    expect(collectText(emptyTree)).toContain('All caught up for today');

    const buttons = collectNodes(emptyTree, (n) => n.type === 'Button');
    const targets = buttons.map((b) =>
      typeof b.props?.target === 'string' ? b.props.target : '',
    );
    const openUrls = buttons.map((b) => getOpenUrl(b)).filter((u): u is string => Boolean(u));
    expect(targets.some((t) => t.startsWith('open:'))).toBe(false);
    expect(openUrls).toContain(OPEN_CALENDAR_URL);
    expect(openUrls.some((u) => u.includes('newTask') || u.includes('quick-add'))).toBe(false);

    expect(parseDeepLinkUrl('synx://calendar')).toEqual({ listId: null, action: 'openCalendar' });
    expect(parseDeepLinkUrl('synx://today')).toEqual({ listId: null, action: 'openCalendar' });
  });

  it('supports cross-list interactive check-off, undo worklet, and cold-start replay', async () => {
    const now = new Date(2026, 11, 13, 14, 0, 0, 0).getTime();
    const snap = makeAgendaFixture(now);
    const tree = AgendaWidget(snap, { colorScheme: 'light', width: 320 });
    const completeBtn = findButtonByTarget(tree, 'complete:t-1');
    expect(completeBtn).toBeDefined();

    // Read-only task has no complete button and uses native openURL modifier
    expect(findButtonByTarget(tree, 'complete:t-2')).toBeUndefined();
    expect(countOpenUrlButtons(tree, 'synx://list/list-b?task=t-2')).toBe(1);
    expect(countOpenUrlButtons(tree, 'synx://list/list-a?task=t-1')).toBe(1);

    const completePress = completeBtn!.props!.onButtonPressed;
    expect(typeof completePress).toBe('function');
    if (typeof completePress !== 'function') throw new Error('expected function');
    const afterComplete: AgendaWidgetSnapshot = Reflect.apply(completePress, undefined, []);
    expect(afterComplete.overdueCount).toBe(0);
    expect(afterComplete.totalCount).toBe(1);
    expect(afterComplete.pendingOps).toHaveLength(1);
    expect(afterComplete.pendingOps[0].listId).toBe('list-a');
    expect(afterComplete.tasks[0].pendingCompletedAt).toBeTypeOf('number');

    // Undo worklet restores counts and queues completed: false op
    const undoBtn = findButtonByTarget(
      AgendaWidget(afterComplete, { colorScheme: 'light', width: 320 }),
      'undo:t-1',
    );
    expect(undoBtn).toBeDefined();
    const undoPress = undoBtn!.props!.onButtonPressed;
    expect(typeof undoPress).toBe('function');
    if (typeof undoPress !== 'function') throw new Error('expected function');
    const afterUndo: AgendaWidgetSnapshot = Reflect.apply(undoPress, undefined, []);
    expect(afterUndo.overdueCount).toBe(1);
    expect(afterUndo.totalCount).toBe(2);
    expect(afterUndo.pendingOps[1].completed).toBe(false);
    expect(afterUndo.pendingOps[1].listId).toBe('list-a');

    // Cold-start replay without pendingOps array still recovers op from task.listId
    const coldStartSnap = { ...afterComplete, pendingOps: [] };
    const recovered = extractReplayableWidgetOps(coldStartSnap);
    expect(recovered).toHaveLength(1);
    expect(recovered[0]).toMatchObject({ todoId: 't-1', listId: 'list-a', completed: true });

    // Merge preserves pending check-off during undo window
    const merged = mergePendingOpsIntoAgendaSnapshot(snap, [afterComplete.pendingOps[0]], {
      previousSnapshot: afterComplete,
      now: (afterComplete.tasks[0].pendingCompletedAt ?? now) + 1000,
    });
    expect(merged.tasks[0].pendingCompletedAt).toBeTypeOf('number');
    expect(merged.overdueCount).toBe(0);

    // Replay drains AgendaWidget ops
    mocks.widgetSnapshots.set('AgendaWidget', { ...coldStartSnap });
    await drainAndReplayPendingWidgetOps();
    expect(mocks.apiClient.post).toHaveBeenCalledWith(
      '/api/v1/todos/t-1/completed',
      expect.objectContaining({ completed: true, source: 'widget' }),
    );
  });

  it('syncs AgendaWidget from API and resets cleanly on logout or account switch', async () => {
    const now = new Date(2026, 11, 13, 14, 0, 0, 0).getTime();
    mocks.apiClient.get.mockImplementation(async (url: string) => {
      if (url === '/api/v1/lists')
        return { data: { lists: [makeList({ id: 'l-1', name: 'Today List' })] } };
      if (url === '/api/v1/todos?listId=l-1') {
        return {
          data: {
            todos: [makeTodo({ id: 't-today', text: 'Due today', reminderAt: now + 60_000 })],
          },
        };
      }
      return { data: {} };
    });

    await syncAgendaWidget(undefined, { now }, 'user-1');
    const snap = mocks.widgetSnapshots.get('AgendaWidget');
    expect(snap?.isLoggedIn).toBe(true);
    expect(Array.isArray(snap?.tasks) ? snap.tasks.map((t: { id: string }) => t.id) : []).toEqual([
      't-today',
    ]);

    resetWidgetsLoggedOut();
    const loggedOut = mocks.widgetSnapshots.get('AgendaWidget');
    expect(loggedOut?.isLoggedIn).toBe(false);
    expect(loggedOut?.tasks).toEqual([]);
  });
});
