import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import type { TodoItem } from '../shared';

export const OPEN_TASK_MODAL_DEFER_MS = 16;

export interface OpenTaskRequestInput {
  id: number;
  taskId: string;
  complete?: boolean;
}

export interface UseDeferredOpenTaskRequestOptions {
  listId: string;
  openTaskRequest?: OpenTaskRequestInput;
  ready: boolean;
  canOpen: boolean;
  resolveTask: (taskId: string) => TodoItem | undefined;
  onOpenTask: (task: TodoItem) => void;
  onHandled?: () => void;
}

function getPendingOpenRequest(
  listId: string,
  requestId: number | null,
  requestTaskId: string | null,
  isComplete: boolean,
  ready: boolean,
  handledRequestId: number | null,
): { id: number; taskId: string } | null {
  if (!listId) return null;
  if (!ready) return null;
  if (isComplete) return null;
  if (requestId === null) return null;
  if (!requestTaskId) return null;
  if (handledRequestId === requestId) return null;
  return { id: requestId, taskId: requestTaskId };
}

function scheduleAfterFrame(
  callback: () => void,
  registerCancel: (cancel: () => void) => void,
): void {
  let cancelled = false;
  let rafId: number | null = null;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const startTimer = () => {
    if (cancelled) return;
    timerId = setTimeout(() => {
      timerId = null;
      if (!cancelled) callback();
    }, OPEN_TASK_MODAL_DEFER_MS);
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
 * Defers opening TaskModal for deep-linked `openTaskRequest` entries (such as
 * tapping a task in PinnedListWidget) out of render until the app is active
 * and past the Activity-resume / tab-switch animation frame.
 *
 * Cancels pending timers, animation frames, and AppState listeners on unmount,
 * `listId` change, or when superseded by a newer request so stale deep links
 * cannot open the wrong modal late.
 */
export function useDeferredOpenTaskRequest({
  listId,
  openTaskRequest,
  ready,
  canOpen,
  resolveTask,
  onOpenTask,
  onHandled,
}: UseDeferredOpenTaskRequestOptions): void {
  const handledRequestIdRef = useRef<number | null>(null);
  const activeListIdRef = useRef(listId);
  const resolveTaskRef = useRef(resolveTask);
  const onOpenTaskRef = useRef(onOpenTask);
  const onHandledRef = useRef(onHandled);

  useEffect(() => {
    resolveTaskRef.current = resolveTask;
    onOpenTaskRef.current = onOpenTask;
    onHandledRef.current = onHandled;
  });

  const requestId = openTaskRequest?.id ?? null;
  const requestTaskId = openTaskRequest?.taskId ?? null;
  const isComplete = Boolean(openTaskRequest?.complete);

  useEffect(() => {
    activeListIdRef.current = listId;
    const pending = getPendingOpenRequest(
      listId,
      requestId,
      requestTaskId,
      isComplete,
      ready,
      handledRequestIdRef.current,
    );
    if (!pending) {
      return undefined;
    }

    const { id, taskId } = pending;

    if (!canOpen || !resolveTaskRef.current(taskId)) {
      handledRequestIdRef.current = id;
      onHandledRef.current?.();
      return undefined;
    }

    let cancelled = false;
    let cancelScheduled = () => {};

    const commit = () => {
      if (cancelled) return;
      if (activeListIdRef.current !== listId) return;
      if (handledRequestIdRef.current === id) return;
      handledRequestIdRef.current = id;
      const latestTask = resolveTaskRef.current(taskId);
      if (latestTask) {
        onOpenTaskRef.current(latestTask);
      }
      onHandledRef.current?.();
    };

    const cancelWait = runWhenAppActive(() => {
      if (cancelled) return;
      scheduleAfterFrame(commit, (cancel) => {
        cancelScheduled = cancel;
      });
    });

    return () => {
      cancelled = true;
      cancelWait();
      cancelScheduled();
    };
  }, [listId, requestId, requestTaskId, isComplete, ready, canOpen]);
}
