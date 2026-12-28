import { describe, it, expect } from 'vitest';
import { loader as versionLoader } from '../backend/api/v1/mobile.version';
import {
  headers as downloadHeaders,
  loader as downloadLoader,
  meta as downloadMeta,
} from '../web/app/routes/download.android';
import { MOBILE_APP_VERSION } from '../shared/mobile-version';
import {
  finalizeWorkerResponse,
  maybeNativeUpgradeRequiredResponse,
} from '../backend/services/worker-response.server';

function createMockContext(env: Record<string, string | undefined> = {}) {
  return {
    cloudflare: {
      env,
      ctx: {} as any,
    },
  };
}

describe('mobile version API and download routes', () => {
  describe('GET /api/v1/mobile/version', () => {
    it('returns updateRequired: false when client meets floor requirements', async () => {
      const request = new Request(
        'https://synx.christran.io/api/v1/mobile/version?platform=android&version=4.0.0&build=31',
      );
      const response = await versionLoader({
        request,
        context: createMockContext(),
        params: {},
      } as any);

      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('private, no-cache, no-store');
      const data = (await response.json()) as any;
      expect(data.updateRequired).toBe(false);
      expect(data.reason).toBeNull();
      expect(response.headers.get('X-sYnX-Native-Update-Required')).toBeNull();
    });

    it('detects build below minimum from headers and returns update headers while staying 200', async () => {
      const request = new Request('https://synx.christran.io/api/v1/mobile/version', {
        headers: {
          'X-sYnX-Platform': 'android',
          'X-sYnX-Client-Version': '3.9.0',
          'X-sYnX-Binary-Version': '3.9.0 (30)',
          'X-App-Build': '30',
        },
      });
      const response = await versionLoader({
        request,
        context: createMockContext(),
        params: {},
      } as any);

      expect(response.status).toBe(200);
      const data = (await response.json()) as any;
      expect(data.updateRequired).toBe(true);
      expect(data.isBlocking).toBe(true);
      expect(data.reason).toBe('version_below_minimum');
      expect(response.headers.get('X-sYnX-Native-Update-Required')).toBe('1');
      expect(response.headers.get('X-sYnX-Native-Update-Url')).toContain('/download/android');
    });

    it('detects runtime mismatch when runtime is deprecated via environment', async () => {
      const request = new Request('https://synx.christran.io/api/v1/mobile/version', {
        headers: {
          'X-sYnX-Platform': 'android',
          'X-sYnX-Client-Version': '4.0.0',
          'X-sYnX-Build-Number': '31',
          'X-sYnX-Runtime-Version': 'deprecated-fingerprint-hash',
        },
      });
      const context = createMockContext({
        MOBILE_DEPRECATED_RUNTIME_VERSIONS: 'deprecated-fingerprint-hash',
      });
      const response = await versionLoader({
        request,
        context,
        params: {},
      } as any);

      expect(response.status).toBe(200);
      const data = (await response.json()) as any;
      expect(data.updateRequired).toBe(true);
      expect(data.reason).toBe('runtime_mismatch');
      expect(response.headers.get('X-sYnX-Native-Update-Required')).toBe('1');
    });

    it('respects Cloudflare environment variable overrides', async () => {
      const request = new Request(
        'https://synx.christran.io/api/v1/mobile/version?platform=android&version=3.7.2&build=29',
      );
      const context = createMockContext({
        MOBILE_MIN_APP_VERSION: '4.0.0',
        MOBILE_DOWNLOAD_URL: 'https://custom.synx.io/apk',
        MOBILE_BLOCK_OUTDATED_BUILDS: 'true',
      });
      const response = await versionLoader({
        request,
        context,
        params: {},
      } as any);

      const data = (await response.json()) as any;
      expect(data.updateRequired).toBe(true);
      expect(data.isBlocking).toBe(true);
      expect(data.downloadUrl).toBe('https://custom.synx.io/apk');
      expect(data.reason).toBe('version_below_minimum');
    });

    it('reports optional behind-latest updates without the Required header', async () => {
      const request = new Request(
        'https://synx.christran.io/api/v1/mobile/version?platform=android&version=4.0.0&build=31',
      );
      const context = createMockContext({
        MOBILE_MIN_BUILD_VERSION: '31',
        MOBILE_LATEST_BUILD_VERSION: '40',
      });
      const response = await versionLoader({
        request,
        context,
        params: {},
      } as any);

      expect(response.status).toBe(200);
      const data = (await response.json()) as any;
      expect(data.updateRequired).toBe(true);
      expect(data.isBlocking).toBe(false);
      expect(data.reason).toBe('build_behind_latest');
      expect(response.headers.get('X-sYnX-Native-Update-Required')).toBeNull();
      expect(response.headers.get('X-sYnX-Native-Update-Url')).toBeNull();
    });
  });

  describe('GET /download/android', () => {
    it('returns unavailable 503 no-store loader data when ANDROID_DOWNLOAD_URL is unset, self-referencing, or non-https', async () => {
      const request = new Request('https://synx.christran.io/download/android');

      const unsetResult = (await downloadLoader({
        request,
        context: createMockContext(),
        params: {},
      } as any)) as { type: string; data: unknown; init: ResponseInit | null };
      expect(unsetResult.type).toBe('DataWithResponseInit');
      expect(unsetResult.data).toEqual({
        available: false,
        downloadUrl: null,
        fileName: null,
        version: MOBILE_APP_VERSION,
        autoDownload: false,
      });
      expect(unsetResult.init?.status).toBe(503);
      expect(new Headers(unsetResult.init?.headers).get('Cache-Control')).toBe('no-store');

      const selfRefResult = (await downloadLoader({
        request,
        context: createMockContext({
          ANDROID_DOWNLOAD_URL: 'https://synx.christran.io/download/android',
        }),
        params: {},
      } as any)) as { data: { available: boolean }; init: ResponseInit | null };
      expect(selfRefResult.data.available).toBe(false);
      expect(selfRefResult.init?.status).toBe(503);
      expect(new Headers(selfRefResult.init?.headers).get('Cache-Control')).toBe('no-store');

      const httpResult = (await downloadLoader({
        request,
        context: createMockContext({
          ANDROID_DOWNLOAD_URL: 'http://apk.christran.io/synx/synx-5.7.0-41e83f9d.apk',
        }),
        params: {},
      } as any)) as { data: { available: boolean }; init: ResponseInit | null };
      expect(httpResult.data.available).toBe(false);
      expect(httpResult.init?.status).toBe(503);
      expect(new Headers(httpResult.init?.headers).get('Cache-Control')).toBe('no-store');
    });

    it('forwards loaderHeaders including Cache-Control: no-store from the headers export', () => {
      const loaderHeaders = new Headers({ 'Cache-Control': 'no-store' });
      const forwarded = downloadHeaders({ loaderHeaders } as any);
      expect(new Headers(forwarded).get('Cache-Control')).toBe('no-store');
    });

    it('returns structured metadata for the branded download page and honors ?auto=1', async () => {
      const targetUrl = 'https://apk.christran.io/synx/synx-5.7.0-41e83f9d.apk';
      const data = await downloadLoader({
        request: new Request('https://synx.christran.io/download/android'),
        context: createMockContext({ ANDROID_DOWNLOAD_URL: targetUrl }),
        params: {},
      } as any);

      expect(data).toEqual({
        available: true,
        downloadUrl: targetUrl,
        fileName: 'synx-5.7.0-41e83f9d.apk',
        version: '5.7.0',
        autoDownload: false,
      });

      const autoFallbackData = await downloadLoader({
        request: new Request('https://synx.christran.io/download/android?auto=1'),
        context: createMockContext({
          ANDROID_DOWNLOAD_URL: 'https://apk.christran.io/synx/synx-latest.apk',
        }),
        params: {},
      } as any);

      expect(autoFallbackData).toEqual({
        available: true,
        downloadUrl: 'https://apk.christran.io/synx/synx-latest.apk',
        fileName: 'synx-latest.apk',
        version: MOBILE_APP_VERSION,
        autoDownload: true,
      });
    });

    it('returns 503 with Cache-Control: no-store on ?direct=1 when ANDROID_DOWNLOAD_URL is unavailable', async () => {
      const request = new Request('https://synx.christran.io/download/android?direct=1');

      const unsetRes = (await downloadLoader({
        request,
        context: createMockContext(),
        params: {},
      } as any)) as Response;
      expect(unsetRes.status).toBe(503);
      expect(unsetRes.headers.get('Cache-Control')).toBe('no-store');

      const httpRes = (await downloadLoader({
        request,
        context: createMockContext({
          ANDROID_DOWNLOAD_URL: 'http://apk.christran.io/synx/synx-5.7.0-41e83f9d.apk',
        }),
        params: {},
      } as any)) as Response;
      expect(httpRes.status).toBe(503);
      expect(httpRes.headers.get('Cache-Control')).toBe('no-store');
    });

    it('redirects to the configured latest APK URL on ?direct=1 when ANDROID_DOWNLOAD_URL is set', async () => {
      const request = new Request('https://synx.christran.io/download/android?direct=1');
      const context = createMockContext({
        ANDROID_DOWNLOAD_URL: 'https://apk.christran.io/synx/synx-5.1.0-latest.apk',
      });
      const response = (await downloadLoader({
        request,
        context,
        params: {},
      } as any)) as Response;

      expect(response.status).toBe(302);
      expect(response.headers.get('Location')).toBe(
        'https://apk.christran.io/synx/synx-5.1.0-latest.apk',
      );
      expect(response.headers.get('Cache-Control')).toBe('public, max-age=300');
    });

    it('exports Open Graph meta tags for link previews', () => {
      const availableMeta = downloadMeta({
        loaderData: {
          available: true,
          downloadUrl: 'https://apk.christran.io/synx/synx-5.7.0-41e83f9d.apk',
          fileName: 'synx-5.7.0-41e83f9d.apk',
          version: '5.7.0',
          autoDownload: false,
        },
      } as any);

      expect(availableMeta).toContainEqual({ title: 'Download sYnX for Android (v5.7.0)' });
      expect(availableMeta).toContainEqual({
        property: 'og:title',
        content: 'Download sYnX for Android (v5.7.0)',
      });
      expect(availableMeta).toContainEqual({
        property: 'og:description',
        content:
          'Install the latest sYnX Android APK — fast, cross-platform task and wishlist manager.',
      });
      expect(availableMeta).toContainEqual({
        property: 'og:image',
        content: 'https://synx.christran.io/og-image.png',
      });
      expect(availableMeta).toContainEqual({
        property: 'og:url',
        content: 'https://synx.christran.io/download/android',
      });

      const unavailableMeta = downloadMeta({
        loaderData: {
          available: false,
          downloadUrl: null,
          fileName: null,
          version: MOBILE_APP_VERSION,
          autoDownload: false,
        },
      } as any);

      expect(unavailableMeta).toContainEqual({
        property: 'og:title',
        content: 'Download sYnX for Android',
      });
    });
  });

  describe('worker response middleware header propagation and 426', () => {
    it('returns 426 JSON plus update headers for outdated Android API clients', () => {
      const request = new Request('https://synx.christran.io/api/v1/todos', {
        headers: {
          'X-sYnX-Platform': 'android',
          'X-sYnX-Client-Version': '3.9.0',
          'X-sYnX-Binary-Version': '3.9.0 (30)',
          'X-App-Build': '30',
        },
      });
      const baseResponse = new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

      const response = finalizeWorkerResponse(request, baseResponse);
      expect(response.status).toBe(426);
      expect(response.headers.get('X-sYnX-Native-Update-Required')).toBe('1');
      expect(response.headers.get('X-sYnX-Native-Update-Url')).toContain('/download/android');
    });

    it('keeps the version endpoint at 200 even for outdated clients', async () => {
      const request = new Request('https://synx.christran.io/api/v1/mobile/version', {
        headers: {
          'X-sYnX-Platform': 'android',
          'X-sYnX-Client-Version': '3.9.0',
          'X-sYnX-Build-Number': '30',
        },
      });
      const versionResponse = await versionLoader({
        request,
        context: createMockContext(),
        params: {},
      } as any);
      const finalized = finalizeWorkerResponse(request, versionResponse);
      expect(finalized.status).toBe(200);
      expect(finalized.headers.get('X-sYnX-Native-Update-Required')).toBe('1');
    });

    it('soft-prompts outdated iOS clients without 426 until a store link / hard-block flag is configured', () => {
      const request = new Request('https://synx.christran.io/api/v1/lists', {
        headers: {
          'X-sYnX-Platform': 'ios',
          'X-sYnX-Client-Version': '3.9.0',
          'X-App-Build': '10',
        },
      });
      const baseResponse = new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

      const response = finalizeWorkerResponse(request, baseResponse);
      expect(response.status).toBe(200);
      expect(response.headers.get('X-sYnX-Native-Update-Required')).toBeNull();
    });

    it('does not send the Required header or 426 for optional behind-latest updates', () => {
      const request = new Request('https://synx.christran.io/api/v1/todos', {
        headers: {
          'X-sYnX-Platform': 'android',
          'X-sYnX-Client-Version': '4.0.0',
          'X-App-Build': '31',
        },
      });
      const baseResponse = new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
      const env = {
        MOBILE_MIN_BUILD_VERSION: '31',
        MOBILE_LATEST_BUILD_VERSION: '40',
      };
      const response = finalizeWorkerResponse(request, baseResponse, env);
      expect(response.status).toBe(200);
      expect(response.headers.get('X-sYnX-Native-Update-Required')).toBeNull();
    });

    it('short-circuits with 426 before handlers for blocking outdated clients', () => {
      const request = new Request('https://synx.christran.io/api/v1/todos', {
        method: 'POST',
        headers: {
          'X-sYnX-Platform': 'android',
          'X-sYnX-Client-Version': '3.9.0',
          'X-App-Build': '30',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text: 'should not be saved' }),
      });
      const response = maybeNativeUpgradeRequiredResponse(request);
      expect(response).not.toBeNull();
      expect(response!.status).toBe(426);
      expect(response!.headers.get('X-sYnX-Native-Update-Required')).toBe('1');
    });

    it('does not short-circuit the version endpoint for outdated clients', () => {
      const request = new Request('https://synx.christran.io/api/v1/mobile/version', {
        headers: {
          'X-sYnX-Platform': 'android',
          'X-sYnX-Client-Version': '3.9.0',
          'X-App-Build': '30',
        },
      });
      expect(maybeNativeUpgradeRequiredResponse(request)).toBeNull();
    });

    it('honors Cloudflare env overrides in finalizeWorkerResponse', () => {
      const request = new Request('https://synx.christran.io/api/v1/todos', {
        headers: {
          'X-sYnX-Platform': 'android',
          'X-sYnX-Client-Version': '4.0.0',
          'X-sYnX-Binary-Version': '4.0.0 (31)',
          'X-App-Build': '31',
        },
      });
      const baseResponse = new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

      const env = { MOBILE_MIN_BUILD_VERSION: '35', MOBILE_DOWNLOAD_URL: 'https://custom.apk' };
      const response = finalizeWorkerResponse(request, baseResponse, env);
      expect(response.status).toBe(426);
      expect(response.headers.get('X-sYnX-Native-Update-Url')).toBe('https://custom.apk');
    });

    it('skips native update handling when platform is web or unspecified', () => {
      const request = new Request('https://synx.christran.io/api/v1/todos', {
        headers: {
          'X-sYnX-Platform': 'web',
          'X-sYnX-Client-Version': '3.7.0',
        },
      });
      const baseResponse = new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

      const response = finalizeWorkerResponse(request, baseResponse);
      expect(response.status).toBe(200);
      expect(response.headers.get('X-sYnX-Native-Update-Required')).toBeNull();
    });

    it('does not attach update required header when Android client is at or above floor', () => {
      const request = new Request('https://synx.christran.io/api/v1/todos', {
        headers: {
          'X-sYnX-Platform': 'android',
          'X-sYnX-Client-Version': '4.0.0',
          'X-sYnX-Binary-Version': '4.0.0 (31)',
          'X-App-Build': '31',
          'X-sYnX-Runtime-Version': 'any-newer-hash',
        },
      });
      const baseResponse = new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

      const response = finalizeWorkerResponse(request, baseResponse);
      expect(response.status).toBe(200);
      expect(response.headers.get('X-sYnX-Native-Update-Required')).toBeNull();
    });

    it('lets development channel builds bypass HTTP 426 and required headers', async () => {
      const request = new Request('https://synx.christran.io/api/v1/todos', {
        method: 'POST',
        headers: {
          'X-sYnX-Platform': 'android',
          'X-sYnX-Channel': 'development',
          'X-sYnX-Client-Version': '4.1.0',
          'X-App-Build': '1',
        },
      });
      expect(maybeNativeUpgradeRequiredResponse(request)).toBeNull();

      const baseResponse = new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
      const finalized = finalizeWorkerResponse(request, baseResponse);
      expect(finalized.status).toBe(200);
      expect(finalized.headers.get('X-sYnX-Native-Update-Required')).toBeNull();

      const versionReq = new Request('https://synx.christran.io/api/v1/mobile/version', {
        headers: {
          'X-sYnX-Platform': 'android',
          'X-sYnX-Channel': 'development',
          'X-sYnX-Client-Version': '4.1.0',
          'X-App-Build': '1',
        },
      });
      const versionRes = await versionLoader({
        request: versionReq,
        context: createMockContext(),
        params: {},
      } as any);
      expect(versionRes.status).toBe(200);
      expect(versionRes.headers.get('X-sYnX-Native-Update-Required')).toBeNull();
      const body = (await versionRes.json()) as { updateRequired: boolean; isBlocking: boolean };
      expect(body.updateRequired).toBe(true);
      expect(body.isBlocking).toBe(false);
    });
  });
});
