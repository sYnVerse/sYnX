import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TodoItem } from '../shared';

const mocks = await vi.hoisted(async () => {
  const { createDeferredModalHarness } = await import('./helpers/deferredModalHarness');
  return createDeferredModalHarness();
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
  beforeEach(() => mocks.setupTest());
  afterEach(() => mocks.teardownTest());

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

    expect(onOpenTask).not.toHaveBeenCalled();
    expect(onHandled).not.toHaveBeenCalled();
    expect(mocks.rafSize()).toBe(1);

    mocks.flushRaf();
    expect(onOpenTask).not.toHaveBeenCalled();
    expect(onHandled).not.toHaveBeenCalled();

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
    mocks.flushRaf();
    vi.advanceTimersByTime(100);
    expect(onOpenTask).not.toHaveBeenCalled();
    expect(onHandled).not.toHaveBeenCalled();

    mocks.AppState.emitChange('inactive');
    expect(mocks.AppState.listenerCount()).toBe(1);
    expect(mocks.rafSize()).toBe(0);

    mocks.AppState.emitChange('active');
    expect(mocks.AppState.listenerCount()).toBe(0);
    expect(onOpenTask).not.toHaveBeenCalled();

    mocks.flushRaf();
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
    mocks.flushRaf();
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

    mocks.flushRaf();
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

    mocks.flushRaf();
    vi.advanceTimersByTime(OPEN_TASK_MODAL_DEFER_MS);
    expect(onOpenTask).toHaveBeenCalledTimes(1);
    expect(onOpenTask).toHaveBeenCalledWith(taskB);
    expect(onHandled).toHaveBeenCalledTimes(1);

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
    mocks.flushRaf();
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
    mocks.flushRaf();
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
