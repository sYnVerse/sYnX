import * as v from 'valibot';
import {
  ANDROID_DOWNLOAD_REDIRECT_URL,
  APP_UPDATE_NOTIFICATION_CHANNEL,
  APP_UPDATE_NOTIFICATION_KIND_NATIVE,
  APP_UPDATE_NOTIFICATION_KIND_OTA,
  NotifyMobileUpdateSchema,
  isAllowedIosUpdateUrl,
  isValidTimeZone,
  toWallClock,
  fromWallClock,
} from '@synx/shared';
import { sendFCMPushNotification, type FCMMessagePayload } from './fcm.server';
import { sendApnsPushNotification, type ApnsEnv } from './apns.server';

export const DEFAULT_UPDATE_NOTIFY_TIMEZONE = 'America/Los_Angeles';
export const DEFAULT_UPDATE_NOTIFY_WINDOW_START_HOUR = 9;
export const DEFAULT_UPDATE_NOTIFY_WINDOW_END_HOUR = 18;
export const MAX_SCHEDULED_UPDATE_ATTEMPTS = 3;
const DEFAULT_CRON_BATCH_LIMIT = 20;

export interface UpdateNotifyEnv extends ApnsEnv {
  DB?: D1Database;
  MOBILE_UPDATE_NOTIFY_SECRET?: string;
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
  UPDATE_NOTIFY_TIMEZONE?: string;
  UPDATE_NOTIFY_WINDOW_START_HOUR?: string;
  UPDATE_NOTIFY_WINDOW_END_HOUR?: string;
}

export type UpdateNotifyWindowConfig = {
  timeZone: string;
  startHour: number;
  endHour: number;
};

export type UpdateNotifyStatus = 'pending' | 'sending' | 'sent' | 'failed';

export interface ScheduledUpdateNotificationRow {
  id: string;
  idempotency_key: string;
  kind: string;
  platform: string;
  channel: string;
  payload_json: string;
  status: UpdateNotifyStatus;
  scheduled_for: number;
  attempts: number;
  last_error: string | null;
  targeted: number | null;
  sent: number | null;
  failed: number | null;
  created_at: number;
  updated_at: number;
  sent_at: number | null;
}

export type UpdatePushCounts = {
  targeted: number;
  sent: number;
  failed: number;
};

function parseHourEnv(
  raw: string | undefined,
  min: number,
  max: number,
  defaultHour: number,
): number | null {
  if (raw == null) return defaultHour;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed === '') return defaultHour;
  if (!/^\d{1,2}$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  const inRange = parsed >= min && parsed <= max;
  return Number.isInteger(parsed) && inRange ? parsed : null;
}

function resolveWindowHours(
  start: number | null,
  end: number | null,
): { startHour: number; endHour: number } {
  if (start == null || end == null || start >= end) {
    return {
      startHour: DEFAULT_UPDATE_NOTIFY_WINDOW_START_HOUR,
      endHour: DEFAULT_UPDATE_NOTIFY_WINDOW_END_HOUR,
    };
  }
  return { startHour: start, endHour: end };
}

/**
 * Resolves the delivery window for non-urgent update broadcasts from Worker env,
 * defaulting unset bounds to 09:00-18:00 America/Los_Angeles and falling back
 * to the full default window if any explicitly provided value is invalid.
 */
export function resolveUpdateNotifyWindowConfig(
  env: Pick<
    UpdateNotifyEnv,
    'UPDATE_NOTIFY_TIMEZONE' | 'UPDATE_NOTIFY_WINDOW_START_HOUR' | 'UPDATE_NOTIFY_WINDOW_END_HOUR'
  >,
): UpdateNotifyWindowConfig {
  const rawZone = env.UPDATE_NOTIFY_TIMEZONE?.trim();
  const timeZone = rawZone && isValidTimeZone(rawZone) ? rawZone : DEFAULT_UPDATE_NOTIFY_TIMEZONE;

  const { startHour, endHour } = resolveWindowHours(
    parseHourEnv(
      env.UPDATE_NOTIFY_WINDOW_START_HOUR,
      0,
      23,
      DEFAULT_UPDATE_NOTIFY_WINDOW_START_HOUR,
    ),
    parseHourEnv(env.UPDATE_NOTIFY_WINDOW_END_HOUR, 1, 24, DEFAULT_UPDATE_NOTIFY_WINDOW_END_HOUR),
  );
  return {
    timeZone,
    startHour,
    endHour,
  };
}

/** Returns true when `now` falls within `[startHour:00, endHour:00)` in `config.timeZone`. */
export function isWithinDeliveryWindow(now: number, config: UpdateNotifyWindowConfig): boolean {
  const local = toWallClock(now, config.timeZone);
  return local.hour >= config.startHour && local.hour < config.endHour;
}

/**
 * Computes the next window-open instant (`startHour:00:00.000` in `config.timeZone`).
 * DST-safe via `toWallClock` / `fromWallClock`.
 */
export function computeNextWindowOpenMs(now: number, config: UpdateNotifyWindowConfig): number {
  const local = toWallClock(now, config.timeZone);
  let targetYear = local.year;
  let targetMonth = local.month;
  let targetDay = local.day;

  if (local.hour >= config.startHour) {
    const tomorrow = new Date(Date.UTC(local.year, local.month - 1, local.day + 1));
    targetYear = tomorrow.getUTCFullYear();
    targetMonth = tomorrow.getUTCMonth() + 1;
    targetDay = tomorrow.getUTCDate();
  }

  return fromWallClock(
    {
      year: targetYear,
      month: targetMonth,
      day: targetDay,
      hour: config.startHour,
      minute: 0,
      second: 0,
      millisecond: 0,
    },
    config.timeZone,
  );
}

/**
 * Builds a deterministic idempotency key for a release/OTA/native-build notification
 * so retries and duplicate CI runs never notify devices twice for the same release.
 */
export function buildUpdateNotifyIdempotencyKey(
  parsed: v.InferOutput<typeof NotifyMobileUpdateSchema>,
): string {
  const channel = parsed.channel.trim().toLowerCase();
  const platform = parsed.platform;
  if (parsed.kind === 'ota') {
    const rt = (parsed.runtimeVersion ?? '').trim();
    const upd = (parsed.updateId ?? '').trim();
    return `ota:${platform}:${channel}:${rt}:${upd}`;
  }

  if (parsed.buildVersion != null) {
    return `native_build:${platform}:${channel}:build:${parsed.buildVersion}`;
  }
  const rt = (parsed.runtimeVersion ?? '').trim();
  return `native_build:${platform}:${channel}:rt:${rt}`;
}

function buildNativeNeedsUpdateClause(
  parsed: v.InferOutput<typeof NotifyMobileUpdateSchema>,
  binds: (string | number)[],
): string | null {
  if (parsed.buildVersion != null) {
    if (parsed.runtimeVersion) {
      binds.push(parsed.buildVersion, parsed.runtimeVersion);
      return '(build_version < ? OR (build_version IS NULL AND runtime_version IS NOT NULL AND runtime_version != ?))';
    }
    binds.push(parsed.buildVersion);
    return 'build_version < ?';
  }
  if (parsed.runtimeVersion) {
    binds.push(parsed.runtimeVersion);
    return '(runtime_version IS NOT NULL AND runtime_version != ?)';
  }
  return null;
}

function appendExcludedRuntimes(
  sql: string,
  excludeRuntimeVersions: readonly string[] | null | undefined,
  binds: (string | number)[],
): string {
  const excluded = (excludeRuntimeVersions ?? [])
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  if (excluded.length === 0) return sql;
  binds.push(...excluded);
  return `${sql} AND (runtime_version IS NULL OR runtime_version NOT IN (${excluded.map(() => '?').join(', ')}))`;
}

export async function queryTargetDeviceTokens(
  db: D1Database,
  parsed: v.InferOutput<typeof NotifyMobileUpdateSchema>,
  channel: string,
): Promise<string[]> {
  if (parsed.kind === 'ota') {
    const res = await db
      .prepare(
        `SELECT DISTINCT token FROM device_tokens
         WHERE channel = ? AND platform = ? AND runtime_version = ?`,
      )
      .bind(channel, parsed.platform, parsed.runtimeVersion)
      .all<{ token: string }>();
    return (res.results || []).map((row) => row.token);
  }

  // A native build push only ever goes to devices that do not already have this
  // build or a newer one. A known build number decides on its own; the stored
  // runtime is only consulted when the device never reported a build number.
  const binds: (string | number)[] = [channel, parsed.platform];
  const needsUpdate = buildNativeNeedsUpdateClause(parsed, binds);
  if (!needsUpdate) return [];

  const sql = appendExcludedRuntimes(
    `SELECT DISTINCT token FROM device_tokens WHERE channel = ? AND platform = ? AND ${needsUpdate}`,
    parsed.excludeRuntimeVersions,
    binds,
  );
  const res = await db
    .prepare(sql)
    .bind(...binds)
    .all<{ token: string }>();
  return (res.results || []).map((row) => row.token);
}

function resolveUpdatePushDownloadUrl(
  parsed: v.InferOutput<typeof NotifyMobileUpdateSchema>,
): string {
  if (parsed.platform === 'ios') {
    return isAllowedIosUpdateUrl(parsed.downloadUrl) ? parsed.downloadUrl.trim() : '';
  }
  return parsed.downloadUrl || ANDROID_DOWNLOAD_REDIRECT_URL;
}

function buildOtaPushPayload(
  parsed: v.InferOutput<typeof NotifyMobileUpdateSchema>,
  channel: string,
): FCMMessagePayload {
  const data: Record<string, string> = {
    kind: APP_UPDATE_NOTIFICATION_KIND_OTA,
    channel,
  };
  if (parsed.runtimeVersion) data.runtimeVersion = parsed.runtimeVersion;
  if (parsed.updateId) data.updateId = parsed.updateId;

  return {
    title: channel === 'preview' ? 'sYnX preview update ready' : 'sYnX update ready',
    body: 'Open sYnX to download and apply the latest update.',
    channelId: APP_UPDATE_NOTIFICATION_CHANNEL,
    data,
  };
}

function buildNativeBuildPushPayload(
  parsed: v.InferOutput<typeof NotifyMobileUpdateSchema>,
  channel: string,
): FCMMessagePayload {
  const downloadUrl = resolveUpdatePushDownloadUrl(parsed);
  const buildSuffix = parsed.buildVersion != null ? ` (${parsed.buildVersion})` : '';
  const versionLabel = parsed.appVersion
    ? `sYnX v${parsed.appVersion}${buildSuffix}`
    : 'A new native build of sYnX';

  const data: Record<string, string> = {
    kind: APP_UPDATE_NOTIFICATION_KIND_NATIVE,
    channel,
  };
  if (downloadUrl) data.downloadUrl = downloadUrl;
  if (parsed.runtimeVersion) data.runtimeVersion = parsed.runtimeVersion;
  if (parsed.appVersion) data.appVersion = parsed.appVersion;
  if (parsed.buildVersion != null) data.buildVersion = String(parsed.buildVersion);

  return {
    title: channel === 'preview' ? 'New sYnX preview build' : 'New sYnX build available',
    body: `${versionLabel} is ready to install.`,
    channelId: APP_UPDATE_NOTIFICATION_CHANNEL,
    data,
  };
}

export function buildUpdatePushPayload(
  parsed: v.InferOutput<typeof NotifyMobileUpdateSchema>,
  channel: string,
): FCMMessagePayload {
  return parsed.kind === 'ota'
    ? buildOtaPushPayload(parsed, channel)
    : buildNativeBuildPushPayload(parsed, channel);
}

export function dispatchUpdatePushToTokens(options: {
  tokens: readonly string[];
  platform: 'android' | 'ios';
  payload: FCMMessagePayload;
  env: UpdateNotifyEnv;
  channel: string;
}): Promise<boolean[]> {
  return Promise.all(
    options.tokens.map((token) =>
      options.platform === 'ios'
        ? sendApnsPushNotification(token, options.payload, options.env, {
            channel: options.channel,
          })
        : sendFCMPushNotification(token, options.payload, options.env),
    ),
  );
}

export async function getUpdateNotificationByKey(
  db: D1Database,
  idempotencyKey: string,
): Promise<ScheduledUpdateNotificationRow | null> {
  return db
    .prepare(
      `SELECT id, idempotency_key, kind, platform, channel, payload_json, status,
              scheduled_for, attempts, last_error, targeted, sent, failed,
              created_at, updated_at, sent_at
       FROM scheduled_update_notifications
       WHERE idempotency_key = ?`,
    )
    .bind(idempotencyKey)
    .first<ScheduledUpdateNotificationRow>();
}

export async function enqueueDeferredUpdateNotification(options: {
  db: D1Database;
  parsed: v.InferOutput<typeof NotifyMobileUpdateSchema>;
  idempotencyKey: string;
  scheduledFor: number;
  now: number;
}): Promise<{
  notificationId: string;
  scheduledFor: number;
  duplicate: boolean;
  status: UpdateNotifyStatus;
}> {
  const { db, parsed, idempotencyKey, scheduledFor, now } = options;
  const id = crypto.randomUUID();
  const channel = parsed.channel.trim().toLowerCase();
  const payloadJson = JSON.stringify({ ...parsed, channel });

  const insertRes = await db
    .prepare(
      `INSERT OR IGNORE INTO scheduled_update_notifications
         (id, idempotency_key, kind, platform, channel, payload_json, status,
          scheduled_for, attempts, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, 0, ?, ?)`,
    )
    .bind(
      id,
      idempotencyKey,
      parsed.kind,
      parsed.platform,
      channel,
      payloadJson,
      scheduledFor,
      now,
      now,
    )
    .run();

  if ((insertRes.meta?.changes ?? 0) === 1) {
    return {
      notificationId: id,
      scheduledFor,
      duplicate: false,
      status: 'pending',
    };
  }

  const existing = await getUpdateNotificationByKey(db, idempotencyKey);
  return {
    notificationId: existing?.id ?? id,
    scheduledFor: existing?.scheduled_for ?? scheduledFor,
    duplicate: true,
    status: existing?.status ?? 'pending',
  };
}

/**
 * Atomically claims an immediate-send record before dispatching to FCM/APNs so
 * concurrent requests inside the delivery window cannot both fan out pushes.
 */
export async function claimImmediateUpdateNotification(options: {
  db: D1Database;
  parsed: v.InferOutput<typeof NotifyMobileUpdateSchema>;
  idempotencyKey: string;
  now: number;
}): Promise<{ claimed: boolean; notificationId: string; existingStatus?: UpdateNotifyStatus }> {
  const { db, parsed, idempotencyKey, now } = options;
  const id = crypto.randomUUID();
  const channel = parsed.channel.trim().toLowerCase();
  const payloadJson = JSON.stringify({ ...parsed, channel });

  const insertRes = await db
    .prepare(
      `INSERT OR IGNORE INTO scheduled_update_notifications
         (id, idempotency_key, kind, platform, channel, payload_json, status,
          scheduled_for, attempts, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'sending', ?, 1, ?, ?)`,
    )
    .bind(id, idempotencyKey, parsed.kind, parsed.platform, channel, payloadJson, now, now, now)
    .run();

  if ((insertRes.meta?.changes ?? 0) === 1) {
    return { claimed: true, notificationId: id };
  }

  const existing = await getUpdateNotificationByKey(db, idempotencyKey);
  if (existing?.status === 'pending') {
    const claimed = await claimPendingUpdateNotification({ db, id: existing.id, now });
    if (claimed) {
      return { claimed: true, notificationId: existing.id };
    }
  }
  return {
    claimed: false,
    notificationId: existing?.id ?? id,
    existingStatus: existing?.status,
  };
}

export async function claimPendingUpdateNotification(options: {
  db: D1Database;
  id: string;
  now: number;
  onlyIfDue?: boolean;
}): Promise<boolean> {
  const { db, id, now, onlyIfDue = false } = options;
  const sql = onlyIfDue
    ? `UPDATE scheduled_update_notifications
       SET status = 'sending', attempts = attempts + 1, updated_at = ?
       WHERE id = ? AND status = 'pending' AND scheduled_for <= ?`
    : `UPDATE scheduled_update_notifications
       SET status = 'sending', attempts = attempts + 1, updated_at = ?
       WHERE id = ? AND status = 'pending'`;
  const stmt = onlyIfDue ? db.prepare(sql).bind(now, id, now) : db.prepare(sql).bind(now, id);
  const res = await stmt.run();
  return (res.meta?.changes ?? 0) === 1;
}

export async function markUpdateNotificationSent(options: {
  db: D1Database;
  id: string;
  stats: UpdatePushCounts;
  now: number;
}): Promise<void> {
  const { db, id, stats, now } = options;
  await db
    .prepare(
      `UPDATE scheduled_update_notifications
       SET status = 'sent', targeted = ?, sent = ?, failed = ?,
           last_error = NULL, sent_at = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(stats.targeted, stats.sent, stats.failed, now, now, id)
    .run();
}

export async function markUpdateNotificationFailed(options: {
  db: D1Database;
  id: string;
  error: unknown;
  attempts: number;
  now: number;
  retryable?: boolean;
}): Promise<void> {
  const { db, id, error, attempts, now, retryable = true } = options;
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
  const nextStatus: UpdateNotifyStatus =
    retryable && attempts < MAX_SCHEDULED_UPDATE_ATTEMPTS ? 'pending' : 'failed';
  await db
    .prepare(
      `UPDATE scheduled_update_notifications
       SET status = ?, last_error = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(nextStatus, message, now, id)
    .run();
}

export async function sendAndRecordUpdateNotification(options: {
  db: D1Database;
  id: string;
  parsed: v.InferOutput<typeof NotifyMobileUpdateSchema>;
  tokens: readonly string[];
  env: UpdateNotifyEnv;
  attempts: number;
  now: number;
}): Promise<UpdatePushCounts> {
  const { db, id, parsed, tokens, env, attempts, now } = options;
  const channel = parsed.channel.trim().toLowerCase();
  try {
    const payload = buildUpdatePushPayload(parsed, channel);
    const outcomes = await dispatchUpdatePushToTokens({
      tokens,
      platform: parsed.platform,
      payload,
      env,
      channel,
    });
    const sent = outcomes.filter(Boolean).length;
    const stats: UpdatePushCounts = {
      targeted: tokens.length,
      sent,
      failed: outcomes.length - sent,
    };
    await markUpdateNotificationSent({ db, id, stats, now });
    return stats;
  } catch (err) {
    // Do not auto-retry dispatch throws that might occur after partial fan-out.
    await markUpdateNotificationFailed({
      db,
      id,
      error: err,
      attempts,
      now,
      retryable: false,
    });
    throw err;
  }
}

function parseStoredUpdatePayload(
  payloadJson: string,
):
  | { ok: true; data: v.InferOutput<typeof NotifyMobileUpdateSchema> }
  | { ok: false; error: unknown } {
  let rawPayload: unknown;
  try {
    rawPayload = JSON.parse(payloadJson);
  } catch (error) {
    return { ok: false, error };
  }
  const parsedResult = v.safeParse(NotifyMobileUpdateSchema, rawPayload);
  return parsedResult.success
    ? { ok: true, data: parsedResult.output }
    : { ok: false, error: 'Invalid stored update notification payload' };
}

async function dispatchClaimedUpdateRow(options: {
  db: D1Database;
  env: UpdateNotifyEnv;
  row: ScheduledUpdateNotificationRow;
  parsed: v.InferOutput<typeof NotifyMobileUpdateSchema>;
  now: number;
}): Promise<'sent' | 'failed'> {
  const { db, env, row, parsed, now } = options;
  const channel = parsed.channel.trim().toLowerCase();
  const attempts = row.attempts + 1;

  let tokens: string[];
  try {
    tokens = await queryTargetDeviceTokens(db, parsed, channel);
  } catch (error) {
    // Token query is read-only and happens before any push leaves the Worker.
    await markUpdateNotificationFailed({ db, id: row.id, error, attempts, now, retryable: true });
    return 'failed';
  }

  if (tokens.length === 0) {
    await markUpdateNotificationSent({
      db,
      id: row.id,
      stats: { targeted: 0, sent: 0, failed: 0 },
      now,
    });
    return 'sent';
  }

  try {
    const stats = await sendAndRecordUpdateNotification({
      db,
      id: row.id,
      parsed,
      tokens,
      env,
      attempts,
      now,
    });
    console.log(
      `[Cron] Dispatched scheduled update notification ${row.id} (${row.kind}/${row.platform}/${row.channel}): ${stats.sent}/${stats.targeted} sent.`,
    );
    return 'sent';
  } catch (err) {
    console.error(`[Cron] Failed scheduled update notification ${row.id}:`, err);
    return 'failed';
  }
}

async function processSingleScheduledUpdate(options: {
  db: D1Database;
  env: UpdateNotifyEnv;
  row: ScheduledUpdateNotificationRow;
  now: number;
}): Promise<'sent' | 'failed' | 'skipped'> {
  const { db, env, row, now } = options;
  const claimed = await claimPendingUpdateNotification({ db, id: row.id, now, onlyIfDue: true });
  if (!claimed) return 'skipped';

  const parsedPayload = parseStoredUpdatePayload(row.payload_json);
  if (!parsedPayload.ok) {
    await markUpdateNotificationFailed({
      db,
      id: row.id,
      error: parsedPayload.error,
      attempts: row.attempts + 1,
      now,
      retryable: false,
    });
    return 'failed';
  }

  return dispatchClaimedUpdateRow({ db, env, row, parsed: parsedPayload.data, now });
}

/**
 * Dispatches any deferred update notifications whose `scheduled_for <= now`.
 * Uses atomic `pending -> sending` claiming so overlapping cron runs never send twice.
 */
export async function processScheduledUpdateNotifications(options: {
  db: D1Database;
  env: UpdateNotifyEnv;
  now: number;
  limit?: number;
}): Promise<{ processed: number; sent: number; failed: number; skipped: number }> {
  const { db, env, now, limit = DEFAULT_CRON_BATCH_LIMIT } = options;
  const res = await db
    .prepare(
      `SELECT id, idempotency_key, kind, platform, channel, payload_json, status,
              scheduled_for, attempts, last_error, targeted, sent, failed,
              created_at, updated_at, sent_at
       FROM scheduled_update_notifications
       WHERE status = 'pending' AND scheduled_for <= ?
       ORDER BY scheduled_for ASC, created_at ASC
       LIMIT ?`,
    )
    .bind(now, limit)
    .all<ScheduledUpdateNotificationRow>();

  const rows = res.results || [];
  let sent = 0;
  let failed = 0;
  let skipped = 0;

  for (const row of rows) {
    const outcome = await processSingleScheduledUpdate({ db, env, row, now });
    if (outcome === 'sent') sent += 1;
    else if (outcome === 'failed') failed += 1;
    else skipped += 1;
  }

  return { processed: rows.length, sent, failed, skipped };
}
