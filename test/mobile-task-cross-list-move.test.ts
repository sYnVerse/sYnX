import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '../node_modules/@tanstack/react-query/build/modern/index.js';
import type { TodoItem } from '../shared';

const mocks = vi.hoisted(() => {
  Object.defineProperty(globalThis, '__DEV__', {
    value: false,
    writable: true,
    configurable: true,
  });
  const apiPut = vi.fn();
  const showError = vi.fn();
  const showSuccess = vi.fn();

  let currentQueryClient: unknown = null;
  const isInitializer = <T>(value: T | (() => T)): value is () => T => typeof value === 'function';
  const react = {
    createContext: (val: unknown) => ({ _currentValue: val, Provider: () => null }),
    useContext: (ctx: object) => Object.getOwnPropertyDescriptor(ctx, '_currentValue')?.value,
    useRef: <T>(init: T) => ({ current: init }),
    useState: <T>(init: T | (() => T)) => [isInitializer(init) ? init() : init, vi.fn()],
    useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
    useEffect: vi.fn(),
  };

  return {
    apiPut,
    showError,
    showSuccess,
    react,
    setQueryClient: (qc: unknown) => {
      currentQueryClient = qc;
    },
    getQueryClient: () => currentQueryClient,
  };
});

vi.mock('react', () => ({ ...mocks.react, default: mocks.react }));
vi.mock('react-native', () => ({
  Alert: { alert: vi.fn() },
  Platform: { OS: 'ios' },
}));
vi.mock('expo-haptics', () => ({
  impactAsync: vi.fn(),
  notificationAsync: vi.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
}));
vi.mock('@tanstack/react-query', async () => {
  const actual = await vi.importActual<typeof import('@tanstack/react-query')>(
    '../node_modules/@tanstack/react-query/build/modern/index.js',
  );
  return {
    ...actual,
    useQueryClient: () => mocks.getQueryClient(),
    useMutation: (opts: {
      mutationFn: (vars: unknown) => Promise<unknown>;
      onMutate?: (vars: unknown) => Promise<unknown>;
      onSuccess?: (data: unknown, vars: unknown, ctx: unknown) => void;
      onError?: (err: unknown, vars: unknown, ctx: unknown) => void;
      onSettled?: (data: unknown, err: unknown, vars: unknown, ctx: unknown) => void;
    }) => ({
      mutate: () => {},
      mutateAsync: async (vars: unknown) => {
        const ctx = opts.onMutate ? await opts.onMutate(vars) : undefined;
        try {
          const data = await opts.mutationFn(vars);
          opts.onSuccess?.(data, vars, ctx);
          opts.onSettled?.(data, undefined, vars, ctx);
          return data;
        } catch (err) {
          opts.onError?.(err, vars, ctx);
          opts.onSettled?.(undefined, err, vars, ctx);
          throw err;
        }
      },
    }),
  };
});
vi.mock('../mobile/src/api/client', () => ({
  apiClient: {
    put: mocks.apiPut,
    post: vi.fn(),
    delete: vi.fn(),
  },
}));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({ hapticsEnabled: false }),
}));
vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({
    showError: mocks.showError,
    showSuccess: mocks.showSuccess,
    showInfo: vi.fn(),
  }),
}));
vi.mock('../mobile/src/services/calendar', () => ({
  syncTaskToNativeCalendar: vi.fn(async () => {}),
  removeTaskFromNativeCalendar: vi.fn(async () => {}),
}));
vi.mock('../mobile/src/services/listNames', () => ({
  getCachedListName: () => 'List',
}));

let activeQueryClient: QueryClient;

import { useTaskMutations } from '../mobile/src/hooks/useTaskMutations';

function makeTodo(id: string, listId: string): TodoItem {
  return {
    id,
    listId,
    text: `Task ${id}`,
    completed: false,
    createdAt: 1000,
    priority: 'none',
    reminderSent: false,
    recurrence: 'none',
  };
}

describe('mobile useTaskMutations cross-list move (#396)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    activeQueryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    mocks.setQueryClient(activeQueryClient);
    activeQueryClient.setQueryData(['todos', 'list-1'], [makeTodo('t1', 'list-1')]);
    activeQueryClient.setQueryData(['todos', 'list-2'], [makeTodo('t2', 'list-2')]);
  });

  it('optimistically moves task from source list cache to target list cache', async () => {
    mocks.apiPut.mockResolvedValue({
      data: { todo: makeTodo('t1', 'list-2') },
    });

    const { updateMutation } = useTaskMutations('list-1');
    await updateMutation.mutateAsync({
      id: 't1',
      payload: { listId: 'list-2' },
    });

    const src = activeQueryClient.getQueryData<TodoItem[]>(['todos', 'list-1']);
    const dest = activeQueryClient.getQueryData<TodoItem[]>(['todos', 'list-2']);
    expect(src?.map((t) => t.id)).toEqual([]);
    expect(dest?.map((t) => t.id)).toEqual(['t2', 't1']);
    expect(dest?.find((t) => t.id === 't1')?.listId).toBe('list-2');
  });

  it('rolls back source and target list caches on API error', async () => {
    mocks.apiPut.mockRejectedValue(new Error('Network failure'));

    const { updateMutation } = useTaskMutations('list-1');
    await expect(
      updateMutation.mutateAsync({
        id: 't1',
        payload: { listId: 'list-2' },
      }),
    ).rejects.toThrow('Network failure');

    const src = activeQueryClient.getQueryData<TodoItem[]>(['todos', 'list-1']);
    const dest = activeQueryClient.getQueryData<TodoItem[]>(['todos', 'list-2']);
    expect(src?.map((t) => t.id)).toEqual(['t1']);
    expect(dest?.map((t) => t.id)).toEqual(['t2']);
    expect(mocks.showError).toHaveBeenCalled();
  });

  it('remaps subtask listId optimistically and restores original index on rollback', async () => {
    const t0 = makeTodo('t0', 'list-1');
    const t1WithSub: TodoItem = {
      ...makeTodo('t1', 'list-1'),
      subtasks: [{ ...makeTodo('s1', 'list-1'), parentId: 't1' }],
    };
    const t2 = makeTodo('t2', 'list-1');
    activeQueryClient.setQueryData(['todos', 'list-1'], [t0, t1WithSub, t2]);

    let optimisticSubListId: string | undefined;
    mocks.apiPut.mockImplementation(async () => {
      const destDuringFlight = activeQueryClient.getQueryData<TodoItem[]>(['todos', 'list-2']);
      optimisticSubListId = destDuringFlight?.find((t) => t.id === 't1')?.subtasks?.[0]?.listId;
      throw new Error('Rollback check');
    });

    const { updateMutation } = useTaskMutations('list-1');
    await expect(
      updateMutation.mutateAsync({
        id: 't1',
        payload: { listId: 'list-2' },
      }),
    ).rejects.toThrow('Rollback check');

    expect(optimisticSubListId).toBe('list-2');
    const srcAfterRollback = activeQueryClient.getQueryData<TodoItem[]>(['todos', 'list-1']);
    expect(srcAfterRollback?.map((t) => t.id)).toEqual(['t0', 't1', 't2']);
  });
});
