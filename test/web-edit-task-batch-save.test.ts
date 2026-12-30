import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Todo } from '../backend/services/to-do-manager';
import {
  CHANGED_ON_ANOTHER_DEVICE_TOAST,
  KEEP_MINE_LABEL,
  RECOVERED_DRAFT_TTL_MS,
  SAVE_FAILED_TOAST,
  SIGN_OUT_CANCEL_LABEL,
  SIGN_OUT_CONFIRM_LABEL,
  TASK_DELETED_TOAST,
  USE_LATEST_LABEL,
  formatSignOutDraftWarning,
  getRecoveredDraftScope,
  getRecoveredDraftStorageKey,
  isNotFoundErrorPayload,
} from '../shared';

const USER1_DRAFT_KEY = getRecoveredDraftStorageKey(
  getRecoveredDraftScope({ isGuest: false, userId: 'user-1' }),
);
const USER2_DRAFT_KEY = getRecoveredDraftStorageKey(
  getRecoveredDraftScope({ isGuest: false, userId: 'user-2' }),
);
const GUEST_DRAFT_KEY = getRecoveredDraftStorageKey(getRecoveredDraftScope({ isGuest: true }));

const storageMocks = vi.hoisted(() => {
  const store = new Map<string, string>();
  const failKeys = new Set<string>();
  const setCalls: Array<{ key: string; value: string }> = [];
  const listeners = new Set<(e: any) => void>();

  const localStorageMock = {
    get length() {
      return store.size;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      setCalls.push({ key, value });
      if (failKeys.has(key)) {
        throw new Error(`QuotaExceededError for ${key}`);
      }
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };

  const windowMock = {
    addEventListener(type: string, fn: (e: any) => void) {
      if (type === 'storage') listeners.add(fn);
    },
    removeEventListener(type: string, fn: (e: any) => void) {
      if (type === 'storage') listeners.delete(fn);
    },
    setTimeout,
    clearTimeout,
  };

  Object.defineProperty(globalThis, 'localStorage', {
    value: localStorageMock,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: windowMock,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'document', {
    value: {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'fetch', {
    value: vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true, stats: { entries: [] } }),
    })),
    configurable: true,
    writable: true,
  });

  return {
    store,
    failKeys,
    setCalls,
    reset() {
      store.clear();
      failKeys.clear();
      setCalls.length = 0;
      listeners.clear();
    },
  };
});

const harness = vi.hoisted(() => {
  type HookState = {
    hooks: any[];
    effects: { deps?: any[]; cleanup?: () => void; fn: () => void | (() => void) }[];
  };
  const instances = new Map<string, HookState>();
  const mountedPaths = new Set<string>();
  let currentPath = 'root';
  let hookIdx = 0;
  let pendingEffects: { path: string; idx: number }[] = [];
  let rootRenderFn: (() => void) | null = null;
  let activeTransitions = 0;
  let currentTree: any = null;

  const isSameDeps = (a?: any[], b?: any[]) => {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  };

  function getInstance(path: string): HookState {
    let inst = instances.get(path);
    if (!inst) {
      inst = { hooks: [], effects: [] };
      instances.set(path, inst);
    }
    return inst;
  }

  function scheduleRender() {
    if (rootRenderFn) rootRenderFn();
  }

  const contextValues = new Map<symbol, any>();

  function createContext<T>(defaultValue: T) {
    const id = Symbol('Context');
    const Provider = ({ value, children }: { value: T; children?: any }) => ({
      $$typeof: Symbol.for('react.context.provider'),
      id,
      value,
      children,
    });
    return { id, defaultValue, Provider };
  }

  function useContext(ctx: any) {
    if (contextValues.has(ctx.id)) return contextValues.get(ctx.id);
    return ctx.defaultValue;
  }

  function useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
    const path = currentPath;
    const idx = hookIdx++;
    const inst = getInstance(path);
    if (!(idx in inst.hooks)) {
      const isInitFn = (value: T | (() => T)): value is () => T => typeof value === 'function';
      inst.hooks[idx] = isInitFn(initial) ? initial() : initial;
    }
    const setState = (next: T | ((prev: T) => T)) => {
      const prev = inst.hooks[idx];
      const isUpdater = (value: T | ((p: T) => T)): value is (p: T) => T =>
        typeof value === 'function';
      const val = isUpdater(next) ? next(prev) : next;
      if (!Object.is(prev, val)) {
        inst.hooks[idx] = val;
        scheduleRender();
      }
    };
    return [inst.hooks[idx], setState];
  }

  function useRef<T>(initial: T): { current: T } {
    const idx = hookIdx++;
    const inst = getInstance(currentPath);
    if (!(idx in inst.hooks)) {
      inst.hooks[idx] = { current: initial };
    }
    return inst.hooks[idx];
  }

  function hookUseMemo<T>(factory: () => T, deps?: any[]): T {
    const idx = hookIdx++;
    const inst = getInstance(currentPath);
    const prev = inst.hooks[idx];
    if (!prev || !isSameDeps(prev.deps, deps)) {
      const value = factory();
      inst.hooks[idx] = { value, deps };
      return value;
    }
    return prev.value;
  }

  function useCallback<T extends (...args: any[]) => any>(fn: T, deps: any[]): T {
    return hookUseMemo(() => fn, deps);
  }

  function useEffect(fn: () => void | (() => void), deps?: any[]) {
    const path = currentPath;
    const idx = hookIdx++;
    const inst = getInstance(path);
    const prev = inst.hooks[idx];
    if (!prev || !deps || !isSameDeps(prev.deps, deps)) {
      inst.hooks[idx] = { deps };
      inst.effects[idx] = { deps, cleanup: prev?.cleanup, fn };
      pendingEffects.push({ path, idx });
    }
  }

  function useSyncExternalStore<T>(
    subscribe: (onStoreChange: () => void) => () => void,
    getSnapshot: () => T,
  ): T {
    const [, forceUpdate] = useState(0);
    const snap = getSnapshot();
    useEffect(() => {
      return subscribe(() => forceUpdate((n) => n + 1));
    }, [subscribe]);
    return snap;
  }

  function useOptimistic<TState, TAction>(
    passthrough: TState,
    reducer: (state: TState, action: TAction) => TState,
  ): [TState, (action: TAction) => void] {
    const idx = hookIdx++;
    const inst = getInstance(currentPath);
    if (!(idx in inst.hooks)) {
      inst.hooks[idx] = { hasOptimistic: false, value: passthrough };
    }
    const slot = inst.hooks[idx];
    if (activeTransitions === 0) {
      slot.hasOptimistic = false;
      slot.value = passthrough;
    }
    const baseState = slot.hasOptimistic ? slot.value : passthrough;
    const addOptimistic = (action: TAction) => {
      slot.hasOptimistic = true;
      slot.value = reducer(passthrough, action);
      scheduleRender();
    };
    return [baseState, addOptimistic];
  }

  function startTransition(scope: () => void | Promise<void>) {
    activeTransitions++;
    try {
      const result = scope();
      if (result && typeof result.then === 'function') {
        result.then(
          () => {
            activeTransitions = Math.max(0, activeTransitions - 1);
            scheduleRender();
          },
          () => {
            activeTransitions = Math.max(0, activeTransitions - 1);
            scheduleRender();
          },
        );
      } else {
        activeTransitions = Math.max(0, activeTransitions - 1);
      }
    } catch (err) {
      activeTransitions = Math.max(0, activeTransitions - 1);
      throw err;
    }
  }

  const Fragment = Symbol.for('react.fragment');

  function jsx(type: any, props: any, key?: any) {
    return {
      $$typeof: Symbol.for('react.transitional.element'),
      type,
      key: key ?? null,
      props: props || {},
    };
  }

  function createElement(type: any, props: any, ...children: any[]) {
    const flatChildren =
      children.length === 0 ? props?.children : children.length === 1 ? children[0] : children;
    return {
      $$typeof: Symbol.for('react.transitional.element'),
      type,
      key: props?.key ?? null,
      props: { ...(props || {}), children: flatChildren },
    };
  }

  function renderNode(node: any, path: string, nextMounted: Set<string>): any {
    if (node == null || typeof node === 'boolean') return null;
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) {
      return node.map((child, i) => {
        const keyPart =
          child && typeof child === 'object' && child.key != null ? `k:${child.key}` : `i:${i}`;
        return renderNode(child, `${path}/${keyPart}`, nextMounted);
      });
    }
    if (typeof node !== 'object') return null;

    if (node.$$typeof === Symbol.for('react.context.provider')) {
      contextValues.set(node.id, node.value);
      return renderNode(node.children, `${path}/ctx`, nextMounted);
    }

    if (node.type === Fragment) {
      return renderNode(node.props?.children, `${path}/frag`, nextMounted);
    }

    if (typeof node.type === 'function') {
      const compName = node.type.name || 'Fn';
      const compPath = `${path}/${compName}${node.key != null ? `#${node.key}` : ''}`;
      nextMounted.add(compPath);
      const prevPath = currentPath;
      const prevIdx = hookIdx;
      currentPath = compPath;
      hookIdx = 0;
      let out: any;
      try {
        out = node.type(node.props || {});
      } finally {
        currentPath = prevPath;
        hookIdx = prevIdx;
      }
      return {
        kind: 'component',
        name: compName,
        props: node.props,
        child: renderNode(out, compPath, nextMounted),
      };
    }

    const hostName = typeof node.type === 'string' ? node.type : 'Host';
    return {
      kind: 'host',
      type: hostName,
      props: node.props || {},
      children: renderNode(node.props?.children, `${path}/${hostName}`, nextMounted),
    };
  }

  function flushEffects() {
    for (let guard = 0; guard < 15 && pendingEffects.length > 0; guard++) {
      const batch = pendingEffects.splice(0, pendingEffects.length);
      for (const { path, idx } of batch) {
        const inst = instances.get(path);
        const eff = inst?.effects[idx];
        if (!eff) continue;
        if (eff.cleanup) {
          try {
            eff.cleanup();
          } catch {
            // ignore
          }
          eff.cleanup = undefined;
        }
        const cleanup = eff.fn();
        if (typeof cleanup === 'function') {
          eff.cleanup = cleanup;
        }
      }
    }
  }

  function unmountMissing(nextMounted: Set<string>) {
    for (const path of Array.from(mountedPaths)) {
      if (!nextMounted.has(path)) {
        const inst = instances.get(path);
        if (inst) {
          for (const eff of inst.effects) {
            if (eff?.cleanup) {
              try {
                eff.cleanup();
              } catch {
                // ignore
              }
            }
          }
          instances.delete(path);
        }
        mountedPaths.delete(path);
      }
    }
    for (const p of nextMounted) mountedPaths.add(p);
  }

  function mount(elementFactory: () => any) {
    let rendering = false;
    let rerenderQueued = false;
    const render = () => {
      if (rendering) {
        rerenderQueued = true;
        return;
      }
      rendering = true;
      try {
        do {
          rerenderQueued = false;
          const nextMounted = new Set<string>();
          currentTree = renderNode(elementFactory(), 'root', nextMounted);
          unmountMissing(nextMounted);
          flushEffects();
        } while (rerenderQueued);
      } finally {
        rendering = false;
      }
    };
    rootRenderFn = render;
    render();
    return render;
  }

  function reset() {
    for (const inst of instances.values()) {
      for (const eff of inst.effects) {
        if (eff?.cleanup) {
          try {
            eff.cleanup();
          } catch {
            // ignore
          }
        }
      }
    }
    instances.clear();
    mountedPaths.clear();
    pendingEffects = [];
    rootRenderFn = null;
    activeTransitions = 0;
    currentTree = null;
    contextValues.clear();
  }

  function findAll(
    predicate: (node: any) => boolean,
    node: any = currentTree,
    acc: any[] = [],
  ): any[] {
    if (!node || typeof node !== 'object') return acc;
    if (Array.isArray(node)) {
      for (const item of node) findAll(predicate, item, acc);
      return acc;
    }
    if (predicate(node)) acc.push(node);
    if (node.child) findAll(predicate, node.child, acc);
    if (node.children) findAll(predicate, node.children, acc);
    return acc;
  }

  function collectText(node: any = currentTree): string {
    if (node == null || typeof node === 'boolean') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(collectText).join(' ');
    if (node.child) return collectText(node.child);
    if (node.children) return collectText(node.children);
    return '';
  }

  const reactMock: Record<string, any> = {
    default: null,
    Fragment,
    createContext,
    useContext,
    useState,
    useRef,
    useMemo: hookUseMemo,
    useCallback,
    useEffect,
    useLayoutEffect: useEffect,
    useSyncExternalStore,
    useOptimistic,
    startTransition,
    createElement,
  };
  reactMock.default = reactMock;

  return {
    reactMock,
    jsxRuntimeMock: { Fragment, jsx, jsxs: jsx, jsxDEV: jsx },
    mount,
    reset,
    findAll,
    collectText,
    getTree: () => currentTree,
    contextValues,
    scheduleRender,
  };
});

type MockFetcherState = {
  state: 'idle' | 'submitting' | 'loading';
  data: any;
  formData: FormData | undefined;
  submitCalls: Array<{ payload: Record<string, string>; seq: number }>;
  pendingResolvers: Array<() => void>;
  pendingRejectors: Array<(err: unknown) => void>;
};

const fetcherMocks = vi.hoisted(() => {
  const fetchers = new Map<string, MockFetcherState>();
  let anonymousCount = 0;
  let seqCounter = 0;
  let rerender: (() => void) | null = null;

  function getOrCreate(key?: string) {
    const k = key || `anon-${++anonymousCount}`;
    let entry = fetchers.get(k);
    if (!entry) {
      entry = {
        state: 'idle',
        data: undefined,
        formData: undefined,
        submitCalls: [],
        pendingResolvers: [],
        pendingRejectors: [],
      };
      fetchers.set(k, entry);
    }
    return { key: k, entry };
  }

  return {
    fetchers,
    getOrCreate,
    setRerender(fn: (() => void) | null) {
      rerender = fn;
    },
    findBatchKeysForTodo(baseKey: string, todoId: string) {
      const prefix = `${baseKey}:${todoId}:`;
      return Array.from(fetchers.keys()).filter((k) => k.startsWith(prefix));
    },
    getAllBatchSubmits(baseKey: string) {
      const calls: Array<{ key: string; payload: Record<string, string>; seq: number }> = [];
      for (const [key, entry] of fetchers.entries()) {
        if (key.startsWith(`${baseKey}:`)) {
          for (const call of entry.submitCalls) {
            calls.push({ key, ...call });
          }
        }
      }
      return calls.sort((a, b) => a.seq - b.seq);
    },
    resolveEntry(key: string, nextData?: any) {
      const entry = fetchers.get(key);
      if (!entry) return;
      entry.state = 'idle';
      entry.formData = undefined;
      entry.data = nextData;
      entry.pendingRejectors.splice(0);
      for (const res of entry.pendingResolvers.splice(0)) {
        res();
      }
      rerender?.();
    },
    rejectEntry(key: string, error: unknown = new Error('Network failure')) {
      const entry = fetchers.get(key);
      if (!entry) return;
      entry.state = 'idle';
      entry.formData = undefined;
      entry.pendingResolvers.splice(0);
      for (const rej of entry.pendingRejectors.splice(0)) {
        rej(error);
      }
      rerender?.();
    },
    reset() {
      fetchers.clear();
      anonymousCount = 0;
      seqCounter = 0;
      rerender = null;
    },
    nextSeq: () => ++seqCounter,
  };
});

vi.mock('react', () => harness.reactMock);
vi.mock('react/jsx-runtime', () => harness.jsxRuntimeMock);
vi.mock('react-router', () => ({
  useFetcher: vi.fn((opts?: { key?: string }) => {
    const { entry } = fetcherMocks.getOrCreate(opts?.key);
    return {
      state: entry.state,
      data: entry.data,
      formData: entry.formData,
      Form: ({ children, ...props }: any) => ({
        $$typeof: Symbol.for('react.transitional.element'),
        type: 'form',
        key: null,
        props: { ...props, children },
      }),
      submit: vi.fn((payload: Record<string, string>) => {
        const fd = new FormData();
        for (const [k, v] of Object.entries(payload)) {
          fd.set(k, v);
        }
        entry.state = 'submitting';
        entry.formData = fd;
        entry.submitCalls.push({ payload, seq: fetcherMocks.nextSeq() });
        return new Promise<void>((resolve, reject) => {
          entry.pendingResolvers.push(resolve);
          entry.pendingRejectors.push(reject);
        });
      }),
    };
  }),
  useFetchers: vi.fn(() => []),
}));

import { GuestContext } from '../web/app/guest-context';
import { writeStoredValueStrict } from '../web/app/client-storage';
import { EditTaskModal } from '../web/app/components/calendar/EditTaskModal';
import {
  BatchSaveRunners,
  countWebRecoveredDraftsForSignOut,
  purgeWebRecoveredDraftsOnSignOut,
  resolveRecoveredTodoForModal,
  useEditTaskBatchSave,
} from '../web/app/features/list/hooks/useEditTaskBatchSave';
import { SignOutConfirmModal, useSignOutConfirm } from '../web/app/components/SignOutConfirmModal';
import { EDIT_TASK_BATCH_FETCHER_KEY } from '../web/app/features/list/hooks/useFetcherToast';
import { useGuestLists } from '../web/app/features/list/hooks/useGuestLists';
import { GUEST_STORAGE_KEY } from '../web/app/features/list/guest-lists';
import { TodoItem } from '../web/app/features/list/components/TodoItem';
import type { WebToastAction } from '../web/app/features/list/components/ui-bits';

async function flushMicrotasks(turns = 6) {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
}

function makeTodo(overrides: Partial<Todo> = {}): Todo {
  return {
    id: 'todo-1',
    listId: 'list-1',
    text: 'Buy milk',
    completed: false,
    createdAt: 1700000000000,
    priority: 'none',
    recurrence: 'none',
    durationMinutes: 15,
    reminderSent: false,
    version: 1,
    ...overrides,
  };
}

describe('Web Stage 1c: EditTaskModal batch save, Reopen draft recovery, and inline rename', () => {
  beforeEach(() => {
    harness.reset();
    fetcherMocks.reset();
    storageMocks.reset();
    writeStoredValueStrict(USER1_DRAFT_KEY, null);
    writeStoredValueStrict(USER2_DRAFT_KEY, null);
    writeStoredValueStrict(GUEST_DRAFT_KEY, null);
    writeStoredValueStrict(GUEST_STORAGE_KEY, null);
    storageMocks.setCalls.length = 0;
    vi.clearAllMocks();
  });

  afterEach(() => {
    harness.reset();
    fetcherMocks.reset();
    storageMocks.reset();
  });

  it('sends one atomic updateTodo request with only dirty fields and baseFields, closes immediately, and survives modal unmount', async () => {
    let modalOpen = true;
    const toasts: Array<{
      message: string;
      options?: {
        actions?: WebToastAction[];
        durationMs?: number | null;
        onClose?: () => void;
      };
    }> = [];
    const todos = [makeTodo()];
    let hookApi: ReturnType<typeof useEditTaskBatchSave> | null = null;
    let reopenId: string | null = null;

    function TestShell() {
      hookApi = useEditTaskBatchSave({
        activeListId: 'list-1',
        userId: 'user-1',
        isLoggedIn: true,
        isSharedServerList: false,
        hydrated: true,
        todos,
        showToast: (message, options) => {
          toasts.push({ message, options });
        },
        dismissToast: () => {},
        onReopenModal: (id) => {
          reopenId = id;
          modalOpen = true;
        },
        onReopenInline: () => {},
        onGuestAction: () => true,
      });

      return {
        $$typeof: Symbol.for('react.transitional.element'),
        type: GuestContext.Provider,
        key: null,
        props: {
          value: {
            isLoggedIn: true,
            canSetReminders: true,
            currentUserId: 'user-1',
            listOwnerId: 'user-1',
            onGuestAction: () => true,
          },
          children: [
            modalOpen
              ? {
                  $$typeof: Symbol.for('react.transitional.element'),
                  type: EditTaskModal,
                  key: null,
                  props: {
                    todo: resolveRecoveredTodoForModal(todos[0], hookApi.recoveredDraft),
                    canEdit: true,
                    onBatchSave: hookApi.submitBatchSave,
                    recoveredDraft: hookApi.recoveredDraft,
                    onDiscardDraft: () => hookApi?.clearRecoveredDraft(),
                    onClose: () => {
                      modalOpen = false;
                    },
                  },
                }
              : null,
            {
              $$typeof: Symbol.for('react.transitional.element'),
              type: BatchSaveRunners,
              key: null,
              props: {
                submissions: hookApi.pendingSubmissions,
                onSettled: hookApi.handleSubmissionSettled,
              },
            },
          ],
        },
      };
    }

    const rerender = harness.mount(() => ({
      $$typeof: Symbol.for('react.transitional.element'),
      type: TestShell,
      key: null,
      props: {},
    }));
    fetcherMocks.setRerender(rerender);

    // Edit text and priority only (leave durationMinutes, reminder, recurrence untouched).
    const textInput = harness.findAll(
      (n) => n.kind === 'host' && n.props?.id === 'edit-task-text',
    )[0];
    textInput.props.onChange({ target: { value: 'Buy oat milk' } });
    rerender();

    const highBtn = harness.findAll(
      (n) => n.kind === 'host' && n.type === 'button' && harness.collectText(n).includes('High'),
    )[0];
    highBtn.props.onClick();
    rerender();

    const form = harness.findAll((n) => n.kind === 'host' && n.type === 'form')[0];
    form.props.onSubmit({ preventDefault: vi.fn() });
    rerender();

    // Modal closes immediately!
    expect(modalOpen).toBe(false);
    expect(reopenId).toBeNull();

    // Only ONE batch fetcher submission with only dirty fields + baseFields
    const batchCalls = fetcherMocks.getAllBatchSubmits(EDIT_TASK_BATCH_FETCHER_KEY);
    expect(batchCalls).toHaveLength(1);
    const { key: batchKey, payload } = batchCalls[0];
    expect(payload.intent).toBe('updateTodo');
    expect(payload.id).toBe('todo-1');
    expect(payload.text).toBe('Buy oat milk');
    expect(payload.priority).toBe('high');
    expect(payload.durationMinutes).toBeUndefined();
    expect(payload.reminderAt).toBeUndefined();
    expect(payload.recurrence).toBeUndefined();
    expect(JSON.parse(payload.baseFields)).toEqual({
      text: 'Buy milk',
      priority: 'none',
    });

    // Server fails AFTER modal unmounted -> toast still appears and draft is stored in localStorage!
    fetcherMocks.resolveEntry(batchKey, {
      error: 'Internal error',
    });
    await flushMicrotasks();
    rerender();

    expect(toasts).toHaveLength(1);
    expect(toasts[0].message).toBe(SAVE_FAILED_TOAST);
    expect(toasts[0].options?.durationMs).toBeNull();
    expect(toasts[0].options?.actions?.map((a) => a.label)).toContain('Reopen');

    const savedRaw = storageMocks.store.get(USER1_DRAFT_KEY);
    expect(savedRaw).toBeTruthy();
    const savedMap = JSON.parse(savedRaw!);
    expect(savedMap.drafts['todo-1'].todoId).toBe('todo-1');
    expect(savedMap.drafts['todo-1'].draftValues).toEqual({
      text: 'Buy oat milk',
      priority: 'high',
    });
  });

  it('handles 409 conflict UI: gates Save until every conflicting field has Keep mine or Use latest, then sends one atomic save and clears draft on success', async () => {
    let modalOpen = true;
    const toasts: Array<{
      message: string;
      options?: {
        actions?: WebToastAction[];
        durationMs?: number | null;
        onClose?: () => void;
      };
    }> = [];
    const todos = [makeTodo()];
    let hookApi: ReturnType<typeof useEditTaskBatchSave> | null = null;

    function TestShell() {
      hookApi = useEditTaskBatchSave({
        activeListId: 'list-1',
        userId: 'user-1',
        isLoggedIn: true,
        isSharedServerList: false,
        hydrated: true,
        todos,
        showToast: (message, options) => {
          toasts.push({ message, options });
        },
        dismissToast: () => {},
        onReopenModal: () => {
          modalOpen = true;
        },
        onReopenInline: () => {},
        onGuestAction: () => true,
      });

      return {
        $$typeof: Symbol.for('react.transitional.element'),
        type: GuestContext.Provider,
        key: null,
        props: {
          value: {
            isLoggedIn: true,
            canSetReminders: true,
            currentUserId: 'user-1',
            listOwnerId: 'user-1',
            onGuestAction: () => true,
          },
          children: [
            modalOpen
              ? {
                  $$typeof: Symbol.for('react.transitional.element'),
                  type: EditTaskModal,
                  key: null,
                  props: {
                    todo: resolveRecoveredTodoForModal(todos[0], hookApi.recoveredDraft),
                    canEdit: true,
                    onBatchSave: hookApi.submitBatchSave,
                    recoveredDraft: hookApi.recoveredDraft,
                    onDiscardDraft: () => hookApi?.clearRecoveredDraft(),
                    onClose: () => {
                      modalOpen = false;
                    },
                  },
                }
              : null,
            {
              $$typeof: Symbol.for('react.transitional.element'),
              type: BatchSaveRunners,
              key: null,
              props: {
                submissions: hookApi.pendingSubmissions,
                onSettled: hookApi.handleSubmissionSettled,
              },
            },
          ],
        },
      };
    }

    const rerender = harness.mount(() => ({
      $$typeof: Symbol.for('react.transitional.element'),
      type: TestShell,
      key: null,
      props: {},
    }));
    fetcherMocks.setRerender(rerender);

    // Dirty text and priority
    harness
      .findAll((n) => n.kind === 'host' && n.props?.id === 'edit-task-text')[0]
      .props.onChange({ target: { value: 'My draft title' } });
    harness
      .findAll(
        (n) => n.kind === 'host' && n.type === 'button' && harness.collectText(n).includes('High'),
      )[0]
      .props.onClick();
    harness
      .findAll((n) => n.kind === 'host' && n.type === 'form')[0]
      .props.onSubmit({ preventDefault: vi.fn() });
    rerender();
    expect(modalOpen).toBe(false);

    // Server responds with 409 conflict on BOTH text and priority
    const firstKey = fetcherMocks.getAllBatchSubmits(EDIT_TASK_BATCH_FETCHER_KEY)[0].key;
    const serverTodoV2 = makeTodo({
      text: 'Server v2 title',
      priority: 'low',
      durationMinutes: 45,
      version: 2,
    });
    fetcherMocks.resolveEntry(firstKey, {
      error: 'Task was updated on another device',
      code: 'version_conflict',
      todo: serverTodoV2,
      conflictingFields: ['text', 'priority'],
    });
    await flushMicrotasks();
    rerender();

    expect(toasts).toHaveLength(1);
    expect(toasts[0].message).toBe(CHANGED_ON_ANOTHER_DEVICE_TOAST);
    expect(toasts[0].options?.durationMs).toBeNull();

    // Tap Reopen
    toasts[0].options!.actions!.find((a) => a.label === 'Reopen')!.onClick();
    rerender();
    expect(modalOpen).toBe(true);

    // Accessibility: conflict banner is a semantic <output> (status role) and Keep mine / Use latest have field-specific aria-labels
    const banner = harness.findAll(
      (n) => n.kind === 'host' && n.props?.['data-testid'] === 'edit-modal-conflict-banner',
    )[0];
    expect(banner.props.role).toBe('status');
    const keepTextBtn = harness.findAll(
      (n) => n.kind === 'host' && n.props?.['data-testid'] === 'conflict-keep-mine-text',
    )[0];
    expect(keepTextBtn.props['aria-label']).toBe(`${KEEP_MINE_LABEL} for Description`);
    const latestPriorityBtn = harness.findAll(
      (n) => n.kind === 'host' && n.props?.['data-testid'] === 'conflict-use-latest-priority',
    )[0];
    expect(latestPriorityBtn.props['aria-label']).toBe(`${USE_LATEST_LABEL} for Priority`);

    // Both conflicting fields are highlighted and Save is initially disabled!
    expect(
      harness.findAll(
        (n) => n.kind === 'host' && n.props?.['data-testid'] === 'conflict-field-text',
      ),
    ).toHaveLength(1);
    expect(
      harness.findAll(
        (n) => n.kind === 'host' && n.props?.['data-testid'] === 'conflict-field-priority',
      ),
    ).toHaveLength(1);
    const saveBtnBefore = harness.findAll(
      (n) => n.kind === 'host' && n.type === 'button' && n.props?.type === 'submit',
    )[0];
    expect(saveBtnBefore.props.disabled).toBe(true);

    // Choose "Keep mine" for text -> still 1 unresolved conflict -> Save still disabled
    keepTextBtn.props.onClick();
    rerender();
    const saveBtnMid = harness.findAll(
      (n) => n.kind === 'host' && n.type === 'button' && n.props?.type === 'submit',
    )[0];
    expect(saveBtnMid.props.disabled).toBe(true);

    // Choose "Use latest" for priority -> all conflicts resolved -> Save enabled!
    latestPriorityBtn.props.onClick();
    rerender();
    const saveBtnReady = harness.findAll(
      (n) => n.kind === 'host' && n.type === 'button' && n.props?.type === 'submit',
    )[0];
    expect(saveBtnReady.props.disabled).toBe(false);

    // Submit resave -> sends ONLY "Keep mine" (text) against serverTodoV2 as base, omits "Use latest" (priority)!
    harness
      .findAll((n) => n.kind === 'host' && n.type === 'form')[0]
      .props.onSubmit({ preventDefault: vi.fn() });
    rerender();
    expect(modalOpen).toBe(false);

    const callsAfterResave = fetcherMocks.getAllBatchSubmits(EDIT_TASK_BATCH_FETCHER_KEY);
    expect(callsAfterResave).toHaveLength(2);
    const { key: secondKey, payload: resavePayload } = callsAfterResave[1];
    expect(resavePayload.text).toBe('My draft title');
    expect(resavePayload.priority).toBeUndefined();
    expect(JSON.parse(resavePayload.baseFields)).toEqual({ text: 'Server v2 title' });

    // Second conflict shows the same toast with Reopen again!
    const serverTodoV3 = makeTodo({ text: 'Server v3 title', priority: 'low', version: 3 });
    fetcherMocks.resolveEntry(secondKey, {
      error: 'Task was updated on another device',
      code: 'version_conflict',
      todo: serverTodoV3,
      conflictingFields: ['text'],
    });
    await flushMicrotasks();
    rerender();

    expect(toasts).toHaveLength(2);
    expect(toasts[1].message).toBe(CHANGED_ON_ANOTHER_DEVICE_TOAST);
    expect(toasts[1].options?.actions?.map((a) => a.label)).toContain('Reopen');

    // Reopen again, keep mine, and succeed -> draft is cleared from localStorage!
    toasts[1].options!.actions!.find((a) => a.label === 'Reopen')!.onClick();
    rerender();
    harness
      .findAll(
        (n) => n.kind === 'host' && n.props?.['data-testid'] === 'conflict-keep-mine-text',
      )[0]
      .props.onClick();
    rerender();
    harness
      .findAll((n) => n.kind === 'host' && n.type === 'form')[0]
      .props.onSubmit({ preventDefault: vi.fn() });
    rerender();

    const thirdKey = fetcherMocks.getAllBatchSubmits(EDIT_TASK_BATCH_FETCHER_KEY)[2].key;
    fetcherMocks.resolveEntry(thirdKey, {
      success: true,
      todo: makeTodo({ text: 'My draft title', version: 4 }),
    });
    await flushMicrotasks();
    rerender();

    expect(storageMocks.store.has(USER1_DRAFT_KEY)).toBe(false);
  });

  it('persists recovered draft across simulated reload and clears it on Dismiss or 404', async () => {
    const todos = [makeTodo()];
    const toasts: Array<{
      message: string;
      options?: {
        actions?: WebToastAction[];
        durationMs?: number | null;
        onClose?: () => void;
      };
    }> = [];
    let hookApi: ReturnType<typeof useEditTaskBatchSave> | null = null;

    function MountHook({ hydrated }: { hydrated: boolean }) {
      hookApi = useEditTaskBatchSave({
        activeListId: 'list-1',
        userId: 'user-1',
        isLoggedIn: true,
        isSharedServerList: false,
        hydrated,
        todos,
        showToast: (message, options) => toasts.push({ message, options }),
        dismissToast: () => {},
        onReopenModal: () => {},
        onReopenInline: () => {},
        onGuestAction: () => true,
      });
      return {
        $$typeof: Symbol.for('react.transitional.element'),
        type: BatchSaveRunners,
        key: null,
        props: {
          submissions: hookApi.pendingSubmissions,
          onSettled: hookApi.handleSubmissionSettled,
        },
      };
    }

    const rerender = harness.mount(() => ({
      $$typeof: Symbol.for('react.transitional.element'),
      type: MountHook,
      key: null,
      props: { hydrated: true },
    }));
    fetcherMocks.setRerender(rerender);

    hookApi!.submitBatchSave({
      todo: todos[0],
      dirtyFields: ['text'],
      changes: { text: 'Reloaded draft' },
      baseFields: { text: 'Buy milk' },
    });
    rerender();
    const firstKey = fetcherMocks.getAllBatchSubmits(EDIT_TASK_BATCH_FETCHER_KEY)[0].key;
    fetcherMocks.resolveEntry(firstKey, { error: 'Temporary 500' });
    await flushMicrotasks();
    rerender();
    expect(storageMocks.store.has(USER1_DRAFT_KEY)).toBe(true);

    // Simulate page reload: reset React tree & fetchers, keep localStorage intact!
    harness.reset();
    fetcherMocks.reset();
    toasts.length = 0;

    const rerenderAfterReload = harness.mount(() => ({
      $$typeof: Symbol.for('react.transitional.element'),
      type: MountHook,
      key: null,
      props: { hydrated: true },
    }));
    fetcherMocks.setRerender(rerenderAfterReload);

    // After reload, toast surfaces again with Reopen and restored draft!
    expect(toasts).toHaveLength(1);
    expect(toasts[0].message).toBe(SAVE_FAILED_TOAST);
    expect(hookApi!.recoveredDraft?.draftValues.text).toBe('Reloaded draft');

    // Dismissing the toast clears localStorage draft
    toasts[0].options!.actions!.find((a) => a.label === 'Dismiss')!.onClick();
    rerenderAfterReload();
    expect(storageMocks.store.has(USER1_DRAFT_KEY)).toBe(false);

    // 404 shows "This task was deleted" with NO Reopen and drops draft
    hookApi!.submitBatchSave({
      todo: todos[0],
      dirtyFields: ['text'],
      changes: { text: 'Will 404' },
      baseFields: { text: 'Buy milk' },
    });
    rerenderAfterReload();
    const key404 = fetcherMocks.getAllBatchSubmits(EDIT_TASK_BATCH_FETCHER_KEY)[0].key;
    fetcherMocks.resolveEntry(key404, {
      error: 'Task not found',
      code: 'not_found',
    });
    await flushMicrotasks();
    rerenderAfterReload();

    expect(toasts).toHaveLength(2);
    expect(toasts[1].message).toBe(TASK_DELETED_TOAST);
    expect(toasts[1].options?.actions).toBeUndefined();
    expect(storageMocks.store.has(USER1_DRAFT_KEY)).toBe(false);
  });

  it('performs atomic guest updateTodo write and shows Reopen only if localStorage write fails (never conflict UI)', () => {
    writeStoredValueStrict(
      GUEST_STORAGE_KEY,
      JSON.stringify([
        {
          id: 'guest-1',
          name: 'My Tasks',
          owner_id: 'guest-1',
          created_at: 1700000000000,
          share_mode: 'private',
          todos: [makeTodo({ id: 'todo-g1', listId: 'guest-1' })],
        },
      ]),
    );
    storageMocks.setCalls.length = 0;

    const toasts: Array<{
      message: string;
      options?: {
        actions?: WebToastAction[];
        durationMs?: number | null;
        onClose?: () => void;
      };
    }> = [];
    let guestHook: ReturnType<typeof useGuestLists> | null = null;
    let batchHook: ReturnType<typeof useEditTaskBatchSave> | null = null;

    function GuestShell() {
      guestHook = useGuestLists({
        isLoggedIn: false,
        userId: 'guest-1',
        serverLists: [],
        activeListId: 'guest-1',
      });
      batchHook = useEditTaskBatchSave({
        activeListId: 'guest-1',
        userId: 'guest-1',
        isLoggedIn: false,
        isSharedServerList: false,
        hydrated: true,
        todos: guestHook.todos,
        showToast: (message, options) => toasts.push({ message, options }),
        dismissToast: () => {},
        onReopenModal: () => {},
        onReopenInline: () => {},
        onGuestAction: guestHook.handleGuestAction,
      });
      return null;
    }

    const rerender = harness.mount(() => ({
      $$typeof: Symbol.for('react.transitional.element'),
      type: GuestShell,
      key: null,
      props: {},
    }));

    // Successful guest save writes GUEST_STORAGE_KEY exactly once and shows NO error toast
    batchHook!.submitBatchSave({
      todo: guestHook!.todos[0],
      dirtyFields: ['text', 'priority', 'durationMinutes'],
      changes: { text: 'Guest atomic', priority: 'high', durationMinutes: 30 },
      baseFields: { text: 'Buy milk', priority: 'none', durationMinutes: 15 },
    });
    rerender();

    const guestWrites = storageMocks.setCalls.filter((c) => c.key === GUEST_STORAGE_KEY);
    expect(guestWrites).toHaveLength(1);
    expect(toasts).toHaveLength(0);
    expect(fetcherMocks.fetchers.get(EDIT_TASK_BATCH_FETCHER_KEY)?.submitCalls ?? []).toHaveLength(
      0,
    );

    // Failed localStorage write triggers "Couldn't save your changes" with Reopen, no conflict UI
    storageMocks.failKeys.add(GUEST_STORAGE_KEY);
    batchHook!.submitBatchSave({
      todo: guestHook!.todos[0],
      dirtyFields: ['text'],
      changes: { text: 'Guest failed write' },
      baseFields: { text: 'Guest atomic' },
    });
    rerender();

    expect(toasts).toHaveLength(1);
    expect(toasts[0].message).toBe(SAVE_FAILED_TOAST);
    expect(toasts[0].options?.actions?.map((a) => a.label)).toContain('Reopen');
    expect(batchHook!.recoveredDraft?.isConflict).toBe(false);

    // Even if EditTaskModal receives a guest draft, conflict UI is never shown for guests
    const guestCtxId: unknown = Reflect.get(GuestContext, 'id');
    if (typeof guestCtxId === 'symbol') {
      harness.contextValues.set(guestCtxId, {
        isLoggedIn: false,
        canSetReminders: true,
        currentUserId: 'guest-1',
        listOwnerId: 'guest-1',
        onGuestAction: guestHook!.handleGuestAction,
      });
    }
    const guestModal = EditTaskModal({
      todo: guestHook!.todos[0],
      canEdit: true,
      recoveredDraft: {
        ...batchHook!.recoveredDraft!,
        isConflict: true,
        conflictingFields: ['text'],
      },
      onClose: () => {},
    });
    expect(JSON.stringify(guestModal)).not.toContain('conflict-field-text');
  });

  it('handles inline rename 409 in TodoItem, opens inline editor, and clears reopenInlineDraft on success, cancel, and dismiss', async () => {
    let serverTodo = makeTodo({ text: 'Initial inline' });
    const toasts: Array<{
      message: string;
      options?: {
        actions?: WebToastAction[];
        durationMs?: number | null;
        onClose?: () => void;
      };
    }> = [];
    let reopenInlineDraft: { todoId: string; text: string; seq: number } | null = null;
    let batchHookRef: ReturnType<typeof useEditTaskBatchSave> | null = null;

    function InlineShell() {
      const batch = useEditTaskBatchSave({
        activeListId: 'list-1',
        userId: 'user-1',
        isLoggedIn: true,
        isSharedServerList: false,
        hydrated: true,
        todos: [serverTodo],
        showToast: (message, options) => toasts.push({ message, options }),
        dismissToast: () => {},
        onReopenModal: () => {},
        onReopenInline: (todoId, text) => {
          reopenInlineDraft = {
            todoId,
            text,
            seq: (reopenInlineDraft?.seq ?? 0) + 1,
          };
        },
        onDismissDraft: (todoId) => {
          if (reopenInlineDraft?.todoId === todoId) reopenInlineDraft = null;
        },
        onGuestAction: () => true,
      });
      batchHookRef = batch;

      return {
        $$typeof: Symbol.for('react.transitional.element'),
        type: GuestContext.Provider,
        key: null,
        props: {
          value: {
            isLoggedIn: true,
            canSetReminders: true,
            currentUserId: 'user-1',
            listOwnerId: 'user-1',
            onGuestAction: () => true,
          },
          children: {
            $$typeof: Symbol.for('react.transitional.element'),
            type: TodoItem,
            key: null,
            props: {
              todo: serverTodo,
              canEdit: true,
              reopenInlineDraft,
              onInlineRenameFailure: (
                payload: Parameters<typeof batch.reportInlineRenameFailure>[0],
              ) => {
                if (reopenInlineDraft?.todoId === payload.todo.id) reopenInlineDraft = null;
                batch.reportInlineRenameFailure(payload);
              },
              onInlineRenameSuccess: (todoId: string) => {
                batch.clearRecoveredDraft(todoId);
                if (reopenInlineDraft?.todoId === todoId) reopenInlineDraft = null;
              },
              onInlineRenameCancel: (todoId: string) => {
                batch.clearRecoveredDraft(todoId);
                if (reopenInlineDraft?.todoId === todoId) reopenInlineDraft = null;
              },
            },
          },
        },
      };
    }

    const rerender = harness.mount(() => ({
      $$typeof: Symbol.for('react.transitional.element'),
      type: InlineShell,
      key: null,
      props: {},
    }));
    fetcherMocks.setRerender(rerender);

    // Double-click title to enter inline rename
    const titleBtn = harness.findAll(
      (n) => n.kind === 'host' && n.props?.['data-testid'] === 'task-title',
    )[0];
    titleBtn.props.onDoubleClick();
    rerender();

    const inlineInput = harness.findAll(
      (n) => n.kind === 'host' && n.type === 'input' && n.props?.type === 'text',
    )[0];
    inlineInput.props.onChange({ target: { value: 'My inline rename' } });
    rerender();

    const inlineForm = harness.findAll(
      (n) => n.kind === 'host' && n.type === 'form' && n.props?.className?.includes('flex-1'),
    )[0];
    inlineForm.props.onSubmit({ preventDefault: vi.fn() });
    rerender();

    const editEntry = fetcherMocks.fetchers.get('todo-edit-todo-1')!;
    expect(editEntry.submitCalls).toHaveLength(1);
    expect(JSON.parse(editEntry.submitCalls[0].payload.baseFields)).toEqual({
      text: 'Initial inline',
    });

    // Server returns 409 conflict AND revalidates todo.text to "Changed elsewhere"
    const updatedServer = makeTodo({ text: 'Changed elsewhere', version: 2 });
    serverTodo = updatedServer;
    fetcherMocks.resolveEntry('todo-edit-todo-1', {
      error: 'Task was updated on another device',
      code: 'version_conflict',
      todo: updatedServer,
      conflictingFields: ['text'],
    });
    await flushMicrotasks();
    rerender();

    expect(toasts).toHaveLength(1);
    expect(toasts[0].message).toBe(CHANGED_ON_ANOTHER_DEVICE_TOAST);

    // Tap Reopen -> opens inline editor with "My inline rename" (not wiped by syncedText!)
    toasts[0].options!.actions!.find((a) => a.label === 'Reopen')!.onClick();
    rerender();

    const reopenedInput = harness.findAll(
      (n) => n.kind === 'host' && n.type === 'input' && n.props?.type === 'text',
    )[0];
    expect(reopenedInput).toBeTruthy();
    expect(reopenedInput.props.value).toBe('My inline rename');
    expect(reopenInlineDraft).not.toBeNull();

    // Cancel clears reopenInlineDraft and draft, so subsequent remote renames sync normally
    const cancelBtn = harness.findAll(
      (n) => n.kind === 'host' && n.type === 'button' && harness.collectText(n).trim() === 'Cancel',
    )[0];
    cancelBtn.props.onClick();
    rerender();
    expect(reopenInlineDraft).toBeNull();
    expect(batchHookRef!.recoveredDraft).toBeNull();

    serverTodo = makeTodo({ text: 'Synced remote text', version: 3 });
    rerender();
    harness
      .findAll((n) => n.kind === 'host' && n.props?.['data-testid'] === 'task-title')[0]
      .props.onDoubleClick();
    rerender();
    const freshInput = harness.findAll(
      (n) => n.kind === 'host' && n.type === 'input' && n.props?.type === 'text',
    )[0];
    expect(freshInput.props.value).toBe('Synced remote text');
  });

  it('handles overlapping saves where task A fails while task B succeeds, and keeps two failing drafts independent', async () => {
    const todos = [
      makeTodo({ id: 'todo-A', text: 'Task A' }),
      makeTodo({ id: 'todo-B', text: 'Task B' }),
    ];
    const toasts: Array<{
      message: string;
      options?: {
        actions?: WebToastAction[];
        durationMs?: number | null;
        onClose?: () => void;
      };
    }> = [];
    let hookApi!: ReturnType<typeof useEditTaskBatchSave>;

    function MultiShell() {
      hookApi = useEditTaskBatchSave({
        activeListId: 'list-1',
        userId: 'user-1',
        isLoggedIn: true,
        isSharedServerList: false,
        hydrated: true,
        todos,
        showToast: (message, options) => toasts.push({ message, options }),
        dismissToast: () => {},
        onReopenModal: () => {},
        onReopenInline: () => {},
        onGuestAction: () => true,
      });
      return {
        $$typeof: Symbol.for('react.transitional.element'),
        type: BatchSaveRunners,
        key: null,
        props: {
          submissions: hookApi.pendingSubmissions,
          onSettled: hookApi.handleSubmissionSettled,
        },
      };
    }

    const rerender = harness.mount(() => ({
      $$typeof: Symbol.for('react.transitional.element'),
      type: MultiShell,
      key: null,
      props: {},
    }));
    fetcherMocks.setRerender(rerender);

    // Submit A and B overlapping before either settles
    hookApi.submitBatchSave({
      todo: todos[0],
      dirtyFields: ['text'],
      changes: { text: 'Draft A' },
      baseFields: { text: 'Task A' },
    });
    hookApi.submitBatchSave({
      todo: todos[1],
      dirtyFields: ['text'],
      changes: { text: 'Draft B' },
      baseFields: { text: 'Task B' },
    });
    rerender();

    const keyA = fetcherMocks.findBatchKeysForTodo(EDIT_TASK_BATCH_FETCHER_KEY, 'todo-A')[0];
    const keyB = fetcherMocks.findBatchKeysForTodo(EDIT_TASK_BATCH_FETCHER_KEY, 'todo-B')[0];
    expect(keyA).toBeTruthy();
    expect(keyB).toBeTruthy();
    expect(keyA).not.toBe(keyB);

    // Task B succeeds first; Task A STILL rejects later with a thrown/network error -> Task A is NOT swallowed!
    fetcherMocks.resolveEntry(keyB, {
      success: true,
      todo: makeTodo({ id: 'todo-B', text: 'Draft B' }),
    });
    await flushMicrotasks();
    rerender();
    expect(toasts).toHaveLength(0);

    fetcherMocks.rejectEntry(keyA, new Error('Offline socket error'));
    await flushMicrotasks();
    rerender();

    expect(toasts).toHaveLength(1);
    expect(toasts[0].message).toBe(SAVE_FAILED_TOAST);
    expect(hookApi.recoveredDrafts['todo-A']?.draftValues.text).toBe('Draft A');

    // Now Task B also fails -> BOTH drafts live in storage simultaneously, and dismissing B keeps A!
    hookApi.submitBatchSave({
      todo: todos[1],
      dirtyFields: ['text'],
      changes: { text: 'Draft B failed' },
      baseFields: { text: 'Task B' },
    });
    rerender();
    const keyB2 = fetcherMocks.findBatchKeysForTodo(EDIT_TASK_BATCH_FETCHER_KEY, 'todo-B')[1];
    fetcherMocks.resolveEntry(keyB2, { error: '500 error' });
    await flushMicrotasks();
    rerender();

    expect(hookApi.recoveredDrafts['todo-A']?.draftValues.text).toBe('Draft A');
    expect(hookApi.recoveredDrafts['todo-B']?.draftValues.text).toBe('Draft B failed');

    // 404 or success on B only removes B, leaving A intact
    hookApi.clearRecoveredDraft('todo-B');
    rerender();
    expect(hookApi.recoveredDrafts['todo-B']).toBeUndefined();
    expect(hookApi.recoveredDrafts['todo-A']?.draftValues.text).toBe('Draft A');
  });

  it('handles thrown/network error even after prior success and preserves baseFields on non-conflict Reopen after a remote change', async () => {
    let modalOpen = false;
    let currentTodos = [makeTodo({ text: 'Original', version: 1 })];
    const toasts: Array<{
      message: string;
      options?: {
        actions?: WebToastAction[];
        durationMs?: number | null;
        onClose?: () => void;
      };
    }> = [];
    let hookApi!: ReturnType<typeof useEditTaskBatchSave>;

    function ReopenBaseShell() {
      hookApi = useEditTaskBatchSave({
        activeListId: 'list-1',
        userId: 'user-1',
        isLoggedIn: true,
        isSharedServerList: false,
        hydrated: true,
        todos: currentTodos,
        showToast: (message, options) => toasts.push({ message, options }),
        dismissToast: () => {},
        onReopenModal: () => {
          modalOpen = true;
        },
        onReopenInline: () => {},
        onGuestAction: () => true,
      });

      const activeTodo = currentTodos[0];
      return {
        $$typeof: Symbol.for('react.transitional.element'),
        type: GuestContext.Provider,
        key: null,
        props: {
          value: {
            isLoggedIn: true,
            canSetReminders: true,
            currentUserId: 'user-1',
            listOwnerId: 'user-1',
            onGuestAction: () => true,
          },
          children: [
            modalOpen
              ? {
                  $$typeof: Symbol.for('react.transitional.element'),
                  type: EditTaskModal,
                  key: null,
                  props: {
                    todo: resolveRecoveredTodoForModal(
                      activeTodo,
                      hookApi.recoveredDrafts[activeTodo.id] ?? null,
                    ),
                    canEdit: true,
                    onBatchSave: hookApi.submitBatchSave,
                    recoveredDraft: hookApi.recoveredDrafts[activeTodo.id] ?? null,
                    onDiscardDraft: () => hookApi.clearRecoveredDraft(activeTodo.id),
                    onClose: () => {
                      modalOpen = false;
                    },
                  },
                }
              : null,
            {
              $$typeof: Symbol.for('react.transitional.element'),
              type: BatchSaveRunners,
              key: null,
              props: {
                submissions: hookApi.pendingSubmissions,
                onSettled: hookApi.handleSubmissionSettled,
              },
            },
          ],
        },
      };
    }

    const rerender = harness.mount(() => ({
      $$typeof: Symbol.for('react.transitional.element'),
      type: ReopenBaseShell,
      key: null,
      props: {},
    }));
    fetcherMocks.setRerender(rerender);

    // 1. Initial save succeeds cleanly
    hookApi.submitBatchSave({
      todo: currentTodos[0],
      dirtyFields: ['priority'],
      changes: { priority: 'low' },
      baseFields: { priority: 'none' },
    });
    rerender();
    const okKey = fetcherMocks.findBatchKeysForTodo(EDIT_TASK_BATCH_FETCHER_KEY, 'todo-1')[0];
    fetcherMocks.resolveEntry(okKey, {
      success: true,
      todo: makeTodo({ text: 'Original', priority: 'low', version: 2 }),
    });
    await flushMicrotasks();
    rerender();
    expect(storageMocks.store.has(USER1_DRAFT_KEY)).toBe(false);

    // 2. Subsequent save on the SAME task rejects/throws -> does NOT read stale success!
    hookApi.submitBatchSave({
      todo: currentTodos[0],
      dirtyFields: ['text'],
      changes: { text: 'Offline edit' },
      baseFields: { text: 'Original' },
    });
    rerender();
    const throwKey = fetcherMocks.findBatchKeysForTodo(EDIT_TASK_BATCH_FETCHER_KEY, 'todo-1')[1];
    fetcherMocks.rejectEntry(throwKey, new Error('500 thrown'));
    await flushMicrotasks();
    rerender();

    expect(toasts).toHaveLength(1);
    expect(toasts[0].message).toBe(SAVE_FAILED_TOAST);
    expect(hookApi.recoveredDrafts['todo-1']?.isConflict).toBe(false);

    // 3. Another device edits text -> "Remote edit" before user taps Reopen
    currentTodos = [makeTodo({ text: 'Remote edit', version: 3 })];
    rerender();

    toasts[0].options!.actions!.find((a) => a.label === 'Reopen')!.onClick();
    rerender();
    expect(modalOpen).toBe(true);

    // Resaving without changing "Offline edit" sends the draft's ORIGINAL baseFields ("Original"), NOT "Remote edit"!
    harness
      .findAll((n) => n.kind === 'host' && n.type === 'form')[0]
      .props.onSubmit({ preventDefault: vi.fn() });
    rerender();

    const resaveCall = fetcherMocks.getAllBatchSubmits(EDIT_TASK_BATCH_FETCHER_KEY).slice(-1)[0];
    expect(resaveCall.payload.text).toBe('Offline edit');
    expect(JSON.parse(resaveCall.payload.baseFields)).toEqual({ text: 'Original' });
  });

  it('scopes drafts per user, expires drafts after TTL, purges on sign-out, and limits isNotFoundErrorPayload to code/404', async () => {
    expect(isNotFoundErrorPayload(undefined, { error: 'List not found' })).toBe(false);
    expect(isNotFoundErrorPayload(undefined, { error: 'Task not found', code: 'not_found' })).toBe(
      true,
    );
    expect(isNotFoundErrorPayload(404, { error: 'Gone' })).toBe(true);

    // Seed user-1 expired + live draft, user-2 live draft, guest live draft
    const now = Date.now();
    writeStoredValueStrict(
      USER1_DRAFT_KEY,
      JSON.stringify({
        version: 1,
        drafts: {
          'todo-expired': {
            version: 1,
            kind: 'modal',
            todoId: 'todo-expired',
            listId: 'list-1',
            userId: 'user-1',
            dirtyFields: ['text'],
            draftValues: { text: 'Expired' },
            baseFields: { text: 'Old' },
            isConflict: false,
            conflictingFields: [],
            savedAt: now - RECOVERED_DRAFT_TTL_MS - 60_000,
          },
          'todo-1': {
            version: 1,
            kind: 'modal',
            todoId: 'todo-1',
            listId: 'list-1',
            userId: 'user-1',
            dirtyFields: ['text'],
            draftValues: { text: 'User 1 live' },
            baseFields: { text: 'Buy milk' },
            isConflict: false,
            conflictingFields: [],
            savedAt: now,
          },
        },
      }),
    );
    writeStoredValueStrict(
      USER2_DRAFT_KEY,
      JSON.stringify({
        version: 1,
        drafts: {
          'todo-2': {
            version: 1,
            kind: 'modal',
            todoId: 'todo-2',
            listId: 'list-1',
            userId: 'user-2',
            dirtyFields: ['text'],
            draftValues: { text: 'User 2 live' },
            baseFields: { text: 'Other' },
            isConflict: false,
            conflictingFields: [],
            savedAt: now,
          },
        },
      }),
    );
    writeStoredValueStrict(
      GUEST_DRAFT_KEY,
      JSON.stringify({
        version: 1,
        drafts: {
          'todo-g': {
            version: 1,
            kind: 'modal',
            todoId: 'todo-g',
            listId: 'list-1',
            isGuest: true,
            dirtyFields: ['text'],
            draftValues: { text: 'Guest live' },
            baseFields: { text: 'G' },
            isConflict: false,
            conflictingFields: [],
            savedAt: now,
          },
        },
      }),
    );

    let currentUserId = 'user-1';
    let hookApi!: ReturnType<typeof useEditTaskBatchSave>;
    const todos = [
      makeTodo({ id: 'todo-1' }),
      makeTodo({ id: 'todo-2' }),
      makeTodo({ id: 'todo-expired' }),
    ];

    function SwitchShell() {
      hookApi = useEditTaskBatchSave({
        activeListId: 'list-1',
        userId: currentUserId,
        isLoggedIn: true,
        isSharedServerList: false,
        hydrated: true,
        todos,
        showToast: () => {},
        dismissToast: () => {},
        onReopenModal: () => {},
        onReopenInline: () => {},
        onGuestAction: () => true,
      });
      return null;
    }

    const rerender = harness.mount(() => ({
      $$typeof: Symbol.for('react.transitional.element'),
      type: SwitchShell,
      key: null,
      props: {},
    }));

    // Expired draft pruned; only user-1's live draft is active
    expect(hookApi.recoveredDrafts['todo-expired']).toBeUndefined();
    expect(hookApi.recoveredDrafts['todo-1']?.draftValues.text).toBe('User 1 live');
    expect(hookApi.recoveredDrafts['todo-2']).toBeUndefined();

    // Switching to user-2 isolates drafts immediately
    currentUserId = 'user-2';
    rerender();
    expect(hookApi.recoveredDrafts['todo-1']).toBeUndefined();
    expect(hookApi.recoveredDrafts['todo-2']?.draftValues.text).toBe('User 2 live');

    // Sign out of user-1 only: purges user-1, keeps user-2 & guest
    purgeWebRecoveredDraftsOnSignOut({ userId: 'user-1' });
    expect(storageMocks.store.has(USER1_DRAFT_KEY)).toBe(false);
    expect(storageMocks.store.has(USER2_DRAFT_KEY)).toBe(true);
    expect(storageMocks.store.has(GUEST_DRAFT_KEY)).toBe(true);

    // Sign out of all accounts: purges user-2 too, keeps guest drafts
    purgeWebRecoveredDraftsOnSignOut({ all: true });
    expect(storageMocks.store.has(USER2_DRAFT_KEY)).toBe(false);
    expect(storageMocks.store.has(GUEST_DRAFT_KEY)).toBe(true);
  });

  it('preserves partial-field drafts on out-of-order same-task settlements, avoids resetting an open modal when a draft appears, and queues overlapping recovery toasts', async () => {
    const todos = [
      makeTodo({ id: 'todo-1', text: 'Original', priority: 'none' }),
      makeTodo({ id: 'todo-2', text: 'Second', priority: 'none' }),
    ];
    let hookApi!: ReturnType<typeof useEditTaskBatchSave>;
    const toasts: Array<{
      id: number;
      message: string;
      options?: { actions?: WebToastAction[]; durationMs?: number | null };
    }> = [];
    const reopenHistory: string[] = [];
    let toastSeq = 0;
    let activeToastId: number | null = null;
    let modalOpen = true;
    let externalDraftOverride: any = null;

    function PolishShell() {
      hookApi = useEditTaskBatchSave({
        activeListId: 'list-1',
        userId: 'user-1',
        isLoggedIn: true,
        isSharedServerList: false,
        hydrated: true,
        todos,
        showToast: (message, options) => {
          const id = ++toastSeq;
          activeToastId = id;
          toasts.push({ id, message, options });
        },
        dismissToast: () => {
          activeToastId = null;
        },
        onReopenModal: (id) => {
          reopenHistory.push(id);
        },
        onReopenInline: () => {},
        onGuestAction: () => true,
      });

      return {
        $$typeof: Symbol.for('react.transitional.element'),
        type: GuestContext.Provider,
        key: null,
        props: {
          value: {
            isLoggedIn: true,
            canSetReminders: true,
            currentUserId: 'user-1',
            listOwnerId: 'user-1',
            onGuestAction: () => true,
          },
          children: [
            modalOpen
              ? {
                  $$typeof: Symbol.for('react.transitional.element'),
                  type: EditTaskModal,
                  key: null,
                  props: {
                    todo: todos[0],
                    canEdit: true,
                    onBatchSave: hookApi.submitBatchSave,
                    recoveredDraft:
                      externalDraftOverride ?? hookApi.recoveredDrafts['todo-1'] ?? null,
                    onClose: () => {
                      modalOpen = false;
                    },
                  },
                }
              : null,
            {
              $$typeof: Symbol.for('react.transitional.element'),
              type: BatchSaveRunners,
              key: null,
              props: {
                submissions: hookApi.pendingSubmissions,
                onSettled: hookApi.handleSubmissionSettled,
              },
            },
          ],
        },
      };
    }

    const rerender = harness.mount(() => ({
      $$typeof: Symbol.for('react.transitional.element'),
      type: PolishShell,
      key: null,
      props: {},
    }));
    fetcherMocks.setRerender(rerender);

    // 1. EditTaskModal does not wipe user input if a draft appears / updates while the modal is open.
    const textInputBefore = harness.findAll(
      (n) => n.kind === 'host' && n.props?.id === 'edit-task-text',
    )[0];
    textInputBefore.props.onChange({ target: { value: 'Typing live edit' } });
    rerender();
    externalDraftOverride = {
      version: 1,
      kind: 'modal',
      todoId: 'todo-1',
      listId: 'list-1',
      userId: 'user-1',
      dirtyFields: ['priority'],
      draftValues: { priority: 'high' },
      baseFields: { priority: 'none' },
      isConflict: false,
      conflictingFields: [],
      savedAt: 1700000005000,
    };
    rerender();
    const textInputAfter = harness.findAll(
      (n) => n.kind === 'host' && n.props?.id === 'edit-task-text',
    )[0];
    expect(textInputAfter.props.value).toBe('Typing live edit');
    externalDraftOverride = null;
    modalOpen = false;
    rerender();

    // 2. Overlapping same-task saves:
    //    Save #1 edits text ("Draft text"), Save #2 edits priority ("high").
    //    Save #2 succeeds FIRST; Save #1 fails LATER -> text draft is NOT dropped!
    hookApi.submitBatchSave({
      todo: todos[0],
      dirtyFields: ['text'],
      changes: { text: 'Draft text' },
      baseFields: { text: 'Original' },
    });
    rerender();
    hookApi.submitBatchSave({
      todo: todos[0],
      dirtyFields: ['priority'],
      changes: { priority: 'high' },
      baseFields: { priority: 'none' },
    });
    rerender();

    const todo1Keys = fetcherMocks.findBatchKeysForTodo(EDIT_TASK_BATCH_FETCHER_KEY, 'todo-1');
    expect(todo1Keys).toHaveLength(2);

    // Save #2 (newer seq) succeeds first on priority only
    fetcherMocks.resolveEntry(todo1Keys[1], {
      success: true,
      todo: makeTodo({ id: 'todo-1', text: 'Original', priority: 'high', version: 2 }),
    });
    await flushMicrotasks();
    rerender();

    // Save #1 (older seq) fails later on text
    fetcherMocks.rejectEntry(todo1Keys[0], new Error('Save 1 failed'));
    await flushMicrotasks();
    rerender();

    expect(hookApi.recoveredDrafts['todo-1']?.dirtyFields).toEqual(['text']);
    expect(hookApi.recoveredDrafts['todo-1']?.draftValues.text).toBe('Draft text');
    expect(toasts).toHaveLength(1);
    expect(toasts[0].message).toBe(SAVE_FAILED_TOAST);
    expect(activeToastId).toBe(toasts[0].id);

    // 3. While todo-1's Reopen toast is active, todo-2 fails -> todo-1's toast stays visible (not hidden),
    //    and dismissing todo-1 promotes todo-2's queued Reopen toast!
    hookApi.submitBatchSave({
      todo: todos[1],
      dirtyFields: ['text'],
      changes: { text: 'Draft two' },
      baseFields: { text: 'Second' },
    });
    rerender();
    const todo2Keys = fetcherMocks.findBatchKeysForTodo(EDIT_TASK_BATCH_FETCHER_KEY, 'todo-2');
    fetcherMocks.rejectEntry(todo2Keys[0], new Error('Save 2 failed'));
    await flushMicrotasks();
    rerender();

    // Still only 1 toast shown (todo-1 is not replaced by todo-2!)
    expect(toasts).toHaveLength(1);
    expect(hookApi.recoveredDrafts['todo-1']).toBeDefined();
    expect(hookApi.recoveredDrafts['todo-2']?.draftValues.text).toBe('Draft two');

    // Dismissing todo-1's toast promotes todo-2's toast
    toasts[0].options!.actions!.find((a) => a.label === 'Dismiss')!.onClick();
    await flushMicrotasks();
    rerender();

    expect(toasts).toHaveLength(2);
    expect(toasts[1].message).toBe(SAVE_FAILED_TOAST);
    toasts[1].options!.actions!.find((a) => a.label === 'Reopen')!.onClick();
    expect(reopenHistory).toEqual(['todo-2']);
  });

  it('promotes next queued toast when Reopen succeeds, keeps TASK_DELETED_TOAST visible when deleted, and warns on Web sign-out when non-expired drafts exist', async () => {
    let currentTodos = [
      makeTodo({ id: 'todo-1', text: 'First' }),
      makeTodo({ id: 'todo-2', text: 'Second' }),
      makeTodo({ id: 'todo-3', text: 'Third' }),
    ];
    let hookApi!: ReturnType<typeof useEditTaskBatchSave>;
    const toasts: Array<{
      message: string;
      options?: {
        actions?: WebToastAction[];
        durationMs?: number | null;
        onClose?: () => void;
      };
    }> = [];
    const reopenHistory: string[] = [];

    function QueueShell() {
      hookApi = useEditTaskBatchSave({
        activeListId: 'list-1',
        userId: 'user-1',
        isLoggedIn: true,
        isSharedServerList: false,
        hydrated: true,
        todos: currentTodos,
        showToast: (message, options) => {
          toasts.push({ message, options });
        },
        dismissToast: () => {},
        onReopenModal: (id) => {
          reopenHistory.push(id);
        },
        onReopenInline: () => {},
        onGuestAction: () => true,
      });

      return {
        $$typeof: Symbol.for('react.transitional.element'),
        type: GuestContext.Provider,
        key: null,
        props: {
          value: {
            isLoggedIn: true,
            canSetReminders: true,
            currentUserId: 'user-1',
            listOwnerId: 'user-1',
            onGuestAction: () => true,
          },
          children: [
            {
              $$typeof: Symbol.for('react.transitional.element'),
              type: BatchSaveRunners,
              key: null,
              props: {
                submissions: hookApi.pendingSubmissions,
                onSettled: hookApi.handleSubmissionSettled,
              },
            },
          ],
        },
      };
    }

    const rerender = harness.mount(() => ({
      $$typeof: Symbol.for('react.transitional.element'),
      type: QueueShell,
      key: null,
      props: {},
    }));
    fetcherMocks.setRerender(rerender);

    // Queue 3 failures: todo-1 shows immediately, todo-2 and todo-3 queue FIFO
    for (const todo of currentTodos) {
      hookApi.submitBatchSave({
        todo,
        dirtyFields: ['text'],
        changes: { text: `Draft ${todo.id}` },
        baseFields: { text: todo.text },
      });
    }
    rerender();

    for (const todo of currentTodos) {
      const k = fetcherMocks.findBatchKeysForTodo(EDIT_TASK_BATCH_FETCHER_KEY, todo.id)[0];
      fetcherMocks.rejectEntry(k, new Error(`Fail ${todo.id}`));
    }
    await flushMicrotasks();
    rerender();
    expect(toasts).toHaveLength(1);

    // Clicking Reopen on existing todo-1 reopens todo-1 and holds todo-2 until the reopened editor closes
    toasts[0].options!.actions!.find((a) => a.label === 'Reopen')!.onClick();
    rerender();
    expect(reopenHistory).toEqual(['todo-1']);
    expect(toasts).toHaveLength(1);

    // Closing the reopened editor promotes todo-2's queued toast
    hookApi.notifyReopenedEditorClosed('todo-1');
    rerender();
    expect(toasts).toHaveLength(2);
    expect(toasts[1].message).toBe(SAVE_FAILED_TOAST);

    // Delete todo-2 before clicking Reopen on toast[1] -> shows TASK_DELETED_TOAST and holds todo-3 until toast closes
    currentTodos = [currentTodos[0], currentTodos[2]];
    rerender();
    toasts[1].options!.actions!.find((a) => a.label === 'Reopen')!.onClick();
    rerender();
    expect(toasts).toHaveLength(3);
    expect(toasts[2].message).toBe(TASK_DELETED_TOAST);
    expect(hookApi.recoveredDrafts['todo-2']).toBeUndefined();

    // Once TASK_DELETED_TOAST actually closes, todo-3 promotes via onClose callback
    expect(typeof toasts[2].options?.onClose).toBe('function');
    toasts[2].options!.onClose!();
    rerender();
    expect(toasts).toHaveLength(4);
    expect(toasts[3].message).toBe(SAVE_FAILED_TOAST);

    // Sign-out warning flow (useSignOutConfirm + SignOutConfirmModal):
    // 1) User-1 currently has live drafts (todo-1 and todo-3), plus an expired draft ignored by count,
    //    and user-2 has 1 live draft. Guest draft must NOT be counted or purged.
    const now = Date.now();
    writeStoredValueStrict(
      GUEST_DRAFT_KEY,
      JSON.stringify({
        version: 1,
        drafts: {
          'todo-g': {
            version: 1,
            kind: 'modal',
            todoId: 'todo-g',
            listId: 'list-1',
            isGuest: true,
            dirtyFields: ['text'],
            draftValues: { text: 'Guest' },
            baseFields: { text: 'G' },
            isConflict: false,
            conflictingFields: [],
            savedAt: now,
          },
        },
      }),
    );
    writeStoredValueStrict(
      USER2_DRAFT_KEY,
      JSON.stringify({
        version: 1,
        drafts: {
          'todo-u2': {
            version: 1,
            kind: 'modal',
            todoId: 'todo-u2',
            listId: 'list-1',
            userId: 'user-2',
            dirtyFields: ['text'],
            draftValues: { text: 'U2' },
            baseFields: { text: 'Orig' },
            isConflict: false,
            conflictingFields: [],
            savedAt: now,
          },
        },
      }),
    );

    expect(countWebRecoveredDraftsForSignOut({ userId: 'user-1', now })).toBe(2);
    expect(countWebRecoveredDraftsForSignOut({ all: true, now })).toBe(3);

    harness.reset();
    let signOutUser = 'user-1';
    let signOutApi!: ReturnType<typeof useSignOutConfirm>;
    const formSubmitSpy = vi.fn();

    function SignOutShell() {
      signOutApi = useSignOutConfirm(signOutUser);
      return {
        $$typeof: Symbol.for('react.transitional.element'),
        type: SignOutConfirmModal,
        key: null,
        props: {
          pendingSignOut: signOutApi.pendingSignOut,
          onCancel: signOutApi.cancelSignOut,
          onConfirm: signOutApi.confirmSignOut,
        },
      };
    }

    const rerenderSignOut = harness.mount(() => ({
      $$typeof: Symbol.for('react.transitional.element'),
      type: SignOutShell,
      key: null,
      props: {},
    }));

    // Attempting sign-out with drafts prevents default submit and shows warning modal
    const prevent1 = vi.fn();
    Reflect.apply(signOutApi.handleSignOutSubmit, undefined, [
      { preventDefault: prevent1, currentTarget: { submit: formSubmitSpy } },
    ]);
    rerenderSignOut();

    expect(prevent1).toHaveBeenCalledTimes(1);
    expect(formSubmitSpy).not.toHaveBeenCalled();
    const dialogText = harness
      .findAll((n) => n.kind === 'host')
      .map((n) => harness.collectText(n))
      .join(' ');
    expect(dialogText).toContain(formatSignOutDraftWarning(2));

    // Clicking Cancel keeps user signed in and drafts intact!
    harness
      .findAll(
        (n) =>
          n.kind === 'host' &&
          n.props?.['data-testid'] === 'sign-out-cancel-btn' &&
          harness.collectText(n) === SIGN_OUT_CANCEL_LABEL,
      )[0]
      .props.onClick();
    rerenderSignOut();
    expect(formSubmitSpy).not.toHaveBeenCalled();
    expect(storageMocks.store.has(USER1_DRAFT_KEY)).toBe(true);

    // Attempting again and clicking "Sign out" purges user-1 drafts (keeping user-2 & guest) and submits
    const prevent2 = vi.fn();
    Reflect.apply(signOutApi.handleSignOutSubmit, undefined, [
      { preventDefault: prevent2, currentTarget: { submit: formSubmitSpy } },
    ]);
    rerenderSignOut();
    harness
      .findAll(
        (n) =>
          n.kind === 'host' &&
          n.props?.['data-testid'] === 'sign-out-confirm-btn' &&
          harness.collectText(n) === SIGN_OUT_CONFIRM_LABEL,
      )[0]
      .props.onClick();
    rerenderSignOut();

    expect(formSubmitSpy).toHaveBeenCalledTimes(1);
    expect(storageMocks.store.has(USER1_DRAFT_KEY)).toBe(false);
    expect(storageMocks.store.has(USER2_DRAFT_KEY)).toBe(true);
    expect(storageMocks.store.has(GUEST_DRAFT_KEY)).toBe(true);

    // With no drafts left for user-1, sign-out proceeds directly without preventing default
    const prevent3 = vi.fn();
    Reflect.apply(signOutApi.handleSignOutSubmit, undefined, [
      { preventDefault: prevent3, currentTarget: { submit: formSubmitSpy } },
    ]);
    expect(prevent3).not.toHaveBeenCalled();

    // Signing out of all accounts with expired user-2 draft proceeds directly without modal
    writeStoredValueStrict(
      USER2_DRAFT_KEY,
      JSON.stringify({
        version: 1,
        drafts: {
          'todo-exp': {
            version: 1,
            kind: 'modal',
            todoId: 'todo-exp',
            listId: 'list-1',
            userId: 'user-2',
            dirtyFields: ['text'],
            draftValues: { text: 'Expired' },
            baseFields: { text: 'Orig' },
            isConflict: false,
            conflictingFields: [],
            savedAt: now - RECOVERED_DRAFT_TTL_MS - 10_000,
          },
        },
      }),
    );
    signOutUser = 'user-2';
    rerenderSignOut();
    const preventExp = vi.fn();
    Reflect.apply(signOutApi.handleSignOutSubmit, undefined, [
      { preventDefault: preventExp, currentTarget: { submit: formSubmitSpy } },
      { all: true },
    ]);
    expect(preventExp).not.toHaveBeenCalled();
    expect(storageMocks.store.has(USER2_DRAFT_KEY)).toBe(false);
    expect(storageMocks.store.has(GUEST_DRAFT_KEY)).toBe(true);
  });

  it('queues newly failed saves behind an active reopen hold and promotes queued toasts when a recovered-draft save or inline rename releases the hold', async () => {
    const currentTodos = [
      makeTodo({ id: 'todo-1', text: 'First' }),
      makeTodo({ id: 'todo-2', text: 'Second' }),
      makeTodo({ id: 'todo-3', text: 'Third' }),
    ];
    let hookApi!: ReturnType<typeof useEditTaskBatchSave>;
    const toasts: Array<{
      message: string;
      options?: {
        actions?: WebToastAction[];
        durationMs?: number | null;
        onClose?: () => void;
      };
    }> = [];

    function HoldShell() {
      hookApi = useEditTaskBatchSave({
        activeListId: 'list-1',
        userId: 'user-1',
        isLoggedIn: true,
        isSharedServerList: false,
        hydrated: true,
        todos: currentTodos,
        showToast: (message, options) => {
          toasts.push({ message, options });
        },
        dismissToast: () => {},
        onReopenModal: () => {},
        onReopenInline: () => {},
        onGuestAction: () => true,
      });

      return {
        $$typeof: Symbol.for('react.transitional.element'),
        type: GuestContext.Provider,
        key: null,
        props: {
          value: {
            isLoggedIn: true,
            canSetReminders: true,
            currentUserId: 'user-1',
            listOwnerId: 'user-1',
            onGuestAction: () => true,
          },
          children: [
            {
              $$typeof: Symbol.for('react.transitional.element'),
              type: BatchSaveRunners,
              key: null,
              props: {
                submissions: hookApi.pendingSubmissions,
                onSettled: hookApi.handleSubmissionSettled,
              },
            },
          ],
        },
      };
    }

    const rerender = harness.mount(() => ({
      $$typeof: Symbol.for('react.transitional.element'),
      type: HoldShell,
      key: null,
      props: {},
    }));
    fetcherMocks.setRerender(rerender);

    // Fail todo-1 and tap Reopen -> active reopen hold on todo-1
    hookApi.submitBatchSave({
      todo: currentTodos[0],
      dirtyFields: ['text'],
      changes: { text: 'Draft 1' },
      baseFields: { text: 'First' },
    });
    rerender();
    const k1 = fetcherMocks.findBatchKeysForTodo(EDIT_TASK_BATCH_FETCHER_KEY, 'todo-1')[0];
    fetcherMocks.rejectEntry(k1, new Error('Fail 1'));
    await flushMicrotasks();
    rerender();
    expect(toasts).toHaveLength(1);
    const savedAt1 = hookApi.recoveredDrafts['todo-1'].savedAt;
    toasts[0].options!.actions!.find((a) => a.label === 'Reopen')!.onClick();
    rerender();

    // While todo-1's reopened editor is open, todo-2 fails -> must queue instead of showing over the reopened editor!
    hookApi.submitBatchSave({
      todo: currentTodos[1],
      dirtyFields: ['text'],
      changes: { text: 'Draft 2' },
      baseFields: { text: 'Second' },
    });
    rerender();
    const k2 = fetcherMocks.findBatchKeysForTodo(EDIT_TASK_BATCH_FETCHER_KEY, 'todo-2')[0];
    fetcherMocks.rejectEntry(k2, new Error('Fail 2'));
    await flushMicrotasks();
    rerender();
    expect(toasts).toHaveLength(1);

    // Recovered-draft save for todo-1 settles while editor is still open (partial success via newer failed seq) -> releases hold and promotes todo-2!
    hookApi.submitBatchSave({
      todo: currentTodos[0],
      dirtyFields: ['text'],
      changes: { text: 'Draft 1 retry' },
      baseFields: { text: 'First' },
      fromDraftSavedAt: savedAt1,
    });
    rerender();
    const k1Retry = fetcherMocks.findBatchKeysForTodo(EDIT_TASK_BATCH_FETCHER_KEY, 'todo-1')[1];
    fetcherMocks.rejectEntry(k1Retry, new Error('Fail 1 retry'));
    await flushMicrotasks();
    rerender();

    expect(toasts).toHaveLength(2);
    expect(toasts[1].message).toBe(SAVE_FAILED_TOAST);

    // Reopen todo-2, queue todo-3 failure while held, then fail inline rename on todo-2 -> releases hold and promotes todo-3!
    toasts[1].options!.actions!.find((a) => a.label === 'Reopen')!.onClick();
    rerender();
    hookApi.submitBatchSave({
      todo: currentTodos[2],
      dirtyFields: ['text'],
      changes: { text: 'Draft 3' },
      baseFields: { text: 'Third' },
    });
    rerender();
    const k3 = fetcherMocks.findBatchKeysForTodo(EDIT_TASK_BATCH_FETCHER_KEY, 'todo-3')[0];
    fetcherMocks.rejectEntry(k3, new Error('Fail 3'));
    await flushMicrotasks();
    rerender();
    expect(toasts).toHaveLength(2);

    hookApi.reportInlineRenameFailure({
      todo: currentTodos[1],
      draftText: 'Inline draft 2',
      baseText: 'Second',
      data: { error: 'Inline failed' },
    });
    rerender();
    expect(toasts).toHaveLength(3);
  });
});
