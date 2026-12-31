import * as TaskManager from 'expo-task-manager';
import * as BackgroundTask from 'expo-background-task';
import { BackgroundTaskResult } from 'expo-background-task';
import { AppRegistry, AppState, Platform } from 'react-native';
import { getActiveAccountId } from '../api/client';
import { drainAndReplayPendingNotificationOps } from './notifications';
import { drainAndReplayPendingWidgetOps, syncAllWidgets } from './widgetSync';
import { drainPendingWatchCompletions, syncWearTodayTasks } from './wearSync';

export const WIDGET_BACKGROUND_SYNC_TASK = 'synx-widget-background-sync';
export const WIDGET_HEADLESS_SYNC_TASK = 'SynxWidgetHeadlessSync';

export interface WidgetHeadlessSyncPayload {
  source?: string;
  target?: string;
}

let activeHeadlessSync: Promise<void> | null = null;
let pendingHeadlessPayload: WidgetHeadlessSyncPayload | null = null;

function isListSwitchTarget(target: string): boolean {
  return target.startsWith('select-list:') || target.startsWith('cycle-list:');
}

async function performWidgetHeadlessSyncPass(payload?: WidgetHeadlessSyncPayload): Promise<void> {
  const target = typeof payload?.target === 'string' ? payload.target : '';
  if (target === 'toggle-picker') return;

  const userId = await getActiveAccountId().catch(() => null);
  if (isListSwitchTarget(target)) {
    try {
      await syncAllWidgets(undefined, undefined, userId);
    } catch (error) {
      console.warn('[widgetBackgroundTask] Headless widget switch sync failed:', error);
    }
    return;
  }

  try {
    await drainAndReplayPendingWidgetOps();
  } catch (error) {
    console.warn('[widgetBackgroundTask] Headless widget op drain failed:', error);
  }
  try {
    await syncAllWidgets(undefined, undefined, userId);
  } catch (error) {
    console.warn('[widgetBackgroundTask] Headless widget refresh failed:', error);
  }
}

function chooseNextHeadlessPayload(
  existing: WidgetHeadlessSyncPayload | null,
  incoming: WidgetHeadlessSyncPayload,
): WidgetHeadlessSyncPayload {
  if (!existing || isListSwitchTarget(existing.target ?? '')) {
    return incoming;
  }
  return existing;
}

/**
 * Runs a cold-process widget sync woken by `SynxWidgetSyncWorker` (WorkManager).
 * Serializes concurrent invocations and performs a follow-up pass if another
 * widget interaction arrives mid-flight. Never throws on unauthenticated/offline.
 */
export async function runWidgetHeadlessSync(payload?: WidgetHeadlessSyncPayload): Promise<void> {
  if (Platform.OS !== 'android') return;
  if (AppState.currentState === 'active') return;
  const normalized = payload ?? {};
  if (normalized.target === 'toggle-picker') return;

  if (activeHeadlessSync) {
    pendingHeadlessPayload = chooseNextHeadlessPayload(pendingHeadlessPayload, normalized);
    await activeHeadlessSync;
    return;
  }

  pendingHeadlessPayload = normalized;
  activeHeadlessSync = (async () => {
    try {
      while (pendingHeadlessPayload !== null) {
        const next = pendingHeadlessPayload;
        pendingHeadlessPayload = null;
        await performWidgetHeadlessSyncPass(next);
      }
    } catch (error) {
      console.warn('[widgetBackgroundTask] Headless widget sync failed:', error);
    } finally {
      activeHeadlessSync = null;
    }
  })();

  await activeHeadlessSync;
}

let isHeadlessTaskRegistered = false;

/**
 * Registers the `SynxWidgetHeadlessSync` headless JS task with React Native's
 * AppRegistry so `SynxWidgetSyncWorker` can run widget drain + refresh when the
 * app process has been killed. Safe to call repeatedly.
 */
export function registerWidgetHeadlessSyncTask(): void {
  if (isHeadlessTaskRegistered) return;
  if (Platform.OS !== 'android' || typeof AppRegistry?.registerHeadlessTask !== 'function') return;
  isHeadlessTaskRegistered = true;
  AppRegistry.registerHeadlessTask(
    WIDGET_HEADLESS_SYNC_TASK,
    () => async (taskData?: WidgetHeadlessSyncPayload) => {
      await runWidgetHeadlessSync(taskData);
    },
  );
}

registerWidgetHeadlessSyncTask();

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
