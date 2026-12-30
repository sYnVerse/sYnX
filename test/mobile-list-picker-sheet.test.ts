import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collectText, findAll, findFirst, type El } from './helpers/jsxTree';
import type { TodoList } from '../shared';

function expandJsxTree(node: unknown, hostTypes: ReadonlySet<unknown>): unknown {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map((child) => expandJsxTree(child, hostTypes));
  const el = node as El;
  if (typeof el.type === 'function' && !hostTypes.has(el.type)) {
    const rendered = (el.type as (props: Record<string, unknown>) => unknown)(el.props ?? {});
    return expandJsxTree(rendered, hostTypes);
  }
  if (el.props && 'children' in el.props) {
    return {
      ...el,
      props: { ...el.props, children: expandJsxTree(el.props.children, hostTypes) },
    };
  }
  return el;
}

const mocks = vi.hoisted(() => {
  const hookState: unknown[] = [];
  const effects: { deps?: unknown[]; cleanup?: () => void; fn: () => void | (() => void) }[] = [];
  let pendingEffects: number[] = [];
  let hookIdx = 0;
  let effectIdx = 0;
  const platform = { OS: 'android' as 'android' | 'ios' };

  const isSameDeps = (a?: unknown[], b?: unknown[]) => {
    if (!a || !b) return false;
    if (a.length !== b.length) return false;
    return a.every((item, i) => Object.is(item, b[i]));
  };

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useMemo: <T>(fn: () => T, deps?: unknown[]) => {
      const idx = hookIdx++;
      const prev = hookState[idx] as { value: T; deps?: unknown[] } | undefined;
      if (!prev || !isSameDeps(prev.deps, deps)) {
        const value = fn();
        hookState[idx] = { value, deps };
        return value;
      }
      return prev.value;
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps?: unknown[]) => {
      const idx = hookIdx++;
      const prev = hookState[idx] as { value: T; deps?: unknown[] } | undefined;
      if (!prev || !isSameDeps(prev.deps, deps)) {
        hookState[idx] = { value: fn, deps };
        return fn;
      }
      return prev.value;
    },
    useRef: <T>(initial: T) => {
      const idx = hookIdx++;
      if (!(idx in hookState)) {
        hookState[idx] = { current: initial };
      }
      return hookState[idx] as { current: T };
    },
    useState: (initial: unknown) => {
      const idx = hookIdx++;
      if (!(idx in hookState)) {
        hookState[idx] = typeof initial === 'function' ? (initial as () => unknown)() : initial;
      }
      const setState = (next: unknown) => {
        hookState[idx] =
          typeof next === 'function' ? (next as (prev: unknown) => unknown)(hookState[idx]) : next;
      };
      return [hookState[idx], setState] as const;
    },
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
      const idx = effectIdx++;
      const prev = effects[idx];
      if (!prev || !isSameDeps(prev.deps, deps)) {
        effects[idx] = { deps, cleanup: prev?.cleanup, fn };
        pendingEffects.push(idx);
      }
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
  const MobileModal = function MobileModal() {
    return null;
  };

  return {
    jsxRuntime,
    react,
    platform,
    View,
    Text,
    TextInput,
    TouchableOpacity,
    ScrollView,
    Icon,
    MobileModal,
    resetHooks: () => {
      effects.forEach((eff) => eff?.cleanup?.());
      effects.length = 0;
      pendingEffects = [];
      hookState.length = 0;
      hookIdx = 0;
      effectIdx = 0;
    },
    beginRender: () => {
      hookIdx = 0;
      effectIdx = 0;
    },
    flushEffects: () => {
      const batch = pendingEffects.splice(0);
      for (const idx of batch) {
        const eff = effects[idx];
        if (!eff) continue;
        eff.cleanup?.();
        eff.cleanup = eff.fn() || undefined;
      }
    },
    unmount: () => {
      effects.forEach((eff) => eff?.cleanup?.());
      effects.length = 0;
      pendingEffects = [];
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
  Platform: mocks.platform,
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
  MobileModal: mocks.MobileModal,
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

const hostTypes = new Set<unknown>([
  mocks.MobileModal,
  mocks.View,
  mocks.Text,
  mocks.TextInput,
  mocks.TouchableOpacity,
  mocks.ScrollView,
  mocks.Icon,
]);

function renderSheet(props: {
  visible: boolean;
  onClose: () => void;
  onSelectList?: (id: string) => void;
  onCreateList?: () => void;
  onOpenListsManager?: () => void;
}) {
  mocks.beginRender();
  const tree = expandJsxTree(
    ListPickerSheet({
      visible: props.visible,
      onClose: props.onClose,
      lists: sampleLists,
      activeListId: 'l-1',
      onSelectList: props.onSelectList ?? vi.fn(),
      onCreateList: props.onCreateList,
      onOpenListsManager: props.onOpenListsManager,
    }),
    hostTypes,
  );
  mocks.flushEffects();
  return tree;
}

describe('Mobile Lists & Tasks hub picker (#578, #610)', () => {
  beforeEach(() => {
    mocks.platform.OS = 'android';
    mocks.resetHooks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    mocks.unmount();
    vi.useRealTimers();
  });

  it('filters out archived lists and matches owned and shared lists case-insensitively', () => {
    const all = filterPickerLists(sampleLists, '');
    expect(all.owned.map((l) => l.id)).toEqual(['l-1', 'l-2']);
    expect(all.shared.map((l) => l.id)).toEqual(['l-3']);

    const filtered = filterPickerLists(sampleLists, '  trip ');
    expect(filtered.owned).toEqual([]);
    expect(filtered.shared.map((l) => l.id)).toEqual(['l-3']);
  });

  it('keeps MobileModal mounted when visible is false for clean native dismissal', () => {
    const tree = renderSheet({ visible: false, onClose: vi.fn() });
    const modal = findFirst(tree, (el) => el.type === mocks.MobileModal);
    expect(modal).not.toBeNull();
    expect(modal!.props.visible).toBe(false);
  });

  it('renders picker sheet groups, filters live, selects a list, and closes the sheet', () => {
    const onSelectList = vi.fn();
    const onClose = vi.fn();

    let tree = renderSheet({ visible: true, onClose, onSelectList });
    expect(collectText(tree)).toContain('MY LISTS');
    expect(collectText(tree)).toContain('SHARED WITH ME');
    expect(collectText(tree)).not.toContain('Old Archived List');

    const activeRow = findFirst(tree, (el) => el.props.testID === 'list-picker-item-l-1');
    expect(activeRow?.props.accessibilityState).toEqual({ selected: true });

    // Filter down to a nonexistent list -> empty message
    const searchInput = findFirst(tree, (el) => el.props.testID === 'list-picker-search')!;
    (searchInput.props.onChangeText as (v: string) => void)('zzzz');
    tree = renderSheet({ visible: true, onClose, onSelectList });
    expect(collectText(tree)).toContain('No matching lists found.');

    // Clear filter and select Work Sprint -> calls onSelectList and closes
    (searchInput.props.onChangeText as (v: string) => void)('');
    tree = renderSheet({ visible: true, onClose, onSelectList });
    const workRow = findFirst(tree, (el) => el.props.testID === 'list-picker-item-l-2')!;
    (workRow.props.onPress as () => void)();
    expect(onSelectList).toHaveBeenCalledWith('l-2');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    { testID: 'list-picker-new-list-btn', label: 'New list', a11y: 'Create new list' },
    {
      testID: 'list-picker-manage-btn',
      label: 'All lists & views',
      a11y: 'All lists and smart views',
    },
  ])(
    'Android: $label closes immediately, guards double-taps, and fires once after post-close delay (#610)',
    ({ testID, label, a11y }) => {
      const onClose = vi.fn();
      const onCreateList = vi.fn();
      const onOpenListsManager = vi.fn();
      const onSelectList = vi.fn();
      const expectedFn = testID === 'list-picker-new-list-btn' ? onCreateList : onOpenListsManager;
      const otherFn = testID === 'list-picker-new-list-btn' ? onOpenListsManager : onCreateList;

      const tree = renderSheet({
        visible: true,
        onClose,
        onSelectList,
        onCreateList,
        onOpenListsManager,
      });
      const btn = findFirst(tree, (el) => el.props.testID === testID)!;
      expect(collectText(btn).trim()).toBe(label);
      expect(btn.props.accessibilityLabel).toBe(a11y);

      // Tap footer action: closes immediately, does NOT run action synchronously
      (btn.props.onPress as () => void)();
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(expectedFn).not.toHaveBeenCalled();

      // Double-taps, tapping the other footer button, selecting a row, or closing again are ignored
      (btn.props.onPress as () => void)();
      const otherBtn = findFirst(
        tree,
        (el) =>
          el.props.testID ===
          (testID === 'list-picker-new-list-btn'
            ? 'list-picker-manage-btn'
            : 'list-picker-new-list-btn'),
      )!;
      (otherBtn.props.onPress as () => void)();
      const row = findFirst(tree, (el) => el.props.testID === 'list-picker-item-l-2')!;
      (row.props.onPress as () => void)();
      const modalBeforeClose = findFirst(tree, (el) => el.type === mocks.MobileModal)!;
      (modalBeforeClose.props.onRequestClose as () => void)();
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onSelectList).not.toHaveBeenCalled();
      expect(otherFn).not.toHaveBeenCalled();

      // Transition visible -> false; Android ignores onDismiss and waits full 200ms
      const closedTree = renderSheet({
        visible: false,
        onClose,
        onSelectList,
        onCreateList,
        onOpenListsManager,
      });
      const modalAfterClose = findFirst(closedTree, (el) => el.type === mocks.MobileModal)!;
      (modalAfterClose.props.onDismiss as () => void)();
      expect(expectedFn).not.toHaveBeenCalled();

      vi.advanceTimersByTime(199);
      expect(expectedFn).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      expect(expectedFn).toHaveBeenCalledTimes(1);
      expect(otherFn).not.toHaveBeenCalled();

      // Subsequent timer advance or onDismiss does not double-fire
      (modalAfterClose.props.onDismiss as () => void)();
      vi.advanceTimersByTime(1000);
      expect(expectedFn).toHaveBeenCalledTimes(1);
    },
  );

  it('Android: cleans up pending timer on unmount and clears stale action on reopen (#610)', () => {
    const onClose = vi.fn();
    const onCreateList = vi.fn();

    // Case 1: Unmount before timer finishes -> never invokes callback
    const tree = renderSheet({ visible: true, onClose, onCreateList });
    const btn = findFirst(tree, (el) => el.props.testID === 'list-picker-new-list-btn')!;
    (btn.props.onPress as () => void)();
    renderSheet({ visible: false, onClose, onCreateList });
    mocks.unmount();
    vi.advanceTimersByTime(1000);
    expect(onCreateList).not.toHaveBeenCalled();

    // Case 2: Reopen before timer finishes -> cancels pending action
    mocks.resetHooks();
    const reopenTree = renderSheet({ visible: true, onClose, onCreateList });
    const reopenBtn = findFirst(
      reopenTree,
      (el) => el.props.testID === 'list-picker-new-list-btn',
    )!;
    (reopenBtn.props.onPress as () => void)();
    renderSheet({ visible: false, onClose, onCreateList });
    renderSheet({ visible: true, onClose, onCreateList });
    vi.advanceTimersByTime(1000);
    expect(onCreateList).not.toHaveBeenCalled();
  });

  it('iOS: runs pending footer action once from onDismiss and cancels fallback timer (#610)', () => {
    mocks.platform.OS = 'ios';
    const onClose = vi.fn();
    const onCreateList = vi.fn();

    const tree = renderSheet({ visible: true, onClose, onCreateList });
    const btn = findFirst(tree, (el) => el.props.testID === 'list-picker-new-list-btn')!;
    (btn.props.onPress as () => void)();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onCreateList).not.toHaveBeenCalled();

    const closedTree = renderSheet({ visible: false, onClose, onCreateList });
    const modal = findFirst(closedTree, (el) => el.type === mocks.MobileModal)!;
    (modal.props.onDismiss as () => void)();
    expect(onCreateList).toHaveBeenCalledTimes(1);

    // Fallback timer and duplicate onDismiss do not double-fire
    (modal.props.onDismiss as () => void)();
    vi.advanceTimersByTime(1000);
    expect(onCreateList).toHaveBeenCalledTimes(1);
  });

  it('iOS: falls back to safety timer if onDismiss does not fire (#610)', () => {
    mocks.platform.OS = 'ios';
    const onClose = vi.fn();
    const onOpenListsManager = vi.fn();

    const tree = renderSheet({ visible: true, onClose, onOpenListsManager });
    const btn = findFirst(tree, (el) => el.props.testID === 'list-picker-manage-btn')!;
    (btn.props.onPress as () => void)();

    const closedTree = renderSheet({ visible: false, onClose, onOpenListsManager });
    const modal = findFirst(closedTree, (el) => el.type === mocks.MobileModal)!;

    vi.advanceTimersByTime(599);
    expect(onOpenListsManager).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onOpenListsManager).toHaveBeenCalledTimes(1);

    // Late onDismiss does not double-fire
    (modal.props.onDismiss as () => void)();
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
    (trigger!.props.onPress as () => void)();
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
