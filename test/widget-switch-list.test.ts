import { describe, it, expect, vi } from 'vitest';
import type { ReactNode } from 'react';
import { PICK_PINNED_LIST_URL, parseDeepLinkUrl } from '../shared';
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

describe("switching the Pinned List widget's list (#108)", () => {
  it("parses the widget's switch link as a pick request, not as a list ID", () => {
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
  });

  it("doesn't treat look-alike links as a pick request", () => {
    expect(parseDeepLinkUrl('synx://pick-pinned-lists').action).not.toBe('pickPinnedList');
  });

  it('supports the pick-pinned-list Android App Link', () => {
    expect(parseDeepLinkUrl('https://synx.christran.io/pick-pinned-list')).toEqual({
      listId: null,
      action: 'pickPinnedList',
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

  it('gives the Pinned List widget a switch button that opens the pick link and keeps list title link', () => {
    const tree = PinnedListWidget(baseSnapshot, { colorScheme: 'dark' });
    const buttons = findAll(tree, (el) => el.type === 'Button');
    const openUrls = buttons.map((b) => getOpenUrl(b));

    expect(
      buttons.every(
        (b) => typeof b.props.target !== 'string' || !b.props.target.startsWith('open:'),
      ),
    ).toBe(true);
    expect(openUrls).toContain(PICK_PINNED_LIST_URL);
    expect(openUrls).toContain(`synx://list/${baseSnapshot.listId}`);
  });

  it('routes the signed-in unpinned state CTA to the pick link instead of the generic root link', () => {
    const unpinnedTree = PinnedListWidget(
      { ...baseSnapshot, isLoggedIn: true, listId: '' },
      { colorScheme: 'dark' },
    );
    const unpinnedButtons = findAll(unpinnedTree, (el) => el.type === 'Button');
    expect(unpinnedButtons).toHaveLength(1);
    expect(unpinnedButtons[0].props.target).toBeUndefined();
    expect(getOpenUrl(unpinnedButtons[0])).toBe(PICK_PINNED_LIST_URL);
    expect(collectText(unpinnedButtons[0])).toContain('Choose a list');

    const signedOutTree = PinnedListWidget(
      { ...baseSnapshot, isLoggedIn: false, listId: '' },
      { colorScheme: 'dark' },
    );
    const signedOutButtons = findAll(signedOutTree, (el) => el.type === 'Button');
    expect(signedOutButtons).toHaveLength(1);
    expect(signedOutButtons[0].props.target).toBeUndefined();
    expect(getOpenUrl(signedOutButtons[0])).toBe('synx://');
    expect(collectText(signedOutButtons[0])).toContain('Open sYnX');
  });

  it('leaves the Active List widget without a switch button', () => {
    const tree = CurrentListWidget(baseSnapshot, { colorScheme: 'dark' });
    const buttons = findAll(tree, (el) => el.type === 'Button');
    const openUrls = buttons.map((b) => getOpenUrl(b));

    expect(
      buttons.every(
        (b) => typeof b.props.target !== 'string' || !b.props.target.startsWith('open:'),
      ),
    ).toBe(true);
    expect(openUrls).not.toContain(PICK_PINNED_LIST_URL);
    expect(openUrls).toContain(`synx://list/${baseSnapshot.listId}`);
  });
});
