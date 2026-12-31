import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createExecutionContext, env } from 'cloudflare:test';
import { RouterContextProvider } from 'react-router';
import { action as devicesAction } from '../backend/api/v1/devices';
import {
  action as updateNotifyAction,
  toUpdateNotifyEnv,
} from '../backend/api/v1/mobile.update-notify';
import { handleApiRequest } from '../backend/api/router';
import { cloudflareContext } from '../backend/services/context.server';
import { shouldResolveApiAuth } from '../backend/services/auth-context.server';
import { mintLocalTestToken } from '../backend/services/auth.server';
import {
  APP_UPDATE_NOTIFICATION_CHANNEL,
  APP_UPDATE_NOTIFICATION_KIND_NATIVE,
  APP_UPDATE_NOTIFICATION_KIND_OTA,
  extractMobileUpdateNotificationTap,
  extractNotificationTapTarget,
  UPDATE_DOWNLOAD_ALLOWED_HOSTS,
  isAllowedUpdateDownloadHost,
  isAllowedUpdateDownloadUrl,
  shouldShowPendingOtaToast,
  shouldShowSettingsUpdateBadge,
} from '../shared';
import {
  main as notifyMain,
  buildNotifyRequestPayload,
  buildNotifyRequestPayloads,
} from '../mobile/scripts/notify-mobile-update.js';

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

function toUrlStr(url: RequestInfo | URL): string {
  return typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
}

function parseJsonBody(body: BodyInit | null | undefined): any {
  return JSON.parse(typeof body === 'string' ? body : '{}');
}

function makeCfCtx(envOverrides: Record<string, unknown> = {}) {
  return {
    cloudflare: {
      env: { ...env, ...envOverrides },
      ctx: createExecutionContext(),
    },
  };
}

function createProvider(envOverrides: Record<string, unknown> = {}): RouterContextProvider {
  const provider = new RouterContextProvider();
  provider.set(cloudflareContext, {
    env: { ...env, ...envOverrides },
    ctx: createExecutionContext(),
  });
  return provider;
}

async function postNotify(
  body: unknown,
  envOverrides: Record<string, unknown> = {},
): Promise<Response> {
  return await updateNotifyAction({
    request: new Request('https://synx.christran.io/api/v1/mobile/update-notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-123' },
      body: JSON.stringify(body),
    }),
    context: makeCfCtx({ MOBILE_UPDATE_NOTIFY_SECRET: 'secret-123', ...envOverrides }),
    params: {},
  });
}

describe('OTA and native build push notifications', () => {
  beforeEach(async () => {
    // Keep existing update-notify tests deterministic inside the 09:00-18:00 America/Los_Angeles window.
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 26, 20, 0, 0));
    await env.DB.exec('DELETE FROM device_tokens');
    await env.DB.exec('DELETE FROM scheduled_update_notifications');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await env.DB.exec('DELETE FROM device_tokens');
    await env.DB.exec('DELETE FROM scheduled_update_notifications');
  });

  it('classifies /api/v1/mobile/update-notify as handling its own bearer secret', () => {
    expect(shouldResolveApiAuth('/api/v1/mobile/update-notify')).toBe(false);
  });

  it('persists device channel, runtimeVersion, appVersion, and buildVersion via POST /api/v1/devices', async () => {
    const localEnv = { ...env, ALLOW_DEV_TEST_AUTH: 'true' };
    const bearer = mintLocalTestToken({ userId: 'user-1', email: 'user1@e2e.local' });

    // 1. Metadata extracted from X-sYnX-* headers automatically sent by apiClient
    const headerReq = new Request('http://127.0.0.1:8787/api/v1/devices', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearer}`,
        'X-sYnX-Channel': 'Preview',
        'X-sYnX-Runtime-Version': 'fp-abc',
        'X-sYnX-Client-Version': '4.2.0',
        'X-App-Build': '31',
      },
      body: JSON.stringify({ token: 'tok-headers', platform: 'android' }),
    });
    const res1 = await devicesAction({
      request: headerReq,
      context: { cloudflare: { env: localEnv, ctx: createExecutionContext() } },
      params: {},
    });
    expect(res1.status).toBe(201);

    const row1 = await env.DB.prepare(
      'SELECT channel, runtime_version, app_version, build_version FROM device_tokens WHERE token = ?',
    )
      .bind('tok-headers')
      .first<{
        channel: string | null;
        runtime_version: string | null;
        app_version: string | null;
        build_version: number | null;
      }>();
    expect(row1).toEqual({
      channel: 'preview',
      runtime_version: 'fp-abc',
      app_version: '4.2.0',
      build_version: 31,
    });

    // 2. Explicit JSON fields override headers and preserve existing metadata when omitted later
    const bodyReq = new Request('http://127.0.0.1:8787/api/v1/devices', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify({
        token: 'tok-headers',
        platform: 'android',
        channel: 'production',
        runtimeVersion: 'fp-prod',
        appVersion: '4.2.1',
        buildVersion: 33,
      }),
    });
    expect(
      (
        await devicesAction({
          request: bodyReq,
          context: { cloudflare: { env: localEnv, ctx: createExecutionContext() } },
          params: {},
        })
      ).status,
    ).toBe(201);

    const row2 = await env.DB.prepare(
      'SELECT channel, runtime_version, app_version, build_version FROM device_tokens WHERE token = ?',
    )
      .bind('tok-headers')
      .first();
    expect(row2).toEqual({
      channel: 'production',
      runtime_version: 'fp-prod',
      app_version: '4.2.1',
      build_version: 33,
    });
  });

  it('enforces MOBILE_UPDATE_NOTIFY_SECRET and payload validation on POST /api/v1/mobile/update-notify', async () => {
    const noSecretRes = await handleApiRequest(
      new Request('https://synx.christran.io/api/v1/mobile/update-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret' },
        body: JSON.stringify({ kind: 'ota', channel: 'preview', runtimeVersion: 'fp-1' }),
      }),
      createProvider(),
    );
    expect(noSecretRes?.status).toBe(503);

    const badAuthRes = await updateNotifyAction({
      request: new Request('https://synx.christran.io/api/v1/mobile/update-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong' },
        body: JSON.stringify({ kind: 'ota', channel: 'preview', runtimeVersion: 'fp-1' }),
      }),
      context: makeCfCtx({ MOBILE_UPDATE_NOTIFY_SECRET: 'top-secret' }),
      params: {},
    });
    expect(badAuthRes.status).toBe(401);

    const missingRuntimeRes = await updateNotifyAction({
      request: new Request('https://synx.christran.io/api/v1/mobile/update-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer top-secret' },
        body: JSON.stringify({ kind: 'ota', channel: 'preview' }),
      }),
      context: makeCfCtx({ MOBILE_UPDATE_NOTIFY_SECRET: 'top-secret' }),
      params: {},
    });
    expect(missingRuntimeRes.status).toBe(400);

    const wrongMethodRes = await updateNotifyAction({
      request: new Request('https://synx.christran.io/api/v1/mobile/update-notify', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer top-secret' },
        body: JSON.stringify({ kind: 'ota', channel: 'preview', runtimeVersion: 'fp-1' }),
      }),
      context: makeCfCtx({ MOBILE_UPDATE_NOTIFY_SECRET: 'top-secret' }),
      params: {},
    });
    expect(wrongMethodRes.status).toBe(405);

    const badUrlRes = await updateNotifyAction({
      request: new Request('https://synx.christran.io/api/v1/mobile/update-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer top-secret' },
        body: JSON.stringify({
          kind: 'native_build',
          channel: 'preview',
          buildVersion: 32,
          downloadUrl: 'intent://malicious.example/#Intent;end',
        }),
      }),
      context: makeCfCtx({ MOBILE_UPDATE_NOTIFY_SECRET: 'top-secret' }),
      params: {},
    });
    expect(badUrlRes.status).toBe(400);
  });

  it('sends deduplicated OTA pushes only to devices matching channel and runtimeVersion', async () => {
    const serviceAccountJson = await makeTempServiceAccountJson();
    const sentPayloads: any[] = [];

    const insert =
      'INSERT INTO device_tokens (id, user_id, token, platform, updated_at, channel, runtime_version, app_version, build_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)';
    // Multi-account device sharing one token on preview/fp-match -> sent once
    await env.DB.prepare(insert)
      .bind('d1', 'u1', 'tok-match', 'android', 100, 'preview', 'fp-match', '4.2.0', 31)
      .run();
    await env.DB.prepare(insert)
      .bind('d2', 'u2', 'tok-match', 'android', 100, 'preview', 'fp-match', '4.2.0', 31)
      .run();
    // Different runtime / different channel / untagged / iOS -> excluded
    await env.DB.prepare(insert)
      .bind('d3', 'u3', 'tok-old-fp', 'android', 100, 'preview', 'fp-old', '4.1.0', 30)
      .run();
    await env.DB.prepare(insert)
      .bind('d4', 'u4', 'tok-prod', 'android', 100, 'production', 'fp-match', '4.2.0', 31)
      .run();
    await env.DB.prepare(insert)
      .bind('d5', 'u5', 'tok-null', 'android', 100, null, null, null, null)
      .run();
    await env.DB.prepare(insert)
      .bind('d6', 'u6', 'tok-ios', 'ios', 100, 'preview', 'fp-match', '4.2.0', 31)
      .run();

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const target = new URL(toUrlStr(url));
      if (target.hostname === 'oauth2.googleapis.com') {
        return new Response(JSON.stringify({ access_token: 'ya29.test' }), { status: 200 });
      }
      if (target.hostname === 'fcm.googleapis.com') {
        sentPayloads.push(parseJsonBody(init?.body));
        return new Response(JSON.stringify({ name: 'msg/1' }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${target.toString()}`);
    });

    const res = await updateNotifyAction({
      request: new Request('https://synx.christran.io/api/v1/mobile/update-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-123' },
        body: JSON.stringify({
          kind: 'ota',
          platform: 'android',
          channel: 'preview',
          runtimeVersion: 'fp-match',
          updateId: 'upd-grp-99',
        }),
      }),
      context: makeCfCtx({
        MOBILE_UPDATE_NOTIFY_SECRET: 'secret-123',
        FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccountJson,
      }),
      params: {},
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ targeted: 1, sent: 1, failed: 0 });
    expect(sentPayloads).toHaveLength(1);
    expect(sentPayloads[0]).toEqual({
      message: {
        token: 'tok-match',
        notification: {
          title: 'sYnX preview update ready',
          body: 'Open sYnX to download and apply the latest update.',
        },
        data: {
          kind: APP_UPDATE_NOTIFICATION_KIND_OTA,
          channel: 'preview',
          runtimeVersion: 'fp-match',
          updateId: 'upd-grp-99',
        },
        android: {
          priority: 'high',
          notification: {
            sound: 'default',
            channel_id: APP_UPDATE_NOTIFICATION_CHANNEL,
          },
        },
      },
    });
    fetchSpy.mockRestore();
  });

  it('sends native_build pushes only to preview devices with an older or unknown buildVersion', async () => {
    const serviceAccountJson = await makeTempServiceAccountJson();
    const sentTokens: string[] = [];
    const sentPayloads: any[] = [];

    const insert =
      'INSERT INTO device_tokens (id, user_id, token, platform, updated_at, channel, runtime_version, app_version, build_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)';
    // Older buildVersion -> targeted
    await env.DB.prepare(insert)
      .bind('d1', 'u1', 'tok-older-build', 'android', 100, 'preview', 'fp-new', '4.1.0', 30)
      .run();
    // Unknown build number with a mismatched runtimeVersion -> targeted
    await env.DB.prepare(insert)
      .bind('d2', 'u2', 'tok-unknown-build-rt', 'android', 100, 'preview', 'fp-old', '4.2.0', null)
      .run();
    // Already up-to-date -> NOT targeted
    await env.DB.prepare(insert)
      .bind('d3', 'u3', 'tok-current', 'android', 100, 'preview', 'fp-new', '4.2.0', 32)
      .run();
    // Production -> NOT targeted
    await env.DB.prepare(insert)
      .bind('d4', 'u4', 'tok-prod', 'android', 100, 'production', 'fp-old', '4.0.0', 29)
      .run();

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const target = new URL(toUrlStr(url));
      if (target.hostname === 'oauth2.googleapis.com') {
        return new Response(JSON.stringify({ access_token: 'ya29.test' }), { status: 200 });
      }
      if (target.hostname === 'fcm.googleapis.com') {
        const parsed = parseJsonBody(init?.body);
        sentTokens.push(parsed.message.token);
        sentPayloads.push(parsed);
        return new Response(JSON.stringify({ name: 'msg/2' }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${target.toString()}`);
    });

    const res = await updateNotifyAction({
      request: new Request('https://synx.christran.io/api/v1/mobile/update-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-123' },
        body: JSON.stringify({
          kind: 'native_build',
          platform: 'android',
          channel: 'preview',
          runtimeVersion: 'fp-new',
          appVersion: '4.2.0',
          buildVersion: 32,
          downloadUrl: 'https://apk.christran.io/synx/synx-4.2.0-bld32.apk',
        }),
      }),
      context: makeCfCtx({
        MOBILE_UPDATE_NOTIFY_SECRET: 'secret-123',
        FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccountJson,
      }),
      params: {},
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ targeted: 2, sent: 2, failed: 0 });
    expect(sentTokens.sort()).toEqual(['tok-older-build', 'tok-unknown-build-rt']);
    expect(sentPayloads[0].message.data).toEqual({
      kind: APP_UPDATE_NOTIFICATION_KIND_NATIVE,
      channel: 'preview',
      downloadUrl: 'https://apk.christran.io/synx/synx-4.2.0-bld32.apk',
      runtimeVersion: 'fp-new',
      appVersion: '4.2.0',
      buildVersion: '32',
    });
    fetchSpy.mockRestore();
  });

  it('never sends native_build pushes to devices with an equal or newer buildVersion, even on a different runtime', async () => {
    const insert =
      'INSERT INTO device_tokens (id, user_id, token, platform, updated_at, channel, runtime_version, app_version, build_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)';
    await env.DB.prepare(insert)
      .bind('e1', 'u1', 'tok-equal-other-rt', 'android', 100, 'preview', 'fp-other', '4.2.0', 40)
      .run();
    await env.DB.prepare(insert)
      .bind('e2', 'u2', 'tok-newer-other-rt', 'android', 100, 'preview', 'fp-other', '4.3.0', 41)
      .run();
    await env.DB.prepare(insert)
      .bind('e3', 'u3', 'tok-equal-same-rt', 'android', 100, 'preview', 'fp-new', '4.2.0', 40)
      .run();
    await env.DB.prepare(insert)
      .bind('e4', 'u4', 'tok-older-same-rt', 'android', 100, 'preview', 'fp-new', '4.1.0', 39)
      .run();
    await env.DB.prepare(insert)
      .bind('e5', 'u5', 'tok-older-other-rt', 'android', 100, 'preview', 'fp-other', '4.1.0', 38)
      .run();

    const sentTokens: string[] = [];
    const serviceAccountJson = await makeTempServiceAccountJson();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const target = new URL(toUrlStr(url));
      if (target.hostname === 'oauth2.googleapis.com') {
        return new Response(JSON.stringify({ access_token: 'ya29.test' }), { status: 200 });
      }
      if (target.hostname === 'fcm.googleapis.com') {
        sentTokens.push(parseJsonBody(init?.body).message.token);
        return new Response(JSON.stringify({ name: 'msg/3' }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${target.toString()}`);
    });

    const res = await postNotify(
      {
        kind: 'native_build',
        platform: 'android',
        channel: 'preview',
        runtimeVersion: 'fp-new',
        buildVersion: 40,
        downloadUrl: 'https://apk.christran.io/synx/synx-4.2.0-bld40.apk',
      },
      { FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccountJson },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ targeted: 2, sent: 2, failed: 0 });
    expect(sentTokens.sort()).toEqual(['tok-older-other-rt', 'tok-older-same-rt']);
  });

  it('skips devices on excluded runtimes for native_build pushes so they only get the OTA push', async () => {
    const insert =
      'INSERT INTO device_tokens (id, user_id, token, platform, updated_at, channel, runtime_version, app_version, build_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)';
    // Older native build on the runtime that is also receiving an OTA -> OTA only
    await env.DB.prepare(insert)
      .bind('x1', 'u1', 'tok-ota-runtime', 'android', 100, 'preview', 'fp-ota', '4.1.0', 30)
      .run();
    // Older native build on a different runtime -> needs the new APK
    await env.DB.prepare(insert)
      .bind('x2', 'u2', 'tok-needs-apk', 'android', 100, 'preview', 'fp-legacy', '4.0.0', 29)
      .run();

    const sent: { token: string; kind: string }[] = [];
    const serviceAccountJson = await makeTempServiceAccountJson();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const target = new URL(toUrlStr(url));
      if (target.hostname === 'oauth2.googleapis.com') {
        return new Response(JSON.stringify({ access_token: 'ya29.test' }), { status: 200 });
      }
      if (target.hostname === 'fcm.googleapis.com') {
        const message = parseJsonBody(init?.body).message;
        sent.push({ token: message.token, kind: message.data.kind });
        return new Response(JSON.stringify({ name: 'msg/4' }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${target.toString()}`);
    });
    const fcmEnv = { FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccountJson };

    const nativeRes = await postNotify(
      {
        kind: 'native_build',
        platform: 'android',
        channel: 'preview',
        runtimeVersion: 'fp-new',
        buildVersion: 40,
        excludeRuntimeVersions: ['fp-ota'],
        downloadUrl: 'https://apk.christran.io/synx/synx-4.2.0-bld40.apk',
      },
      fcmEnv,
    );
    expect(await nativeRes.json()).toEqual({ targeted: 1, sent: 1, failed: 0 });

    const otaRes = await postNotify(
      {
        kind: 'ota',
        platform: 'android',
        channel: 'preview',
        runtimeVersion: 'fp-ota',
        updateId: 'upd-7',
      },
      fcmEnv,
    );
    expect(await otaRes.json()).toEqual({ targeted: 1, sent: 1, failed: 0 });

    expect(sent).toEqual([
      { token: 'tok-needs-apk', kind: APP_UPDATE_NOTIFICATION_KIND_NATIVE },
      { token: 'tok-ota-runtime', kind: APP_UPDATE_NOTIFICATION_KIND_OTA },
    ]);
  });

  it('restricts update downloadUrl to the central host allowlist', async () => {
    expect(UPDATE_DOWNLOAD_ALLOWED_HOSTS).toEqual(
      expect.arrayContaining(['synx.christran.io', 'apk.christran.io']),
    );
    for (const ok of [
      'https://synx.christran.io/download/android',
      'https://apk.christran.io/synx/synx-5.1.0-12345678.apk',
      'https://APK.christran.io/synx/synx-5.1.0-12345678.apk',
    ]) {
      expect(isAllowedUpdateDownloadUrl(ok), ok).toBe(true);
    }
    for (const bad of [
      'https://expo.dev/artifacts/eas/build.apk',
      'https://artifacts.expo.dev/build.apk',
      'http://apk.christran.io/synx/build.apk',
      'https://evil.example/build.apk',
      'https://apk.christran.io.evil.example/build.apk',
      'https://evilapk.christran.io/build.apk',
      'https://user:pw@apk.christran.io/build.apk',
      'https://apk.christran.io:8443/build.apk',
      'https://synx.christran.io.evil.example/download/android',
      'intent://apk.christran.io/#Intent;end',
      'javascript:alert(1)',
      '',
      null,
      undefined,
      42,
    ]) {
      expect(isAllowedUpdateDownloadUrl(bad), String(bad)).toBe(false);
    }
    // A wildcard entry matches subdomains only, never the bare apex.
    expect(isAllowedUpdateDownloadHost('expo.dev', ['*.expo.dev'])).toBe(false);
    expect(isAllowedUpdateDownloadHost('a.expo.dev', ['*.expo.dev'])).toBe(true);

    const nativeBody = {
      kind: 'native_build',
      platform: 'android',
      channel: 'preview',
      buildVersion: 40,
    };
    for (const downloadUrl of [
      'https://evil.example/build.apk',
      'https://expo.dev/artifacts/eas/build.apk',
      'https://apk.christran.io.evil.example/build.apk',
      'http://apk.christran.io/synx/build.apk',
    ]) {
      const rejected = await postNotify({ ...nativeBody, downloadUrl });
      expect(rejected.status, downloadUrl).toBe(400);
    }
    for (const downloadUrl of [
      'https://apk.christran.io/synx/synx-5.1.0-12345678.apk',
      'https://synx.christran.io/download/android',
    ]) {
      const accepted = await postNotify({ ...nativeBody, downloadUrl });
      expect(accepted.status, downloadUrl).toBe(200);
      expect(await accepted.json()).toEqual({ targeted: 0, sent: 0, failed: 0 });
    }
  });

  it('extracts update notification taps cleanly without triggering task tap navigation', () => {
    const otaTapEvent = {
      actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
      notification: {
        request: {
          identifier: 'n-ota-1',
          content: {
            data: {
              kind: APP_UPDATE_NOTIFICATION_KIND_OTA,
              channel: 'preview',
              runtimeVersion: 'fp-1',
              updateId: 'upd-1',
            },
          },
        },
      },
    };
    expect(extractMobileUpdateNotificationTap(otaTapEvent)).toEqual({
      kind: APP_UPDATE_NOTIFICATION_KIND_OTA,
      notificationId: 'n-ota-1',
      channel: 'preview',
      runtimeVersion: 'fp-1',
      updateId: 'upd-1',
    });
    expect(extractNotificationTapTarget(otaTapEvent)).toBeNull();

    const nativeTapEvent = {
      actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
      notification: {
        request: {
          identifier: 'n-native-1',
          content: {
            dataString: JSON.stringify({
              kind: APP_UPDATE_NOTIFICATION_KIND_NATIVE,
              channel: 'preview',
              downloadUrl: 'https://expo.dev/artifacts/eas/build.apk',
            }),
          },
        },
      },
    };
    expect(extractMobileUpdateNotificationTap(nativeTapEvent)).toEqual({
      kind: APP_UPDATE_NOTIFICATION_KIND_NATIVE,
      notificationId: 'n-native-1',
      channel: 'preview',
      downloadUrl: 'https://expo.dev/artifacts/eas/build.apk',
    });
    expect(extractNotificationTapTarget(nativeTapEvent)).toBeNull();
  });

  it('evaluates shouldShowSettingsUpdateBadge and shouldShowPendingOtaToast helpers', () => {
    expect(
      shouldShowSettingsUpdateBadge({ isUpdatePending: false, isNativeUpdateRequired: false }),
    ).toBe(false);
    expect(
      shouldShowSettingsUpdateBadge({ isUpdatePending: true, isNativeUpdateRequired: false }),
    ).toBe(true);
    expect(
      shouldShowSettingsUpdateBadge({ isUpdatePending: false, isNativeUpdateRequired: true }),
    ).toBe(true);

    expect(
      shouldShowPendingOtaToast({
        isUpdatePending: true,
        pendingUpdateId: 'upd-1',
        skippedUpdateId: null,
      }),
    ).toBe(true);
    expect(
      shouldShowPendingOtaToast({
        isUpdatePending: true,
        pendingUpdateId: 'upd-1',
        skippedUpdateId: 'upd-1',
      }),
    ).toBe(false);
    expect(
      shouldShowPendingOtaToast({
        isUpdatePending: true,
        pendingUpdateId: 'upd-2',
        skippedUpdateId: 'upd-1',
      }),
    ).toBe(true);
    expect(
      shouldShowPendingOtaToast({
        isUpdatePending: true,
        pendingUpdateId: 'upd-2',
        skippedUpdateId: null,
        isNativeBlocking: true,
      }),
    ).toBe(false);
  });

  it('notifies for both an OTA update and a new APK published in the same run, without notifying one device twice', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const runEnv = {
      MOBILE_UPDATE_NOTIFY_SECRET: 'sec-2',
      BUILD_ID: 'bld-50',
      BUILD_STATUS: 'success',
      APP_VERSION: '4.2.0',
      APP_BUILD_VERSION: '50',
      RUNTIME_VERSION: 'fp-new',
      UPDATE_ID: 'upd-50',
      UPDATES_JSON: JSON.stringify([{ runtimeVersion: 'fp-ota' }]),
      UPDATE_CHANNEL: 'preview',
    };

    const expectedOta = {
      kind: 'ota',
      platform: 'android',
      channel: 'preview',
      runtimeVersion: 'fp-ota',
      updateId: 'upd-50',
    };
    const expectedNative = {
      kind: 'native_build',
      platform: 'android',
      channel: 'preview',
      runtimeVersion: 'fp-new',
      appVersion: '4.2.0',
      buildVersion: 50,
      excludeRuntimeVersions: ['fp-ota'],
      downloadUrl: 'https://apk.christran.io/synx/synx-4.2.0-bld-50.apk',
    };
    expect(await buildNotifyRequestPayloads(runEnv)).toEqual([expectedOta, expectedNative]);
    // The single-payload helper still reports the OTA payload first.
    expect(await buildNotifyRequestPayload(runEnv)).toEqual(expectedOta);
    // An OTA run without a runtime and a successful APK still notifies for the APK.
    expect(
      await buildNotifyRequestPayloads({ ...runEnv, UPDATES_JSON: '', RUNTIME_VERSION: 'fp-new' }),
    ).toEqual([
      { ...expectedOta, runtimeVersion: 'fp-new' },
      { ...expectedNative, excludeRuntimeVersions: ['fp-new'] },
    ]);

    const posted: any[] = [];
    const fetchMock = async (_input: RequestInfo | URL, init?: RequestInit) => {
      posted.push(parseJsonBody(init?.body));
      return new Response(JSON.stringify({ targeted: 1, sent: 1, failed: 0 }), { status: 200 });
    };
    const result = await notifyMain(runEnv, fetchMock);
    expect(result.skipped).toBe(false);
    expect(posted).toEqual([expectedOta, expectedNative]);
    expect(result.payloads).toEqual([expectedOta, expectedNative]);

    // One failing notification must not stop the other from being sent.
    const failingOta = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = parseJsonBody(init?.body);
      return body.kind === 'ota'
        ? new Response('boom', { status: 500 })
        : new Response(JSON.stringify({ targeted: 1, sent: 1, failed: 0 }), { status: 200 });
    });
    await expect(notifyMain(runEnv, failingOta)).rejects.toThrow(/HTTP 500/);
    expect(failingOta).toHaveBeenCalledTimes(2);
  });

  it('retries a rejected native_build notification with the default download link', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bodies: any[] = [];
    const fetchMock = async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = parseJsonBody(init?.body);
      bodies.push(body);
      if (new URL(body.downloadUrl).hostname !== 'synx.christran.io') {
        return new Response('downloadUrl must be an https:// URL on an allowed download host', {
          status: 400,
        });
      }
      return new Response(JSON.stringify({ targeted: 3, sent: 3, failed: 0 }), { status: 200 });
    };

    const res = await notifyMain(
      {
        MOBILE_UPDATE_NOTIFY_SECRET: 'sec-3',
        BUILD_ID: 'bld-60',
        BUILD_STATUS: 'success',
        BUILD_ARTIFACT_URL: 'https://cdn.other.example/app.apk',
        APP_VERSION: '4.2.0',
        APP_BUILD_VERSION: '60',
        RUNTIME_VERSION: 'fp-new',
        UPDATE_CHANNEL: 'preview',
      },
      fetchMock,
    );
    expect(bodies.map((b) => b.downloadUrl)).toEqual([
      'https://cdn.other.example/app.apk',
      'https://synx.christran.io/download/android',
    ]);
    expect(res.payload.downloadUrl).toBe('https://synx.christran.io/download/android');
    expect(res.result).toEqual({ targeted: 3, sent: 3, failed: 0 });
  });

  it('fills in metadata for legacy device tokens the next time the app registers, from request headers alone', async () => {
    const localEnv = { ...env, ALLOW_DEV_TEST_AUTH: 'true' };
    const bearer = mintLocalTestToken({ userId: 'legacy-user', email: 'legacy@e2e.local' });
    await env.DB.prepare(
      'INSERT INTO device_tokens (id, user_id, token, platform, updated_at) VALUES (?, ?, ?, ?, ?)',
    )
      .bind('legacy-1', 'legacy-user', 'tok-legacy', 'android', 100)
      .run();

    const register = async (headers: Record<string, string>) =>
      await devicesAction({
        request: new Request('http://127.0.0.1:8787/api/v1/devices', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bearer}`,
            ...headers,
          },
          body: JSON.stringify({ token: 'tok-legacy', platform: 'android' }),
        }),
        context: { cloudflare: { env: localEnv, ctx: createExecutionContext() } },
        params: {},
      });
    const readRow = () =>
      env.DB.prepare(
        'SELECT channel, runtime_version, app_version, build_version FROM device_tokens WHERE token = ?',
      )
        .bind('tok-legacy')
        .first();

    // Before re-registering, a legacy token has no metadata and is deliberately not targeted.
    const beforeRes = await postNotify({
      kind: 'ota',
      platform: 'android',
      channel: 'preview',
      runtimeVersion: 'fp-legacy',
    });
    expect(await beforeRes.json()).toEqual({ targeted: 0, sent: 0, failed: 0 });

    // The headers an already-installed app sends on every API call are enough to fill the row in.
    expect(
      (
        await register({
          'X-sYnX-Channel': 'Preview',
          'X-sYnX-Runtime-Version': 'fp-legacy',
          'X-sYnX-Client-Version': '4.1.0',
          'X-App-Build': '35',
        })
      ).status,
    ).toBe(201);
    expect(await readRow()).toEqual({
      channel: 'preview',
      runtime_version: 'fp-legacy',
      app_version: '4.1.0',
      build_version: 35,
    });

    // A later registration with no metadata, or with oversized values, never wipes or corrupts it.
    expect((await register({})).status).toBe(201);
    expect(
      (
        await register({
          'X-sYnX-Channel': 'x'.repeat(65),
          'X-sYnX-Runtime-Version': 'y'.repeat(129),
        })
      ).status,
    ).toBe(201);
    expect(await readRow()).toEqual({
      channel: 'preview',
      runtime_version: 'fp-legacy',
      app_version: '4.1.0',
      build_version: 35,
    });

    // Now the token is targetable.
    const serviceAccountJson = await makeTempServiceAccountJson();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const target = new URL(toUrlStr(url));
      if (target.hostname === 'oauth2.googleapis.com') {
        return new Response(JSON.stringify({ access_token: 'ya29.test' }), { status: 200 });
      }
      if (target.hostname === 'fcm.googleapis.com') {
        return new Response(JSON.stringify({ name: 'msg/5' }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${target.toString()}`);
    });
    const afterRes = await postNotify(
      { kind: 'ota', platform: 'android', channel: 'preview', runtimeVersion: 'fp-legacy' },
      { FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccountJson },
    );
    expect(await afterRes.json()).toEqual({ targeted: 1, sent: 1, failed: 0 });
  });

  it('runs notify-mobile-update.js cleanly for skip, OTA, and native_build runs', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await notifyMain({})).toEqual({ skipped: true, reason: 'missing_secret' });
    expect(warnSpy).toHaveBeenCalled();

    const otaPayload = await buildNotifyRequestPayload({
      UPDATE_ID: 'upd-100',
      UPDATES_JSON: JSON.stringify([{ runtimeVersion: 'fp-100' }]),
      UPDATE_CHANNEL: 'preview',
    });
    expect(otaPayload).toEqual({
      kind: 'ota',
      platform: 'android',
      channel: 'preview',
      runtimeVersion: 'fp-100',
      updateId: 'upd-100',
    });

    const fetchMock = async (input: RequestInfo | URL) => {
      const url = toUrlStr(input);
      if (url === 'https://synx.christran.io/api/v1/mobile/update-notify') {
        return new Response(JSON.stringify({ targeted: 2, sent: 2, failed: 0 }), { status: 200 });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const nativeRes = await notifyMain(
      {
        MOBILE_UPDATE_NOTIFY_SECRET: 'sec-1',
        BUILD_ID: 'bld-32',
        BUILD_STATUS: 'success',
        APP_VERSION: '4.2.0',
        APP_BUILD_VERSION: '32',
        RUNTIME_VERSION: 'fp-new',
        UPDATE_CHANNEL: 'preview',
      },
      fetchMock,
    );

    expect(nativeRes.skipped).toBe(false);
    expect(nativeRes.payload).toEqual({
      kind: 'native_build',
      platform: 'android',
      channel: 'preview',
      runtimeVersion: 'fp-new',
      appVersion: '4.2.0',
      buildVersion: 32,
      downloadUrl: 'https://apk.christran.io/synx/synx-4.2.0-bld-32.apk',
    });
  });

  it('toUpdateNotifyEnv preserves extra/future env bindings and narrows MOBILE_UPDATE_NOTIFY_SECRET', () => {
    const futureBinding = { enabled: true };
    const rawEnv: Env = Object.assign({}, env, {
      MOBILE_UPDATE_NOTIFY_SECRET: 'notify-secret',
      FUTURE_NOTIFY_FLAG: 'on',
      FUTURE_NOTIFY_BINDING: futureBinding,
    });

    const result = toUpdateNotifyEnv(rawEnv);
    expect(result.DB).toBe(env.DB);
    expect(result.MOBILE_UPDATE_NOTIFY_SECRET).toBe('notify-secret');
    expect(Reflect.get(result, 'FUTURE_NOTIFY_FLAG')).toBe('on');
    expect(Reflect.get(result, 'FUTURE_NOTIFY_BINDING')).toBe(futureBinding);

    const nonStringSecretEnv: Env = Object.assign({}, env, { FUTURE_NOTIFY_FLAG: 'still-here' });
    Object.defineProperty(nonStringSecretEnv, 'MOBILE_UPDATE_NOTIFY_SECRET', {
      value: 12345,
      enumerable: true,
    });

    const narrowed = toUpdateNotifyEnv(nonStringSecretEnv);
    expect(narrowed.MOBILE_UPDATE_NOTIFY_SECRET).toBeUndefined();
    expect(Reflect.get(narrowed, 'FUTURE_NOTIFY_FLAG')).toBe('still-here');
  });
});
