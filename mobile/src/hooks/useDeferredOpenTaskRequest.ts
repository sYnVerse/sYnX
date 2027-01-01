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

interface PendingOpenRequest {
  id: number;
  taskId: string;
}

interface GetPendingOpenRequestArgs {
  listId: string;
  requestId: number | null;
  requestTaskId: string | null;
  isComplete: boolean;
  ready: boolean;
  handledRequestId: number | null;
}

function getPendingOpenRequest({
  listId,
  requestId,
  requestTaskId,
  isComplete,
  ready,
  handledRequestId,
}: GetPendingOpenRequestArgs): PendingOpenRequest | null {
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

interface ScheduleDeferredOpenArgs {
  pending: PendingOpenRequest;
  canOpen: boolean;
  isCurrentList: () => boolean;
  isHandled: (id: number) => boolean;
  markHandled: (id: number) => void;
  resolveTask: (taskId: string) => TodoItem | undefined;
  onOpenTask: (task: TodoItem) => void;
  onHandled?: () => void;
}

function scheduleDeferredOpen({
  pending,
  canOpen,
  isCurrentList,
  isHandled,
  markHandled,
  resolveTask,
  onOpenTask,
  onHandled,
}: ScheduleDeferredOpenArgs): (() => void) | undefined {
  if (!canOpen || !resolveTask(pending.taskId)) {
    markHandled(pending.id);
    onHandled?.();
    return undefined;
  }

  let cancelled = false;
  let cancelScheduled = () => {};

  const commit = () => {
    if (cancelled) return;
    if (!isCurrentList()) return;
    if (isHandled(pending.id)) return;
    markHandled(pending.id);
    const latestTask = resolveTask(pending.taskId);
    if (latestTask) onOpenTask(latestTask);
    onHandled?.();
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
    const pending = getPendingOpenRequest({
      listId,
      requestId,
      requestTaskId,
      isComplete,
      ready,
      handledRequestId: handledRequestIdRef.current,
    });
    if (!pending) return undefined;

    return scheduleDeferredOpen({
      pending,
      canOpen,
      isCurrentList: () => activeListIdRef.current === listId,
      isHandled: (id) => handledRequestIdRef.current === id,
      markHandled: (id) => {
        handledRequestIdRef.current = id;
      },
      resolveTask: (taskId) => resolveTaskRef.current(taskId),
      onOpenTask: (task) => onOpenTaskRef.current(task),
      onHandled: () => onHandledRef.current?.(),
    });
  }, [listId, requestId, requestTaskId, isComplete, ready, canOpen]);
}
