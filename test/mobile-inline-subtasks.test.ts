import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  SUBTASK_EDITABLE_TODO_FIELDS,
  buildInlineTaskRows,
  canDragTaskForPriority,
  canDragTaskToReorder,
  formatParentCompletionPrompt,
  getParentToPromptOnLastSubtask,
  isTaskOrderFixedBySort,
  resolveListReorderDragOutcome,
  type TodoItem,
} from '../shared';
import { computeQuickAddFormState } from '../mobile/src/utils/quickAddForm';
import { collectText, findAll, findFirst } from './helpers/jsxTree';

type MockAlertCall = {
  title: string;
  message?: string;
  buttons?: Array<{ text?: string; style?: string; onPress?: () => void }>;
};

const mocks = vi.hoisted(() => {
  const alertCalls: MockAlertCall[] = [];
  const toastCalls: Array<{ message: string; variant?: string; options?: any }> = [];
  const apiPost = vi.fn();
  const apiDelete = vi.fn();
  const hookState: unknown[] = [];
  let hookIdx = 0;
  let lastMutationPromise: Promise<unknown> | null = null;
  let activeQueryClient: QueryClient | null = null;

  const View = (props: Record<string, unknown>) => ({ type: View, props });
  const Text = (props: Record<string, unknown>) => ({ type: Text, props });
  const TouchableOpacity = (props: Record<string, unknown>) => ({
    type: TouchableOpacity,
    props,
  });
  const AnimatedView = (props: Record<string, unknown>) => ({ type: AnimatedView, props });
  const Icon = (props: Record<string, unknown>) => ({ type: Icon, props });

  return {
    getQueryClient: () => activeQueryClient!,
    setQueryClient: (qc: QueryClient) => {
      activeQueryClient = qc;
    },
    alertCalls,
    toastCalls,
    apiPost,
    apiDelete,
    View,
    Text,
    TouchableOpacity,
    AnimatedView,
    Icon,
    getLastMutationPromise: () => lastMutationPromise,
    setLastMutationPromise: (p: Promise<unknown> | null) => {
      lastMutationPromise = p;
    },
    beginRender: () => {
      hookIdx = 0;
    },
    resetHooks: () => {
      hookState.length = 0;
      hookIdx = 0;
    },
    useState: (initial: unknown) => {
      const idx = hookIdx++;
      if (idx >= hookState.length) {
        const isInitFn = (value: unknown): value is () => unknown => typeof value === 'function';
        hookState[idx] = isInitFn(initial) ? initial() : initial;
      }
      const setState = (next: unknown) => {
        const isUpdater = (value: unknown): value is (prev: unknown) => unknown =>
          typeof value === 'function';
        hookState[idx] = isUpdater(next) ? next(hookState[idx]) : next;
      };
      return [hookState[idx], setState] as const;
    },
  };
});

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});
mocks.setQueryClient(queryClient);

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: (initial: unknown) => mocks.useState(initial),
    useCallback: <T>(fn: T) => fn,
    useMemo: <T>(fn: () => T) => fn(),
    useEffect: () => {},
    useLayoutEffect: (fn: () => void) => fn(),
    useRef: <T>(initial: T) => ({ current: initial }),
  };
});

vi.mock('react-native', () => ({
  View: mocks.View,
  Text: mocks.Text,
  TouchableOpacity: mocks.TouchableOpacity,
  ActivityIndicator: mocks.Icon,
  Animated: {
    View: mocks.AnimatedView,
    Value: class {
      value: number;
      constructor(v: number) {
        this.value = v;
      }
      setValue(v: number) {
        this.value = v;
      }
    },
    spring: () => ({ start: () => {} }),
  },
  PanResponder: {
    create: (cfg: Record<string, unknown>) => ({ panHandlers: cfg }),
  },
  StyleSheet: {
    create: <T>(s: T) => s,
  },
  Platform: { OS: 'android' },
}));

vi.mock('@tanstack/react-query', async () => {
  const actual =
    await vi.importActual<typeof import('@tanstack/react-query')>('@tanstack/react-query');
  return {
    ...actual,
    useQueryClient: () => mocks.getQueryClient(),
    useMutation: (opts: any) => ({
      mutate: (vars: any) => {
        const run = async () => {
          const ctx = await opts.onMutate?.(vars);
          try {
            const data = await opts.mutationFn(vars);
            await opts.onSuccess?.(data, vars, ctx);
            await opts.onSettled?.(data, undefined, vars, ctx);
            return data;
          } catch (err) {
            await opts.onError?.(err, vars, ctx);
            await opts.onSettled?.(undefined, err, vars, ctx);
            return undefined;
          }
        };
        mocks.setLastMutationPromise(run());
      },
    }),
  };
});

vi.mock('expo-haptics', () => ({
  impactAsync: () => Promise.resolve(),
  notificationAsync: () => Promise.resolve(),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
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

vi.mock('../mobile/src/api/callMobileApi', () => ({
  callMobileApi: (endpoint: { method: string; path: string }, body?: unknown) =>
    endpoint.method === 'DELETE'
      ? mocks.apiDelete(endpoint.path)
      : mocks.apiPost(endpoint.path, body),
}));

vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      bg: '#0F172A',
      surface: '#1E293B',
      cardBg: '#1E293B',
      cardActiveBg: '#334155',
      cardBorder: '#334155',
      textPrimary: '#F8FAFC',
      textSecondary: '#CBD5E1',
      textMuted: '#94A3B8',
      accent: '#6366F1',
      accentLight: 'rgba(99,102,241,0.16)',
      danger: '#EF4444',
      success: '#10B981',
      warning: '#F59E0B',
      inputBg: '#0F172A',
      inputBorder: '#334155',
      shadowColor: '#000000',
    },
    resolvedMode: 'dark',
    hapticsEnabled: false,
    isChristmasTheme: false,
    festiveAnimationsActive: false,
    notifyTaskCompleted: vi.fn(),
  }),
}));

vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({
    showError: (message: string) => mocks.toastCalls.push({ message, variant: 'error' }),
    showSuccess: (message: string, options?: any) =>
      mocks.toastCalls.push({ message, variant: 'success', options }),
    showToast: (message: string, variant?: string, options?: any) =>
      mocks.toastCalls.push({ message, variant, options }),
  }),
}));

vi.mock('../mobile/src/hooks/useTimeFormatPreference', () => ({
  useTimeFormatPreference: () => ({ use24Hour: false, pickerUse24Hour: false }),
}));

vi.mock('../mobile/src/components/ChristmasSparkleBurst', () => ({
  ChristmasSparkleBurst: () => null,
}));

vi.mock('../mobile/src/services/calendar', () => ({
  syncTaskToNativeCalendar: () => Promise.resolve(),
}));

vi.mock('../mobile/src/services/listNames', () => ({
  getCachedListName: () => 'List 1',
}));

vi.mock('../mobile/src/utils/appAlert', () => ({
  showAppAlert: (title: string, message?: string, buttons?: MockAlertCall['buttons']) => {
    mocks.alertCalls.push({ title, message, buttons });
  },
}));

vi.mock('../mobile/src/utils/forgottenTimerPrompt', () => ({
  promptForgottenTimerAdjustment: vi.fn(),
}));

import { TaskRow } from '../mobile/src/components/TaskRow';
import { useSetTodoCompleted } from '../mobile/src/hooks/useSetTodoCompleted';

function makeTodo(overrides: Partial<TodoItem> & { id: string }): TodoItem {
  return {
    listId: 'list-1',
    text: overrides.id,
    completed: false,
    createdAt: 1_700_000_000_000,
    priority: 'none',
    recurrence: 'none',
    reminderSent: false,
    ...overrides,
  };
}

describe('Issue #295: mobile inline subtasks, parent prompt, reorder guard, and search highlighting', () => {
  beforeEach(() => {
    queryClient.clear();
    mocks.alertCalls.length = 0;
    mocks.toastCalls.length = 0;
    mocks.apiPost.mockReset();
    mocks.apiDelete.mockReset();
    mocks.setLastMutationPromise(null);
    mocks.resetHooks();
  });

  describe('buildInlineTaskRows', () => {
    const subOpen1 = makeTodo({
      id: 's-1',
      parentId: 'p-1',
      text: 'Buy coffee beans',
      sortOrder: 0,
    });
    const subOpen2 = makeTodo({ id: 's-2', parentId: 'p-1', text: 'Grind beans', sortOrder: 1 });
    const subDone = makeTodo({
      id: 's-3',
      parentId: 'p-1',
      text: 'Wash mug (done)',
      completed: true,
      sortOrder: 2,
    });
    const parent = makeTodo({
      id: 'p-1',
      text: 'Morning routine',
      subtasks: [subOpen1, subOpen2, subDone],
    });
    const other = makeTodo({ id: 'p-2', text: 'Evening walk' });

    it('hides subtasks when parent is collapsed and shows active subtasks + collapsed completed header when expanded', () => {
      const collapsed = buildInlineTaskRows({
        structuredTodos: [parent, other],
        sortMode: 'manual',
        expandedParentIds: new Set(),
        expandedCompletedSubtaskParentIds: new Set(),
        completedOpen: false,
      });
      expect(collapsed.map((r) => (r.kind === 'task' ? r.task.id : r.kind))).toEqual([
        'p-1',
        'p-2',
      ]);

      const expanded = buildInlineTaskRows({
        structuredTodos: [parent, other],
        sortMode: 'manual',
        expandedParentIds: new Set(['p-1']),
        expandedCompletedSubtaskParentIds: new Set(),
        completedOpen: false,
      });
      expect(
        expanded.map((r) => (r.kind === 'task' || r.kind === 'subtask' ? r.task.id : r.kind)),
      ).toEqual(['p-1', 's-1', 's-2', 'subtask-completed-header', 'p-2']);

      const expandedWithDone = buildInlineTaskRows({
        structuredTodos: [parent, other],
        sortMode: 'manual',
        expandedParentIds: new Set(['p-1']),
        expandedCompletedSubtaskParentIds: new Set(['p-1']),
        completedOpen: false,
      });
      expect(
        expandedWithDone.map((r) =>
          r.kind === 'task' || r.kind === 'subtask' ? r.task.id : r.kind,
        ),
      ).toEqual(['p-1', 's-1', 's-2', 'subtask-completed-header', 's-3', 'p-2']);
    });

    it('auto-expands parent above matching subtask during in-list search even when parent title does not match', () => {
      const rows = buildInlineTaskRows({
        structuredTodos: [parent, other],
        searchQuery: 'coffee',
        sortMode: 'manual',
        expandedParentIds: new Set(),
        expandedCompletedSubtaskParentIds: new Set(),
        completedOpen: false,
      });
      expect(
        rows.map((r) => (r.kind === 'task' || r.kind === 'subtask' ? r.task.id : r.kind)),
      ).toEqual(['p-1', 's-1']);
      const subRow = rows[1];
      expect(subRow.kind).toBe('subtask');
      if (subRow.kind !== 'subtask') {
        throw new Error(`Expected subtask row, got ${subRow.kind}`);
      }
      expect(subRow.parentTitle).toBe('Morning routine');
      expect(subRow.activeSiblings.map((s) => s.id)).toEqual(['s-1', 's-2']);

      // Completed matching subtask also auto-expands under its parent while searching
      const doneRows = buildInlineTaskRows({
        structuredTodos: [parent, other],
        searchQuery: 'wash mug',
        sortMode: 'manual',
        expandedParentIds: new Set(),
        expandedCompletedSubtaskParentIds: new Set(),
        completedOpen: false,
      });
      expect(
        doneRows.map((r) => (r.kind === 'task' || r.kind === 'subtask' ? r.task.id : r.kind)),
      ).toEqual(['p-1', 'subtask-completed-header', 's-3']);
    });

    it('shows only parent row when parent title matches search and no subtask matches', () => {
      const rows = buildInlineTaskRows({
        structuredTodos: [parent, other],
        searchQuery: 'morning',
        sortMode: 'manual',
        expandedParentIds: new Set(['p-1']),
        expandedCompletedSubtaskParentIds: new Set(['p-1']),
        completedOpen: false,
      });
      expect(rows.map((r) => (r.kind === 'task' ? r.task.id : r.kind))).toEqual(['p-1']);
    });
  });

  describe('last-open-subtask parent completion prompt', () => {
    it('identifies the eligible parent only when finishing the last open subtask', () => {
      const parent = makeTodo({ id: 'p-1', text: 'Deploy v5.8' });
      const s1 = makeTodo({ id: 's-1', parentId: 'p-1', text: 'Run lint' });
      const s2 = makeTodo({ id: 's-2', parentId: 'p-1', text: 'Run tests' });
      const sDone = makeTodo({ id: 's-3', parentId: 'p-1', text: 'Sync shared', completed: true });

      expect(getParentToPromptOnLastSubtask(s1, true, [parent, s1, s2, sDone])).toBeNull();
      expect(
        getParentToPromptOnLastSubtask(s1, true, [parent, s1, { ...s2, completed: true }, sDone])
          ?.id,
      ).toBe('p-1');

      // Never prompts for recurring, already-completed, or pendingDelete parents
      expect(
        getParentToPromptOnLastSubtask(s1, true, [{ ...parent, recurrence: 'daily' }, s1, sDone]),
      ).toBeNull();
      expect(
        getParentToPromptOnLastSubtask(s1, true, [{ ...parent, completed: true }, s1, sDone]),
      ).toBeNull();
      expect(
        getParentToPromptOnLastSubtask(s1, true, [{ ...parent, pendingDelete: true }, s1, sDone]),
      ).toBeNull();

      // Copy formatter includes parent title
      expect(formatParentCompletionPrompt('Deploy v5.8')).toMatchObject({
        title: 'All subtasks complete!',
        completeLabel: 'Complete parent',
        keepOpenLabel: 'Keep parent open',
      });
    });

    it('prompts inside useSetTodoCompleted, supports Keep open and Complete parent with Undo, and skips on failure/alreadyCompleted', async () => {
      const parent = makeTodo({ id: 'p-1', text: 'Prepare release' });
      const lastSub = makeTodo({ id: 's-1', parentId: 'p-1', text: 'Check notes' });
      const doneSub = makeTodo({
        id: 's-2',
        parentId: 'p-1',
        text: 'Bump version',
        completed: true,
      });
      queryClient.setQueryData(['todos', 'list-1'], [parent, lastSub, doneSub]);

      mocks.beginRender();
      const { setCompleted } = useSetTodoCompleted('list-1');

      // 1. Subtask completes -> prompt shown -> Keep parent open leaves parent open
      mocks.apiPost.mockResolvedValueOnce({
        data: { todo: { ...lastSub, completed: true }, rescheduled: false },
      });
      setCompleted(lastSub, true);
      await mocks.getLastMutationPromise();
      expect(mocks.alertCalls).toHaveLength(1);
      expect(mocks.alertCalls[0].title).toBe('All subtasks complete!');
      mocks.alertCalls[0].buttons!.find((b) => b.text === 'Keep parent open')?.onPress?.();
      expect(
        queryClient.getQueryData<TodoItem[]>(['todos', 'list-1'])?.find((t) => t.id === 'p-1')
          ?.completed,
      ).toBe(false);

      // 2. Complete parent -> completes parent + shows Undo toast -> Undo reopens parent
      mocks.alertCalls.length = 0;
      mocks.toastCalls.length = 0;
      queryClient.setQueryData(['todos', 'list-1'], [parent, lastSub, doneSub]);
      mocks.apiPost.mockResolvedValueOnce({
        data: { todo: { ...lastSub, completed: true }, rescheduled: false },
      });
      mocks.apiPost.mockResolvedValueOnce({
        data: { todo: { ...parent, completed: true }, rescheduled: false, updatedSubtasks: [] },
      });
      mocks.apiPost.mockResolvedValueOnce({
        data: { todo: { ...parent, completed: false }, rescheduled: false, updatedSubtasks: [] },
      });
      setCompleted(lastSub, true);
      await mocks.getLastMutationPromise();
      expect(mocks.alertCalls).toHaveLength(1);
      mocks.alertCalls[0].buttons!.find((b) => b.text === 'Complete parent')!.onPress!();
      await mocks.getLastMutationPromise();
      expect(mocks.apiPost).toHaveBeenCalledWith(
        '/api/v1/todos/p-1/completed',
        expect.objectContaining({ completed: true, subtaskAction: 'complete' }),
      );
      const undoToast = mocks.toastCalls.find((t) =>
        t.options?.actions?.some((a: any) => a.testID === 'toast-undo-parent-complete'),
      );
      expect(undoToast).toBeDefined();
      const undoAction = undoToast!.options.actions.find(
        (a: any) => a.testID === 'toast-undo-parent-complete',
      );
      undoAction.onPress();
      await mocks.getLastMutationPromise();
      expect(mocks.apiPost).toHaveBeenCalledWith(
        '/api/v1/todos/p-1/completed',
        expect.objectContaining({ completed: false }),
      );

      // 3. Failure or alreadyCompleted does NOT prompt
      mocks.alertCalls.length = 0;
      queryClient.setQueryData(['todos', 'list-1'], [parent, lastSub, doneSub]);
      mocks.apiPost.mockRejectedValueOnce(new Error('offline'));
      setCompleted(lastSub, true);
      await mocks.getLastMutationPromise();
      expect(mocks.alertCalls).toHaveLength(0);

      queryClient.setQueryData(['todos', 'list-1'], [parent, lastSub, doneSub]);
      mocks.apiPost.mockResolvedValueOnce({
        data: { todo: { ...lastSub, completed: true }, alreadyCompleted: true, rescheduled: false },
      });
      setCompleted(lastSub, true);
      await mocks.getLastMutationPromise();
      expect(mocks.alertCalls).toHaveLength(0);
    });
  });

  describe('sibling-only reorder guard & subtask editor contract', () => {
    it('prevents subtask priority drag and treats untied subtasks as fixed in priority sort', () => {
      const subA = makeTodo({ id: 'sa', parentId: 'p-1', text: 'Sub A', priority: 'high' });
      const subB = makeTodo({ id: 'sb', parentId: 'p-1', text: 'Sub B', priority: 'low' });
      const subC = makeTodo({ id: 'sc', parentId: 'p-1', text: 'Sub C', priority: 'high' });

      expect(canDragTaskForPriority({ canEdit: true, sortMode: 'priority', task: subA })).toBe(
        false,
      );
      expect(
        canDragTaskToReorder({
          canEdit: true,
          sortMode: 'priority',
          task: subA,
          activeSiblings: [subA, subB],
        }),
      ).toBe(true);
      expect(
        isTaskOrderFixedBySort({
          sortMode: 'priority',
          taskId: 'sa',
          activeSiblings: [subA, subB],
          allowPriorityChange: false,
        }),
      ).toBe(true);
      expect(
        isTaskOrderFixedBySort({
          sortMode: 'priority',
          taskId: 'sa',
          activeSiblings: [subA, subC, subB],
          allowPriorityChange: false,
        }),
      ).toBe(false);

      const outcome = resolveListReorderDragOutcome([subA, subB], 'sa', 64, 'manual', 56);
      expect(outcome).toMatchObject({ kind: 'reorder', orderedIds: ['sb', 'sa'] });
    });

    it('exposes priority (not reminder/recurrence) in SUBTASK_EDITABLE_TODO_FIELDS and disables reminder/repeat parsing in subtask quick-add', () => {
      expect(SUBTASK_EDITABLE_TODO_FIELDS).toEqual(['text', 'priority', 'durationMinutes']);

      const state = computeQuickAddFormState({
        text: 'Call dentist tomorrow every day !high for 20m #Work',
        isEditing: false,
        isSubtask: true,
        smartEnabled: true,
        now: Date.now(),
        dismissed: [],
        manualPriority: null,
        manualRecurrence: null,
        manualDurationText: null,
        manualReminder: null,
        initialPriority: 'none',
        initialRecurrence: 'none',
        availableLists: [{ id: 'work', name: 'Work' }],
      });
      expect(state.effectivePriority).toBe('high');
      expect(state.effectiveDurationText).toBe('20');
      expect(state.effectiveRecurrence).toBe('none');
      expect(state.hasParsedReminder).toBe(false);
      expect(state.matchedListId).toBeNull();
      expect(state.chips.every((c) => c.kind === 'priority' || c.kind === 'duration')).toBe(true);
    });
  });

  describe('in-list search highlighting on Mobile (TaskRow)', () => {
    it('highlights matching substrings in Mobile TaskRow for parent and subtask titles', () => {
      const sub = makeTodo({
        id: 's-1',
        parentId: 'p-1',
        text: 'Buy espresso beans (dark roast)',
        priority: 'medium',
      });
      mocks.beginRender();
      const tree = TaskRow({
        item: sub,
        isSubtask: true,
        parentTitle: 'Morning coffee',
        searchQuery: '(dark',
        canEdit: true,
        isOwner: true,
        isPending: false,
        onToggleCompleted: vi.fn(),
        onEdit: vi.fn(),
      });

      const highlights = findAll(tree, (el) => el.props?.testID === 'task-row-title-highlight');
      expect(highlights).toHaveLength(1);
      expect(collectText(highlights[0])).toBe('(dark');
      const card = findFirst(tree, (el) => el.props?.testID === 'task-row-s-1');
      expect(card?.props.accessibilityLabel).toBe(
        'Subtask of Morning coffee: Buy espresso beans (dark roast)',
      );
    });

    it('renders parent subtask count pill as non-interactive when onToggleSubtasksExpanded is omitted', () => {
      const parent = makeTodo({
        id: 'p-1',
        text: 'Morning coffee',
        subtasks: [makeTodo({ id: 's-1', parentId: 'p-1', text: 'Grind beans' })],
      });
      mocks.beginRender();
      const lockedTree = TaskRow({
        item: parent,
        subtasksExpanded: true,
        canEdit: true,
        isOwner: true,
        isPending: false,
        onToggleCompleted: vi.fn(),
        onEdit: vi.fn(),
      });
      const lockedPill = findFirst(
        lockedTree,
        (el) => el.props?.testID === 'task-subtask-toggle-p-1',
      );
      expect(lockedPill).not.toBeNull();
      expect(lockedPill?.type).toBe(mocks.View);
      expect(lockedPill?.props.accessibilityLabel).toBe('0 of 1 subtasks for Morning coffee');

      mocks.beginRender();
      const interactiveTree = TaskRow({
        item: parent,
        subtasksExpanded: true,
        canEdit: true,
        isOwner: true,
        isPending: false,
        onToggleCompleted: vi.fn(),
        onEdit: vi.fn(),
        onToggleSubtasksExpanded: vi.fn(),
      });
      const interactivePill = findFirst(
        interactiveTree,
        (el) => el.props?.testID === 'task-subtask-toggle-p-1',
      );
      expect(interactivePill).not.toBeNull();
      expect(interactivePill?.type).toBe(mocks.TouchableOpacity);
      expect(interactivePill?.props.accessibilityState).toEqual({
        expanded: true,
        disabled: false,
      });
    });
  });
});
