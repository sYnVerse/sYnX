import {
  SILENT_SYNC_PUSH_TYPE,
  buildSilentSyncCollapseKey,
  compareSemVer,
  parseSemVer,
  type SilentSyncUrgency,
} from "@synx/shared";
import type { ListSyncDO } from "../durable-objects/list-sync-do";
import { sendFCMSilentDataPush } from "./fcm.server";

export const MIN_SILENT_SYNC_APP_VERSION = "5.0.0";

/**
 * Returns true only when `appVersion` parses cleanly as SemVer >= 5.0.0 so older
 * Android builds (which display a blank foreground notification for data-only FCM)
 * never receive `sync_list` pushes.
 */
export function supportsSilentSyncAppVersion(appVersion: string | null | undefined): boolean {
  if (!parseSemVer(appVersion)) return false;
  return compareSemVer(appVersion, MIN_SILENT_SYNC_APP_VERSION) >= 0;
}

export type SyncPushUrgencyOption = SilentSyncUrgency | "none";

export interface SyncPushEnv {
  DB?: D1Database;
  LIST_SYNC_DO?: DurableObjectNamespace<ListSyncDO>;
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
}

export interface DispatchSilentSyncPushOptions {
  listId: string;
  revision: number;
  recipientUserIds: readonly string[];
  actorDeviceId?: string | null;
  urgency: SilentSyncUrgency;
  now?: number;
}

export interface DispatchSilentSyncPushResult {
  dispatchedCount: number;
  allowedUserIds: string[];
}

const SKIP_PUSH_REASONS = new Set([
  "task_started",
  "task_start_canceled",
  "completion_duration_updated",
]);

const HIGH_URGENCY_REASONS = new Set([
  "list_deleted",
  "delete_approved",
]);

export function resolveSilentSyncUrgency(
  reason?: string,
  explicit?: SyncPushUrgencyOption
): SyncPushUrgencyOption {
  if (explicit) return explicit;
  if (reason && SKIP_PUSH_REASONS.has(reason)) return "none";
  if (reason && HIGH_URGENCY_REASONS.has(reason)) return "high";
  return "normal";
}

/**
 * Dispatches Android-only data-only `sync_list` FCM pushes to non-acting devices
 * (`device_id IS NULL OR device_id != actorDeviceId`), throttled per `(userId, listId)`
 * in `ListSyncDO` (15s for `high` reminder mutations, 60s for `normal` list mutations).
 */
export async function dispatchSilentSyncPush(
  env: SyncPushEnv | null | undefined,
  options: DispatchSilentSyncPushOptions
): Promise<DispatchSilentSyncPushResult> {
  if (!env?.DB || !env?.FIREBASE_SERVICE_ACCOUNT_JSON || !options.listId) {
    return { dispatchedCount: 0, allowedUserIds: [] };
  }

  const uniqueUsers = [...new Set(options.recipientUserIds.filter(Boolean))];
  if (uniqueUsers.length === 0) {
    return { dispatchedCount: 0, allowedUserIds: [] };
  }

  const actorDeviceId =
    typeof options.actorDeviceId === "string" && options.actorDeviceId.trim().length > 0
      ? options.actorDeviceId.trim()
      : null;

  const placeholders = uniqueUsers.map(() => "?").join(", ");
  const sql = actorDeviceId
    ? `SELECT user_id, token, app_version FROM device_tokens
       WHERE user_id IN (${placeholders})
         AND platform = 'android'
         AND (device_id IS NULL OR device_id != ?)`
    : `SELECT user_id, token, app_version FROM device_tokens
       WHERE user_id IN (${placeholders})
         AND platform = 'android'`;

  const bindings = actorDeviceId ? [...uniqueUsers, actorDeviceId] : uniqueUsers;
  let rows: { user_id: string; token: string; app_version?: string | null }[] = [];
  try {
    const res = await env.DB.prepare(sql)
      .bind(...bindings)
      .all<{ user_id: string; token: string; app_version?: string | null }>();
    rows = res.results || [];
  } catch (err) {
    console.error("[SyncPush] Failed to query Android device tokens:", err);
    return { dispatchedCount: 0, allowedUserIds: [] };
  }

  if (rows.length === 0) {
    return { dispatchedCount: 0, allowedUserIds: [] };
  }

  const tokensByUser = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.user_id || !row.token) continue;
    if (!supportsSilentSyncAppVersion(row.app_version)) continue;
    const list = tokensByUser.get(row.user_id) ?? [];
    list.push(row.token);
    tokensByUser.set(row.user_id, list);
  }

  const candidateUserIds = [...tokensByUser.keys()];
  if (candidateUserIds.length === 0) {
    return { dispatchedCount: 0, allowedUserIds: [] };
  }

  let allowedUserIds = candidateUserIds;
  if (env.LIST_SYNC_DO) {
    try {
      const stub = env.LIST_SYNC_DO.get(env.LIST_SYNC_DO.idFromName(`list:${options.listId}`));
      allowedUserIds = await stub.claimSilentSyncPushUsers({
        listId: options.listId,
        userIds: candidateUserIds,
        urgency: options.urgency,
        ...(options.now !== undefined ? { now: options.now } : {}),
      });
    } catch (err) {
      console.error("[SyncPush] ListSyncDO throttle check failed:", err);
      return { dispatchedCount: 0, allowedUserIds: [] };
    }
  }

  if (allowedUserIds.length === 0) {
    return { dispatchedCount: 0, allowedUserIds: [] };
  }

  const collapseKey = buildSilentSyncCollapseKey(options.listId);
  const revisionStr = String(Math.max(0, Math.floor(options.revision || 0)));
  const sendTasks: Promise<boolean>[] = [];

  for (const userId of allowedUserIds) {
    const tokens = tokensByUser.get(userId) ?? [];
    for (const token of tokens) {
      sendTasks.push(
        sendFCMSilentDataPush(
          token,
          {
            data: {
              type: SILENT_SYNC_PUSH_TYPE,
              listId: options.listId,
              revision: revisionStr,
              accountUserId: userId,
            },
            androidPriority: options.urgency,
            collapseKey,
          },
          env
        )
      );
    }
  }

  const results = await Promise.allSettled(sendTasks);
  let dispatchedCount = 0;
  for (const r of results) {
    if (r.status === "fulfilled" && r.value) {
      dispatchedCount += 1;
    }
  }

  return { dispatchedCount, allowedUserIds };
}
