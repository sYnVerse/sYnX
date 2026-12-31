import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => {
  const platform: { OS: 'android' | 'ios' | 'web' } = { OS: 'android' };
  return {
    platform,
    defineTask: vi.fn(),
    isTaskRegisteredAsync: vi.fn(),
    registerTaskAsync: vi.fn(),
    getActiveAccountId: vi.fn(),
    drainAndReplayPendingNotificationOps: vi.fn(),
    drainAndReplayPendingWidgetOps: vi.fn(),
    syncAllWidgets: vi.fn(),
    drainPendingWatchCompletions: vi.fn(),
    syncWearTodayTasks: vi.fn(),
  };
});

vi.mock('react-native', () => ({
  Platform: mocks.platform,
  AppState: { currentState: 'active' },
  AppRegistry: { registerHeadlessTask: vi.fn() },
}));

vi.mock('expo-task-manager', () => ({
  defineTask: mocks.defineTask,
  isTaskRegisteredAsync: mocks.isTaskRegisteredAsync,
}));

vi.mock('expo-background-task', () => ({
  registerTaskAsync: mocks.registerTaskAsync,
  BackgroundTaskResult: {
    Success: 1,
    Failed: 2,
  },
}));

vi.mock('../mobile/src/api/client', () => ({
  getActiveAccountId: mocks.getActiveAccountId,
}));

vi.mock('../mobile/src/services/notifications', () => ({
  drainAndReplayPendingNotificationOps: mocks.drainAndReplayPendingNotificationOps,
}));

vi.mock('../mobile/src/services/widgetSync', () => ({
  drainAndReplayPendingWidgetOps: mocks.drainAndReplayPendingWidgetOps,
  syncAllWidgets: mocks.syncAllWidgets,
}));

vi.mock('../mobile/src/services/wearSync', () => ({
  drainPendingWatchCompletions: mocks.drainPendingWatchCompletions,
  syncWearTodayTasks: mocks.syncWearTodayTasks,
}));

import {
  WIDGET_BACKGROUND_SYNC_TASK,
  registerWidgetBackgroundSync,
} from '../mobile/src/services/widgetBackgroundTask';

describe('registerWidgetBackgroundSync', () => {
  beforeEach(() => {
    mocks.platform.OS = 'android';
    mocks.isTaskRegisteredAsync.mockReset().mockResolvedValue(false);
    mocks.registerTaskAsync.mockReset().mockResolvedValue(undefined);
  });

  it('does not check or register the background task on iOS', async () => {
    mocks.platform.OS = 'ios';

    await registerWidgetBackgroundSync();

    expect(mocks.isTaskRegisteredAsync).not.toHaveBeenCalled();
    expect(mocks.registerTaskAsync).not.toHaveBeenCalled();
  });

  it('does not check or register the background task on web', async () => {
    mocks.platform.OS = 'web';

    await registerWidgetBackgroundSync();

    expect(mocks.isTaskRegisteredAsync).not.toHaveBeenCalled();
    expect(mocks.registerTaskAsync).not.toHaveBeenCalled();
  });

  it('registers the background task on Android when not already registered', async () => {
    mocks.platform.OS = 'android';
    mocks.isTaskRegisteredAsync.mockResolvedValue(false);

    await registerWidgetBackgroundSync();

    expect(mocks.isTaskRegisteredAsync).toHaveBeenCalledWith(WIDGET_BACKGROUND_SYNC_TASK);
    expect(mocks.registerTaskAsync).toHaveBeenCalledWith(WIDGET_BACKGROUND_SYNC_TASK, {
      minimumInterval: 15,
    });
  });

  it('skips re-registering on Android when already registered', async () => {
    mocks.platform.OS = 'android';
    mocks.isTaskRegisteredAsync.mockResolvedValue(true);

    await registerWidgetBackgroundSync();

    expect(mocks.isTaskRegisteredAsync).toHaveBeenCalledWith(WIDGET_BACKGROUND_SYNC_TASK);
    expect(mocks.registerTaskAsync).not.toHaveBeenCalled();
  });
});
