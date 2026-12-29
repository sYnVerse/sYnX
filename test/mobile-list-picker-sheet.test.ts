import { beforeEach, describe, expect, it, vi } from 'vitest';
import { collectText, findAll, findFirst, type El } from './helpers/jsxTree';
import type { TodoList } from '../shared';

function isEl(node: unknown): node is El {
  return (
    node !== null &&
    typeof node === 'object' &&
    !Array.isArray(node) &&
    'type' in node &&
    'props' in node &&
    node.props !== null &&
    typeof node.props === 'object' &&
    !Array.isArray(node.props)
  );
}

function expandJsxTree(node: unknown, hostTypes: ReadonlySet<unknown>): unknown {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map((child) => expandJsxTree(child, hostTypes));
  if (!isEl(node)) return node;
  if (typeof node.type === 'function' && !hostTypes.has(node.type)) {
    const rendered: unknown = Reflect.apply(node.type, undefined, [node.props]);
    return expandJsxTree(rendered, hostTypes);
  }
  if ('children' in node.props) {
    return {
      ...node,
      props: { ...node.props, children: expandJsxTree(node.props.children, hostTypes) },
    };
  }
  return node;
}

const mocks = vi.hoisted(() => {
  const hookState: any[] = [];
  let hookIdx = 0;

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useMemo: <T>(fn: () => T) => fn(),
    useState: (initial: unknown) => {
      const idx = hookIdx++;
      if (!(idx in hookState)) {
        hookState[idx] =
          typeof initial === 'function' ? Reflect.apply(initial, undefined, []) : initial;
      }
      const setState = (next: unknown) => {
        hookState[idx] =
          typeof next === 'function' ? Reflect.apply(next, undefined, [hookState[idx]]) : next;
      };
      return [hookState[idx], setState] as const;
    },
  };
  react.default = react;

  const View = function View() {
    return null;
  };
  const Text = function Text() {
    return null;
  };
  const TextInput = function TextInput() {
    return null;
  };
  const TouchableOpacity = function TouchableOpacity() {
    return null;
  };
  const ScrollView = function ScrollView() {
    return null;
  };
  const Icon = function Icon() {
    return null;
  };

  return {
    jsxRuntime,
    react,
    View,
    Text,
    TextInput,
    TouchableOpacity,
    ScrollView,
    Icon,
    resetHooks: () => {
      hookState.length = 0;
      hookIdx = 0;
    },
    beginRender: () => {
      hookIdx = 0;
    },
    theme: {
      cardBg: '#1E293B',
      cardActiveBg: '#1E2540',
      cardBorder: 'rgba(255, 255, 255, 0.08)',
      textPrimary: '#F8FAFC',
      textSecondary: '#CBD5E1',
      textMuted: '#94A3B8',
      accent: '#6366F1',
      inputBg: '#0F172A',
      inputBorder: '#334155',
      inputPlaceholder: '#64748B',
    },
  };
});

vi.mock('react', () => mocks.react);
vi.mock('../node_modules/react', () => mocks.react);
vi.mock('../node_modules/react/index.js', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-runtime.js', () => mocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-dev-runtime.js', () => mocks.jsxRuntime);
vi.mock('react-native', () => ({
  View: mocks.View,
  Text: mocks.Text,
  TextInput: mocks.TextInput,
  TouchableOpacity: mocks.TouchableOpacity,
  ScrollView: mocks.ScrollView,
  StyleSheet: {
    create: <T>(styles: T) => styles,
  },
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 16, left: 0, right: 0 }),
}));
vi.mock('lucide-react-native', () => ({
  Check: mocks.Icon,
  ChevronDown: mocks.Icon,
  FolderKanban: mocks.Icon,
  Plus: mocks.Icon,
  Search: mocks.Icon,
  X: mocks.Icon,
}));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({ theme: mocks.theme }),
}));
vi.mock('../mobile/src/components/MobileModal', () => ({
  MobileModal: ({ visible, children }: { visible: boolean; children?: unknown }) =>
    visible ? { type: 'MobileModal', props: { children } } : null,
}));

import { ListPickerSheet, filterPickerLists } from '../mobile/src/components/ListPickerSheet';
import { TasksHeaderTitle } from '../mobile/src/components/TasksHeaderTitle';

const sampleLists: TodoList[] = [
  {
    id: 'l-1',
    name: 'Groceries',
    ownerId: 'u-1',
    createdAt: 1,
    shareMode: 'private',
    isOwner: true,
    openTaskCount: 3,
  },
  {
    id: 'l-2',
    name: 'Work Sprint',
    ownerId: 'u-1',
    createdAt: 2,
    shareMode: 'private',
    isOwner: true,
    openTaskCount: 5,
  },
  {
    id: 'l-3',
    name: 'Family Trip',
    ownerId: 'u-2',
    createdAt: 3,
    shareMode: 'public_edit',
    isOwner: false,
    openTaskCount: 2,
  },
  {
    id: 'l-4',
    name: 'Old Archived List',
    ownerId: 'u-1',
    createdAt: 4,
    shareMode: 'private',
    isOwner: true,
    isArchived: true,
  },
];

describe('Mobile Lists & Tasks hub picker (#578)', () => {
  beforeEach(() => {
    mocks.resetHooks();
  });

  it('filters out archived lists and matches owned and shared lists case-insensitively', () => {
    const all = filterPickerLists(sampleLists, '');
    expect(all.owned.map((l) => l.id)).toEqual(['l-1', 'l-2']);
    expect(all.shared.map((l) => l.id)).toEqual(['l-3']);

    const filtered = filterPickerLists(sampleLists, '  trip ');
    expect(filtered.owned).toEqual([]);
    expect(filtered.shared.map((l) => l.id)).toEqual(['l-3']);
  });

  it('renders picker sheet groups, filters live, selects a list, and closes the sheet', () => {
    const onSelectList = vi.fn();
    const onClose = vi.fn();
    const onCreateList = vi.fn();
    const onOpenListsManager = vi.fn();

    const hostTypes = new Set<unknown>([
      mocks.View,
      mocks.Text,
      mocks.TextInput,
      mocks.TouchableOpacity,
      mocks.ScrollView,
      mocks.Icon,
    ]);
    const render = () => {
      mocks.beginRender();
      return expandJsxTree(
        ListPickerSheet({
          visible: true,
          onClose,
          lists: sampleLists,
          activeListId: 'l-1',
          onSelectList,
          onCreateList,
          onOpenListsManager,
        }),
        hostTypes,
      );
    };

    let tree = render();
    expect(collectText(tree)).toContain('MY LISTS');
    expect(collectText(tree)).toContain('SHARED WITH ME');
    expect(collectText(tree)).not.toContain('Old Archived List');

    const activeRow = findFirst(tree, (el) => el.props.testID === 'list-picker-item-l-1');
    expect(activeRow?.props.accessibilityState).toEqual({ selected: true });

    // Filter down to a nonexistent list -> empty message
    const searchInput = findFirst(tree, (el) => el.props.testID === 'list-picker-search')!;
    const onChangeText = searchInput.props.onChangeText;
    expect(typeof onChangeText).toBe('function');
    if (typeof onChangeText !== 'function') throw new Error('expected onChangeText');
    Reflect.apply(onChangeText, undefined, ['zzzz']);
    tree = render();
    expect(collectText(tree)).toContain('No matching lists found.');

    // Clear filter and select Work Sprint -> calls onSelectList and closes
    Reflect.apply(onChangeText, undefined, ['']);
    tree = render();
    const workRow = findFirst(tree, (el) => el.props.testID === 'list-picker-item-l-2')!;
    expect(typeof workRow.props.onPress).toBe('function');
    if (typeof workRow.props.onPress === 'function')
      Reflect.apply(workRow.props.onPress, undefined, []);
    expect(onSelectList).toHaveBeenCalledWith('l-2');
    expect(onClose).toHaveBeenCalledTimes(1);

    // Footer actions remain reachable
    const newBtn = findFirst(tree, (el) => el.props.testID === 'list-picker-new-list-btn')!;
    expect(typeof newBtn.props.onPress).toBe('function');
    if (typeof newBtn.props.onPress === 'function')
      Reflect.apply(newBtn.props.onPress, undefined, []);
    expect(onCreateList).toHaveBeenCalledTimes(1);

    const manageBtn = findFirst(tree, (el) => el.props.testID === 'list-picker-manage-btn')!;
    expect(typeof manageBtn.props.onPress).toBe('function');
    if (typeof manageBtn.props.onPress === 'function')
      Reflect.apply(manageBtn.props.onPress, undefined, []);
    expect(onOpenListsManager).toHaveBeenCalledTimes(1);
  });

  it('renders TasksHeaderTitle as tappable picker trigger on phones and static text on tablets', () => {
    const onPressPicker = vi.fn();
    const phoneTree = TasksHeaderTitle({
      title: 'Groceries',
      textStyle: { fontSize: 22 },
      onPressPicker,
    });
    const trigger = findFirst(phoneTree, (el) => el.props.testID === 'tasks-list-picker-trigger');
    expect(trigger).not.toBeNull();
    expect(trigger!.props.accessibilityLabel).toBe('Switch list. Current list: Groceries');
    const phoneTitleText = findFirst(phoneTree, (el) => el.type === mocks.Text);
    expect(phoneTitleText).not.toBeNull();
    expect(phoneTitleText!.props.numberOfLines).toBe(2);
    expect(phoneTitleText!.props.ellipsizeMode).toBe('tail');
    expect(typeof trigger!.props.onPress).toBe('function');
    if (typeof trigger!.props.onPress === 'function')
      Reflect.apply(trigger!.props.onPress, undefined, []);
    expect(onPressPicker).toHaveBeenCalledTimes(1);

    const tabletTree = TasksHeaderTitle({
      title: 'Groceries',
      textStyle: { fontSize: 22 },
    });
    expect(findAll(tabletTree, (el) => el.props.testID === 'tasks-list-picker-trigger')).toEqual(
      [],
    );
    expect(collectText(tabletTree)).toContain('Groceries');
  });
});
