import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  type EffectEntry = {
    deps?: unknown[];
    cleanup?: () => void;
    fn: () => void | (() => void);
  };

  const refs: { current: unknown }[] = [];
  const effects: EffectEntry[] = [];
  let pendingEffects: number[] = [];
  let refIdx = 0;
  let effectIdx = 0;

  const isSameDeps = (a?: unknown[], b?: unknown[]) => {
    if (!a) return false;
    if (!b) return false;
    if (a.length !== b.length) return false;
    return a.every((item, i) => Object.is(item, b[i]));
  };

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

  return {
    react,
    AppState,
    resetHooks() {
      for (const eff of effects) eff?.cleanup?.();
      effects.length = 0;
      pendingEffects = [];
      refs.length = 0;
      refIdx = 0;
      effectIdx = 0;
    },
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
    unmount() {
      for (const eff of effects) eff?.cleanup?.();
      effects.length = 0;
      pendingEffects = [];
    },
  };
});

vi.mock('react', () => ({ ...mocks.react, default: mocks.react }));
vi.mock('react-native', () => ({ AppState: mocks.AppState }));

import {
  MODAL_OPEN_DEFER_MS,
  scheduleAfterAppActiveAndFrame,
  useDeferredModalRequest,
  type UseDeferredModalRequestOptions,
} from '../mobile/src/hooks/useDeferredModalOpen';

let rafQueue: Map<number, FrameRequestCallback>;
let nextRafId: number;

function flushRaf() {
  const callbacks = [...rafQueue.values()];
  rafQueue.clear();
  for (const cb of callbacks) cb(0);
}

function HookHarness(options: UseDeferredModalRequestOptions) {
  useDeferredModalRequest(options);
  return null;
}

function renderHook(options: UseDeferredModalRequestOptions) {
  mocks.beginRender();
  HookHarness(options);
  mocks.flushEffects();
}

describe('scheduleAfterAppActiveAndFrame', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.AppState.reset();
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
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('waits for rAF and defer delay when AppState is already active', () => {
    const callback = vi.fn();
    scheduleAfterAppActiveAndFrame(callback);

    expect(callback).not.toHaveBeenCalled();
    expect(rafQueue.size).toBe(1);

    flushRaf();
    expect(callback).not.toHaveBeenCalled();

    vi.advanceTimersByTime(MODAL_OPEN_DEFER_MS);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('waits for active AppState before scheduling rAF and timer, and cancels cleanly', () => {
    mocks.AppState.currentState = 'inactive';
    const callback = vi.fn();
    const cancel = scheduleAfterAppActiveAndFrame(callback);

    expect(mocks.AppState.listenerCount()).toBe(1);
    expect(rafQueue.size).toBe(0);

    mocks.AppState.emitChange('background');
    expect(mocks.AppState.listenerCount()).toBe(1);

    cancel();
    expect(mocks.AppState.listenerCount()).toBe(0);

    mocks.AppState.emitChange('active');
    flushRaf();
    vi.advanceTimersByTime(100);
    expect(callback).not.toHaveBeenCalled();
  });

  it('falls back to the timer when requestAnimationFrame is unavailable', () => {
    vi.stubGlobal('requestAnimationFrame', undefined);
    vi.stubGlobal('cancelAnimationFrame', undefined);
    const callback = vi.fn();

    scheduleAfterAppActiveAndFrame(callback);
    expect(callback).not.toHaveBeenCalled();

    vi.advanceTimersByTime(MODAL_OPEN_DEFER_MS);
    expect(callback).toHaveBeenCalledTimes(1);
  });
});

describe('useDeferredModalRequest', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.resetHooks();
    mocks.AppState.reset();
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
  });

  afterEach(() => {
    mocks.unmount();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('defers opening from background/inactive until AppState becomes active, rAF ticks, and timer settles', () => {
    mocks.AppState.currentState = 'background';
    const onOpen = vi.fn();
    const onHandled = vi.fn();

    renderHook({
      requestId: 1,
      onOpen,
      onHandled,
    });

    expect(mocks.AppState.listenerCount()).toBe(1);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onHandled).not.toHaveBeenCalled();

    mocks.AppState.emitChange('inactive');
    flushRaf();
    vi.advanceTimersByTime(100);
    expect(mocks.AppState.listenerCount()).toBe(1);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onHandled).not.toHaveBeenCalled();

    mocks.AppState.emitChange('active');
    expect(mocks.AppState.listenerCount()).toBe(0);
    expect(rafQueue.size).toBe(1);
    expect(onOpen).not.toHaveBeenCalled();

    flushRaf();
    expect(onOpen).not.toHaveBeenCalled();

    vi.advanceTimersByTime(MODAL_OPEN_DEFER_MS);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onHandled).toHaveBeenCalledTimes(1);
  });

  it('cancels pending AppState listener, rAF, and timer on unmount', () => {
    mocks.AppState.currentState = 'background';
    const onOpen = vi.fn();
    const onHandled = vi.fn();

    renderHook({
      requestId: 2,
      onOpen,
      onHandled,
    });

    expect(mocks.AppState.listenerCount()).toBe(1);
    mocks.unmount();
    expect(mocks.AppState.listenerCount()).toBe(0);

    mocks.AppState.emitChange('active');
    flushRaf();
    vi.advanceTimersByTime(100);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onHandled).not.toHaveBeenCalled();
  });

  it('cancels a stale pending request when superseded by a newer requestId or scopeKey change', () => {
    const opened: string[] = [];
    const onHandled = vi.fn();

    renderHook({
      requestId: 10,
      scopeKey: 'list-1',
      onOpen: () => opened.push('first'),
      onHandled,
    });

    // Advance past rAF into timer, then supersede with request 11.
    flushRaf();
    renderHook({
      requestId: 11,
      scopeKey: 'list-1',
      onOpen: () => opened.push('second'),
      onHandled,
    });

    vi.advanceTimersByTime(MODAL_OPEN_DEFER_MS);
    expect(opened).toEqual([]);
    expect(onHandled).not.toHaveBeenCalled();

    flushRaf();
    vi.advanceTimersByTime(MODAL_OPEN_DEFER_MS);
    expect(opened).toEqual(['second']);
    expect(onHandled).toHaveBeenCalledTimes(1);

    // Changing scopeKey (e.g. listId) cancels a pending request before it fires.
    renderHook({
      requestId: 12,
      scopeKey: 'list-1',
      onOpen: () => opened.push('stale-scope'),
      onHandled,
    });
    flushRaf();
    renderHook({
      requestId: undefined,
      scopeKey: 'list-2',
      onOpen: () => opened.push('never'),
      onHandled,
    });
    vi.advanceTimersByTime(100);
    expect(opened).toEqual(['second']);
    expect(onHandled).toHaveBeenCalledTimes(1);
  });

  it('waits until ready is true and skips opening non-editable/errored lists while still calling onHandled', () => {
    const onOpen = vi.fn();
    const onHandled = vi.fn();

    // Not ready yet: neither opens nor handles.
    renderHook({
      requestId: 20,
      ready: false,
      canOpen: false,
      scopeKey: 'list-readonly',
      onOpen,
      onHandled,
    });
    flushRaf();
    vi.advanceTimersByTime(100);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onHandled).not.toHaveBeenCalled();

    // Ready but non-editable / errored: skips opening and invokes onHandled once.
    renderHook({
      requestId: 20,
      ready: true,
      canOpen: false,
      scopeKey: 'list-readonly',
      onOpen,
      onHandled,
    });
    expect(onOpen).not.toHaveBeenCalled();
    expect(onHandled).toHaveBeenCalledTimes(1);

    // Re-rendering with the same handled requestId does not re-fire onHandled.
    renderHook({
      requestId: 20,
      ready: true,
      canOpen: false,
      scopeKey: 'list-readonly',
      onOpen,
      onHandled,
    });
    expect(onHandled).toHaveBeenCalledTimes(1);
  });

  it('skips opening if canOpen flips false while waiting for active frame and still calls onHandled', () => {
    const onOpen = vi.fn();
    const onHandled = vi.fn();

    renderHook({
      requestId: 30,
      ready: true,
      canOpen: true,
      scopeKey: 'list-1',
      onOpen,
      onHandled,
    });
    flushRaf();

    renderHook({
      requestId: 30,
      ready: true,
      canOpen: false,
      scopeKey: 'list-1',
      onOpen,
      onHandled,
    });
    vi.advanceTimersByTime(100);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onHandled).toHaveBeenCalledTimes(1);
  });

  it('ignores null, undefined, and 0 request IDs', () => {
    const onOpen = vi.fn();
    const onHandled = vi.fn();

    for (const requestId of [null, undefined, 0]) {
      renderHook({ requestId, onOpen, onHandled });
    }
    flushRaf();
    vi.advanceTimersByTime(100);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onHandled).not.toHaveBeenCalled();
  });
});
