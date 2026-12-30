import { NotifyMobileUpdateSchema, type NotifyMobileUpdateInput } from '@synx/shared';
import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { internalServerError, parseJsonBody } from '../../services/request-body.server';
import {
  buildUpdateNotifyIdempotencyKey,
  claimImmediateUpdateNotification,
  computeNextWindowOpenMs,
  enqueueDeferredUpdateNotification,
  getUpdateNotificationByKey,
  isWithinDeliveryWindow,
  queryTargetDeviceTokens,
  resolveUpdateNotifyWindowConfig,
  sendAndRecordUpdateNotification,
  type ScheduledUpdateNotificationRow,
  type UpdateNotifyEnv,
} from '../../services/update-notify-queue.server';

async function constantTimeSecretMatch(candidate: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [candidateDigest, expectedDigest] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(candidate)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ]);
  const a = new Uint8Array(candidateDigest);
  const b = new Uint8Array(expectedDigest);
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function extractBearerToken(request: Request): string | null {
  const authHeader = request.headers.get('Authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

async function authorizeUpdateNotifyRequest(
  request: Request,
  env: UpdateNotifyEnv,
): Promise<Response | null> {
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }
  const expectedSecret = (env.MOBILE_UPDATE_NOTIFY_SECRET || '').trim();
  if (!expectedSecret) {
    return Response.json({ error: 'Update notifications are not configured' }, { status: 503 });
  }
  const bearerToken = extractBearerToken(request);
  if (!bearerToken || !(await constantTimeSecretMatch(bearerToken, expectedSecret))) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return null;
}

function validateUpdateTargetFields(parsed: NotifyMobileUpdateInput): Response | null {
  if (parsed.kind === 'ota') {
    return parsed.runtimeVersion
      ? null
      : Response.json(
          { error: 'runtimeVersion is required for OTA update notifications' },
          { status: 400 },
        );
  }
  const hasBuildOrRuntime = parsed.buildVersion != null || Boolean(parsed.runtimeVersion);
  return hasBuildOrRuntime
    ? null
    : Response.json(
        { error: 'buildVersion or runtimeVersion is required for native_build notifications' },
        { status: 400 },
      );
}

function duplicateResponse(status: string): Response {
  return Response.json(
    { targeted: 0, sent: 0, failed: 0, duplicate: true, status },
    { status: 200 },
  );
}

async function deferUpdateNotification(options: {
  db: D1Database;
  parsed: NotifyMobileUpdateInput;
  idempotencyKey: string;
  scheduledFor: number;
  now: number;
}): Promise<Response> {
  const queued = await enqueueDeferredUpdateNotification(options);
  return Response.json(
    {
      deferred: queued.status === 'pending',
      duplicate: queued.duplicate,
      status: queued.status,
      scheduledFor: queued.scheduledFor,
      notificationId: queued.notificationId,
      targeted: 0,
      sent: 0,
      failed: 0,
    },
    { status: queued.duplicate ? 200 : 202 },
  );
}

async function dispatchImmediateUpdateNotification(options: {
  db: D1Database;
  env: UpdateNotifyEnv;
  parsed: NotifyMobileUpdateInput;
  idempotencyKey: string;
  existing: ScheduledUpdateNotificationRow | null;
  now: number;
}): Promise<Response> {
  const { db, env, parsed, idempotencyKey, existing, now } = options;
  const channel = parsed.channel.trim().toLowerCase();
  const tokens = await queryTargetDeviceTokens(db, parsed, channel);
  if (tokens.length === 0) {
    return Response.json({ targeted: 0, sent: 0, failed: 0 }, { status: 200 });
  }

  const claim = await claimImmediateUpdateNotification({ db, parsed, idempotencyKey, now });
  if (!claim.claimed) {
    return duplicateResponse(claim.existingStatus ?? 'sending');
  }

  const stats = await sendAndRecordUpdateNotification({
    db,
    id: claim.notificationId,
    parsed,
    tokens,
    env,
    attempts: (existing?.attempts ?? 0) + 1,
    now,
  });
  return Response.json(stats, { status: 200 });
}

async function routeUpdateNotification(options: {
  db: D1Database;
  env: UpdateNotifyEnv;
  parsed: NotifyMobileUpdateInput;
}): Promise<Response> {
  const { db, env, parsed } = options;
  const now = Date.now();
  const idempotencyKey = buildUpdateNotifyIdempotencyKey(parsed);
  const existing = await getUpdateNotificationByKey(db, idempotencyKey);
  if (existing?.status === 'sent') return duplicateResponse('sent');

  const windowConfig = resolveUpdateNotifyWindowConfig(env);
  if (!parsed.urgent && !isWithinDeliveryWindow(now, windowConfig)) {
    return deferUpdateNotification({
      db,
      parsed,
      idempotencyKey,
      scheduledFor: computeNextWindowOpenMs(now, windowConfig),
      now,
    });
  }

  return dispatchImmediateUpdateNotification({ db, env, parsed, idempotencyKey, existing, now });
}

function toUpdateNotifyEnv(rawEnv: Env): UpdateNotifyEnv {
  const notifySecret =
    'MOBILE_UPDATE_NOTIFY_SECRET' in rawEnv &&
    typeof rawEnv.MOBILE_UPDATE_NOTIFY_SECRET === 'string'
      ? rawEnv.MOBILE_UPDATE_NOTIFY_SECRET
      : undefined;
  return {
    DB: rawEnv.DB,
    MOBILE_UPDATE_NOTIFY_SECRET: notifySecret,
    FIREBASE_SERVICE_ACCOUNT_JSON: rawEnv.FIREBASE_SERVICE_ACCOUNT_JSON,
    APNS_KEY_ID: rawEnv.APNS_KEY_ID,
    APNS_TEAM_ID: rawEnv.APNS_TEAM_ID,
    APNS_PRIVATE_KEY: rawEnv.APNS_PRIVATE_KEY,
    APNS_BUNDLE_ID: rawEnv.APNS_BUNDLE_ID,
    APNS_USE_SANDBOX: rawEnv.APNS_USE_SANDBOX,
    UPDATE_NOTIFY_TIMEZONE: rawEnv.UPDATE_NOTIFY_TIMEZONE,
    UPDATE_NOTIFY_WINDOW_START_HOUR: rawEnv.UPDATE_NOTIFY_WINDOW_START_HOUR,
    UPDATE_NOTIFY_WINDOW_END_HOUR: rawEnv.UPDATE_NOTIFY_WINDOW_END_HOUR,
  };
}

export async function action({ request, context }: ApiRouteArgs) {
  const env = toUpdateNotifyEnv(getCloudflareContext(context).env);
  const authError = await authorizeUpdateNotifyRequest(request, env);
  if (authError) return authError;

  const bodyResult = await parseJsonBody(request, NotifyMobileUpdateSchema);
  if (!bodyResult.ok) return bodyResult.response;

  const targetError = validateUpdateTargetFields(bodyResult.data);
  if (targetError) return targetError;

  if (!env.DB) return Response.json({ error: 'Database unavailable' }, { status: 500 });

  try {
    return await routeUpdateNotification({ db: env.DB, env, parsed: bodyResult.data });
  } catch (err: unknown) {
    return internalServerError('mobile.update-notify', 'Failed to send update notifications', err);
  }
}
