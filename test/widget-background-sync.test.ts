import { beforeEach, describe, expect, it, vi } from 'vitest';
import plugin from '../mobile/plugins/withWidgetBackgroundSync.js';

const mocks = vi.hoisted(() => ({
  registeredTasks: new Map<string, (data?: Record<string, unknown>) => Promise<void>>(),
  drainAndReplayPendingWidgetOps: vi.fn(async () => undefined),
  syncAllWidgets: vi.fn(async () => undefined),
  getActiveAccountId: vi.fn(async () => 'user-1'),
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  AppRegistry: {
    registerHeadlessTask: vi.fn(
      (name: string, factory: () => (data?: Record<string, unknown>) => Promise<void>) => {
        mocks.registeredTasks.set(name, factory());
      },
    ),
  },
}));
vi.mock('expo-task-manager', () => ({
  defineTask: vi.fn(),
  isTaskRegisteredAsync: vi.fn(async () => false),
}));
vi.mock('expo-background-task', () => ({
  BackgroundTaskResult: { Success: 1, Failed: 2 },
  registerTaskAsync: vi.fn(async () => undefined),
}));
vi.mock('../mobile/src/api/client', () => ({
  getActiveAccountId: mocks.getActiveAccountId,
}));
vi.mock('../mobile/src/services/notifications', () => ({
  drainAndReplayPendingNotificationOps: vi.fn(async () => undefined),
}));
vi.mock('../mobile/src/services/wearSync', () => ({
  drainPendingWatchCompletions: vi.fn(async () => 0),
  syncWearTodayTasks: vi.fn(async () => undefined),
}));
vi.mock('../mobile/src/services/widgetSync', () => ({
  drainAndReplayPendingWidgetOps: mocks.drainAndReplayPendingWidgetOps,
  syncAllWidgets: mocks.syncAllWidgets,
}));

import {
  WIDGET_HEADLESS_SYNC_TASK,
  runWidgetHeadlessSync,
} from '../mobile/src/services/widgetBackgroundTask';

const {
  WORK_MANAGER_DEP,
  WORK_NAME,
  HEADLESS_TASK_NAME,
  WIDGET_UNDO_DELAY_SECONDS,
  buildSchedulerKotlin,
  buildWorkerKotlin,
  patchProviderKotlin,
  applyAppBuildGradle,
} = plugin;

describe('withWidgetBackgroundSync Expo config plugin', () => {
  it('generates scheduler with 5s delay for complete:, expedited 0s for switch/undo, and skips toggle-picker', () => {
    const kt = buildSchedulerKotlin('io.christran.synx');
    expect(kt).toContain('package io.christran.synx.widgets');
    expect(kt).toContain(`const val WORK_NAME = "${WORK_NAME}"`);
    expect(kt).toContain(`const val HEADLESS_TASK_NAME = "${HEADLESS_TASK_NAME}"`);
    expect(kt).toContain(`const val UNDO_DELAY_SECONDS = ${WIDGET_UNDO_DELAY_SECONDS}L`);
    expect(kt).toContain('if (target == "toggle-picker")');
    expect(kt).toContain('target.startsWith("complete:")');
    expect(kt).toContain('builder.setInitialDelay(UNDO_DELAY_SECONDS, TimeUnit.SECONDS)');
    expect(kt).toContain('OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST');
    expect(kt).toContain('ExistingWorkPolicy.REPLACE');
    // WorkManager forbids combining setExpedited with setInitialDelay.
    const completeBranch = kt.slice(kt.indexOf('if (isDelayedComplete)'), kt.indexOf('} else if'));
    expect(completeBranch).not.toContain('builder.setExpedited(');
  });

  it('generates worker targeting SynxWidgetHeadlessSync with retry on transient failure', () => {
    const kt = buildWorkerKotlin('io.christran.synx');
    expect(kt).toContain('class SynxWidgetSyncWorker');
    expect(kt).toContain('HeadlessJsTaskContext.getInstance(reactContext)');
    expect(kt).toContain('WidgetSyncBackgroundScheduler.HEADLESS_TASK_NAME');
    expect(kt).toContain('Result.retry()');
    expect(kt).toContain('if (target == "toggle-picker")');
  });

  it('patches generated ExpoWidgetsAppWidgetProvider subclasses idempotently', () => {
    const rawProvider = `package io.christran.synx

import expo.modules.widgets.ExpoWidgetsAppWidgetProvider

class CurrentListWidgetProvider : ExpoWidgetsAppWidgetProvider("CurrentListWidget")
`;
    const once = patchProviderKotlin(rawProvider, 'io.christran.synx');
    expect(once).toContain('import android.content.Context');
    expect(once).toContain('import android.content.Intent');
    expect(once).toContain('import io.christran.synx.widgets.WidgetSyncBackgroundScheduler');
    expect(once).toContain('override fun onReceive(context: Context, intent: Intent)');
    expect(once).toContain(
      'WidgetSyncBackgroundScheduler.enqueueSync(context.applicationContext, source, target)',
    );
    expect(patchProviderKotlin(once, 'io.christran.synx')).toBe(once);
  });

  it('adds androidx.work:work-runtime-ktx to app/build.gradle idempotently', () => {
    const gradle = `dependencies {\n    implementation("com.facebook.react:react-android")\n}\n`;
    const once = applyAppBuildGradle(gradle);
    expect(once).toContain(WORK_MANAGER_DEP);
    expect(applyAppBuildGradle(once)).toBe(once);
  });
});

describe('SynxWidgetHeadlessSync JS handler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getActiveAccountId.mockResolvedValue('user-1');
  });

  it('registers the headless task under the exact name expected by SynxWidgetSyncWorker', () => {
    expect(WIDGET_HEADLESS_SYNC_TASK).toBe(HEADLESS_TASK_NAME);
    expect(mocks.registeredTasks.has(HEADLESS_TASK_NAME)).toBe(true);
  });

  it('skips toggle-picker completely', async () => {
    await runWidgetHeadlessSync({ source: 'CurrentListWidget', target: 'toggle-picker' });
    expect(mocks.drainAndReplayPendingWidgetOps).not.toHaveBeenCalled();
    expect(mocks.syncAllWidgets).not.toHaveBeenCalled();
  });

  it('runs immediate syncAllWidgets without draining on select-list: and cycle-list:', async () => {
    await runWidgetHeadlessSync({ source: 'PinnedListWidget', target: 'select-list:list-2' });
    expect(mocks.drainAndReplayPendingWidgetOps).not.toHaveBeenCalled();
    expect(mocks.syncAllWidgets).toHaveBeenCalledWith(undefined, undefined, 'user-1');

    vi.clearAllMocks();
    await runWidgetHeadlessSync({ source: 'ListProgressWidget', target: 'cycle-list:auto' });
    expect(mocks.drainAndReplayPendingWidgetOps).not.toHaveBeenCalled();
    expect(mocks.syncAllWidgets).toHaveBeenCalledWith(undefined, undefined, 'user-1');
  });

  it('drains and refreshes on complete: / undo: and swallows offline errors safely', async () => {
    await runWidgetHeadlessSync({ source: 'CurrentListWidget', target: 'complete:t-1' });
    expect(mocks.drainAndReplayPendingWidgetOps).toHaveBeenCalledTimes(1);
    expect(mocks.syncAllWidgets).toHaveBeenCalledWith(undefined, undefined, 'user-1');

    vi.clearAllMocks();
    mocks.drainAndReplayPendingWidgetOps.mockRejectedValueOnce(new Error('offline'));
    mocks.syncAllWidgets.mockRejectedValueOnce(new Error('offline'));
    await expect(
      runWidgetHeadlessSync({ source: 'CurrentListWidget', target: 'undo:t-1' }),
    ).resolves.toBeUndefined();
  });
});
