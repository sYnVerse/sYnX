import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { MOBILE_VERSION } from '../mobile/src/constants/version';

const mocks = vi.hoisted(() => {
  const widgetSnapshots = new Map<string, Record<string, unknown> | null>();
  const getSnapshotImpls = new Map<string, () => Record<string, unknown> | null>();
  const updateSnapshotImpls = new Map<string, (props: Record<string, unknown>) => void>();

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
      addEventListener: vi.fn(() => ({ remove: vi.fn() })),
    },
    Platform: { OS: 'android' as 'android' | 'ios' },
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
            const custom = updateSnapshotImpls.get(name);
            if (custom) {
              custom(props);
              return;
            }
            widgetSnapshots.set(name, props);
          }),
          getSnapshot: vi.fn(() => {
            const custom = getSnapshotImpls.get(name);
            if (custom) return custom();
            return widgetSnapshots.get(name) ?? null;
          }),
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

  const getActiveAccountId = vi.fn(async (): Promise<string | null> => 'user-1');
  const getAccessToken = vi.fn(async (): Promise<string | null> => 'tok-1');
  const getPinnedWidgetConfigState = vi.fn(async () => ({
    status: 'pinned' as const,
    config: { mode: 'list' as const, listId: 'list-pinned' },
  }));
  const getPinnedWidgetConfig = vi.fn(async () => ({
    mode: 'list' as const,
    listId: 'list-pinned',
  }));
  const getWidgetSelectionsState = vi.fn(async () => ({
    status: 'ok' as const,
    selections: {
      PinnedListWidget: {
        selectedMode: 'list' as const,
        selectedListId: 'list-pinned',
        selectedChangedAt: 10,
      },
    },
  }));
  const setWidgetSelection = vi.fn(async () => undefined);
  const getDefaultWidgetSelection = (widgetName: string) =>
    widgetName === 'PinnedListWidget'
      ? { selectedMode: 'up-next' as const, selectedChangedAt: 0 }
      : { selectedMode: 'auto' as const, selectedChangedAt: 0 };
  const getLastActiveListId = vi.fn(async (): Promise<string | null> => 'list-active');
  const getAgendaIncludeSharedLists = vi.fn(async () => true);
  const replayOutboxOp = vi.fn();
  const reconcileOutboxOutcomes = vi.fn(async () => undefined);
  const callMobileApi = vi.fn(async () => ({ data: {} }));

  return {
    widgetSnapshots,
    getSnapshotImpls,
    updateSnapshotImpls,
    reactNative,
    expoWidgets,
    jetpackCompose,
    modifiers,
    getActiveAccountId,
    getAccessToken,
    getPinnedWidgetConfigState,
    getPinnedWidgetConfig,
    getWidgetSelectionsState,
    setWidgetSelection,
    getDefaultWidgetSelection,
    getLastActiveListId,
    getAgendaIncludeSharedLists,
    replayOutboxOp,
    reconcileOutboxOutcomes,
    callMobileApi,
  };
});

vi.mock('react-native', () => mocks.reactNative);
vi.mock('expo-widgets', () => mocks.expoWidgets);
vi.mock('@expo/ui/jetpack-compose', () => mocks.jetpackCompose);
vi.mock('@expo/ui/jetpack-compose/modifiers', () => mocks.modifiers);

vi.mock('../mobile/src/api/client', () => ({
  getActiveAccountId: mocks.getActiveAccountId,
  secureSessionStore: {
    getAccessToken: mocks.getAccessToken,
  },
}));
vi.mock('../mobile/src/api/callMobileApi', () => ({
  callMobileApi: mocks.callMobileApi,
}));
vi.mock('../mobile/src/services/widgetPreferences', () => ({
  getAgendaIncludeSharedLists: mocks.getAgendaIncludeSharedLists,
  getLastActiveListId: mocks.getLastActiveListId,
  getPinnedWidgetConfig: mocks.getPinnedWidgetConfig,
  getPinnedWidgetConfigState: mocks.getPinnedWidgetConfigState,
  getWidgetSelectionsState: mocks.getWidgetSelectionsState,
  setWidgetSelection: mocks.setWidgetSelection,
  getDefaultWidgetSelection: mocks.getDefaultWidgetSelection,
  setLastActiveListId: vi.fn(async () => undefined),
  setPinnedWidgetConfig: vi.fn(async () => undefined),
}));
vi.mock('../mobile/src/services/offlineOutbox', () => ({
  replayOutboxOp: mocks.replayOutboxOp,
  reconcileOutboxOutcomes: mocks.reconcileOutboxOutcomes,
}));
vi.mock('../mobile/src/services/taskSortPreferences', () => ({
  getTaskSortPreferences: () => ({ appDefault: 'reminder', overrides: {} }),
  loadTaskSortPreferences: vi.fn(async () => undefined),
  subscribeTaskSortPreferences: vi.fn(() => () => undefined),
}));

import {
  formatWidgetDiagnosticsSummary,
  refreshWidgetsWithDiagnostics,
} from '../mobile/src/services/widgetSync';
import { AgendaWidget, initialAgendaSnapshot } from '../mobile/src/widgets/AgendaWidget';
import {
  CurrentListWidget,
  initialSnapshot as initialCurrentListSnapshot,
} from '../mobile/src/widgets/CurrentListWidget';
import {
  PinnedListWidget,
  initialSnapshot as initialPinnedListSnapshot,
} from '../mobile/src/widgets/PinnedListWidget';
import {
  ListProgressWidget,
  initialProgressSnapshot as initialListProgressSnapshot,
} from '../mobile/src/widgets/ListProgressWidget';

function makeFakeQueryClient(cache: Record<string, unknown> = {}): QueryClient {
  const qc = new QueryClient();
  vi.spyOn(qc, 'getQueryData').mockImplementation(
    (key: readonly unknown[]) => cache[JSON.stringify(key)],
  );
  vi.spyOn(qc, 'setQueryData').mockImplementation((key: readonly unknown[], updater: unknown) => {
    const k = JSON.stringify(key);
    const next =
      typeof updater === 'function' ? Reflect.apply(updater, undefined, [cache[k]]) : updater;
    cache[k] = next;
    return next;
  });
  return qc;
}

describe('refreshWidgetsWithDiagnostics', () => {
  const fixedNow = Date.UTC(2026, 11, 19, 4, 30, 0);

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.reactNative.Platform.OS = 'android';
    mocks.widgetSnapshots.clear();
    mocks.getSnapshotImpls.clear();
    mocks.updateSnapshotImpls.clear();
    mocks.getActiveAccountId.mockResolvedValue('user-1');
    mocks.getAccessToken.mockResolvedValue('tok-1');
    mocks.getLastActiveListId.mockResolvedValue('list-active');
    mocks.getPinnedWidgetConfigState.mockResolvedValue({
      status: 'pinned',
      config: { mode: 'list', listId: 'list-pinned' },
    });
    mocks.getPinnedWidgetConfig.mockResolvedValue({
      mode: 'list',
      listId: 'list-pinned',
    });
    mocks.getWidgetSelectionsState.mockResolvedValue({
      status: 'ok',
      selections: {
        PinnedListWidget: {
          selectedMode: 'list',
          selectedListId: 'list-pinned',
          selectedChangedAt: 10,
        },
      },
    });
    mocks.getAgendaIncludeSharedLists.mockResolvedValue(true);
    mocks.callMobileApi.mockResolvedValue({ data: {} });
    mocks.replayOutboxOp.mockImplementation(async (op: unknown) => ({
      op,
      status: 'applied',
    }));
  });

  it('reports healthy snapshots and device info across all four widgets', async () => {
    const activeList = {
      id: 'list-active',
      name: 'Groceries',
      category: 'Shopping',
      ownerId: 'user-1',
      createdAt: 1000,
      shareMode: 'private',
      isOwner: true,
      canEdit: true,
    };
    const pinnedList = {
      id: 'list-pinned',
      name: 'Work',
      category: 'Work',
      ownerId: 'user-1',
      createdAt: 1000,
      shareMode: 'private',
      isOwner: true,
      canEdit: true,
    };
    const cache: Record<string, unknown> = {
      [JSON.stringify(['lists', 'all'])]: [activeList, pinnedList],
      [JSON.stringify(['list_meta', 'list-active'])]: activeList,
      [JSON.stringify(['list_meta', 'list-pinned'])]: pinnedList,
      [JSON.stringify(['todos', 'list-active'])]: [
        {
          id: 't-1',
          listId: 'list-active',
          text: 'Milk',
          completed: true,
          priority: 'none',
          recurrence: 'none',
          reminderSent: false,
          createdAt: 1000,
        },
        {
          id: 't-2',
          listId: 'list-active',
          text: 'Eggs',
          completed: false,
          priority: 'high',
          recurrence: 'none',
          reminderAt: fixedNow + 60_000,
          reminderSent: false,
          createdAt: 2000,
        },
      ],
      [JSON.stringify(['todos', 'list-pinned'])]: [
        {
          id: 'p-1',
          listId: 'list-pinned',
          text: 'Ship fix',
          completed: false,
          priority: 'high',
          recurrence: 'none',
          reminderAt: fixedNow - 60_000,
          reminderSent: false,
          createdAt: 1500,
        },
      ],
    };

    const report = await refreshWidgetsWithDiagnostics(makeFakeQueryClient(cache), {
      now: fixedNow,
      device: {
        manufacturer: 'Google',
        modelName: 'Pixel 9',
        osName: 'Android',
        osVersion: '16',
      },
    });

    expect(report.timestamp).toBe(new Date(fixedNow).toISOString());
    expect(report.appVersion).toBe(MOBILE_VERSION);
    expect(report.drainError).toBeUndefined();
    expect(report.syncError).toBeUndefined();

    expect(report.widgets.currentListWidget).toMatchObject({
      widgetName: 'CurrentListWidget',
      snapshotReadable: true,
      listId: 'list-active',
      listTitle: 'Groceries',
      doneCount: 1,
      totalCount: 2,
      pendingOpsCount: 0,
      lastUpdated: fixedNow,
    });
    expect(report.widgets.pinnedListWidget).toMatchObject({
      widgetName: 'PinnedListWidget',
      snapshotReadable: true,
      listId: 'list-pinned',
      listTitle: 'Work',
      doneCount: 0,
      totalCount: 1,
      pendingOpsCount: 0,
      lastUpdated: fixedNow,
    });
    expect(report.widgets.listProgressWidget).toMatchObject({
      widgetName: 'ListProgressWidget',
      snapshotReadable: true,
      listId: 'list-active',
      listTitle: 'Groceries',
      doneCount: 1,
      totalCount: 2,
      pendingOpsCount: 0,
      lastUpdated: fixedNow,
    });
    expect(report.widgets.agendaWidget).toMatchObject({
      widgetName: 'AgendaWidget',
      snapshotReadable: true,
      itemCount: 2,
      totalCount: 2,
      pendingOpsCount: 0,
      lastUpdated: fixedNow,
    });

    expect(report.summary).toContain(`sYnX Widget Diagnostics (${MOBILE_VERSION})`);
    expect(report.summary).toContain('Device: Google Pixel 9 (Android 16)');
    expect(report.summary).toContain('CurrentListWidget (Task List 1): readable');
    expect(report.summary).toContain('List: Groceries (list-active)');
    expect(report.summary).toContain('Progress: 1/2 | Pending ops: 0');
    expect(report.summary).toContain('PinnedListWidget (Task List 2): readable');
    expect(report.summary).toContain('ListProgressWidget: readable');
    expect(report.summary).toContain('AgendaWidget: readable');
    expect(report.summary).toContain('Items: 2 (total: 2) | Pending ops: 0');
  });

  it('captures drain errors, sync errors, and unreadable/throwing snapshots without throwing', async () => {
    mocks.widgetSnapshots.set('CurrentListWidget', {
      listId: 'list-a',
      listTitle: 'Alpha',
      tasks: [{ id: 'x', text: 'X', completed: true, pendingCompletedAt: fixedNow }],
      doneCount: 1,
      totalCount: 1,
      pendingOps: [{ todoId: 'x', listId: 'list-a', completed: true, at: fixedNow }],
      isLoggedIn: true,
      lastUpdated: fixedNow - 10_000,
    });
    mocks.replayOutboxOp.mockRejectedValueOnce(new Error('Replay network down'));
    mocks.getActiveAccountId.mockRejectedValueOnce(new Error('Account store unavailable'));
    mocks.getSnapshotImpls.set('PinnedListWidget', () => {
      throw new Error('Native snapshot bridge crashed');
    });
    mocks.getSnapshotImpls.set('AgendaWidget', () => null);
    mocks.getSnapshotImpls.set('ListProgressWidget', () => null);

    const report = await refreshWidgetsWithDiagnostics(makeFakeQueryClient(), {
      now: fixedNow,
    });

    expect(report.drainError).toContain('Replay network down');
    expect(report.syncError).toContain('Account store unavailable');

    expect(report.widgets.currentListWidget.snapshotReadable).toBe(true);
    expect(report.widgets.currentListWidget.pendingOpsCount).toBe(1);

    expect(report.widgets.pinnedListWidget.snapshotReadable).toBe(false);
    expect(report.widgets.pinnedListWidget.error).toContain('Native snapshot bridge crashed');

    expect(report.widgets.agendaWidget.snapshotReadable).toBe(false);
    expect(report.widgets.listProgressWidget.snapshotReadable).toBe(false);

    expect(report.summary).toContain('Drain Error: Replay network down');
    expect(report.summary).toContain('Sync Error: Account store unavailable');
    expect(report.summary).toContain('PinnedListWidget (Task List 2): unreadable');
    expect(report.summary).toContain('Error: Native snapshot bridge crashed');
    expect(report.summary).toContain('AgendaWidget: unreadable');
  });

  it('uses native openURL on AgendaWidget checkbox for tasks with open subtasks', () => {
    const tree = AgendaWidget(
      {
        ...initialAgendaSnapshot,
        isLoggedIn: true,
        todayCount: 2,
        totalCount: 2,
        tasks: [
          {
            id: 'parent-1',
            listId: 'list-1',
            text: 'Pack bag',
            completed: false,
            priority: 'high',
            recurrence: 'none',
            hasOpenSubtasks: true,
            canEdit: true,
          },
          {
            id: 'plain-1',
            listId: 'list-1',
            text: 'Buy snacks',
            completed: false,
            priority: 'none',
            recurrence: 'none',
            canEdit: true,
          },
        ],
      },
      { colorScheme: 'dark', width: 320 },
    );

    const buttons: Array<{ props: Record<string, unknown> }> = [];
    const visit = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach(visit);
        return;
      }
      const el = node as { type?: unknown; props?: Record<string, unknown> };
      const rawResolved: unknown =
        typeof el.type === 'function' ? Reflect.apply(el.type, undefined, [el.props ?? {}]) : el;
      const resolved =
        rawResolved && typeof rawResolved === 'object'
          ? (rawResolved as { type?: unknown; props?: Record<string, unknown> })
          : undefined;
      if (resolved?.type === 'Button' && resolved.props) buttons.push({ props: resolved.props });
      if (resolved?.props?.children) visit(resolved.props.children);
    };
    visit(tree);

    const parentCheckbox = buttons.find(
      (b) =>
        Array.isArray(b.props.modifiers) &&
        b.props.modifiers.some(
          (m: unknown) =>
            typeof m === 'object' &&
            m !== null &&
            Reflect.get(m, '$type') === 'openURL' &&
            Reflect.get(m, 'url') === 'synx://list/list-1?task=parent-1&action=completeTask',
        ),
    );
    expect(parentCheckbox).toBeDefined();
    expect(parentCheckbox?.props.target).toBeUndefined();
    expect(parentCheckbox?.props.onButtonPressed).toBeUndefined();

    const plainCheckbox = buttons.find((b) => b.props.target === 'complete:plain-1');
    expect(plainCheckbox).toBeDefined();
    expect(typeof plainCheckbox?.props.onButtonPressed).toBe('function');

    expect(
      buttons.some((b) => typeof b.props.target === 'string' && b.props.target.startsWith('open:')),
    ).toBe(false);
  });

  it('emits valid synx:// openURL deep links across CurrentList, PinnedList, and ListProgress widgets', () => {
    const extractOpenUrl = (mod: unknown): string | null => {
      if (typeof mod !== 'object' || mod === null) return null;
      if (Reflect.get(mod, '$type') !== 'openURL') return null;
      const url: unknown = Reflect.get(mod, 'url');
      return typeof url === 'string' ? url : null;
    };
    const collectOpenUrls = (tree: unknown): string[] => {
      const urls: string[] = [];
      const visit = (node: unknown) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          node.forEach(visit);
          return;
        }
        const el = node as { type?: unknown; props?: Record<string, unknown> };
        const rawResolved: unknown =
          typeof el.type === 'function' ? Reflect.apply(el.type, undefined, [el.props ?? {}]) : el;
        const resolved =
          rawResolved && typeof rawResolved === 'object'
            ? (rawResolved as { type?: unknown; props?: Record<string, unknown> })
            : undefined;
        const modifiers = resolved?.props?.modifiers;
        if (Array.isArray(modifiers)) {
          for (const mod of modifiers) {
            const url = extractOpenUrl(mod);
            if (url) urls.push(url);
          }
        }
        if (resolved?.props?.children) visit(resolved.props.children);
      };
      visit(tree);
      return urls;
    };

    const currentUrls = collectOpenUrls(
      CurrentListWidget(
        {
          ...initialCurrentListSnapshot,
          isLoggedIn: true,
          canEdit: true,
          listId: 'list-cur',
          listTitle: 'Today',
          doneCount: 0,
          totalCount: 1,
          tasks: [
            {
              id: 't-cur',
              text: 'Walk dog',
              completed: false,
              priority: 'none',
              recurrence: 'none',
              hasOpenSubtasks: true,
            },
          ],
        },
        { colorScheme: 'dark', width: 320 },
      ),
    );
    expect(currentUrls).toContain('synx://list/list-cur?action=newTask');
    expect(currentUrls).toContain('synx://list/list-cur?task=t-cur');
    expect(currentUrls).toContain('synx://list/list-cur?task=t-cur&action=completeTask');

    const pinnedUrls = collectOpenUrls(
      PinnedListWidget(
        {
          ...initialPinnedListSnapshot,
          isLoggedIn: true,
          canEdit: true,
          listId: 'list-pin',
          listTitle: 'Work',
          doneCount: 0,
          totalCount: 1,
          tasks: [
            {
              id: 't-pin',
              text: 'Review PR',
              completed: false,
              priority: 'high',
              recurrence: 'none',
              hasOpenSubtasks: true,
            },
          ],
        },
        { colorScheme: 'dark', width: 320 },
      ),
    );
    expect(pinnedUrls).toContain('synx://list/list-pin?action=newTask');
    expect(pinnedUrls).toContain('synx://list/list-pin?task=t-pin');
    expect(pinnedUrls).toContain('synx://list/list-pin?task=t-pin&action=completeTask');

    const progressUrls = collectOpenUrls(
      ListProgressWidget(
        {
          ...initialListProgressSnapshot,
          isLoggedIn: true,
          canEdit: true,
          listId: 'list-prog',
          listTitle: 'Sprint',
          doneCount: 1,
          totalCount: 2,
        },
        { colorScheme: 'dark', width: 180 },
      ),
    );
    expect(progressUrls).toContain('synx://list/list-prog');
    expect(progressUrls).toContain('synx://list/list-prog?action=newTask');
  });

  it('surfaces list fetch API errors under syncError in unified syncAllWidgets', async () => {
    mocks.callMobileApi.mockImplementation(async (endpoint?: { path?: string } | string) => {
      const path = typeof endpoint === 'string' ? endpoint : (endpoint?.path ?? '');
      if (path === '/api/v1/lists') {
        throw new Error('Lists fetch failed');
      }
      return { data: { lists: [] } };
    });

    const report = await refreshWidgetsWithDiagnostics(makeFakeQueryClient(), {
      now: fixedNow,
    });

    expect(report.syncError).toContain('Lists fetch failed');
    expect(report.summary).toContain('Sync Error: Lists fetch failed');
  });

  it('attributes listProgressWidget.updateSnapshot throws to listProgressWidget instead of currentListWidget', async () => {
    const activeList = {
      id: 'list-active',
      name: 'Groceries',
      category: 'Shopping',
      ownerId: 'user-1',
      createdAt: 1000,
      shareMode: 'private',
      isOwner: true,
      canEdit: true,
    };
    const cache: Record<string, unknown> = {
      [JSON.stringify(['lists', 'all'])]: [activeList],
      [JSON.stringify(['list_meta', 'list-active'])]: activeList,
      [JSON.stringify(['todos', 'list-active'])]: [],
    };
    mocks.updateSnapshotImpls.set('ListProgressWidget', () => {
      throw new Error('Progress snapshot write failed');
    });

    const report = await refreshWidgetsWithDiagnostics(makeFakeQueryClient(cache), {
      now: fixedNow,
    });

    expect(report.widgets.listProgressWidget.error).toContain('Progress snapshot write failed');
    expect(report.widgets.currentListWidget.error).toBeUndefined();
    expect(report.syncError).toContain('ListProgressWidget: Progress snapshot write failed');
    expect(report.summary).toContain('Error: Progress snapshot write failed');
  });

  it('captures stale pre-refresh state before drain and sync overwrite snapshots', async () => {
    const staleTimestamp = fixedNow - 120_000;
    const activeList = {
      id: 'list-active',
      name: 'Groceries',
      category: 'Shopping',
      ownerId: 'user-1',
      createdAt: 1000,
      shareMode: 'private',
      isOwner: true,
      canEdit: true,
    };
    const pinnedList = {
      id: 'list-pinned',
      name: 'Work',
      category: 'Work',
      ownerId: 'user-1',
      createdAt: 1000,
      shareMode: 'private',
      isOwner: true,
      canEdit: true,
    };
    const cache: Record<string, unknown> = {
      [JSON.stringify(['lists', 'all'])]: [activeList, pinnedList],
      [JSON.stringify(['list_meta', 'list-active'])]: activeList,
      [JSON.stringify(['list_meta', 'list-pinned'])]: pinnedList,
      [JSON.stringify(['todos', 'list-active'])]: [
        {
          id: 't-1',
          listId: 'list-active',
          text: 'Milk',
          completed: true,
          priority: 'none',
          recurrence: 'none',
          reminderSent: false,
          createdAt: 1000,
        },
        {
          id: 't-2',
          listId: 'list-active',
          text: 'Eggs',
          completed: false,
          priority: 'high',
          recurrence: 'none',
          reminderAt: fixedNow + 60_000,
          reminderSent: false,
          createdAt: 2000,
        },
      ],
      [JSON.stringify(['todos', 'list-pinned'])]: [
        {
          id: 'p-1',
          listId: 'list-pinned',
          text: 'Ship fix',
          completed: true,
          priority: 'high',
          recurrence: 'none',
          reminderSent: false,
          createdAt: 1500,
        },
      ],
    };

    mocks.widgetSnapshots.set('CurrentListWidget', {
      listId: 'list-active',
      listTitle: 'Groceries',
      doneCount: 0,
      totalCount: 2,
      tasks: [{ id: 't-1', text: 'Milk', completed: false }],
      pendingOps: [
        {
          opId: 'op-1',
          todoId: 't-1',
          listId: 'list-active',
          completed: true,
          at: staleTimestamp,
        },
      ],
      isLoggedIn: true,
      lastUpdated: staleTimestamp,
    });
    mocks.widgetSnapshots.set('PinnedListWidget', {
      listId: 'list-pinned',
      listTitle: 'Work',
      doneCount: 0,
      totalCount: 1,
      tasks: [{ id: 'p-1', text: 'Ship fix', completed: false }],
      pendingOps: [],
      isLoggedIn: true,
      lastUpdated: staleTimestamp,
    });
    mocks.widgetSnapshots.set('ListProgressWidget', {
      listId: 'list-active',
      listTitle: 'Groceries',
      doneCount: 0,
      totalCount: 2,
      pendingOps: [],
      isLoggedIn: true,
      lastUpdated: staleTimestamp,
    });
    mocks.widgetSnapshots.set('AgendaWidget', {
      tasks: [{ id: 't-2', listId: 'list-active', text: 'Eggs', completed: false }],
      totalCount: 3,
      pendingOps: [
        {
          opId: 'op-2',
          todoId: 't-2',
          listId: 'list-active',
          completed: true,
          at: staleTimestamp,
        },
      ],
      isLoggedIn: true,
      lastUpdated: staleTimestamp,
    });

    const report = await refreshWidgetsWithDiagnostics(makeFakeQueryClient(cache), {
      now: fixedNow,
    });

    const staleIso = new Date(staleTimestamp).toISOString();

    expect(report.widgets.currentListWidget).toMatchObject({
      doneCount: 2,
      totalCount: 2,
      pendingOpsCount: 0,
      lastUpdated: fixedNow,
      before: {
        snapshotReadable: true,
        listId: 'list-active',
        listTitle: 'Groceries',
        doneCount: 0,
        totalCount: 2,
        pendingOpsCount: 1,
        lastUpdated: staleTimestamp,
      },
    });
    expect(report.widgets.agendaWidget).toMatchObject({
      itemCount: 0,
      totalCount: 0,
      pendingOpsCount: 0,
      lastUpdated: fixedNow,
      before: {
        snapshotReadable: true,
        itemCount: 1,
        totalCount: 3,
        pendingOpsCount: 1,
        lastUpdated: staleTimestamp,
      },
    });

    expect(report.summary).toContain('Progress: 2/2 | Pending ops: 0');
    expect(report.summary).toContain(
      `  Before refresh: 0/2 | pending ops: 1 | last updated: ${staleIso}`,
    );
    expect(report.summary).toContain(
      `  Before refresh: items 1 (total: 3) | pending ops: 1 | last updated: ${staleIso}`,
    );
  });

  it('records unreadable and throwing pre-refresh snapshots when post-refresh succeeds', async () => {
    const activeList = {
      id: 'list-active',
      name: 'Groceries',
      category: 'Shopping',
      ownerId: 'user-1',
      createdAt: 1000,
      shareMode: 'private',
      isOwner: true,
      canEdit: true,
    };
    const cache: Record<string, unknown> = {
      [JSON.stringify(['lists', 'all'])]: [activeList],
      [JSON.stringify(['list_meta', 'list-active'])]: activeList,
      [JSON.stringify(['todos', 'list-active'])]: [],
    };

    let currentReadCount = 0;
    mocks.getSnapshotImpls.set('CurrentListWidget', () => {
      currentReadCount += 1;
      if (currentReadCount === 1) {
        throw new Error('Bridge read failed');
      }
      return mocks.widgetSnapshots.get('CurrentListWidget') ?? null;
    });

    let progressReadCount = 0;
    mocks.getSnapshotImpls.set('ListProgressWidget', () => {
      progressReadCount += 1;
      if (progressReadCount === 1) {
        return null;
      }
      return mocks.widgetSnapshots.get('ListProgressWidget') ?? null;
    });

    const report = await refreshWidgetsWithDiagnostics(makeFakeQueryClient(cache), {
      now: fixedNow,
    });

    expect(report.widgets.currentListWidget.snapshotReadable).toBe(true);
    expect(report.widgets.currentListWidget.before).toEqual({
      snapshotReadable: false,
      pendingOpsCount: 0,
      lastUpdated: null,
      error: 'Bridge read failed',
    });

    expect(report.widgets.listProgressWidget.snapshotReadable).toBe(true);
    expect(report.widgets.listProgressWidget.before).toEqual({
      snapshotReadable: false,
      pendingOpsCount: 0,
      lastUpdated: null,
    });

    expect(report.summary).toContain('  Before refresh: unreadable (Bridge read failed)');
    expect(report.summary).toContain('\n  Before refresh: unreadable\n');
  });

  it('includes old list label in Before refresh when listId changed across refresh', async () => {
    const staleTimestamp = fixedNow - 60_000;
    const activeList = {
      id: 'list-active',
      name: 'Groceries',
      category: 'Shopping',
      ownerId: 'user-1',
      createdAt: 1000,
      shareMode: 'private',
      isOwner: true,
      canEdit: true,
    };
    const cache: Record<string, unknown> = {
      [JSON.stringify(['lists', 'all'])]: [activeList],
      [JSON.stringify(['list_meta', 'list-active'])]: activeList,
      [JSON.stringify(['todos', 'list-active'])]: [],
    };

    mocks.widgetSnapshots.set('CurrentListWidget', {
      listId: 'list-old',
      listTitle: 'Old Tasks',
      doneCount: 8,
      totalCount: 10,
      tasks: [],
      pendingOps: [],
      isLoggedIn: true,
      lastUpdated: staleTimestamp,
    });
    mocks.widgetSnapshots.set('ListProgressWidget', {
      listId: 'list-legacy',
      doneCount: 2,
      totalCount: 5,
      pendingOps: [],
      isLoggedIn: true,
      lastUpdated: staleTimestamp,
    });

    const report = await refreshWidgetsWithDiagnostics(makeFakeQueryClient(cache), {
      now: fixedNow,
    });

    const staleIso = new Date(staleTimestamp).toISOString();
    expect(report.summary).toContain(
      `  Before refresh: 8/10 | pending ops: 0 | last updated: ${staleIso} | list: Old Tasks`,
    );
    expect(report.summary).toContain(
      `  Before refresh: 2/5 | pending ops: 0 | last updated: ${staleIso} | list: list-legacy`,
    );
  });

  it('omits Before refresh lines when formatWidgetDiagnosticsSummary receives entries without before', () => {
    const summary = formatWidgetDiagnosticsSummary({
      timestamp: new Date(fixedNow).toISOString(),
      appVersion: MOBILE_VERSION,
      widgets: {
        currentListWidget: {
          widgetName: 'CurrentListWidget',
          snapshotReadable: true,
          listId: 'list-active',
          listTitle: 'Groceries',
          doneCount: 1,
          totalCount: 2,
          pendingOpsCount: 0,
          lastUpdated: fixedNow,
        },
        pinnedListWidget: {
          widgetName: 'PinnedListWidget',
          snapshotReadable: false,
          pendingOpsCount: 0,
          lastUpdated: null,
        },
        listProgressWidget: {
          widgetName: 'ListProgressWidget',
          snapshotReadable: true,
          listId: 'list-active',
          listTitle: 'Groceries',
          doneCount: 1,
          totalCount: 2,
          pendingOpsCount: 0,
          lastUpdated: fixedNow,
        },
        agendaWidget: {
          widgetName: 'AgendaWidget',
          snapshotReadable: true,
          itemCount: 2,
          totalCount: 2,
          pendingOpsCount: 0,
          lastUpdated: fixedNow,
        },
      },
    });

    expect(summary).not.toContain('Before refresh:');
    expect(summary).toContain('CurrentListWidget (Task List 1): readable');
    expect(summary).toContain('PinnedListWidget (Task List 2): unreadable');
    expect(summary).toContain('ListProgressWidget: readable');
    expect(summary).toContain('AgendaWidget: readable');
  });
});
