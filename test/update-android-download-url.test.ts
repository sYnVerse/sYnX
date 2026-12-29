import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  main,
  hasCloudflareCredentials,
  resolveDownloadUrl,
} from '../mobile/scripts/update-android-download-url.js';
import {
  buildApkObjectKey,
  buildPublicApkUrl,
  pruneOldApksInR2,
  uploadApkFromUrlToR2,
} from '../mobile/scripts/r2-apk-storage.js';
import { loader as downloadAndroidLoader } from '../web/app/routes/download.android';
import { createExecutionContext, env as workerEnv } from 'cloudflare:test';
import { RouterContextProvider } from 'react-router';
import { cloudflareContext } from '../backend/services/context.server';

function makeJsonResponse(data: unknown, ok = true, status = 200, text = ''): Response {
  return new Response(ok ? JSON.stringify(data) : text || JSON.stringify(data), {
    status: ok ? status : status === 200 ? 500 : status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeExpoBuildResponse(overrides: Record<string, unknown> = {}) {
  return makeJsonResponse({
    data: {
      builds: {
        byId: {
          appVersion: '5.1.0',
          artifacts: { buildUrl: 'https://expo.dev/artifacts/eas/from-graphql.apk' },
          ...overrides,
        },
      },
    },
  });
}

function makeApkBytesResponse(bytes = [1, 2, 3, 4]): Response {
  return new Response(new Uint8Array(bytes), { status: 200 });
}

function makeR2ObjectsResponse(
  result: Array<Record<string, unknown>>,
  resultInfo?: Record<string, unknown>,
) {
  return makeJsonResponse(resultInfo ? { result, result_info: resultInfo } : { result });
}

function toHeaderRecord(headers?: HeadersInit): Record<string, string> | undefined {
  if (!headers) return undefined;
  if (headers instanceof Headers) return Object.fromEntries(headers.entries());
  if (Array.isArray(headers)) return Object.fromEntries(headers);
  return headers;
}

function toUrlString(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function makeMockFetch(opts: {
  expoBuild?: () => Response;
  r2?: (method: string, url: string, init?: RequestInit) => Response;
  secret?: (url: string, init?: RequestInit) => Response;
  onCall?: (call: { method: string; url: string; headers?: Record<string, string> }) => void;
}) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = toUrlString(input);
    const method = init?.method || 'GET';
    opts.onCall?.({ method, url, headers: toHeaderRecord(init?.headers) });
    const parsed = new URL(url);

    if (parsed.hostname === 'api.expo.dev' && opts.expoBuild) return opts.expoBuild();
    if (parsed.hostname === 'expo.dev') return makeApkBytesResponse();
    if (parsed.pathname.includes('/r2/buckets/') && opts.r2) return opts.r2(method, url, init);
    if (
      parsed.hostname === 'api.cloudflare.com' &&
      parsed.pathname.includes('/workers/scripts/') &&
      opts.secret
    ) {
      return opts.secret(url, init);
    }
    throw new Error(`Unexpected fetch: ${method} ${url}`);
  };
}

function createSecretRecorder(writes: Array<{ name: string; text: string }>, failName?: string) {
  return (_url: string, init?: RequestInit) => {
    const rawBody = typeof init?.body === 'string' ? init.body : '{}';
    const payload = JSON.parse(rawBody);
    if (failName && payload.name === failName) {
      return makeJsonResponse({}, false, 500, 'transient metadata error');
    }
    writes.push({ name: payload.name, text: payload.text });
    return makeJsonResponse({ success: true });
  };
}

describe('update-android-download-url script', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('detects missing Cloudflare credentials', () => {
    expect(hasCloudflareCredentials({})).toBe(false);
    expect(
      hasCloudflareCredentials({
        CLOUDFLARE_API_TOKEN: 'token',
        CLOUDFLARE_ACCOUNT_ID: 'acct',
      }),
    ).toBe(true);
  });

  it('skips when Cloudflare credentials are absent', async () => {
    const result = await main({
      BUILD_ID: 'build-1',
      BUILD_STATUS: 'success',
    });
    expect(result.skipped).toBe(true);
    expect(result.reason).toBe('missing_cloudflare_credentials');
  });

  it('uses a concrete ANDROID_DOWNLOAD_URL without calling Expo', async () => {
    const url = await resolveDownloadUrl({
      ANDROID_DOWNLOAD_URL: 'https://expo.dev/artifacts/eas/preview.apk',
    });
    expect(url).toBe('https://expo.dev/artifacts/eas/preview.apk');
  });

  it('uploads APK to R2, prunes older APKs to last 2, and writes R2 URL to Worker secret', async () => {
    const calls: { method: string; url: string; headers?: Record<string, string> }[] = [];
    const fetchImpl = makeMockFetch({
      onCall: (call) => calls.push(call),
      expoBuild: () => makeExpoBuildResponse(),
      r2: (method) =>
        method === 'GET'
          ? makeR2ObjectsResponse([
              { key: 'synx/synx-5.1.0-build-ab.apk', last_modified: '2026-12-11T10:00:00Z' },
              { key: 'synx/synx-5.0.1-old1.apk', last_modified: '2026-12-10T10:00:00Z' },
              { key: 'synx/synx-5.0.0-old2.apk', last_modified: '2026-12-09T10:00:00Z' },
            ])
          : makeJsonResponse({ success: true }),
      secret: () => makeJsonResponse({ success: true }),
    });

    const result = await main(
      {
        BUILD_ID: 'build-abc-1234',
        BUILD_STATUS: 'success',
        EXPO_TOKEN: 'expo-token',
        CLOUDFLARE_API_TOKEN: 'cf-token',
        CLOUDFLARE_ACCOUNT_ID: 'acct-1',
      },
      fetchImpl,
    );

    expect(result.skipped).toBe(false);
    if (!('downloadUrl' in result)) throw new Error('expected downloadUrl');
    expect(result.downloadUrl).toBe('https://apk.christran.io/synx/synx-5.1.0-build-ab.apk');
    const putCall = calls.find(
      (c) =>
        c.method === 'PUT' &&
        c.url.includes('/r2/buckets/mobile-apk/objects/synx/synx-5.1.0-build-ab.apk'),
    );
    expect(putCall).toBeDefined();
    expect(putCall?.headers?.['Content-Type']).toBe('application/vnd.android.package-archive');
    expect(putCall?.headers?.['Content-Disposition']).toBe(
      'attachment; filename="synx-5.1.0-build-ab.apk"',
    );
    expect(putCall?.headers?.['Cache-Control']).toBe('public, max-age=31536000, immutable');
    expect(
      calls.some(
        (c) =>
          c.method === 'DELETE' &&
          c.url.includes('/r2/buckets/mobile-apk/objects/synx/synx-5.0.0-old2.apk'),
      ),
    ).toBe(true);
    expect(
      calls.some(
        (c) =>
          c.method === 'DELETE' &&
          c.url.includes('/r2/buckets/mobile-apk/objects/synx/synx-5.0.1-old1.apk'),
      ),
    ).toBe(false);
  });

  it('throws when R2 upload fails without writing Expo URL to Worker secret', async () => {
    const secretWriteSpy = vi.fn();
    const fetchImpl = makeMockFetch({
      expoBuild: () => makeExpoBuildResponse(),
      r2: () => makeJsonResponse({}, false, 502, 'bad gateway'),
      secret: () => {
        secretWriteSpy();
        throw new Error('should not reach secret write');
      },
    });

    await expect(
      main(
        {
          BUILD_ID: 'build-abc',
          BUILD_STATUS: 'success',
          EXPO_TOKEN: 'expo-token',
          CLOUDFLARE_API_TOKEN: 'cf-token',
          CLOUDFLARE_ACCOUNT_ID: 'acct-1',
        },
        fetchImpl,
      ),
    ).rejects.toThrow(/Cloudflare R2 upload HTTP 502/);
    expect(secretWriteSpy).not.toHaveBeenCalled();
  });

  it('throws when Cloudflare secret write fails so the job can exit non-zero', async () => {
    const fetchImpl = makeMockFetch({
      expoBuild: () => makeExpoBuildResponse(),
      r2: (method) =>
        method === 'GET' ? makeR2ObjectsResponse([]) : makeJsonResponse({ success: true }),
      secret: () => makeJsonResponse({ success: false }, false, 500, 'internal error'),
    });

    await expect(
      main(
        {
          BUILD_ID: 'build-abc',
          BUILD_STATUS: 'success',
          EXPO_TOKEN: 'expo-token',
          CLOUDFLARE_API_TOKEN: 'cf-token',
          CLOUDFLARE_ACCOUNT_ID: 'acct-1',
        },
        fetchImpl,
      ),
    ).rejects.toThrow(/Cloudflare secrets API HTTP 500/);
  });

  it('builds deterministic R2 object keys and public URLs and prunes beyond keepCount', async () => {
    const key = buildApkObjectKey({ appVersion: '5.1.0', buildId: '12345678-90ab-cdef' });
    expect(key).toBe('synx/synx-5.1.0-12345678.apk');
    expect(buildPublicApkUrl(key)).toBe('https://apk.christran.io/synx/synx-5.1.0-12345678.apk');

    const deletedUrls: string[] = [];
    const pruneFetch = makeMockFetch({
      r2: (method, url) => {
        if (method === 'GET') {
          return makeR2ObjectsResponse([
            { key: 'synx/synx-5.0.0-oldest.apk', uploaded: '2026-12-08T00:00:00Z' },
            { key: 'synx/synx-5.1.0-newest.apk', uploaded: '2026-12-11T00:00:00Z' },
            { key: 'synx/synx-5.0.1-middle.apk', uploaded: '2026-12-10T00:00:00Z' },
          ]);
        }
        deletedUrls.push(url);
        return makeJsonResponse({});
      },
    });

    const res = await pruneOldApksInR2({
      prefix: 'synx/',
      keepCount: 2,
      accountId: 'acct-1',
      apiToken: 'cf-tok',
      fetchImpl: pruneFetch,
    });
    expect(res.kept).toEqual(['synx/synx-5.1.0-newest.apk', 'synx/synx-5.0.1-middle.apk']);
    expect(res.deleted).toEqual(['synx/synx-5.0.0-oldest.apk']);
    expect(deletedUrls).toHaveLength(1);
    expect(deletedUrls[0]).toContain('synx/synx-5.0.0-oldest.apk');
  });

  it('sends sanitized Content-Disposition and immutable Cache-Control headers on uploadApkFromUrlToR2 PUT', async () => {
    const putHeaders: Record<string, string>[] = [];
    const fetchImpl = makeMockFetch({
      r2: (_method, _url, init) => {
        putHeaders.push(toHeaderRecord(init?.headers) ?? {});
        return makeJsonResponse({});
      },
    });

    await uploadApkFromUrlToR2({
      sourceUrl: 'https://expo.dev/artifacts/eas/build.apk',
      objectKey: 'synx/my "app" (5.7.0).apk',
      accountId: 'acct-1',
      apiToken: 'cf-token',
      fetchImpl: fetchImpl,
    });

    for (const objectKey of ['synx/', 'synx/..', 'synx/.']) {
      await uploadApkFromUrlToR2({
        sourceUrl: 'https://expo.dev/artifacts/eas/build.apk',
        objectKey,
        accountId: 'acct-1',
        apiToken: 'cf-token',
        fetchImpl: fetchImpl,
      });
    }

    expect(putHeaders[0]).toMatchObject({
      Authorization: 'Bearer cf-token',
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Disposition': 'attachment; filename="myapp5.7.0.apk"',
      'Cache-Control': 'public, max-age=31536000, immutable',
    });
    for (const headers of putHeaders.slice(1)) {
      expect(headers).toMatchObject({
        'Content-Disposition': 'attachment; filename="synx.apk"',
        'Cache-Control': 'public, max-age=31536000, immutable',
      });
    }
  });

  it('redirects /download/android?direct=1 to ANDROID_DOWNLOAD_URL and returns 503 when unset or self-referencing', async () => {
    const makeCtx = (envVars: Record<string, string | undefined>) => {
      const ctx = new RouterContextProvider();
      ctx.set(cloudflareContext, {
        env: { ...workerEnv, ...envVars },
        ctx: createExecutionContext(),
      });
      return ctx;
    };
    const directRequest = new Request('https://synx.christran.io/download/android?direct=1');
    const expectResponse = (res: unknown): Response => {
      if (!(res instanceof Response)) throw new Error('Expected Response');
      return res;
    };

    const okRes = expectResponse(
      await downloadAndroidLoader({
        request: directRequest,
        context: makeCtx({
          ANDROID_DOWNLOAD_URL: 'https://apk.christran.io/synx/synx-5.1.0-12345678.apk',
        }),
        params: {},
        url: new URL('https://synx.test/download/android'),
        pattern: '/download/android',
      }),
    );
    expect(okRes.status).toBe(302);
    expect(okRes.headers.get('Location')).toBe(
      'https://apk.christran.io/synx/synx-5.1.0-12345678.apk',
    );

    const unsetRes = expectResponse(
      await downloadAndroidLoader({
        request: directRequest,
        context: makeCtx({}),
        params: {},
        url: new URL('https://synx.test/download/android'),
        pattern: '/download/android',
      }),
    );
    expect(unsetRes.status).toBe(503);

    const selfRefRes = expectResponse(
      await downloadAndroidLoader({
        request: directRequest,
        context: makeCtx({ ANDROID_DOWNLOAD_URL: 'https://synx.christran.io/download/android' }),
        params: {},
        url: new URL('https://synx.test/download/android'),
        pattern: '/download/android',
      }),
    );
    expect(selfRefRes.status).toBe(503);
  });

  it('rejects expired or non-FINISHED builds in fetchExpoBuildArtifactUrl', async () => {
    const expiredFetch = vi.fn(async () =>
      makeExpoBuildResponse({
        status: 'FINISHED',
        expirationDate: '2025-01-01T00:00:00.000Z',
        artifacts: { buildUrl: 'https://expo.dev/artifacts/eas/expired.apk' },
      }),
    );

    await expect(
      resolveDownloadUrl({ BUILD_ID: 'build-old', EXPO_TOKEN: 'expo-token' }, expiredFetch),
    ).rejects.toThrow(/expired/);

    const unfinishedFetch = vi.fn(async () =>
      makeExpoBuildResponse({
        status: 'IN_PROGRESS',
        artifacts: { buildUrl: 'https://expo.dev/artifacts/eas/in-progress.apk' },
      }),
    );

    await expect(
      resolveDownloadUrl({ BUILD_ID: 'build-running', EXPO_TOKEN: 'expo-token' }, unfinishedFetch),
    ).rejects.toThrow(/IN_PROGRESS/);
  });

  it('stops R2 pagination when is_truncated is false even if a trailing cursor is present', async () => {
    const listFetch = vi.fn(async () =>
      makeR2ObjectsResponse(
        [{ key: 'synx/synx-5.1.0-build-1.apk', last_modified: '2026-12-12T00:00:00Z' }],
        { is_truncated: false, cursor: 'stale-trailing-cursor' },
      ),
    );

    const res = await pruneOldApksInR2({
      accountId: 'acct-1',
      apiToken: 'cf-token',
      keepCount: 2,
      fetchImpl: listFetch,
    });

    expect(listFetch).toHaveBeenCalledTimes(1);
    expect(res.kept).toEqual(['synx/synx-5.1.0-build-1.apk']);
    expect(res.deleted).toEqual([]);
  });

  it('writes MOBILE_LATEST_APP_VERSION, MOBILE_LATEST_BUILD_VERSION, and MOBILE_LATEST_RUNTIME_VERSION secrets when provided', async () => {
    const secretWrites: Array<{ name: string; text: string }> = [];
    const fetchImpl = makeMockFetch({ secret: createSecretRecorder(secretWrites) });

    const result = await main(
      {
        BUILD_ID: 'build-520',
        BUILD_STATUS: 'success',
        ANDROID_DOWNLOAD_URL: 'https://apk.christran.io/synx/synx-5.2.0-build-52.apk',
        APP_VERSION: '5.2.0',
        APP_BUILD_VERSION: '52',
        RUNTIME_VERSION: 'rt-hash-520',
        CLOUDFLARE_API_TOKEN: 'cf-token',
        CLOUDFLARE_ACCOUNT_ID: 'acct-1',
      },
      fetchImpl,
    );

    expect(result.skipped).toBe(false);
    expect(secretWrites).toEqual([
      {
        name: 'ANDROID_DOWNLOAD_URL',
        text: 'https://apk.christran.io/synx/synx-5.2.0-build-52.apk',
      },
      { name: 'MOBILE_LATEST_APP_VERSION', text: '5.2.0' },
      { name: 'MOBILE_LATEST_BUILD_VERSION', text: '52' },
      { name: 'MOBILE_LATEST_RUNTIME_VERSION', text: 'rt-hash-520' },
    ]);
  });

  it('skips empty metadata secrets and only writes non-empty ones', async () => {
    const secretWrites: Array<{ name: string; text: string }> = [];
    const fetchImpl = makeMockFetch({ secret: createSecretRecorder(secretWrites) });

    await main(
      {
        BUILD_ID: 'build-520',
        BUILD_STATUS: 'success',
        ANDROID_DOWNLOAD_URL: 'https://apk.christran.io/synx/synx-5.2.0-build-52.apk',
        APP_VERSION: '5.2.0',
        APP_BUILD_VERSION: '',
        RUNTIME_VERSION: '   ',
        CLOUDFLARE_API_TOKEN: 'cf-token',
        CLOUDFLARE_ACCOUNT_ID: 'acct-1',
      },
      fetchImpl,
    );

    expect(secretWrites).toEqual([
      {
        name: 'ANDROID_DOWNLOAD_URL',
        text: 'https://apk.christran.io/synx/synx-5.2.0-build-52.apk',
      },
      { name: 'MOBILE_LATEST_APP_VERSION', text: '5.2.0' },
    ]);
  });

  it('still succeeds, exports download_url, and warns if a MOBILE_LATEST_* secret write fails', async () => {
    const fs = await import('node:fs');
    const easOutputFile = '/tmp/eas-output-test.txt';
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const secretWrites: Array<{ name: string; text: string }> = [];
    const fetchImpl = makeMockFetch({
      secret: createSecretRecorder(secretWrites, 'MOBILE_LATEST_BUILD_VERSION'),
    });

    try {
      const result = await main(
        {
          BUILD_ID: 'build-520',
          BUILD_STATUS: 'success',
          ANDROID_DOWNLOAD_URL: 'https://apk.christran.io/synx/synx-5.2.0-build-52.apk',
          APP_VERSION: '5.2.0',
          APP_BUILD_VERSION: '52',
          RUNTIME_VERSION: 'rt-hash-520',
          EAS_OUTPUT: easOutputFile,
          CLOUDFLARE_API_TOKEN: 'cf-token',
          CLOUDFLARE_ACCOUNT_ID: 'acct-1',
        },
        fetchImpl,
      );

      expect(result.skipped).toBe(false);
      expect('updatedSecrets' in result ? result.updatedSecrets : []).toEqual([
        'ANDROID_DOWNLOAD_URL',
        'MOBILE_LATEST_APP_VERSION',
        'MOBILE_LATEST_RUNTIME_VERSION',
      ]);
      expect(fs.readFileSync(easOutputFile, 'utf8')).toContain(
        'download_url=https://apk.christran.io/synx/synx-5.2.0-build-52.apk',
      );
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('failed to update MOBILE_LATEST_BUILD_VERSION secret'),
      );
    } finally {
      warnSpy.mockRestore();
      if (fs.existsSync(easOutputFile)) {
        fs.unlinkSync(easOutputFile);
      }
    }
  });
});
