import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Linking, Platform } from 'react-native';
import type { QueryClient } from '@tanstack/react-query';
import { callMobileApi } from '../api/callMobileApi';
import {
  DEVICE_PUSH_TOKEN_KEY,
  executeWithAccountAuth,
  getOrCreateDeviceId,
  readMobileAccountStore,
  resolveAccountRequestAuth,
  type AccountRequestAuth,
} from '../api/client';
import {
  API_ENDPOINTS,
  SOFT_ASK_REASK_MS,
  evaluateSoftAskPolicy,
  mapExpoPermissionToStatus,
  REMINDER_NOTIFICATION_CATEGORY,
  REMINDER_ACTION_COMPLETE,
  REMINDER_ACTION_SNOOZE,
  SUBTASK_CONFIRM_NOTIFICATION_CATEGORY,
  REMINDER_ACTION_COMPLETE_ALL,
  REMINDER_ACTION_COMPLETE_PARENT_ONLY,
  REMINDER_ACTION_CANCEL_SUBTASK_PROMPT,
  SYNX_OFFLINE_OUTBOX_KEY,
  SYNX_PENDING_NOTIFICATION_OPS_KEY,
  computeSnoozedReminderAt,
  reminderSnoozeDurationMs,
  reminderNotificationIdentifier,
  subtaskPromptNotificationIdentifier,
  extractReminderNotificationActionPayload,
  extractNotificationTapTarget,
  classifyOutboxReplayError,
  fromPendingNotificationOp,
  applySetCompletedLocal,
  applySetCompletedWithSubtasksLocal,
  isRepeatingTaskRecurrence,
  shouldPromptSubtaskCompletion,
  getIncompleteSubtasks,
  buildCompleteTaskDeepLink,
  extractSubtaskPromptNotificationTap,
  extractMobileUpdateNotificationTap,
  extractSilentSyncPushData,
  shouldSuppressNotificationForSilentSync,
  APP_UPDATE_NOTIFICATION_CHANNEL,
  type PushPermissionStatus,
  type SubtaskCompletionAction,
  type TodoItem,
} from '../shared';
import { syncTaskToNativeCalendar } from './calendar';
import { getCachedListName } from './listNames';
import { drainOfflineOutbox, enqueueOfflineOutboxOp } from './offlineOutbox';
import { handleSilentSyncPing } from './silentSync';
import { readSnoozeMinutesForNotification } from './snoozePreferences';
import { notifyOpenSubtasksForTask } from './subtaskPromptNotification';
import { syncAllWidgets } from './widgetSync';
import { QUERY_CACHE_STORAGE_KEY } from './storage';
import { requestTaskCompletePrompt } from './taskCompleteRequests';
import { requestMobileUpdateNotificationAction } from './updateNotificationRequests';
import {
  requestAccountSwitchForNotification,
  requestNotificationNavigation,
} from './accountSwitchBridge';

export { SOFT_ASK_REASK_MS, SYNX_OFFLINE_OUTBOX_KEY, SYNX_PENDING_NOTIFICATION_OPS_KEY };
export type { PushPermissionStatus };

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    if (shouldSuppressNotificationForSilentSync(notification)) {
      return {
        shouldShowAlert: false,
        shouldShowBanner: false,
        shouldShowList: false,
        shouldPlaySound: false,
        shouldSetBadge: false,
      };
    }
    return {
      shouldShowAlert: true,
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    };
  },
});

export const REMINDER_NOTIFICATION_TASK = 'synx-reminder-notification-task';

const SOFT_ASK_DECLINED_AT_KEY = 'SYNX_PUSH_SOFT_ASK_DECLINED_AT';
const SOFT_ASK_REMINDER_NUDGED_KEY = 'SYNX_PUSH_SOFT_ASK_REMINDER_NUDGED';
export const PUSH_USER_DISABLED_KEY = 'SYNX_PUSH_USER_DISABLED';

export async function ensureReminderNotificationCategory(): Promise<void> {
  if (Platform.OS === 'web') return;
  if (typeof Notifications.setNotificationCategoriesAsync !== 'function') return;
  await Notifications.setNotificationCategoriesAsync([
    {
      identifier: REMINDER_NOTIFICATION_CATEGORY,
      actions: [
        {
          identifier: REMINDER_ACTION_COMPLETE,
          buttonTitle: 'Complete',
          options: {
            opensAppToForeground: false,
            isAuthenticationRequired: false,
          },
        },
        {
          identifier: REMINDER_ACTION_SNOOZE,
          buttonTitle: 'Snooze',
          options: {
            opensAppToForeground: false,
            isAuthenticationRequired: false,
          },
        },
      ],
    },
    {
      identifier: SUBTASK_CONFIRM_NOTIFICATION_CATEGORY,
      actions: [
        {
          identifier: REMINDER_ACTION_COMPLETE_ALL,
          buttonTitle: 'Complete all',
          options: {
            opensAppToForeground: false,
            isAuthenticationRequired: false,
          },
        },
        {
          identifier: REMINDER_ACTION_COMPLETE_PARENT_ONLY,
          buttonTitle: 'Keep subtasks',
          options: {
            opensAppToForeground: false,
            isAuthenticationRequired: false,
          },
        },
        {
          identifier: REMINDER_ACTION_CANCEL_SUBTASK_PROMPT,
          buttonTitle: 'Cancel',
          options: {
            opensAppToForeground: false,
            isAuthenticationRequired: false,
          },
        },
      ],
    },
  ]);
}

/**
 * Safely reads the app icon badge count.
 * On Android (Expo SDK 59+), `ShortcutBadger` was removed so `getBadgeCountAsync` returns `0`.
 */
export async function getNotificationBadgeCountAsync(): Promise<number> {
  if (Platform.OS === 'web' || Platform.OS === 'android') return 0;
  if (typeof Notifications.getBadgeCountAsync !== 'function') return 0;
  try {
    const count = await Notifications.getBadgeCountAsync();
    return typeof count === 'number' && Number.isFinite(count) ? Math.max(0, count) : 0;
  } catch {
    return 0;
  }
}

/**
 * Safely updates the app icon badge count.
 * On Android (Expo SDK 59+), `ShortcutBadger` was removed so `setBadgeCountAsync` returns `false`.
 */
export async function setNotificationBadgeCountAsync(count: number): Promise<boolean> {
  if (Platform.OS === 'web' || Platform.OS === 'android') return false;
  if (typeof Notifications.setBadgeCountAsync !== 'function') return false;
  try {
    const normalized = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
    return await Notifications.setBadgeCountAsync(normalized);
  } catch {
    return false;
  }
}

export async function isPushDisabledByUser(): Promise<boolean> {
  const val = await AsyncStorage.getItem(PUSH_USER_DISABLED_KEY);
  return val === 'true';
}

export async function setPushDisabledByUser(disabled: boolean): Promise<void> {
  if (disabled) {
    await AsyncStorage.setItem(PUSH_USER_DISABLED_KEY, 'true');
  } else {
    await AsyncStorage.removeItem(PUSH_USER_DISABLED_KEY);
  }
}

export async function ensureAndroidAppUpdatesChannel(): Promise<void> {
  if (
    Platform.OS !== 'android' ||
    typeof Notifications.setNotificationChannelAsync !== 'function'
  ) {
    return;
  }
  const importance =
    Notifications.AndroidImportance?.DEFAULT ?? Notifications.AndroidImportance?.HIGH ?? 3;
  await Notifications.setNotificationChannelAsync(APP_UPDATE_NOTIFICATION_CHANNEL, {
    name: 'App Updates',
    importance,
  });
}

export async function ensureAndroidReminderChannel(): Promise<void> {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('task_reminders', {
      name: 'Task Reminders',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#6366f1',
    });
  }
  await ensureAndroidAppUpdatesChannel().catch(() => {});
  await ensureReminderNotificationCategory();
}

export async function getPushPermissionStatus(): Promise<PushPermissionStatus> {
  const { status, canAskAgain } = await Notifications.getPermissionsAsync();
  const mapped = mapExpoPermissionToStatus({ status, canAskAgain });
  if (mapped === 'granted' && Platform.OS === 'android') {
    try {
      const channel = await Notifications.getNotificationChannelAsync('task_reminders');
      if (channel && channel.importance === Notifications.AndroidImportance.NONE) {
        return 'blocked';
      }
    } catch {
      // Ignore channel query errors and fall back to mapped permission
    }
  }
  return mapped;
}

async function readSafeAccountStore() {
  try {
    const store = await readMobileAccountStore();
    return store.accounts.length > 0 || store.activeUserId ? store : null;
  } catch {
    return null;
  }
}

/** Obtain device token and register with API for all signed-in accounts. */
export async function registerPushTokenForAllAccounts(
  accounts: readonly { userId: string; accessToken: string }[],
  options?: { respectUserOptOut?: boolean },
): Promise<string | null> {
  if (options?.respectUserOptOut !== false && (await isPushDisabledByUser())) {
    return null;
  }
  await ensureAndroidReminderChannel();
  const status = await getPushPermissionStatus();
  if (status !== 'granted') return null;

  try {
    const tokenData = await Notifications.getDevicePushTokenAsync();
    const token = tokenData.data;
    if (!token) return null;

    const deviceId = await getOrCreateDeviceId();
    const payload = {
      token,
      platform: Platform.OS,
      ...(deviceId ? { deviceId } : {}),
    };

    if (accounts.length === 0) {
      await callMobileApi(API_ENDPOINTS.devices.register(), payload);
    } else {
      await Promise.all(
        accounts.map((acc) =>
          callMobileApi(API_ENDPOINTS.devices.register(), payload, {
            skipAuthRefresh: true,
            headers: { Authorization: `Bearer ${acc.accessToken}` },
          }).catch(() => {
            // Individual account registration errors must not block other accounts.
          }),
        ),
      );
    }
    await SecureStore.setItemAsync(DEVICE_PUSH_TOKEN_KEY, token);
    return token;
  } catch (e) {
    console.error('Failed to register push token', e);
    return null;
  }
}

/** Obtain device token and register with API. Assumes OS permission already granted. */
export async function registerPushTokenIfPermitted(options?: {
  respectUserOptOut?: boolean;
}): Promise<string | null> {
  if (options?.respectUserOptOut !== false && (await isPushDisabledByUser())) {
    return null;
  }
  await ensureAndroidReminderChannel();
  const status = await getPushPermissionStatus();
  if (status !== 'granted') return null;

  try {
    const tokenData = await Notifications.getDevicePushTokenAsync();
    const token = tokenData.data;
    if (!token) return null;

    const deviceId = await getOrCreateDeviceId();
    const payload = {
      token,
      platform: Platform.OS,
      ...(deviceId ? { deviceId } : {}),
    };
    const store = await readSafeAccountStore();
    if (store && store.accounts.length > 0) {
      await Promise.all(
        store.accounts.map((acc) =>
          callMobileApi(API_ENDPOINTS.devices.register(), payload, {
            skipAuthRefresh: true,
            headers: { Authorization: `Bearer ${acc.accessToken}` },
          }).catch(() => {}),
        ),
      );
    } else {
      await callMobileApi(API_ENDPOINTS.devices.register(), payload);
    }
    await SecureStore.setItemAsync(DEVICE_PUSH_TOKEN_KEY, token);
    return token;
  } catch (e) {
    console.error('Failed to register push token', e);
    return null;
  }
}

/**
 * Request OS permission (after soft ask), then register token on grant.
 * Returns the token, or null if denied / failed.
 */
export async function requestAndRegisterPush(): Promise<string | null> {
  await setPushDisabledByUser(false);
  await ensureAndroidReminderChannel();

  const existing = await Notifications.getPermissionsAsync();
  let finalStatus: string = existing.status;

  if (finalStatus !== 'granted') {
    if (!existing.canAskAgain) {
      return null;
    }
    const requested = await Notifications.requestPermissionsAsync();
    finalStatus = requested.status;
  }

  if (finalStatus !== 'granted') {
    return null;
  }

  return registerPushTokenIfPermitted();
}

/** @deprecated Prefer requestAndRegisterPush / registerPushTokenIfPermitted */
export async function registerForPushNotificationsAsync(): Promise<string | null> {
  return requestAndRegisterPush();
}

/** Upper bound for an unregister request, so a slow network never leaves it hanging. */
const UNREGISTER_TIMEOUT_MS = 5000;

/**
 * Tell the server to stop sending pushes to this device. The server accepts the
 * push token without a valid session, and the request skips the 401 refresh /
 * sign-out handling, so it works after the session has expired and can never
 * loop. Never throws.
 */
async function sendUnregisterRequest(
  devicePushToken: string,
  options?: { userId?: string; accessToken?: string; allAccounts?: boolean },
): Promise<void> {
  try {
    const payload: { token: string; userId?: string; allAccounts?: boolean } = {
      token: devicePushToken,
    };
    if (options?.allAccounts) {
      payload.allAccounts = true;
    } else if (options?.userId) {
      payload.userId = options.userId;
    }
    await callMobileApi(API_ENDPOINTS.devices.unregister(), payload, {
      timeout: UNREGISTER_TIMEOUT_MS,
      skipAuthRefresh: true,
      ...(options?.accessToken
        ? { headers: { Authorization: `Bearer ${options.accessToken}` } }
        : {}),
    });
  } catch {
    // Best effort: offline or server error. The server also drops tokens FCM rejects.
  }
}

/** Settings toggle: stop device notifications for this device (all signed-in accounts). */
export async function unregisterPushToken(): Promise<void> {
  try {
    const devicePushToken = await SecureStore.getItemAsync(DEVICE_PUSH_TOKEN_KEY);
    if (devicePushToken) {
      await sendUnregisterRequest(devicePushToken, { allAccounts: true });
      await SecureStore.deleteItemAsync(DEVICE_PUSH_TOKEN_KEY);
    }
  } catch (e) {
    console.error('Failed to unregister push token', e);
  }
}

/**
 * Sign-out (manual or forced): forget the stored push token and unregister it
 * in the background, so sign-out never waits on the network.
 */
export async function releasePushTokenForSignOut(options?: {
  keepLocalToken?: boolean;
  userId?: string;
  accessToken?: string;
  allAccounts?: boolean;
}): Promise<void> {
  try {
    const devicePushToken = await SecureStore.getItemAsync(DEVICE_PUSH_TOKEN_KEY);
    if (!devicePushToken) return;
    if (!options?.keepLocalToken) {
      await SecureStore.deleteItemAsync(DEVICE_PUSH_TOKEN_KEY);
    }
    void sendUnregisterRequest(devicePushToken, {
      userId: options?.userId,
      accessToken: options?.accessToken,
      allAccounts: options?.allAccounts,
    });
  } catch (e) {
    console.error('Failed to release push token on sign-out', e);
  }
}

export async function hasStoredPushToken(): Promise<boolean> {
  const token = await SecureStore.getItemAsync(DEVICE_PUSH_TOKEN_KEY);
  return Boolean(token);
}

export async function markSoftAskDeclined(): Promise<void> {
  await AsyncStorage.setItem(SOFT_ASK_DECLINED_AT_KEY, String(Date.now()));
}

export async function clearSoftAskDeclined(): Promise<void> {
  await AsyncStorage.removeItem(SOFT_ASK_DECLINED_AT_KEY);
  await AsyncStorage.removeItem(SOFT_ASK_REMINDER_NUDGED_KEY);
}

export async function shouldShowSoftAsk(options?: {
  /** Contextual re-ask when user first sets a reminder after declining */
  contextualReminder?: boolean;
}): Promise<boolean> {
  let status = await getPushPermissionStatus();
  // denied + cannot ask again → treat as blocked for policy
  if (status === 'denied') {
    const perms = await Notifications.getPermissionsAsync();
    if (!perms.canAskAgain) status = 'blocked';
  }

  const declinedAtRaw = await AsyncStorage.getItem(SOFT_ASK_DECLINED_AT_KEY);
  const declinedAt = declinedAtRaw != null ? Number(declinedAtRaw) : null;
  const nudged = await AsyncStorage.getItem(SOFT_ASK_REMINDER_NUDGED_KEY);

  return evaluateSoftAskPolicy({
    permission: status,
    declinedAt,
    contextualReminderNudged: Boolean(nudged),
    contextualReminder: options?.contextualReminder,
  });
}

export async function markContextualReminderNudgeShown(): Promise<void> {
  await AsyncStorage.setItem(SOFT_ASK_REMINDER_NUDGED_KEY, '1');
}

export async function openAppSystemSettings(): Promise<void> {
  await Linking.openSettings();
}

export async function scheduleLocalNotification(
  id: string,
  title: string,
  body: string,
  triggerTimestamp: number,
  options?: {
    todoId?: string;
    listId?: string;
    accountUserId?: string;
    recurrence?: string;
    expectedReminderAt?: number | null;
  },
) {
  if (triggerTimestamp <= Date.now()) return;
  await ensureReminderNotificationCategory().catch(() => {});
  const todoId = options?.todoId ?? id;
  await Notifications.scheduleNotificationAsync({
    identifier: id,
    content: {
      title,
      body,
      sound: true,
      categoryIdentifier: REMINDER_NOTIFICATION_CATEGORY,
      data: {
        todoId,
        ...(options?.listId ? { listId: options.listId } : {}),
        ...(options?.accountUserId ? { accountUserId: options.accountUserId } : {}),
        ...(options?.recurrence ? { recurrence: options.recurrence } : {}),
        ...(options?.expectedReminderAt !== undefined
          ? { expectedReminderAt: options.expectedReminderAt }
          : {}),
        title,
        message: body,
        categoryId: REMINDER_NOTIFICATION_CATEGORY,
        channelId: 'task_reminders',
      },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: new Date(triggerTimestamp),
    },
  });
}

export async function cancelLocalNotification(id: string) {
  await Notifications.cancelScheduledNotificationAsync(id);
}

const ACTION_DEDUP_WINDOW_MS = 2000;
const handledActionKeys = new Map<string, number>();

/** Testing helper to clear in-memory deduplication state between runs. */
export function resetNotificationActionDedupForTests(): void {
  handledActionKeys.clear();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function getRecordProp(value: unknown, key: string): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  const nested = value[key];
  return isRecord(nested) ? nested : null;
}

function readErrorInfo(err: unknown): {
  status: number | undefined;
  code: string | undefined;
  openSubtaskCount: number | undefined;
} {
  const response = getRecordProp(err, 'response');
  const data = getRecordProp(response, 'data');
  return {
    status: typeof response?.status === 'number' ? response.status : undefined,
    code: typeof data?.code === 'string' ? data.code : undefined,
    openSubtaskCount:
      typeof data?.openSubtaskCount === 'number' ? data.openSubtaskCount : undefined,
  };
}

function getActionDedupKey(
  rawEvent: unknown,
  notificationId: string,
  todoId: string,
  actionIdentifier: string,
): string {
  const root = isRecord(rawEvent) ? rawEvent : null;
  const event =
    root && typeof root.actionIdentifier === 'string' ? root : getRecordProp(root, 'data');
  const notification = getRecordProp(event, 'notification');
  const dateTag = typeof notification?.date === 'number' ? String(notification.date) : '';
  return `${notificationId || todoId}:${actionIdentifier}:${dateTag}`;
}

function shouldDeduplicateAction(key: string, now: number): boolean {
  for (const [k, at] of handledActionKeys.entries()) {
    if (now - at > 5 * 60 * 1000) {
      handledActionKeys.delete(k);
    }
  }
  const previousAt = handledActionKeys.get(key);
  if (
    previousAt !== undefined &&
    (!key.endsWith(':') ? true : now - previousAt < ACTION_DEDUP_WINDOW_MS)
  ) {
    return true;
  }
  handledActionKeys.set(key, now);
  return false;
}

function findTodoInList(list: TodoItem[] | undefined, todoId: string): TodoItem | undefined {
  if (!list) return undefined;
  for (const item of list) {
    if (item.id === todoId) return item;
    const subMatch = item.subtasks?.find((s) => s.id === todoId);
    if (subMatch) return subMatch;
  }
  return undefined;
}

function findTodoInQueryCaches(
  queryClient: QueryClient | undefined,
  listId: string | undefined,
  todoId: string,
): TodoItem | undefined {
  if (!queryClient) return undefined;
  if (listId) {
    const direct =
      findTodoInList(queryClient.getQueryData<TodoItem[]>(['todos', listId]), todoId) ??
      findTodoInList(
        queryClient.getQueryData<TodoItem[]>(['active_list_todos_preview', listId]),
        todoId,
      );
    if (direct) return direct;
  }
  for (const [, data] of queryClient.getQueriesData<TodoItem[]>({ queryKey: ['todos'] })) {
    const match = findTodoInList(data, todoId);
    if (match) return match;
  }
  return undefined;
}

type LocalTodoLookup = { todo: TodoItem; listTodos: TodoItem[] };

function findTodoWithListInQueryCaches(
  queryClient: QueryClient | undefined,
  listId: string | undefined,
  todoId: string,
): LocalTodoLookup | undefined {
  if (!queryClient) return undefined;
  const lists: (TodoItem[] | undefined)[] = [];
  if (listId) lists.push(queryClient.getQueryData<TodoItem[]>(['todos', listId]));
  for (const [, data] of queryClient.getQueriesData<TodoItem[]>({ queryKey: ['todos'] })) {
    lists.push(data);
  }
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    const todo = findTodoInList(list, todoId);
    if (todo) return { todo, listTodos: list };
  }
  return undefined;
}

/**
 * Reads a task and its list from the app's saved query cache on disk. Used when
 * a notification action runs without the app open (no in-memory cache yet).
 */
async function findTodoInPersistedCache(
  listId: string | undefined,
  todoId: string,
): Promise<LocalTodoLookup | undefined> {
  try {
    const raw = await AsyncStorage.getItem(QUERY_CACHE_STORAGE_KEY);
    if (!raw) return undefined;
    const parsed: unknown = JSON.parse(raw);
    const clientState = getRecordProp(parsed, 'clientState');
    const queries = Array.isArray(clientState?.queries) ? clientState.queries : [];
    const todoLists = queries
      .filter(
        (q): q is Record<string, unknown> =>
          isRecord(q) && Array.isArray(q.queryKey) && q.queryKey[0] === 'todos',
      )
      .sort((a, b) => {
        // Prefer the reminder's own list.
        const aOwn = Array.isArray(a.queryKey) && a.queryKey[1] === listId ? 0 : 1;
        const bOwn = Array.isArray(b.queryKey) && b.queryKey[1] === listId ? 0 : 1;
        return aOwn - bOwn;
      });
    for (const q of todoLists) {
      const state = getRecordProp(q, 'state');
      const list = state?.data;
      if (!Array.isArray(list)) continue;
      const typedList: TodoItem[] = list.filter((item): item is TodoItem => isRecord(item));
      const todo = findTodoInList(typedList, todoId);
      if (todo) return { todo, listTodos: typedList };
    }
  } catch {
    // Missing or unreadable cache: treat the task as unknown.
  }
  return undefined;
}

async function findTodoLocally(
  queryClient: QueryClient | undefined,
  listId: string | undefined,
  todoId: string,
): Promise<LocalTodoLookup | undefined> {
  return (
    findTodoWithListInQueryCaches(queryClient, listId, todoId) ??
    (await findTodoInPersistedCache(listId, todoId))
  );
}

/** How long a reminder Complete waits for the server before it stops and asks. */
const SERVER_LOOKUP_TIMEOUT_MS = 5000;

type ServerLookupResult =
  | { status: 'found'; lookup: LocalTodoLookup }
  | { status: 'missing' }
  | { status: 'failed' };

/**
 * The task isn't saved on this phone, so ask the server for its list (the
 * task and its subtasks come back together). Gives up after a few seconds.
 * "failed" covers offline, errors, timeouts and a reminder with no list.
 */
async function fetchTodoFromServer(
  listId: string | undefined,
  todoId: string,
  accountAuth?: AccountRequestAuth,
): Promise<ServerLookupResult> {
  if (!listId) return { status: 'failed' };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const controller = typeof AbortController === 'function' ? new AbortController() : undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller?.abort();
        reject(new Error('Timed out'));
      }, SERVER_LOOKUP_TIMEOUT_MS);
    });
    const effectiveAuth: AccountRequestAuth = accountAuth ?? { isNonActiveAccount: false };
    const res = await Promise.race([
      executeWithAccountAuth(effectiveAuth, (extra) =>
        callMobileApi<{ todos?: TodoItem[] }>(API_ENDPOINTS.todos.list(listId), undefined, {
          timeout: SERVER_LOOKUP_TIMEOUT_MS,
          ...(controller ? { signal: controller.signal } : {}),
          ...(extra ?? {}),
        }),
      ),
      timeout,
    ]);
    const todos = res?.data?.todos;
    if (!Array.isArray(todos)) return { status: 'failed' };
    const todo = findTodoInList(todos, todoId);
    return todo ? { status: 'found', lookup: { todo, listTodos: todos } } : { status: 'missing' };
  } catch {
    return { status: 'failed' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function askAboutOpenSubtasks(
  payload: {
    todoId: string;
    listId?: string;
    accountUserId?: string;
    notificationId: string;
    title?: string;
  },
  local: LocalTodoLookup | undefined,
  allowInAppPrompt = true,
): Promise<void> {
  if (payload.notificationId && typeof Notifications.dismissNotificationAsync === 'function') {
    await Notifications.dismissNotificationAsync(payload.notificationId).catch(() => {});
  }
  const listId = payload.listId ?? local?.todo.listId;
  const openCount = local ? getIncompleteSubtasks(local.todo, local.listTodos).length : undefined;
  await notifyOpenSubtasksForTask({
    todoId: payload.todoId,
    listId,
    accountUserId: payload.accountUserId,
    // The reminder's title may be the list name, so only name the task when it's known.
    taskText: local ? local.todo.text || payload.title : undefined,
    openCount,
    openInAppIfActive: allowInAppPrompt && Boolean(local),
  });
}

/**
 * The user tapped the follow-up subtask notification: switch to the owning
 * account if needed, open the task's list, and ask Yes / No / Cancel.
 */
async function handleSubtaskPromptTap(
  tap: { todoId: string; listId?: string; accountUserId?: string; notificationId: string },
  queryClient: QueryClient | undefined,
): Promise<void> {
  if (tap.notificationId && typeof Notifications.dismissNotificationAsync === 'function') {
    await Notifications.dismissNotificationAsync(tap.notificationId).catch(() => {});
  }
  const accountAuth = await resolveAccountRequestAuth(tap.accountUserId);
  if (accountAuth.isNonActiveAccount && tap.accountUserId) {
    await requestAccountSwitchForNotification(tap.accountUserId);
  }
  const listId =
    tap.listId ??
    (accountAuth.isNonActiveAccount
      ? undefined
      : (await findTodoLocally(queryClient, undefined, tap.todoId))?.todo.listId);
  if (listId) {
    requestTaskCompletePrompt(buildCompleteTaskDeepLink(listId, tap.todoId));
  }
}

function patchTodoInQueryCaches(
  queryClient: QueryClient | undefined,
  listId: string | undefined,
  todoId: string,
  updater: (item: TodoItem) => TodoItem,
): void {
  if (!queryClient || !listId) return;
  const patchList = (old: TodoItem[] | undefined): TodoItem[] | undefined => {
    if (!old) return old;
    return old.map((t) => {
      if (t.id === todoId) return updater(t);
      if (t.subtasks?.some((s) => s.id === todoId)) {
        return {
          ...t,
          subtasks: t.subtasks.map((s) => (s.id === todoId ? updater(s) : s)),
        };
      }
      return t;
    });
  };
  queryClient.setQueryData<TodoItem[]>(['todos', listId], patchList);
  queryClient.setQueryData<TodoItem[]>(['active_list_todos_preview', listId], patchList);
}

function invalidateTodoCaches(
  queryClient: QueryClient | undefined,
  listId: string | undefined,
): void {
  if (!queryClient) return;
  if (listId) {
    void queryClient.invalidateQueries({ queryKey: ['todos', listId], refetchType: 'all' });
    void queryClient.invalidateQueries({ queryKey: ['list_meta', listId], refetchType: 'all' });
  }
  void queryClient.invalidateQueries({ queryKey: ['lists'] });
}

async function dismissReminderUiAndScheduled(
  todoId: string,
  notificationId?: string,
): Promise<void> {
  if (notificationId && typeof Notifications.dismissNotificationAsync === 'function') {
    await Notifications.dismissNotificationAsync(notificationId).catch(() => {});
  }
  const idsToCancel = new Set<string>([todoId, reminderNotificationIdentifier(todoId)]);
  if (notificationId) idsToCancel.add(notificationId);
  for (const id of idsToCancel) {
    await Notifications.cancelScheduledNotificationAsync(id).catch(() => {});
  }
}

async function applySyncedTodoSideEffects(
  todo: TodoItem | undefined,
  fallbackListId: string | undefined,
  queryClient: QueryClient | undefined,
): Promise<void> {
  const effectiveListId = todo?.listId ?? fallbackListId;
  if (queryClient && todo && effectiveListId) {
    patchTodoInQueryCaches(queryClient, effectiveListId, todo.id, (item) => ({
      ...item,
      ...todo,
      subtasks: item.subtasks,
    }));
  }
  invalidateTodoCaches(queryClient, effectiveListId);
  if (todo) {
    await syncTaskToNativeCalendar(todo, {
      listName: queryClient ? getCachedListName(queryClient, todo.listId) : undefined,
    }).catch(() => {});
  }
  await syncAllWidgets(queryClient).catch(() => {});
}

/**
 * Handles Complete or Snooze taps from reminder notifications (foreground,
 * background, lock screen, or killed/headless launch). Queues failed network
 * requests offline for replay on reconnect or foreground resume.
 */
export async function handleReminderNotificationAction(
  rawEvent: unknown,
  queryClient?: QueryClient,
): Promise<boolean> {
  const updateTap = extractMobileUpdateNotificationTap(rawEvent);
  if (updateTap) {
    const tapTargetKey =
      updateTap.kind === 'ota_update' ? (updateTap.updateId ?? updateTap.kind) : updateTap.kind;
    const tapKey = getActionDedupKey(
      rawEvent,
      updateTap.notificationId,
      tapTargetKey,
      'update_tap',
    );
    if (shouldDeduplicateAction(tapKey, Date.now())) return false;
    if (updateTap.notificationId && typeof Notifications.dismissNotificationAsync === 'function') {
      await Notifications.dismissNotificationAsync(updateTap.notificationId).catch(() => {});
    }
    requestMobileUpdateNotificationAction(updateTap);
    return true;
  }

  const promptTap = extractSubtaskPromptNotificationTap(rawEvent);
  if (promptTap) {
    const tapKey = getActionDedupKey(rawEvent, promptTap.notificationId, promptTap.todoId, 'tap');
    if (shouldDeduplicateAction(tapKey, Date.now())) return false;
    await handleSubtaskPromptTap(promptTap, queryClient);
    return true;
  }

  const payload = extractReminderNotificationActionPayload(rawEvent);
  if (!payload) {
    const tapTarget = extractNotificationTapTarget(rawEvent);
    if (!tapTarget) return false;
    const tapKey = getActionDedupKey(
      rawEvent,
      tapTarget.notificationId,
      tapTarget.todoId ?? tapTarget.listId ?? 'tap',
      'default_tap',
    );
    if (shouldDeduplicateAction(tapKey, Date.now())) return false;
    const accountAuth = await resolveAccountRequestAuth(tapTarget.accountUserId);
    if (accountAuth.isNonActiveAccount && tapTarget.accountUserId) {
      await requestAccountSwitchForNotification(tapTarget.accountUserId);
    }
    if (tapTarget.listId) {
      requestNotificationNavigation({
        listId: tapTarget.listId,
        todoId: tapTarget.todoId,
      });
    }
    return true;
  }

  const now = Date.now();
  const dedupKey = getActionDedupKey(
    rawEvent,
    payload.notificationId,
    payload.todoId,
    payload.actionIdentifier,
  );
  if (shouldDeduplicateAction(dedupKey, now)) {
    return false;
  }

  const accountAuth = await resolveAccountRequestAuth(payload.accountUserId);
  const scopedQueryClient = accountAuth.isNonActiveAccount ? undefined : queryClient;

  if (payload.actionIdentifier === REMINDER_ACTION_CANCEL_SUBTASK_PROMPT) {
    const promptId = payload.notificationId || subtaskPromptNotificationIdentifier(payload.todoId);
    if (promptId && typeof Notifications.dismissNotificationAsync === 'function') {
      await Notifications.dismissNotificationAsync(promptId).catch(() => {});
    }
    return true;
  }

  if (
    payload.actionIdentifier === REMINDER_ACTION_COMPLETE_ALL ||
    payload.actionIdentifier === REMINDER_ACTION_COMPLETE_PARENT_ONLY
  ) {
    const subtaskAction: SubtaskCompletionAction =
      payload.actionIdentifier === REMINDER_ACTION_COMPLETE_ALL ? 'complete' : 'promote';
    const promptId = payload.notificationId || subtaskPromptNotificationIdentifier(payload.todoId);
    await dismissReminderUiAndScheduled(payload.todoId, promptId);

    const cachedLocal = await findTodoLocally(scopedQueryClient, payload.listId, payload.todoId);
    const effectiveListId = payload.listId ?? cachedLocal?.todo.listId;
    const isRepeat = Boolean(cachedLocal && isRepeatingTaskRecurrence(cachedLocal.todo.recurrence));
    const expectedReminderAt = isRepeat
      ? (cachedLocal?.todo.reminderAt ?? null)
      : payload.reminderAt !== undefined && isRepeatingTaskRecurrence(payload.recurrence)
        ? payload.reminderAt
        : undefined;

    if (!accountAuth.isNonActiveAccount && scopedQueryClient && effectiveListId) {
      scopedQueryClient.setQueryData<TodoItem[]>(['todos', effectiveListId], (old) =>
        old ? applySetCompletedWithSubtasksLocal(old, payload.todoId, true, subtaskAction) : old,
      );
      scopedQueryClient.setQueryData<TodoItem[]>(
        ['active_list_todos_preview', effectiveListId],
        (old) =>
          old ? applySetCompletedWithSubtasksLocal(old, payload.todoId, true, subtaskAction) : old,
      );
    }

    try {
      const completeBody = {
        completed: true,
        subtaskAction,
        ...(expectedReminderAt !== undefined ? { expectedReminderAt } : {}),
      };
      const res = await executeWithAccountAuth(accountAuth, (extra) =>
        callMobileApi<{ todo?: TodoItem; updatedSubtasks?: TodoItem[] }>(
          API_ENDPOINTS.todos.setCompleted(payload.todoId),
          completeBody,
          extra,
        ),
      );
      const updatedTodo = res.data?.todo;
      const updatedSubtasks = Array.isArray(res.data?.updatedSubtasks)
        ? res.data.updatedSubtasks
        : [];
      if (!accountAuth.isNonActiveAccount) {
        for (const sub of updatedSubtasks) {
          await syncTaskToNativeCalendar(sub, {
            listName: scopedQueryClient
              ? getCachedListName(scopedQueryClient, sub.listId)
              : undefined,
          }).catch(() => {});
        }
        await applySyncedTodoSideEffects(updatedTodo, effectiveListId, scopedQueryClient);
      }
    } catch (err: unknown) {
      const { status, code } = readErrorInfo(err);
      const classification = classifyOutboxReplayError(status, code);
      if (classification === 'retry') {
        await enqueueOfflineOutboxOp(
          fromPendingNotificationOp({
            kind: 'complete',
            todoId: payload.todoId,
            ...(effectiveListId ? { listId: effectiveListId } : {}),
            ...(payload.accountUserId ? { accountUserId: payload.accountUserId } : {}),
            completed: true,
            subtaskAction,
            at: now,
            ...(expectedReminderAt !== undefined ? { expectedReminderAt } : {}),
          }),
        );
      } else if (!accountAuth.isNonActiveAccount && scopedQueryClient && effectiveListId) {
        void scopedQueryClient.invalidateQueries({
          queryKey: ['todos', effectiveListId],
          refetchType: 'all',
        });
        void scopedQueryClient.invalidateQueries({
          queryKey: ['active_list_todos_preview', effectiveListId],
          refetchType: 'all',
        });
      }
    }
    return true;
  }

  if (payload.actionIdentifier === REMINDER_ACTION_COMPLETE) {
    // Always check the server when online so stale local caches cannot miss open
    // subtasks added elsewhere or complete an already-completed/deleted task. If
    // the server can't be reached, fall back safely to the phone's cached copy; if
    // neither has the task, post the follow-up notification instead of guessing.
    const cachedLocal = await findTodoLocally(scopedQueryClient, payload.listId, payload.todoId);
    const effectiveListId = payload.listId ?? cachedLocal?.todo.listId;
    let local: LocalTodoLookup | undefined;
    if (effectiveListId) {
      const fromServer = await fetchTodoFromServer(effectiveListId, payload.todoId, accountAuth);
      if (fromServer.status === 'missing') {
        await dismissReminderUiAndScheduled(payload.todoId, payload.notificationId);
        if (!accountAuth.isNonActiveAccount) {
          invalidateTodoCaches(scopedQueryClient, effectiveListId);
          await syncAllWidgets(scopedQueryClient).catch(() => {});
        }
        return true;
      }
      if (fromServer.status === 'found') {
        local = fromServer.lookup;
        if (!isRepeatingTaskRecurrence(local.todo.recurrence) && local.todo.completed) {
          await dismissReminderUiAndScheduled(payload.todoId, payload.notificationId);
          if (!accountAuth.isNonActiveAccount) {
            await applySyncedTodoSideEffects(local.todo, effectiveListId, scopedQueryClient);
          }
          return true;
        }
      } else {
        // Offline / error / timeout: fall back to cached local state when present.
        if (!cachedLocal) {
          await askAboutOpenSubtasks(payload, undefined, !accountAuth.isNonActiveAccount);
          return true;
        }
        local = cachedLocal;
      }
    } else {
      if (!cachedLocal) {
        await askAboutOpenSubtasks(payload, undefined, !accountAuth.isNonActiveAccount);
        return true;
      }
      local = cachedLocal;
    }

    if (local && shouldPromptSubtaskCompletion(local.todo, true, local.listTodos)) {
      await askAboutOpenSubtasks(payload, local, !accountAuth.isNonActiveAccount);
      return true;
    }

    const isRepeat = local != null && isRepeatingTaskRecurrence(local.todo.recurrence);
    const expectedReminderAt = isRepeat ? (local?.todo.reminderAt ?? null) : undefined;

    await dismissReminderUiAndScheduled(payload.todoId, payload.notificationId);
    if (!accountAuth.isNonActiveAccount) {
      patchTodoInQueryCaches(
        scopedQueryClient,
        effectiveListId,
        payload.todoId,
        (item) => applySetCompletedLocal(item, true).todo,
      );
    }

    try {
      const completeBody = {
        completed: true,
        ...(expectedReminderAt !== undefined ? { expectedReminderAt } : {}),
      };
      const res = await executeWithAccountAuth(accountAuth, (extra) =>
        callMobileApi<{ todo?: TodoItem }>(
          API_ENDPOINTS.todos.setCompleted(payload.todoId),
          completeBody,
          extra,
        ),
      );
      const updatedTodo = res.data?.todo;
      if (!accountAuth.isNonActiveAccount) {
        await applySyncedTodoSideEffects(updatedTodo, effectiveListId, scopedQueryClient);
      }
    } catch (err: unknown) {
      const { status, code, openSubtaskCount } = readErrorInfo(err);
      const classification = classifyOutboxReplayError(status, code);
      if (classification === 'open_subtasks') {
        if (!accountAuth.isNonActiveAccount) {
          invalidateTodoCaches(scopedQueryClient, effectiveListId);
          await syncAllWidgets(scopedQueryClient).catch(() => {});
        }
        await notifyOpenSubtasksForTask({
          todoId: payload.todoId,
          listId: effectiveListId,
          accountUserId: payload.accountUserId,
          taskText: local?.todo.text ?? payload.title,
          openCount: openSubtaskCount,
        });
        return true;
      }
      if (classification === 'retry') {
        await enqueueOfflineOutboxOp(
          fromPendingNotificationOp({
            kind: 'complete',
            todoId: payload.todoId,
            ...(effectiveListId ? { listId: effectiveListId } : {}),
            ...(payload.accountUserId ? { accountUserId: payload.accountUserId } : {}),
            completed: true,
            at: now,
            ...(expectedReminderAt !== undefined ? { expectedReminderAt } : {}),
          }),
        );
      }
    }
    return true;
  }

  if (payload.actionIdentifier === REMINDER_ACTION_SNOOZE) {
    if (payload.notificationId && typeof Notifications.dismissNotificationAsync === 'function') {
      await Notifications.dismissNotificationAsync(payload.notificationId).catch(() => {});
    }
    const cachedTodo = findTodoInQueryCaches(scopedQueryClient, payload.listId, payload.todoId);
    const expectedReminderAt =
      cachedTodo?.reminderAt !== undefined
        ? cachedTodo.reminderAt
        : payload.reminderAt !== undefined
          ? payload.reminderAt
          : undefined;
    const effectiveRecurrence = payload.recurrence ?? cachedTodo?.recurrence;
    const isRepeating = isRepeatingTaskRecurrence(effectiveRecurrence);
    const snoozeMinutes = await readSnoozeMinutesForNotification();
    const reminderAt = computeSnoozedReminderAt(now, reminderSnoozeDurationMs(snoozeMinutes));
    const localId = reminderNotificationIdentifier(payload.todoId);
    await scheduleLocalNotification(
      localId,
      payload.title || 'sYnX Reminder',
      payload.body || 'Task reminder',
      reminderAt,
      {
        todoId: payload.todoId,
        listId: payload.listId,
        ...(payload.accountUserId ? { accountUserId: payload.accountUserId } : {}),
        ...(effectiveRecurrence ? { recurrence: effectiveRecurrence } : {}),
        ...(expectedReminderAt !== undefined ? { expectedReminderAt } : {}),
      },
    ).catch(() => {});

    // Option A (#110): repeating tasks only snooze locally so server reminder_at
    // keeps the original time of day for the next recurrence upon completion.
    if (isRepeating) {
      return true;
    }

    if (!accountAuth.isNonActiveAccount) {
      patchTodoInQueryCaches(scopedQueryClient, payload.listId, payload.todoId, (item) => ({
        ...item,
        reminderAt,
        reminderSent: false,
      }));
    }

    try {
      const res = await executeWithAccountAuth(accountAuth, (extra) =>
        callMobileApi<{ todo?: TodoItem }>(
          API_ENDPOINTS.todos.update(payload.todoId),
          { reminderAt },
          extra,
        ),
      );
      const updatedTodo = res.data?.todo;
      if (!accountAuth.isNonActiveAccount) {
        await applySyncedTodoSideEffects(updatedTodo, payload.listId, scopedQueryClient);
      }
    } catch (err: unknown) {
      const { status } = readErrorInfo(err);
      if (classifyOutboxReplayError(status) === 'retry') {
        await enqueueOfflineOutboxOp(
          fromPendingNotificationOp({
            kind: 'snooze',
            todoId: payload.todoId,
            ...(payload.listId ? { listId: payload.listId } : {}),
            ...(payload.accountUserId ? { accountUserId: payload.accountUserId } : {}),
            reminderAt,
            ...(expectedReminderAt !== undefined ? { expectedReminderAt } : {}),
            ...(payload.title ? { title: payload.title } : {}),
            ...(payload.body ? { body: payload.body } : {}),
            at: now,
          }),
        );
      }
    }
    return true;
  }

  return false;
}

/**
 * Replays notification Complete / Snooze actions that were queued while offline
 * via the unified offline outbox (migrating legacy `SYNX_PENDING_NOTIFICATION_OPS`).
 */
export async function drainAndReplayPendingNotificationOps(
  queryClient?: QueryClient,
): Promise<void> {
  await drainOfflineOutbox(queryClient, {
    syncWidgets: () => syncAllWidgets(queryClient),
  });
}

let activeServiceQueryClient: QueryClient | undefined;

try {
  TaskManager.defineTask<Notifications.NotificationTaskPayload>(
    REMINDER_NOTIFICATION_TASK,
    async ({ data, error }) => {
      if (error || !data) {
        return Notifications.BackgroundNotificationTaskResult?.NoData;
      }
      const silentPing = extractSilentSyncPushData(data);
      if (silentPing) {
        const synced = await handleSilentSyncPing(silentPing, activeServiceQueryClient);
        return synced
          ? Notifications.BackgroundNotificationTaskResult?.NewData
          : Notifications.BackgroundNotificationTaskResult?.NoData;
      }
      const handled = await handleReminderNotificationAction(data, activeServiceQueryClient);
      return handled
        ? Notifications.BackgroundNotificationTaskResult?.NewData
        : Notifications.BackgroundNotificationTaskResult?.NoData;
    },
  );
} catch {
  // TaskManager may be unavailable in non-native environments.
}

/**
 * Registers reminder categories, background notification task, live action
 * response listener, and foreground offline-queue replay.
 */
export function startNotificationResponseService(queryClient: QueryClient): () => void {
  activeServiceQueryClient = queryClient;
  ensureAndroidReminderChannel().catch(() => {});
  ensureReminderNotificationCategory().catch(() => {});

  if (Platform.OS !== 'web' && typeof Notifications.registerTaskAsync === 'function') {
    Notifications.registerTaskAsync(REMINDER_NOTIFICATION_TASK).catch(() => {});
  }

  drainAndReplayPendingNotificationOps(queryClient).catch(() => {});

  let receivedSub: { remove?: () => void } | null = null;
  try {
    if (typeof Notifications.addNotificationReceivedListener === 'function') {
      receivedSub = Notifications.addNotificationReceivedListener((notification) => {
        const silentPing = extractSilentSyncPushData(notification);
        if (silentPing) {
          void handleSilentSyncPing(silentPing, queryClient);
        }
      });
    }
  } catch {
    // Some test mocks omit addNotificationReceivedListener on the expo-notifications namespace.
  }

  const responseSub =
    typeof Notifications.addNotificationResponseReceivedListener === 'function'
      ? Notifications.addNotificationResponseReceivedListener((response) => {
          void handleReminderNotificationAction(response, queryClient);
        })
      : null;

  // A tap on the follow-up subtask notification that launched the app may have
  // landed before the listener above existed.
  const launchResponse =
    typeof Notifications.getLastNotificationResponse === 'function'
      ? Notifications.getLastNotificationResponse()
      : null;
  if (
    launchResponse &&
    (extractSubtaskPromptNotificationTap(launchResponse) ||
      extractMobileUpdateNotificationTap(launchResponse))
  ) {
    if (typeof Notifications.clearLastNotificationResponse === 'function') {
      Notifications.clearLastNotificationResponse();
    }
    void handleReminderNotificationAction(launchResponse, queryClient);
  }

  const appStateSub = AppState.addEventListener('change', (nextState) => {
    if (nextState === 'active') {
      drainAndReplayPendingNotificationOps(queryClient).catch(() => {});
    }
  });

  return () => {
    if (activeServiceQueryClient === queryClient) {
      activeServiceQueryClient = undefined;
    }
    receivedSub?.remove?.();
    responseSub?.remove?.();
    appStateSub.remove();
  };
}
