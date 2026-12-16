import { isForgottenTimer } from "@synx/shared";
import type { SmartViewTask } from "@synx/shared/smart-views";
import type { CompletionSummary } from "@synx/backend/services/to-do-manager";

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
    const res = await fetch(`/api/v1/todos/${encodeURIComponent(task.id)}/completed`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        completed: !task.completed,
        ...(task.recurrence && task.recurrence !== "none"
          ? { expectedReminderAt: task.reminderAt ?? null }
          : {}),
        source: "web",
      }),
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
      data?.completion?.durationSeconds != null &&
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
