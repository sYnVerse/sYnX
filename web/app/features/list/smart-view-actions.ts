import { API_ENDPOINTS, isForgottenTimer } from "@synx/shared";
import type { SmartViewTask } from "@synx/shared/smart-views";
import type { CompletionSummary } from "@synx/backend/services/to-do-manager";
import { callWebApi } from "~/lib/api-client";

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
}

/**
 * Toggle completion of a Smart View task for a signed-in Web user.
 */
export async function completeSmartViewTask(
  task: SmartViewTask,
  callbacks: CompleteSmartViewTaskCallbacks
): Promise<void> {
  if (task.canEdit === false) return;

  try {
    const res = await callWebApi(API_ENDPOINTS.todos.setCompleted(task.id), {
      body: {
        completed: !task.completed,
        ...(task.recurrence && task.recurrence !== "none"
          ? { expectedReminderAt: task.reminderAt ?? null }
          : {}),
        source: "web",
      },
    });

    if (!res.ok) {
      callbacks.onError("Couldn't update task");
      return;
    }

    const data = (await res.json().catch(() => null)) as {
      completion?: CompletionSummary | null;
    } | null;

    if (
      !task.completed &&
      data?.completion?.id &&
      data.completion.durationSeconds != null &&
      isForgottenTimer(data.completion.durationSeconds, task.durationMinutes)
    ) {
      callbacks.onForgottenTimer?.({
        completionId: data.completion.id,
        taskText: task.text,
        elapsedSeconds: data.completion.durationSeconds,
        estimatedMinutes: task.durationMinutes ?? null,
      });
    }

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
  callbacks: ToggleSmartViewTimerCallbacks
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
