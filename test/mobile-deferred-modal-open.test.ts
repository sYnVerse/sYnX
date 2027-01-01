import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = await vi.hoisted(async () => {
  const { createDeferredModalHarness } = await import('./helpers/deferredModalHarness');
  return createDeferredModalHarness();
});

vi.mock('react', () => ({ ...mocks.react, default: mocks.react }));
vi.mock('react-native', () => ({ AppState: mocks.AppState }));

import {
  MODAL_OPEN_DEFER_MS,
  scheduleAfterAppActiveAndFrame,
  useDeferredModalRequest,
  type UseDeferredModalRequestOptions,
} from '../mobile/src/hooks/useDeferredModalOpen';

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
  beforeEach(() => mocks.setupTest());
  afterEach(() => mocks.teardownTest());

  it('waits for rAF and defer delay when AppState is already active', () => {
    const callback = vi.fn();
    scheduleAfterAppActiveAndFrame(callback);

    expect(callback).not.toHaveBeenCalled();
    expect(mocks.rafSize()).toBe(1);

    mocks.flushRaf();
    expect(callback).not.toHaveBeenCalled();

    vi.advanceTimersByTime(MODAL_OPEN_DEFER_MS);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('waits for active AppState before scheduling rAF and timer, and cancels cleanly', () => {
    mocks.AppState.currentState = 'inactive';
    const callback = vi.fn();
    const cancel = scheduleAfterAppActiveAndFrame(callback);

    expect(mocks.AppState.listenerCount()).toBe(1);
    expect(mocks.rafSize()).toBe(0);

    mocks.AppState.emitChange('background');
    expect(mocks.AppState.listenerCount()).toBe(1);

    cancel();
    expect(mocks.AppState.listenerCount()).toBe(0);

    mocks.AppState.emitChange('active');
    mocks.flushRaf();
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
  beforeEach(() => mocks.setupTest());
  afterEach(() => mocks.teardownTest());

  it('defers opening from background/inactive until AppState becomes active, rAF ticks, and timer settles', () => {
    mocks.AppState.currentState = 'background';
    const onOpen = vi.fn();
    const onHandled = vi.fn();

    renderHook({ requestId: 1, onOpen, onHandled });

    expect(mocks.AppState.listenerCount()).toBe(1);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onHandled).not.toHaveBeenCalled();

    mocks.AppState.emitChange('inactive');
    mocks.flushRaf();
    vi.advanceTimersByTime(100);
    expect(mocks.AppState.listenerCount()).toBe(1);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onHandled).not.toHaveBeenCalled();

    mocks.AppState.emitChange('active');
    expect(mocks.AppState.listenerCount()).toBe(0);
    expect(mocks.rafSize()).toBe(1);
    expect(onOpen).not.toHaveBeenCalled();

    mocks.flushRaf();
    expect(onOpen).not.toHaveBeenCalled();

    vi.advanceTimersByTime(MODAL_OPEN_DEFER_MS);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onHandled).toHaveBeenCalledTimes(1);
  });

  it('cancels pending AppState listener, rAF, and timer on unmount', () => {
    mocks.AppState.currentState = 'background';
    const onOpen = vi.fn();
    const onHandled = vi.fn();

    renderHook({ requestId: 2, onOpen, onHandled });

    expect(mocks.AppState.listenerCount()).toBe(1);
    mocks.unmount();
    expect(mocks.AppState.listenerCount()).toBe(0);

    mocks.AppState.emitChange('active');
    mocks.flushRaf();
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

    mocks.flushRaf();
    renderHook({
      requestId: 11,
      scopeKey: 'list-1',
      onOpen: () => opened.push('second'),
      onHandled,
    });

    vi.advanceTimersByTime(MODAL_OPEN_DEFER_MS);
    expect(opened).toEqual([]);
    expect(onHandled).not.toHaveBeenCalled();

    mocks.flushRaf();
    vi.advanceTimersByTime(MODAL_OPEN_DEFER_MS);
    expect(opened).toEqual(['second']);
    expect(onHandled).toHaveBeenCalledTimes(1);

    renderHook({
      requestId: 12,
      scopeKey: 'list-1',
      onOpen: () => opened.push('stale-scope'),
      onHandled,
    });
    mocks.flushRaf();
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

    renderHook({
      requestId: 20,
      ready: false,
      canOpen: false,
      scopeKey: 'list-readonly',
      onOpen,
      onHandled,
    });
    mocks.flushRaf();
    vi.advanceTimersByTime(100);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onHandled).not.toHaveBeenCalled();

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
    mocks.flushRaf();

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
    mocks.flushRaf();
    vi.advanceTimersByTime(100);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onHandled).not.toHaveBeenCalled();
  });
});
