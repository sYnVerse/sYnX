import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { collectText, findFirst } from './helpers/jsxTree';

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
  let hookStates: any[] = [];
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
      'isProvider' in type &&
      'id' in type &&
      typeof type.id === 'symbol'
    ) {
      contexts.set(type.id, props?.value);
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
    return { id, defaultValue, Provider: { id, isProvider: true } };
  };

  const useState = <T>(initial: T | (() => T)) => {
    const idx = hookIndex++;
    if (!(idx in hookStates)) {
      const isInitFn = (value: T | (() => T)): value is () => T => typeof value === 'function';
      hookStates[idx] = isInitFn(initial) ? initial() : initial;
    }
    const setState = (next: T | ((prev: T) => T)) => {
      const isUpdater = (value: T | ((prev: T) => T)): value is (prev: T) => T =>
        typeof value === 'function';
      hookStates[idx] = isUpdater(next) ? next(hookStates[idx]) : next;
    };
    return [hookStates[idx], setState] as const;
  };

  const useRef = <T>(initial: T): { current: T } => {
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

  const dataRouterCtx = createContext(null);
  const dataRouterStateCtx = createContext(null);
  let activeRouterCtx: unknown = null;
  let activeRouterState: unknown = null;

  const react: Record<string, unknown> = {
    jsx,
    jsxs: jsx,
    jsxDEV: jsx,
    Fragment: Symbol.for('react.fragment'),
    createElement,
    createContext,
    useContext: (ctx: { id: symbol; defaultValue: unknown }) => {
      if (ctx.id === dataRouterCtx.id) return activeRouterCtx;
      if (ctx.id === dataRouterStateCtx.id) return activeRouterState;
      return contexts.has(ctx.id) ? contexts.get(ctx.id) : ctx.defaultValue;
    },
    useState,
    useCallback: <T extends (...args: unknown[]) => unknown>(fn: T, deps?: unknown[]): T => {
      const idx = hookIndex++;
      const prev = hookStates[idx];
      if (prev && !depsChanged(prev.deps, deps)) {
        return prev.fn;
      }
      hookStates[idx] = { fn, deps };
      return fn;
    },
    useMemo: <T>(fn: () => T) => fn(),
    useRef,
    useEffect,
  };

  const setRouterMocks = (routerCtx: unknown, routerState: unknown) => {
    activeRouterCtx = routerCtx;
    activeRouterState = routerState;
  };

  return {
    react,
    resetHooks,
    beginRender,
    flushEffects,
    unmountAll,
    dataRouterCtx,
    dataRouterStateCtx,
    setRouterMocks,
  };
});

vi.mock('react', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.react);
vi.mock('react/jsx-dev-runtime', () => mocks.react);
vi.mock('react-router', () => ({
  UNSAFE_DataRouterContext: mocks.dataRouterCtx,
  UNSAFE_DataRouterStateContext: mocks.dataRouterStateCtx,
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
    const event = {
      preventDefault: vi.fn(),
      returnValue: undefined as unknown,
    };
    Reflect.apply(handler, undefined, [event]);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(event.returnValue).toBe('');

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
    let capturedPredicate: BlockerPredicate | null = null;
    const blockers = new Map<string, { state: string; proceed: () => void; reset: () => void }>();
    const router = {
      getBlocker: vi.fn((key: string, fn: BlockerPredicate) => {
        capturedPredicate = fn;
        blockers.set(key, { state: 'blocked', proceed: proceedMock, reset: resetMock });
      }),
      deleteBlocker: vi.fn((key: string) => {
        blockers.delete(key);
      }),
    };
    mocks.setRouterMocks({ router, basename: '/' }, { blockers });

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

    const cancelClick = cancelBtn?.props.onClick;
    expect(typeof cancelClick).toBe('function');
    if (typeof cancelClick === 'function') {
      cancelClick();
    }
    expect(resetMock).toHaveBeenCalledTimes(1);

    const discardClick = discardBtn?.props.onClick;
    expect(typeof discardClick).toBe('function');
    if (typeof discardClick === 'function') {
      discardClick();
    }
    expect(proceedMock).toHaveBeenCalledTimes(1);
  });

  it('allows navigation when clean and safely no-ops outside a data router', () => {
    let capturedPredicate: BlockerPredicate | null = null;
    const blockers = new Map<string, { state: string; proceed: () => void; reset: () => void }>();
    const router = {
      getBlocker: vi.fn((key: string, fn: BlockerPredicate) => {
        capturedPredicate = fn;
        blockers.set(key, { state: 'unblocked', proceed: vi.fn(), reset: vi.fn() });
      }),
      deleteBlocker: vi.fn((key: string) => {
        blockers.delete(key);
      }),
    };
    mocks.setRouterMocks({ router, basename: '/' }, { blockers });

    mocks.beginRender();
    const cleanGuard = useUnsavedChangesBlocker(false);
    mocks.flushEffects();
    expect(cleanGuard.isBlocked).toBe(false);
    expect(
      capturedPredicate!({
        currentLocation: { pathname: '/list-a', search: '' },
        nextLocation: { pathname: '/list-b', search: '' },
      }),
    ).toBe(false);

    mocks.setRouterMocks(null, null);
    mocks.beginRender();
    const fallbackGuard = useUnsavedChangesBlocker(true);
    mocks.flushEffects();
    expect(fallbackGuard.isBlocked).toBe(false);
    expect(() => fallbackGuard.proceed()).not.toThrow();
    expect(() => fallbackGuard.reset()).not.toThrow();
  });

  it('aggregates dirty state across multiple registered sources', () => {
    function Harness({ firstDirty, secondDirty }: { firstDirty: boolean; secondDirty: boolean }) {
      const providerEl = UnsavedChangesProvider({ children: null });
      useRegisterUnsavedChanges('edit-task-modal:t1', firstDirty);
      useRegisterUnsavedChanges('create-task-form', secondDirty);
      return providerEl;
    }

    const readHasUnsaved = (value: unknown) =>
      value && typeof value === 'object' && 'hasUnsavedChanges' in value
        ? value.hasUnsavedChanges
        : undefined;

    mocks.beginRender();
    const initial = Harness({ firstDirty: false, secondDirty: false });
    mocks.flushEffects();
    expect(readHasUnsaved(initial.props.value)).toBe(false);

    mocks.beginRender();
    Harness({ firstDirty: true, secondDirty: false });
    mocks.flushEffects();

    mocks.beginRender();
    const afterAdd = Harness({ firstDirty: true, secondDirty: false });
    expect(readHasUnsaved(afterAdd.props.value)).toBe(true);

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
    expect(readHasUnsaved(afterUnmount.props.value)).toBe(false);
  });
});
