import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FetcherWithComponents } from 'react-router';
import { findFirst } from './helpers/jsxTree';

const mocks = vi.hoisted(() => {
  let hookStates: unknown[] = [];
  let refs: Array<{ current: unknown }> = [];
  let hookIndex = 0;

  const resetHooks = () => {
    hookStates = [];
    refs = [];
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
    useState: <T>(initial: T | (() => T)) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] =
          typeof initial === 'function' ? Reflect.apply(initial, undefined, []) : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = hookStates[idx];
        hookStates[idx] =
          typeof next === 'function' ? Reflect.apply(next, undefined, [prev]) : next;
      };
      return [hookStates[idx], setState] as const;
    },
    useRef: (initial: unknown) => {
      const idx = hookIndex++;
      if (!(idx in refs)) {
        refs[idx] = { current: initial };
      }
      return refs[idx];
    },
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useEffect: () => undefined,
    useContext: (ctx: unknown) =>
      typeof ctx === 'object' && ctx !== null ? Reflect.get(ctx, '_currentValue') : undefined,
    createContext: (defaultValue: unknown) => ({
      _currentValue: defaultValue,
      Provider: ({ children }: { children?: unknown }) => children,
    }),
  };
  react.default = react;

  return { react, jsxRuntime, resetHooks, beginRender };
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
  href: (path: string, params?: Record<string, string>) =>
    params?.id ? path.replace(':id', params.id) : path,
}));
vi.mock('../web/app/guest-context', () => ({
  GUEST_REMINDER_HINT: 'Sign in to enable reminders',
  GuestContext: {
    _currentValue: { isLoggedIn: false, canSetReminders: true, onGuestAction: vi.fn() },
  },
}));
vi.mock('../web/app/hooks/useUnsavedChangesGuard', () => ({
  useRegisterUnsavedChanges: vi.fn(),
}));

import { CreateTaskForm } from '../web/app/features/list/components/CreateTaskForm';

function makeFetcherMock(): {
  fetcher: FetcherWithComponents<unknown>;
  submit: ReturnType<typeof vi.fn>;
} {
  const submit = vi.fn<FetcherWithComponents<unknown>['submit']>(async () => {});
  const load = vi.fn<FetcherWithComponents<unknown>['load']>(async () => {});
  const reset = vi.fn<FetcherWithComponents<unknown>['reset']>();
  const fetcher: FetcherWithComponents<unknown> = {
    state: 'idle',
    data: undefined,
    formData: undefined,
    formMethod: undefined,
    formAction: undefined,
    formEncType: undefined,
    json: undefined,
    text: undefined,
    Form: Object.assign(({ children }: { children?: ReactNode }) => children, {
      $$typeof: Symbol.for('react.forward_ref'),
    }),
    submit,
    load,
    reset,
  };
  return { fetcher, submit };
}

const DEFAULT_LIST_META = {
  id: 'guest-list-1',
  name: 'My Tasks',
  owner_id: 'guest-1',
  created_at: 1_700_000_000_000,
  todos: [],
};

function makeInputRef(focus: ReturnType<typeof vi.fn>, blur: ReturnType<typeof vi.fn>) {
  const inputRef: Parameters<typeof CreateTaskForm>[0]['inputRef'] = { current: null };
  Object.defineProperty(inputRef, 'current', {
    value: { focus, blur, form: { contains: () => false } },
    writable: true,
    configurable: true,
  });
  return inputRef;
}

function makeBaseProps(overrides: Partial<Parameters<typeof CreateTaskForm>[0]> = {}) {
  const { fetcher, submit } = makeFetcherMock();
  const focus = vi.fn();
  const blur = vi.fn();
  const setters = {
    setReminderMode: vi.fn(),
    setReminderDuration: vi.fn(),
    setReminderDateTime: vi.fn(),
    setShowReminderPanel: vi.fn(),
    setNewDurationMinutes: vi.fn(),
    setShowDurationPicker: vi.fn(),
    handleGuestAction: vi.fn(),
    onOptimisticCreate: vi.fn(),
  };
  const keepFocusAfterCreateRef = { current: false };
  const props: Parameters<typeof CreateTaskForm>[0] = {
    canEdit: true,
    isLoggedIn: false,
    isSharedServerList: false,
    activeListMeta: DEFAULT_LIST_META,
    createFetcher: fetcher,
    inputRef: makeInputRef(focus, blur),
    keepFocusAfterCreateRef,
    isCreating: false,
    newPriority: 'none',
    setNewPriority: vi.fn(),
    newDurationMinutes: null,
    showDurationPicker: false,
    reminderMode: 'none',
    reminderDuration: 5,
    reminderDateTime: '',
    showReminderPanel: false,
    canSetReminders: true,
    smartQuickAddEnabled: false,
    showToast: vi.fn(),
    ...setters,
    ...overrides,
  };
  return { props, submit, focus, blur, keepFocusAfterCreateRef, ...setters };
}

function renderForm(props: Parameters<typeof CreateTaskForm>[0]) {
  mocks.beginRender();
  return CreateTaskForm(props);
}

function typeText(tree: ReturnType<typeof CreateTaskForm>, value: string) {
  const input = findFirst(
    tree,
    (el) =>
      el.type === 'input' && typeof el.props.onChange === 'function' && el.props.type === 'text',
  );
  expect(input).not.toBeNull();
  const onChange = input?.props.onChange;
  expect(typeof onChange).toBe('function');
  if (typeof onChange === 'function') {
    Reflect.apply(onChange, undefined, [{ target: { value } }]);
  }
}

function submitForm(tree: ReturnType<typeof CreateTaskForm>) {
  const form = findFirst(tree, (el) => el.type === 'form');
  expect(form).not.toBeNull();
  const onSubmit = form?.props.onSubmit;
  expect(typeof onSubmit).toBe('function');
  const preventDefault = vi.fn();
  if (typeof onSubmit === 'function') {
    Reflect.apply(onSubmit, undefined, [{ preventDefault }]);
  }
  expect(preventDefault).toHaveBeenCalledOnce();
}

function getVisibleInputValue(tree: ReturnType<typeof CreateTaskForm>): unknown {
  const input = findFirst(
    tree,
    (el) => el.type === 'input' && el.props.type === 'text' && el.props.required === true,
  );
  expect(input).not.toBeNull();
  return input?.props.value;
}

describe('CreateTaskForm Guest Mode submit behavior (#647)', () => {
  let originalDocument: unknown;
  let originalHTMLElement: unknown;

  beforeEach(() => {
    mocks.resetHooks();
    originalDocument = (globalThis as { document?: unknown }).document;
    originalHTMLElement = (globalThis as { HTMLElement?: unknown }).HTMLElement;
    class MockHTMLElement {
      tagName = 'INPUT';
    }
    Object.defineProperty(globalThis, 'HTMLElement', {
      value: MockHTMLElement,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: { activeElement: null },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'document', {
      value: originalDocument,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'HTMLElement', {
      value: originalHTMLElement,
      configurable: true,
      writable: true,
    });
  });

  it('persists locally, resets synchronously, and skips createFetcher.submit in Guest Mode', () => {
    const ctx = makeBaseProps();
    let tree = renderForm(ctx.props);

    typeText(tree, 'Guest one');
    tree = renderForm(ctx.props);
    expect(getVisibleInputValue(tree)).toBe('Guest one');

    submitForm(tree);

    expect(ctx.handleGuestAction).toHaveBeenCalledWith('create', {
      text: 'Guest one',
      priority: 'none',
      reminderAt: undefined,
      recurrence: 'none',
      durationMinutes: undefined,
    });
    expect(ctx.submit).not.toHaveBeenCalled();
    expect(ctx.onOptimisticCreate).not.toHaveBeenCalled();
    expect(ctx.setReminderMode).toHaveBeenCalledWith('none');
    expect(ctx.setReminderDuration).toHaveBeenCalledWith(5);
    expect(ctx.setReminderDateTime).toHaveBeenCalledWith('');
    expect(ctx.setShowReminderPanel).toHaveBeenCalledWith(false);
    expect(ctx.setNewDurationMinutes).toHaveBeenCalledWith(null);
    expect(ctx.setShowDurationPicker).toHaveBeenCalledWith(false);
    expect(ctx.blur).toHaveBeenCalledOnce();
    expect(ctx.focus).not.toHaveBeenCalled();

    tree = renderForm(ctx.props);
    expect(getVisibleInputValue(tree)).toBe('');

    // Typing a follow-up task immediately is never wiped by a delayed server round trip.
    typeText(tree, 'Guest two');
    tree = renderForm(ctx.props);
    expect(getVisibleInputValue(tree)).toBe('Guest two');
  });

  it('keeps focus on rapid batch-add submit in Guest Mode when keepFocusAfterCreateRef is set', () => {
    const ctx = makeBaseProps();
    ctx.keepFocusAfterCreateRef.current = true;
    let tree = renderForm(ctx.props);

    typeText(tree, 'Batch item');
    tree = renderForm(ctx.props);
    submitForm(tree);

    expect(ctx.handleGuestAction).toHaveBeenCalledOnce();
    expect(ctx.submit).not.toHaveBeenCalled();
    expect(ctx.keepFocusAfterCreateRef.current).toBe(false);
    expect(ctx.focus).toHaveBeenCalledOnce();
    expect(ctx.blur).not.toHaveBeenCalled();
  });

  it('still uses optimistic server create on a shared server list when signed out', () => {
    const ctx = makeBaseProps({ isSharedServerList: true });
    let tree = renderForm(ctx.props);

    typeText(tree, 'Shared task');
    tree = renderForm(ctx.props);
    submitForm(tree);

    expect(ctx.handleGuestAction).not.toHaveBeenCalled();
    expect(ctx.onOptimisticCreate).toHaveBeenCalledOnce();
  });
});
