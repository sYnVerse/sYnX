import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  REMINDER_ACTION_SNOOZE,
  SYNX_OFFLINE_OUTBOX_KEY,
  type TodoItem,
} from '../mobile/src/shared';
import {
  MOBILE_ACCESS_TOKEN_KEY,
  MOBILE_ACCOUNTS_STORE_KEY,
  MOBILE_REFRESH_TOKEN_KEY,
  serializeMobileAccountStore,
} from '../mobile/src/shared/mobile-session';

const mocks = vi.hoisted(() => {
  const asyncMap = new Map<string, string>();
  const secureMap = new Map<string, string>();
  const definedTasks = new Map<string, (...args: any[]) => any>();
  const presentedNotifications: any[] = [];
  const scheduledNotifications: any[] = [];
  const calendarEvents = new Map<
    string,
    {
      id: string;
      delete: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      title?: string;
    }
  >();
  let notificationHandler: ((n: any) => Promise<any>) | null = null;
  const receivedListeners: ((n: any) => void)[] = [];
  const appStateListeners: ((s: string) => void)[] = [];

  const asyncStorage = {
    default: {
      getItem: vi.fn(async (k: string) => asyncMap.get(k) ?? null),
      setItem: vi.fn(async (k: string, v: string) => {
        asyncMap.set(k, v);
      }),
      removeItem: vi.fn(async (k: string) => {
        asyncMap.delete(k);
      }),
    },
  };

  const secureStore = {
    getItemAsync: vi.fn(async (k: string) => secureMap.get(k) ?? null),
    setItemAsync: vi.fn(async (k: string, v: string) => {
      secureMap.set(k, v);
    }),
    deleteItemAsync: vi.fn(async (k: string) => {
      secureMap.delete(k);
    }),
  };

  const notifications = {
    AndroidImportance: { DEFAULT: 3, HIGH: 4, NONE: 0 },
    SchedulableTriggerInputTypes: { DATE: 'date' },
    BackgroundNotificationTaskResult: { NewData: 0, NoData: 1, Failed: 2 },
    DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
    setNotificationHandler: vi.fn((cfg: { handleNotification: (n: any) => Promise<any> }) => {
      notificationHandler = cfg.handleNotification;
    }),
    setNotificationChannelAsync: vi.fn(async () => ({})),
    setNotificationCategoriesAsync: vi.fn(async () => {}),
    getPermissionsAsync: vi.fn(async () => ({ status: 'granted', canAskAgain: true })),
    getNotificationChannelAsync: vi.fn(async () => ({ importance: 4 })),
    scheduleNotificationAsync: vi.fn(async (req: any) => {
      scheduledNotifications.push(req);
      return req.identifier ?? 'sched-1';
    }),
    cancelScheduledNotificationAsync: vi.fn(async (id: string) => {
      const idx = scheduledNotifications.findIndex((s) => s.identifier === id);
      if (idx >= 0) scheduledNotifications.splice(idx, 1);
    }),
    getAllScheduledNotificationsAsync: vi.fn(async () => [...scheduledNotifications]),
    getPresentedNotificationsAsync: vi.fn(async () => [...presentedNotifications]),
    dismissNotificationAsync: vi.fn(async (id: string) => {
      const idx = presentedNotifications.findIndex((p) => p.request?.identifier === id);
      if (idx >= 0) presentedNotifications.splice(idx, 1);
    }),
    getLastNotificationResponse: vi.fn(() => null),
    clearLastNotificationResponse: vi.fn(),
    registerTaskAsync: vi.fn(async () => null),
    addNotificationReceivedListener: vi.fn((cb: (n: any) => void) => {
      receivedListeners.push(cb);
      return {
        remove: vi.fn(() => {
          const idx = receivedListeners.indexOf(cb);
          if (idx >= 0) receivedListeners.splice(idx, 1);
        }),
      };
    }),
    addNotificationResponseReceivedListener: vi.fn(() => ({ remove: vi.fn() })),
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
      currentState: 'active',
      addEventListener: vi.fn((_: string, cb: (s: string) => void) => {
        appStateListeners.push(cb);
        return { remove: vi.fn() };
      }),
    },
  };

  const calendarExpo = {
    EntityTypes: { EVENT: 'event' },
    CalendarAccessLevel: {
      OWNER: 'owner',
      EDITOR: 'editor',
      CONTRIBUTOR: 'contributor',
      ROOT: 'root',
    },
    SourceType: { LOCAL: 'local' },
    Calendar: {
      getPermissions: vi.fn(async () => ({
        granted: true,
        status: 'granted',
        canAskAgain: true,
      })),
      requestPermissions: vi.fn(async () => ({
        granted: true,
        status: 'granted',
        canAskAgain: true,
      })),
      getAll: vi.fn(async () => [
        { id: 'cal-1', title: 'sYnX Tasks', isPrimary: true, allowsModifications: true },
      ]),
      get: vi.fn(async (id: string) => ({
        id,
        createEvent: vi.fn(async (details: any) => ({ id: 'evt-new', ...details })),
      })),
      create: vi.fn(async (details: any) => ({
        id: 'cal-new',
        ...details,
      })),
      getSourcesSync: vi.fn(() => []),
    },
    CalendarEvent: {
      get: vi.fn(async (id: string) => {
        const evt = calendarEvents.get(id);
        if (!evt) throw new Error('Not found');
        return evt;
      }),
    },
  };

  const widgetSync = {
    syncAllWidgets: vi.fn<(_qc?: any) => Promise<void>>(async () => {}),
  };

  return {
    asyncMap,
    secureMap,
    definedTasks,
    presentedNotifications,
    scheduledNotifications,
    calendarEvents,
    getNotificationHandler: () => notificationHandler,
    receivedListeners,
    asyncStorage,
    secureStore,
    notifications,
    taskManager,
    reactNative,
    calendarExpo,
    widgetSync,
  };
});

vi.mock('@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('../node_modules/@react-native-async-storage/async-storage', () => mocks.asyncStorage);
vi.mock('expo-secure-store', () => mocks.secureStore);
vi.mock('../node_modules/expo-secure-store', () => mocks.secureStore);
vi.mock('expo-notifications', () => mocks.notifications);
vi.mock('../node_modules/expo-notifications', () => mocks.notifications);
vi.mock('expo-task-manager', () => mocks.taskManager);
vi.mock('../node_modules/expo-task-manager', () => mocks.taskManager);
vi.mock('react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native', () => mocks.reactNative);
vi.mock('expo-calendar', () => mocks.calendarExpo);
vi.mock('../node_modules/expo-calendar', () => mocks.calendarExpo);
vi.mock('expo-updates', () => ({
  runtimeVersion: '1.0.0',
  channel: 'production',
  updateId: null,
  isEmergencyLaunch: false,
}));
vi.mock('../node_modules/expo-updates', () => ({
  runtimeVersion: '1.0.0',
  channel: 'production',
  updateId: null,
  isEmergencyLaunch: false,
}));
vi.mock('expo-application', () => ({
  nativeApplicationVersion: '5.0.0',
  nativeBuildVersion: '35',
}));
vi.mock('../node_modules/expo-application', () => ({
  nativeApplicationVersion: '5.0.0',
  nativeBuildVersion: '35',
}));
vi.mock('expo-constants', () => ({
  default: { expoConfig: { version: '5.0.0' } },
}));
vi.mock('../node_modules/expo-constants', () => ({
  default: { expoConfig: { version: '5.0.0' } },
}));
vi.mock('../mobile/src/services/widgetSync', () => mocks.widgetSync);
vi.mock('../mobile/src/services/storage', () => ({
  QUERY_CACHE_STORAGE_KEY: 'REACT_QUERY_OFFLINE_CACHE',
}));

import * as clientModule from '../mobile/src/api/client';
import * as calendarModule from '../mobile/src/services/calendar';
import * as notificationsModule from '../mobile/src/services/notifications';
import { handleSilentSyncPing } from '../mobile/src/services/silentSync';

describe('Stage 3B Mobile: silentSync, banner suppression, #110 snooze survival, 404/403 purge, and active-account guard', () => {
  beforeEach(() => {
    mocks.asyncMap.clear();
    mocks.secureMap.clear();
    mocks.presentedNotifications.length = 0;
    mocks.scheduledNotifications.length = 0;
    mocks.calendarEvents.clear();
    notificationsModule.resetNotificationActionDedupForTests();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('suppresses foreground banner and sound for sync_list in setNotificationHandler and routes REMINDER_NOTIFICATION_TASK', async () => {
    const handler = mocks.getNotificationHandler();
    expect(handler).toBeTypeOf('function');

    const silentResult = await handler!({
      request: {
        identifier: 'fcm-silent',
        content: {
          data: { type: 'sync_list', listId: 'list-1', revision: '4', accountUserId: 'user-1' },
        },
      },
    });
    expect(silentResult).toEqual({
      shouldShowAlert: false,
      shouldShowBanner: false,
      shouldShowList: false,
      shouldPlaySound: false,
      shouldSetBadge: false,
    });

    const reminderResult = await handler!({
      request: {
        identifier: 'reminder_t1',
        content: {
          title: 'Inbox',
          body: 'Water plants',
          data: { todoId: 't1', listId: 'list-1' },
        },
      },
    });
    expect(reminderResult.shouldShowBanner).toBe(true);
    expect(reminderResult.shouldPlaySound).toBe(true);

    // Verify REMINDER_NOTIFICATION_TASK routes sync_list to handleSilentSyncPing
    const taskFn = mocks.definedTasks.get(notificationsModule.REMINDER_NOTIFICATION_TASK);
    expect(taskFn).toBeTypeOf('function');

    const getSpy = vi
      .spyOn(clientModule.apiClient, 'get')
      .mockImplementation(async (url: string) => {
        if (url.startsWith('/api/v1/lists/')) {
          return { data: { list: { id: 'list-1', name: 'Inbox' } } };
        }
        return { data: { todos: [] } };
      });

    const taskOutcome = await taskFn!({
      data: {
        data: { type: 'sync_list', listId: 'list-1', revision: '5', accountUserId: 'user-1' },
      },
      error: null,
    });
    expect(taskOutcome).toBe(mocks.notifications.BackgroundNotificationTaskResult.NewData);
    expect(getSpy).toHaveBeenCalledWith('/api/v1/lists/list-1', expect.anything());
    expect(getSpy).toHaveBeenCalledWith('/api/v1/todos?listId=list-1', expect.anything());
  });

  it('includes expectedReminderAt on repeating snoozes, keeps matching snoozes, and cancels stale ones when completed elsewhere', async () => {
    const dueAt = Date.now() - 60_000;
    const repeatTodo: TodoItem = {
      id: 'todo-repeat-1',
      listId: 'list-1',
      text: 'Take vitamins',
      completed: false,
      priority: 'none',
      createdAt: dueAt - 10_000,
      reminderAt: dueAt,
      recurrence: 'daily',
      reminderSent: true,
    };

    const qc = new QueryClient();
    qc.setQueryData(['todos', 'list-1'], [repeatTodo]);

    // Trigger Snooze action on the repeating task
    await notificationsModule.handleReminderNotificationAction(
      {
        actionIdentifier: REMINDER_ACTION_SNOOZE,
        notification: {
          request: {
            identifier: 'fcm-repeat-1',
            content: {
              title: 'Daily',
              body: 'Take vitamins',
              data: {
                todoId: 'todo-repeat-1',
                listId: 'list-1',
                accountUserId: 'user-active',
                recurrence: 'daily',
                reminderAt: String(dueAt),
              },
            },
          },
        },
      },
      qc,
    );

    expect(mocks.scheduledNotifications).toHaveLength(1);
    expect(mocks.scheduledNotifications[0].content.data.expectedReminderAt).toBe(dueAt);
    expect(mocks.scheduledNotifications[0].content.data.accountUserId).toBe('user-active');

    // 1. Silent sync arrives while repeating task still has the same server reminderAt -> snooze SURVIVES
    vi.spyOn(clientModule.apiClient, 'get').mockImplementation(async (url: string) => {
      if (url.startsWith('/api/v1/lists/')) {
        return { data: { list: { id: 'list-1', name: 'Daily' } } };
      }
      return { data: { todos: [repeatTodo] } };
    });

    await handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-1', revision: '2', accountUserId: 'user-active' },
      qc,
    );
    expect(mocks.notifications.cancelScheduledNotificationAsync).not.toHaveBeenCalled();
    expect(mocks.scheduledNotifications).toHaveLength(1);

    // 2. Another device completes the repeating task (server reminderAt advances to tomorrow) + stale tray banner present -> BOTH cancelled & dismissed!
    const nextDueAt = dueAt + 24 * 60 * 60_000;
    mocks.presentedNotifications.push({
      request: {
        identifier: 'tray-repeat-1',
        content: {
          data: {
            todoId: 'todo-repeat-1',
            listId: 'list-1',
            accountUserId: 'user-active',
            reminderAt: String(dueAt),
          },
        },
      },
    });

    vi.spyOn(clientModule.apiClient, 'get').mockImplementation(async (url: string) => {
      if (url.startsWith('/api/v1/lists/')) {
        return { data: { list: { id: 'list-1', name: 'Daily' } } };
      }
      return {
        data: {
          todos: [{ ...repeatTodo, reminderAt: nextDueAt, reminderSent: false }],
        },
      };
    });

    await handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-1', revision: '3', accountUserId: 'user-active' },
      qc,
    );
    expect(mocks.notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith(
      'reminder_todo-repeat-1',
    );
    expect(mocks.notifications.dismissNotificationAsync).toHaveBeenCalledWith('tray-repeat-1');
    expect(mocks.scheduledNotifications).toHaveLength(0);
    expect(mocks.presentedNotifications).toHaveLength(0);
  });

  it('treats 404/403 as listRemoved and purges notifications, calendar mappings/events, query caches, and widgets', async () => {
    mocks.asyncMap.set('@synx_calendar_sync_enabled', 'true');
    mocks.asyncMap.set(
      '@synx_calendar_event_mappings',
      JSON.stringify({ 't-del-1': 'evt-del-1', 't-other': 'evt-other' }),
    );
    mocks.asyncMap.set(
      '@synx_calendar_event_state',
      JSON.stringify({
        't-del-1': { listId: 'list-gone', reminderAt: 1000 },
        't-other': { listId: 'list-keep', reminderAt: 2000 },
      }),
    );
    const deleteEvtSpy = vi.fn(async () => {});
    mocks.calendarEvents.set('evt-del-1', {
      id: 'evt-del-1',
      delete: deleteEvtSpy,
      update: vi.fn(),
    });
    mocks.calendarEvents.set('evt-other', {
      id: 'evt-other',
      delete: vi.fn(async () => {}),
      update: vi.fn(),
    });

    mocks.presentedNotifications.push({
      request: {
        identifier: 'tray-gone',
        content: { data: { todoId: 't-del-1', listId: 'list-gone', accountUserId: 'user-active' } },
      },
    });
    mocks.scheduledNotifications.push({
      identifier: 'reminder_t-del-1',
      content: { data: { todoId: 't-del-1', listId: 'list-gone', accountUserId: 'user-active' } },
    });

    const qc = new QueryClient();
    qc.setQueryData(['todos', 'list-gone'], [{ id: 't-del-1', listId: 'list-gone', text: 'Gone' }]);
    qc.setQueryData(['list_meta', 'list-gone'], { id: 'list-gone', name: 'Gone' });

    // 403 access revoked
    vi.spyOn(clientModule.apiClient, 'get').mockRejectedValue({
      response: { status: 403 },
    });

    const ok = await handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-gone', revision: '9', accountUserId: 'user-active' },
      qc,
    );
    expect(ok).toBe(true);
    expect(mocks.notifications.dismissNotificationAsync).toHaveBeenCalledWith('tray-gone');
    expect(mocks.notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith(
      'reminder_t-del-1',
    );
    expect(deleteEvtSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(mocks.asyncMap.get('@synx_calendar_event_mappings') ?? '{}')).toEqual({
      't-other': 'evt-other',
    });
    expect(JSON.parse(mocks.asyncMap.get('@synx_calendar_event_state') ?? '{}')).toEqual({
      't-other': { listId: 'list-keep', reminderAt: 2000 },
    });
    expect(qc.getQueryData(['todos', 'list-gone'])).toBeUndefined();
    expect(qc.getQueryData(['list_meta', 'list-gone'])).toBeUndefined();
    expect(mocks.widgetSync.syncAllWidgets).toHaveBeenCalledWith(qc);

    // 404 on todos endpoint also purges
    vi.clearAllMocks();
    mocks.scheduledNotifications.push({
      identifier: 'reminder_t-404',
      content: { data: { todoId: 't-404', listId: 'list-404', accountUserId: 'user-active' } },
    });
    vi.spyOn(clientModule.apiClient, 'get').mockImplementation(async (url: string) => {
      if (url.startsWith('/api/v1/lists/')) {
        return { data: { list: { id: 'list-404', name: 'Deleted' } } };
      }
      throw { response: { status: 404 } };
    });
    const ok404 = await handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-404', revision: '10', accountUserId: 'user-active' },
      qc,
    );
    expect(ok404).toBe(true);
    expect(mocks.notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith(
      'reminder_t-404',
    );

    // Transient offline/500 error skips without purging
    vi.clearAllMocks();
    mocks.scheduledNotifications.push({
      identifier: 'reminder_t-keep',
      content: { data: { todoId: 't-keep', listId: 'list-offline', accountUserId: 'user-active' } },
    });
    vi.spyOn(clientModule.apiClient, 'get').mockRejectedValue(new Error('Network Error'));
    const okOffline = await handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-offline', revision: '11', accountUserId: 'user-active' },
      qc,
    );
    expect(okOffline).toBe(false);
    expect(mocks.notifications.cancelScheduledNotificationAsync).not.toHaveBeenCalled();

    // 403 with requiresAuth: true is treated as a failed fetch (false) without purging reminders/calendar/cache
    vi.clearAllMocks();
    mocks.asyncMap.set('@synx_calendar_sync_enabled', 'true');
    mocks.asyncMap.set(
      '@synx_calendar_event_mappings',
      JSON.stringify({ 't-keep-auth': 'evt-keep-auth' }),
    );
    mocks.asyncMap.set(
      '@synx_calendar_event_state',
      JSON.stringify({ 't-keep-auth': { listId: 'list-auth-403', reminderAt: 3000 } }),
    );
    const keepEvtDeleteSpy = vi.fn(async () => {});
    mocks.calendarEvents.set('evt-keep-auth', {
      id: 'evt-keep-auth',
      delete: keepEvtDeleteSpy,
      update: vi.fn(),
    });
    mocks.presentedNotifications.push({
      request: {
        identifier: 'tray-keep-auth',
        content: {
          data: { todoId: 't-keep-auth', listId: 'list-auth-403', accountUserId: 'user-active' },
        },
      },
    });
    mocks.scheduledNotifications.push({
      identifier: 'reminder_t-keep-auth',
      content: {
        data: { todoId: 't-keep-auth', listId: 'list-auth-403', accountUserId: 'user-active' },
      },
    });
    qc.setQueryData(
      ['todos', 'list-auth-403'],
      [{ id: 't-keep-auth', listId: 'list-auth-403', text: 'Keep' }],
    );
    qc.setQueryData(['list_meta', 'list-auth-403'], { id: 'list-auth-403', name: 'Keep' });
    qc.setQueryData(['lists'], [{ id: 'list-auth-403', name: 'Keep' }]);

    vi.spyOn(clientModule.apiClient, 'get').mockRejectedValue({
      response: { status: 403, data: { code: 'PRIVATE_LIST', requiresAuth: true } },
    });
    const okAuth403 = await handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-auth-403', revision: '12', accountUserId: 'user-active' },
      qc,
    );
    expect(okAuth403).toBe(false);
    expect(mocks.notifications.dismissNotificationAsync).not.toHaveBeenCalled();
    expect(mocks.notifications.cancelScheduledNotificationAsync).not.toHaveBeenCalled();
    expect(keepEvtDeleteSpy).not.toHaveBeenCalled();
    expect(JSON.parse(mocks.asyncMap.get('@synx_calendar_event_mappings') ?? '{}')).toEqual({
      't-keep-auth': 'evt-keep-auth',
    });
    expect(JSON.parse(mocks.asyncMap.get('@synx_calendar_event_state') ?? '{}')).toEqual({
      't-keep-auth': { listId: 'list-auth-403', reminderAt: 3000 },
    });
    expect(qc.getQueryData(['todos', 'list-auth-403'])).toBeDefined();
    expect(qc.getQueryData(['list_meta', 'list-auth-403'])).toBeDefined();
    expect(qc.getQueryData(['lists'])).toEqual([{ id: 'list-auth-403', name: 'Keep' }]);
    expect(mocks.widgetSync.syncAllWidgets).not.toHaveBeenCalled();
  });

  it("uses non-active account's own refresh token on 401 and skips calendar/widget/query updates for non-active accounts", async () => {
    mocks.secureMap.set(MOBILE_ACCESS_TOKEN_KEY, 'tok-active');
    mocks.secureMap.set(MOBILE_REFRESH_TOKEN_KEY, 'rt-active');
    mocks.secureMap.set(
      MOBILE_ACCOUNTS_STORE_KEY,
      serializeMobileAccountStore({
        activeUserId: 'user-active',
        accounts: [
          {
            userId: 'user-active',
            accessToken: 'tok-active',
            refreshToken: 'rt-active',
            email: 'a@example.com',
            displayName: 'Active',
            updatedAt: 1,
          },
          {
            userId: 'user-bg',
            accessToken: 'tok-bg-expired',
            refreshToken: 'rt-bg-valid',
            email: 'b@example.com',
            displayName: 'Background',
            updatedAt: 2,
          },
        ],
      }),
    );

    mocks.presentedNotifications.push({
      request: {
        identifier: 'tray-bg-1',
        content: {
          data: { todoId: 't-bg-1', listId: 'list-bg', accountUserId: 'user-bg' },
        },
      },
    });
    mocks.scheduledNotifications.push({
      identifier: 'reminder_t-bg-1',
      content: {
        data: {
          todoId: 't-bg-1',
          listId: 'list-bg',
          accountUserId: 'user-bg',
          expectedReminderAt: 5000,
        },
      },
    });

    const qc = new QueryClient();
    qc.setQueryData(
      ['todos', 'list-active'],
      [{ id: 'keep', listId: 'list-active', text: 'Keep' }],
    );
    const purgeSpy = vi.spyOn(calendarModule, 'purgeDeletedListTasksFromNativeCalendar');
    const reconcileSpy = vi.spyOn(calendarModule, 'reconcileTasksWithNativeCalendar');

    // Non-active account token returns 401 first, then succeeds after refresh via its own refresh token
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ access_token: 'tok-bg-fresh', refresh_token: 'rt-bg-rotated' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    vi.spyOn(clientModule.apiClient, 'get').mockImplementation(
      async (url: string, config?: any) => {
        const authHeader = config?.headers?.Authorization;
        if (authHeader === 'Bearer tok-bg-expired') {
          throw { response: { status: 401 } };
        }
        expect(authHeader).toBe('Bearer tok-bg-fresh');
        if (url.startsWith('/api/v1/lists/')) {
          return { data: { list: { id: 'list-bg', name: 'BG List' } } };
        }
        return {
          data: {
            todos: [
              {
                id: 't-bg-1',
                listId: 'list-bg',
                text: 'Done in BG',
                completed: true,
                priority: 'none',
                createdAt: 100,
                reminderAt: 5000,
              },
            ],
          },
        };
      },
    );

    const ok = await handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-bg', revision: '12', accountUserId: 'user-bg' },
      qc,
    );
    expect(ok).toBe(true);

    // Refreshed with non-active account's own refresh token, active tokens untouched
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const refreshBody = fetchSpy.mock.calls[0]?.[1]?.body;
    expect(
      typeof refreshBody === 'string' || refreshBody instanceof URLSearchParams
        ? refreshBody.toString()
        : '',
    ).toContain('refresh_token=rt-bg-valid');
    expect(mocks.secureMap.get(MOBILE_ACCESS_TOKEN_KEY)).toBe('tok-active');

    // Stale notifications for non-active account were dismissed/cancelled
    expect(mocks.notifications.dismissNotificationAsync).toHaveBeenCalledWith('tray-bg-1');
    expect(mocks.notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith(
      'reminder_t-bg-1',
    );

    // Active-account guard: NO calendar, widget, or queryClient updates for non-active account!
    expect(purgeSpy).not.toHaveBeenCalled();
    expect(reconcileSpy).not.toHaveBeenCalled();
    expect(mocks.widgetSync.syncAllWidgets).not.toHaveBeenCalled();
    expect(qc.getQueryData(['todos', 'list-bg'])).toBeUndefined();
  });

  it('handles foreground addNotificationReceivedListener, non-repeating snoozes, unknown accounts, and 500 errors', async () => {
    // 1. Unknown / signed-out non-active account never falls back to active token
    mocks.secureMap.set(MOBILE_ACCESS_TOKEN_KEY, 'tok-active');
    mocks.secureMap.set(
      MOBILE_ACCOUNTS_STORE_KEY,
      serializeMobileAccountStore({
        activeUserId: 'user-active',
        accounts: [
          {
            userId: 'user-active',
            accessToken: 'tok-active',
            refreshToken: 'rt-active',
            email: 'a@example.com',
            displayName: 'Active',
            updatedAt: 1,
          },
        ],
      }),
    );
    const getSpy = vi.spyOn(clientModule.apiClient, 'get');
    const unknownOk = await handleSilentSyncPing({
      type: 'sync_list',
      listId: 'list-1',
      revision: '1',
      accountUserId: 'user-signed-out',
    });
    expect(unknownOk).toBe(false);
    expect(getSpy).not.toHaveBeenCalled();

    // 2. Non-repeating snooze retention via triggerTimestampMs, and cancellation when moved elsewhere
    const origReminderAt = Date.now() - 60_000;
    const snoozedTriggerAt = Date.now() + 10 * 60_000;
    mocks.scheduledNotifications.push({
      identifier: 'reminder_t-nonrepeat',
      content: {
        data: {
          todoId: 't-nonrepeat',
          listId: 'list-nr',
          accountUserId: 'user-active',
          expectedReminderAt: origReminderAt,
        },
      },
      trigger: { type: 'date', date: new Date(snoozedTriggerAt) },
    });

    getSpy.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/v1/lists/')) {
        return { data: { list: { id: 'list-nr', name: 'NR' } } };
      }
      return {
        data: {
          todos: [
            {
              id: 't-nonrepeat',
              listId: 'list-nr',
              text: 'Call bank',
              completed: false,
              priority: 'none',
              createdAt: 100,
              reminderAt: snoozedTriggerAt,
              recurrence: 'none',
            },
          ],
        },
      };
    });

    const qc = new QueryClient();
    const keepOk = await handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-nr', revision: '2', accountUserId: 'user-active' },
      qc,
    );
    expect(keepOk).toBe(true);
    expect(mocks.notifications.cancelScheduledNotificationAsync).not.toHaveBeenCalled();
    expect(mocks.scheduledNotifications).toHaveLength(1);

    // Another device reschedules the non-repeating reminder -> cancel local snooze
    getSpy.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/v1/lists/')) {
        return { data: { list: { id: 'list-nr', name: 'NR' } } };
      }
      return {
        data: {
          todos: [
            {
              id: 't-nonrepeat',
              listId: 'list-nr',
              text: 'Call bank',
              completed: false,
              priority: 'none',
              createdAt: 100,
              reminderAt: snoozedTriggerAt + 3_600_000,
              recurrence: 'none',
            },
          ],
        },
      };
    });
    await handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-nr', revision: '3', accountUserId: 'user-active' },
      qc,
    );
    expect(mocks.notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith(
      'reminder_t-nonrepeat',
    );

    // 3. HTTP 500 error skips without purging notifications, caches, or widgets
    vi.clearAllMocks();
    mocks.scheduledNotifications.push({
      identifier: 'reminder_t-500',
      content: { data: { todoId: 't-500', listId: 'list-500', accountUserId: 'user-active' } },
    });
    getSpy.mockRejectedValue({ response: { status: 500 } });
    const err500Ok = await handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-500', revision: '1', accountUserId: 'user-active' },
      qc,
    );
    expect(err500Ok).toBe(false);
    expect(mocks.notifications.cancelScheduledNotificationAsync).not.toHaveBeenCalled();
    expect(mocks.widgetSync.syncAllWidgets).not.toHaveBeenCalled();

    // 4. Foreground addNotificationReceivedListener routes sync_list with mounted QueryClient
    vi.clearAllMocks();
    mocks.receivedListeners.length = 0;
    const stopService = notificationsModule.startNotificationResponseService(qc);
    expect(mocks.receivedListeners).toHaveLength(1);
    const updatedTodos: TodoItem[] = [
      {
        id: 't-fg-1',
        listId: 'list-fg',
        text: 'Foreground synced',
        completed: false,
        priority: 'high',
        createdAt: 100,
        reminderSent: false,
        recurrence: 'none',
      },
    ];
    getSpy.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/v1/lists/')) {
        return { data: { list: { id: 'list-fg', name: 'FG' } } };
      }
      return { data: { todos: updatedTodos } };
    });

    mocks.receivedListeners[0]({
      request: {
        identifier: 'fcm-fg',
        content: {
          data: {
            type: 'sync_list',
            listId: 'list-fg',
            revision: '7',
            accountUserId: 'user-active',
          },
        },
      },
    });
    await vi.waitFor(() => {
      expect(qc.getQueryData(['todos', 'list-fg'])).toEqual(updatedTodos);
    });
    stopService();
  });

  it("serializes concurrent pings, cleans ['lists'] cache on 404/403, handles isArchived, and guards legacy JWT & unattributed notifications", async () => {
    const qc = new QueryClient();
    const listDelMeta = { id: 'list-del-cache', name: 'To Delete' };
    const keepMeta = { id: 'list-keep', name: 'Keep' };
    qc.setQueryData(['lists', 'all'], [listDelMeta, keepMeta]);
    qc.setQueryData(['lists'], [listDelMeta, keepMeta]);
    qc.setQueryData(['list_meta', 'list-del-cache'], listDelMeta);
    qc.setQueryData(['delete-requests', 'list-del-cache'], [{ id: 'dr-1' }]);

    // 1. Stale ['lists'] cache entries are removed BEFORE syncAllWidgets runs on 404
    let listsCacheDuringWidgetSync: unknown = 'unset';
    mocks.widgetSync.syncAllWidgets.mockImplementationOnce(async (passedQc?: QueryClient) => {
      listsCacheDuringWidgetSync = passedQc?.getQueryData(['lists', 'all']);
    });
    const getSpy = vi.spyOn(clientModule.apiClient, 'get').mockRejectedValue({
      response: { status: 404 },
    });

    const delOk = await handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-del-cache', revision: '9' },
      qc,
    );
    expect(delOk).toBe(true);
    expect(listsCacheDuringWidgetSync).toEqual([keepMeta]);
    expect(qc.getQueryData(['lists'])).toEqual([keepMeta]);
    expect(qc.getQueryData(['list_meta', 'list-del-cache'])).toBeUndefined();
    expect(qc.getQueryData(['delete-requests', 'list-del-cache'])).toBeUndefined();

    // 2. Concurrent pings for same list: identical revision coalesces, newer revision runs strictly second
    vi.clearAllMocks();
    let releaseRev10List!: () => void;
    const rev10Gate = new Promise<void>((resolve) => {
      releaseRev10List = resolve;
    });
    let todosCallCount = 0;
    getSpy.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/v1/lists/list-race')) {
        if (todosCallCount === 0) {
          await rev10Gate;
          return { data: { list: { id: 'list-race', name: 'Race v10' } } };
        }
        return { data: { list: { id: 'list-race', name: 'Race v11' } } };
      }
      todosCallCount += 1;
      const n = todosCallCount;
      return {
        data: {
          todos: [
            {
              id: `todo-${n}`,
              listId: 'list-race',
              text: n === 1 ? 'Stale v10' : 'Fresh v11',
              completed: false,
              priority: 'none',
              createdAt: 100,
              reminderSent: false,
              recurrence: 'none',
            },
          ],
        },
      };
    });

    const p10a = handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-race', revision: '10' },
      qc,
    );
    const p10b = handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-race', revision: '10' },
      qc,
    );
    // Give p10a a tick to pause at rev10Gate, then queue rev 11
    await Promise.resolve();
    const p11 = handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-race', revision: '11' },
      qc,
    );
    releaseRev10List();

    await expect(Promise.all([p10a, p10b, p11])).resolves.toEqual([true, true, true]);
    expect(todosCallCount).toBe(2);
    expect(qc.getQueryData<TodoItem[]>(['todos', 'list-race'])?.[0]?.text).toBe('Fresh v11');

    // 3. Archived list (isArchived: true) dismisses tray banners & cancels snoozes while preserving calendar
    vi.clearAllMocks();
    qc.setQueryData(['lists', 'all'], [{ id: 'list-arch', name: 'Archived List' }, keepMeta]);
    mocks.calendarEvents.set('evt-arch', {
      id: 'evt-arch',
      delete: vi.fn(async () => {}),
      update: vi.fn(async () => {}),
    });
    mocks.asyncMap.set('@synx_calendar_event_mappings', JSON.stringify({ 't-arch': 'evt-arch' }));
    mocks.asyncMap.set(
      '@synx_calendar_event_state',
      JSON.stringify({ 't-arch': { listId: 'list-arch', reminderAt: Date.now() + 60_000 } }),
    );
    mocks.presentedNotifications.push({
      request: {
        identifier: 'reminder_t-arch',
        content: { data: { todoId: 't-arch', listId: 'list-arch', accountUserId: 'user-active' } },
      },
    });
    mocks.scheduledNotifications.push({
      identifier: 'reminder_t-arch-sched',
      content: { data: { todoId: 't-arch', listId: 'list-arch', accountUserId: 'user-active' } },
      trigger: { type: 'date', value: Date.now() + 120_000 },
    });
    getSpy.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/v1/lists/list-arch')) {
        return {
          data: { list: { id: 'list-arch', name: 'Archived List', isArchived: true } },
        };
      }
      return {
        data: {
          todos: [
            {
              id: 't-arch',
              listId: 'list-arch',
              text: 'Still open task',
              completed: false,
              priority: 'none',
              createdAt: 100,
              reminderAt: Date.now() + 60_000,
              reminderSent: false,
              recurrence: 'none',
            },
          ],
        },
      };
    });

    await handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-arch', revision: '1', accountUserId: 'user-active' },
      qc,
    );
    expect(mocks.notifications.dismissNotificationAsync).toHaveBeenCalledWith('reminder_t-arch');
    expect(mocks.notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith(
      'reminder_t-arch-sched',
    );
    expect(mocks.calendarEvents.get('evt-arch')?.delete).not.toHaveBeenCalled();
    expect(qc.getQueryData(['lists', 'all'])).toEqual([keepMeta]);
    expect(qc.getQueryData<{ isArchived?: boolean }>(['list_meta', 'list-arch'])?.isArchived).toBe(
      true,
    );
    expect(mocks.widgetSync.syncAllWidgets).toHaveBeenCalledTimes(1);

    // 4. Non-active account push skips un-attributed notifications even when listRemoved is true
    vi.clearAllMocks();
    mocks.secureMap.set(
      MOBILE_ACCOUNTS_STORE_KEY,
      serializeMobileAccountStore({
        activeUserId: 'user-primary',
        accounts: [
          {
            userId: 'user-primary',
            accessToken: 'tok-primary',
            refreshToken: 'rt-primary',
            email: 'p@example.com',
            updatedAt: 1,
          },
          {
            userId: 'user-secondary',
            accessToken: 'tok-secondary',
            refreshToken: 'rt-secondary',
            email: 's@example.com',
            updatedAt: 2,
          },
        ],
      }),
    );
    mocks.scheduledNotifications.push(
      {
        identifier: 'reminder_t-legacy-primary',
        content: { data: { todoId: 't-legacy-primary', listId: 'list-shared' } },
      },
      {
        identifier: 'reminder_t-sec-owned',
        content: {
          data: {
            todoId: 't-sec-owned',
            listId: 'list-shared',
            accountUserId: 'user-secondary',
          },
        },
      },
    );
    getSpy.mockRejectedValue({ response: { status: 403 } });

    await handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-shared', revision: '1', accountUserId: 'user-secondary' },
      qc,
    );
    expect(mocks.notifications.cancelScheduledNotificationAsync).toHaveBeenCalledWith(
      'reminder_t-sec-owned',
    );
    expect(mocks.notifications.cancelScheduledNotificationAsync).not.toHaveBeenCalledWith(
      'reminder_t-legacy-primary',
    );

    // 5. Legacy single-account store: JWT belonging to user-primary rejects stale ping for user-old without API call
    vi.clearAllMocks();
    mocks.secureMap.delete(MOBILE_ACCOUNTS_STORE_KEY);
    const jwtPayload = btoa(JSON.stringify({ sub: 'user-primary', email: 'p@example.com' }))
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
    mocks.secureMap.set(MOBILE_ACCESS_TOKEN_KEY, `hdr.${jwtPayload}.sig`);

    const staleLegacyOk = await handleSilentSyncPing({
      type: 'sync_list',
      listId: 'list-old',
      revision: '1',
      accountUserId: 'user-old',
    });
    expect(staleLegacyOk).toBe(false);
    expect(getSpy).not.toHaveBeenCalled();
  });

  it('upgrades headless in-flight sync with foreground queryClient on same/lower revision coalescing', async () => {
    const qc = new QueryClient();
    qc.setQueryData(['lists', 'all'], [{ id: 'list-hl', name: 'Old Name' }]);
    qc.setQueryData(['active_list_todos_preview', 'list-hl'], []);

    let releaseFetch!: () => void;
    const fetchGate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });

    const syncedTodo: TodoItem = {
      id: 't-hl-1',
      listId: 'list-hl',
      text: 'Synced from coalesced run',
      completed: false,
      priority: 'medium',
      createdAt: 100,
      reminderSent: false,
      recurrence: 'none',
    };

    const getSpy = vi
      .spyOn(clientModule.apiClient, 'get')
      .mockImplementation(async (url: string) => {
        if (url.startsWith('/api/v1/lists/list-hl')) {
          await fetchGate;
          return { data: { list: { id: 'list-hl', name: 'Updated Name' } } };
        }
        return { data: { todos: [syncedTodo] } };
      });

    // 1. Headless run starts first (queryClient === undefined), then foreground arrives for same/lower rev
    const headlessPromise = handleSilentSyncPing({
      type: 'sync_list',
      listId: 'list-hl',
      revision: '10',
    });
    await Promise.resolve();
    const fgSameRevPromise = handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-hl', revision: '10' },
      qc,
    );
    const fgLowerRevPromise = handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-hl', revision: '9' },
      qc,
    );

    releaseFetch();
    await expect(
      Promise.all([headlessPromise, fgSameRevPromise, fgLowerRevPromise]),
    ).resolves.toEqual([true, true, true]);

    expect(getSpy).toHaveBeenCalledTimes(2);
    expect(qc.getQueryData(['todos', 'list-hl'])).toEqual([syncedTodo]);
    expect(qc.getQueryData(['active_list_todos_preview', 'list-hl'])).toEqual([syncedTodo]);
    expect(qc.getQueryData(['list_meta', 'list-hl'])).toEqual({
      id: 'list-hl',
      name: 'Updated Name',
    });
    expect(qc.getQueryData(['lists', 'all'])).toEqual([{ id: 'list-hl', name: 'Updated Name' }]);
    expect(mocks.widgetSync.syncAllWidgets).toHaveBeenCalledWith(qc);

    // 2. Late foreground upgrade arriving while syncAllWidgets(undefined) is in-flight still updates qc
    vi.clearAllMocks();
    const qcLate = new QueryClient();
    let releaseWidgetSync!: () => void;
    const widgetGate = new Promise<void>((resolve) => {
      releaseWidgetSync = resolve;
    });
    let lateUpgradeTriggered = false;
    mocks.widgetSync.syncAllWidgets.mockImplementationOnce(async (passedQc) => {
      expect(passedQc).toBeUndefined();
      lateUpgradeTriggered = true;
      await widgetGate;
    });
    getSpy.mockImplementation(async (url: string) => {
      if (url.startsWith('/api/v1/lists/list-hl-late')) {
        return { data: { list: { id: 'list-hl-late', name: 'Late Upgrade' } } };
      }
      return { data: { todos: [{ ...syncedTodo, listId: 'list-hl-late' }] } };
    });

    const lateHeadless = handleSilentSyncPing({
      type: 'sync_list',
      listId: 'list-hl-late',
      revision: '4',
    });
    await vi.waitFor(() => expect(lateUpgradeTriggered).toBe(true));
    const lateFg = handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-hl-late', revision: '4' },
      qcLate,
    );
    releaseWidgetSync();
    await expect(Promise.all([lateHeadless, lateFg])).resolves.toEqual([true, true]);
    expect(qcLate.getQueryData(['todos', 'list-hl-late'])).toEqual([
      { ...syncedTodo, listId: 'list-hl-late' },
    ]);
    expect(mocks.widgetSync.syncAllWidgets).toHaveBeenLastCalledWith(qcLate);
  });

  it('preserves higher pending revision over unversioned rev 0 and ignores stale pings when pending is rev 0', async () => {
    const qc = new QueryClient();
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    let callSeq = 0;
    let releaseSecond!: () => void;
    const secondGate = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });

    vi.spyOn(clientModule.apiClient, 'get').mockImplementation(async (url: string) => {
      if (url.startsWith('/api/v1/lists/list-rev-order')) {
        callSeq += 1;
        if (callSeq === 1) {
          await firstGate;
        } else if (callSeq === 2) {
          await secondGate;
        }
        return { data: { list: { id: 'list-rev-order', name: `Pass ${callSeq}` } } };
      }
      return {
        data: {
          todos: [
            {
              id: `t-${callSeq}`,
              listId: 'list-rev-order',
              text: `Pass ${callSeq}`,
              completed: false,
              priority: 'none',
              createdAt: 100,
              reminderSent: false,
              recurrence: 'none',
            },
          ],
        },
      };
    });

    // Case A: active=5, pending=6, incoming unversioned=0 -> keeps pending at 6 (so later rev=6 coalesces!)
    const p5 = handleSilentSyncPing({ type: 'sync_list', listId: 'list-rev-order', revision: '5' });
    await Promise.resolve();
    const p6 = handleSilentSyncPing({ type: 'sync_list', listId: 'list-rev-order', revision: '6' });
    const p0Unversioned = handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-rev-order', revision: '0' },
      qc,
    );

    releaseFirst();
    // Wait until pass 2 (pending rev 6) is in flight at secondGate
    await vi.waitFor(() => expect(callSeq).toBe(2));

    // If pending retained revision 6 instead of being overwritten to 0, another rev 6 coalesces onto pass 2!
    const p6Duplicate = handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-rev-order', revision: '6' },
      qc,
    );
    releaseSecond();

    await expect(Promise.all([p5, p6, p0Unversioned, p6Duplicate])).resolves.toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(callSeq).toBe(2);
    expect(qc.getQueryData<TodoItem[]>(['todos', 'list-rev-order'])?.[0]?.text).toBe('Pass 2');

    // Case B: active=5, pending=0 (forced refresh), stale incoming=3 -> ignores stale 3, pending rev 0 still runs!
    callSeq = 0;
    let releaseB1!: () => void;
    const b1Gate = new Promise<void>((resolve) => {
      releaseB1 = resolve;
    });
    vi.spyOn(clientModule.apiClient, 'get').mockImplementation(async (url: string) => {
      if (url.startsWith('/api/v1/lists/list-rev-stale')) {
        callSeq += 1;
        if (callSeq === 1) {
          await b1Gate;
        }
        return { data: { list: { id: 'list-rev-stale', name: `B-${callSeq}` } } };
      }
      return {
        data: {
          todos: [
            {
              id: `tb-${callSeq}`,
              listId: 'list-rev-stale',
              text: callSeq === 1 ? 'Initial v5' : 'Forced rev 0 refresh',
              completed: false,
              priority: 'none',
              createdAt: 100,
              reminderSent: false,
              recurrence: 'none',
            },
          ],
        },
      };
    });

    const pb5 = handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-rev-stale', revision: '5' },
      qc,
    );
    await Promise.resolve();
    const pb0 = handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-rev-stale', revision: '0' },
      qc,
    );
    const pbStale3 = handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-rev-stale', revision: '3' },
      qc,
    );
    releaseB1();

    await expect(Promise.all([pb5, pb0, pbStale3])).resolves.toEqual([true, true, true]);
    expect(callSeq).toBe(2);
    expect(qc.getQueryData<TodoItem[]>(['todos', 'list-rev-stale'])?.[0]?.text).toBe(
      'Forced rev 0 refresh',
    );
  });

  it('preserves pending offline outbox edits when silent push updates React Query todo caches', async () => {
    const qc = new QueryClient();
    const origReminderAt = 1_700_000_000_000;
    const snoozedReminderAt = origReminderAt + 15 * 60_000;

    mocks.asyncMap.set(
      SYNX_OFFLINE_OUTBOX_KEY,
      JSON.stringify([
        {
          opId: 'op-complete-t1',
          listId: 'list-outbox',
          todoId: 't-local-done',
          accountUserId: 'user-active',
          kind: 'complete',
          at: 1000,
          payload: { completed: true, source: 'notification' },
        },
        {
          opId: 'op-snooze-t2',
          listId: 'list-outbox',
          todoId: 't-local-snooze',
          accountUserId: 'user-active',
          expectedReminderAt: origReminderAt,
          kind: 'snooze',
          at: 1001,
          payload: { reminderAt: snoozedReminderAt },
        },
        // Different account & different list ops must NOT affect this list's cache
        {
          opId: 'op-other-account',
          listId: 'list-outbox',
          todoId: 't-remote-edit',
          accountUserId: 'user-other',
          kind: 'complete',
          at: 1002,
          payload: { completed: true },
        },
        {
          opId: 'op-other-list',
          listId: 'list-other',
          todoId: 't-remote-edit',
          accountUserId: 'user-active',
          kind: 'complete',
          at: 1003,
          payload: { completed: true },
        },
      ]),
    );

    const serverTodos: TodoItem[] = [
      {
        id: 't-local-done',
        listId: 'list-outbox',
        text: 'Local completed offline',
        completed: false,
        priority: 'none',
        createdAt: 100,
        reminderSent: false,
        recurrence: 'none',
      },
      {
        id: 't-local-snooze',
        listId: 'list-outbox',
        text: 'Local snoozed offline',
        completed: false,
        priority: 'high',
        createdAt: 101,
        reminderAt: origReminderAt,
        reminderSent: true,
        recurrence: 'none',
      },
      {
        id: 't-remote-edit',
        listId: 'list-outbox',
        text: 'Edited on another device',
        completed: false,
        priority: 'low',
        createdAt: 102,
        reminderSent: false,
        recurrence: 'none',
      },
    ];

    qc.setQueryData(['active_list_todos_preview', 'list-outbox'], []);

    vi.spyOn(clientModule.apiClient, 'get').mockImplementation(async (url: string) => {
      if (url.startsWith('/api/v1/lists/list-outbox')) {
        return { data: { list: { id: 'list-outbox', name: 'Outbox List' } } };
      }
      return { data: { todos: serverTodos } };
    });

    const ok = await handleSilentSyncPing(
      { type: 'sync_list', listId: 'list-outbox', revision: '15', accountUserId: 'user-active' },
      qc,
    );
    expect(ok).toBe(true);

    const cachedTodos = qc.getQueryData<TodoItem[]>(['todos', 'list-outbox']);
    expect(cachedTodos).toBeDefined();
    expect(cachedTodos?.find((t) => t.id === 't-local-done')?.completed).toBe(true);
    expect(cachedTodos?.find((t) => t.id === 't-local-snooze')?.reminderAt).toBe(snoozedReminderAt);
    expect(cachedTodos?.find((t) => t.id === 't-local-snooze')?.reminderSent).toBe(false);
    expect(cachedTodos?.find((t) => t.id === 't-remote-edit')).toMatchObject({
      text: 'Edited on another device',
      completed: false,
    });
    expect(qc.getQueryData<TodoItem[]>(['active_list_todos_preview', 'list-outbox'])).toEqual(
      cachedTodos,
    );
  });
});
