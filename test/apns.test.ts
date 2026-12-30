import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { env } from 'cloudflare:test';
import {
  APNS_PRODUCTION_HOST,
  APNS_SANDBOX_HOST,
  getApnsProviderJwt,
  hasApnsConfig,
  isInvalidApnsTokenResponse,
  resetApnsJwtCache,
  resolveApnsEnvironment,
  resolveApnsHost,
  sendApnsPushNotification,
  sendApnsSilentDataPush,
} from '../backend/services/apns.server';
import {
  dispatchSilentSyncPush,
  hasSilentSyncPushConfig,
} from '../backend/services/sync-push.server';
import { action as updateNotifyAction } from '../backend/api/v1/mobile.update-notify';
import { NotifyMobileUpdateSchema } from '../shared';
import * as v from 'valibot';

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const padded = input
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function generateTestEs256KeyPair() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ]);
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  const b64 = arrayBufferToBase64(pkcs8);
  const lines = b64.match(/.{1,64}/g)?.join('\n') ?? b64;
  const privateKeyPem = `-----BEGIN PRIVATE KEY-----\n${lines}\n-----END PRIVATE KEY-----`;
  return { privateKeyPem, publicKey: pair.publicKey };
}

describe('APNs direct HTTP/2 push service', () => {
  let privateKeyPem: string;
  let publicKey: CryptoKey;

  beforeEach(async () => {
    resetApnsJwtCache();
    const pair = await generateTestEs256KeyPair();
    privateKeyPem = pair.privateKeyPem;
    publicKey = pair.publicKey;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetApnsJwtCache();
  });

  const makeApnsEnv = (overrides: Record<string, unknown> = {}) => ({
    APNS_KEY_ID: 'KEY1234567',
    APNS_TEAM_ID: 'TEAM123456',
    APNS_PRIVATE_KEY: privateKeyPem,
    APNS_BUNDLE_ID: 'io.christran.synx',
    ...overrides,
  });

  it('detects configuration completeness accurately', () => {
    expect(hasApnsConfig(null)).toBe(false);
    expect(hasApnsConfig({})).toBe(false);
    expect(hasApnsConfig({ APNS_KEY_ID: 'k', APNS_TEAM_ID: 't' })).toBe(false);
    expect(hasApnsConfig(makeApnsEnv())).toBe(true);
    expect(hasSilentSyncPushConfig(makeApnsEnv())).toBe(true);
  });

  it('routes development to sandbox and production/default to production unless APNS_USE_SANDBOX=true', () => {
    expect(resolveApnsEnvironment({}, { channel: 'development' })).toBe('sandbox');
    expect(resolveApnsHost({}, { channel: 'development' })).toBe(APNS_SANDBOX_HOST);
    expect(resolveApnsEnvironment({}, { channel: 'production' })).toBe('production');
    expect(resolveApnsHost({}, { channel: 'production' })).toBe(APNS_PRODUCTION_HOST);
    expect(resolveApnsEnvironment({ APNS_USE_SANDBOX: 'true' }, { channel: 'production' })).toBe(
      'production',
    );
    expect(resolveApnsEnvironment({ APNS_USE_SANDBOX: 'true' }, { channel: 'preview' })).toBe(
      'sandbox',
    );
    expect(resolveApnsEnvironment({ APNS_USE_SANDBOX: 'true' })).toBe('sandbox');
    expect(resolveApnsEnvironment({}, { channel: 'preview' })).toBe('production');
    expect(resolveApnsEnvironment({}, { environment: 'sandbox' })).toBe('sandbox');
  });

  it('signs a valid ES256 provider JWT without exp and caches it within TTL', async () => {
    const apnsEnv = makeApnsEnv();
    const t0 = 1_700_000_000_000;
    const jwt1 = await getApnsProviderJwt(apnsEnv, t0);
    const jwt2 = await getApnsProviderJwt(apnsEnv, t0 + 10 * 60 * 1000);
    const jwt3 = await getApnsProviderJwt(apnsEnv, t0 + 51 * 60 * 1000);

    expect(jwt1).toBeTruthy();
    expect(jwt2).toBe(jwt1);
    expect(jwt3).not.toBe(jwt1);

    const parts = jwt1!.split('.');
    expect(parts).toHaveLength(3);
    const header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0])));
    const claims = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[1])));
    expect(header).toEqual({ alg: 'ES256', kid: 'KEY1234567' });
    expect(claims).toEqual({ iss: 'TEAM123456', iat: Math.floor(t0 / 1000) });
    expect(claims).not.toHaveProperty('exp');

    const verified = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      base64UrlToBytes(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
    expect(verified).toBe(true);
  });

  it('dispatches alert notifications with expected APNs headers and preserves aps against custom data', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    const ok = await sendApnsPushNotification(
      'abcdef1234567890',
      {
        title: 'Errands',
        body: 'Buy milk',
        categoryId: 'task_reminder',
        data: { todoId: 't1', listId: 'l1', tag: 'reminder-'.repeat(12), aps: 'bad' },
      },
      makeApnsEnv({ APNS_PRIVATE_KEY: privateKeyPem.replace(/\n/g, '\\n') }),
      { channel: 'development', threadId: 'list-l1' },
    );

    expect(ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe(`${APNS_SANDBOX_HOST}/3/device/abcdef1234567890`);
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toMatch(/^bearer /);
    expect(headers.get('apns-topic')).toBe('io.christran.synx');
    expect(headers.get('apns-push-type')).toBe('alert');
    expect(headers.get('apns-priority')).toBe('10');
    expect(
      new TextEncoder().encode(headers.get('apns-collapse-id') ?? '').byteLength,
    ).toBeLessThanOrEqual(64);

    const parsed = JSON.parse(typeof init?.body === 'string' ? init.body : '');
    expect(parsed.aps).toEqual({
      alert: { title: 'Errands', body: 'Buy milk' },
      sound: 'default',
      category: 'task_reminder',
      'thread-id': 'list-l1',
    });
    expect(parsed.todoId).toBe('t1');
    expect(parsed.listId).toBe('l1');
  });

  it('dispatches silent background pushes with content-available: 1 and apns-priority: 5', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    const ok = await sendApnsSilentDataPush(
      'ios-tok-1',
      {
        data: { type: 'sync_list', listId: 'l1', revision: '4', accountUserId: 'u1' },
        collapseId: 'sync-l1',
      },
      makeApnsEnv(),
      { channel: 'production' },
    );

    expect(ok).toBe(true);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe(`${APNS_PRODUCTION_HOST}/3/device/ios-tok-1`);
    const headers = new Headers(init?.headers);
    expect(headers.get('apns-push-type')).toBe('background');
    expect(headers.get('apns-priority')).toBe('5');
    expect(headers.get('apns-collapse-id')).toBe('sync-l1');
    expect(JSON.parse(typeof init?.body === 'string' ? init.body : '')).toEqual({
      aps: { 'content-available': 1 },
      type: 'sync_list',
      listId: 'l1',
      revision: '4',
      accountUserId: 'u1',
    });
  });

  it('retries once after ExpiredProviderToken and refreshes the cached JWT', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ reason: 'ExpiredProviderToken' }), { status: 403 }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }));

    const ok = await sendApnsSilentDataPush(
      'ios-tok-retry',
      { data: { type: 'sync_list', listId: 'l1' } },
      makeApnsEnv(),
    );
    expect(ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('removes permanently rejected device tokens from D1 and keeps tokens on transient failures', async () => {
    expect(isInvalidApnsTokenResponse(410, '{"reason":"Unregistered"}')).toBe(true);
    expect(isInvalidApnsTokenResponse(400, '{"reason":"BadDeviceToken"}')).toBe(true);
    expect(isInvalidApnsTokenResponse(400, '{"reason":"DeviceTokenNotForTopic"}')).toBe(true);
    expect(isInvalidApnsTokenResponse(400, '{"reason":"BadTopic"}')).toBe(false);
    expect(isInvalidApnsTokenResponse(403, '{"reason":"ExpiredProviderToken"}')).toBe(false);
    expect(isInvalidApnsTokenResponse(429, '{"reason":"TooManyRequests"}')).toBe(false);
    expect(isInvalidApnsTokenResponse(500, '{"reason":"InternalServerError"}')).toBe(false);

    const db = env.DB;
    await db.prepare("DELETE FROM device_tokens WHERE token IN ('ios-dead', 'ios-keep')").run();
    await db.batch([
      db
        .prepare(
          "INSERT INTO device_tokens (id, user_id, token, platform, updated_at) VALUES (?, ?, ?, 'ios', ?)",
        )
        .bind('dt-ios-dead', 'u-apns', 'ios-dead', Date.now()),
      db
        .prepare(
          "INSERT INTO device_tokens (id, user_id, token, platform, updated_at) VALUES (?, ?, ?, 'ios', ?)",
        )
        .bind('dt-ios-keep', 'u-apns', 'ios-keep', Date.now()),
    ]);

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('{"reason":"Unregistered"}', { status: 410 }))
      .mockResolvedValueOnce(new Response('{"reason":"TooManyRequests"}', { status: 429 }));

    expect(
      await sendApnsSilentDataPush(
        'ios-dead',
        { data: { type: 'sync_list' } },
        makeApnsEnv({ DB: db }),
      ),
    ).toBe(false);
    expect(
      await sendApnsSilentDataPush(
        'ios-keep',
        { data: { type: 'sync_list' } },
        makeApnsEnv({ DB: db }),
      ),
    ).toBe(false);

    const { results } = await db
      .prepare("SELECT token FROM device_tokens WHERE token IN ('ios-dead', 'ios-keep')")
      .all<{ token: string }>();
    expect((results || []).map((r) => r.token)).toEqual(['ios-keep']);
  });

  it('routes dispatchSilentSyncPush to iOS APNs tokens without requiring FCM credentials', async () => {
    const db = env.DB;
    await db.prepare("DELETE FROM device_tokens WHERE user_id = 'u-apns-sync'").run();
    await db.batch([
      db
        .prepare(
          "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, channel, app_version) VALUES (?, 'u-apns-sync', ?, 'ios', ?, 'dev-other', 'development', '5.9.0')",
        )
        .bind('dt-apns-sync-1', 'ios-sync-other', Date.now()),
      db
        .prepare(
          "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, channel, app_version) VALUES (?, 'u-apns-sync', ?, 'ios', ?, 'dev-actor', 'production', '5.9.0')",
        )
        .bind('dt-apns-sync-2', 'ios-sync-actor', Date.now()),
      db
        .prepare(
          "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, channel, app_version) VALUES (?, 'u-apns-sync', ?, 'android', ?, 'dev-and', 'production', '5.9.0')",
        )
        .bind('dt-apns-sync-3', 'and-sync-ignored', Date.now()),
    ]);

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    const res = await dispatchSilentSyncPush(
      { DB: db, ...makeApnsEnv() },
      {
        listId: 'list-apns-1',
        revision: 7,
        recipientUserIds: ['u-apns-sync'],
        actorDeviceId: 'dev-actor',
        urgency: 'high',
      },
    );

    expect(res.dispatchedCount).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe(`${APNS_SANDBOX_HOST}/3/device/ios-sync-other`);
  });

  it('validates platform-specific update download URLs and routes iOS update-notify through APNs', async () => {
    expect(
      v.safeParse(NotifyMobileUpdateSchema, {
        kind: 'native_build',
        platform: 'ios',
        channel: 'production',
        buildVersion: 100,
        downloadUrl: 'https://apps.apple.com/app/id1234567890',
      }).success,
    ).toBe(true);
    expect(
      v.safeParse(NotifyMobileUpdateSchema, {
        kind: 'native_build',
        platform: 'ios',
        channel: 'preview',
        buildVersion: 100,
        downloadUrl: 'https://synx.christran.io/download/android',
      }).success,
    ).toBe(false);

    const db = env.DB;
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 26, 20, 0, 0));
    await db.prepare("DELETE FROM device_tokens WHERE user_id = 'u-apns-upd'").run();
    await db.prepare('DELETE FROM scheduled_update_notifications').run();
    await db
      .prepare(
        "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, channel, build_version) VALUES ('dt-apns-upd', 'u-apns-upd', 'ios-upd-tok', 'ios', ?, 'production', 50)",
      )
      .bind(Date.now())
      .run();

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    const { cloudflareContext } = await import('../backend/services/context.server');
    const mockContext = {
      get: (key: unknown) =>
        key === cloudflareContext
          ? {
              env: {
                DB: db,
                MOBILE_UPDATE_NOTIFY_SECRET: 'test-secret',
                ...makeApnsEnv(),
              },
            }
          : undefined,
    };

    const req = new Request('https://synx.christran.io/api/v1/mobile/update-notify', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-secret',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'native_build',
        platform: 'ios',
        channel: 'production',
        buildVersion: 60,
        appVersion: '5.9.0',
        downloadUrl: 'https://apps.apple.com/app/id1234567890',
      }),
    });

    const resp = await updateNotifyAction({
      request: req,
      params: {},
      context: mockContext,
    });
    expect(resp.status).toBe(200);
    expect(await resp.json()).toEqual({ targeted: 1, sent: 1, failed: 0 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe(`${APNS_PRODUCTION_HOST}/3/device/ios-upd-tok`);
  });
});
