import { API_ENDPOINTS, isForgottenTimer, type SubtaskCompletionAction } from '@synx/shared';
import type { SmartViewTask } from '@synx/shared/smart-views';
import type { CompletionSummary, Todo } from '@synx/backend/services/to-do-manager';
import { callWebApi } from '~/lib/api-client';
import type { GuestActionPayload } from '~/guest-context';

export interface ForgottenTimerDetails {
  completionId: string;
  taskText: string;
  elapsedSeconds: number;
  estimatedMinutes: number | null;
}

export interface CompleteSmartViewTaskCallbacks {
  onSuccess: () => void;
  onError: (message: string) => void;
  onForgottenTimer?: (details: ForgottenTimerDetails) => void;
  onOpenSubtasksError?: (
    task: SmartViewTask,
    openSubtaskCount: number,
    pendingDeleteCount?: number,
  ) => void;
}

function buildCompleteTaskBody(
  task: SmartViewTask,
  subtaskAction?: SubtaskCompletionAction,
): Record<string, unknown> {
  const isRecurringTask = Boolean(task.recurrence && task.recurrence !== 'none');
  return {
    completed: !task.completed,
    ...(isRecurringTask ? { expectedReminderAt: task.reminderAt ?? null } : {}),
    ...(subtaskAction ? { subtaskAction } : {}),
    source: 'web',
  };
}

async function handleCompleteConflict(
  res: Response,
  task: SmartViewTask,
  callbacks: CompleteSmartViewTaskCallbacks,
): Promise<void> {
  const rawErr: unknown = await res.json().catch(() => null);
  const errData = typeof rawErr === 'object' && rawErr !== null ? rawErr : null;
  if (
    errData &&
    'code' in errData &&
    errData.code === 'open_subtasks' &&
    callbacks.onOpenSubtasksError
  ) {
    const openCount =
      'openSubtaskCount' in errData && typeof errData.openSubtaskCount === 'number'
        ? errData.openSubtaskCount
        : 1;
    const pendingDeleteCount =
      'pendingDeleteCount' in errData && typeof errData.pendingDeleteCount === 'number'
        ? errData.pendingDeleteCount
        : undefined;
    callbacks.onOpenSubtasksError(task, openCount, pendingDeleteCount);
    return;
  }
  callbacks.onError("Couldn't update task");
}

function maybeNotifyForgottenTimer(
  task: SmartViewTask,
  data: { completion?: CompletionSummary | null } | null,
  onForgottenTimer?: (details: ForgottenTimerDetails) => void,
): void {
  const completion = data?.completion;
  if (task.completed || !completion?.id || completion.durationSeconds == null) {
    return;
  }
  if (!isForgottenTimer(completion.durationSeconds, task.durationMinutes)) {
    return;
  }
  onForgottenTimer?.({
    completionId: completion.id,
    taskText: task.text,
    elapsedSeconds: completion.durationSeconds,
    estimatedMinutes: task.durationMinutes ?? null,
  });
}

/**
 * Toggle completion of a Smart View task for a signed-in Web user.
 */
export async function completeSmartViewTask(
  task: SmartViewTask,
  callbacks: CompleteSmartViewTaskCallbacks,
  subtaskAction?: SubtaskCompletionAction,
): Promise<void> {
  if (task.canEdit === false) return;

  try {
    const res = await callWebApi(API_ENDPOINTS.todos.setCompleted(task.id), {
      body: buildCompleteTaskBody(task, subtaskAction),
    });

    if (res.status === 409) {
      await handleCompleteConflict(res, task, callbacks);
      return;
    }
    if (!res.ok) {
      callbacks.onError("Couldn't update task");
      return;
    }

    const rawData: unknown = await res.json().catch(() => null);
    let completion: CompletionSummary | null | undefined;
    if (
      typeof rawData === 'object' &&
      rawData !== null &&
      'completion' in rawData &&
      typeof rawData.completion === 'object' &&
      rawData.completion !== null &&
      'id' in rawData.completion &&
      typeof rawData.completion.id === 'string' &&
      'durationSeconds' in rawData.completion &&
      (rawData.completion.durationSeconds === null ||
        typeof rawData.completion.durationSeconds === 'number')
    ) {
      completion = {
        id: rawData.completion.id,
        durationSeconds: rawData.completion.durationSeconds,
      };
    }
    maybeNotifyForgottenTimer(task, { completion }, callbacks.onForgottenTimer);
    callbacks.onSuccess();
  } catch {
    callbacks.onError("Couldn't update task");
  }
}

export interface ToggleSmartViewTimerCallbacks {
  onSuccess: () => void;
  onError: (message: string) => void;
}

/**
 * Start or stop the timer of a Smart View task for a signed-in Web user.
 */
export async function toggleSmartViewTimer(
  task: SmartViewTask,
  nowMs: number,
  callbacks: ToggleSmartViewTimerCallbacks,
): Promise<void> {
  if (task.canEdit === false) return;

  try {
    const isRunning = task.startedAt != null;
    const res = await (isRunning
      ? callWebApi(API_ENDPOINTS.todos.cancelStart(task.id))
      : callWebApi(API_ENDPOINTS.todos.start(task.id), {
          body: { startedAt: nowMs },
        }));

    if (!res.ok) {
      callbacks.onError("Couldn't update timer");
      return;
    }

    callbacks.onSuccess();
  } catch {
    callbacks.onError("Couldn't update timer");
  }
}

export interface SmartViewBatchSaveInput {
  todo: Todo;
  dirtyFields: string[];
  changes: Record<string, unknown>;
  baseFields: Record<string, unknown>;
  updateRecurrenceAnchor?: boolean;
  targetListId?: string;
}

export interface SaveSmartViewBatchEditOptions {
  isLoggedIn: boolean;
  handleGuestAction: (intent: string, payload?: GuestActionPayload) => boolean | void;
  onSuccess: () => void;
  onError: (message: string) => void;
}

/**
 * Persists a Smart View task edit from EditTaskModal for either Guest Mode or signed-in Web users.
 */
export async function saveSmartViewBatchEdit(
  input: SmartViewBatchSaveInput,
  options: SaveSmartViewBatchEditOptions,
): Promise<void> {
  if (input.dirtyFields.length === 0 && !input.targetListId) {
    return;
  }
  if (!options.isLoggedIn) {
    options.handleGuestAction('updateTodo', {
      id: input.todo.id,
      listId: input.todo.listId,
      ...(input.targetListId ? { targetListId: input.targetListId } : {}),
      ...(input.updateRecurrenceAnchor !== undefined
        ? { updateRecurrenceAnchor: input.updateRecurrenceAnchor }
        : {}),
      ...input.changes,
    });
    return;
  }
  try {
    const res = await callWebApi(API_ENDPOINTS.todos.update(input.todo.id), {
      body: {
        ...input.changes,
        ...(input.updateRecurrenceAnchor !== undefined
          ? { updateRecurrenceAnchor: input.updateRecurrenceAnchor }
          : {}),
        ...(input.targetListId ? { listId: input.targetListId } : {}),
        baseFields: input.baseFields,
      },
    });
    if (!res.ok) {
      options.onError("Couldn't save task");
      return;
    }
    options.onSuccess();
  } catch {
    options.onError("Couldn't save task");
  }
}
