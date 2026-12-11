export const X_SYNX_CLIENT_ID_HEADER = "X-sYnX-Client-Id";

export const SYNC_HEARTBEAT_INTERVAL_MS = 30_000;
export const SYNC_RECONNECT_BASE_MS = 1_000;
export const SYNC_RECONNECT_MIN_DELAY_MS = 100;
export const SYNC_RECONNECT_MAX_MS = 30_000;
export const SYNC_RECONNECTING_STATUS_DELAY_MS = 5_000;
export const SYNC_REVALIDATE_DEBOUNCE_MS = 120;
export const SYNC_MAX_CONSECUTIVE_FAILURES_BEFORE_PROBE = 3;

export const SYNC_STATUS_OFFLINE_TEXT = "Offline, changes will sync";
export const SYNC_STATUS_RECONNECTING_TEXT = "Reconnecting…";

export const SYNC_WS_CLOSE_NORMAL = 1000;
export const SYNC_WS_CLOSE_UNAUTHORIZED = 4401;
export const SYNC_WS_CLOSE_FORBIDDEN = 4403;
export const SYNC_WS_CLOSE_NOT_FOUND = 4404;

export type SyncChannel = "list" | "user";

/** Strictly metadata-only WebSocket frames for `list:{listId}` and `user:{userId}`. */
export type ListChannelServerEvent =
  | {
      type: "connected";
      listId: string;
      revision: number;
      catchUpNeeded?: boolean;
    }
  | {
      type: "list_updated";
      listId: string;
      revision: number;
      actorClientId?: string | null;
      reason?: string;
    }
  | {
      type: "list_deleted";
      listId: string;
    }
  | {
      type: "access_revoked";
      listId: string;
    };

export type UserChannelServerEvent =
  | {
      type: "connected";
      channel: "user";
    }
  | {
      type: "lists_changed";
      listId?: string;
      reason?: string;
      actorClientId?: string | null;
    }
  | {
      type: "delete_requests_changed";
      listId?: string;
      actorClientId?: string | null;
    }
  | {
      type: "list_archived";
      listId: string;
      archived: boolean;
      actorClientId?: string | null;
    }
  | {
      type: "session_revoked";
    };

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
  randomValue: number = Math.random()
): number {
  const safeAttempt = Number.isFinite(attempt) ? attempt : 0;
  const clampedAttempt = Math.min(30, Math.max(0, Math.floor(safeAttempt)));
  const cap = Math.min(
    SYNC_RECONNECT_MAX_MS,
    SYNC_RECONNECT_BASE_MS * Math.pow(2, clampedAttempt)
  );
  const clampedRandom = Number.isFinite(randomValue)
    ? Math.min(1, Math.max(0, randomValue))
    : Math.random();
  return Math.max(SYNC_RECONNECT_MIN_DELAY_MS, Math.floor(clampedRandom * cap));
}

export function shouldShowReconnectingStatus(
  downSinceMs: number | null,
  nowMs: number = Date.now()
): boolean {
  if (downSinceMs == null || !Number.isFinite(downSinceMs)) return false;
  return nowMs - downSinceMs >= SYNC_RECONNECTING_STATUS_DELAY_MS;
}

export function parseLastSeenRevisionParam(raw: string | null | undefined): number | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < 0) return null;
  return parsed;
}

function nonEmptyTrimmedString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

export function parseSyncServerEvent(raw: unknown): SyncServerEvent | null {
  if (typeof raw !== "string") return null;
  if (raw === "pong") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  const type = obj.type;
  if (typeof type !== "string") return null;

  switch (type) {
    case "connected": {
      if (obj.channel === "user") {
        return { type: "connected", channel: "user" };
      }
      const listId = nonEmptyTrimmedString(obj.listId);
      if (
        listId &&
        typeof obj.revision === "number" &&
        Number.isInteger(obj.revision) &&
        obj.revision >= 0
      ) {
        return {
          type: "connected",
          listId,
          revision: obj.revision,
          ...(typeof obj.catchUpNeeded === "boolean"
            ? { catchUpNeeded: obj.catchUpNeeded }
            : {}),
        };
      }
      return null;
    }
    case "list_updated": {
      const listId = nonEmptyTrimmedString(obj.listId);
      if (
        !listId ||
        typeof obj.revision !== "number" ||
        !Number.isInteger(obj.revision) ||
        obj.revision < 0
      ) {
        return null;
      }
      return {
        type: "list_updated",
        listId,
        revision: obj.revision,
        ...(typeof obj.actorClientId === "string" || obj.actorClientId === null
          ? { actorClientId: obj.actorClientId }
          : {}),
        ...(typeof obj.reason === "string" ? { reason: obj.reason } : {}),
      };
    }
    case "list_deleted": {
      const listId = nonEmptyTrimmedString(obj.listId);
      return listId ? { type: "list_deleted", listId } : null;
    }
    case "access_revoked": {
      const listId = nonEmptyTrimmedString(obj.listId);
      return listId ? { type: "access_revoked", listId } : null;
    }
    case "lists_changed": {
      const listId = nonEmptyTrimmedString(obj.listId);
      return {
        type: "lists_changed",
        ...(listId ? { listId } : {}),
        ...(typeof obj.reason === "string" ? { reason: obj.reason } : {}),
        ...(typeof obj.actorClientId === "string" || obj.actorClientId === null
          ? { actorClientId: obj.actorClientId }
          : {}),
      };
    }
    case "delete_requests_changed": {
      const listId = nonEmptyTrimmedString(obj.listId);
      return {
        type: "delete_requests_changed",
        ...(listId ? { listId } : {}),
        ...(typeof obj.actorClientId === "string" || obj.actorClientId === null
          ? { actorClientId: obj.actorClientId }
          : {}),
      };
    }
    case "list_archived": {
      const listId = nonEmptyTrimmedString(obj.listId);
      if (!listId || typeof obj.archived !== "boolean") {
        return null;
      }
      return {
        type: "list_archived",
        listId,
        archived: obj.archived,
        ...(typeof obj.actorClientId === "string" || obj.actorClientId === null
          ? { actorClientId: obj.actorClientId }
          : {}),
      };
    }
    case "session_revoked":
      return { type: "session_revoked" };
    default:
      return null;
  }
}

export const SILENT_SYNC_PUSH_TYPE = "sync_list";
export const SILENT_SYNC_HIGH_THROTTLE_MS = 15_000;
export const SILENT_SYNC_NORMAL_THROTTLE_MS = 60_000;

export type SilentSyncUrgency = "high" | "normal";

export interface SilentSyncPushData {
  type: typeof SILENT_SYNC_PUSH_TYPE;
  listId: string;
  revision: number;
  accountUserId?: string;
}

export function buildSilentSyncCollapseKey(listId: string): string {
  return `sync_${listId}`;
}

function asPlainRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseJsonRecord(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    return asPlainRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function parseSilentSyncPushData(raw: unknown): SilentSyncPushData | null {
  const obj = asPlainRecord(raw);
  if (!obj || obj.type !== SILENT_SYNC_PUSH_TYPE) return null;
  if (typeof obj.listId !== "string" || obj.listId.trim().length === 0) return null;

  const rawRevision = obj.revision;
  let revision = 0;
  if (typeof rawRevision === "number" && Number.isFinite(rawRevision) && rawRevision >= 0) {
    revision = Math.floor(rawRevision);
  } else if (typeof rawRevision === "string" && rawRevision.trim().length > 0) {
    const parsed = Number(rawRevision.trim());
    if (Number.isFinite(parsed) && parsed >= 0) {
      revision = Math.floor(parsed);
    }
  }

  const accountUserId =
    typeof obj.accountUserId === "string" && obj.accountUserId.trim().length > 0
      ? obj.accountUserId.trim()
      : undefined;

  return {
    type: SILENT_SYNC_PUSH_TYPE,
    listId: obj.listId.trim(),
    revision,
    ...(accountUserId ? { accountUserId } : {}),
  };
}

const MAX_SILENT_SYNC_EXTRACT_DEPTH = 4;

function extractSilentSyncPushDataWithDepth(
  rawEvent: unknown,
  depth: number
): SilentSyncPushData | null {
  if (depth > MAX_SILENT_SYNC_EXTRACT_DEPTH) return null;

  const direct = parseSilentSyncPushData(rawEvent);
  if (direct) return direct;

  const root = asPlainRecord(rawEvent);
  if (!root) {
    const parsedRoot = parseJsonRecord(rawEvent);
    return parsedRoot ? extractSilentSyncPushDataWithDepth(parsedRoot, depth + 1) : null;
  }

  const candidates: unknown[] = [];
  if ("data" in root) {
    candidates.push(root.data);
    const dataObj = asPlainRecord(root.data) ?? parseJsonRecord(root.data);
    if (dataObj) {
      candidates.push(dataObj);
      if ("data" in dataObj) candidates.push(dataObj.data);
    }
  }
  if ("body" in root) {
    candidates.push(root.body);
    const bodyObj = asPlainRecord(root.body) ?? parseJsonRecord(root.body);
    if (bodyObj) candidates.push(bodyObj);
  }

  const requestFromRoot = asPlainRecord(root.request);
  const notificationObj = asPlainRecord(root.notification);
  const requestObj = requestFromRoot ?? asPlainRecord(notificationObj?.request);
  const contentObj = asPlainRecord(requestObj?.content);
  if (contentObj) {
    if ("data" in contentObj) candidates.push(contentObj.data);
    if ("dataString" in contentObj) candidates.push(contentObj.dataString);
  }

  const triggerObj = asPlainRecord(requestObj?.trigger);
  const remoteMessageObj = asPlainRecord(triggerObj?.remoteMessage);
  if (remoteMessageObj && "data" in remoteMessageObj) {
    candidates.push(remoteMessageObj.data);
  }

  const dataNotificationObj = asPlainRecord(asPlainRecord(root.data)?.notification);
  const dataRequestObj = asPlainRecord(dataNotificationObj?.request);
  const dataContentObj = asPlainRecord(dataRequestObj?.content);
  if (dataContentObj) {
    if ("data" in dataContentObj) candidates.push(dataContentObj.data);
    if ("dataString" in dataContentObj) candidates.push(dataContentObj.dataString);
  }

  for (const candidate of candidates) {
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

function passesSyncReminderScopeGuard(
  item: SilentSyncReminderSnapshot,
  context: {
    listId: string;
    accountUserId?: string;
    skipUnattributed?: boolean;
    todoById: ReadonlyMap<string, unknown>;
  }
): boolean {
  if (item.isSilentSync || item.isSystemUpdate) return false;
  if (item.listId && item.listId !== context.listId) return false;
  if (context.accountUserId) {
    if (item.accountUserId && item.accountUserId !== context.accountUserId) {
      return false;
    }
    if (context.skipUnattributed && !item.accountUserId) {
      return false;
    }
  }
  if (!item.listId && !context.todoById.has(item.todoId)) return false;
  return true;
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
  }
): boolean {
  if (!passesSyncReminderScopeGuard(item, context)) return false;
  if (context.listRemoved || context.listArchived) return true;

  const todo = context.todoById.get(item.todoId);
  if (!todo) return true;
  if (todo.completed) return true;
  if (todo.reminderAt == null) return true;

  if (
    item.expectedReminderAt !== undefined &&
    item.expectedReminderAt !== null &&
    item.expectedReminderAt !== todo.reminderAt
  ) {
    return true;
  }

  const nowMs = context.nowMs ?? Date.now();
  if (
    (item.expectedReminderAt === undefined || item.expectedReminderAt === null) &&
    todo.reminderAt > nowMs
  ) {
    return true;
  }

  return false;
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
  }
): boolean {
  if (!passesSyncReminderScopeGuard(item, context)) return false;
  if (context.listRemoved || context.listArchived) return true;

  const todo = context.todoById.get(item.todoId);
  if (!todo) return true;
  if (todo.completed) return true;
  if (todo.reminderAt == null) return true;

  const isRepeating =
    typeof todo.recurrence === "string" && todo.recurrence.length > 0 && todo.recurrence !== "none";
  const matchesSnoozedTrigger =
    !isRepeating &&
    item.triggerTimestampMs != null &&
    Math.abs(item.triggerTimestampMs - todo.reminderAt) <= 1000;

  if (item.expectedReminderAt !== undefined && item.expectedReminderAt !== null) {
    // Repeating-task local snoozes (#110) keep server reminderAt unchanged until
    // that occurrence is completed or rescheduled elsewhere.
    if (item.expectedReminderAt === todo.reminderAt) return false;
    // Non-repeating snoozes update server reminderAt to the snoozed trigger time.
    if (matchesSnoozedTrigger) return false;
    return true;
  }

  // Legacy snoozes scheduled without expectedReminderAt: keep non-repeating ones
  // matching the server reminder time or repeating ones for a still-due occurrence.
  if (matchesSnoozedTrigger) return false;
  const nowMs = context.nowMs ?? Date.now();
  if (isRepeating && todo.reminderAt <= nowMs) return false;
  return true;
}
