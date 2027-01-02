import { describe, expect, it, vi } from 'vitest';
import { collectText, findAll, findFirst, flattenStyle } from './helpers/jsxTree';
import type { TodoItem } from '../shared';

const mocks = vi.hoisted(() => {
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const isInitializer = (value: unknown): value is () => unknown => typeof value === 'function';
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: (initial: unknown) => [isInitializer(initial) ? initial() : initial, () => {}],
    useRef: (initial: unknown) => ({ current: initial }),
    useMemo: <T>(factory: () => T) => factory(),
    useEffect: () => {},
    useLayoutEffect: () => {},
  };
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
  const AnimatedView = function AnimatedView() {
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
    TouchableOpacity,
    AnimatedView,
    Icon,
    theme: {
      cardBg: '#1E293B',
      cardActiveBg: '#1E2540',
      cardBorder: 'rgba(255, 255, 255, 0.08)',
      textPrimary: '#F8FAFC',
      textSecondary: '#CBD5E1',
      textMuted: '#94A3B8',
      accent: '#6366F1',
      accentLight: 'rgba(99, 102, 241, 0.15)',
      inputBg: '#0F172A',
      danger: '#EF4444',
      warning: '#F59E0B',
      success: '#22C55E',
      shadowColor: '#000000',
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
  TouchableOpacity: mocks.TouchableOpacity,
  ActivityIndicator: mocks.Icon,
  Animated: {
    View: mocks.AnimatedView,
    Value: class {
      setValue() {}
    },
    spring: () => ({ start: () => {} }),
  },
  PanResponder: {
    create: (cfg: Record<string, unknown>) => ({ panHandlers: cfg }),
  },
  StyleSheet: {
    create: <T>(styles: T) => styles,
  },
}));
vi.mock('lucide-react-native', () => ({
  Check: mocks.Icon,
  ChevronDown: mocks.Icon,
  ChevronRight: mocks.Icon,
  Clock: mocks.Icon,
  ListTree: mocks.Icon,
  Play: mocks.Icon,
  Repeat: mocks.Icon,
  Bell: mocks.Icon,
  Plus: mocks.Icon,
  GripVertical: mocks.Icon,
}));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    theme: mocks.theme,
    resolvedMode: 'dark',
    isChristmasTheme: false,
    festiveAnimationsActive: false,
  }),
}));
vi.mock('../mobile/src/hooks/useTimeFormatPreference', () => ({
  useTimeFormatPreference: () => ({ use24Hour: false }),
}));
vi.mock('../mobile/src/components/ChristmasSparkleBurst', () => ({
  ChristmasSparkleBurst: () => null,
}));

import { TaskRow } from '../mobile/src/components/TaskRow';
import { typography } from '../mobile/src/theme/theme';

const LONG_TITLE =
  'Coordinate final architecture review notes across web, mobile, backend Workers, and Wear OS companion before release cutover';

function makeTask(overrides: Partial<TodoItem> = {}): TodoItem {
  return {
    id: 'task-long-1',
    listId: 'list-1',
    text: LONG_TITLE,
    completed: false,
    createdAt: 1_700_000_000_000,
    priority: 'none',
    reminderSent: false,
    recurrence: 'none',
    ...overrides,
  };
}

function invokeProp(
  node: { props: Record<string, unknown> },
  propName: string,
  ...args: unknown[]
): unknown {
  const fn = node.props[propName];
  if (typeof fn !== 'function') {
    throw new Error(`Expected prop ${propName} to be a function`);
  }
  return Reflect.apply(fn, undefined, args);
}

describe('TaskRow single-line title truncation (#579)', () => {
  it('truncates long task titles to one line with trailing ellipsis without shrinking font size', () => {
    const onEdit = vi.fn();
    const item = makeTask();
    const tree = TaskRow({
      item,
      canEdit: true,
      isOwner: true,
      isPending: false,
      onToggleCompleted: vi.fn(),
      onEdit,
      onToggleStart: vi.fn(),
    });

    const titleNode = findFirst(
      tree,
      (el) => el.type === mocks.Text && collectText(el).includes(LONG_TITLE),
    );
    expect(titleNode).not.toBeNull();
    expect(titleNode!.props.numberOfLines).toBe(1);
    expect(titleNode!.props.ellipsizeMode).toBe('tail');
    expect(flattenStyle(titleNode!.props.style).fontSize).toBe(typography.md);

    // Content column shrinks cleanly on narrow phones next to action buttons.
    const contentContainer = findFirst(
      tree,
      (el) =>
        el.type === mocks.View &&
        flattenStyle(el.props.style).flex === 1 &&
        flattenStyle(el.props.style).minWidth === 0,
    );
    expect(contentContainer).not.toBeNull();

    // Tapping the row still opens the task editor with the full text intact.
    const rowBtn = findFirst(tree, (el) => el.props.testID === `task-row-${item.id}`);
    expect(rowBtn).not.toBeNull();
    expect(rowBtn!.props.accessibilityLabel).toBe(`Edit task ${LONG_TITLE}`);
    expect(flattenStyle(rowBtn!.props.style).paddingVertical).toBe(8);
    invokeProp(rowBtn!, 'onPress');
    expect(onEdit).toHaveBeenCalledWith(item);

    // Compact checkbox layout keeps a 44pt tap target via hitSlop.
    const checkboxBtn = findFirst(tree, (el) => el.props.accessibilityRole === 'checkbox');
    expect(checkboxBtn).not.toBeNull();
    const cbStyle = flattenStyle(checkboxBtn!.props.style);
    expect(cbStyle.width).toBe(26);
    expect(cbStyle.height).toBe(26);
    expect(checkboxBtn!.props.hitSlop).toEqual({ top: 9, bottom: 9, left: 9, right: 9 });

    // Play, add-subtask, and drag handle are absent from the default row.
    expect(
      findFirst(tree, (el) => el.props.accessibilityLabel === `Start timer for ${LONG_TITLE}`),
    ).toBeNull();
    expect(findFirst(tree, (el) => el.props.testID === `task-add-subtask-${item.id}`)).toBeNull();
    expect(findFirst(tree, (el) => el.props.accessibilityRole === 'adjustable')).toBeNull();

    // Drag handle renders as a touchable control with compact box + 44pt hitSlop only in reorder mode.
    const onRowLayout = vi.fn();
    const reorderTree = TaskRow({
      item,
      canEdit: true,
      isOwner: true,
      isPending: false,
      canDragReorder: true,
      reorderMode: true,
      onRowLayout,
      onToggleCompleted: vi.fn(),
      onEdit: vi.fn(),
    });
    const handle = findFirst(reorderTree, (el) => el.props.accessibilityRole === 'adjustable');
    expect(handle).not.toBeNull();
    expect(handle!.type).toBe(mocks.TouchableOpacity);
    expect(handle!.props.testID).toBe(`task-drag-handle-${item.id}`);
    const handleStyle = flattenStyle(handle!.props.style);
    expect(handleStyle.width).toBe(28);
    expect(handleStyle.height).toBe(28);
    expect(handle!.props.hitSlop).toEqual({ top: 8, bottom: 8, left: 8, right: 8 });
    expect(typeof handle!.props.onStartShouldSetPanResponder).toBe('function');

    // In reorder mode, row describes reordering and both row and checkbox expose disabled state.
    const reorderRow = findFirst(reorderTree, (el) => el.props.testID === `task-row-${item.id}`);
    expect(reorderRow).not.toBeNull();
    expect(reorderRow!.props.accessibilityLabel).toBe(`Reorder task ${LONG_TITLE}`);
    expect(reorderRow!.props.accessibilityState).toEqual({ disabled: true });
    const reorderCheckbox = findFirst(
      reorderTree,
      (el) => el.props.accessibilityRole === 'checkbox',
    );
    expect(reorderCheckbox).not.toBeNull();
    expect(reorderCheckbox!.props.accessibilityState).toEqual({ checked: false, disabled: true });

    // Outer Animated.View reports measured layout height for height-based drag math.
    const layoutNode = findFirst(reorderTree, (el) => typeof el.props.onLayout === 'function');
    expect(layoutNode).not.toBeNull();
    invokeProp(layoutNode!, 'onLayout', {
      nativeEvent: { layout: { height: 74 } },
    });
    expect(onRowLayout).toHaveBeenCalledWith(item.id, 74);

    // Subtask reorder row also announces reordering rather than editing.
    const subtaskReorderTree = TaskRow({
      item: makeTask({ id: 'sub-reorder', parentId: item.id }),
      isSubtask: true,
      parentTitle: 'Parent',
      canEdit: true,
      isOwner: true,
      isPending: false,
      canDragReorder: true,
      reorderMode: true,
      onToggleCompleted: vi.fn(),
      onEdit: vi.fn(),
    });
    const subReorderRow = findFirst(
      subtaskReorderTree,
      (el) => el.props.testID === 'task-row-sub-reorder',
    );
    expect(subReorderRow!.props.accessibilityLabel).toBe(`Reorder subtask ${LONG_TITLE} of Parent`);
  });

  it('keeps subtask, completed, search-highlighted, and selection rows usable with 1-line ellipsis', () => {
    const subtask = makeTask({ id: 'sub-1', parentId: 'task-long-1', completed: true });
    const onToggleSelect = vi.fn();

    const subtaskTree = TaskRow({
      item: subtask,
      canEdit: true,
      isOwner: true,
      isPending: false,
      isSubtask: true,
      parentTitle: 'Parent task',
      searchQuery: 'architecture',
      selectionMode: true,
      isSelected: true,
      isSelectable: true,
      onToggleSelect,
      onToggleCompleted: vi.fn(),
      onEdit: vi.fn(),
    });

    const titleNodes = findAll(
      subtaskTree,
      (el) => el.type === mocks.Text && el.props.numberOfLines === 1,
    );
    expect(titleNodes.length).toBeGreaterThanOrEqual(1);
    const titleNode = titleNodes[0];
    expect(titleNode.props.ellipsizeMode).toBe('tail');
    const style = flattenStyle(titleNode.props.style);
    expect(style.fontSize).toBe(typography.sm);
    expect(style.textDecorationLine).toBe('line-through');
    expect(findFirst(titleNode, (el) => el.props.testID === 'task-row-title-highlight')).not.toBe(
      null,
    );

    const rowBtn = findFirst(subtaskTree, (el) => el.props.testID === `task-row-${subtask.id}`);
    expect(flattenStyle(rowBtn!.props.style).paddingVertical).toBe(6);
    invokeProp(rowBtn!, 'onPress');
    expect(onToggleSelect).toHaveBeenCalledWith(subtask);
  });

  it('disables the stop-timer pill and subtask expand toggle in reorder mode', () => {
    const onToggleStart = vi.fn();
    const onToggleSubtasksExpanded = vi.fn();
    const item = makeTask({
      id: 'task-reorder-guards',
      startedAt: 1_700_000_000_000,
      subtasks: [makeTask({ id: 'sub-a', parentId: 'task-reorder-guards', text: 'Sub A' })],
    });

    // Normal mode keeps both controls interactive.
    const normalTree = TaskRow({
      item,
      canEdit: true,
      isOwner: true,
      isPending: false,
      reorderMode: false,
      onToggleCompleted: vi.fn(),
      onEdit: vi.fn(),
      onToggleStart,
      onToggleSubtasksExpanded,
    });
    const normalStopBtn = findFirst(
      normalTree,
      (el) =>
        el.type === mocks.TouchableOpacity &&
        typeof el.props.accessibilityLabel === 'string' &&
        el.props.accessibilityLabel.startsWith('Stop timer for '),
    );
    expect(normalStopBtn).not.toBeNull();
    const normalSubtaskToggle = findFirst(
      normalTree,
      (el) => el.props.testID === `task-subtask-toggle-${item.id}`,
    );
    expect(normalSubtaskToggle).not.toBeNull();
    expect(normalSubtaskToggle!.props.disabled).toBe(false);
    expect(normalSubtaskToggle!.props.accessibilityState).toEqual({
      expanded: false,
      disabled: false,
    });

    // Reorder mode renders the timer badge non-interactively and disables the subtask toggle.
    const reorderTree = TaskRow({
      item,
      canEdit: true,
      isOwner: true,
      isPending: false,
      reorderMode: true,
      onToggleCompleted: vi.fn(),
      onEdit: vi.fn(),
      onToggleStart,
      onToggleSubtasksExpanded,
    });
    const reorderStopBtn = findFirst(
      reorderTree,
      (el) =>
        el.type === mocks.TouchableOpacity &&
        typeof el.props.accessibilityLabel === 'string' &&
        el.props.accessibilityLabel.startsWith('Stop timer for '),
    );
    expect(reorderStopBtn).toBeNull();

    const reorderSubtaskToggle = findFirst(
      reorderTree,
      (el) => el.props.testID === `task-subtask-toggle-${item.id}`,
    );
    expect(reorderSubtaskToggle).not.toBeNull();
    expect(reorderSubtaskToggle!.props.disabled).toBe(true);
    expect(reorderSubtaskToggle!.props.accessibilityState).toEqual({
      expanded: false,
      disabled: true,
    });
    invokeProp(reorderSubtaskToggle!, 'onPress');
    expect(onToggleSubtasksExpanded).not.toHaveBeenCalled();
  });
});
