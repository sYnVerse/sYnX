import { AppRegistry, Platform } from 'react-native';
import { getActiveAccountId } from '../api/client';
import { drainPendingWatchCompletions, syncWearTodayTasks } from './wearSync';
import { syncAllWidgets } from './widgetSync';

export const WEAR_BACKGROUND_SYNC_TASK = 'SynxWearBackgroundSync';

let activeBackgroundSync: Promise<void> | null = null;
let rerunRequested = false;

async function performWearBackgroundSyncPass(): Promise<void> {
  const processed = await drainPendingWatchCompletions();
  const userId = await getActiveAccountId().catch(() => null);
  try {
    await syncAllWidgets(undefined, undefined, userId);
  } catch (error) {
    console.warn('[wearBackgroundTask] Widget refresh failed:', error);
  }
  // When completions were processed, handleWatchCompleteMessage already pushed
  // a forced snapshot back to the watch; only push here for refresh-only / manual wakes.
  if (processed === 0) {
    try {
      await syncWearTodayTasks(undefined, undefined, userId);
    } catch (error) {
      console.warn('[wearBackgroundTask] Wear snapshot refresh failed:', error);
    }
  }
}

/**
 * Drains queued Wear OS completions/refreshes from native storage, updates
 * home-screen widgets, and pushes a fresh `/tasks/today` snapshot back to the
 * watch. Serializes concurrent invocations and performs a follow-up pass if
 * another trigger arrives mid-flight.
 */
export async function runWearBackgroundSync(): Promise<void> {
  if (Platform.OS !== 'android') return;
  if (activeBackgroundSync) {
    rerunRequested = true;
    await activeBackgroundSync;
    return;
  }

  activeBackgroundSync = (async () => {
    try {
      do {
        rerunRequested = false;
        await performWearBackgroundSyncPass();
      } while (rerunRequested);
    } catch (error) {
      console.warn('[wearBackgroundTask] Background Wear sync failed:', error);
    } finally {
      activeBackgroundSync = null;
    }
  })();

  await activeBackgroundSync;
}

let isHeadlessTaskRegistered = false;

/**
 * Registers the `SynxWearBackgroundSync` headless JS task with React Native's
 * AppRegistry so `SynxWearSyncWorker` can invoke it when the app is stopped or
 * backgrounded. Safe to call repeatedly.
 */
export function registerWearBackgroundSyncTask(): void {
  if (isHeadlessTaskRegistered) return;
  if (Platform.OS !== 'android' || typeof AppRegistry?.registerHeadlessTask !== 'function') return;
  isHeadlessTaskRegistered = true;
  AppRegistry.registerHeadlessTask(WEAR_BACKGROUND_SYNC_TASK, () => async () => {
    await runWearBackgroundSync();
  });
}

registerWearBackgroundSyncTask();
