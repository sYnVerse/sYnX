import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient } from '../node_modules/@tanstack/react-query/build/modern/index.js';
import appSource from '../mobile/App.tsx?raw';
import bgTaskSource from '../mobile/src/services/widgetBackgroundTask.ts?raw';
import serverSource from '../backend/server.ts?raw';

const mocks = vi.hoisted(() => {
  const storage = new Map<string, string>();
  const definedTasks = new Map<string, (...args: any[]) => any>();
  const responseListeners: ((response: any) => void)[] = [];
  const appStateListeners: ((state: string) => void)[] = [];

  const asyncStorage = {
    default: {
      getItem: vi.fn(async (k: string) => storage.get(k) ?? null),
      setItem: vi.fn(async (k: string, v: string) => {
        storage.set(k, v);
      }),
      removeItem: vi.fn(async (k: string) => {
        storage.delete(k);
      }),
    },
  };

  const notifications = {
    AndroidImportance: { HIGH: 4, NONE: 0 },
    SchedulableTriggerInputTypes: { DATE: 'date' },
    BackgroundNotificationTaskResult: { NewData: 0, NoData: 1, Failed: 2 },
    DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
    setNotificationHandler: vi.fn(),
    setNotificationChannelAsync: vi.fn(async () => ({})),
    setNotificationCategoriesAsync: vi.fn(async () => {}),
    getPermissionsAsync: vi.fn(async () => ({ status: 'granted', canAskAgain: true })),
    scheduleNotificationAsync: vi.fn<
      (input: {
        identifier: string;
        content: {
          title: string;
          body: string;
          data: Record<string, unknown>;
          categoryIdentifier?: string;
        };
        trigger: unknown;
      }) => Promise<string>
    >(async () => 'notif-id'),
    cancelScheduledNotificationAsync: vi.fn(async () => {}),
    dismissNotificationAsync: vi.fn(async () => {}),
    getLastNotificationResponse: vi.fn((): unknown => null),
    clearLastNotificationResponse: vi.fn(),
    registerTaskAsync: vi.fn(async () => null),
    addNotificationResponseReceivedListener: vi.fn((cb: (r: any) => void) => {
      responseListeners.push(cb);
      return {
        remove: vi.fn(() => {
          const idx = responseListeners.indexOf(cb);
          if (idx >= 0) responseListeners.splice(idx, 1);
        }),
      };
    }),
  };

  const taskManager = {
    defineTask: vi.fn((name: string, fn: (...args: any[]) => any) => {
      definedTasks.set(name, fn);
    }),
  };

  const reactNative = {
    Platform: { OS: 'android' },
    Linking: { openSettings: vi.fn(async () => {}) },
    AppState: {
      addEventListener: vi.fn((_: string, cb: (s: string) => void) => {
        appStateListeners.push(cb);
        return {
          remove: vi.fn(() => {
            const idx = appStateListeners.indexOf(cb);
            if (idx >= 0) appStateListeners.splice(idx, 1);
          }),
        };
      }),
    },
  };

  const secureStore = {
    getItemAsync: vi.fn<(key: string) => Promise<string | null>>(async () => null),
    setItemAsync: vi.fn<(key: string, val: string) => Promise<void>>(async () => {}),
    deleteItemAsync: vi.fn<(key: string) => Promise<void>>(async () => {}),
  };

  const client = {
    DEVICE_PUSH_TOKEN_KEY: 'synx_device_push_token',
    apiClient: {
      // A task that isn't saved on the phone is looked up in its list first.
      // By default the server's list has no such task.
      get: vi.fn(async (): Promise<any> => ({ data: { todos: [] } })),
      post: vi.fn(),
      put: vi.fn(),
      delete: vi.fn(),
    },
    readMobileAccountStore: vi.fn(async () => {
      const raw = await secureStore.getItemAsync('synx_accounts_store');
      if (!raw) return { activeUserId: null, accounts: [] };
      try {
        return JSON.parse(raw);
      } catch {
        return { activeUserId: null, accounts: [] };
      }
    }),
    resolveAccountRequestAuth: vi.fn(async (accountUserId?: string) => {
      if (!accountUserId) return { isNonActiveAccount: false };
      const raw = await secureStore.getItemAsync('synx_accounts_store');
      if (!raw) return { isNonActiveAccount: false, accountUserId };
      try {
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed !== 'object' || parsed === null) {
          return { isNonActiveAccount: false, accountUserId };
        }
        const activeUserId = 'activeUserId' in parsed ? parsed.activeUserId : undefined;
        const accounts =
          'accounts' in parsed && Array.isArray(parsed.accounts) ? parsed.accounts : [];
        if (typeof activeUserId !== 'string' || activeUserId === accountUserId) {
          return { isNonActiveAccount: false, accountUserId };
        }
        const match = accounts.find(
          (a): a is { userId: string; accessToken?: string } =>
            typeof a === 'object' && a !== null && 'userId' in a && a.userId === accountUserId,
        );
        if (!match?.accessToken) {
          return { isNonActiveAccount: true, accountUserId };
        }
        return {
          headers: { Authorization: `Bearer ${match.accessToken}` },
          skipAuthRefresh: true,
          isNonActiveAccount: true,
          accountUserId,
        };
      } catch {
        return { isNonActiveAccount: false, accountUserId };
      }
    }),
    executeWithAccountAuth: vi.fn(
      async (
        auth: { headers?: { Authorization: string }; skipAuthRefresh?: boolean },
        fn: (cfg?: {
          headers?: { Authorization: string };
          skipAuthRefresh?: boolean;
        }) => Promise<unknown>,
      ) => {
        const cfg =
          auth?.skipAuthRefresh || auth?.headers
            ? {
                ...(auth.skipAuthRefresh ? { skipAuthRefresh: true } : {}),
                ...(auth.headers ? { headers: auth.headers } : {}),
              }
            : undefined;
        return fn(cfg);
      },
    ),
  };

  const calendar = {
    syncTaskToNativeCalendar: vi.fn(async () => null),
    reconcileTasksWithNativeCalendar: vi.fn(async () => 0),
  };

  const widgetSync = {
    syncAllWidgets: vi.fn(async () => {}),
  };

  const listNames = {
    getCachedListName: vi.fn(() => 'Work'),
  };

  return {
    storage,
    definedTasks,
    responseListeners,
    appStateListeners,
    asyncStorage,
    notifications,
    taskManager,
    reactNative,
    secureStore,
    client,
    calendar,
    widgetSync,
    listNames,
  };
});

vi.mock('@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('../node_modules/@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('expo-notifications', () => mocks.notifications);
vi.mock('../node_modules/expo-notifications', () => mocks.notifications);
vi.mock('expo-task-manager', () => mocks.taskManager);
vi.mock('../node_modules/expo-task-manager', () => mocks.taskManager);
vi.mock('expo-secure-store', () => mocks.secureStore);
vi.mock('../node_modules/expo-secure-store', () => mocks.secureStore);
vi.mock('react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native', () => mocks.reactNative);
vi.mock('../mobile/src/api/client', () => mocks.client);
vi.mock('../mobile/src/services/calendar', () => mocks.calendar);
vi.mock('../mobile/src/services/widgetSync', () => mocks.widgetSync);
vi.mock('../mobile/src/services/listNames', () => mocks.listNames);
vi.mock('../mobile/src/services/storage', () => ({
  QUERY_CACHE_STORAGE_KEY: 'REACT_QUERY_OFFLINE_CACHE',
}));

import {
  DEFAULT_REMINDER_SNOOZE_MS,
  REMINDER_ACTION_COMPLETE,
  REMINDER_ACTION_SNOOZE,
  REMINDER_NOTIFICATION_CATEGORY,
  SUBTASK_CONFIRM_NOTIFICATION_CATEGORY,
  REMINDER_ACTION_COMPLETE_ALL,
  REMINDER_ACTION_COMPLETE_PARENT_ONLY,
  REMINDER_ACTION_CANCEL_SUBTASK_PROMPT,
  computeSnoozedReminderAt,
  extractNotificationTapTarget,
  extractReminderNotificationActionPayload,
  reminderNotificationIdentifier,
  type TodoItem,
} from '../shared';
import {
  REMINDER_NOTIFICATION_TASK,
  SYNX_OFFLINE_OUTBOX_KEY,
  SYNX_PENDING_NOTIFICATION_OPS_KEY,
  drainAndReplayPendingNotificationOps,
  ensureAndroidReminderChannel,
  ensureReminderNotificationCategory,
  handleReminderNotificationAction,
  resetNotificationActionDedupForTests,
  startNotificationResponseService,
} from '../mobile/src/services/notifications';
import {
  resetTaskCompleteRequestsForTests,
  subscribeToTaskCompleteRequests,
} from '../mobile/src/services/taskCompleteRequests';
import {
  SUBTASK_PROMPT_NOTIFICATION_KIND,
  buildCompleteTaskDeepLink,
  extractSubtaskPromptNotificationTap,
  parseDeepLinkUrl,
  subtaskPromptNotificationIdentifier,
  APP_UPDATE_NOTIFICATION_CHANNEL,
  APP_UPDATE_NOTIFICATION_KIND_OTA,
  APP_UPDATE_NOTIFICATION_KIND_NATIVE,
} from '../shared';
import {
  subscribeToUpdateNotificationRequests,
  resetUpdateNotificationRequestsForTests,
} from '../mobile/src/services/updateNotificationRequests';

describe('mobile reminder notification Complete & Snooze actions (#110)', () => {
  beforeEach(() => {
    mocks.storage.clear();
    mocks.responseListeners.length = 0;
    mocks.appStateListeners.length = 0;
    resetNotificationActionDedupForTests();
    vi.clearAllMocks();
    mocks.client.apiClient.get.mockReset();
    mocks.client.apiClient.get.mockImplementation(async () => ({ data: { todos: [] } }));
    mocks.client.apiClient.post.mockReset();
    mocks.client.apiClient.put.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registers reminder and subtask categories via setNotificationCategoriesAsync', async () => {
    await ensureReminderNotificationCategory();

    expect(mocks.notifications.setNotificationCategoriesAsync).toHaveBeenCalledTimes(1);
    expect(mocks.notifications.setNotificationCategoriesAsync).toHaveBeenCalledWith([
      {
        identifier: REMINDER_NOTIFICATION_CATEGORY,
        actions: [
          {
            identifier: REMINDER_ACTION_COMPLETE,
            buttonTitle: 'Complete',
            options: { opensAppToForeground: false, isAuthenticationRequired: false },
          },
          {
            identifier: REMINDER_ACTION_SNOOZE,
            buttonTitle: 'Snooze',
            options: { opensAppToForeground: false, isAuthenticationRequired: false },
          },
        ],
      },
      {
        identifier: SUBTASK_CONFIRM_NOTIFICATION_CATEGORY,
        actions: [
          {
            identifier: REMINDER_ACTION_COMPLETE_ALL,
            buttonTitle: 'Complete all',
            options: { opensAppToForeground: false, isAuthenticationRequired: false },
          },
          {
            identifier: REMINDER_ACTION_COMPLETE_PARENT_ONLY,
            buttonTitle: 'Keep subtasks',
            options: { opensAppToForeground: false, isAuthenticationRequired: false },
          },
          {
            identifier: REMINDER_ACTION_CANCEL_SUBTASK_PROMPT,
            buttonTitle: 'Cancel',
            options: { opensAppToForeground: false, isAuthenticationRequired: false },
          },
        ],
      },
    ]);
  });

  it('extracts action payloads from both interactive NotificationResponse and Android dataString bundles', () => {
    const interactive = extractReminderNotificationActionPayload({
      actionIdentifier: REMINDER_ACTION_COMPLETE,
      notification: {
        date: 1_700_000_000_000,
        request: {
          identifier: 'reminder_todo-1',
          content: {
            title: 'Work',
            body: 'Submit report',
            data: { todoId: 'todo-1', listId: 'list-1' },
          },
        },
      },
    });
    expect(interactive).toEqual({
      actionIdentifier: REMINDER_ACTION_COMPLETE,
      notificationId: 'reminder_todo-1',
      todoId: 'todo-1',
      listId: 'list-1',
      title: 'Work',
      body: 'Submit report',
    });

    const fromDataString = extractReminderNotificationActionPayload({
      actionIdentifier: REMINDER_ACTION_SNOOZE,
      notification: {
        date: 1_700_000_005_000,
        request: {
          identifier: 'reminder_todo-2',
          content: {
            title: 'Home',
            body: 'Call vet',
            dataString: JSON.stringify({ listId: 'list-2' }),
          },
        },
      },
    });
    expect(fromDataString).toEqual({
      actionIdentifier: REMINDER_ACTION_SNOOZE,
      notificationId: 'reminder_todo-2',
      todoId: 'todo-2',
      listId: 'list-2',
      title: 'Home',
      body: 'Call vet',
    });

    const defaultTap = extractReminderNotificationActionPayload({
      actionIdentifier: mocks.notifications.DEFAULT_ACTION_IDENTIFIER,
      notification: {
        request: {
          identifier: 'reminder_todo-1',
          content: { data: { todoId: 'todo-1', listId: 'list-1' } },
        },
      },
    });
    expect(defaultTap).toBeNull();
  });

  it('handles Complete action online without opening the app, updating cache, calendar, and widgets', async () => {
    const qc = new QueryClient();
    const initialTodo: TodoItem = {
      id: 'todo-1',
      listId: 'list-1',
      text: 'Submit report',
      completed: false,
      createdAt: 1000,
      priority: 'high',
      reminderAt: 2000,
      reminderSent: true,
      recurrence: 'none',
    };
    const updatedTodo: TodoItem = { ...initialTodo, completed: true };
    qc.setQueryData(['todos', 'list-1'], [initialTodo]);

    mocks.client.apiClient.get.mockResolvedValueOnce({
      data: { todos: [initialTodo] },
    });
    mocks.client.apiClient.post.mockResolvedValueOnce({
      data: { success: true, todo: updatedTodo, rescheduled: false },
    });

    const handled = await handleReminderNotificationAction(
      {
        actionIdentifier: REMINDER_ACTION_COMPLETE,
        notification: {
          date: 1_700_000_010_000,
          request: {
            identifier: reminderNotificationIdentifier('todo-1'),
            content: {
              title: 'Work',
              body: 'Submit report',
              data: { todoId: 'todo-1', listId: 'list-1' },
            },
          },
        },
      },
      qc,
    );

    expect(handled).toBe(true);
    expect(mocks.notifications.dismissNotificationAsync).toHaveBeenCalledWith('reminder_todo-1');
    expect(mocks.notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith('todo-1');
    expect(mocks.notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith(
      'reminder_todo-1',
    );
    expect(mocks.client.apiClient.post).toHaveBeenCalledWith('/api/v1/todos/todo-1/completed', {
      completed: true,
    });
    expect(qc.getQueryData<TodoItem[]>(['todos', 'list-1'])?.[0].completed).toBe(true);
    expect(mocks.calendar.syncTaskToNativeCalendar).toHaveBeenCalledWith(updatedTodo, {
      listName: 'Work',
    });
    expect(mocks.widgetSync.syncAllWidgets).toHaveBeenCalledWith(qc);
    expect(mocks.storage.has(SYNX_PENDING_NOTIFICATION_OPS_KEY)).toBe(false);
  });

  it('queues offline Complete actions and replays them when reconnected', async () => {
    const qcOffline = new QueryClient();
    const offlineTodo: TodoItem = {
      id: 'todo-offline',
      listId: 'list-1',
      text: 'Offline task',
      completed: false,
      createdAt: 1000,
      priority: 'none',
      reminderSent: true,
      recurrence: 'none',
    };
    qcOffline.setQueryData(['todos', 'list-1'], [offlineTodo]);
    mocks.client.apiClient.get.mockRejectedValueOnce(new Error('Network Error'));
    mocks.client.apiClient.post.mockRejectedValueOnce(new Error('Network Error'));

    const handled = await handleReminderNotificationAction(
      {
        actionIdentifier: REMINDER_ACTION_COMPLETE,
        notification: {
          date: 1_700_000_020_000,
          request: {
            identifier: 'reminder_todo-offline',
            content: {
              title: 'Work',
              body: 'Offline task',
              data: { todoId: 'todo-offline', listId: 'list-1' },
            },
          },
        },
      },
      qcOffline,
    );

    expect(handled).toBe(true);
    const queuedRaw = mocks.storage.get(SYNX_OFFLINE_OUTBOX_KEY);
    expect(queuedRaw).toBeDefined();
    expect(JSON.parse(queuedRaw!)).toMatchObject([
      {
        kind: 'complete',
        todoId: 'todo-offline',
        listId: 'list-1',
        payload: { completed: true, source: 'notification' },
      },
    ]);

    const serverTodo: TodoItem = {
      id: 'todo-offline',
      listId: 'list-1',
      text: 'Offline task',
      completed: true,
      createdAt: 1000,
      priority: 'none',
      reminderSent: true,
      recurrence: 'none',
    };
    mocks.client.apiClient.get.mockResolvedValueOnce({
      data: { todos: [{ ...serverTodo, completed: false }] },
    });
    mocks.client.apiClient.post.mockResolvedValueOnce({
      data: { success: true, todo: serverTodo, rescheduled: false },
    });

    const qc = new QueryClient();
    await drainAndReplayPendingNotificationOps(qc);

    expect(mocks.client.apiClient.post).toHaveBeenLastCalledWith(
      '/api/v1/todos/todo-offline/completed',
      expect.objectContaining({
        completed: true,
        source: 'notification',
      }),
    );
    expect(mocks.storage.has(SYNX_OFFLINE_OUTBOX_KEY)).toBe(false);
    expect(mocks.storage.has(SYNX_PENDING_NOTIFICATION_OPS_KEY)).toBe(false);
    expect(mocks.calendar.reconcileTasksWithNativeCalendar).toHaveBeenCalledWith(
      [serverTodo],
      expect.any(Function),
    );
    expect(mocks.widgetSync.syncAllWidgets).toHaveBeenCalledWith(qc);
  });

  it('handles Snooze online (10 minutes) and offline replay including overdue mark-reminder-sent', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    const expectedSnoozeAt = computeSnoozedReminderAt(1_700_000_000_000);
    expect(expectedSnoozeAt).toBe(1_700_000_000_000 + DEFAULT_REMINDER_SNOOZE_MS);

    mocks.client.apiClient.put.mockResolvedValueOnce({
      data: {
        success: true,
        todo: {
          id: 'todo-snooze',
          listId: 'list-1',
          text: 'Water plants',
          completed: false,
          createdAt: 1000,
          priority: 'low',
          reminderAt: expectedSnoozeAt,
          reminderSent: false,
          recurrence: 'none',
        },
      },
    });

    const qc = new QueryClient();
    await handleReminderNotificationAction(
      {
        actionIdentifier: REMINDER_ACTION_SNOOZE,
        notification: {
          date: 1_700_000_000_000,
          request: {
            identifier: 'reminder_todo-snooze',
            content: {
              title: 'Home',
              body: 'Water plants',
              data: { todoId: 'todo-snooze', listId: 'list-1' },
            },
          },
        },
      },
      qc,
    );

    expect(mocks.notifications.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        identifier: 'reminder_todo-snooze',
        content: expect.objectContaining({
          title: 'Home',
          body: 'Water plants',
          categoryIdentifier: REMINDER_NOTIFICATION_CATEGORY,
          data: expect.objectContaining({ todoId: 'todo-snooze', listId: 'list-1' }),
        }),
        trigger: expect.objectContaining({
          date: new Date(expectedSnoozeAt),
        }),
      }),
    );
    expect(mocks.client.apiClient.put).toHaveBeenCalledWith('/api/v1/todos/todo-snooze', {
      reminderAt: expectedSnoozeAt,
    });

    // Now test offline snooze that replays after the 10-minute snooze timestamp already passed
    resetNotificationActionDedupForTests();
    nowSpy.mockReturnValue(1_700_000_100_000);
    const offlineSnoozeAt = computeSnoozedReminderAt(1_700_000_100_000);
    mocks.client.apiClient.put.mockRejectedValueOnce(new Error('Offline'));

    await handleReminderNotificationAction({
      actionIdentifier: REMINDER_ACTION_SNOOZE,
      notification: {
        date: 1_700_000_100_000,
        request: {
          identifier: 'reminder_todo-snooze-offline',
          content: {
            title: 'Home',
            body: 'Offline snooze',
            data: { todoId: 'todo-snooze-offline', listId: 'list-1' },
          },
        },
      },
    });

    expect(mocks.notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(2);
    expect(mocks.storage.has(SYNX_OFFLINE_OUTBOX_KEY)).toBe(true);

    // Advance time past offlineSnoozeAt when connectivity returns
    nowSpy.mockReturnValue(offlineSnoozeAt + 60_000);
    const snoozedServerTodo: TodoItem = {
      id: 'todo-snooze-offline',
      listId: 'list-1',
      text: 'Offline snooze',
      completed: false,
      createdAt: 1000,
      priority: 'none',
      reminderAt: offlineSnoozeAt,
      reminderSent: true,
      recurrence: 'none',
    };
    mocks.client.apiClient.get.mockResolvedValueOnce({
      data: { todos: [{ ...snoozedServerTodo, reminderSent: false }] },
    });
    mocks.client.apiClient.put.mockResolvedValueOnce({
      data: { success: true, todo: { ...snoozedServerTodo, reminderSent: false } },
    });
    mocks.client.apiClient.post.mockResolvedValueOnce({
      data: { success: true, todo: snoozedServerTodo },
    });

    await drainAndReplayPendingNotificationOps(qc);

    expect(mocks.client.apiClient.put).toHaveBeenLastCalledWith(
      '/api/v1/todos/todo-snooze-offline',
      {
        reminderAt: offlineSnoozeAt,
      },
    );
    expect(mocks.client.apiClient.post).toHaveBeenLastCalledWith(
      '/api/v1/todos/todo-snooze-offline/mark-reminder-sent',
    );
    expect(mocks.storage.has(SYNX_OFFLINE_OUTBOX_KEY)).toBe(false);
    expect(mocks.storage.has(SYNX_PENDING_NOTIFICATION_OPS_KEY)).toBe(false);
  });

  it('snoozes a repeating task locally without shifting server or cached recurrence time when later completed', async () => {
    const nineAm = Date.UTC(2026, 10, 14, 9, 0, 0);
    const nineTenAm = Date.UTC(2026, 10, 14, 9, 10, 0);
    const nextDayNineAm = Date.UTC(2026, 10, 15, 9, 0, 0);
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(nineAm);

    const qc = new QueryClient();
    const initialRepeatTodo: TodoItem = {
      id: 'todo-repeat',
      listId: 'list-1',
      text: 'Take vitamins',
      completed: false,
      createdAt: 1000,
      priority: 'medium',
      reminderAt: nineAm,
      reminderSent: true,
      recurrence: 'daily',
    };
    qc.setQueryData<TodoItem[]>(['todos', 'list-1'], [initialRepeatTodo]);

    await handleReminderNotificationAction(
      {
        actionIdentifier: REMINDER_ACTION_SNOOZE,
        notification: {
          date: nineAm,
          request: {
            identifier: 'reminder_todo-repeat',
            content: {
              title: 'Health',
              body: 'Take vitamins',
              data: { todoId: 'todo-repeat', listId: 'list-1', recurrence: 'daily' },
            },
          },
        },
      },
      qc,
    );

    expect(mocks.notifications.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        identifier: 'reminder_todo-repeat',
        content: expect.objectContaining({
          data: expect.objectContaining({
            todoId: 'todo-repeat',
            listId: 'list-1',
            recurrence: 'daily',
          }),
        }),
        trigger: expect.objectContaining({
          date: new Date(nineTenAm),
        }),
      }),
    );
    expect(mocks.client.apiClient.put).not.toHaveBeenCalled();
    expect(mocks.storage.has(SYNX_PENDING_NOTIFICATION_OPS_KEY)).toBe(false);
    expect(qc.getQueryData<TodoItem[]>(['todos', 'list-1'])?.[0]?.reminderAt).toBe(nineAm);

    // Completing the snoozed repeating task at 9:10 keeps tomorrow's schedule at 9:00 AM
    resetNotificationActionDedupForTests();
    nowSpy.mockReturnValue(nineTenAm);
    const serverNextTodo: TodoItem = {
      ...initialRepeatTodo,
      completed: false,
      reminderAt: nextDayNineAm,
      reminderSent: false,
    };
    mocks.client.apiClient.get.mockResolvedValueOnce({
      data: { todos: [initialRepeatTodo] },
    });
    mocks.client.apiClient.post.mockImplementationOnce(async () => {
      const optimisticTodos = qc.getQueryData<TodoItem[]>(['todos', 'list-1']);
      expect(optimisticTodos?.[0]?.reminderAt).toBe(nextDayNineAm);
      return {
        data: { success: true, todo: serverNextTodo, rescheduled: true },
      };
    });

    await handleReminderNotificationAction(
      {
        actionIdentifier: REMINDER_ACTION_COMPLETE,
        notification: {
          date: nineTenAm,
          request: {
            identifier: 'reminder_todo-repeat',
            content: {
              title: 'Health',
              body: 'Take vitamins',
              data: { todoId: 'todo-repeat', listId: 'list-1', recurrence: 'daily' },
            },
          },
        },
      },
      qc,
    );

    expect(mocks.client.apiClient.post).toHaveBeenCalledWith(
      '/api/v1/todos/todo-repeat/completed',
      {
        completed: true,
        expectedReminderAt: nineAm,
      },
    );
    expect(qc.getQueryData<TodoItem[]>(['todos', 'list-1'])?.[0]?.reminderAt).toBe(nextDayNineAm);

    // Headless snooze (without QueryClient) also respects recurrence in notification data
    resetNotificationActionDedupForTests();
    nowSpy.mockReturnValue(nineAm);
    mocks.client.apiClient.put.mockClear();
    await handleReminderNotificationAction({
      actionIdentifier: REMINDER_ACTION_SNOOZE,
      notification: {
        date: nineAm + 1,
        request: {
          identifier: 'reminder_todo-repeat-headless',
          content: {
            title: 'Health',
            body: 'Daily stretch',
            data: { todoId: 'todo-repeat-headless', listId: 'list-1', recurrence: 'daily' },
          },
        },
      },
    });
    expect(mocks.client.apiClient.put).not.toHaveBeenCalled();
  });

  it('registers the headless TaskManager task and starts listeners in App + background worker', async () => {
    const taskFn = mocks.definedTasks.get(REMINDER_NOTIFICATION_TASK);
    expect(taskFn).toBeTypeOf('function');

    const qc = new QueryClient();
    const stop = startNotificationResponseService(qc);
    expect(mocks.notifications.registerTaskAsync).toHaveBeenCalledWith(REMINDER_NOTIFICATION_TASK);
    expect(mocks.responseListeners).toHaveLength(1);
    stop();

    // Also verifies App and background task wiring stay connected
    expect(appSource).toContain('startNotificationResponseService');
    expect(bgTaskSource).toContain('drainAndReplayPendingNotificationOps');
    expect(serverSource).toContain('REMINDER_NOTIFICATION_CATEGORY');
  });

  it('uses the configured snooze duration from storage for one-time and repeating snoozes and falls back to 10m (#211)', async () => {
    const baseTime = Date.UTC(2026, 10, 15, 10, 0, 0);
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(baseTime);

    // 1. One-time task snoozes using 30-minute preset cached in AsyncStorage
    mocks.storage.set('SYNX_REMINDER_SNOOZE_MINUTES', '30');
    const expected30 = computeSnoozedReminderAt(baseTime, 30 * 60 * 1000);
    mocks.client.apiClient.put.mockResolvedValueOnce({
      data: {
        success: true,
        todo: {
          id: 'todo-30m',
          listId: 'list-1',
          text: 'Preset snooze',
          completed: false,
          createdAt: 1000,
          priority: 'none',
          reminderAt: expected30,
          reminderSent: false,
          recurrence: 'none',
        },
      },
    });

    await handleReminderNotificationAction({
      actionIdentifier: REMINDER_ACTION_SNOOZE,
      notification: {
        date: baseTime,
        request: {
          identifier: 'reminder_todo-30m',
          content: {
            title: 'Work',
            body: 'Preset snooze',
            data: { todoId: 'todo-30m', listId: 'list-1' },
          },
        },
      },
    });

    expect(mocks.notifications.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        identifier: 'reminder_todo-30m',
        trigger: expect.objectContaining({ date: new Date(expected30) }),
      }),
    );
    expect(mocks.client.apiClient.put).toHaveBeenCalledWith('/api/v1/todos/todo-30m', {
      reminderAt: expected30,
    });

    // 2. Repeating task uses custom 45-minute snooze locally without updating server reminderAt
    resetNotificationActionDedupForTests();
    nowSpy.mockReturnValue(baseTime + 1000);
    mocks.client.apiClient.put.mockClear();
    mocks.storage.set('SYNX_REMINDER_SNOOZE_MINUTES', '45');
    const expected45 = computeSnoozedReminderAt(baseTime + 1000, 45 * 60 * 1000);

    await handleReminderNotificationAction({
      actionIdentifier: REMINDER_ACTION_SNOOZE,
      notification: {
        date: baseTime + 1000,
        request: {
          identifier: 'reminder_todo-45m-repeat',
          content: {
            title: 'Health',
            body: 'Stretch',
            data: { todoId: 'todo-45m-repeat', listId: 'list-1', recurrence: 'daily' },
          },
        },
      },
    });

    expect(mocks.notifications.scheduleNotificationAsync).toHaveBeenLastCalledWith(
      expect.objectContaining({
        identifier: 'reminder_todo-45m-repeat',
        trigger: expect.objectContaining({ date: new Date(expected45) }),
      }),
    );
    expect(mocks.client.apiClient.put).not.toHaveBeenCalled();

    // 3. Invalid cached duration falls back safely to default 10 minutes
    resetNotificationActionDedupForTests();
    nowSpy.mockReturnValue(baseTime + 2000);
    mocks.storage.set('SYNX_REMINDER_SNOOZE_MINUTES', '9999');
    const expectedFallback10 = computeSnoozedReminderAt(
      baseTime + 2000,
      DEFAULT_REMINDER_SNOOZE_MS,
    );
    mocks.client.apiClient.put.mockResolvedValueOnce({
      data: {
        success: true,
        todo: {
          id: 'todo-fallback',
          listId: 'list-1',
          text: 'Fallback',
          completed: false,
          createdAt: 1000,
          priority: 'none',
          reminderAt: expectedFallback10,
          reminderSent: false,
          recurrence: 'none',
        },
      },
    });

    await handleReminderNotificationAction({
      actionIdentifier: REMINDER_ACTION_SNOOZE,
      notification: {
        date: baseTime + 2000,
        request: {
          identifier: 'reminder_todo-fallback',
          content: {
            title: 'Work',
            body: 'Fallback',
            data: { todoId: 'todo-fallback', listId: 'list-1' },
          },
        },
      },
    });

    expect(mocks.client.apiClient.put).toHaveBeenCalledWith('/api/v1/todos/todo-fallback', {
      reminderAt: expectedFallback10,
    });
  });
});

describe('reminder Complete on a task with open subtasks asks in the app first (#225)', () => {
  const appState = mocks.reactNative.AppState as typeof mocks.reactNative.AppState & {
    currentState?: string;
  };

  function makeTodo(overrides: Partial<TodoItem> & Pick<TodoItem, 'id'>): TodoItem {
    return {
      listId: 'list-1',
      text: `Task ${overrides.id}`,
      completed: false,
      createdAt: 1000,
      priority: 'none',
      reminderSent: true,
      recurrence: 'none',
      ...overrides,
    };
  }

  function completeEvent(todoId: string, date: number, listId = 'list-1') {
    return {
      actionIdentifier: REMINDER_ACTION_COMPLETE,
      notification: {
        date,
        request: {
          identifier: reminderNotificationIdentifier(todoId),
          content: { title: 'Work', body: 'Reminder', data: { todoId, listId } },
        },
      },
    };
  }

  const parent = makeTodo({ id: 'parent-1', text: 'Pack for trip' });
  const openSub = makeTodo({ id: 'sub-1', parentId: 'parent-1', text: 'Socks' });
  const openSub2 = makeTodo({ id: 'sub-2', parentId: 'parent-1', text: 'Charger' });
  const doneSub = makeTodo({
    id: 'sub-3',
    parentId: 'parent-1',
    text: 'Passport',
    completed: true,
  });

  beforeEach(() => {
    mocks.storage.clear();
    mocks.responseListeners.length = 0;
    mocks.appStateListeners.length = 0;
    resetNotificationActionDedupForTests();
    resetTaskCompleteRequestsForTests();
    vi.clearAllMocks();
    mocks.client.apiClient.get.mockReset();
    mocks.client.apiClient.get.mockImplementation(async () => ({ data: { todos: [] } }));
    mocks.client.apiClient.post.mockReset();
    mocks.client.apiClient.put.mockReset();
    appState.currentState = 'background';
  });

  afterEach(() => {
    delete appState.currentState;
  });

  it('does not post or check anything off; shows a follow-up notification that opens the question', async () => {
    const qc = new QueryClient();
    qc.setQueryData(['todos', 'list-1'], [parent, openSub, openSub2, doneSub]);
    mocks.client.apiClient.get.mockResolvedValueOnce({
      data: { todos: [parent, openSub, openSub2, doneSub] },
    });

    const handled = await handleReminderNotificationAction(
      completeEvent('parent-1', 1_700_100_000_000),
      qc,
    );

    expect(handled).toBe(true);
    expect(mocks.client.apiClient.post).not.toHaveBeenCalled();
    expect(mocks.storage.has(SYNX_PENDING_NOTIFICATION_OPS_KEY)).toBe(false);
    // What the app shows: the parent and its subtasks are all still open.
    const cached = qc.getQueryData<TodoItem[]>(['todos', 'list-1'])!;
    expect(cached.find((t) => t.id === 'parent-1')?.completed).toBe(false);
    expect(cached.find((t) => t.id === 'sub-1')?.completed).toBe(false);
    expect(cached.find((t) => t.id === 'sub-2')?.completed).toBe(false);
    // The reminder itself is dismissed, but its schedule is left alone.
    expect(mocks.notifications.dismissNotificationAsync).toHaveBeenCalledWith('reminder_parent-1');
    expect(mocks.notifications.cancelScheduledNotificationAsync).not.toHaveBeenCalled();

    expect(mocks.notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    const scheduled = mocks.notifications.scheduleNotificationAsync.mock.calls[0][0];
    expect(scheduled.identifier).toBe(subtaskPromptNotificationIdentifier('parent-1'));
    expect(scheduled.content.title).toBe('Finish "Pack for trip"?');
    expect(scheduled.content.body).toBe(
      'It still has 2 open subtasks. Tap to choose whether to complete them too.',
    );
    expect(scheduled.content.data).toEqual({
      kind: SUBTASK_PROMPT_NOTIFICATION_KIND,
      todoId: 'parent-1',
      listId: 'list-1',
    });
    // Uses the inline subtask confirm category (Complete all / Parent only / Cancel), and shows right away.
    expect(scheduled.content.categoryIdentifier).toBe(SUBTASK_CONFIRM_NOTIFICATION_CATEGORY);
    expect(scheduled.trigger).toEqual({ channelId: 'task_reminders' });
  });

  it("tapping the follow-up notification opens the task's list and asks Yes / No / Cancel", async () => {
    const opened: string[] = [];
    const tap = {
      actionIdentifier: mocks.notifications.DEFAULT_ACTION_IDENTIFIER,
      notification: {
        date: 1_700_100_001_000,
        request: {
          identifier: subtaskPromptNotificationIdentifier('parent-1'),
          content: {
            title: 'Finish?',
            data: { kind: SUBTASK_PROMPT_NOTIFICATION_KIND, todoId: 'parent-1', listId: 'list-1' },
          },
        },
      },
    };
    expect(extractSubtaskPromptNotificationTap(tap)).toEqual({
      notificationId: 'subtask_prompt_parent-1',
      todoId: 'parent-1',
      listId: 'list-1',
    });
    // A plain "received" event (no action) is not a tap.
    expect(extractSubtaskPromptNotificationTap({ notification: tap.notification })).toBeNull();

    // The tap that launches the app can land before navigation subscribes; it is held for it.
    const handled = await handleReminderNotificationAction(tap);
    expect(handled).toBe(true);
    const unsubscribe = subscribeToTaskCompleteRequests((url) => opened.push(url));
    expect(opened).toEqual([buildCompleteTaskDeepLink('list-1', 'parent-1')]);
    expect(parseDeepLinkUrl(opened[0])).toEqual({
      listId: 'list-1',
      taskId: 'parent-1',
      action: 'completeTask',
    });
    expect(mocks.client.apiClient.post).not.toHaveBeenCalled();

    // The same tap delivered twice (listener + launch response) only opens once.
    await handleReminderNotificationAction(tap);
    expect(opened).toHaveLength(1);
    unsubscribe();
  });

  it('opens the question for a follow-up tap that launched the app before the listener existed', async () => {
    const opened: string[] = [];
    const unsubscribe = subscribeToTaskCompleteRequests((url) => opened.push(url));
    mocks.notifications.getLastNotificationResponse.mockReturnValueOnce({
      actionIdentifier: mocks.notifications.DEFAULT_ACTION_IDENTIFIER,
      notification: {
        date: 1_700_100_001_500,
        request: {
          identifier: subtaskPromptNotificationIdentifier('parent-1'),
          content: {
            data: { kind: SUBTASK_PROMPT_NOTIFICATION_KIND, todoId: 'parent-1', listId: 'list-1' },
          },
        },
      },
    });

    const stop = startNotificationResponseService(new QueryClient());
    await vi.waitFor(() => expect(opened).toHaveLength(1));

    expect(opened[0]).toBe(buildCompleteTaskDeepLink('list-1', 'parent-1'));
    expect(mocks.notifications.clearLastNotificationResponse).toHaveBeenCalledTimes(1);
    stop();
    unsubscribe();
  });

  it('goes straight to the in-app question when the app is already open', async () => {
    appState.currentState = 'active';
    const opened: string[] = [];
    const unsubscribe = subscribeToTaskCompleteRequests((url) => opened.push(url));
    const qc = new QueryClient();
    qc.setQueryData(['todos', 'list-1'], [parent, openSub]);
    mocks.client.apiClient.get.mockResolvedValueOnce({
      data: { todos: [parent, openSub] },
    });

    await handleReminderNotificationAction(completeEvent('parent-1', 1_700_100_002_000), qc);

    expect(opened).toEqual([buildCompleteTaskDeepLink('list-1', 'parent-1')]);
    expect(mocks.notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(mocks.client.apiClient.post).not.toHaveBeenCalled();
    expect(qc.getQueryData<TodoItem[]>(['todos', 'list-1'])?.[0].completed).toBe(false);
    unsubscribe();
  });

  it('decides from the saved cache when the action runs with the app closed', async () => {
    mocks.storage.set(
      'REACT_QUERY_OFFLINE_CACHE',
      JSON.stringify({
        clientState: {
          queries: [
            { queryKey: ['lists'], state: { data: [] } },
            { queryKey: ['todos', 'list-1'], state: { data: [parent, openSub] } },
          ],
        },
      }),
    );
    mocks.client.apiClient.get.mockRejectedValueOnce(new Error('Network Error'));

    await handleReminderNotificationAction(completeEvent('parent-1', 1_700_100_003_000));

    expect(mocks.client.apiClient.post).not.toHaveBeenCalled();
    expect(mocks.notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    expect(mocks.storage.has(SYNX_PENDING_NOTIFICATION_OPS_KEY)).toBe(false);
  });

  it('still checks off plain tasks, finished-subtask parents, and repeating parents directly', async () => {
    const qc = new QueryClient();
    const solo = makeTodo({ id: 'solo' });
    const allDoneParent = makeTodo({ id: 'done-parent' });
    const allDoneSub = makeTodo({ id: 'done-sub', parentId: 'done-parent', completed: true });
    const repeating = makeTodo({ id: 'daily', recurrence: 'daily', reminderAt: 1_700_000_000_000 });
    const repeatingSub = makeTodo({ id: 'daily-sub', parentId: 'daily' });
    qc.setQueryData(
      ['todos', 'list-1'],
      [solo, allDoneParent, allDoneSub, repeating, repeatingSub],
    );
    mocks.client.apiClient.get.mockResolvedValue({
      data: { todos: [solo, allDoneParent, allDoneSub, repeating, repeatingSub] },
    });
    mocks.client.apiClient.post.mockImplementation(async (url: string) => {
      const id = url.split('/')[4];
      return { data: { todo: { ...makeTodo({ id }), completed: id !== 'daily' } } };
    });

    let date = 1_700_100_010_000;
    for (const id of ['solo', 'done-parent', 'daily']) {
      await handleReminderNotificationAction(completeEvent(id, (date += 1000)), qc);
      expect(mocks.client.apiClient.post).toHaveBeenLastCalledWith(
        `/api/v1/todos/${id}/completed`,
        id === 'daily'
          ? { completed: true, expectedReminderAt: 1_700_000_000_000 }
          : { completed: true },
      );
    }
    expect(mocks.notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    const cached = qc.getQueryData<TodoItem[]>(['todos', 'list-1'])!;
    expect(cached.find((t) => t.id === 'solo')?.completed).toBe(true);
    expect(cached.find((t) => t.id === 'done-parent')?.completed).toBe(true);
    // The repeating parent's open subtask is untouched.
    expect(cached.find((t) => t.id === 'daily-sub')?.completed).toBe(false);
  });

  describe("when the task isn't saved on the phone", () => {
    it('asks the server, and shows the follow-up when it has open subtasks', async () => {
      mocks.client.apiClient.get.mockResolvedValueOnce({
        data: { todos: [parent, openSub, openSub2, doneSub] },
      });

      const handled = await handleReminderNotificationAction(
        completeEvent('parent-1', 1_700_100_020_000),
        new QueryClient(),
      );

      expect(handled).toBe(true);
      expect(mocks.client.apiClient.get).toHaveBeenCalledTimes(1);
      expect((mocks.client.apiClient.get.mock.calls[0] as unknown[])[0]).toBe(
        '/api/v1/todos?listId=list-1',
      );
      expect(mocks.client.apiClient.post).not.toHaveBeenCalled();
      expect(mocks.storage.has(SYNX_PENDING_NOTIFICATION_OPS_KEY)).toBe(false);
      expect(mocks.notifications.dismissNotificationAsync).toHaveBeenCalledWith(
        'reminder_parent-1',
      );
      expect(mocks.notifications.cancelScheduledNotificationAsync).not.toHaveBeenCalled();
      expect(mocks.notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
      const scheduled = mocks.notifications.scheduleNotificationAsync.mock.calls[0][0];
      expect(scheduled.identifier).toBe(subtaskPromptNotificationIdentifier('parent-1'));
      expect(scheduled.content.title).toBe('Finish "Pack for trip"?');
      expect(scheduled.content.body).toBe(
        'It still has 2 open subtasks. Tap to choose whether to complete them too.',
      );
      expect(scheduled.content.data).toEqual({
        kind: SUBTASK_PROMPT_NOTIFICATION_KIND,
        todoId: 'parent-1',
        listId: 'list-1',
      });
    });

    it('opens the in-app question instead when the app is open and the server has open subtasks', async () => {
      appState.currentState = 'active';
      const opened: string[] = [];
      const unsubscribe = subscribeToTaskCompleteRequests((url) => opened.push(url));
      mocks.client.apiClient.get.mockResolvedValueOnce({ data: { todos: [parent, openSub] } });

      await handleReminderNotificationAction(
        completeEvent('parent-1', 1_700_100_021_000),
        new QueryClient(),
      );

      expect(opened).toEqual([buildCompleteTaskDeepLink('list-1', 'parent-1')]);
      expect(mocks.notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
      expect(mocks.client.apiClient.post).not.toHaveBeenCalled();
      unsubscribe();
    });

    it('checks the task off normally when the server has no open subtasks', async () => {
      mocks.client.apiClient.get.mockResolvedValueOnce({ data: { todos: [parent, doneSub] } });
      mocks.client.apiClient.post.mockResolvedValueOnce({
        data: { todo: { ...parent, completed: true } },
      });

      await handleReminderNotificationAction(
        completeEvent('parent-1', 1_700_100_022_000),
        new QueryClient(),
      );

      expect(mocks.client.apiClient.get).toHaveBeenCalledTimes(1);
      expect(mocks.client.apiClient.post).toHaveBeenCalledWith('/api/v1/todos/parent-1/completed', {
        completed: true,
      });
      expect(mocks.notifications.scheduleNotificationAsync).not.toHaveBeenCalled();
      expect(mocks.notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith(
        'reminder_parent-1',
      );
    });

    it('checks the server first even when the task is cached locally, catching newly added open subtasks (#285)', async () => {
      const qc = new QueryClient();
      const staleParent = makeTodo({ id: 'parent-1' });
      qc.setQueryData(['todos', 'list-1'], [staleParent]);
      mocks.client.apiClient.get.mockResolvedValueOnce({
        data: { todos: [parent, openSub] },
      });

      const handled = await handleReminderNotificationAction(
        completeEvent('parent-1', 1_700_100_023_000),
        qc,
      );

      expect(handled).toBe(true);
      expect(mocks.client.apiClient.get).toHaveBeenCalledTimes(1);
      expect(mocks.client.apiClient.post).not.toHaveBeenCalled();
      expect(mocks.notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
      const scheduled = mocks.notifications.scheduleNotificationAsync.mock.calls[0][0];
      expect(scheduled.identifier).toBe(subtaskPromptNotificationIdentifier('parent-1'));
    });

    it('falls back to a clean local copy when offline if the server lookup fails (#285)', async () => {
      const qc = new QueryClient();
      const solo = makeTodo({ id: 'solo' });
      qc.setQueryData(['todos', 'list-1'], [solo]);
      mocks.client.apiClient.get.mockRejectedValueOnce(new Error('Network Error'));
      mocks.client.apiClient.post.mockRejectedValueOnce(new Error('Network Error'));

      const handled = await handleReminderNotificationAction(
        completeEvent('solo', 1_700_100_023_500),
        qc,
      );

      expect(handled).toBe(true);
      expect(mocks.client.apiClient.get).toHaveBeenCalledTimes(1);
      expect(mocks.client.apiClient.post).toHaveBeenCalledTimes(1);
      expect(mocks.storage.has(SYNX_OFFLINE_OUTBOX_KEY)).toBe(true);
    });

    it('handles 409 open_subtasks when completing or replaying by dropping any queued op and prompting (#285)', async () => {
      mocks.storage.set(
        SYNX_PENDING_NOTIFICATION_OPS_KEY,
        JSON.stringify([
          {
            kind: 'complete',
            todoId: 'parent-1',
            listId: 'list-1',
            completed: true,
            at: 1_700_000_000_000,
          },
        ]),
      );
      mocks.client.apiClient.get.mockResolvedValueOnce({
        data: { todos: [parent] },
      });
      mocks.client.apiClient.post.mockRejectedValueOnce({
        response: {
          status: 409,
          data: { code: 'open_subtasks', openSubtaskCount: 2 },
        },
      });

      const qc = new QueryClient();
      const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
      await drainAndReplayPendingNotificationOps(qc);

      expect(mocks.storage.has(SYNX_PENDING_NOTIFICATION_OPS_KEY)).toBe(false);
      expect(invalidateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: ['todos', 'list-1'] }),
      );
      expect(mocks.notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
    });

    it("does not check it off and shows the follow-up when the server can't be reached", async () => {
      mocks.client.apiClient.get.mockRejectedValueOnce(new Error('Network Error'));

      const handled = await handleReminderNotificationAction(
        completeEvent('parent-1', 1_700_100_024_000),
        new QueryClient(),
      );

      expect(handled).toBe(true);
      expect(mocks.client.apiClient.post).not.toHaveBeenCalled();
      // Nothing is queued to complete later either; the user decides in the app.
      expect(mocks.storage.has(SYNX_PENDING_NOTIFICATION_OPS_KEY)).toBe(false);
      expect(mocks.notifications.dismissNotificationAsync).toHaveBeenCalledWith(
        'reminder_parent-1',
      );
      // Later reminders stay scheduled.
      expect(mocks.notifications.cancelScheduledNotificationAsync).not.toHaveBeenCalled();
      expect(mocks.notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
      const scheduled = mocks.notifications.scheduleNotificationAsync.mock.calls[0][0];
      expect(scheduled.identifier).toBe(subtaskPromptNotificationIdentifier('parent-1'));
      expect(scheduled.content.title).toBe('Finish this task?');
      expect(scheduled.content.body).toBe(
        "We couldn't check its subtasks. Tap to finish it in the app.",
      );
      expect(scheduled.content.data).toEqual({
        kind: SUBTASK_PROMPT_NOTIFICATION_KIND,
        todoId: 'parent-1',
        listId: 'list-1',
      });
    });

    it("gives up after a few seconds when the server doesn't answer", async () => {
      vi.useFakeTimers();
      try {
        mocks.client.apiClient.get.mockImplementationOnce(() => new Promise(() => {}));

        const pending = handleReminderNotificationAction(
          completeEvent('parent-1', 1_700_100_025_000),
          new QueryClient(),
        );
        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(5000);
        const handled = await pending;

        expect(handled).toBe(true);
        expect(mocks.client.apiClient.post).not.toHaveBeenCalled();
        expect(mocks.storage.has(SYNX_PENDING_NOTIFICATION_OPS_KEY)).toBe(false);
        expect(mocks.notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
        const scheduled = mocks.notifications.scheduleNotificationAsync.mock.calls[0][0];
        expect(scheduled.identifier).toBe(subtaskPromptNotificationIdentifier('parent-1'));
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('replays offline Complete actions queued earlier for the parent only', async () => {
    mocks.storage.set(
      SYNX_PENDING_NOTIFICATION_OPS_KEY,
      JSON.stringify([
        {
          kind: 'complete',
          todoId: 'parent-1',
          listId: 'list-1',
          completed: true,
          at: 1_700_000_000_000,
        },
      ]),
    );
    mocks.client.apiClient.get.mockResolvedValueOnce({
      data: { todos: [parent] },
    });
    mocks.client.apiClient.post.mockResolvedValueOnce({
      data: { todo: { ...parent, completed: true } },
    });

    await drainAndReplayPendingNotificationOps(new QueryClient());

    expect(mocks.client.apiClient.post).toHaveBeenCalledWith(
      '/api/v1/todos/parent-1/completed',
      expect.objectContaining({
        completed: true,
        source: 'notification',
      }),
    );
  });

  it('routes OTA and native update notification taps through updateNotificationRequests', async () => {
    resetUpdateNotificationRequestsForTests();
    const received: any[] = [];
    const unsub = subscribeToUpdateNotificationRequests((tap) => {
      received.push(tap);
    });

    const otaHandled = await handleReminderNotificationAction({
      actionIdentifier: mocks.notifications.DEFAULT_ACTION_IDENTIFIER,
      notification: {
        date: 1_700_200_001_000,
        request: {
          identifier: 'ota-notif-1',
          content: {
            data: {
              kind: APP_UPDATE_NOTIFICATION_KIND_OTA,
              channel: 'preview',
              runtimeVersion: 'fp-1',
              updateId: 'upd-1',
            },
          },
        },
      },
    });
    expect(otaHandled).toBe(true);

    const nativeHandled = await handleReminderNotificationAction({
      actionIdentifier: mocks.notifications.DEFAULT_ACTION_IDENTIFIER,
      notification: {
        date: 1_700_200_002_000,
        request: {
          identifier: 'native-notif-1',
          content: {
            data: {
              kind: APP_UPDATE_NOTIFICATION_KIND_NATIVE,
              channel: 'preview',
              downloadUrl: 'https://expo.dev/artifacts/eas/new.apk',
            },
          },
        },
      },
    });
    expect(nativeHandled).toBe(true);
    expect(received).toEqual([
      {
        kind: APP_UPDATE_NOTIFICATION_KIND_OTA,
        notificationId: 'ota-notif-1',
        channel: 'preview',
        runtimeVersion: 'fp-1',
        updateId: 'upd-1',
      },
      {
        kind: APP_UPDATE_NOTIFICATION_KIND_NATIVE,
        notificationId: 'native-notif-1',
        channel: 'preview',
        downloadUrl: 'https://expo.dev/artifacts/eas/new.apk',
      },
    ]);

    await ensureAndroidReminderChannel();
    expect(mocks.notifications.setNotificationChannelAsync).toHaveBeenCalledWith(
      APP_UPDATE_NOTIFICATION_CHANNEL,
      expect.objectContaining({ name: 'App Updates' }),
    );

    unsub();
    resetUpdateNotificationRequestsForTests();
  });

  describe('inline subtask prompt notification actions (#284)', () => {
    const promptParent: TodoItem = {
      id: 'parent-1',
      listId: 'list-1',
      text: 'Pack bags',
      completed: false,
      priority: 'medium',
      reminderSent: false,
      recurrence: 'none',
      createdAt: 1,
      subtasks: [
        {
          id: 'sub-1',
          listId: 'list-1',
          parentId: 'parent-1',
          text: 'Passport',
          completed: false,
          priority: 'medium',
          reminderSent: false,
          recurrence: 'none',
          createdAt: 1,
        },
      ],
    };

    const makeSubtaskPromptActionEvent = (actionIdentifier: string, date = 1_700_300_000_000) => ({
      actionIdentifier,
      notification: {
        date,
        request: {
          identifier: subtaskPromptNotificationIdentifier('parent-1'),
          content: {
            title: 'Finish "Pack bags"?',
            body: 'It still has 1 open subtask. Tap to choose whether to complete them too.',
            data: {
              kind: SUBTASK_PROMPT_NOTIFICATION_KIND,
              todoId: 'parent-1',
              listId: 'list-1',
            },
          },
        },
      },
    });

    it('attaches SUBTASK_CONFIRM_NOTIFICATION_CATEGORY and sound: false on silent subtask prompt', async () => {
      const { notifyOpenSubtasksForTask } =
        await import('../mobile/src/services/subtaskPromptNotification');
      await notifyOpenSubtasksForTask({
        todoId: 'parent-1',
        listId: 'list-1',
        taskText: 'Pack bags',
        openCount: 1,
        openInAppIfActive: false,
      });

      expect(mocks.notifications.scheduleNotificationAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          identifier: subtaskPromptNotificationIdentifier('parent-1'),
          content: expect.objectContaining({
            sound: false,
            categoryIdentifier: SUBTASK_CONFIRM_NOTIFICATION_CATEGORY,
          }),
        }),
      );
    });

    it('parses inline subtask actions while excluding them from body-tap extractors', () => {
      for (const actionId of [
        REMINDER_ACTION_COMPLETE_ALL,
        REMINDER_ACTION_COMPLETE_PARENT_ONLY,
        REMINDER_ACTION_CANCEL_SUBTASK_PROMPT,
      ]) {
        const event = makeSubtaskPromptActionEvent(actionId);
        expect(extractReminderNotificationActionPayload(event)).toEqual(
          expect.objectContaining({
            actionIdentifier: actionId,
            notificationId: subtaskPromptNotificationIdentifier('parent-1'),
            todoId: 'parent-1',
            listId: 'list-1',
          }),
        );
        expect(extractSubtaskPromptNotificationTap(event)).toBeNull();
        expect(extractNotificationTapTarget(event)).toBeNull();
      }

      const bodyTap = makeSubtaskPromptActionEvent(mocks.notifications.DEFAULT_ACTION_IDENTIFIER);
      expect(extractReminderNotificationActionPayload(bodyTap)).toBeNull();
      expect(extractSubtaskPromptNotificationTap(bodyTap)).toEqual({
        notificationId: subtaskPromptNotificationIdentifier('parent-1'),
        todoId: 'parent-1',
        listId: 'list-1',
      });
    });

    it('dismisses the notification without calling API when Cancel is tapped', async () => {
      const handled = await handleReminderNotificationAction(
        makeSubtaskPromptActionEvent(REMINDER_ACTION_CANCEL_SUBTASK_PROMPT, 1_700_300_001_000),
        new QueryClient(),
      );

      expect(handled).toBe(true);
      expect(mocks.notifications.dismissNotificationAsync).toHaveBeenCalledWith(
        subtaskPromptNotificationIdentifier('parent-1'),
      );
      expect(mocks.client.apiClient.post).not.toHaveBeenCalled();
    });

    it('completes parent and open subtasks in background when Complete all is tapped', async () => {
      const qc = new QueryClient();
      qc.setQueryData<TodoItem[]>(['todos', 'list-1'], [promptParent]);
      mocks.client.apiClient.post.mockResolvedValueOnce({
        data: {
          todo: { ...promptParent, completed: true },
          updatedSubtasks: [{ ...promptParent.subtasks![0], completed: true }],
        },
      });

      const handled = await handleReminderNotificationAction(
        makeSubtaskPromptActionEvent(REMINDER_ACTION_COMPLETE_ALL, 1_700_300_002_000),
        qc,
      );

      expect(handled).toBe(true);
      expect(mocks.notifications.dismissNotificationAsync).toHaveBeenCalledWith(
        subtaskPromptNotificationIdentifier('parent-1'),
      );
      expect(mocks.client.apiClient.post).toHaveBeenCalledWith('/api/v1/todos/parent-1/completed', {
        completed: true,
        subtaskAction: 'complete',
      });
      expect(mocks.calendar.syncTaskToNativeCalendar).toHaveBeenCalled();
      expect(mocks.widgetSync.syncAllWidgets).toHaveBeenCalled();
    });

    it('completes only the parent in background when Parent only is tapped', async () => {
      const qc = new QueryClient();
      qc.setQueryData<TodoItem[]>(['todos', 'list-1'], [promptParent]);
      mocks.client.apiClient.post.mockResolvedValueOnce({
        data: { todo: { ...promptParent, completed: true } },
      });

      const handled = await handleReminderNotificationAction(
        makeSubtaskPromptActionEvent(REMINDER_ACTION_COMPLETE_PARENT_ONLY, 1_700_300_003_000),
        qc,
      );

      expect(handled).toBe(true);
      expect(mocks.notifications.dismissNotificationAsync).toHaveBeenCalledWith(
        subtaskPromptNotificationIdentifier('parent-1'),
      );
      expect(mocks.client.apiClient.post).toHaveBeenCalledWith('/api/v1/todos/parent-1/completed', {
        completed: true,
        subtaskAction: 'promote',
      });
      expect(mocks.calendar.syncTaskToNativeCalendar).toHaveBeenCalled();
      expect(mocks.widgetSync.syncAllWidgets).toHaveBeenCalled();
    });

    it('queues Complete all offline and replays it with subtaskAction complete', async () => {
      const qc = new QueryClient();
      qc.setQueryData<TodoItem[]>(['todos', 'list-1'], [promptParent]);
      mocks.client.apiClient.post.mockRejectedValueOnce(new Error('Network Error'));

      const handled = await handleReminderNotificationAction(
        makeSubtaskPromptActionEvent(REMINDER_ACTION_COMPLETE_ALL, 1_700_300_004_000),
        qc,
      );
      expect(handled).toBe(true);
      expect(mocks.storage.has(SYNX_OFFLINE_OUTBOX_KEY)).toBe(true);

      mocks.client.apiClient.get.mockResolvedValueOnce({
        data: { todos: [promptParent] },
      });
      mocks.client.apiClient.post.mockResolvedValueOnce({
        data: { todo: { ...promptParent, completed: true } },
      });

      await drainAndReplayPendingNotificationOps(qc);

      expect(mocks.client.apiClient.post).toHaveBeenLastCalledWith(
        '/api/v1/todos/parent-1/completed',
        expect.objectContaining({
          completed: true,
          subtaskAction: 'complete',
          source: 'notification',
        }),
      );
    });

    it('invalidates cached todos without queueing an outbox op on non-retry errors (e.g. 403)', async () => {
      const qc = new QueryClient();
      qc.setQueryData<TodoItem[]>(['todos', 'list-1'], [promptParent]);
      const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
      mocks.client.apiClient.post.mockRejectedValueOnce({ response: { status: 403 } });

      const handled = await handleReminderNotificationAction(
        makeSubtaskPromptActionEvent(REMINDER_ACTION_COMPLETE_ALL, 1_700_300_006_000),
        qc,
      );

      expect(handled).toBe(true);
      expect(mocks.storage.has(SYNX_OFFLINE_OUTBOX_KEY)).toBe(false);
      expect(invalidateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: ['todos', 'list-1'] }),
      );
      expect(invalidateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: ['active_list_todos_preview', 'list-1'] }),
      );
    });

    it('still deep-links to the in-app prompt when the notification body is tapped', async () => {
      resetTaskCompleteRequestsForTests();
      const received: string[] = [];
      const unsub = subscribeToTaskCompleteRequests((url) => received.push(url));

      const handled = await handleReminderNotificationAction(
        makeSubtaskPromptActionEvent(
          mocks.notifications.DEFAULT_ACTION_IDENTIFIER,
          1_700_300_005_000,
        ),
        new QueryClient(),
      );

      expect(handled).toBe(true);
      expect(received).toEqual([buildCompleteTaskDeepLink('list-1', 'parent-1')]);
      unsub();
      resetTaskCompleteRequestsForTests();
    });
  });
});
