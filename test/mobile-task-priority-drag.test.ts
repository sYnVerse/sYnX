import { describe, it, expect, vi } from 'vitest';
import {
  applyOptimisticTaskPriority,
  canDragTaskForPriority,
  canDragTaskToReorder,
  isTaskOrderFixedBySort,
  PRIORITY_LEVELS_DESC,
  resolveListReorderDragOutcome,
  resolvePriorityFromVerticalOffset,
  resolvePriorityModeDragOutcome,
  sortTasks,
  type TodoItem,
} from '../shared';

function makeTask(overrides: Partial<TodoItem> & Pick<TodoItem, 'id'>): TodoItem {
  return {
    listId: 'list-1',
    text: `Task ${overrides.id}`,
    completed: false,
    createdAt: 1_700_000_000_000,
    priority: 'none',
    reminderSent: false,
    recurrence: 'none',
    ...overrides,
  };
}

describe('mobile drag-and-drop task priority helpers (#109)', () => {
  it('allows dragging only editable, incomplete top-level tasks in priority sort', () => {
    const topLevel = makeTask({ id: 't-1', priority: 'low' });
    expect(canDragTaskForPriority({ canEdit: true, sortMode: 'priority', task: topLevel })).toBe(
      true,
    );

    // Subtasks cannot be dragged across parent priority buckets (#109 decision)
    const subtask = makeTask({ id: 'sub-1', parentId: 't-1', priority: 'low' });
    expect(canDragTaskForPriority({ canEdit: true, sortMode: 'priority', task: subtask })).toBe(
      false,
    );

    // Completed, pending-delete, read-only, and non-priority sort modes disable drag
    expect(
      canDragTaskForPriority({
        canEdit: true,
        sortMode: 'priority',
        task: { ...topLevel, completed: true },
      }),
    ).toBe(false);
    expect(
      canDragTaskForPriority({
        canEdit: true,
        sortMode: 'priority',
        task: { ...topLevel, pendingDelete: true },
      }),
    ).toBe(false);
    expect(canDragTaskForPriority({ canEdit: false, sortMode: 'priority', task: topLevel })).toBe(
      false,
    );
    expect(canDragTaskForPriority({ canEdit: true, sortMode: 'reminder', task: topLevel })).toBe(
      false,
    );
    expect(canDragTaskForPriority({ canEdit: true, sortMode: 'created', task: topLevel })).toBe(
      false,
    );
    expect(
      canDragTaskForPriority({ canEdit: true, sortMode: 'alphabetical', task: topLevel }),
    ).toBe(false);
  });

  it('maps vertical drag offsets to priority levels and clamps within High..None', () => {
    expect(PRIORITY_LEVELS_DESC).toEqual(['high', 'medium', 'low', 'none']);

    // Small movement stays at current priority
    expect(resolvePriorityFromVerticalOffset('low', -12)).toBe('low');
    expect(resolvePriorityFromVerticalOffset('low', 12)).toBe('low');

    // Dragging up increases priority (none -> low -> medium -> high)
    expect(resolvePriorityFromVerticalOffset('none', -44)).toBe('low');
    expect(resolvePriorityFromVerticalOffset('none', -88)).toBe('medium');
    expect(resolvePriorityFromVerticalOffset('none', -140)).toBe('high');
    // Clamps at High
    expect(resolvePriorityFromVerticalOffset('high', -200)).toBe('high');

    // Dragging down decreases priority (high -> medium -> low -> none)
    expect(resolvePriorityFromVerticalOffset('high', 44)).toBe('medium');
    expect(resolvePriorityFromVerticalOffset('high', 88)).toBe('low');
    expect(resolvePriorityFromVerticalOffset('high', 140)).toBe('none');
    // Clamps at None
    expect(resolvePriorityFromVerticalOffset('none', 200)).toBe('none');
  });

  it('optimistically updates cached priority and immediately re-sorts in priority mode', () => {
    const tasks: TodoItem[] = [
      makeTask({ id: 'med', text: 'Medium task', priority: 'medium', createdAt: 100 }),
      makeTask({ id: 'low', text: 'Low task', priority: 'low', createdAt: 200 }),
      makeTask({ id: 'none', text: 'None task', priority: 'none', createdAt: 300 }),
    ];

    const updated = applyOptimisticTaskPriority(tasks, 'none', 'high');
    expect(updated?.find((t) => t.id === 'none')?.priority).toBe('high');
    expect(tasks.find((t) => t.id === 'none')?.priority).toBe('none');

    const sorted = sortTasks(updated ?? [], 'priority');
    expect(sorted.map((t) => t.id)).toEqual(['none', 'med', 'low']);
  });

  it('reverts the optimistic priority change cleanly when restoring a pre-drop snapshot after failure', () => {
    const initialTasks: TodoItem[] = [
      makeTask({ id: 't-1', text: 'Task 1', priority: 'low', createdAt: 100 }),
      makeTask({ id: 't-2', text: 'Task 2', priority: 'medium', createdAt: 200 }),
    ];
    let cache: TodoItem[] | undefined = initialTasks;
    const invalidateQueries = vi.fn();

    // Simulate handlePriorityDragEnd snapshot -> optimistic apply -> onError rollback
    const previousSnapshot = cache;
    cache = applyOptimisticTaskPriority(cache, 't-1', 'high');
    expect(cache?.find((t) => t.id === 't-1')?.priority).toBe('high');
    expect(cache?.find((t) => t.id === 't-2')?.priority).toBe('medium');

    const onError = () => {
      if (previousSnapshot !== undefined) {
        cache = previousSnapshot;
      }
      invalidateQueries(['todos', 'list-1']);
    };
    onError();

    expect(cache).toBe(previousSnapshot);
    expect(cache?.find((t) => t.id === 't-1')?.priority).toBe('low');
    expect(invalidateQueries).toHaveBeenCalledWith(['todos', 'list-1']);
  });

  it('claims the touch on the TaskRow grip but starts a drag only once the vertical threshold is exceeded', async () => {
    vi.resetModules();
    let capturedHandlers: Record<string, (...args: any[]) => any> | null = null;

    const createElement = (
      type: unknown,
      props: Record<string, any> | null,
      ...children: unknown[]
    ) => ({
      type,
      props: { ...(props ?? {}), children },
    });

    const useRef = <T>(initial: T) => ({ current: initial });
    const isInitializer = <T>(value: T | (() => T)): value is () => T =>
      typeof value === 'function';
    const useState = <T>(init: T | (() => T)) => [isInitializer(init) ? init() : init, vi.fn()];
    const useMemo = <T>(factory: () => T) => factory();
    const useEffect = () => {};
    const useSyncExternalStore = <T>(
      _subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => T,
    ) => getSnapshot();
    // Layout effects run right away in this render-once harness.
    const useLayoutEffect = (effect: () => void) => {
      effect();
    };

    const reactStub = {
      default: {
        createElement,
        useRef,
        useState,
        useMemo,
        useEffect,
        useSyncExternalStore,
        useLayoutEffect,
      },
      createElement,
      useRef,
      useState,
      useMemo,
      useEffect,
      useSyncExternalStore,
      useLayoutEffect,
    };
    const jsxStub = {
      jsx: createElement,
      jsxs: createElement,
      jsxDEV: createElement,
      Fragment: 'Fragment',
    };
    const reactNativeStub = {
      ActivityIndicator: 'ActivityIndicator',
      View: 'View',
      Text: 'Text',
      TouchableOpacity: 'TouchableOpacity',
      StyleSheet: { create: (s: any) => s },
      Animated: {
        Value: class {
          setValue = vi.fn();
        },
        View: 'AnimatedView',
        spring: () => ({ start: vi.fn() }),
      },
      PanResponder: {
        create: (config: Record<string, (...args: any[]) => any>) => {
          capturedHandlers = config;
          return { panHandlers: config };
        },
      },
    };
    const Icon = () => null;
    const iconsStub = {
      Check: Icon,
      Clock: Icon,
      ListTree: Icon,
      Repeat: Icon,
      Bell: Icon,
      Plus: Icon,
      GripVertical: Icon,
    };

    const reactPaths = ['react', '../node_modules/react', '../node_modules/react/index.js'];
    const jsxPaths = [
      'react/jsx-runtime',
      '../node_modules/react/jsx-runtime',
      '../node_modules/react/jsx-runtime.js',
      'react/jsx-dev-runtime',
      '../node_modules/react/jsx-dev-runtime',
      '../node_modules/react/jsx-dev-runtime.js',
    ];
    const rnPaths = [
      'react-native',
      '../node_modules/react-native',
      '../node_modules/react-native/index.js',
    ];
    const iconPaths = [
      'lucide-react-native',
      '../node_modules/lucide-react-native',
      '../node_modules/lucide-react-native/dist/cjs/lucide-react-native.js',
    ];

    for (const p of reactPaths) vi.doMock(p, () => reactStub);
    for (const p of jsxPaths) vi.doMock(p, () => jsxStub);
    for (const p of rnPaths) vi.doMock(p, () => reactNativeStub);
    for (const p of iconPaths) vi.doMock(p, () => iconsStub);
    vi.doMock('expo-localization', () => ({
      getCalendars: () => [{ uses24hourClock: null }],
    }));
    vi.doMock('../mobile/src/context/ThemeContext', () => ({
      useTheme: () => ({
        theme: {
          cardBg: '#111',
          cardBorder: '#222',
          accent: '#3b82f6',
          accentLight: '#dbeafe',
          shadowColor: '#000',
          checkboxBorder: '#666',
          textPrimary: '#fff',
          textSecondary: '#aaa',
          textMuted: '#888',
          inputBg: '#1a1a1a',
          danger: '#ef4444',
          priorityHigh: '#ef4444',
          priorityMedium: '#f59e0b',
          priorityLow: '#3b82f6',
        },
      }),
    }));
    vi.doMock('../mobile/src/theme/theme', () => ({
      typography: { xs: 11, sm: 13, md: 15 },
      MIN_TOUCH_TARGET: 44,
    }));
    vi.doMock('../mobile/src/utils/format', () => ({
      formatReminderPillLabel: () => '',
      priorityColor: () => '#f59e0b',
    }));

    const { TaskRow } = await import('../mobile/src/components/TaskRow');

    const task = makeTask({ id: 't-drag', priority: 'low' });
    const onPriorityDragStart = vi.fn();
    const onPriorityDragHover = vi.fn();
    const onPriorityDragEnd = vi.fn();
    const onPriorityDragCancel = vi.fn();

    void TaskRow({
      item: task,
      canEdit: true,
      isOwner: true,
      isPending: false,
      canDragPriority: true,
      reorderMode: true,
      onPriorityDragStart,
      onPriorityDragHover,
      onPriorityDragEnd,
      onPriorityDragCancel,
      onToggleCompleted: vi.fn(),
      onEdit: vi.fn(),
      onOpenSubtasks: vi.fn(),
    });

    expect(capturedHandlers).not.toBeNull();
    const handlers = capturedHandlers!;

    // The handle claims the touch as soon as the finger lands (so the list's scroll view can't take it),
    // but a plain tap (|dy| <= 4) never starts a drag or flashes the drag overlay
    expect(handlers.onStartShouldSetPanResponder({}, {})).toBe(true);
    handlers.onPanResponderGrant({}, {});
    handlers.onPanResponderMove({}, { dy: 3 });
    handlers.onPanResponderRelease({}, { dy: 3 });
    expect(onPriorityDragStart).not.toHaveBeenCalled();
    expect(onPriorityDragHover).not.toHaveBeenCalled();
    expect(onPriorityDragEnd).not.toHaveBeenCalled();

    // Drag past threshold (> 4px upward) starts the drag, updates the preview, and commits on release
    handlers.onPanResponderGrant({}, {});
    handlers.onPanResponderMove({}, { dy: -44 });
    expect(onPriorityDragStart).toHaveBeenCalledTimes(1);
    expect(onPriorityDragStart).toHaveBeenCalledWith(task);
    expect(onPriorityDragHover).toHaveBeenCalledWith(task, 'medium');

    handlers.onPanResponderRelease({}, { dy: -44 });
    expect(onPriorityDragEnd).toHaveBeenCalledWith(task, 'medium');

    // Terminated drag after claim cancels cleanly
    handlers.onPanResponderGrant({}, {});
    handlers.onPanResponderMove({}, { dy: 44 });
    handlers.onPanResponderTerminate({}, {});
    expect(onPriorityDragCancel).toHaveBeenCalledTimes(1);

    for (const p of [...reactPaths, ...jsxPaths, ...rnPaths, ...iconPaths]) vi.doUnmock(p);
    vi.doUnmock('../mobile/src/context/ThemeContext');
    vi.doUnmock('../mobile/src/theme/theme');
    vi.doUnmock('../mobile/src/utils/format');
  });

  it('evaluates canDragTaskToReorder across manual, priority, and tied/untied non-manual modes (#212)', () => {
    const tiedA = makeTask({ id: 'a', priority: 'high', createdAt: 100 });
    const tiedB = makeTask({ id: 'b', priority: 'high', createdAt: 200 });
    const soloMed = makeTask({ id: 'c', priority: 'medium', createdAt: 300 });
    const siblings = [tiedA, tiedB, soloMed];

    expect(
      canDragTaskToReorder({
        canEdit: true,
        sortMode: 'manual',
        task: soloMed,
        activeSiblings: siblings,
      }),
    ).toBe(true);
    expect(
      canDragTaskToReorder({
        canEdit: true,
        sortMode: 'manual',
        task: soloMed,
        activeSiblings: [soloMed],
      }),
    ).toBe(false);

    // Priority mode enables drag on top-level tasks regardless of ties, but not untied subtasks
    expect(
      canDragTaskToReorder({
        canEdit: true,
        sortMode: 'priority',
        task: soloMed,
        activeSiblings: siblings,
      }),
    ).toBe(true);
    const soloSub = makeTask({ id: 's1', parentId: 'a', priority: 'medium' });
    expect(
      canDragTaskToReorder({
        canEdit: true,
        sortMode: 'priority',
        task: soloSub,
        activeSiblings: [soloSub],
      }),
    ).toBe(false);

    // Every other sort shows the handle on every open task once the list has two or more,
    // whether or not the task ties with a neighbor (older tasks used to have no handle)
    expect(
      canDragTaskToReorder({
        canEdit: true,
        sortMode: 'reminder',
        task: tiedA,
        activeSiblings: siblings,
      }),
    ).toBe(true);
    expect(
      canDragTaskToReorder({
        canEdit: true,
        sortMode: 'reminder',
        task: soloMed,
        activeSiblings: siblings,
      }),
    ).toBe(true);
    for (const sortMode of ['created', 'alphabetical'] as const) {
      expect(
        canDragTaskToReorder({ canEdit: true, sortMode, task: soloMed, activeSiblings: siblings }),
      ).toBe(true);
    }
    expect(
      canDragTaskToReorder({
        canEdit: true,
        sortMode: 'reminder',
        task: soloMed,
        activeSiblings: [soloMed],
      }),
    ).toBe(false);

    // Disabled when read-only, completed, or pending delete
    expect(
      canDragTaskToReorder({
        canEdit: false,
        sortMode: 'manual',
        task: tiedA,
        activeSiblings: siblings,
      }),
    ).toBe(false);
    expect(
      canDragTaskToReorder({
        canEdit: true,
        sortMode: 'manual',
        task: { ...tiedA, completed: true },
        activeSiblings: siblings,
      }),
    ).toBe(false);
    expect(
      canDragTaskToReorder({
        canEdit: true,
        sortMode: 'manual',
        task: { ...tiedA, pendingDelete: true },
        activeSiblings: siblings,
      }),
    ).toBe(false);
  });

  it('resolvePriorityModeDragOutcome reorders within a priority tier and changes priority across boundaries (#212)', () => {
    const active = [
      makeTask({ id: 'h1', priority: 'high' }),
      makeTask({ id: 'h2', priority: 'high' }),
      makeTask({ id: 'h3', priority: 'high' }),
      makeTask({ id: 'l1', priority: 'low' }),
    ];

    // Drag h1 down 1 row (within High group) -> reorders inside High group
    expect(resolvePriorityModeDragOutcome(active, 'h1', 64, 64, 44)).toEqual({
      kind: 'reorder',
      targetIndex: 1,
      orderedGroupIds: ['h2', 'h1', 'h3'],
      positionInGroup: 2,
      groupSize: 3,
    });

    // Drag h3 past the bottom of High group by 44px -> demotes to Medium (skipping empty medium tier)
    expect(resolvePriorityModeDragOutcome(active, 'h3', 44, 64, 44)).toEqual({
      kind: 'priority',
      nextPriority: 'medium',
    });

    // Single-task tier l1 dragged upward 44px -> promotes directly to Medium
    expect(resolvePriorityModeDragOutcome(active, 'l1', -44, 64, 44)).toEqual({
      kind: 'priority',
      nextPriority: 'medium',
    });

    // Small jitter stays none
    expect(resolvePriorityModeDragOutcome(active, 'h1', 10, 64, 44)).toEqual({
      kind: 'none',
    });
  });

  it('resolveListReorderDragOutcome moves freely in manual mode and clamps to tied siblings otherwise (#212)', () => {
    const siblings = [
      makeTask({ id: 'r1', reminderAt: 1000, createdAt: 10 }),
      makeTask({ id: 'r2', reminderAt: 1000, createdAt: 20 }),
      makeTask({ id: 'r3', reminderAt: 2000, createdAt: 30 }),
    ];

    // Manual mode allows dragging across non-tied boundaries
    expect(resolveListReorderDragOutcome(siblings, 'r1', 128, 'manual', 64)).toEqual({
      kind: 'reorder',
      targetIndex: 2,
      orderedIds: ['r2', 'r3', 'r1'],
      positionInGroup: 3,
      groupSize: 3,
    });

    // Reminder mode clamps r1 within its tied [r1, r2] group even with a huge dy
    expect(resolveListReorderDragOutcome(siblings, 'r1', 300, 'reminder', 64)).toEqual({
      kind: 'reorder',
      targetIndex: 1,
      orderedIds: ['r2', 'r1', 'r3'],
      positionInGroup: 2,
      groupSize: 2,
    });

    // r3 has no tied neighbor in reminder mode -> none
    expect(resolveListReorderDragOutcome(siblings, 'r3', -128, 'reminder', 64)).toEqual({
      kind: 'none',
    });
  });
});

describe("drag handle visibility does not depend on a task's age or sort value", () => {
  it('shows a handle on tasks with no sortOrder and on tasks with one, in every sort', () => {
    // Tasks created before web 6.0.0 are backfilled by migration 0011, but even a task with a
    // missing sortOrder must get a handle and sort after the ones that have a value.
    const old = makeTask({
      id: 'old',
      createdAt: 100,
      priority: 'high',
      reminderAt: 5_000,
      sortOrder: null,
    });
    const older = makeTask({ id: 'older', createdAt: 50, priority: 'low', sortOrder: undefined });
    const fresh = makeTask({ id: 'fresh', createdAt: 900, priority: 'none', sortOrder: 0 });
    const siblings = [old, older, fresh];
    for (const sortMode of ['created', 'priority', 'reminder', 'alphabetical', 'manual'] as const) {
      for (const task of siblings) {
        expect(
          canDragTaskToReorder({ canEdit: true, sortMode, task, activeSiblings: siblings }),
        ).toBe(true);
      }
    }
    expect(sortTasks(siblings, 'manual').map((t) => t.id)).toEqual(['fresh', 'old', 'older']);
  });

  it('tells apart a task whose place is fixed by the sort from one that can move', () => {
    const a = makeTask({ id: 'a', priority: 'high', createdAt: 100 });
    const b = makeTask({ id: 'b', priority: 'high', createdAt: 200 });
    const solo = makeTask({ id: 'c', priority: 'medium', createdAt: 300, reminderAt: 9_000 });
    const siblings = sortTasks([a, b, solo], 'reminder');
    expect(
      isTaskOrderFixedBySort({ sortMode: 'reminder', taskId: 'c', activeSiblings: siblings }),
    ).toBe(true);
    expect(
      isTaskOrderFixedBySort({ sortMode: 'reminder', taskId: 'a', activeSiblings: siblings }),
    ).toBe(false);
    expect(
      isTaskOrderFixedBySort({ sortMode: 'manual', taskId: 'c', activeSiblings: siblings }),
    ).toBe(false);
    expect(
      isTaskOrderFixedBySort({ sortMode: 'priority', taskId: 'c', activeSiblings: siblings }),
    ).toBe(false);
    expect(
      isTaskOrderFixedBySort({ sortMode: 'created', taskId: 'a', activeSiblings: siblings }),
    ).toBe(true);
  });
});
