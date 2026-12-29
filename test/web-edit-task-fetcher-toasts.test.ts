import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { findFirst, collectText } from './helpers/jsxTree';

type MockFetcherState = {
  state: 'idle' | 'submitting' | 'loading';
  data: unknown;
};

const harness = vi.hoisted(() => {
  const fetcherStates = new Map<string, MockFetcherState>();
  const fetcherSubmits = new Map<string, ReturnType<typeof vi.fn>>();
  const hookStates: unknown[] = [];
  const effects: { deps?: unknown[]; fn: () => void | (() => void) }[] = [];
  let hookIdx = 0;

  function isSameDeps(a?: unknown[], b?: unknown[]) {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  }

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };

  const useState = <T>(initial: T | (() => T)) => {
    const idx = hookIdx++;
    if (!(idx in hookStates)) {
      hookStates[idx] =
        typeof initial === 'function' ? Reflect.apply(initial, undefined, []) : initial;
    }
    const setState = (next: T | ((prev: T) => T)) => {
      hookStates[idx] =
        typeof next === 'function' ? Reflect.apply(next, undefined, [hookStates[idx]]) : next;
    };
    return [hookStates[idx], setState] as const;
  };

  const useRef = (initial: unknown): { current: unknown } => {
    const idx = hookIdx++;
    const existing = hookStates[idx];
    if (existing && typeof existing === 'object' && 'current' in existing) {
      return existing;
    }
    const ref = { current: initial };
    hookStates[idx] = ref;
    return ref;
  };

  const useEffect = (fn: () => void | (() => void), deps?: unknown[]) => {
    const idx = hookIdx++;
    const prev = effects[idx];
    if (!prev || !deps || !isSameDeps(prev.deps, deps)) {
      effects[idx] = { deps, fn };
      fn();
    }
  };

  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState,
    useRef,
    useEffect,
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useContext: (ctx: unknown) =>
      ctx && typeof ctx === 'object'
        ? Object.getOwnPropertyDescriptor(ctx, '_currentValue')?.value
        : undefined,
    createContext: <T>(defaultValue: T) => ({
      _currentValue: defaultValue,
      Provider: ({ children }: { children?: unknown }) => children,
    }),
    useOptimistic: <T>(passthrough: T) => [passthrough, () => {}] as const,
  };
  react.default = react;

  return {
    fetcherStates,
    fetcherSubmits,
    jsxRuntime,
    react,
    reset() {
      fetcherStates.clear();
      fetcherSubmits.clear();
      hookStates.length = 0;
      effects.length = 0;
      hookIdx = 0;
    },
    startRender() {
      hookIdx = 0;
    },
    getFetcher(key: string): MockFetcherState {
      let existing = fetcherStates.get(key);
      if (!existing) {
        existing = { state: 'idle', data: undefined };
        fetcherStates.set(key, existing);
      }
      return existing;
    },
    getSubmit(key: string) {
      let fn = fetcherSubmits.get(key);
      if (!fn) {
        fn = vi.fn();
        fetcherSubmits.set(key, fn);
      }
      return fn;
    },
  };
});

vi.mock('react', () => harness.react);
vi.mock('../node_modules/react', () => harness.react);
vi.mock('../node_modules/react/index.js', () => harness.react);
vi.mock('react/jsx-runtime', () => harness.jsxRuntime);
vi.mock('../node_modules/react/jsx-runtime', () => harness.jsxRuntime);
vi.mock('../node_modules/react/jsx-runtime.js', () => harness.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => harness.jsxRuntime);
vi.mock('../node_modules/react/jsx-dev-runtime', () => harness.jsxRuntime);
vi.mock('../node_modules/react/jsx-dev-runtime.js', () => harness.jsxRuntime);

vi.mock('react-router', () => ({
  useFetcher: vi.fn((opts?: { key?: string }) => {
    const key = opts?.key ?? '__default__';
    const entry = harness.getFetcher(key);
    return {
      key,
      state: entry.state,
      data: entry.data,
      Form: 'form',
      submit: harness.getSubmit(key),
    };
  }),
  href: (path: string) => path,
}));

vi.mock('../web/app/guest-context', () => ({
  GUEST_REMINDER_HINT: 'Sign in to enable reminders',
  GuestContext: {
    _currentValue: {
      isLoggedIn: true,
      canSetReminders: true,
      onGuestAction: vi.fn(),
    },
  },
}));

import {
  EDIT_TASK_FETCHER_KEYS,
  useEditTaskFetcherToasts,
} from '../web/app/features/list/hooks/useFetcherToast';
import { EditTaskModal } from '../web/app/components/calendar/EditTaskModal';

describe('EditTaskModal page-level error toast surfacing', () => {
  let originalDocument: unknown;
  let originalFetch: unknown;
  let originalConfirm: unknown;

  beforeEach(() => {
    harness.reset();
    vi.clearAllMocks();
    originalDocument = (globalThis as { document?: unknown }).document;
    originalFetch = (globalThis as { fetch?: unknown }).fetch;
    originalConfirm = (globalThis as { confirm?: unknown }).confirm;
    (globalThis as { document?: unknown }).document = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    (globalThis as { fetch?: unknown }).fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ completions: [] }),
    });
    (globalThis as { confirm?: unknown }).confirm = vi.fn(() => true);
  });

  afterEach(() => {
    (globalThis as { document?: unknown }).document = originalDocument;
    (globalThis as { fetch?: unknown }).fetch = originalFetch;
    (globalThis as { confirm?: unknown }).confirm = originalConfirm;
  });

  function RenderToastHarness(onToast: (message: string) => void) {
    harness.startRender();
    useEditTaskFetcherToasts(onToast);
  }

  it('subscribes to the keyed EditTaskModal delete fetcher and surfaces settled server errors once', () => {
    const onToast = vi.fn();
    RenderToastHarness(onToast);

    expect(Array.from(harness.fetcherStates.keys())).toEqual([EDIT_TASK_FETCHER_KEYS.delete]);
    expect(onToast).not.toHaveBeenCalled();

    // Settling deleteFetcher with an error fires onToast once.
    const deleteError = { error: 'Task not found' };
    harness.fetcherStates.set(EDIT_TASK_FETCHER_KEYS.delete, { state: 'idle', data: deleteError });
    RenderToastHarness(onToast);
    expect(onToast).toHaveBeenCalledTimes(1);
    expect(onToast).toHaveBeenCalledWith('Task not found');

    // Re-rendering with the same data reference does not duplicate the toast.
    RenderToastHarness(onToast);
    expect(onToast).toHaveBeenCalledTimes(1);
  });

  it('ignores in-flight fetchers, clean successes, and collaborator pending-approval notices', () => {
    const onToast = vi.fn();
    RenderToastHarness(onToast);

    harness.fetcherStates.set(EDIT_TASK_FETCHER_KEYS.delete, {
      state: 'submitting',
      data: { error: 'Stale error while resubmitting' },
    });
    RenderToastHarness(onToast);
    expect(onToast).not.toHaveBeenCalled();

    harness.fetcherStates.set(EDIT_TASK_FETCHER_KEYS.delete, {
      state: 'idle',
      data: { success: true },
    });
    RenderToastHarness(onToast);
    expect(onToast).not.toHaveBeenCalled();

    harness.fetcherStates.set(EDIT_TASK_FETCHER_KEYS.delete, {
      state: 'idle',
      data: { pendingApproval: true, message: 'Delete request sent to list owner for approval' },
    });
    RenderToastHarness(onToast);
    expect(onToast).not.toHaveBeenCalled();
  });

  it('wires rendered EditTaskModal to keyed delete fetcher, onBatchSave, and onClose', () => {
    const onClose = vi.fn();
    const onBatchSave = vi.fn();
    const props: Parameters<typeof EditTaskModal>[0] = {
      todo: {
        id: 't-1',
        list_id: 'list-1',
        text: 'Original task',
        completed: false,
        created_at: 1_700_000_000_000,
        priority: 'none',
        reminder_at: null,
        reminder_sent: 0,
        recurrence: 'none',
        is_owner: 1,
      },
      onClose,
      onBatchSave,
    };

    harness.startRender();
    const tree = EditTaskModal(props);
    expect(harness.fetcherStates.has(EDIT_TASK_FETCHER_KEYS.delete)).toBe(true);

    const invokeProp = (
      node: { props: Record<string, unknown> },
      name: string,
      ...args: unknown[]
    ) => {
      const fn = node.props[name];
      if (typeof fn !== 'function') throw new Error(`Expected ${name} to be a function`);
      Reflect.apply(fn, undefined, args);
    };

    // Edit title and click Save Changes -> calls onBatchSave and closes
    const titleInput = findFirst(
      tree,
      (el) => el.type === 'input' && el.props.value === 'Original task',
    );
    expect(titleInput).not.toBeNull();
    invokeProp(titleInput!, 'onChange', {
      target: { value: 'Updated task' },
    });

    harness.startRender();
    const updatedTree = EditTaskModal(props);
    const form = findFirst(updatedTree, (el) => el.type === 'form');
    expect(form).not.toBeNull();
    const saveBtn = findFirst(
      updatedTree,
      (el) => el.type === 'button' && collectText(el).trim() === 'Save Changes',
    );
    expect(saveBtn).not.toBeNull();
    expect(saveBtn!.props.type).toBe('submit');
    invokeProp(form!, 'onSubmit', {
      preventDefault: vi.fn(),
    });
    expect(onBatchSave).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Confirming delete submits via the keyed delete fetcher
    const deleteBtn = findFirst(
      updatedTree,
      (el) => el.type === 'button' && collectText(el).trim() === 'Delete',
    );
    expect(deleteBtn).not.toBeNull();
    invokeProp(deleteBtn!, 'onClick');
    expect(harness.getSubmit(EDIT_TASK_FETCHER_KEYS.delete)).toHaveBeenCalledWith(
      { intent: 'delete', id: 't-1' },
      { method: 'post' },
    );
  });
});
