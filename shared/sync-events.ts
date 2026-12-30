export const X_SYNX_CLIENT_ID_HEADER = 'X-sYnX-Client-Id';

export const SYNC_HEARTBEAT_INTERVAL_MS = 30_000;
export const SYNC_RECONNECT_BASE_MS = 1_000;
export const SYNC_RECONNECT_MIN_DELAY_MS = 100;
export const SYNC_RECONNECT_MAX_MS = 30_000;
export const SYNC_RECONNECTING_STATUS_DELAY_MS = 5_000;
export const SYNC_REVALIDATE_DEBOUNCE_MS = 120;
export const SYNC_MAX_CONSECUTIVE_FAILURES_BEFORE_PROBE = 3;

export const SYNC_STATUS_OFFLINE_TEXT = 'Offline, changes will sync';
export const SYNC_STATUS_RECONNECTING_TEXT = 'Reconnecting…';

export const SYNC_WS_CLOSE_NORMAL = 1000;
export const SYNC_WS_CLOSE_UNAUTHORIZED = 4401;
export const SYNC_WS_CLOSE_FORBIDDEN = 4403;
export const SYNC_WS_CLOSE_NOT_FOUND = 4404;

export type SyncChannel = 'list' | 'user';

/** Strictly metadata-only WebSocket frames for `list:{listId}` and `user:{userId}`. */
export type ListChannelServerEvent =
  | { type: 'connected'; listId: string; revision: number; catchUpNeeded?: boolean }
  | {
      type: 'list_updated';
      listId: string;
      revision: number;
      actorClientId?: string | null;
      reason?: string;
    }
  | { type: 'list_deleted'; listId: string }
  | { type: 'access_revoked'; listId: string };

export type UserSettingsSyncScope =
  | 'account'
  | 'notifications'
  | 'tasks'
  | 'appearance'
  | 'integrations'
  | 'all';

export const USER_SETTINGS_SYNC_SCOPES: readonly UserSettingsSyncScope[] = [
  'account',
  'notifications',
  'tasks',
  'appearance',
  'integrations',
  'all',
];

export type UserChannelServerEvent =
  | { type: 'connected'; channel: 'user' }
  | { type: 'lists_changed'; listId?: string; reason?: string; actorClientId?: string | null }
  | { type: 'delete_requests_changed'; listId?: string; actorClientId?: string | null }
  | { type: 'list_archived'; listId: string; archived: boolean; actorClientId?: string | null }
  | { type: 'google_tasks_changed' }
  | {
      type: 'user_settings_changed';
      scope: UserSettingsSyncScope;
      actorClientId?: string | null;
    }
  | { type: 'session_revoked' };

export function isUserSettingsSyncScope(value: unknown): value is UserSettingsSyncScope {
  return (
    typeof value === 'string' && (USER_SETTINGS_SYNC_SCOPES as readonly string[]).includes(value)
  );
}

/**
 * Determines the narrowest `user_settings_changed` scope for a settings update.
 */
export function resolveSettingsUpdateScope(changed: {
  hasAccountFields?: boolean;
  hasNotificationFields?: boolean;
  hasTaskFields?: boolean;
  hasAppearanceFields?: boolean;
  hasIntegrationFields?: boolean;
}): UserSettingsSyncScope {
  const scopes: UserSettingsSyncScope[] = [];
  if (changed.hasAccountFields) scopes.push('account');
  if (changed.hasNotificationFields) scopes.push('notifications');
  if (changed.hasTaskFields) scopes.push('tasks');
  if (changed.hasAppearanceFields) scopes.push('appearance');
  if (changed.hasIntegrationFields) scopes.push('integrations');
  return scopes.length === 1 ? scopes[0] : 'all';
}

export type SyncServerEvent = ListChannelServerEvent | UserChannelServerEvent;

export function isTerminalSyncCloseCode(code: number): boolean {
  return (
    code === SYNC_WS_CLOSE_UNAUTHORIZED ||
    code === SYNC_WS_CLOSE_FORBIDDEN ||
    code === SYNC_WS_CLOSE_NOT_FOUND
  );
}

export function isTerminalSyncProbeStatus(status: number | null | undefined): boolean {
  return status === 401 || status === 403 || status === 404;
}

/**
 * Full-jitter exponential backoff between 100ms and min(30s, 1s * 2^attempt).
 */
export function computeSyncReconnectDelayMs(
  attempt: number,
  randomValue: number = Math.random(),
): number {
  const safeAttempt = Number.isFinite(attempt) ? attempt : 0;
  const clampedAttempt = Math.min(30, Math.max(0, Math.floor(safeAttempt)));
  const cap = Math.min(SYNC_RECONNECT_MAX_MS, SYNC_RECONNECT_BASE_MS * Math.pow(2, clampedAttempt));
  const clampedRandom = Number.isFinite(randomValue)
    ? Math.min(1, Math.max(0, randomValue))
    : Math.random();
  return Math.max(SYNC_RECONNECT_MIN_DELAY_MS, Math.floor(clampedRandom * cap));
}

export function shouldShowReconnectingStatus(
  downSinceMs: number | null,
  nowMs: number = Date.now(),
): boolean {
  if (downSinceMs == null || !Number.isFinite(downSinceMs)) return false;
  return nowMs - downSinceMs >= SYNC_RECONNECTING_STATUS_DELAY_MS;
}

export function parseLastSeenRevisionParam(raw: string | null | undefined): number | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const parsed = Number(raw.trim());
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

function nonEmptyTrimmedString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function optionalActorField(value: unknown): { actorClientId?: string | null } {
  return typeof value === 'string' || value === null ? { actorClientId: value } : {};
}

function optionalReasonField(value: unknown): { reason?: string } {
  return typeof value === 'string' ? { reason: value } : {};
}

function optionalListIdField(value: unknown): { listId?: string } {
  const listId = nonEmptyTrimmedString(value);
  return listId ? { listId } : {};
}

function parseConnectedEvent(obj: Record<string, unknown>): SyncServerEvent | null {
  if (obj.channel === 'user') return { type: 'connected', channel: 'user' };
  const listId = nonEmptyTrimmedString(obj.listId);
  if (!listId || !isNonNegativeInt(obj.revision)) return null;
  return {
    type: 'connected',
    listId,
    revision: obj.revision,
    ...(typeof obj.catchUpNeeded === 'boolean' ? { catchUpNeeded: obj.catchUpNeeded } : {}),
  };
}

function parseListUpdatedEvent(obj: Record<string, unknown>): SyncServerEvent | null {
  const listId = nonEmptyTrimmedString(obj.listId);
  if (!listId || !isNonNegativeInt(obj.revision)) return null;
  return {
    type: 'list_updated',
    listId,
    revision: obj.revision,
    ...optionalActorField(obj.actorClientId),
    ...optionalReasonField(obj.reason),
  };
}

function parseListDeletedEvent(obj: Record<string, unknown>): SyncServerEvent | null {
  const listId = nonEmptyTrimmedString(obj.listId);
  return listId ? { type: 'list_deleted', listId } : null;
}

function parseAccessRevokedEvent(obj: Record<string, unknown>): SyncServerEvent | null {
  const listId = nonEmptyTrimmedString(obj.listId);
  return listId ? { type: 'access_revoked', listId } : null;
}

function parseListsChangedEvent(obj: Record<string, unknown>): SyncServerEvent {
  return {
    type: 'lists_changed',
    ...optionalListIdField(obj.listId),
    ...optionalReasonField(obj.reason),
    ...optionalActorField(obj.actorClientId),
  };
}

function parseDeleteRequestsChangedEvent(obj: Record<string, unknown>): SyncServerEvent {
  return {
    type: 'delete_requests_changed',
    ...optionalListIdField(obj.listId),
    ...optionalActorField(obj.actorClientId),
  };
}

function parseListArchivedEvent(obj: Record<string, unknown>): SyncServerEvent | null {
  const listId = nonEmptyTrimmedString(obj.listId);
  if (!listId || typeof obj.archived !== 'boolean') return null;
  return {
    type: 'list_archived',
    listId,
    archived: obj.archived,
    ...optionalActorField(obj.actorClientId),
  };
}

function parseListSyncEvent(obj: Record<string, unknown>): SyncServerEvent | null {
  switch (obj.type) {
    case 'list_updated':
      return parseListUpdatedEvent(obj);
    case 'list_deleted':
      return parseListDeletedEvent(obj);
    case 'lists_changed':
      return parseListsChangedEvent(obj);
    case 'list_archived':
      return parseListArchivedEvent(obj);
    default:
      return null;
  }
}

function parseUserSettingsChangedEvent(obj: Record<string, unknown>): SyncServerEvent | null {
  const scope = obj.scope === undefined ? 'all' : obj.scope;
  if (!isUserSettingsSyncScope(scope)) return null;
  return {
    type: 'user_settings_changed',
    scope,
    ...optionalActorField(obj.actorClientId),
  };
}

function parseSessionOrAccessSyncEvent(obj: Record<string, unknown>): SyncServerEvent | null {
  switch (obj.type) {
    case 'connected':
      return parseConnectedEvent(obj);
    case 'access_revoked':
      return parseAccessRevokedEvent(obj);
    case 'delete_requests_changed':
      return parseDeleteRequestsChangedEvent(obj);
    case 'google_tasks_changed':
      return { type: 'google_tasks_changed' };
    case 'user_settings_changed':
      return parseUserSettingsChangedEvent(obj);
    case 'session_revoked':
      return { type: 'session_revoked' };
    default:
      return null;
  }
}

export function parseSyncServerEvent(raw: unknown): SyncServerEvent | null {
  if (typeof raw !== 'string' || raw === 'pong') return null;
  const obj = parseJsonRecord(raw);
  if (!obj || typeof obj.type !== 'string') return null;
  return parseListSyncEvent(obj) ?? parseSessionOrAccessSyncEvent(obj);
}

export const SILENT_SYNC_PUSH_TYPE = 'sync_list';
export const SILENT_SYNC_HIGH_THROTTLE_MS = 15_000;
export const SILENT_SYNC_NORMAL_THROTTLE_MS = 60_000;

export type SilentSyncUrgency = 'high' | 'normal';

export interface SilentSyncPushData {
  type: typeof SILENT_SYNC_PUSH_TYPE;
  listId: string;
  revision: number;
  accountUserId?: string;
}

export function buildSilentSyncCollapseKey(listId: string): string {
  return `sync_${listId}`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asPlainRecord(value: unknown): Record<string, unknown> | null {
  return isPlainRecord(value) ? value : null;
}

function parseJsonRecord(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    return asPlainRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

function parseRevisionNumber(rawRevision: unknown): number {
  if (typeof rawRevision === 'number' && Number.isFinite(rawRevision) && rawRevision >= 0) {
    return Math.floor(rawRevision);
  }
  if (typeof rawRevision === 'string' && rawRevision.trim().length > 0) {
    const parsed = Number(rawRevision.trim());
    if (Number.isFinite(parsed) && parsed >= 0) return Math.floor(parsed);
  }
  return 0;
}

export function parseSilentSyncPushData(raw: unknown): SilentSyncPushData | null {
  const obj = asPlainRecord(raw);
  if (!obj || obj.type !== SILENT_SYNC_PUSH_TYPE) return null;
  const listId = nonEmptyTrimmedString(obj.listId);
  if (!listId) return null;
  const accountUserId = nonEmptyTrimmedString(obj.accountUserId);

  return {
    type: SILENT_SYNC_PUSH_TYPE,
    listId,
    revision: parseRevisionNumber(obj.revision),
    ...(accountUserId ? { accountUserId } : {}),
  };
}

const MAX_SILENT_SYNC_EXTRACT_DEPTH = 4;

function pushContentCandidates(contentObj: Record<string, unknown> | null, out: unknown[]): void {
  if (!contentObj) return;
  if ('data' in contentObj) out.push(contentObj.data);
  if ('dataString' in contentObj) out.push(contentObj.dataString);
}

function pushNestedField(
  root: Record<string, unknown>,
  key: 'data' | 'body',
  out: unknown[],
  includeInnerData = false,
): void {
  if (!(key in root)) return;
  const raw = root[key];
  out.push(raw);
  const obj = asPlainRecord(raw) ?? parseJsonRecord(raw);
  if (!obj) return;
  out.push(obj);
  if (includeInnerData && 'data' in obj) out.push(obj.data);
}

function collectSilentSyncCandidates(root: Record<string, unknown>): unknown[] {
  const candidates: unknown[] = [];
  pushNestedField(root, 'data', candidates, true);
  pushNestedField(root, 'body', candidates);

  const requestObj =
    asPlainRecord(root.request) ?? asPlainRecord(asPlainRecord(root.notification)?.request);
  pushContentCandidates(asPlainRecord(requestObj?.content), candidates);

  const remoteData = asPlainRecord(asPlainRecord(requestObj?.trigger)?.remoteMessage);
  if (remoteData && 'data' in remoteData) candidates.push(remoteData.data);

  const dataRequest = asPlainRecord(asPlainRecord(asPlainRecord(root.data)?.notification)?.request);
  pushContentCandidates(asPlainRecord(dataRequest?.content), candidates);
  return candidates;
}

function extractSilentSyncPushDataWithDepth(
  rawEvent: unknown,
  depth: number,
): SilentSyncPushData | null {
  if (depth > MAX_SILENT_SYNC_EXTRACT_DEPTH) return null;
  const direct = parseSilentSyncPushData(rawEvent);
  if (direct) return direct;

  const root = asPlainRecord(rawEvent);
  if (!root) {
    const parsedRoot = parseJsonRecord(rawEvent);
    return parsedRoot ? extractSilentSyncPushDataWithDepth(parsedRoot, depth + 1) : null;
  }

  for (const candidate of collectSilentSyncCandidates(root)) {
    const obj = asPlainRecord(candidate) ?? parseJsonRecord(candidate);
    if (!obj) continue;
    const parsed = extractSilentSyncPushDataWithDepth(obj, depth + 1);
    if (parsed) return parsed;
  }
  return null;
}

/**
 * Extracts a `sync_list` payload from Expo foreground notification objects,
 * `TaskManager` background payloads, or raw FCM data maps.
 */
export function extractSilentSyncPushData(rawEvent: unknown): SilentSyncPushData | null {
  return extractSilentSyncPushDataWithDepth(rawEvent, 0);
}

export function shouldSuppressNotificationForSilentSync(rawNotification: unknown): boolean {
  return extractSilentSyncPushData(rawNotification) !== null;
}

export interface SilentSyncReminderSnapshot {
  todoId: string;
  listId?: string;
  accountUserId?: string;
  expectedReminderAt?: number | null;
  triggerTimestampMs?: number | null;
  isSilentSync?: boolean;
  isSystemUpdate?: boolean;
}

interface SyncReminderBaseContext {
  listId: string;
  accountUserId?: string;
  skipUnattributed?: boolean;
  listRemoved: boolean;
  listArchived?: boolean;
  todoById: ReadonlyMap<
    string,
    { completed?: boolean; reminderAt?: number | null; recurrence?: string | null }
  >;
  nowMs?: number;
}

function passesSyncReminderScopeGuard(
  item: SilentSyncReminderSnapshot,
  context: SyncReminderBaseContext,
): boolean {
  if (item.isSilentSync || item.isSystemUpdate) return false;
  if (item.listId && item.listId !== context.listId) return false;
  if (context.accountUserId) {
    if (item.accountUserId && item.accountUserId !== context.accountUserId) return false;
    if (context.skipUnattributed && !item.accountUserId) return false;
  }
  return Boolean(item.listId || context.todoById.has(item.todoId));
}

function resolveCommonSyncReminderDecision(
  item: SilentSyncReminderSnapshot,
  context: SyncReminderBaseContext,
): boolean | null {
  if (!passesSyncReminderScopeGuard(item, context)) return false;
  if (context.listRemoved || context.listArchived) return true;
  const todo = context.todoById.get(item.todoId);
  if (!todo || todo.completed || todo.reminderAt == null) return true;
  return null;
}

export function shouldDismissPresentedReminderOnSync(
  item: SilentSyncReminderSnapshot,
  context: {
    listId: string;
    accountUserId?: string;
    skipUnattributed?: boolean;
    listRemoved: boolean;
    listArchived?: boolean;
    todoById: ReadonlyMap<
      string,
      { completed?: boolean; reminderAt?: number | null; reminderSent?: boolean }
    >;
    nowMs?: number;
  },
): boolean {
  const decided = resolveCommonSyncReminderDecision(item, context);
  if (decided !== null) return decided;
  const reminderAt = context.todoById.get(item.todoId)!.reminderAt!;
  if (item.expectedReminderAt !== undefined && item.expectedReminderAt !== null) {
    return item.expectedReminderAt !== reminderAt;
  }
  return reminderAt > (context.nowMs ?? Date.now());
}

export function shouldCancelScheduledReminderOnSync(
  item: SilentSyncReminderSnapshot,
  context: {
    listId: string;
    accountUserId?: string;
    skipUnattributed?: boolean;
    listRemoved: boolean;
    listArchived?: boolean;
    todoById: ReadonlyMap<
      string,
      { completed?: boolean; reminderAt?: number | null; recurrence?: string | null }
    >;
    nowMs?: number;
  },
): boolean {
  const decided = resolveCommonSyncReminderDecision(item, context);
  if (decided !== null) return decided;
  const todo = context.todoById.get(item.todoId)!;
  const reminderAt = todo.reminderAt!;
  const isRepeating =
    typeof todo.recurrence === 'string' && todo.recurrence.length > 0 && todo.recurrence !== 'none';
  const matchesSnoozedTrigger =
    !isRepeating &&
    item.triggerTimestampMs != null &&
    Math.abs(item.triggerTimestampMs - reminderAt) <= 1000;

  if (item.expectedReminderAt !== undefined && item.expectedReminderAt !== null) {
    if (item.expectedReminderAt === reminderAt || matchesSnoozedTrigger) return false;
    return true;
  }
  if (matchesSnoozedTrigger) return false;
  return !(isRepeating && reminderAt <= (context.nowMs ?? Date.now()));
}
