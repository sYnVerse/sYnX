import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collectText, findFirst } from "./helpers/jsxTree";

type EffectEntry = {
  deps?: unknown[];
  create: () => void | (() => void);
  cleanup?: void | (() => void);
};

const mocks = vi.hoisted(() => {
  let hookStates: unknown[] = [];
  let hookIndex = 0;
  let effects: EffectEntry[] = [];
  let contexts = new Map<symbol, unknown>();

  const resetHooks = () => {
    for (const e of effects) {
      if (e && typeof e.cleanup === "function") e.cleanup();
    }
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
      if (typeof e.cleanup === "function") e.cleanup();
      e.cleanup = e.create();
    }
  };

  const unmountAll = () => {
    for (const e of effects) {
      if (e && typeof e.cleanup === "function") {
        e.cleanup();
        e.cleanup = undefined;
      }
    }
  };

  const depsChanged = (prev?: unknown[], next?: unknown[]) => {
    if (!prev || !next) return true;
    if (prev.length !== next.length) return true;
    for (let i = 0; i < prev.length; i++) {
      if (!Object.is(prev[i], next[i])) return true;
    }
    return false;
  };

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => {
    if (
      type &&
      typeof type === "object" &&
      "_isProvider" in type &&
      "_id" in type &&
      typeof type._id === "symbol"
    ) {
      contexts.set(type._id, props?.value);
    }
    return {
      type,
      props: props ?? {},
      key: key ?? null,
    };
  };

  const react: Record<string, unknown> = {
    jsx,
    jsxs: jsx,
    jsxDEV: jsx,
    Fragment: Symbol.for("react.fragment"),
    createElement: (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => {
      if (typeof type === "symbol") {
        return { type, props: { ...(props ?? {}), children }, key: null };
      }
      if (
        type &&
        typeof type === "object" &&
        "_isProvider" in type &&
        "_id" in type &&
        typeof type._id === "symbol"
      ) {
        contexts.set(type._id, props?.value);
        return { type, props: { ...(props ?? {}), children }, key: null };
      }
      return { type, props: { ...(props ?? {}), children }, key: null };
    },
    createContext: (defaultValue: unknown) => {
      const id = Symbol("ctx");
      const ctx = {
        _id: id,
        _default: defaultValue,
        Provider: { _id: id, _isProvider: true },
      };
      return ctx;
    },
    useContext: (ctx: { _id: symbol; _default: unknown }) => {
      return contexts.has(ctx._id) ? contexts.get(ctx._id) : ctx._default;
    },
    useState: <T>(initial: T | (() => T)) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = typeof initial === "function" ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        hookStates[idx] =
          typeof next === "function" ? (next as (prev: T) => T)(hookStates[idx] as T) : next;
      };
      return [hookStates[idx] as T, setState] as const;
    },
    useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
    useMemo: <T>(fn: () => T) => fn(),
    useRef: <T>(initial: T) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = { current: initial };
      }
      return hookStates[idx] as { current: T };
    },
    useEffect: (create: () => void | (() => void), deps?: unknown[]) => {
      const idx = hookIndex++;
      const existing = effects[idx];
      if (!existing || depsChanged(existing.deps, deps)) {
        if (existing && typeof existing.cleanup === "function") {
          existing.cleanup();
        }
        const entry: EffectEntry = { deps, create };
        effects[idx] = entry;
      }
    },
  };

  let blockerImpl: (fn: (args: { currentLocation: { pathname: string; search: string }; nextLocation: { pathname: string; search: string } }) => boolean) => unknown = () => ({
    state: "unblocked",
    proceed: vi.fn(),
    reset: vi.fn(),
  });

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
  };
});

vi.mock("react", () => mocks.react);
vi.mock("react/jsx-runtime", () => mocks.react);
vi.mock("react/jsx-dev-runtime", () => mocks.react);
vi.mock("react-router", () => ({
  useBlocker: (fn: Parameters<ReturnType<typeof mocks.getBlockerImpl>>[0]) =>
    mocks.getBlockerImpl()(fn),
}));

import {
  UnsavedChangesProvider,
  useHasUnsavedChanges,
  useRegisterUnsavedChanges,
  useUnsavedChangesBlocker,
  useUnsavedChangesWarning,
} from "../web/app/hooks/useUnsavedChangesGuard";
import { UnsavedChangesModal } from "../web/app/components/UnsavedChangesModal";

describe("useUnsavedChangesGuard", () => {
  let listeners: Map<string, Set<EventListener>>;

  beforeEach(() => {
    mocks.resetHooks();
    listeners = new Map();
    vi.stubGlobal("window", {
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

  it("attaches beforeunload only when dirty, sets returnValue, and detaches when clean or unmounted", () => {
    mocks.beginRender();
    useUnsavedChangesWarning(false);
    mocks.flushEffects();
    expect(listeners.get("beforeunload")?.size ?? 0).toBe(0);

    mocks.beginRender();
    useUnsavedChangesWarning(true);
    mocks.flushEffects();
    expect(listeners.get("beforeunload")?.size).toBe(1);

    const handler = Array.from(listeners.get("beforeunload")!)[0];
    const event = {
      preventDefault: vi.fn(),
      returnValue: undefined as unknown,
    };
    handler(event as unknown as Event);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(event.returnValue).toBe("");

    // Becoming clean removes the listener immediately
    mocks.beginRender();
    useUnsavedChangesWarning(false);
    mocks.flushEffects();
    expect(listeners.get("beforeunload")?.size ?? 0).toBe(0);

    // Dirty again, then unmount removes the listener
    mocks.beginRender();
    useUnsavedChangesWarning(true);
    mocks.flushEffects();
    expect(listeners.get("beforeunload")?.size).toBe(1);
    mocks.unmountAll();
    expect(listeners.get("beforeunload")?.size ?? 0).toBe(0);
  });

  it("blocks internal SPA navigation via useBlocker when dirty and allows proceed/reset", () => {
    const proceedMock = vi.fn();
    const resetMock = vi.fn();
    let capturedPredicate: ((args: {
      currentLocation: { pathname: string; search: string };
      nextLocation: { pathname: string; search: string };
    }) => boolean) | null = null;

    mocks.setBlockerImpl((predicate) => {
      capturedPredicate = predicate;
      return {
        state: "blocked",
        proceed: proceedMock,
        reset: resetMock,
      };
    });

    mocks.beginRender();
    const guard = useUnsavedChangesBlocker(true);
    expect(guard.isBlocked).toBe(true);
    expect(capturedPredicate).not.toBeNull();

    expect(
      capturedPredicate!({
        currentLocation: { pathname: "/list-a", search: "" },
        nextLocation: { pathname: "/list-b", search: "" },
      })
    ).toBe(true);
    expect(
      capturedPredicate!({
        currentLocation: { pathname: "/list-a", search: "" },
        nextLocation: { pathname: "/list-a", search: "?view=calendar" },
      })
    ).toBe(true);
    expect(
      capturedPredicate!({
        currentLocation: { pathname: "/list-a", search: "" },
        nextLocation: { pathname: "/list-a", search: "" },
      })
    ).toBe(false);

    // Render UnsavedChangesModal with blocker controls
    const modalTree = UnsavedChangesModal({
      open: guard.isBlocked,
      onCancel: guard.reset,
      onDiscard: guard.proceed,
    });
    const cancelBtn = findFirst(
      modalTree,
      (n) => n.type === "button" && collectText(n).includes("Cancel")
    );
    const discardBtn = findFirst(
      modalTree,
      (n) => n.type === "button" && collectText(n).includes("Discard")
    );
    expect(cancelBtn).not.toBeNull();
    expect(discardBtn).not.toBeNull();

    (cancelBtn!.props.onClick as () => void)();
    expect(resetMock).toHaveBeenCalledTimes(1);

    (discardBtn!.props.onClick as () => void)();
    expect(proceedMock).toHaveBeenCalledTimes(1);
  });

  it("allows navigation when clean and safely no-ops outside a data router", () => {
    let capturedPredicate: ((args: {
      currentLocation: { pathname: string; search: string };
      nextLocation: { pathname: string; search: string };
    }) => boolean) | null = null;
    mocks.setBlockerImpl((predicate) => {
      capturedPredicate = predicate;
      return { state: "unblocked", proceed: vi.fn(), reset: vi.fn() };
    });

    mocks.beginRender();
    const cleanGuard = useUnsavedChangesBlocker(false);
    expect(cleanGuard.isBlocked).toBe(false);
    expect(
      capturedPredicate!({
        currentLocation: { pathname: "/list-a", search: "" },
        nextLocation: { pathname: "/list-b", search: "" },
      })
    ).toBe(false);

    mocks.setBlockerImpl(() => {
      throw new Error("useBlocker must be used within a data router");
    });
    mocks.beginRender();
    const fallbackGuard = useUnsavedChangesBlocker(true);
    expect(fallbackGuard.isBlocked).toBe(false);
    expect(() => fallbackGuard.proceed()).not.toThrow();
    expect(() => fallbackGuard.reset()).not.toThrow();
  });

  it("aggregates dirty state across multiple registered sources", () => {
    function Harness({
      firstDirty,
      secondDirty,
    }: {
      firstDirty: boolean;
      secondDirty: boolean;
    }) {
      const providerEl = UnsavedChangesProvider({ children: null });
      useRegisterUnsavedChanges("edit-task-modal:t1", firstDirty);
      useRegisterUnsavedChanges("create-task-form", secondDirty);
      return providerEl;
    }

    mocks.beginRender();
    const initial = Harness({ firstDirty: false, secondDirty: false });
    mocks.flushEffects();
    expect((initial.props.value as { hasUnsavedChanges: boolean }).hasUnsavedChanges).toBe(false);

    mocks.beginRender();
    Harness({ firstDirty: true, secondDirty: false });
    mocks.flushEffects();

    mocks.beginRender();
    const afterAdd = Harness({ firstDirty: true, secondDirty: false });
    expect((afterAdd.props.value as { hasUnsavedChanges: boolean }).hasUnsavedChanges).toBe(true);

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
    expect((afterUnmount.props.value as { hasUnsavedChanges: boolean }).hasUnsavedChanges).toBe(
      false
    );
  });
});
