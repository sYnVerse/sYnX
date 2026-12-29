import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collectText, findAll, findFirst, invokeProp, isRecord } from './helpers/jsxTree';
import type { SmartViewTask } from '../shared/smart-views';
import type { Todo } from '../backend/services/to-do-manager';

const mocks = vi.hoisted(() => {
  let hookStates: unknown[] = [];
  let hookIndex = 0;

  const resetHooks = () => {
    hookStates = [];
    hookIndex = 0;
  };
  const beginRender = () => {
    hookIndex = 0;
  };

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: (initial: unknown) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] =
          typeof initial === 'function' ? Reflect.apply(initial, undefined, []) : initial;
      }
      const setState = (next: unknown) => {
        hookStates[idx] =
          typeof next === 'function' ? Reflect.apply(next, undefined, [hookStates[idx]]) : next;
      };
      return [hookStates[idx], setState] as const;
    },
    useRef: (initial: unknown) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = { current: initial };
      }
      return hookStates[idx];
    },
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useEffect: () => {},
    useContext: (ctx: unknown) =>
      typeof ctx === 'object' && ctx !== null ? Reflect.get(ctx, '_currentValue') : undefined,
    createContext: (defaultValue: unknown) => ({
      _currentValue: defaultValue,
      Provider: ({ children }: { children?: unknown }) => children,
    }),
    useOptimistic: <T>(passthrough: T) => [passthrough, () => {}] as const,
  };
  react.default = react;

  const makeFetcher = () => ({
    state: 'idle',
    data: undefined,
    Form: 'form',
    submit: vi.fn(),
    load: vi.fn(),
  });

  const storageState = {
    raw: null as string | null,
    writes: [] as Array<{ key: string; value: string }>,
  };

  return { react, jsxRuntime, resetHooks, beginRender, makeFetcher, storageState };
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
vi.mock('react-router', () => ({
  useFetcher: () => mocks.makeFetcher(),
  href: (path: string) => path,
}));
vi.mock('../web/app/guest-context', () => ({
  GuestContext: {
    _currentValue: {
      isLoggedIn: false,
      canSetReminders: true,
      currentUserId: 'guest-user',
      listOwnerId: 'guest-user',
      onGuestAction: vi.fn(),
    },
  },
}));
vi.mock('../web/app/client-storage', () => ({
  readStoredValue: () => mocks.storageState.raw,
  useHydrated: () => true,
  useStoredValue: () => [mocks.storageState.raw, () => {}] as const,
  writeStoredValue: (key: string, value: string) => {
    mocks.storageState.raw = value;
    mocks.storageState.writes.push({ key, value });
  },
  writeStoredValueStrict: (key: string, value: string) => {
    mocks.storageState.raw = value;
    mocks.storageState.writes.push({ key, value });
  },
}));

import { useGuestLists } from '../web/app/features/list/hooks/useGuestLists';
import { SmartViewPanel } from '../web/app/features/list/components/SmartViewPanel';
import { TodoItem } from '../web/app/features/list/components/TodoItem';
import { completeSmartViewTask } from '../web/app/features/list/smart-view-actions';

describe('web overdue triage & Today cue (#397)', () => {
  beforeEach(() => {
    mocks.resetHooks();
    mocks.storageState.raw = null;
    mocks.storageState.writes = [];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('useGuestLists.rescheduleOverdue updates only incomplete overdue reminders across all or one guest list', () => {
    const fixedNow = Date.UTC(2026, 5, 15, 11, 0, 0);
    vi.useFakeTimers();
    vi.setSystemTime(fixedNow);

    const overdue = Date.UTC(2026, 5, 12, 9, 0, 0);
    const earlierToday = Date.UTC(2026, 5, 15, 8, 0, 0);

    mocks.storageState.raw = JSON.stringify([
      {
        id: 'g-1',
        name: 'List 1',
        owner_id: 'guest-user',
        created_at: 1000,
        share_mode: 'private',
        todos: [
          {
            id: 't1',
            listId: 'g-1',
            text: 'Overdue 1',
            completed: false,
            createdAt: 1000,
            priority: 'none',
            reminderAt: overdue,
            reminderSent: true,
          },
          {
            id: 't2',
            listId: 'g-1',
            text: 'Today earlier',
            completed: false,
            createdAt: 1000,
            priority: 'none',
            reminderAt: earlierToday,
            reminderSent: true,
          },
          {
            id: 't3',
            listId: 'g-1',
            text: 'Done overdue',
            completed: true,
            createdAt: 1000,
            priority: 'none',
            reminderAt: overdue,
            reminderSent: true,
          },
        ],
      },
      {
        id: 'g-2',
        name: 'List 2',
        owner_id: 'guest-user',
        created_at: 1000,
        share_mode: 'private',
        todos: [
          {
            id: 't4',
            listId: 'g-2',
            text: 'Overdue 2',
            completed: false,
            createdAt: 1000,
            priority: 'none',
            reminderAt: overdue,
            reminderSent: true,
          },
        ],
      },
    ]);

    const hook = useGuestLists({
      isLoggedIn: false,
      userId: 'guest-user',
      serverLists: [],
      activeListId: 'g-1',
    });

    // Scoped to g-1 only
    const singleCount = hook.rescheduleOverdue('tomorrow', 'g-1');
    expect(singleCount).toBe(1);
    const parseGuestLists = (raw: string) => {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error('Expected guest lists array');
      return parsed.filter(isRecord).map((list) => ({
        id: list.id,
        todos: Array.isArray(list.todos) ? list.todos.filter(isRecord) : [],
      }));
    };
    const afterSingle = parseGuestLists(mocks.storageState.raw);
    expect(afterSingle[0].todos.find((t) => t.id === 't1')?.reminderAt).toBeGreaterThan(fixedNow);
    expect(afterSingle[0].todos.find((t) => t.id === 't1')?.reminderSent).toBe(false);
    expect(afterSingle[0].todos.find((t) => t.id === 't2')?.reminderAt).toBe(earlierToday);
    expect(afterSingle[0].todos.find((t) => t.id === 't3')?.reminderAt).toBe(overdue);
    expect(afterSingle[1].todos.find((t) => t.id === 't4')?.reminderAt).toBe(overdue);

    // Cross-list remaining overdue (only t4 left)
    const crossCount = hook.rescheduleOverdue('today');
    expect(crossCount).toBe(1);
    const afterCross = parseGuestLists(mocks.storageState.raw);
    expect(afterCross[1].todos.find((t) => t.id === 't4')?.reminderAt).toBeGreaterThan(fixedNow);
    expect(afterCross[1].todos.find((t) => t.id === 't4')?.reminderSent).toBe(false);
  });

  it('SmartViewPanel renders overdue reschedule buttons and Today passed-time amber cue', () => {
    const nowMs = Date.UTC(2026, 11, 15, 14, 0, 0);
    const onRescheduleOverdue = vi.fn();

    const overdueTask: SmartViewTask = {
      id: 'ov-1',
      listId: 'l1',
      listName: 'Inbox',
      text: 'Overdue item',
      completed: false,
      reminderAt: Date.UTC(2026, 11, 14, 9, 0, 0),
      canEdit: true,
    };

    const overdueTree = SmartViewPanel({
      kind: 'overdue',
      tasks: [overdueTask],
      nowMs,
      timeZone: 'UTC',
      onBack: vi.fn(),
      onJumpToList: vi.fn(),
      onToggleComplete: vi.fn(),
      onToggleTimer: vi.fn(),
      onEditTask: vi.fn(),
      onRescheduleOverdue,
    });

    const moveTodayBtn = findFirst(
      overdueTree,
      (n) => n.props['data-testid'] === 'smart-view-reschedule-today',
    );
    const moveTomorrowBtn = findFirst(
      overdueTree,
      (n) => n.props['data-testid'] === 'smart-view-reschedule-tomorrow',
    );
    expect(moveTodayBtn).toBeTruthy();
    expect(moveTomorrowBtn).toBeTruthy();

    invokeProp(moveTodayBtn, 'onClick');
    invokeProp(moveTomorrowBtn, 'onClick');
    expect(onRescheduleOverdue).toHaveBeenNthCalledWith(1, 'today');
    expect(onRescheduleOverdue).toHaveBeenNthCalledWith(2, 'tomorrow');

    const passedTodayTask: SmartViewTask = {
      id: 'td-passed',
      listId: 'l1',
      listName: 'Inbox',
      text: 'Missed morning check-in',
      completed: false,
      reminderAt: Date.UTC(2026, 11, 15, 9, 0, 0),
      canEdit: true,
    };
    const todayTree = SmartViewPanel({
      kind: 'today',
      tasks: [passedTodayTask],
      nowMs,
      timeZone: 'UTC',
      onBack: vi.fn(),
      onJumpToList: vi.fn(),
      onToggleComplete: vi.fn(),
      onToggleTimer: vi.fn(),
      onEditTask: vi.fn(),
    });
    const passedBadge = findFirst(
      todayTree,
      (n) => n.props['data-testid'] === 'smart-view-reminder-passed-td-passed',
    );
    expect(passedBadge).toBeTruthy();
    expect(String(passedBadge!.props.className)).toContain('amber');
  });

  it('SmartViewPanel renders quick-schedule buttons on unscheduled editable rows only and expands inline subtasks', () => {
    const onQuickSchedule = vi.fn();
    const onToggleComplete = vi.fn();
    const editableTask: SmartViewTask = {
      id: 'unsched-edit',
      listId: 'l1',
      listName: 'Inbox',
      text: 'Unscheduled editable',
      completed: false,
      canEdit: true,
    };
    const readOnlyTask: SmartViewTask = {
      id: 'unsched-ro',
      listId: 'l2',
      listName: 'Shared',
      text: 'Unscheduled readonly',
      completed: false,
      canEdit: false,
    };
    const subtask: SmartViewTask = {
      id: 'sub-inline-1',
      listId: 'l1',
      listName: 'Inbox',
      parentId: 'unsched-edit',
      text: 'Nested subtask',
      completed: false,
      canEdit: true,
    };

    mocks.beginRender();
    const tree = SmartViewPanel({
      kind: 'unscheduled',
      tasks: [editableTask, readOnlyTask],
      subtasksByParentId: { 'unsched-edit': [subtask] },
      canSetReminders: true,
      onBack: vi.fn(),
      onJumpToList: vi.fn(),
      onToggleComplete,
      onToggleTimer: vi.fn(),
      onEditTask: vi.fn(),
      onQuickSchedule,
    });

    const todayBtn = findFirst(
      tree,
      (n) => n.props['data-testid'] === 'smart-view-quick-today-unsched-edit',
    );
    const tomorrowBtn = findFirst(
      tree,
      (n) => n.props['data-testid'] === 'smart-view-quick-tomorrow-unsched-edit',
    );
    expect(todayBtn).toBeTruthy();
    expect(tomorrowBtn).toBeTruthy();
    expect(
      findFirst(tree, (n) => n.props['data-testid'] === 'smart-view-quick-today-unsched-ro'),
    ).toBeNull();

    // Hidden when canSetReminders is false or in Selection Mode
    mocks.beginRender();
    const readOnlyReminderTree = SmartViewPanel({
      kind: 'unscheduled',
      tasks: [editableTask],
      canSetReminders: false,
      onBack: vi.fn(),
      onJumpToList: vi.fn(),
      onToggleComplete,
      onToggleTimer: vi.fn(),
      onEditTask: vi.fn(),
      onQuickSchedule,
    });
    expect(
      findFirst(
        readOnlyReminderTree,
        (n) => n.props['data-testid'] === 'smart-view-quick-today-unsched-edit',
      ),
    ).toBeNull();

    mocks.beginRender();
    const selectionTree = SmartViewPanel({
      kind: 'unscheduled',
      tasks: [editableTask],
      canSetReminders: true,
      isSelectionMode: true,
      onBack: vi.fn(),
      onJumpToList: vi.fn(),
      onToggleComplete,
      onToggleTimer: vi.fn(),
      onEditTask: vi.fn(),
      onQuickSchedule,
    });
    expect(
      findFirst(
        selectionTree,
        (n) => n.props['data-testid'] === 'smart-view-quick-today-unsched-edit',
      ),
    ).toBeNull();

    invokeProp(todayBtn, 'onClick');
    invokeProp(tomorrowBtn, 'onClick');
    expect(onQuickSchedule).toHaveBeenNthCalledWith(1, editableTask, 'today');
    expect(onQuickSchedule).toHaveBeenNthCalledWith(2, editableTask, 'tomorrow');

    // Toggle subtask expansion and re-render
    const toggleBtn = findFirst(
      tree,
      (n) => n.props['data-testid'] === 'smart-view-subtasks-toggle-unsched-edit',
    );
    expect(toggleBtn).toBeTruthy();
    invokeProp(toggleBtn, 'onClick', { stopPropagation: () => {} });

    mocks.beginRender();
    const expandedTree = SmartViewPanel({
      kind: 'unscheduled',
      tasks: [editableTask, readOnlyTask],
      subtasksByParentId: { 'unsched-edit': [subtask] },
      canSetReminders: true,
      onBack: vi.fn(),
      onJumpToList: vi.fn(),
      onToggleComplete,
      onToggleTimer: vi.fn(),
      onEditTask: vi.fn(),
      onQuickSchedule,
    });
    const subCompleteBtn = findFirst(
      expandedTree,
      (n) => n.props['data-testid'] === 'smart-view-subtask-complete-sub-inline-1',
    );
    expect(subCompleteBtn).toBeTruthy();
    invokeProp(subCompleteBtn, 'onClick', { stopPropagation: () => {} });
    expect(onToggleComplete).toHaveBeenCalledWith(subtask);
  });

  it('SmartViewPanel disables and guards inline subtask interactions during Selection Mode', () => {
    const onToggleComplete = vi.fn();
    const onEditTask = vi.fn();
    const onJumpToList = vi.fn();
    const parentTask: SmartViewTask = {
      id: 'unsched-sel',
      listId: 'l1',
      listName: 'Inbox',
      text: 'Parent task',
      completed: false,
      canEdit: true,
    };
    const subtask: SmartViewTask = {
      id: 'sub-sel-1',
      listId: 'l1',
      listName: 'Inbox',
      parentId: 'unsched-sel',
      text: 'Subtask in selection mode',
      completed: false,
      canEdit: true,
    };

    mocks.beginRender();
    const initialTree = SmartViewPanel({
      kind: 'unscheduled',
      tasks: [parentTask],
      subtasksByParentId: { 'unsched-sel': [subtask] },
      isSelectionMode: true,
      onBack: vi.fn(),
      onJumpToList,
      onToggleComplete,
      onToggleTimer: vi.fn(),
      onEditTask,
    });
    const toggleBtn = findFirst(
      initialTree,
      (n) => n.props['data-testid'] === 'smart-view-subtasks-toggle-unsched-sel',
    );
    expect(toggleBtn).toBeTruthy();
    invokeProp(toggleBtn, 'onClick', { stopPropagation: () => {} });

    mocks.beginRender();
    const expandedSelectionTree = SmartViewPanel({
      kind: 'unscheduled',
      tasks: [parentTask],
      subtasksByParentId: { 'unsched-sel': [subtask] },
      isSelectionMode: true,
      onBack: vi.fn(),
      onJumpToList,
      onToggleComplete,
      onToggleTimer: vi.fn(),
      onEditTask,
    });

    const subCompleteBtn = findFirst(
      expandedSelectionTree,
      (n) => n.props['data-testid'] === 'smart-view-subtask-complete-sub-sel-1',
    );
    const subTitleBtn = findFirst(
      expandedSelectionTree,
      (n) => n.props['data-testid'] === 'smart-view-subtask-title-sub-sel-1',
    );
    expect(subCompleteBtn).toBeTruthy();
    expect(subTitleBtn).toBeTruthy();
    expect(subCompleteBtn!.props.disabled).toBe(true);

    invokeProp(subCompleteBtn, 'onClick', { stopPropagation: () => {} });
    invokeProp(subTitleBtn, 'onClick', { stopPropagation: () => {} });

    expect(onToggleComplete).not.toHaveBeenCalled();
    expect(onEditTask).not.toHaveBeenCalled();
    expect(onJumpToList).not.toHaveBeenCalled();
  });

  it('SmartViewPanel subtask pill displays completed/total count (0/2 -> 1/2 subtasks)', () => {
    const parentTask: SmartViewTask = {
      id: 'unsched-count',
      listId: 'l1',
      listName: 'Inbox',
      text: 'Parent with two subtasks',
      completed: false,
      canEdit: true,
    };
    const sub1: SmartViewTask = {
      id: 'sub-cnt-1',
      listId: 'l1',
      listName: 'Inbox',
      parentId: 'unsched-count',
      text: 'First subtask',
      completed: false,
      canEdit: true,
    };
    const sub2: SmartViewTask = {
      id: 'sub-cnt-2',
      listId: 'l1',
      listName: 'Inbox',
      parentId: 'unsched-count',
      text: 'Second subtask',
      completed: false,
      canEdit: true,
    };

    mocks.beginRender();
    const openTree = SmartViewPanel({
      kind: 'unscheduled',
      tasks: [parentTask],
      subtasksByParentId: { 'unsched-count': [sub1, sub2] },
      onBack: vi.fn(),
      onJumpToList: vi.fn(),
      onToggleComplete: vi.fn(),
      onToggleTimer: vi.fn(),
      onEditTask: vi.fn(),
    });
    const openToggle = findFirst(
      openTree,
      (n) => n.props['data-testid'] === 'smart-view-subtasks-toggle-unsched-count',
    );
    expect(openToggle).toBeTruthy();
    expect(collectText(openToggle).replace(/\s+/g, ' ').trim()).toContain('0 / 2 subtasks');

    mocks.beginRender();
    const halfDoneTree = SmartViewPanel({
      kind: 'unscheduled',
      tasks: [parentTask],
      subtasksByParentId: { 'unsched-count': [{ ...sub1, completed: true }, sub2] },
      onBack: vi.fn(),
      onJumpToList: vi.fn(),
      onToggleComplete: vi.fn(),
      onToggleTimer: vi.fn(),
      onEditTask: vi.fn(),
    });
    const halfDoneToggle = findFirst(
      halfDoneTree,
      (n) => n.props['data-testid'] === 'smart-view-subtasks-toggle-unsched-count',
    );
    expect(halfDoneToggle).toBeTruthy();
    expect(collectText(halfDoneToggle).replace(/\s+/g, ' ').trim()).toContain('1 / 2 subtasks');
  });

  it('TodoItem tints overdue reminders rose and passed-earlier-today reminders amber', () => {
    const nowMs = Date.UTC(2026, 11, 15, 14, 0, 0);
    const baseTodo: Todo = {
      id: 'todo-1',
      listId: 'l1',
      text: 'Check report',
      completed: false,
      createdAt: 1000,
      priority: 'none',
      reminderSent: true,
    };

    mocks.beginRender();
    const overdueTree = TodoItem({
      todo: { ...baseTodo, reminderAt: Date.UTC(2026, 11, 14, 9, 0, 0) },
      canEdit: true,
      nowMs,
      timeZone: 'UTC',
    });
    const overdueBadge = findFirst(
      overdueTree,
      (n) => n.props['data-testid'] === 'task-badge-reminder',
    );
    expect(String(overdueBadge!.props.className)).toContain('rose');

    mocks.beginRender();
    const passedTodayTree = TodoItem({
      todo: { ...baseTodo, reminderAt: Date.UTC(2026, 11, 15, 9, 0, 0) },
      canEdit: true,
      nowMs,
      timeZone: 'UTC',
    });
    const passedBadge = findFirst(
      passedTodayTree,
      (n) => n.props['data-testid'] === 'task-badge-reminder',
    );
    expect(String(passedBadge!.props.className)).toContain('amber');
  });

  it('TodoItem forwards nowMs and timeZone to recursive subtask TodoItem renders', () => {
    const nowMs = Date.UTC(2026, 11, 15, 14, 0, 0);
    const parentTodo: Todo = {
      id: 'parent-1',
      listId: 'l1',
      text: 'Parent',
      completed: false,
      createdAt: 1000,
      priority: 'none',
      reminderSent: false,
    };
    const activeSubtask: Todo = {
      id: 'sub-1',
      listId: 'l1',
      parentId: 'parent-1',
      text: 'Active subtask',
      completed: false,
      createdAt: 1001,
      priority: 'none',
      reminderAt: Date.UTC(2026, 11, 14, 9, 0, 0),
      reminderSent: false,
    };

    mocks.beginRender();
    const tree = TodoItem({
      todo: parentTodo,
      subtasks: [activeSubtask],
      canEdit: true,
      nowMs,
      timeZone: 'America/Los_Angeles',
    });

    const childTodoItems = findAll(tree, (n) => n.type === TodoItem);
    expect(childTodoItems).toHaveLength(1);
    expect(childTodoItems[0].props.isSubtask).toBe(true);
    expect(childTodoItems[0].props.nowMs).toBe(nowMs);
    expect(childTodoItems[0].props.timeZone).toBe('America/Los_Angeles');
  });

  describe('completeSmartViewTask runtime behavior', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('checks off an incomplete task with POST to URL-encoded endpoint and calls onSuccess', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);

      const onSuccess = vi.fn();
      const onError = vi.fn();
      const onForgottenTimer = vi.fn();

      await completeSmartViewTask(
        {
          id: 'task/123?a=1',
          listId: 'l1',
          listName: 'Inbox',
          text: 'Special ID task',
          completed: false,
          canEdit: true,
        },
        { onSuccess, onError, onForgottenTimer },
      );

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const readFetchCall = (call: unknown[] | undefined): [unknown, RequestInit] => {
        const init = call?.[1];
        if (!isRecord(init)) throw new Error('Expected RequestInit');
        return [call?.[0], init];
      };
      const [url, init] = readFetchCall(fetchMock.mock.calls[0]);
      expect(url).toBe('/api/v1/todos/task%2F123%3Fa%3D1/completed');
      expect(init.method).toBe('POST');
      expect(init.method).not.toBe('PUT');
      expect(JSON.parse(typeof init.body === 'string' ? init.body : '')).toEqual({
        completed: true,
        source: 'web',
      });
      expect(onSuccess).toHaveBeenCalledTimes(1);
      expect(onError).not.toHaveBeenCalled();
      expect(onForgottenTimer).not.toHaveBeenCalled();
    });

    it('unchecks a completed task and skips onForgottenTimer even when durationSeconds is large', async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            completion: { id: 'comp-1', durationSeconds: 36000 },
          }),
          { status: 200 },
        ),
      );
      vi.stubGlobal('fetch', fetchMock);

      const onSuccess = vi.fn();
      const onError = vi.fn();
      const onForgottenTimer = vi.fn();

      await completeSmartViewTask(
        {
          id: 'task-done',
          listId: 'l1',
          listName: 'Inbox',
          text: 'Completed task',
          completed: true,
          durationMinutes: 15,
          canEdit: true,
        },
        { onSuccess, onError, onForgottenTimer },
      );

      const init = fetchMock.mock.calls[0]?.[1];
      if (!isRecord(init)) throw new Error('Expected RequestInit');
      expect(init.method).toBe('POST');
      expect(JSON.parse(typeof init.body === 'string' ? init.body : '')).toEqual({
        completed: false,
        source: 'web',
      });
      expect(onForgottenTimer).not.toHaveBeenCalled();
      expect(onSuccess).toHaveBeenCalledTimes(1);
      expect(onError).not.toHaveBeenCalled();
    });

    it('includes expectedReminderAt for recurring tasks (timestamp and null)', async () => {
      const fetchMock = vi
        .fn()
        .mockImplementation(() =>
          Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 })),
        );
      vi.stubGlobal('fetch', fetchMock);

      const onSuccess = vi.fn();
      const onError = vi.fn();

      await completeSmartViewTask(
        {
          id: 'rec-ts',
          listId: 'l1',
          listName: 'Inbox',
          text: 'Recurring with reminder',
          completed: false,
          recurrence: 'weekly',
          reminderAt: 1734278400000,
          canEdit: true,
        },
        { onSuccess, onError },
      );

      await completeSmartViewTask(
        {
          id: 'rec-null',
          listId: 'l1',
          listName: 'Inbox',
          text: 'Recurring without reminder',
          completed: false,
          recurrence: 'daily',
          reminderAt: null,
          canEdit: true,
        },
        { onSuccess, onError },
      );

      expect(fetchMock).toHaveBeenCalledTimes(2);
      const bodyAt = (idx: number): unknown => {
        const callInit = fetchMock.mock.calls[idx]?.[1];
        if (!isRecord(callInit) || typeof callInit.body !== 'string') {
          throw new Error(`Expected JSON string body at call ${idx}`);
        }
        return JSON.parse(callInit.body);
      };
      expect(bodyAt(0)).toEqual({
        completed: true,
        expectedReminderAt: 1734278400000,
        source: 'web',
      });
      expect(bodyAt(1)).toEqual({
        completed: true,
        expectedReminderAt: null,
        source: 'web',
      });
      expect(onSuccess).toHaveBeenCalledTimes(2);
      expect(onError).not.toHaveBeenCalled();
    });

    it('returns immediately for read-only tasks without calling fetch or onSuccess', async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);

      const onSuccess = vi.fn();
      const onError = vi.fn();

      await completeSmartViewTask(
        {
          id: 'ro-1',
          listId: 'l1',
          listName: 'Shared',
          text: 'Read-only',
          completed: false,
          canEdit: false,
        },
        { onSuccess, onError },
      );

      expect(fetchMock).not.toHaveBeenCalled();
      expect(onSuccess).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
    });

    it('calls onError on HTTP error responses (405/500) and rejected fetch without calling onSuccess', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(new Response('Method Not Allowed', { status: 405 }))
        .mockResolvedValueOnce(new Response('Server Error', { status: 500 }))
        .mockRejectedValueOnce(new Error('Network error'));
      vi.stubGlobal('fetch', fetchMock);

      const onSuccess = vi.fn();
      const onError = vi.fn();

      const task: SmartViewTask = {
        id: 'err-1',
        listId: 'l1',
        listName: 'Inbox',
        text: 'Failing task',
        completed: false,
        canEdit: true,
      };

      await completeSmartViewTask(task, { onSuccess, onError });
      await completeSmartViewTask(task, { onSuccess, onError });
      await completeSmartViewTask(task, { onSuccess, onError });

      expect(onError).toHaveBeenCalledTimes(3);
      expect(onError).toHaveBeenNthCalledWith(1, "Couldn't update task");
      expect(onError).toHaveBeenNthCalledWith(2, "Couldn't update task");
      expect(onError).toHaveBeenNthCalledWith(3, "Couldn't update task");
      expect(onSuccess).not.toHaveBeenCalled();
    });

    it('calls onForgottenTimer when forgotten timer threshold is exceeded on completion', async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            completion: { id: 'comp-99', durationSeconds: 36000 },
          }),
          { status: 200 },
        ),
      );
      vi.stubGlobal('fetch', fetchMock);

      const onSuccess = vi.fn();
      const onError = vi.fn();
      const onForgottenTimer = vi.fn();

      await completeSmartViewTask(
        {
          id: 'timer-1',
          listId: 'l1',
          listName: 'Inbox',
          text: 'Long running task',
          completed: false,
          durationMinutes: 25,
          canEdit: true,
        },
        { onSuccess, onError, onForgottenTimer },
      );

      expect(onForgottenTimer).toHaveBeenCalledTimes(1);
      expect(onForgottenTimer).toHaveBeenCalledWith({
        completionId: 'comp-99',
        taskText: 'Long running task',
        elapsedSeconds: 36000,
        estimatedMinutes: 25,
      });
      expect(onSuccess).toHaveBeenCalledTimes(1);
      expect(onError).not.toHaveBeenCalled();
    });

    it('skips onForgottenTimer when completion.id is missing or empty', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              completion: { durationSeconds: 36000 },
            }),
            { status: 200 },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              completion: { id: '', durationSeconds: 36000 },
            }),
            { status: 200 },
          ),
        );
      vi.stubGlobal('fetch', fetchMock);

      const onSuccess = vi.fn();
      const onError = vi.fn();
      const onForgottenTimer = vi.fn();

      const task: SmartViewTask = {
        id: 'timer-no-id',
        listId: 'l1',
        listName: 'Inbox',
        text: 'Long running task',
        completed: false,
        durationMinutes: 25,
        canEdit: true,
      };

      await completeSmartViewTask(task, { onSuccess, onError, onForgottenTimer });
      await completeSmartViewTask(task, { onSuccess, onError, onForgottenTimer });

      expect(onForgottenTimer).not.toHaveBeenCalled();
      expect(onSuccess).toHaveBeenCalledTimes(2);
      expect(onError).not.toHaveBeenCalled();
    });

    it('invokes onOpenSubtasksError on HTTP 409 open_subtasks without calling onError, and forwards subtaskAction', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              error: 'Task has open subtasks',
              code: 'open_subtasks',
              openSubtaskCount: 2,
              pendingDeleteCount: 1,
            }),
            { status: 409 },
          ),
        )
        .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);

      const onSuccess = vi.fn();
      const onError = vi.fn();
      const onOpenSubtasksError = vi.fn();

      const task: SmartViewTask = {
        id: 'parent-1',
        listId: 'l1',
        listName: 'Inbox',
        text: 'Parent task',
        completed: false,
        canEdit: true,
      };

      await completeSmartViewTask(task, { onSuccess, onError, onOpenSubtasksError });

      expect(onOpenSubtasksError).toHaveBeenCalledTimes(1);
      expect(onOpenSubtasksError).toHaveBeenCalledWith(task, 2, 1);
      expect(onError).not.toHaveBeenCalled();
      expect(onSuccess).not.toHaveBeenCalled();

      await completeSmartViewTask(task, { onSuccess, onError, onOpenSubtasksError }, 'promote');
      const retryInit = fetchMock.mock.calls[1]?.[1];
      if (!isRecord(retryInit) || typeof retryInit.body !== 'string') {
        throw new Error('Expected retry RequestInit body');
      }
      expect(JSON.parse(retryInit.body)).toEqual({
        completed: true,
        subtaskAction: 'promote',
        source: 'web',
      });
      expect(onSuccess).toHaveBeenCalledTimes(1);
      expect(onError).not.toHaveBeenCalled();
    });
  });
});
