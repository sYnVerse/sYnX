import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createExecutionContext, env } from 'cloudflare:test';
import { RouterContextProvider } from 'react-router';
import { cloudflareContext } from '../backend/services/context.server';
import { action as updateNotifyAction } from '../backend/api/v1/mobile.update-notify';
import {
  buildUpdateNotifyIdempotencyKey,
  computeNextWindowOpenMs,
  isWithinDeliveryWindow,
  processScheduledUpdateNotifications,
  resolveUpdateNotifyWindowConfig,
  type ScheduledUpdateNotificationRow,
} from '../backend/services/update-notify-queue.server';
import {
  main as notifyMain,
  buildNotifyRequestPayloads,
} from '../mobile/scripts/notify-mobile-update.js';
import { APNS_PRODUCTION_HOST } from '../backend/services/apns.server';

// 2026-12-26 is in PST (UTC-8).
const LATE_NIGHT_PST = Date.UTC(2026, 11, 26, 8, 30, 0); // 00:30 PST (outside)
const JUST_BEFORE_OPEN_PST = Date.UTC(2026, 11, 26, 16, 59, 59); // 08:59:59 PST (outside)
const WINDOW_OPEN_PST = Date.UTC(2026, 11, 26, 17, 0, 0); // 09:00:00 PST (inside)
const MIDDAY_PST = Date.UTC(2026, 11, 26, 20, 0, 0); // 12:00:00 PST (inside)
const LAST_SECOND_PST = Date.UTC(2026, 11, 27, 1, 59, 59); // 17:59:59 PST (inside)
const WINDOW_CLOSE_PST = Date.UTC(2026, 11, 27, 2, 0, 0); // 18:00:00 PST (outside)
const EVENING_PST = Date.UTC(2026, 11, 27, 3, 15, 0); // 19:15:00 PST (outside)
const NEXT_MORNING_OPEN_PST = Date.UTC(2026, 11, 27, 17, 0, 0); // 2026-12-27 09:00:00 PST

async function makeTempServiceAccountJson(): Promise<string> {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));
  let binary = '';
  for (let i = 0; i < pkcs8.byteLength; i++) {
    binary += String.fromCharCode(pkcs8[i]);
  }
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(binary)}\n-----END PRIVATE KEY-----`;
  return JSON.stringify({
    project_id: 'synx-test',
    client_email: 'fcm@synx-test.iam.gserviceaccount.com',
    private_key: pem,
  });
}

async function makeTempApnsEnv(): Promise<Record<string, string>> {
  const keyPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));
  let binary = '';
  for (let i = 0; i < pkcs8.byteLength; i++) {
    binary += String.fromCharCode(pkcs8[i]);
  }
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(binary)}\n-----END PRIVATE KEY-----`;
  return {
    APNS_KEY_ID: 'KEY1234567',
    APNS_TEAM_ID: 'TEAM123456',
    APNS_PRIVATE_KEY: pem,
    APNS_BUNDLE_ID: 'io.christran.synx',
  };
}

function mockFcmFetch(sentTokens: string[]) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const target = new URL(typeof url === 'string' ? url : url instanceof URL ? url.href : url.url);
    if (target.hostname === 'oauth2.googleapis.com') {
      return new Response(JSON.stringify({ access_token: 'ya29.test' }), { status: 200 });
    }
    if (target.hostname === 'fcm.googleapis.com') {
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      sentTokens.push(JSON.parse(bodyStr).message.token);
      return new Response(JSON.stringify({ name: 'msg/1' }), { status: 200 });
    }
    throw new Error(`Unexpected URL: ${target.toString()}`);
  });
}

async function insertDeviceToken(row: {
  id: string;
  userId: string;
  token: string;
  platform: 'android' | 'ios';
  channel: string;
  runtimeVersion: string;
  buildVersion: number;
  updatedAt?: number;
}): Promise<void> {
  await env.DB.prepare(
    'INSERT INTO device_tokens (id, user_id, token, platform, updated_at, channel, runtime_version, build_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(
      row.id,
      row.userId,
      row.token,
      row.platform,
      row.updatedAt ?? LATE_NIGHT_PST,
      row.channel,
      row.runtimeVersion,
      row.buildVersion,
    )
    .run();
}

async function postNotify(
  body: unknown,
  envOverrides: Record<string, unknown> = {},
): Promise<Response> {
  const context = new RouterContextProvider();
  const testEnv = { ...env, MOBILE_UPDATE_NOTIFY_SECRET: 'secret-123', ...envOverrides };
  context.set(cloudflareContext, {
    env: testEnv,
    ctx: createExecutionContext(),
  });
  return updateNotifyAction({
    request: new Request('https://synx.christran.io/api/v1/mobile/update-notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-123' },
      body: JSON.stringify(body),
    }),
    context,
    params: {},
  });
}

describe('update notification quiet hours and deferral (#546)', () => {
  beforeEach(async () => {
    await env.DB.exec('DELETE FROM device_tokens');
    await env.DB.exec('DELETE FROM scheduled_update_notifications');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await env.DB.exec('DELETE FROM device_tokens');
    await env.DB.exec('DELETE FROM scheduled_update_notifications');
  });

  it('resolves default and custom delivery window config safely', () => {
    expect(resolveUpdateNotifyWindowConfig({})).toEqual({
      timeZone: 'America/Los_Angeles',
      startHour: 9,
      endHour: 18,
    });
    expect(
      resolveUpdateNotifyWindowConfig({
        UPDATE_NOTIFY_TIMEZONE: 'America/New_York',
        UPDATE_NOTIFY_WINDOW_START_HOUR: '8',
        UPDATE_NOTIFY_WINDOW_END_HOUR: '20',
      }),
    ).toEqual({
      timeZone: 'America/New_York',
      startHour: 8,
      endHour: 20,
    });
    // Invalid timezone and invalid hour range fall back safely.
    expect(
      resolveUpdateNotifyWindowConfig({
        UPDATE_NOTIFY_TIMEZONE: 'Not/A_Zone',
        UPDATE_NOTIFY_WINDOW_START_HOUR: '18',
        UPDATE_NOTIFY_WINDOW_END_HOUR: '9',
      }),
    ).toEqual({
      timeZone: 'America/Los_Angeles',
      startHour: 9,
      endHour: 18,
    });
    expect(
      resolveUpdateNotifyWindowConfig({
        UPDATE_NOTIFY_WINDOW_START_HOUR: 'abc',
        UPDATE_NOTIFY_WINDOW_END_HOUR: '25',
      }),
    ).toEqual({
      timeZone: 'America/Los_Angeles',
      startHour: 9,
      endHour: 18,
    });
  });

  it('allows single-bound window overrides and falls back both when invalid', () => {
    expect(
      resolveUpdateNotifyWindowConfig({
        UPDATE_NOTIFY_WINDOW_START_HOUR: '8',
      }),
    ).toEqual({
      timeZone: 'America/Los_Angeles',
      startHour: 8,
      endHour: 18,
    });
    expect(
      resolveUpdateNotifyWindowConfig({
        UPDATE_NOTIFY_WINDOW_END_HOUR: '20',
      }),
    ).toEqual({
      timeZone: 'America/Los_Angeles',
      startHour: 9,
      endHour: 20,
    });
    // Empty/whitespace value is treated as unset.
    expect(
      resolveUpdateNotifyWindowConfig({
        UPDATE_NOTIFY_WINDOW_START_HOUR: '  ',
        UPDATE_NOTIFY_WINDOW_END_HOUR: '20',
      }),
    ).toEqual({
      timeZone: 'America/Los_Angeles',
      startHour: 9,
      endHour: 20,
    });
    // Invalid range against default bound falls back both to 9..18.
    expect(
      resolveUpdateNotifyWindowConfig({
        UPDATE_NOTIFY_WINDOW_START_HOUR: '20',
      }),
    ).toEqual({
      timeZone: 'America/Los_Angeles',
      startHour: 9,
      endHour: 18,
    });
    expect(
      resolveUpdateNotifyWindowConfig({
        UPDATE_NOTIFY_WINDOW_END_HOUR: '9',
      }),
    ).toEqual({
      timeZone: 'America/Los_Angeles',
      startHour: 9,
      endHour: 18,
    });
    // Explicit invalid value with a valid peer still falls back both to 9..18.
    expect(
      resolveUpdateNotifyWindowConfig({
        UPDATE_NOTIFY_WINDOW_START_HOUR: 'abc',
        UPDATE_NOTIFY_WINDOW_END_HOUR: '20',
      }),
    ).toEqual({
      timeZone: 'America/Los_Angeles',
      startHour: 9,
      endHour: 18,
    });
    expect(
      resolveUpdateNotifyWindowConfig({
        UPDATE_NOTIFY_WINDOW_START_HOUR: '8',
        UPDATE_NOTIFY_WINDOW_END_HOUR: '25',
      }),
    ).toEqual({
      timeZone: 'America/Los_Angeles',
      startHour: 9,
      endHour: 18,
    });
  });

  it('evaluates delivery window boundaries and DST-safe next window open', () => {
    const config = resolveUpdateNotifyWindowConfig({});

    expect(isWithinDeliveryWindow(LATE_NIGHT_PST, config)).toBe(false);
    expect(isWithinDeliveryWindow(JUST_BEFORE_OPEN_PST, config)).toBe(false);
    expect(isWithinDeliveryWindow(WINDOW_OPEN_PST, config)).toBe(true);
    expect(isWithinDeliveryWindow(MIDDAY_PST, config)).toBe(true);
    expect(isWithinDeliveryWindow(LAST_SECOND_PST, config)).toBe(true);
    expect(isWithinDeliveryWindow(WINDOW_CLOSE_PST, config)).toBe(false);
    expect(isWithinDeliveryWindow(EVENING_PST, config)).toBe(false);

    // Late night & just before open -> same day 09:00 PST
    expect(computeNextWindowOpenMs(LATE_NIGHT_PST, config)).toBe(WINDOW_OPEN_PST);
    expect(computeNextWindowOpenMs(JUST_BEFORE_OPEN_PST, config)).toBe(WINDOW_OPEN_PST);
    // At/after close -> next day 09:00 PST
    expect(computeNextWindowOpenMs(WINDOW_CLOSE_PST, config)).toBe(NEXT_MORNING_OPEN_PST);
    expect(computeNextWindowOpenMs(EVENING_PST, config)).toBe(NEXT_MORNING_OPEN_PST);

    // Spring-forward DST (2026-03-08: 02:00 PST -> 03:00 PDT, so 09:00 PDT = 16:00 UTC)
    const beforeSpringForward = Date.UTC(2026, 2, 8, 3, 0, 0); // 2026-03-07 19:00 PST
    expect(computeNextWindowOpenMs(beforeSpringForward, config)).toBe(
      Date.UTC(2026, 2, 8, 16, 0, 0),
    );

    // Fall-back DST (2026-11-01: 02:00 PDT -> 01:00 PST, so 09:00 PST = 17:00 UTC)
    const beforeFallBack = Date.UTC(2026, 10, 1, 2, 0, 0); // 2026-10-31 19:00 PDT
    expect(computeNextWindowOpenMs(beforeFallBack, config)).toBe(Date.UTC(2026, 10, 1, 17, 0, 0));
  });

  it('builds deterministic idempotency keys for OTA and native builds', () => {
    expect(
      buildUpdateNotifyIdempotencyKey({
        kind: 'ota',
        platform: 'android',
        channel: 'Preview',
        runtimeVersion: 'fp-1',
        updateId: 'upd-1',
        urgent: false,
      }),
    ).toBe('ota:android:preview:fp-1:upd-1');

    expect(
      buildUpdateNotifyIdempotencyKey({
        kind: 'native_build',
        platform: 'ios',
        channel: 'PRODUCTION',
        buildVersion: 42,
        runtimeVersion: 'fp-ignored',
        urgent: false,
      }),
    ).toBe('native_build:ios:production:build:42');

    expect(
      buildUpdateNotifyIdempotencyKey({
        kind: 'native_build',
        platform: 'android',
        channel: 'preview',
        runtimeVersion: 'fp-fallback',
        urgent: false,
      }),
    ).toBe('native_build:android:preview:rt:fp-fallback');
  });

  it('sends immediately inside the delivery window and deduplicates retries', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(MIDDAY_PST);
    const serviceAccountJson = await makeTempServiceAccountJson();
    const sentTokens: string[] = [];
    const fetchSpy = mockFcmFetch(sentTokens);

    await env.DB.prepare(
      'INSERT INTO device_tokens (id, user_id, token, platform, updated_at, channel, runtime_version, build_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind('d1', 'u1', 'tok-day', 'android', MIDDAY_PST, 'preview', 'fp-day', 30)
      .run();

    const body = {
      kind: 'ota',
      platform: 'android',
      channel: 'preview',
      runtimeVersion: 'fp-day',
      updateId: 'upd-day-1',
    };

    const res1 = await postNotify(body, { FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccountJson });
    expect(res1.status).toBe(200);
    expect(await res1.json()).toEqual({ targeted: 1, sent: 1, failed: 0 });
    expect(sentTokens).toEqual(['tok-day']);

    // Repeat call for the same release does not send a second push.
    const res2 = await postNotify(body, { FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccountJson });
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual({
      targeted: 0,
      sent: 0,
      failed: 0,
      duplicate: true,
      status: 'sent',
    });
    expect(sentTokens).toEqual(['tok-day']);
    expect(fetchSpy).toHaveBeenCalledTimes(2); // OAuth + 1 FCM call
  });

  it('defers outside-window non-urgent pushes until next window open and keeps them idempotent', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(LATE_NIGHT_PST);
    const serviceAccountJson = await makeTempServiceAccountJson();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('should not send'));

    await env.DB.prepare(
      'INSERT INTO device_tokens (id, user_id, token, platform, updated_at, channel, runtime_version, build_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind('d2', 'u2', 'tok-night', 'android', LATE_NIGHT_PST, 'preview', 'fp-night', 30)
      .run();

    const body = {
      kind: 'ota',
      platform: 'android',
      channel: 'preview',
      runtimeVersion: 'fp-night',
      updateId: 'upd-night-1',
    };

    const res1 = await postNotify(body, { FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccountJson });
    expect(res1.status).toBe(202);
    const json1 = await res1.json<Record<string, unknown>>();
    expect(json1).toMatchObject({
      deferred: true,
      duplicate: false,
      status: 'pending',
      scheduledFor: WINDOW_OPEN_PST,
      targeted: 0,
      sent: 0,
      failed: 0,
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    // Duplicate enqueue outside window returns the same notification id without creating a second row.
    const res2 = await postNotify(body, { FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccountJson });
    expect(res2.status).toBe(200);
    const json2 = await res2.json<Record<string, unknown>>();
    expect(json2).toMatchObject({
      deferred: true,
      duplicate: true,
      status: 'pending',
      scheduledFor: WINDOW_OPEN_PST,
      notificationId: json1.notificationId,
    });

    const countRow = await env.DB.prepare(
      'SELECT COUNT(*) as count FROM scheduled_update_notifications',
    ).first<{ count: number }>();
    expect(countRow?.count).toBe(1);

    // Evening merge after 18:00 PST defers to tomorrow at 09:00 PST.
    vi.spyOn(Date, 'now').mockReturnValue(EVENING_PST);
    const res3 = await postNotify(
      { ...body, updateId: 'upd-evening-1' },
      { FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccountJson },
    );
    expect(res3.status).toBe(202);
    expect(await res3.json()).toMatchObject({
      deferred: true,
      scheduledFor: NEXT_MORNING_OPEN_PST,
    });
  });

  it('respects custom delivery window env overrides', async () => {
    // 20:00 UTC = 12:00 PST (outside a custom 14:00-18:00 PST window)
    vi.spyOn(Date, 'now').mockReturnValue(MIDDAY_PST);
    const res = await postNotify(
      {
        kind: 'ota',
        platform: 'android',
        channel: 'preview',
        runtimeVersion: 'fp-custom',
        updateId: 'upd-custom',
      },
      {
        UPDATE_NOTIFY_TIMEZONE: 'America/Los_Angeles',
        UPDATE_NOTIFY_WINDOW_START_HOUR: '14',
        UPDATE_NOTIFY_WINDOW_END_HOUR: '18',
      },
    );
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({
      deferred: true,
      scheduledFor: Date.UTC(2026, 11, 26, 22, 0, 0), // 14:00 PST
    });
  });

  it('bypasses quiet hours when urgent is true and prevents the cron from double-sending', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(LATE_NIGHT_PST);
    const serviceAccountJson = await makeTempServiceAccountJson();
    const sentTokens: string[] = [];
    mockFcmFetch(sentTokens);

    await env.DB.prepare(
      'INSERT INTO device_tokens (id, user_id, token, platform, updated_at, channel, runtime_version, build_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
      .bind('d3', 'u3', 'tok-urgent', 'android', LATE_NIGHT_PST, 'preview', 'fp-hotfix', 30)
      .run();

    const baseBody = {
      kind: 'ota',
      platform: 'android',
      channel: 'preview',
      runtimeVersion: 'fp-hotfix',
      updateId: 'upd-hotfix-1',
    };

    // First deferred as non-urgent
    const deferredRes = await postNotify(baseBody, {
      FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccountJson,
    });
    expect(deferredRes.status).toBe(202);
    expect(sentTokens).toEqual([]);

    // Escalated with urgent: true -> sends immediately and claims pending row
    const urgentRes = await postNotify(
      { ...baseBody, urgent: true },
      { FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccountJson },
    );
    expect(urgentRes.status).toBe(200);
    expect(await urgentRes.json()).toEqual({ targeted: 1, sent: 1, failed: 0 });
    expect(sentTokens).toEqual(['tok-urgent']);

    // When morning window opens, cron finds nothing pending to re-send.
    const cronResult = await processScheduledUpdateNotifications({
      db: env.DB,
      env: { DB: env.DB, FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccountJson },
      now: WINDOW_OPEN_PST,
    });
    expect(cronResult).toEqual({ processed: 0, sent: 0, failed: 0, skipped: 0 });
    expect(sentTokens).toEqual(['tok-urgent']);
  });

  it('dispatches due deferred Android and iOS notifications once via the cron processor', async () => {
    const serviceAccountJson = await makeTempServiceAccountJson();
    const apnsEnv = await makeTempApnsEnv();
    const fcmTokens: string[] = [];
    const apnsUrls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const target = new URL(
        typeof url === 'string' ? url : url instanceof URL ? url.href : url.url,
      );
      if (target.hostname === 'oauth2.googleapis.com') {
        return new Response(JSON.stringify({ access_token: 'ya29.test' }), { status: 200 });
      }
      if (target.hostname === 'fcm.googleapis.com') {
        const bodyStr = typeof init?.body === 'string' ? init.body : '';
        fcmTokens.push(JSON.parse(bodyStr).message.token);
        return new Response(JSON.stringify({ name: 'msg/1' }), { status: 200 });
      }
      if (target.origin === APNS_PRODUCTION_HOST) {
        apnsUrls.push(target.toString());
        return new Response(null, { status: 200 });
      }
      throw new Error(`Unexpected URL: ${target.toString()}`);
    });

    await insertDeviceToken({
      id: 'a1',
      userId: 'u1',
      token: 'tok-and-q',
      platform: 'android',
      channel: 'preview',
      runtimeVersion: 'fp-q',
      buildVersion: 30,
    });
    await insertDeviceToken({
      id: 'i1',
      userId: 'u2',
      token: 'tok-ios-q',
      platform: 'ios',
      channel: 'production',
      runtimeVersion: 'fp-ios',
      buildVersion: 50,
    });

    vi.spyOn(Date, 'now').mockReturnValue(LATE_NIGHT_PST);
    await postNotify(
      {
        kind: 'ota',
        platform: 'android',
        channel: 'preview',
        runtimeVersion: 'fp-q',
        updateId: 'upd-q-1',
      },
      { FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccountJson },
    );
    await postNotify(
      {
        kind: 'native_build',
        platform: 'ios',
        channel: 'production',
        buildVersion: 60,
        appVersion: '5.9.0',
        downloadUrl: 'https://apps.apple.com/app/id1234567890',
      },
      apnsEnv,
    );

    const cronEnv = { DB: env.DB, FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccountJson, ...apnsEnv };
    expect(
      await processScheduledUpdateNotifications({
        db: env.DB,
        env: cronEnv,
        now: JUST_BEFORE_OPEN_PST,
      }),
    ).toEqual({ processed: 0, sent: 0, failed: 0, skipped: 0 });
    expect(
      await processScheduledUpdateNotifications({ db: env.DB, env: cronEnv, now: WINDOW_OPEN_PST }),
    ).toEqual({ processed: 2, sent: 2, failed: 0, skipped: 0 });
    expect(
      await processScheduledUpdateNotifications({
        db: env.DB,
        env: cronEnv,
        now: WINDOW_OPEN_PST + 60_000,
      }),
    ).toEqual({ processed: 0, sent: 0, failed: 0, skipped: 0 });
    expect(fcmTokens).toEqual(['tok-and-q']);
    expect(apnsUrls).toEqual([`${APNS_PRODUCTION_HOST}/3/device/tok-ios-q`]);

    const rows = await env.DB.prepare(
      'SELECT status, targeted, sent, failed, sent_at FROM scheduled_update_notifications ORDER BY platform ASC',
    ).all<
      Pick<ScheduledUpdateNotificationRow, 'status' | 'targeted' | 'sent' | 'failed' | 'sent_at'>
    >();
    expect(rows.results).toEqual([
      { status: 'sent', targeted: 1, sent: 1, failed: 0, sent_at: WINDOW_OPEN_PST },
      { status: 'sent', targeted: 1, sent: 1, failed: 0, sent_at: WINDOW_OPEN_PST },
    ]);
  });

  it('marks deferred rows with invalid payload as failed without throwing', async () => {
    await env.DB.prepare(
      `INSERT INTO scheduled_update_notifications
         (id, idempotency_key, kind, platform, channel, payload_json, status, scheduled_for, attempts, created_at, updated_at)
       VALUES (?, ?, 'ota', 'android', 'preview', '{bad-json', 'pending', ?, 0, ?, ?)`,
    )
      .bind('bad-1', 'ota:bad:1', WINDOW_OPEN_PST, LATE_NIGHT_PST, LATE_NIGHT_PST)
      .run();

    const result = await processScheduledUpdateNotifications({
      db: env.DB,
      env: { DB: env.DB },
      now: WINDOW_OPEN_PST,
    });
    expect(result).toEqual({ processed: 1, sent: 0, failed: 1, skipped: 0 });

    const row = await env.DB.prepare(
      "SELECT status, last_error FROM scheduled_update_notifications WHERE id = 'bad-1'",
    ).first<{ status: string; last_error: string | null }>();
    expect(row?.status).toBe('failed');
    expect(row?.last_error).toBeTruthy();
  });

  it('marks due deferred rows with zero matching devices as sent so they do not loop', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(LATE_NIGHT_PST);
    await postNotify({
      kind: 'ota',
      platform: 'android',
      channel: 'preview',
      runtimeVersion: 'fp-nobody',
      updateId: 'upd-nobody',
    });

    const result = await processScheduledUpdateNotifications({
      db: env.DB,
      env: { DB: env.DB },
      now: WINDOW_OPEN_PST,
    });
    expect(result).toEqual({ processed: 1, sent: 1, failed: 0, skipped: 0 });

    const again = await processScheduledUpdateNotifications({
      db: env.DB,
      env: { DB: env.DB },
      now: WINDOW_OPEN_PST + 60_000,
    });
    expect(again).toEqual({ processed: 0, sent: 0, failed: 0, skipped: 0 });
  });

  it('forwards UPDATE_NOTIFY_URGENT and logs deferred/duplicate responses in notify-mobile-update.js', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const payloads = await buildNotifyRequestPayloads({
      UPDATE_ID: 'upd-urg',
      UPDATES_JSON: JSON.stringify([{ runtimeVersion: 'fp-urg' }]),
      BUILD_ID: 'bld-99',
      BUILD_STATUS: 'success',
      APP_VERSION: '5.9.0',
      APP_BUILD_VERSION: '99',
      RUNTIME_VERSION: 'fp-new',
      UPDATE_CHANNEL: 'preview',
      UPDATE_NOTIFY_URGENT: 'true',
    });
    expect(payloads[0]).toMatchObject({ kind: 'ota', urgent: true });
    expect(payloads[1]).toMatchObject({ kind: 'native_build', urgent: true });

    const defaultPayloads = await buildNotifyRequestPayloads({
      UPDATE_ID: 'upd-norm',
      UPDATES_JSON: JSON.stringify([{ runtimeVersion: 'fp-norm' }]),
      UPDATE_CHANNEL: 'preview',
      UPDATE_NOTIFY_URGENT: 'false',
    });
    expect(defaultPayloads[0]).not.toHaveProperty('urgent');

    const deferredFetch = vi.fn<typeof fetch>(async () => {
      return new Response(
        JSON.stringify({
          deferred: true,
          duplicate: false,
          status: 'pending',
          scheduledFor: WINDOW_OPEN_PST,
          targeted: 0,
          sent: 0,
          failed: 0,
        }),
        { status: 202 },
      );
    });

    const deferredRes = await notifyMain(
      {
        MOBILE_UPDATE_NOTIFY_SECRET: 'sec-1',
        UPDATE_ID: 'upd-def',
        UPDATES_JSON: JSON.stringify([{ runtimeVersion: 'fp-def' }]),
        UPDATE_CHANNEL: 'preview',
      },
      deferredFetch,
    );
    expect(deferredRes.skipped).toBe(false);
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('Deferred ota notification until 2026-12-26T17:00:00.000Z.'),
    );

    const dupFetch = vi.fn<typeof fetch>(async () => {
      return new Response(JSON.stringify({ deferred: true, duplicate: true, status: 'pending' }), {
        status: 200,
      });
    });
    await notifyMain(
      {
        MOBILE_UPDATE_NOTIFY_SECRET: 'sec-1',
        UPDATE_ID: 'upd-def',
        UPDATES_JSON: JSON.stringify([{ runtimeVersion: 'fp-def' }]),
        UPDATE_CHANNEL: 'preview',
      },
      dupFetch,
    );
    expect(logSpy).toHaveBeenCalledWith('Skipped duplicate ota notification (status=pending).');
  });
});
