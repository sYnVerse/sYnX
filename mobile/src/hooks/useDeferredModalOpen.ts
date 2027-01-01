import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

export const MODAL_OPEN_DEFER_MS = 16;

function scheduleAfterFrame(
  callback: () => void,
  registerCancel: (cancel: () => void) => void,
  deferMs: number,
): void {
  let cancelled = false;
  let rafId: number | null = null;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const startTimer = () => {
    if (cancelled) return;
    timerId = setTimeout(() => {
      timerId = null;
      if (!cancelled) callback();
    }, deferMs);
  };

  registerCancel(() => {
    cancelled = true;
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  });

  if (typeof requestAnimationFrame === 'function') {
    rafId = requestAnimationFrame(() => {
      rafId = null;
      startTimer();
    });
    return;
  }
  startTimer();
}

function runWhenAppActive(onActive: () => void): () => void {
  if (AppState.currentState === 'active') {
    onActive();
    return () => {};
  }

  let settled = false;
  const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
    if (settled) return;
    if (nextState !== 'active') return;
    settled = true;
    sub.remove();
    onActive();
  });

  return () => {
    if (!settled) {
      settled = true;
      sub.remove();
    }
  };
}

/**
 * Runs `callback` after the app reaches `active`, one animation frame has
 * ticked, and a short post-frame delay (`deferMs`) has elapsed so Android
 * Fabric modals do not open during Activity resume or tab-switch transitions.
 *
 * Returns a cleanup function that cancels any pending AppState listener,
 * animation frame, or timeout and prevents `callback` from firing.
 */
export function scheduleAfterAppActiveAndFrame(
  callback: () => void,
  deferMs: number = MODAL_OPEN_DEFER_MS,
): () => void {
  let cancelled = false;
  let cancelScheduled = () => {};

  const cancelWait = runWhenAppActive(() => {
    if (cancelled) return;
    scheduleAfterFrame(
      () => {
        if (!cancelled) callback();
      },
      (cancel) => {
        cancelScheduled = cancel;
      },
      deferMs,
    );
  });

  return () => {
    cancelled = true;
    cancelWait();
    cancelScheduled();
  };
}

interface ScheduleDeferredModalRequestArgs {
  requestId: number | null;
  ready: boolean;
  canOpen: boolean;
  isCurrentScope: () => boolean;
  isHandled: (id: number) => boolean;
  markHandled: (id: number) => void;
  canOpenLatest: () => boolean;
  onOpen: () => void;
  onHandled?: () => void;
}

function scheduleDeferredModalRequest({
  requestId,
  ready,
  canOpen,
  isCurrentScope,
  isHandled,
  markHandled,
  canOpenLatest,
  onOpen,
  onHandled,
}: ScheduleDeferredModalRequestArgs): (() => void) | undefined {
  if (requestId === null) return undefined;
  if (!ready) return undefined;
  if (isHandled(requestId)) return undefined;

  if (!canOpen) {
    markHandled(requestId);
    onHandled?.();
    return undefined;
  }

  return scheduleAfterAppActiveAndFrame(() => {
    if (!isCurrentScope()) return;
    if (isHandled(requestId)) return;
    markHandled(requestId);
    if (canOpenLatest()) onOpen();
    onHandled?.();
  });
}

export interface UseDeferredModalRequestOptions {
  requestId: number | null | undefined;
  ready?: boolean;
  canOpen?: boolean;
  scopeKey?: string;
  onOpen: () => void;
  onHandled?: () => void;
}

/**
 * Defers opening a modal for a one-shot deep-link/widget request ID out of
 * render until `ready` is true, the app is active, and the post-resume frame
 * settles. Cancels pending listeners, frames, and timers on unmount,
 * `scopeKey` change, or a superseding request.
 *
 * When `ready` is true and `canOpen` is false, skips opening and immediately
 * marks the request handled via `onHandled`.
 */
export function useDeferredModalRequest({
  requestId,
  ready = true,
  canOpen = true,
  scopeKey = '',
  onOpen,
  onHandled,
}: UseDeferredModalRequestOptions): void {
  const handledRequestIdRef = useRef<number | null>(null);
  const activeScopeRef = useRef(scopeKey);
  const canOpenRef = useRef(canOpen);
  const onOpenRef = useRef(onOpen);
  const onHandledRef = useRef(onHandled);

  useEffect(() => {
    canOpenRef.current = canOpen;
    onOpenRef.current = onOpen;
    onHandledRef.current = onHandled;
  });

  const normalizedId = requestId || null;

  useEffect(() => {
    activeScopeRef.current = scopeKey;
    return scheduleDeferredModalRequest({
      requestId: normalizedId,
      ready,
      canOpen,
      isCurrentScope: () => activeScopeRef.current === scopeKey,
      isHandled: (id) => handledRequestIdRef.current === id,
      markHandled: (id) => {
        handledRequestIdRef.current = id;
      },
      canOpenLatest: () => canOpenRef.current,
      onOpen: () => onOpenRef.current(),
      onHandled: () => onHandledRef.current?.(),
    });
  }, [normalizedId, ready, canOpen, scopeKey]);
}
