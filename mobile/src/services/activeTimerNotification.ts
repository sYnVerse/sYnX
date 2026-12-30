import * as Notifications from 'expo-notifications';

export const ACTIVE_TIMER_NOTIFICATION_TYPE = 'active_timer';
const ACTIVE_TIMER_ID_PREFIX = 'active-timer:';

export interface ActiveTimerNotificationTask {
  id: string;
  listId: string;
  text: string;
  startedAt: number;
}

const scheduledTimerIds = new Set<string>();

export function getActiveTimerNotificationId(taskId: string): string {
  return `${ACTIVE_TIMER_ID_PREFIX}${taskId}`;
}

function formatStartedAtTime(startedAt: number): string {
  try {
    return new Date(startedAt).toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

/**
 * Reconciles local notifications with the currently running task timers.
 * Posts a notification for newly started timers and cancels/dismisses
 * notifications for timers that were stopped, completed, or reconciled via sync.
 * Fails gracefully if notification permissions are not granted.
 */
export async function syncActiveTimerNotifications(
  runningTimers: readonly ActiveTimerNotificationTask[],
): Promise<void> {
  const nextIds = new Set(runningTimers.map((t) => t.id));

  // Dismiss any previously scheduled notifications no longer running.
  for (const prevId of Array.from(scheduledTimerIds)) {
    if (!nextIds.has(prevId)) {
      await clearActiveTimerNotification(prevId);
    }
  }

  if (runningTimers.length === 0) return;

  try {
    const perms = await Notifications.getPermissionsAsync();
    const status: string = perms.status;
    if (status !== 'granted') {
      return;
    }
  } catch {
    return;
  }

  for (const task of runningTimers) {
    if (scheduledTimerIds.has(task.id)) continue;
    const identifier = getActiveTimerNotificationId(task.id);
    const startedLabel = formatStartedAtTime(task.startedAt);
    const body = startedLabel
      ? `Timer running: ${task.text} — started at ${startedLabel}`
      : `Timer running: ${task.text}`;
    try {
      await Notifications.scheduleNotificationAsync({
        identifier,
        content: {
          title: 'Active Task Timer',
          body,
          data: {
            type: ACTIVE_TIMER_NOTIFICATION_TYPE,
            taskId: task.id,
            listId: task.listId,
          },
          sticky: true,
        },
        trigger: null,
      });
      scheduledTimerIds.add(task.id);
    } catch {
      // Fail gracefully on platforms or states where local notifications are unavailable.
    }
  }
}

export async function clearActiveTimerNotification(taskId: string): Promise<void> {
  const identifier = getActiveTimerNotificationId(taskId);
  scheduledTimerIds.delete(taskId);
  try {
    await Notifications.cancelScheduledNotificationAsync(identifier);
  } catch {
    // Ignore if already cancelled
  }
  try {
    await Notifications.dismissNotificationAsync(identifier);
  } catch {
    // Ignore if not in notification tray
  }
}

export async function clearAllActiveTimerNotifications(): Promise<void> {
  for (const taskId of Array.from(scheduledTimerIds)) {
    await clearActiveTimerNotification(taskId);
  }
}
