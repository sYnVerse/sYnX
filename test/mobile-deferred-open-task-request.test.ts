import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TodoItem } from '../shared';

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
  OPEN_TASK_MODAL_DEFER_MS,
  useDeferredOpenTaskRequest,
  type UseDeferredOpenTaskRequestOptions,
} from '../mobile/src/hooks/useDeferredOpenTaskRequest';

function makeTask(id: string, text = `Task ${id}`): TodoItem {
  return {
    id,
    listId: 'list-1',
    text,
    completed: false,
    createdAt: 1_700_000_000_000,
    priority: 'none',
    reminderSent: false,
    recurrence: 'none',
  };
}

let rafQueue: Map<number, FrameRequestCallback>;
let nextRafId: number;

function flushRaf() {
  const callbacks = [...rafQueue.values()];
  rafQueue.clear();
  for (const cb of callbacks) cb(0);
}

function HookHarness(options: UseDeferredOpenTaskRequestOptions) {
  useDeferredOpenTaskRequest(options);
  return null;
}

function renderHook(options: UseDeferredOpenTaskRequestOptions) {
  mocks.beginRender();
  HookHarness(options);
  mocks.flushEffects();
}

describe('useDeferredOpenTaskRequest', () => {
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

  it('does not open synchronously during render or before frame + defer timer settle', () => {
    const task = makeTask('t-1');
    const onOpenTask = vi.fn();
    const onHandled = vi.fn();

    renderHook({
      listId: 'list-1',
      openTaskRequest: { id: 1, taskId: task.id },
      ready: true,
      canOpen: true,
      resolveTask: (id) => (id === task.id ? task : undefined),
      onOpenTask,
      onHandled,
    });

    // Not opened synchronously during render or immediately after effect commit.
    expect(onOpenTask).not.toHaveBeenCalled();
    expect(onHandled).not.toHaveBeenCalled();
    expect(rafQueue.size).toBe(1);

    // Still not opened right after animation frame; waits for short post-frame timer.
    flushRaf();
    expect(onOpenTask).not.toHaveBeenCalled();
    expect(onHandled).not.toHaveBeenCalled();

    // Opens and marks handled once timer settles.
    vi.advanceTimersByTime(OPEN_TASK_MODAL_DEFER_MS);
    expect(onOpenTask).toHaveBeenCalledTimes(1);
    expect(onOpenTask).toHaveBeenCalledWith(task);
    expect(onHandled).toHaveBeenCalledTimes(1);
  });

  it('waits until AppState becomes active before scheduling and opening the task modal', () => {
    mocks.AppState.currentState = 'background';
    const task = makeTask('t-2');
    const onOpenTask = vi.fn();
    const onHandled = vi.fn();

    renderHook({
      listId: 'list-1',
      openTaskRequest: { id: 2, taskId: task.id },
      ready: true,
      canOpen: true,
      resolveTask: (id) => (id === task.id ? task : undefined),
      onOpenTask,
      onHandled,
    });

    expect(mocks.AppState.listenerCount()).toBe(1);
    flushRaf();
    vi.advanceTimersByTime(100);
    expect(onOpenTask).not.toHaveBeenCalled();
    expect(onHandled).not.toHaveBeenCalled();

    // Inactive does not trigger open yet.
    mocks.AppState.emitChange('inactive');
    expect(mocks.AppState.listenerCount()).toBe(1);
    expect(rafQueue.size).toBe(0);

    // Becoming active detaches listener and schedules post-frame open.
    mocks.AppState.emitChange('active');
    expect(mocks.AppState.listenerCount()).toBe(0);
    expect(onOpenTask).not.toHaveBeenCalled();

    flushRaf();
    vi.advanceTimersByTime(OPEN_TASK_MODAL_DEFER_MS);
    expect(onOpenTask).toHaveBeenCalledTimes(1);
    expect(onOpenTask).toHaveBeenCalledWith(task);
    expect(onHandled).toHaveBeenCalledTimes(1);
  });

  it('cancels pending frame, timer, and AppState listener on unmount', () => {
    mocks.AppState.currentState = 'background';
    const task = makeTask('t-3');
    const onOpenTask = vi.fn();
    const onHandled = vi.fn();

    renderHook({
      listId: 'list-1',
      openTaskRequest: { id: 3, taskId: task.id },
      ready: true,
      canOpen: true,
      resolveTask: (id) => (id === task.id ? task : undefined),
      onOpenTask,
      onHandled,
    });

    expect(mocks.AppState.listenerCount()).toBe(1);
    mocks.unmount();
    expect(mocks.AppState.listenerCount()).toBe(0);

    mocks.AppState.emitChange('active');
    flushRaf();
    vi.advanceTimersByTime(100);
    expect(onOpenTask).not.toHaveBeenCalled();
    expect(onHandled).not.toHaveBeenCalled();
  });

  it('cancels a stale pending request when superseded by a newer openTaskRequest or listId change', () => {
    const taskA = makeTask('t-a');
    const taskB = makeTask('t-b');
    const onOpenTask = vi.fn();
    const onHandled = vi.fn();

    renderHook({
      listId: 'list-1',
      openTaskRequest: { id: 10, taskId: taskA.id },
      ready: true,
      canOpen: true,
      resolveTask: (id) => (id === taskA.id ? taskA : id === taskB.id ? taskB : undefined),
      onOpenTask,
      onHandled,
    });

    // Advance past rAF into timer, then supersede with request 11.
    flushRaf();
    renderHook({
      listId: 'list-1',
      openTaskRequest: { id: 11, taskId: taskB.id },
      ready: true,
      canOpen: true,
      resolveTask: (id) => (id === taskA.id ? taskA : id === taskB.id ? taskB : undefined),
      onOpenTask,
      onHandled,
    });

    vi.advanceTimersByTime(OPEN_TASK_MODAL_DEFER_MS);
    expect(onOpenTask).not.toHaveBeenCalled();

    flushRaf();
    vi.advanceTimersByTime(OPEN_TASK_MODAL_DEFER_MS);
    expect(onOpenTask).toHaveBeenCalledTimes(1);
    expect(onOpenTask).toHaveBeenCalledWith(taskB);
    expect(onHandled).toHaveBeenCalledTimes(1);

    // Changing listId cancels a pending request before it fires.
    const taskC = makeTask('t-c');
    renderHook({
      listId: 'list-1',
      openTaskRequest: { id: 12, taskId: taskC.id },
      ready: true,
      canOpen: true,
      resolveTask: (id) => (id === taskC.id ? taskC : undefined),
      onOpenTask,
      onHandled,
    });
    flushRaf();
    renderHook({
      listId: 'list-2',
      openTaskRequest: undefined,
      ready: true,
      canOpen: true,
      resolveTask: () => undefined,
      onOpenTask,
      onHandled,
    });
    vi.advanceTimersByTime(100);
    expect(onOpenTask).toHaveBeenCalledTimes(1);
    expect(onHandled).toHaveBeenCalledTimes(1);
  });

  it('ignores complete requests and marks missing or uneditable tasks handled without opening', () => {
    const task = makeTask('t-complete');
    const onOpenTask = vi.fn();
    const onHandled = vi.fn();

    renderHook({
      listId: 'list-1',
      openTaskRequest: { id: 20, taskId: task.id, complete: true },
      ready: true,
      canOpen: true,
      resolveTask: () => task,
      onOpenTask,
      onHandled,
    });
    flushRaf();
    vi.advanceTimersByTime(100);
    expect(onOpenTask).not.toHaveBeenCalled();
    expect(onHandled).not.toHaveBeenCalled();

    renderHook({
      listId: 'list-1',
      openTaskRequest: { id: 21, taskId: 'missing' },
      ready: true,
      canOpen: true,
      resolveTask: () => undefined,
      onOpenTask,
      onHandled,
    });
    expect(onOpenTask).not.toHaveBeenCalled();
    expect(onHandled).toHaveBeenCalledTimes(1);

    renderHook({
      listId: 'list-1',
      openTaskRequest: { id: 22, taskId: task.id },
      ready: true,
      canOpen: false,
      resolveTask: () => task,
      onOpenTask,
      onHandled,
    });
    expect(onOpenTask).not.toHaveBeenCalled();
    expect(onHandled).toHaveBeenCalledTimes(2);
  });
});
