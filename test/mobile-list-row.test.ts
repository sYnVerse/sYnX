import { describe, it, expect, vi } from 'vitest';
import { findFirst, findAll, collectText, flattenStyle } from './helpers/jsxTree';
import type { TodoList } from '../shared';

const uiMocks = vi.hoisted(() => {
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const react: Record<string, unknown> = { ...jsxRuntime };
  react.default = react;

  const View = function View() {
    return null;
  };
  const Text = function Text() {
    return null;
  };
  const TouchableOpacity = function TouchableOpacity() {
    return null;
  };
  const Pin = function Pin() {
    return null;
  };
  const Check = function Check() {
    return null;
  };
  const MoreHorizontal = function MoreHorizontal() {
    return null;
  };
  const Circle = function Circle() {
    return null;
  };

  const reactNative = {
    View,
    Text,
    TouchableOpacity,
    StyleSheet: {
      create: <T>(styles: T) => styles,
    },
  };

  const theme = {
    bg: '#0F172A',
    surface: '#1E293B',
    cardBg: '#1E293B',
    cardActiveBg: '#1E2540',
    cardBorder: 'rgba(255, 255, 255, 0.08)',
    textPrimary: '#F8FAFC',
    textSecondary: '#CBD5E1',
    textMuted: '#94A3B8',
    accent: '#6366F1',
    accentLight: 'rgba(99, 102, 241, 0.15)',
    onAccent: '#FFFFFF',
    tabBarBg: 'rgba(30, 41, 59, 0.9)',
    tabBarBorder: 'rgba(255, 255, 255, 0.1)',
    inputBg: '#0F172A',
    inputBorder: '#334155',
    inputPlaceholder: '#64748B',
    danger: '#EF4444',
    success: '#22C55E',
    shadowColor: '#000000',
    badgeSuccessBg: '#064E3B',
    badgeSuccessFg: '#6EE7B7',
    badgeSuccessBorder: '#047857',
  };

  return {
    jsxRuntime,
    react,
    reactNative,
    theme,
    View,
    Text,
    TouchableOpacity,
    Pin,
    Check,
    MoreHorizontal,
    Circle,
  };
});

vi.mock('react', () => uiMocks.react);
vi.mock('../node_modules/react', () => uiMocks.react);
vi.mock('../node_modules/react/index.js', () => uiMocks.react);
vi.mock('react/jsx-runtime', () => uiMocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-runtime', () => uiMocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-runtime.js', () => uiMocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => uiMocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-dev-runtime', () => uiMocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-dev-runtime.js', () => uiMocks.jsxRuntime);
vi.mock('react-native', () => uiMocks.reactNative);
vi.mock('../node_modules/react-native', () => uiMocks.reactNative);
vi.mock('../node_modules/react-native/index.js', () => uiMocks.reactNative);
vi.mock('lucide-react-native', () => ({
  Pin: uiMocks.Pin,
  Check: uiMocks.Check,
  MoreHorizontal: uiMocks.MoreHorizontal,
  Circle: uiMocks.Circle,
}));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    theme: uiMocks.theme,
    resolvedMode: 'dark',
  }),
}));

import { ListRow } from '../mobile/src/components/ListRow';

describe('ListRow rendered component checks (#143 & #131)', () => {
  const sampleList: TodoList = {
    id: 'list-1',
    name: '🛒 Supermarket Run',
    ownerId: 'user-1',
    createdAt: 1_700_000_000_000,
    shareMode: 'private',
    isOwner: true,
    category: 'Shopping',
    openTaskCount: 4,
    isArchived: false,
  };

  it('renders 1-line title, category emoji, meta text, and 44x44 actions button', () => {
    const onPress = vi.fn();
    const onOpenActions = vi.fn();

    const tree = ListRow({
      item: sampleList,
      isActive: true,
      isPinned: true,
      isShared: false,
      viewMode: 'simple',
      pickingPinnedList: false,
      showCompletedHint: true,
      unsavedDraftCount: 2,
      onPress,
      onOpenActions,
    });

    const isRecord = (value: unknown): value is Record<string, unknown> =>
      typeof value === 'object' && value !== null;
    const card = isRecord(tree) && isRecord(tree.props) ? { props: tree.props } : null;
    expect(card).not.toBeNull();
    expect(card?.props.accessibilityRole).toBe('button');
    expect(card?.props.accessibilityState).toEqual({ selected: true });
    expect(card?.props.accessibilityLabel).toContain('List Supermarket Run, Pinned, Active');

    const oneLineTexts = findAll(
      tree,
      (el) => el.type === uiMocks.Text && el.props.numberOfLines === 1,
    );
    expect(oneLineTexts.length).toBeGreaterThanOrEqual(2);

    const text = collectText(tree);
    expect(text).toContain('🛒');
    expect(text).toContain('Supermarket Run');
    expect(text).toContain('4 tasks · Shopping · Private');
    expect(text).toContain('Done');
    expect(text).toContain('2');

    expect(findFirst(tree, (el) => el.type === uiMocks.Pin)).not.toBeNull();
    expect(findFirst(tree, (el) => el.type === uiMocks.Check)).not.toBeNull();
    expect(
      findFirst(tree, (el) => el.props.accessibilityLabel === '2 unsaved edits'),
    ).not.toBeNull();
    expect(
      findFirst(tree, (el) => el.props.accessibilityLabel === 'All tasks completed'),
    ).not.toBeNull();

    const moreBtn = findFirst(
      tree,
      (el) =>
        el.type === uiMocks.TouchableOpacity &&
        el.props.accessibilityLabel === 'Actions for 🛒 Supermarket Run',
    );
    expect(moreBtn).not.toBeNull();
    const moreStyle = flattenStyle(moreBtn!.props.style);
    expect(moreStyle.width).toBe(44);
    expect(moreStyle.height).toBe(44);

    const moreOnPress = moreBtn?.props.onPress;
    expect(typeof moreOnPress).toBe('function');
    if (typeof moreOnPress === 'function') Reflect.apply(moreOnPress, undefined, []);
    expect(onOpenActions).toHaveBeenCalledWith(sampleList);

    const cardOnLongPress = card?.props.onLongPress;
    expect(typeof cardOnLongPress).toBe('function');
    if (typeof cardOnLongPress === 'function') Reflect.apply(cardOnLongPress, undefined, []);
    expect(onOpenActions).toHaveBeenCalledTimes(2);
    expect(onOpenActions).toHaveBeenLastCalledWith(sampleList);

    expect(card?.props.accessibilityActions).toEqual([
      { name: 'activate', label: 'Open list' },
      { name: 'longpress', label: 'Actions for 🛒 Supermarket Run' },
    ]);
    const onAccessibilityAction = card?.props.onAccessibilityAction;
    expect(typeof onAccessibilityAction).toBe('function');
    if (typeof onAccessibilityAction === 'function') {
      Reflect.apply(onAccessibilityAction, undefined, [
        { nativeEvent: { actionName: 'longpress' } },
      ]);
    }
    expect(onOpenActions).toHaveBeenCalledTimes(3);
    expect(onOpenActions).toHaveBeenLastCalledWith(sampleList);

    const cardOnPress = card?.props.onPress;
    expect(typeof cardOnPress).toBe('function');
    if (typeof cardOnPress === 'function') Reflect.apply(cardOnPress, undefined, []);
    expect(onPress).toHaveBeenCalledWith(sampleList);
  });

  it('hides Done badge when archived and hides actions button when pickingPinnedList', () => {
    const onOpenActions = vi.fn();
    const tree = ListRow({
      item: { ...sampleList, isArchived: true },
      isActive: false,
      isPinned: false,
      isShared: false,
      viewMode: 'simple',
      pickingPinnedList: true,
      showCompletedHint: true,
      onPress: vi.fn(),
      onOpenActions,
    });

    const isRecord = (value: unknown): value is Record<string, unknown> =>
      typeof value === 'object' && value !== null;
    const card = isRecord(tree) && isRecord(tree.props) ? { props: tree.props } : null;
    expect(card).not.toBeNull();
    expect(card?.props.accessibilityLabel).toBe('Show 🛒 Supermarket Run on the widget');
    expect(findFirst(tree, (el) => el.type === uiMocks.MoreHorizontal)).toBeNull();
    expect(
      findFirst(tree, (el) => el.props.accessibilityLabel === 'All tasks completed'),
    ).toBeNull();

    const cardOnLongPress = card?.props.onLongPress;
    expect(typeof cardOnLongPress).toBe('function');
    if (typeof cardOnLongPress === 'function') Reflect.apply(cardOnLongPress, undefined, []);
    expect(onOpenActions).not.toHaveBeenCalled();
  });

  it('renders #131 preview states in details view for the active list', () => {
    const emptyTree = ListRow({
      item: sampleList,
      isActive: true,
      isPinned: false,
      isShared: false,
      viewMode: 'details',
      pickingPinnedList: false,
      previewData: { openTasks: [], totalMainCount: 0, completedMainCount: 0 },
      onPress: vi.fn(),
      onOpenActions: vi.fn(),
    });
    expect(collectText(emptyTree)).toContain('No tasks in this list yet. Tap to add tasks!');

    const allDoneTree = ListRow({
      item: sampleList,
      isActive: true,
      isPinned: false,
      isShared: false,
      viewMode: 'details',
      pickingPinnedList: false,
      previewData: { openTasks: [], totalMainCount: 2, completedMainCount: 2 },
      onPress: vi.fn(),
      onOpenActions: vi.fn(),
    });
    expect(collectText(allDoneTree)).toContain('All done! Every task in this list is completed.');

    const previewTree = ListRow({
      item: sampleList,
      isActive: true,
      isPinned: false,
      isShared: false,
      viewMode: 'details',
      pickingPinnedList: false,
      previewData: {
        totalMainCount: 3,
        completedMainCount: 2,
        openTasks: [
          {
            task: {
              id: 't-1',
              listId: 'list-1',
              text: 'Buy apples',
              completed: false,
              createdAt: 1,
              priority: 'none',
              reminderSent: false,
              recurrence: 'none',
            },
            openSubtasks: [],
            completedSubtaskCount: 1,
          },
        ],
      },
      onPress: vi.fn(),
      onOpenActions: vi.fn(),
    });
    const previewText = collectText(previewTree).replace(/\s+/g, ' ');
    expect(previewText).toContain('TASKS IN THIS LIST ( 1 )');
    expect(previewText).toContain('Buy apples');
    expect(previewText).toContain('1 completed');
    expect(previewText).toContain('2 completed');
  });
});
