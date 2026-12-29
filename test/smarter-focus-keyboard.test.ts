import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { findFirst } from './helpers/jsxTree';

const mocks = vi.hoisted(() => {
  let hookStates: any[] = [];
  let hookIndex = 0;

  const resetHooks = () => {
    hookStates = [];
    hookIndex = 0;
  };
  const beginRender = () => {
    hookIndex = 0;
  };

  const isInitializer = <T>(value: T | (() => T)): value is () => T => typeof value === 'function';
  const isUpdater = <T>(value: T | ((prev: T) => T)): value is (prev: T) => T =>
    typeof value === 'function';

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: <T>(initial: T | (() => T)) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = isInitializer(initial) ? initial() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev: T = hookStates[idx];
        hookStates[idx] = isUpdater(next) ? next(prev) : next;
      };
      return [hookStates[idx], setState] as const;
    },
    useRef: <T>(initial: T): { current: T } => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = { current: initial };
      }
      return hookStates[idx];
    },
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useEffect: (fn: () => void | (() => void)) => {
      fn();
    },
    useEffectEvent: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useContext: (ctx: unknown) =>
      typeof ctx === 'object' && ctx !== null ? Reflect.get(ctx, '_currentValue') : undefined,
    createContext: (defaultValue: unknown) => {
      const ctx = { Provider: ({ children }: { children?: unknown }) => children };
      Object.defineProperty(ctx, '_currentValue', {
        value: defaultValue,
        writable: true,
        configurable: true,
      });
      return ctx;
    },
    useOptimistic: <T>(passthrough: T) => [passthrough, () => {}] as const,
  };
  react.default = react;

  const makeFetcher = (): any => ({
    state: 'idle',
    data: undefined,
    Form: 'form',
    submit: vi.fn(),
    load: vi.fn(),
  });

  return { react, jsxRuntime, resetHooks, beginRender, makeFetcher };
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
  GUEST_REMINDER_HINT: 'Sign in to enable reminders',
  GuestContext: {
    _currentValue: {
      isLoggedIn: true,
      canSetReminders: true,
      onGuestAction: vi.fn(),
    },
  },
}));

import { EditTaskModal } from '../web/app/components/calendar/EditTaskModal';
import { CreateTaskForm } from '../web/app/features/list/components/CreateTaskForm';

describe('Issue #308 smarter field focus & keyboard dismissal (web)', () => {
  let originalDocument: unknown;
  let originalFetch: unknown;

  beforeEach(() => {
    mocks.resetHooks();
    originalDocument = (globalThis as { document?: unknown }).document;
    originalFetch = (globalThis as { fetch?: unknown }).fetch;
    (globalThis as { document?: unknown }).document = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    (globalThis as { fetch?: unknown }).fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ completions: [] }),
    });
  });

  afterEach(() => {
    (globalThis as { document?: unknown }).document = originalDocument;
    (globalThis as { fetch?: unknown }).fetch = originalFetch;
  });

  it('EditTaskModal does not set autoFocus on the title input when opening', () => {
    mocks.beginRender();
    const tree = EditTaskModal({
      todo: {
        id: 't-1',
        listId: 'list-1',
        text: 'Review PR',
        completed: false,
        createdAt: 1_700_000_000_000,
        priority: 'none',
        reminderSent: false,
        recurrence: 'none',
        isOwner: true,
      },
      onClose: vi.fn(),
    });

    const titleInput = findFirst(
      tree,
      (el) => el.type === 'input' && el.props.value === 'Review PR',
    );
    expect(titleInput).not.toBeNull();
    expect(titleInput!.props.autoFocus).toBeUndefined();
  });

  it('CreateTaskForm keeps focus and calls requestSubmit on Shift/Ctrl/Cmd+Enter, not plain Enter', () => {
    const keepFocusAfterCreateRef = { current: false };
    mocks.beginRender();
    const tree = CreateTaskForm({
      canEdit: true,
      isLoggedIn: true,
      isSharedServerList: false,
      activeListMeta: {
        id: 'list-1',
        name: 'Work',
        owner_id: 'user-1',
        created_at: 1_700_000_000_000,
        todos: [],
      },
      createFetcher: mocks.makeFetcher(),
      inputRef: { current: null },
      keepFocusAfterCreateRef,
      isCreating: false,
      newPriority: 'none',
      setNewPriority: vi.fn(),
      newDurationMinutes: null,
      setNewDurationMinutes: vi.fn(),
      showDurationPicker: false,
      setShowDurationPicker: vi.fn(),
      reminderMode: 'none',
      setReminderMode: vi.fn(),
      reminderDuration: 15,
      setReminderDuration: vi.fn(),
      reminderDateTime: '',
      setReminderDateTime: vi.fn(),
      showReminderPanel: false,
      setShowReminderPanel: vi.fn(),
      canSetReminders: true,
      handleGuestAction: vi.fn(),
      showToast: vi.fn(),
    });

    const input = findFirst(
      tree,
      (el) => el.type === 'input' && typeof el.props.onKeyDown === 'function',
    );
    expect(input).not.toBeNull();
    const rawOnKeyDown = input?.props.onKeyDown;
    expect(typeof rawOnKeyDown).toBe('function');
    const onKeyDown = (event: Record<string, unknown>) => {
      if (typeof rawOnKeyDown === 'function') {
        Reflect.apply(rawOnKeyDown, undefined, [event]);
      }
    };

    // Plain Enter: does not set keepFocusAfterCreateRef or call requestSubmit
    const plainSubmit = vi.fn();
    const plainPrevent = vi.fn();
    onKeyDown({
      key: 'Enter',
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      preventDefault: plainPrevent,
      currentTarget: { value: 'Buy milk', form: { requestSubmit: plainSubmit } },
    });
    expect(keepFocusAfterCreateRef.current).toBe(false);
    expect(plainPrevent).not.toHaveBeenCalled();
    expect(plainSubmit).not.toHaveBeenCalled();

    // Shift+Enter / Ctrl+Enter / Cmd+Enter with non-empty input
    for (const mod of [{ shiftKey: true }, { ctrlKey: true }, { metaKey: true }] as const) {
      keepFocusAfterCreateRef.current = false;
      const requestSubmit = vi.fn();
      const preventDefault = vi.fn();
      onKeyDown({
        key: 'Enter',
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        ...mod,
        preventDefault,
        currentTarget: { value: 'Next task', form: { requestSubmit } },
      });
      expect(keepFocusAfterCreateRef.current).toBe(true);
      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(requestSubmit).toHaveBeenCalledTimes(1);
    }
  });
});
