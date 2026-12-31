import { describe, it, expect, vi } from 'vitest';
import type { ReactNode } from 'react';
import {
  PICK_PINNED_LIST_URL,
  PICK_WIDGET_LIST_URL,
  buildPickWidgetListDeepLink,
  parseDeepLinkUrl,
} from '../shared';
import type { ListWidgetSnapshot } from '../shared/widget-snapshot';
import { findAll, collectText } from './helpers/jsxTree';

const uiMocks = vi.hoisted(() => {
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => {
    if (typeof type === 'function') {
      return Reflect.apply(type, undefined, [props ?? {}]);
    }
    return { type, props: props ?? {}, key: key ?? null };
  };
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };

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

  const jetpackCompose = {
    Box: makePrimitive('Box'),
    Row: makePrimitive('Row'),
    Column: makePrimitive('Column'),
    Text: makePrimitive('Text'),
    Button,
    LazyColumn: makePrimitive('LazyColumn'),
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

  const expoWidgets = {
    createWidget: vi.fn((_name: string, _layout: unknown, initialProps?: unknown) => ({
      reload: vi.fn(),
      updateTimeline: vi.fn(),
      updateSnapshot: vi.fn(),
      getSnapshot: vi.fn(() => initialProps ?? null),
    })),
  };

  return { jsxRuntime, jetpackCompose, modifiers, expoWidgets };
});

vi.mock('react/jsx-runtime', () => uiMocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-runtime', () => uiMocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-runtime.js', () => uiMocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => uiMocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-dev-runtime', () => uiMocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-dev-runtime.js', () => uiMocks.jsxRuntime);
vi.mock('expo-widgets', () => uiMocks.expoWidgets);
vi.mock('../node_modules/expo-widgets', () => uiMocks.expoWidgets);
vi.mock('@expo/ui/jetpack-compose', () => uiMocks.jetpackCompose);
vi.mock('@expo/ui/jetpack-compose/modifiers', () => uiMocks.modifiers);

import { PinnedListWidget } from '../mobile/src/widgets/PinnedListWidget';
import { CurrentListWidget } from '../mobile/src/widgets/CurrentListWidget';

const baseSnapshot: ListWidgetSnapshot = {
  widgetName: 'CurrentListWidget',
  selectedMode: 'auto',
  listId: 'list-1',
  listTitle: 'Work',
  categoryEmoji: '',
  canEdit: true,
  isOwner: true,
  ownershipLabel: '',
  tasks: [],
  pendingOps: [],
  totalCount: 0,
  doneCount: 0,
  isLoggedIn: true,
  lastUpdated: 1_700_000_000_000,
  autoListId: 'list-1',
  availableLists: [
    {
      listId: 'list-1',
      listTitle: 'Work',
      categoryEmoji: '💼',
      canEdit: true,
      isOwner: true,
      ownershipLabel: 'Yours',
      tasks: [
        {
          id: 'w-1',
          text: 'Ship inline picker',
          completed: false,
          priority: 'high',
          recurrence: 'none',
        },
      ],
      doneCount: 0,
      totalCount: 1,
    },
    {
      listId: 'list-2',
      listTitle: 'Groceries',
      categoryEmoji: '🛒',
      canEdit: true,
      isOwner: true,
      ownershipLabel: 'Yours',
      tasks: [
        {
          id: 'g-1',
          text: 'Milk',
          completed: false,
          priority: 'none',
          recurrence: 'none',
        },
      ],
      doneCount: 1,
      totalCount: 2,
    },
  ],
  upNextEntry: {
    listId: '',
    listTitle: 'Up Next',
    categoryEmoji: '⏰',
    canEdit: true,
    isOwner: true,
    ownershipLabel: '',
    tasks: [
      {
        id: 'u-1',
        text: 'Call dentist',
        completed: false,
        priority: 'medium',
        recurrence: 'none',
        listId: 'list-1',
        listTitle: 'Work',
        listEmoji: '💼',
        canEdit: true,
      },
    ],
    doneCount: 0,
    totalCount: 1,
  },
  hasMoreLists: true,
};

function getOpenUrl(button: { props: Record<string, unknown> }): string | undefined {
  const mods = button.props.modifiers;
  if (!Array.isArray(mods)) return undefined;
  const mod = mods.find(
    (m): m is { $type: 'openURL'; url: string } =>
      typeof m === 'object' &&
      m !== null &&
      '$type' in m &&
      m.$type === 'openURL' &&
      'url' in m &&
      typeof m.url === 'string',
  );
  return mod?.url;
}

function pressTarget(
  widgetFn: typeof CurrentListWidget,
  snapshot: ListWidgetSnapshot,
  target: string,
  now = 1_700_000_001_000,
): ListWidgetSnapshot {
  const spy = vi.spyOn(Date, 'now').mockReturnValue(now);
  try {
    const tree = widgetFn(snapshot, { colorScheme: 'dark', width: 320 });
    const btn = findAll(tree, (el) => el.type === 'Button' && el.props.target === target)[0];
    expect(btn, `Expected button with target=${target}`).toBeDefined();
    const fn = btn.props.onButtonPressed;
    expect(typeof fn).toBe('function');
    const updated: unknown =
      typeof fn === 'function' ? Reflect.apply(fn, undefined, []) : undefined;
    return typeof updated === 'object' && updated !== null ? { ...snapshot, ...updated } : snapshot;
  } finally {
    spy.mockRestore();
  }
}

describe('widget list picker deep links & unified inline picker', () => {
  it('parses the legacy pick-pinned-list link as a backwards-compatible alias', () => {
    expect(parseDeepLinkUrl(PICK_PINNED_LIST_URL)).toEqual({
      listId: null,
      action: 'pickPinnedList',
    });
    expect(parseDeepLinkUrl('synx://pick-pinned-list/')).toEqual({
      listId: null,
      action: 'pickPinnedList',
    });
    expect(parseDeepLinkUrl('SYNX://Pick-Pinned-List')).toEqual({
      listId: null,
      action: 'pickPinnedList',
    });
    expect(parseDeepLinkUrl('https://synx.christran.io/pick-pinned-list')).toEqual({
      listId: null,
      action: 'pickPinnedList',
    });
    expect(parseDeepLinkUrl('synx://pick-pinned-lists').action).not.toBe('pickPinnedList');
  });

  it('parses generalized synx://pick-widget-list?widget=<widgetName> deep links', () => {
    expect(buildPickWidgetListDeepLink('CurrentListWidget')).toBe(
      `${PICK_WIDGET_LIST_URL}?widget=CurrentListWidget`,
    );
    expect(parseDeepLinkUrl(buildPickWidgetListDeepLink('PinnedListWidget'))).toEqual({
      listId: null,
      action: 'pickWidgetList',
      widgetName: 'PinnedListWidget',
    });
    expect(parseDeepLinkUrl(buildPickWidgetListDeepLink('ListProgressWidget'))).toEqual({
      listId: null,
      action: 'pickWidgetList',
      widgetName: 'ListProgressWidget',
    });
    expect(
      parseDeepLinkUrl('https://synx.christran.io/pick-widget-list?widget=PinnedListWidget'),
    ).toEqual({
      listId: null,
      action: 'pickWidgetList',
      widgetName: 'PinnedListWidget',
    });
    // Unknown widget defaults safely to CurrentListWidget.
    expect(parseDeepLinkUrl('synx://pick-widget-list?widget=Bogus')).toEqual({
      listId: null,
      action: 'pickWidgetList',
      widgetName: 'CurrentListWidget',
    });
  });

  it('still parses list links the same way', () => {
    const id = '26f59db4-3add-4d77-8778-18629c01938e';
    expect(parseDeepLinkUrl(`synx://list/${id}`)).toEqual({ listId: id, action: null });
    expect(parseDeepLinkUrl(`synx://list/${id}?action=newTask`)).toEqual({
      listId: id,
      action: 'newTask',
    });
  });

  it.each([
    ['CurrentListWidget', CurrentListWidget],
    ['PinnedListWidget', PinnedListWidget],
  ] as const)(
    '%s exposes inline picker toggle and switches between Auto, Up Next, and lists without app launch',
    (widgetName, WidgetFn) => {
      const startSnap: ListWidgetSnapshot = { ...baseSnapshot, widgetName };
      const closedTree = WidgetFn(startSnap, { colorScheme: 'dark', width: 320 });
      const toggleButtons = findAll(
        closedTree,
        (el) => el.type === 'Button' && el.props.target === 'toggle-picker',
      );
      expect(toggleButtons.length).toBeGreaterThanOrEqual(2); // title + ⇄ button

      // Open picker inline
      const opened = pressTarget(WidgetFn, startSnap, 'toggle-picker', 1_700_000_001_000);
      expect(opened.pickerOpen).toBe(true);
      const pickerTree = WidgetFn(opened, { colorScheme: 'dark', width: 320 });
      expect(collectText(pickerTree)).toContain('Active List (Auto)');
      expect(collectText(pickerTree)).toContain('Up Next');
      expect(collectText(pickerTree)).toContain('Groceries');
      expect(collectText(pickerTree)).toContain('More lists in sYnX...');
      const moreBtn = findAll(pickerTree, (el) => el.type === 'Button').find((b) =>
        collectText(b).includes('More lists in sYnX...'),
      );
      expect(getOpenUrl(moreBtn!)).toBe(buildPickWidgetListDeepLink(widgetName));

      // Select specific list inline
      const onGroceries = pressTarget(WidgetFn, opened, 'select-list:list-2', 1_700_000_002_000);
      expect(onGroceries.pickerOpen).toBe(false);
      expect(onGroceries.selectedMode).toBe('list');
      expect(onGroceries.selectedListId).toBe('list-2');
      expect(onGroceries.selectedChangedAt).toBe(1_700_000_002_000);
      expect(onGroceries.listTitle).toBe('Groceries');
      expect(onGroceries.tasks.map((t) => t.id)).toEqual(['g-1']);

      // Select Up Next inline
      const opened2 = pressTarget(WidgetFn, onGroceries, 'toggle-picker', 1_700_000_003_000);
      const onUpNext = pressTarget(WidgetFn, opened2, 'select-list:up-next', 1_700_000_004_000);
      expect(onUpNext.selectedMode).toBe('up-next');
      expect(onUpNext.listTitle).toBe('Up Next');
      expect(onUpNext.tasks.map((t) => t.id)).toEqual(['u-1']);

      // Return to Active List (Auto)
      const opened3 = pressTarget(WidgetFn, onUpNext, 'toggle-picker', 1_700_000_005_000);
      const onAuto = pressTarget(WidgetFn, opened3, 'select-list:auto', 1_700_000_006_000);
      expect(onAuto.selectedMode).toBe('auto');
      expect(onAuto.listId).toBe('list-1');
      expect(onAuto.listTitle).toBe('Work');
    },
  );

  it('preserves optimistic checkoffs across List A -> List B -> List A switches', () => {
    const startSnap: ListWidgetSnapshot = {
      ...baseSnapshot,
      tasks: baseSnapshot.availableLists![0].tasks,
      doneCount: 0,
      totalCount: 1,
    };
    const checked = pressTarget(CurrentListWidget, startSnap, 'complete:w-1', 1_700_000_001_000);
    expect(checked.pendingOps).toHaveLength(1);
    expect(checked.pendingOps[0]).toMatchObject({
      todoId: 'w-1',
      listId: 'list-1',
      completed: true,
    });
    expect(checked.availableLists![0].doneCount).toBe(1);
    expect(checked.availableLists![0].tasks[0].pendingCompletedAt).toBe(1_700_000_001_000);
    expect(checked.upNextEntry?.tasks[0].listId).toBe('list-1');

    // Switch to List B (Groceries)
    const open1 = pressTarget(CurrentListWidget, checked, 'toggle-picker', 1_700_000_002_000);
    const onB = pressTarget(CurrentListWidget, open1, 'select-list:list-2', 1_700_000_003_000);
    expect(onB.listId).toBe('list-2');
    expect(onB.pendingOps).toHaveLength(1);

    // Switch back to List A (Work) — optimistic checkoff and doneCount must still be there!
    const open2 = pressTarget(CurrentListWidget, onB, 'toggle-picker', 1_700_000_004_000);
    const backOnA = pressTarget(CurrentListWidget, open2, 'select-list:list-1', 1_700_000_005_000);
    expect(backOnA.listId).toBe('list-1');
    expect(backOnA.doneCount).toBe(1);
    expect(backOnA.tasks[0].completed).toBe(true);
    expect(backOnA.tasks[0].pendingCompletedAt).toBe(1_700_000_001_000);
  });

  it('routes signed-in empty state without bundled lists to the generalized pick-widget-list link', () => {
    const emptyTree = PinnedListWidget(
      {
        ...baseSnapshot,
        widgetName: 'PinnedListWidget',
        isLoggedIn: true,
        listId: '',
        availableLists: [],
      },
      { colorScheme: 'dark' },
    );
    const buttons = findAll(emptyTree, (el) => el.type === 'Button');
    expect(buttons).toHaveLength(1);
    expect(getOpenUrl(buttons[0])).toBe(buildPickWidgetListDeepLink('PinnedListWidget'));
    expect(collectText(buttons[0])).toContain('Choose a list');

    const signedOutTree = PinnedListWidget(
      { ...baseSnapshot, isLoggedIn: false, listId: '' },
      { colorScheme: 'dark' },
    );
    const signedOutButtons = findAll(signedOutTree, (el) => el.type === 'Button');
    expect(getOpenUrl(signedOutButtons[0])).toBe('synx://');
  });
});
