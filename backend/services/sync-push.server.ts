import {
  SILENT_SYNC_PUSH_TYPE,
  buildSilentSyncCollapseKey,
  compareSemVer,
  parseSemVer,
  type SilentSyncUrgency,
} from '@synx/shared';
import type { ListSyncDO } from '../durable-objects/list-sync-do';
import { sendFCMSilentDataPush } from './fcm.server';
import { hasApnsConfig, sendApnsSilentDataPush, type ApnsEnv } from './apns.server';

export const MIN_SILENT_SYNC_APP_VERSION = '5.0.0';

/**
 * Returns true only when `appVersion` parses cleanly as SemVer >= 5.0.0 so older
 * Android builds (which display a blank foreground notification for data-only FCM)
 * never receive `sync_list` pushes.
 */
export function supportsSilentSyncAppVersion(appVersion: string | null | undefined): boolean {
  if (!parseSemVer(appVersion)) return false;
  return compareSemVer(appVersion, MIN_SILENT_SYNC_APP_VERSION) >= 0;
}

export type SyncPushUrgencyOption = SilentSyncUrgency | 'none';

export interface SyncPushEnv extends ApnsEnv {
  DB?: D1Database;
  LIST_SYNC_DO?: DurableObjectNamespace<ListSyncDO>;
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
}

/** Returns true when either Android FCM or iOS APNs silent push delivery is configured. */
export function hasSilentSyncPushConfig(env: SyncPushEnv | null | undefined): boolean {
  if (!env) return false;
  return Boolean(env.FIREBASE_SERVICE_ACCOUNT_JSON) || hasApnsConfig(env);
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
  'task_started',
  'task_start_canceled',
  'completion_duration_updated',
]);

const HIGH_URGENCY_REASONS = new Set(['list_deleted', 'delete_approved']);

export function resolveSilentSyncUrgency(
  reason?: string,
  explicit?: SyncPushUrgencyOption,
): SyncPushUrgencyOption {
  if (explicit) return explicit;
  if (reason && SKIP_PUSH_REASONS.has(reason)) return 'none';
  if (reason && HIGH_URGENCY_REASONS.has(reason)) return 'high';
  return 'normal';
}

type SilentPushTarget = {
  token: string;
  platform: string;
  channel?: string | null;
};

type SilentPushTokenRow = {
  user_id: string;
  token: string;
  platform?: string | null;
  app_version?: string | null;
  channel?: string | null;
};

function resolvePlatformClause(hasFcm: boolean, hasApns: boolean): string {
  if (hasFcm && hasApns) return "platform IN ('android', 'ios')";
  return hasFcm ? "platform = 'android'" : "platform = 'ios'";
}

function normalizeActorDeviceId(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function querySilentPushTargets(params: {
  db: D1Database;
  uniqueUsers: readonly string[];
  actorDeviceId: string | null;
  platformClause: string;
}): Promise<SilentPushTokenRow[] | null> {
  const placeholders = params.uniqueUsers.map(() => '?').join(', ');
  const deviceFilter = params.actorDeviceId ? 'AND (device_id IS NULL OR device_id != ?)' : '';
  const sql = `SELECT user_id, token, platform, app_version, channel FROM device_tokens
       WHERE user_id IN (${placeholders})
         AND ${params.platformClause}
         ${deviceFilter}`;
  const bindings = params.actorDeviceId
    ? [...params.uniqueUsers, params.actorDeviceId]
    : [...params.uniqueUsers];

  try {
    const res = await params.db
      .prepare(sql)
      .bind(...bindings)
      .all<SilentPushTokenRow>();
    return res.results || [];
  } catch (err) {
    console.error('[SyncPush] Failed to query mobile device tokens:', err);
    return null;
  }
}

function groupSilentPushTargetsByUser(
  rows: readonly SilentPushTokenRow[],
): Map<string, SilentPushTarget[]> {
  const targetsByUser = new Map<string, SilentPushTarget[]>();
  for (const row of rows) {
    if (!row.user_id || !row.token) continue;
    const platform = row.platform === 'ios' ? 'ios' : 'android';
    if (platform === 'android' && !supportsSilentSyncAppVersion(row.app_version)) continue;
    const list = targetsByUser.get(row.user_id) ?? [];
    list.push({ token: row.token, platform, channel: row.channel });
    targetsByUser.set(row.user_id, list);
  }
  return targetsByUser;
}

async function claimAllowedPushUsers(params: {
  env: SyncPushEnv;
  options: DispatchSilentSyncPushOptions;
  candidateUserIds: string[];
}): Promise<string[]> {
  if (!params.env.LIST_SYNC_DO) return params.candidateUserIds;
  try {
    const stub = params.env.LIST_SYNC_DO.get(
      params.env.LIST_SYNC_DO.idFromName(`list:${params.options.listId}`),
    );
    return await stub.claimSilentSyncPushUsers({
      listId: params.options.listId,
      userIds: params.candidateUserIds,
      urgency: params.options.urgency,
      ...(params.options.now !== undefined ? { now: params.options.now } : {}),
    });
  } catch (err) {
    console.error('[SyncPush] ListSyncDO throttle check failed:', err);
    return [];
  }
}

function buildSilentPushSendTasks(params: {
  env: SyncPushEnv;
  options: DispatchSilentSyncPushOptions;
  allowedUserIds: readonly string[];
  targetsByUser: ReadonlyMap<string, SilentPushTarget[]>;
}): Promise<boolean>[] {
  const collapseKey = buildSilentSyncCollapseKey(params.options.listId);
  const revisionStr = String(Math.max(0, Math.floor(params.options.revision || 0)));
  const tasks: Promise<boolean>[] = [];

  for (const userId of params.allowedUserIds) {
    const data = {
      type: SILENT_SYNC_PUSH_TYPE,
      listId: params.options.listId,
      revision: revisionStr,
      accountUserId: userId,
    };
    for (const target of params.targetsByUser.get(userId) ?? []) {
      const task =
        target.platform === 'ios'
          ? sendApnsSilentDataPush(target.token, { data, collapseId: collapseKey }, params.env, {
              channel: target.channel,
            })
          : sendFCMSilentDataPush(
              target.token,
              { data, androidPriority: params.options.urgency, collapseKey },
              params.env,
            );
      tasks.push(task);
    }
  }
  return tasks;
}

function hasUsableSilentPushConfig(
  env: SyncPushEnv | null | undefined,
  listId: string,
): env is SyncPushEnv & { DB: D1Database } {
  if (!env?.DB || !listId) return false;
  return hasSilentSyncPushConfig(env);
}

/**
 * Dispatches silent `sync_list` pushes (FCM data-only on Android, APNs
 * `content-available: 1` on iOS) to non-acting devices
 * (`device_id IS NULL OR device_id != actorDeviceId`), throttled per `(userId, listId)`
 * in `ListSyncDO` (15s for `high` reminder mutations, 60s for `normal` list mutations).
 */
export async function dispatchSilentSyncPush(
  env: SyncPushEnv | null | undefined,
  options: DispatchSilentSyncPushOptions,
): Promise<DispatchSilentSyncPushResult> {
  if (!hasUsableSilentPushConfig(env, options.listId)) {
    return { dispatchedCount: 0, allowedUserIds: [] };
  }

  const uniqueUsers = [...new Set(options.recipientUserIds.filter(Boolean))];
  if (uniqueUsers.length === 0) {
    return { dispatchedCount: 0, allowedUserIds: [] };
  }

  const rows = await querySilentPushTargets({
    db: env.DB,
    uniqueUsers,
    actorDeviceId: normalizeActorDeviceId(options.actorDeviceId),
    platformClause: resolvePlatformClause(
      Boolean(env.FIREBASE_SERVICE_ACCOUNT_JSON),
      hasApnsConfig(env),
    ),
  });
  if (!rows || rows.length === 0) {
    return { dispatchedCount: 0, allowedUserIds: [] };
  }

  const targetsByUser = groupSilentPushTargetsByUser(rows);
  const candidateUserIds = [...targetsByUser.keys()];
  if (candidateUserIds.length === 0) {
    return { dispatchedCount: 0, allowedUserIds: [] };
  }

  const allowedUserIds = await claimAllowedPushUsers({ env, options, candidateUserIds });
  if (allowedUserIds.length === 0) {
    return { dispatchedCount: 0, allowedUserIds: [] };
  }

  const sendTasks = buildSilentPushSendTasks({ env, options, allowedUserIds, targetsByUser });
  const results = await Promise.allSettled(sendTasks);
  let dispatchedCount = 0;
  for (const r of results) {
    if (r.status === 'fulfilled' && r.value) {
      dispatchedCount += 1;
    }
  }

  return { dispatchedCount, allowedUserIds };
}
