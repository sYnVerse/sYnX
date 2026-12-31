import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collectText, findFirst, invokeProp, isRecord } from './helpers/jsxTree';

type EffectEntry = {
  deps?: unknown[];
  create: () => void | (() => void);
  cleanup?: void | (() => void);
};

type BlockerArgs = {
  currentLocation: { pathname: string; search: string };
  nextLocation: { pathname: string; search: string };
};
type BlockerPredicate = (args: BlockerArgs) => boolean;

const mocks = vi.hoisted(() => {
  let hookStates: unknown[] = [];
  let hookIndex = 0;
  let effects: EffectEntry[] = [];
  let contexts = new Map<symbol, unknown>();

  const cleanupEffect = (entry?: EffectEntry) => {
    if (entry && typeof entry.cleanup === 'function') entry.cleanup();
  };

  const captureProvider = (type: unknown, props: Record<string, unknown> | null) => {
    if (
      type &&
      typeof type === 'object' &&
      'isProviderFlag' in type &&
      'contextId' in type &&
      typeof type.contextId === 'symbol'
    ) {
      contexts.set(type.contextId, props?.value);
    }
  };

  const resetHooks = () => {
    effects.forEach(cleanupEffect);
    hookStates = [];
    hookIndex = 0;
    effects = [];
    contexts = new Map();
  };

  const beginRender = () => {
    hookIndex = 0;
  };

  const flushEffects = () => {
    for (const e of effects) {
      if (!e) continue;
      cleanupEffect(e);
      e.cleanup = e.create();
    }
  };

  const unmountAll = () => {
    for (const e of effects) {
      if (!e) continue;
      cleanupEffect(e);
      e.cleanup = undefined;
    }
  };

  const depsChanged = (prev?: unknown[], next?: unknown[]) => {
    if (!prev || !next || prev.length !== next.length) return true;
    return prev.some((value, i) => !Object.is(value, next[i]));
  };

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => {
    captureProvider(type, props);
    return { type, props: props ?? {}, key: key ?? null };
  };

  const createElement = (
    type: unknown,
    props: Record<string, unknown> | null,
    ...children: unknown[]
  ) => {
    if (typeof type !== 'symbol') captureProvider(type, props);
    return { type, props: { ...(props ?? {}), children }, key: null };
  };

  const createContext = (defaultValue: unknown) => {
    const id = Symbol('ctx');
    return {
      contextId: id,
      defaultValue,
      Provider: { contextId: id, isProviderFlag: true },
    };
  };

  const useState = (initial: unknown) => {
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
  };

  const useRef = (initial: unknown) => {
    const idx = hookIndex++;
    if (!(idx in hookStates)) hookStates[idx] = { current: initial };
    return hookStates[idx];
  };

  const useEffect = (create: () => void | (() => void), deps?: unknown[]) => {
    const idx = hookIndex++;
    const existing = effects[idx];
    if (!existing || depsChanged(existing.deps, deps)) {
      cleanupEffect(existing);
      effects[idx] = { deps, create };
    }
  };

  let inDataRouter = true;
  const dataRouterContext = { contextId: Symbol('UNSAFE_DataRouterContext'), defaultValue: null };
  const dataRouterStateContext = {
    contextId: Symbol('UNSAFE_DataRouterStateContext'),
    defaultValue: null,
  };
  let blockerImpl: (fn: BlockerPredicate) => unknown = () => ({
    state: 'unblocked',
    proceed: vi.fn(),
    reset: vi.fn(),
  });
  const getRouterContext = () =>
    inDataRouter
      ? {
          router: {
            getBlocker: (key: string, fn: BlockerPredicate) => {
              const res = blockerImpl(fn);
              if (res) {
                const blockers = new Map<string, unknown>([[key, res]]);
                contexts.set(dataRouterStateContext.contextId, { blockers });
              }
              return res;
            },
            deleteBlocker: vi.fn(),
          },
          basename: '/',
        }
      : null;

  const react: Record<string, unknown> = {
    jsx,
    jsxs: jsx,
    jsxDEV: jsx,
    Fragment: Symbol.for('react.fragment'),
    createElement,
    createContext,
    useContext: (ctx: { contextId: symbol; defaultValue: unknown }) =>
      ctx === dataRouterContext
        ? getRouterContext()
        : contexts.has(ctx.contextId)
          ? contexts.get(ctx.contextId)
          : ctx.defaultValue,
    useState,
    useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
    useMemo: <T>(fn: () => T) => fn(),
    useRef,
    useEffect,
  };

  return {
    react,
    resetHooks,
    beginRender,
    flushEffects,
    unmountAll,
    getBlockerImpl: () => blockerImpl,
    setBlockerImpl: (fn: typeof blockerImpl) => {
      blockerImpl = fn;
    },
    setInDataRouter: (val: boolean) => {
      inDataRouter = val;
      if (!val) {
        contexts.delete(dataRouterStateContext.contextId);
      }
    },
    getRouterContext,
    dataRouterContext,
    dataRouterStateContext,
  };
});

vi.mock('react', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.react);
vi.mock('react/jsx-dev-runtime', () => mocks.react);
vi.mock('react-router', () => ({
  UNSAFE_DataRouterContext: mocks.dataRouterContext,
  UNSAFE_DataRouterStateContext: mocks.dataRouterStateContext,
}));

import {
  UnsavedChangesProvider,
  useHasUnsavedChanges,
  useRegisterUnsavedChanges,
  useUnsavedChangesBlocker,
  useUnsavedChangesWarning,
} from '../web/app/hooks/useUnsavedChangesGuard';
import { UnsavedChangesModal } from '../web/app/components/UnsavedChangesModal';

describe('useUnsavedChangesGuard', () => {
  let listeners: Map<string, Set<EventListener>>;

  beforeEach(() => {
    mocks.resetHooks();
    listeners = new Map();
    vi.stubGlobal('window', {
      addEventListener: vi.fn((type: string, fn: EventListener) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      }),
      removeEventListener: vi.fn((type: string, fn: EventListener) => {
        listeners.get(type)?.delete(fn);
      }),
    });
  });

  afterEach(() => {
    mocks.unmountAll();
    vi.unstubAllGlobals();
  });

  it('attaches beforeunload only when dirty, sets returnValue, and detaches when clean or unmounted', () => {
    mocks.beginRender();
    useUnsavedChangesWarning(false);
    mocks.flushEffects();
    expect(listeners.get('beforeunload')?.size ?? 0).toBe(0);

    mocks.beginRender();
    useUnsavedChangesWarning(true);
    mocks.flushEffects();
    expect(listeners.get('beforeunload')?.size).toBe(1);

    const handler = Array.from(listeners.get('beforeunload')!)[0];
    const event = Object.assign(new Event('beforeunload', { cancelable: true }), {
      preventDefault: vi.fn(),
    });
    let returnValue: unknown;
    Object.defineProperty(event, 'returnValue', {
      configurable: true,
      get: () => returnValue,
      set: (value: unknown) => {
        returnValue = value;
      },
    });
    handler(event);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(returnValue).toBe('');

    // Becoming clean removes the listener immediately
    mocks.beginRender();
    useUnsavedChangesWarning(false);
    mocks.flushEffects();
    expect(listeners.get('beforeunload')?.size ?? 0).toBe(0);

    // Dirty again, then unmount removes the listener
    mocks.beginRender();
    useUnsavedChangesWarning(true);
    mocks.flushEffects();
    expect(listeners.get('beforeunload')?.size).toBe(1);
    mocks.unmountAll();
    expect(listeners.get('beforeunload')?.size ?? 0).toBe(0);
  });

  it('blocks internal SPA navigation via useBlocker when dirty and allows proceed/reset', () => {
    const proceedMock = vi.fn();
    const resetMock = vi.fn();
    let capturedPredicate:
      | ((args: {
          currentLocation: { pathname: string; search: string };
          nextLocation: { pathname: string; search: string };
        }) => boolean)
      | null = null;

    mocks.setBlockerImpl((predicate) => {
      capturedPredicate = predicate;
      return {
        state: 'blocked',
        proceed: proceedMock,
        reset: resetMock,
      };
    });

    mocks.beginRender();
    useUnsavedChangesBlocker(true);
    mocks.flushEffects();
    mocks.beginRender();
    const guard = useUnsavedChangesBlocker(true);
    expect(guard.isBlocked).toBe(true);
    expect(capturedPredicate).not.toBeNull();

    expect(
      capturedPredicate!({
        currentLocation: { pathname: '/list-a', search: '' },
        nextLocation: { pathname: '/list-b', search: '' },
      }),
    ).toBe(true);
    expect(
      capturedPredicate!({
        currentLocation: { pathname: '/list-a', search: '' },
        nextLocation: { pathname: '/list-a', search: '?view=calendar' },
      }),
    ).toBe(true);
    expect(
      capturedPredicate!({
        currentLocation: { pathname: '/list-a', search: '' },
        nextLocation: { pathname: '/list-a', search: '' },
      }),
    ).toBe(false);

    // Render UnsavedChangesModal with blocker controls
    const modalTree = UnsavedChangesModal({
      open: guard.isBlocked,
      onCancel: guard.reset,
      onDiscard: guard.proceed,
    });
    const cancelBtn = findFirst(
      modalTree,
      (n) => n.type === 'button' && collectText(n).includes('Cancel'),
    );
    const discardBtn = findFirst(
      modalTree,
      (n) => n.type === 'button' && collectText(n).includes('Discard'),
    );
    expect(cancelBtn).not.toBeNull();
    expect(discardBtn).not.toBeNull();

    invokeProp(cancelBtn, 'onClick');
    expect(resetMock).toHaveBeenCalledTimes(1);

    invokeProp(discardBtn, 'onClick');
    expect(proceedMock).toHaveBeenCalledTimes(1);
  });

  it('allows navigation when clean and safely no-ops outside a data router', () => {
    let capturedPredicate:
      | ((args: {
          currentLocation: { pathname: string; search: string };
          nextLocation: { pathname: string; search: string };
        }) => boolean)
      | null = null;
    mocks.setBlockerImpl((predicate) => {
      capturedPredicate = predicate;
      return { state: 'unblocked', proceed: vi.fn(), reset: vi.fn() };
    });

    mocks.setInDataRouter(true);
    mocks.beginRender();
    useUnsavedChangesBlocker(false);
    mocks.flushEffects();
    mocks.beginRender();
    const cleanGuard = useUnsavedChangesBlocker(false);
    expect(cleanGuard.isBlocked).toBe(false);
    expect(
      capturedPredicate!({
        currentLocation: { pathname: '/list-a', search: '' },
        nextLocation: { pathname: '/list-b', search: '' },
      }),
    ).toBe(false);

    mocks.setInDataRouter(false);
    mocks.beginRender();
    const fallbackGuard = useUnsavedChangesBlocker(true);
    expect(fallbackGuard.isBlocked).toBe(false);
    expect(() => fallbackGuard.proceed()).not.toThrow();
    expect(() => fallbackGuard.reset()).not.toThrow();
    mocks.setInDataRouter(true);
  });

  it('aggregates dirty state across multiple registered sources', () => {
    function Harness({ firstDirty, secondDirty }: { firstDirty: boolean; secondDirty: boolean }) {
      const providerEl = UnsavedChangesProvider({ children: null });
      useRegisterUnsavedChanges('edit-task-modal:t1', firstDirty);
      useRegisterUnsavedChanges('create-task-form', secondDirty);
      return providerEl;
    }

    const readHasUnsaved = (el: unknown): boolean | undefined =>
      isRecord(el) &&
      isRecord(el.props) &&
      isRecord(el.props.value) &&
      typeof el.props.value.hasUnsavedChanges === 'boolean'
        ? el.props.value.hasUnsavedChanges
        : undefined;

    mocks.beginRender();
    const initial = Harness({ firstDirty: false, secondDirty: false });
    mocks.flushEffects();
    expect(readHasUnsaved(initial)).toBe(false);

    mocks.beginRender();
    Harness({ firstDirty: true, secondDirty: false });
    mocks.flushEffects();

    mocks.beginRender();
    const afterAdd = Harness({ firstDirty: true, secondDirty: false });
    expect(readHasUnsaved(afterAdd)).toBe(true);

    // Registering a second source keeps it dirty when the first clears
    mocks.beginRender();
    Harness({ firstDirty: false, secondDirty: true });
    mocks.flushEffects();

    mocks.beginRender();
    Harness({ firstDirty: false, secondDirty: true });
    expect(useHasUnsavedChanges()).toBe(true);

    // Unmounting clears remaining sources
    mocks.unmountAll();
    mocks.beginRender();
    const afterUnmount = Harness({ firstDirty: false, secondDirty: false });
    expect(readHasUnsaved(afterUnmount)).toBe(false);
  });
});
