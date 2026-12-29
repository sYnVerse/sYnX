import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GUEST_STORAGE_KEY } from '../web/app/features/list/guest-lists';
import type { Todo } from '../backend/services/to-do-manager';

import { findAll, findFirst } from './helpers/jsxTree';

const mocks = vi.hoisted(() => {
  const store = new Map<string, string>();
  const callWebApi =
    vi.fn<
      (
        endpoint: { path: string; method: string },
        init: { body: Record<string, unknown> },
      ) => Promise<Response>
    >();
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const stateValues = new Map<number, any>();
  let stateIndex = 0;
  const isInitializer = <T>(value: T | (() => T)): value is () => T => typeof value === 'function';
  const isUpdater = <T>(value: T | ((prev: T) => T)): value is (prev: T) => T =>
    typeof value === 'function';
  const react = {
    ...jsxRuntime,
    createContext: (defaultValue: unknown) => ({ _currentValue: defaultValue }),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useMemo: <T>(factory: () => T) => factory(),
    useOptimistic: <T>(val: T) => [val, () => {}],
    useContext: () => ({
      isLoggedIn: false,
      canSetReminders: true,
      currentUserId: 'guest_1',
      listOwnerId: 'guest_1',
      onGuestAction: vi.fn(),
    }),
    useEffect: () => {},
    useRef: <T>(initial: T) => ({ current: initial }),
    useState: <T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] => {
      const idx = stateIndex++;
      if (!stateValues.has(idx)) {
        stateValues.set(idx, isInitializer(initial) ? initial() : initial);
      }
      const setter = (next: T | ((prev: T) => T)) => {
        const prev: T = stateValues.get(idx);
        stateValues.set(idx, isUpdater(next) ? next(prev) : next);
      };
      return [stateValues.get(idx), setter];
    },
  };
  const resetModalState = () => {
    stateValues.clear();
    stateIndex = 0;
  };
  return { store, callWebApi, react, jsxRuntime, resetModalState };
});

vi.mock('react', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('react-router', () => ({
  useFetcher: () => ({ state: 'idle', data: undefined, submit: vi.fn() }),
}));
vi.mock('~/components/WebModal', () => ({
  WebModal: function WebModal() {
    return null;
  },
}));
vi.mock('~/components/UnsavedChangesModal', () => ({
  UnsavedChangesModal: function UnsavedChangesModal() {
    return null;
  },
}));
vi.mock('~/lib/api-client', () => ({
  callWebApi: mocks.callWebApi,
}));
vi.mock('~/client-storage', () => ({
  readStoredValue: (key: string) => mocks.store.get(key) ?? null,
  writeStoredValue: (key: string, value: string | null) => {
    if (value === null) mocks.store.delete(key);
    else mocks.store.set(key, value);
    return true;
  },
  writeStoredValueStrict: (key: string, value: string | null) => {
    if (value === null) mocks.store.delete(key);
    else mocks.store.set(key, value);
    return true;
  },
  useHydrated: () => true,
  useStoredValue: (key: string) => [mocks.store.get(key) ?? null, vi.fn()] as const,
}));

import { EditTaskModal } from '../web/app/components/calendar/EditTaskModal';
import { useGuestLists } from '../web/app/features/list/hooks/useGuestLists';
import { saveSmartViewBatchEdit } from '../web/app/features/list/smart-view-actions';
import {
  computeRescheduledReminderAt,
  parseRecoveredTaskDraft,
  serializeRecoveredTaskDraft,
  type RecoveredTaskDraft,
} from '../shared';

function readGuestTodos(): Todo[] {
  const raw = mocks.store.get(GUEST_STORAGE_KEY);
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || typeof parsed[0] !== 'object' || parsed[0] === null) return [];
  const first: { todos?: unknown } = parsed[0];
  return Array.isArray(first.todos) ? first.todos : [];
}

describe('useGuestLists recurrence anchor', () => {
  beforeEach(() => {
    mocks.store.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T08:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('initializes recurrenceAnchorAt on create, preserves on rescheduleOverdue and one-off update, and advances from anchor on toggle', () => {
    const guest = useGuestLists({
      isLoggedIn: false,
      userId: 'guest_1',
      serverLists: [],
      activeListId: 'guest_default',
    });

    const dec1 = Date.parse('2026-12-01T09:00:00Z');
    guest.handleGuestAction('create', {
      text: 'Monthly rent',
      priority: 'none',
      reminderAt: dec1,
      recurrence: 'monthly',
    });

    let todos = readGuestTodos();
    expect(todos).toHaveLength(1);
    const id = todos[0].id;
    expect(todos[0].recurrenceAnchorAt).toBe(dec1);

    // Overdue triage moves reminderAt to Dec 16, preserves recurrenceAnchorAt = Dec 1
    const updatedCount = guest.rescheduleOverdue('today');
    expect(updatedCount).toBe(1);
    todos = readGuestTodos();
    expect(todos[0].reminderAt).toBe(computeRescheduledReminderAt(dec1, 'today', Date.now()));
    expect(todos[0].recurrenceAnchorAt).toBe(dec1);

    // One-off updateTodo (updateRecurrenceAnchor: false) preserves anchor
    const dec18 = Date.parse('2026-12-18T11:00:00Z');
    guest.handleGuestAction('updateTodo', {
      id,
      reminderAt: dec18,
      updateRecurrenceAnchor: false,
    });
    todos = readGuestTodos();
    expect(todos[0].reminderAt).toBe(dec18);
    expect(todos[0].recurrenceAnchorAt).toBe(dec1);

    // Completing advances +1 month from Dec 1 anchor -> Jan 1, keeping Dec 1 anchor
    guest.handleGuestAction('toggle', { id });
    todos = readGuestTodos();
    expect(todos[0].completed).toBe(false);
    expect(todos[0].recurrenceAnchorAt).toBe(dec1);
    const nextDate = new Date(todos[0].reminderAt!);
    expect(nextDate.getUTCFullYear()).toBe(2027);
    expect(nextDate.getUTCMonth()).toBe(0);
    expect(nextDate.getUTCDate()).toBe(1);

    // Updating with updateRecurrenceAnchor: true updates anchor
    const jan10 = Date.parse('2027-01-10T09:00:00Z');
    guest.handleGuestAction('updateTodo', {
      id,
      reminderAt: jan10,
      updateRecurrenceAnchor: true,
    });
    todos = readGuestTodos();
    expect(todos[0].reminderAt).toBe(jan10);
    expect(todos[0].recurrenceAnchorAt).toBe(jan10);
  });

  it('saveSmartViewBatchEdit forwards updateRecurrenceAnchor: false for signed-in PUT and Guest Mode updateTodo', async () => {
    const dec1 = Date.parse('2026-12-01T09:00:00Z');
    const dec18 = Date.parse('2026-12-18T11:00:00Z');
    const todo: Todo = {
      id: 'todo-sv-1',
      listId: 'list-sv-1',
      text: 'Monthly rent',
      completed: false,
      createdAt: dec1,
      priority: 'none',
      reminderAt: dec1,
      recurrence: 'monthly',
      recurrenceAnchorAt: dec1,
    };

    // Signed-in Smart View save
    mocks.callWebApi.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const onSuccess = vi.fn();
    const onError = vi.fn();
    await saveSmartViewBatchEdit(
      {
        todo,
        dirtyFields: ['reminderAt'],
        changes: { reminderAt: dec18 },
        baseFields: { reminderAt: dec1 },
        updateRecurrenceAnchor: false,
      },
      {
        isLoggedIn: true,
        handleGuestAction: vi.fn(),
        onSuccess,
        onError,
      },
    );

    expect(mocks.callWebApi).toHaveBeenCalledTimes(1);
    const [endpoint, init] = mocks.callWebApi.mock.calls[0];
    expect(endpoint.path).toBe('/api/v1/todos/todo-sv-1');
    expect(endpoint.method).toBe('PUT');
    expect(init.body).toEqual({
      reminderAt: dec18,
      updateRecurrenceAnchor: false,
      baseFields: { reminderAt: dec1 },
    });
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();

    // Guest Mode Smart View save
    const handleGuestAction = vi.fn();
    await saveSmartViewBatchEdit(
      {
        todo,
        dirtyFields: ['reminderAt'],
        changes: { reminderAt: dec18 },
        baseFields: { reminderAt: dec1 },
        updateRecurrenceAnchor: false,
      },
      {
        isLoggedIn: false,
        handleGuestAction,
        onSuccess: vi.fn(),
        onError: vi.fn(),
      },
    );

    expect(handleGuestAction).toHaveBeenCalledWith('updateTodo', {
      id: 'todo-sv-1',
      listId: 'list-sv-1',
      reminderAt: dec18,
      updateRecurrenceAnchor: false,
    });
  });

  it('preserves updateRecurrenceAnchor: false in Guest Mode recovered drafts', () => {
    const dec1 = Date.parse('2026-12-01T09:00:00Z');
    const dec18 = Date.parse('2026-12-18T11:00:00Z');
    const draft: RecoveredTaskDraft = {
      version: 1,
      kind: 'modal',
      todoId: 'guest-todo-1',
      listId: 'guest_default',
      isGuest: true,
      dirtyFields: ['reminderAt'],
      draftValues: {
        reminderAt: dec18,
        updateRecurrenceAnchor: false,
      },
      baseFields: { reminderAt: dec1 },
      isConflict: false,
      conflictingFields: [],
      savedAt: Date.now(),
    };

    const parsed = parseRecoveredTaskDraft(serializeRecoveredTaskDraft(draft), Date.now());
    expect(parsed).not.toBeNull();
    expect(parsed?.draftValues.reminderAt).toBe(dec18);
    expect(parsed?.draftValues.updateRecurrenceAnchor).toBe(false);

    mocks.resetModalState();
    const tree = EditTaskModal({
      todo: {
        id: 'guest-todo-1',
        listId: 'guest_default',
        text: 'Monthly rent',
        completed: false,
        createdAt: dec1,
        priority: 'none',
        reminderAt: dec1,
        recurrence: 'monthly',
      },
      canEdit: true,
      recoveredDraft: parsed!,
      onClose: vi.fn(),
    });
    const radios = findAll(tree, (n) => n.type === 'input' && n.props.type === 'radio');
    expect(radios).toHaveLength(2);
    const labels = findAll(tree, (n) => n.type === 'label');
    const updateScheduleLabel = labels.find((n) =>
      JSON.stringify(n).includes('Update recurring schedule'),
    );
    const thisOccurrenceLabel = labels.find((n) =>
      JSON.stringify(n).includes('This occurrence only'),
    );
    const updateScheduleRadio = updateScheduleLabel
      ? findFirst(updateScheduleLabel, (n) => n.type === 'input' && n.props.type === 'radio')
      : null;
    const thisOccurrenceRadio = thisOccurrenceLabel
      ? findFirst(thisOccurrenceLabel, (n) => n.type === 'input' && n.props.type === 'radio')
      : null;
    expect(updateScheduleRadio).toBeTruthy();
    expect(updateScheduleRadio!.props.checked).toBe(false);
    expect(thisOccurrenceRadio).toBeTruthy();
    expect(thisOccurrenceRadio!.props.checked).toBe(true);
  });
});
