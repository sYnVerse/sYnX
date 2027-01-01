import { vi } from 'vitest';

type EffectEntry = {
  deps?: unknown[];
  cleanup?: () => void;
  fn: () => void | (() => void);
};

function isSameDeps(a?: unknown[], b?: unknown[]): boolean {
  if (!a) return false;
  if (!b) return false;
  if (a.length !== b.length) return false;
  return a.every((item, i) => Object.is(item, b[i]));
}

/**
 * Shared React hook + AppState + rAF harness for deferred modal hook unit tests.
 * Imports only from `vitest` so both root `tsconfig.json` and
 * `test/tsconfig.mobile.json` typecheck cleanly.
 */
export function createDeferredModalHarness() {
  const refs: { current: unknown }[] = [];
  const effects: EffectEntry[] = [];
  let pendingEffects: number[] = [];
  let refIdx = 0;
  let effectIdx = 0;

  let rafQueue = new Map<number, FrameRequestCallback>();
  let nextRafId = 1;

  const appStateListeners = new Set<(state: string) => void>();
  const AppState = {
    currentState: 'active' as string,
    addEventListener: vi.fn((_event: string, listener: (state: string) => void) => {
      appStateListeners.add(listener);
      return {
        remove: vi.fn(() => {
          appStateListeners.delete(listener);
        }),
      };
    }),
    emitChange(nextState: string) {
      AppState.currentState = nextState;
      for (const listener of [...appStateListeners]) {
        listener(nextState);
      }
    },
    listenerCount() {
      return appStateListeners.size;
    },
    reset() {
      AppState.currentState = 'active';
      appStateListeners.clear();
      AppState.addEventListener.mockClear();
    },
  };

  const react = {
    useRef: (initial: unknown) => {
      const idx = refIdx++;
      if (!(idx in refs)) {
        refs[idx] = { current: initial };
      }
      return refs[idx];
    },
    useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
      const idx = effectIdx++;
      const prev = effects[idx];
      if (!prev || !isSameDeps(prev.deps, deps)) {
        effects[idx] = { deps, cleanup: prev?.cleanup, fn };
        pendingEffects.push(idx);
      }
    },
  };

  const resetHooks = () => {
    for (const eff of effects) eff?.cleanup?.();
    effects.length = 0;
    pendingEffects = [];
    refs.length = 0;
    refIdx = 0;
    effectIdx = 0;
  };

  const unmount = () => {
    for (const eff of effects) eff?.cleanup?.();
    effects.length = 0;
    pendingEffects = [];
  };

  return {
    react,
    AppState,
    resetHooks,
    beginRender() {
      refIdx = 0;
      effectIdx = 0;
    },
    flushEffects() {
      const batch = pendingEffects.splice(0);
      for (const idx of batch) {
        const eff = effects[idx];
        if (!eff) continue;
        eff.cleanup?.();
        eff.cleanup = eff.fn() || undefined;
      }
    },
    unmount,
    setupTest() {
      vi.useFakeTimers();
      resetHooks();
      AppState.reset();
      rafQueue = new Map();
      nextRafId = 1;
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        const id = nextRafId++;
        rafQueue.set(id, cb);
        return id;
      });
      vi.stubGlobal('cancelAnimationFrame', (id: number) => {
        rafQueue.delete(id);
      });
    },
    teardownTest() {
      unmount();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    },
    rafSize() {
      return rafQueue.size;
    },
    flushRaf() {
      const callbacks = [...rafQueue.values()];
      rafQueue.clear();
      for (const cb of callbacks) cb(0);
    },
  };
}
