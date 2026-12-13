import { AppState, Platform } from "react-native";
import {
  SUBTASK_CONFIRM_NOTIFICATION_CATEGORY,
  SUBTASK_PROMPT_NOTIFICATION_KIND,
  buildCompleteTaskDeepLink,
  formatSubtaskPromptNotification,
  subtaskPromptNotificationIdentifier,
} from "../shared";
import { requestTaskCompletePrompt } from "./taskCompleteRequests";

export interface NotifyOpenSubtasksParams {
  todoId: string;
  listId?: string;
  accountUserId?: string;
  taskText?: string;
  openCount?: number;
  /** When false, always schedules the follow-up notification instead of deep-linking immediately. */
  openInAppIfActive?: boolean;
}

/**
 * Prompts the user about open subtasks before completing a parent task:
 * when the app is active and `listId` is known, opens the in-app prompt directly;
 * otherwise schedules a silent follow-up notification that deep-links to it.
 */
export async function notifyOpenSubtasksForTask({
  todoId,
  listId,
  accountUserId,
  taskText,
  openCount,
  openInAppIfActive = true,
}: NotifyOpenSubtasksParams): Promise<void> {
  if (openInAppIfActive && AppState.currentState === "active" && listId) {
    requestTaskCompletePrompt(buildCompleteTaskDeepLink(listId, todoId));
    return;
  }
  const copy = formatSubtaskPromptNotification(taskText, openCount);
  try {
    const Notifications = await import("expo-notifications");
    if (typeof Notifications.scheduleNotificationAsync !== "function") return;
    await Notifications.scheduleNotificationAsync({
      identifier: subtaskPromptNotificationIdentifier(todoId),
      content: {
        title: copy.title,
        body: copy.body,
        sound: false,
        categoryIdentifier: SUBTASK_CONFIRM_NOTIFICATION_CATEGORY,
        data: {
          kind: SUBTASK_PROMPT_NOTIFICATION_KIND,
          todoId,
          ...(listId ? { listId } : {}),
          ...(accountUserId ? { accountUserId } : {}),
        },
      },
      trigger: Platform.OS === "android" ? { channelId: "task_reminders" } : null,
    }).catch(() => {});
  } catch {
    // Notifications module may be unavailable in non-native environments.
  }
}
