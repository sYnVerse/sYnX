export const X_SYNX_CLIENT_ID_HEADER = "X-sYnX-Client-Id";

export const SYNC_HEARTBEAT_INTERVAL_MS = 30_000;
export const SYNC_RECONNECT_BASE_MS = 1_000;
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
  return status === 401 || status === 403 || status === 404 || status === 429;
}

/**
 * Full-jitter exponential backoff between 0 and min(30s, 1s * 2^attempt).
 */
export function computeSyncReconnectDelayMs(
  attempt: number,
  randomValue: number = Math.random()
): number {
  const clampedAttempt = Math.min(30, Math.max(0, Math.floor(attempt)));
  const cap = Math.min(
    SYNC_RECONNECT_MAX_MS,
    SYNC_RECONNECT_BASE_MS * Math.pow(2, clampedAttempt)
  );
  const clampedRandom = Number.isFinite(randomValue)
    ? Math.min(1, Math.max(0, randomValue))
    : Math.random();
  return Math.floor(clampedRandom * cap);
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
      if (typeof obj.listId === "string" && typeof obj.revision === "number") {
        return {
          type: "connected",
          listId: obj.listId,
          revision: obj.revision,
          ...(typeof obj.catchUpNeeded === "boolean"
            ? { catchUpNeeded: obj.catchUpNeeded }
            : {}),
        };
      }
      return null;
    }
    case "list_updated": {
      if (typeof obj.listId !== "string" || typeof obj.revision !== "number") {
        return null;
      }
      return {
        type: "list_updated",
        listId: obj.listId,
        revision: obj.revision,
        ...(typeof obj.actorClientId === "string" || obj.actorClientId === null
          ? { actorClientId: obj.actorClientId }
          : {}),
        ...(typeof obj.reason === "string" ? { reason: obj.reason } : {}),
      };
    }
    case "list_deleted":
      return typeof obj.listId === "string"
        ? { type: "list_deleted", listId: obj.listId }
        : null;
    case "access_revoked":
      return typeof obj.listId === "string"
        ? { type: "access_revoked", listId: obj.listId }
        : null;
    case "lists_changed":
      return {
        type: "lists_changed",
        ...(typeof obj.listId === "string" ? { listId: obj.listId } : {}),
        ...(typeof obj.reason === "string" ? { reason: obj.reason } : {}),
        ...(typeof obj.actorClientId === "string" || obj.actorClientId === null
          ? { actorClientId: obj.actorClientId }
          : {}),
      };
    case "delete_requests_changed":
      return {
        type: "delete_requests_changed",
        ...(typeof obj.listId === "string" ? { listId: obj.listId } : {}),
        ...(typeof obj.actorClientId === "string" || obj.actorClientId === null
          ? { actorClientId: obj.actorClientId }
          : {}),
      };
    case "list_archived":
      if (typeof obj.listId !== "string" || typeof obj.archived !== "boolean") {
        return null;
      }
      return {
        type: "list_archived",
        listId: obj.listId,
        archived: obj.archived,
        ...(typeof obj.actorClientId === "string" || obj.actorClientId === null
          ? { actorClientId: obj.actorClientId }
          : {}),
      };
    case "session_revoked":
      return { type: "session_revoked" };
    default:
      return null;
  }
}
