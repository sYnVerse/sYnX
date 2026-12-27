import * as TaskManager from 'expo-task-manager';
import * as BackgroundTask from 'expo-background-task';
import { BackgroundTaskResult } from 'expo-background-task';
import { Platform } from 'react-native';
import { getActiveAccountId } from '../api/client';
import { drainAndReplayPendingNotificationOps } from './notifications';
import { drainAndReplayPendingWidgetOps, syncAllWidgets } from './widgetSync';
import { drainPendingWatchCompletions, syncWearTodayTasks } from './wearSync';

export const WIDGET_BACKGROUND_SYNC_TASK = 'synx-widget-background-sync';

// Define the task outside of components (required by expo-task-manager)
TaskManager.defineTask(WIDGET_BACKGROUND_SYNC_TASK, async () => {
  try {
    // 1. Replay offline reminder notification actions, widget checkoffs, and watch completions.
    await drainAndReplayPendingNotificationOps();
    await drainAndReplayPendingWidgetOps();
    await drainPendingWatchCompletions();

    // 2. Refresh the active list (Current + Progress widgets), the pinned list,
    //    and the Wear OS companion snapshot.
    const userId = await getActiveAccountId();
    await syncAllWidgets(undefined, undefined, userId);
    await syncWearTodayTasks(undefined, undefined, userId);

    return BackgroundTaskResult.Success;
  } catch (error) {
    console.warn('[widgetBackgroundTask] Background sync failed:', error);
    return BackgroundTaskResult.Failed;
  }
});

/**
 * Registers the periodic background task with expo-background-task.
 * Android-only: iOS widgets are deferred for v1.
 */
export async function registerWidgetBackgroundSync(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    const isRegistered = await TaskManager.isTaskRegisteredAsync(WIDGET_BACKGROUND_SYNC_TASK);
    if (!isRegistered) {
      await BackgroundTask.registerTaskAsync(WIDGET_BACKGROUND_SYNC_TASK, {
        minimumInterval: 15, // 15 minutes minimum interval
      });
      console.log('[widgetBackgroundTask] Registered background widget sync task');
    }
  } catch (e) {
    console.warn('[widgetBackgroundTask] Failed to register background task:', e);
  }
}
