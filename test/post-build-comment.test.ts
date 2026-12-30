import crypto from 'node:crypto';
import nodeFs from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';

function makeFakeFs(overrides: {
  existsSync: (p: string) => boolean;
  readFileSync: (...args: unknown[]) => unknown;
}): typeof nodeFs {
  return new Proxy(nodeFs, {
    get(target, prop, receiver) {
      if (prop === 'existsSync') return overrides.existsSync;
      if (prop === 'readFileSync') return overrides.readFileSync;
      return Reflect.get(target, prop, receiver);
    },
  });
}
import {
  body,
  main,
  parseUpdateRuntimeVersion,
  deriveR2ArtifactUrl,
  normalizePrivateKey,
  loadPrivateKey,
  createAppJwt,
  getInstallationToken,
  INVALID_PRIVATE_KEY_CODE,
} from '../mobile/scripts/post-build-comment.js';
import { renderQrUnicode } from '../mobile/scripts/qrcode.js';

function verifyJwtSignature(jwt: string, publicKey: string): boolean {
  const [header, payload, signature] = jwt.split('.');
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${header}.${payload}`);
  verifier.end();
  return verifier.verify(publicKey, Buffer.from(signature, 'base64url'));
}

function derToPem(der: ArrayBuffer, label: 'PRIVATE KEY' | 'PUBLIC KEY'): string {
  const b64 = Buffer.from(der).toString('base64');
  const lines = b64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----`;
}

async function generateEphemeralRsaPemPair(): Promise<{ privateKey: string; publicKey: string }> {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const [pkcs8, spki] = await Promise.all([
    crypto.subtle.exportKey('pkcs8', pair.privateKey),
    crypto.subtle.exportKey('spki', pair.publicKey),
  ]);
  return {
    privateKey: derToPem(pkcs8, 'PRIVATE KEY'),
    publicKey: derToPem(spki, 'PUBLIC KEY'),
  };
}

describe('post-build-comment script', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('parseUpdateRuntimeVersion', () => {
    it('parses runtimeVersion from updates_json array string', () => {
      const jsonStr = JSON.stringify([
        { id: 'up-1', runtimeVersion: 'runtime-hash-123', group: 'grp-1' },
      ]);
      expect(parseUpdateRuntimeVersion(jsonStr)).toBe('runtime-hash-123');
    });

    it('parses runtimeVersion from updates_json object', () => {
      expect(parseUpdateRuntimeVersion({ runtimeVersion: 'obj-runtime-456' })).toBe(
        'obj-runtime-456',
      );
    });

    it('returns null for empty, invalid, or missing updates_json', () => {
      expect(parseUpdateRuntimeVersion(null)).toBeNull();
      expect(parseUpdateRuntimeVersion('')).toBeNull();
      expect(parseUpdateRuntimeVersion('invalid-json')).toBeNull();
      expect(parseUpdateRuntimeVersion('[]')).toBeNull();
    });
  });

  describe('body() - Over-The-Air (OTA) updates', () => {
    it('formats successful OTA update comment with channel, update ID, runtime version, and Settings note', () => {
      const output = body({
        UPDATE_ID: 'grp-456-abc',
        UPDATES_JSON: JSON.stringify([
          { runtimeVersion: '96f181b3dda58a5e307683b2593458d40c72a86c' },
        ]),
        UPDATE_CHANNEL: 'preview',
        RUNTIME_VERSION: '96f181b3dda58a5e307683b2593458d40c72a86c',
        COMMIT_SHA: 'abcdef1234567890',
        MATCHED_BUILD_ID: 'build-111-222',
      });

      const expectedApkUrl = 'https://apk.christran.io/synx/synx-build-11.apk';
      expect(output).toContain('### 🚀 Over-The-Air (OTA) preview update published');
      expect(output).toContain('- **Channel**: `preview`');
      expect(output).toContain('- **Runtime Version**: `96f181b3dda58a5e307683b2593458d40c72a86c`');
      expect(output).toContain('- **Update Group ID**: `grp-456-abc`');
      expect(output).toContain(
        `- **Base Preview Build**: \`build-11\` ([Download APK](${expectedApkUrl}))`,
      );
      expect(output).toContain(
        'Devices running the preview build will automatically receive this update on next app launch, or you can check immediately via **Settings > About & Release Notes > Check for updates**.',
      );
      expect(output).toContain('<details>');
      expect(output).toContain(
        '<summary>Scan QR code to install matching base preview APK</summary>',
      );
      expect(output).toContain(`\`\`\`text\n${renderQrUnicode(expectedApkUrl)}\n\`\`\``);
      expect(output).toContain(`**[Download APK](${expectedApkUrl})**`);
      expect(output).not.toContain('api.qrserver.com');
      expect(output).toContain('Commit `abcdef1`');
    });

    it('uses published runtime from UPDATES_JSON even if RUNTIME_VERSION is absent', () => {
      const output = body({
        UPDATE_ID: 'grp-789-xyz',
        UPDATES_JSON: JSON.stringify([{ runtimeVersion: 'published-runtime-hash' }]),
        FINGERPRINT_HASH: 'published-runtime-hash',
        COMMIT_SHA: '1234567890abcdef',
      });

      expect(output).toContain('- **Channel**: `preview`');
      expect(output).toContain('- **Runtime Version**: `published-runtime-hash`');
      expect(output).toContain('- **Update Group ID**: `grp-789-xyz`');
      expect(output).not.toContain('<details>');
      expect(output).not.toContain('```text');
      expect(output).toContain('Commit `1234567`');
    });

    it('flags runtime version mismatch if published runtime differs from native preview APK fingerprint', () => {
      const output = body({
        UPDATE_ID: 'grp-mismatch',
        UPDATES_JSON: JSON.stringify([{ runtimeVersion: 'runtime-without-google-services' }]),
        FINGERPRINT_HASH: 'runtime-with-google-services',
        MATCHED_BUILD_ID: 'build-111-222',
        MATCHED_BUILD_ARTIFACT_URL: 'https://apk.christran.io/synx/synx-build-11.apk',
        COMMIT_SHA: 'abcdef123456',
      });

      expect(output).toContain('### ⚠️ Over-The-Air (OTA) runtime version mismatch');
      expect(output).toContain('- **Published Runtime**: `runtime-without-google-services`');
      expect(output).toContain(
        '- **Expected Runtime (Preview APK)**: `runtime-with-google-services`',
      );
      expect(output).toContain(
        'The published update targets a runtime version that does not match the native preview APK',
      );
      expect(output).not.toContain('api.qrserver.com');
      expect(output).not.toContain('```text');
    });

    it('formats OTA update failure comment with workflow link', () => {
      const output = body({
        UPDATE_STATUS: 'failure',
        WORKFLOW_URL: 'https://expo.dev/accounts/chris-tran/projects/synx/workflows/wf-999',
        FINGERPRINT_HASH: 'fp-fail-hash',
        COMMIT_SHA: 'deadbeef123456',
      });

      expect(output).toContain('### ❌ Over-The-Air (OTA) preview update failed');
      expect(output).toContain(
        '[Workflow run](https://expo.dev/accounts/chris-tran/projects/synx/workflows/wf-999)',
      );
      expect(output).toContain('- **Runtime Version**: `fp-fail-hash`');
      expect(output).not.toContain('api.qrserver.com');
      expect(output).not.toContain('```text');
      expect(output).toContain('Commit `deadbee`');
    });
  });

  describe('body() - Native Android preview APK builds', () => {
    it('formats successful APK build comment with derived R2 link and embedded QR code', () => {
      const output = body({
        BUILD_ID: 'bld-555-666',
        BUILD_STATUS: 'success',
        APP_VERSION: '3.7.0',
        APP_BUILD_VERSION: '45',
        RUNTIME_VERSION: 'native-runtime-abc',
        COMMIT_SHA: 'fedcba0987654321',
      });
      const expectedUrl = 'https://apk.christran.io/synx/synx-3.7.0-bld-555-.apk';

      expect(output).toContain('### 📱 Android preview build ready v3.7.0 (45)');
      expect(output).toContain(`**[Download APK](${expectedUrl})**`);
      expect(output).not.toContain('api.qrserver.com');
      expect(output).not.toContain('![Scan to install APK](');
      expect(output).toContain(`\`\`\`text\n${renderQrUnicode(expectedUrl)}\n\`\`\``);
      expect(output).toContain(
        'Scan the QR code above or open the link on your Android device to install the APK.',
      );
      expect(output).toContain('- Native Runtime Fingerprint: `native-runtime-abc`');
      expect(output).toContain('Commit `fedcba0`');
    });

    it('formats failed APK build comment with build logs and workflow run URL', () => {
      const output = body({
        BUILD_ID: 'bld-fail-123',
        BUILD_STATUS: 'errored',
        WORKFLOW_URL: 'https://expo.dev/workflows/wf-fail',
        RUNTIME_VERSION: 'fp-fail',
        COMMIT_SHA: 'aaaa111122223333',
      });

      expect(output).toContain('### ❌ Android preview build errored');
      expect(output).toContain(
        '[Build logs](https://expo.dev/accounts/chris-tran/projects/synx/builds/bld-fail-123)',
      );
      expect(output).toContain('[Workflow run](https://expo.dev/workflows/wf-fail)');
      expect(output).toContain('- Native Runtime Fingerprint: `fp-fail`');
      expect(output).not.toContain('api.qrserver.com');
      expect(output).not.toContain('```text');
      expect(output).toContain('Commit `aaaa111`');
    });

    it('uses BUILD_ARTIFACT_URL override for link and QR code when set', () => {
      const apkUrl = 'https://apk.christran.io/synx/custom-override.apk';
      const output = body({
        BUILD_ID: 'bld-555-666',
        BUILD_STATUS: 'success',
        BUILD_ARTIFACT_URL: `  ${apkUrl}  `,
        APP_VERSION: '3.9.0',
        APP_BUILD_VERSION: '31',
        RUNTIME_VERSION: 'native-runtime-abc',
        COMMIT_SHA: 'fedcba0987654321',
      });

      expect(output).toContain(`**[Download APK](${apkUrl})**`);
      expect(output).toContain(`\`\`\`text\n${renderQrUnicode(apkUrl)}\n\`\`\``);
      expect(output).not.toContain('api.qrserver.com');
      expect(output).not.toContain('Expo Build');
    });

    it('falls back to derived R2 URL when BUILD_ARTIFACT_URL is whitespace or invalid', () => {
      const output = body({
        BUILD_ID: 'bld-555-666',
        BUILD_STATUS: 'success',
        BUILD_ARTIFACT_URL: '   ',
        APP_VERSION: '3.9.0',
        APP_BUILD_VERSION: '31',
      });
      const expectedUrl = 'https://apk.christran.io/synx/synx-3.9.0-bld-555-.apk';

      expect(output).toContain(`**[Download APK](${expectedUrl})**`);
      expect(output).not.toContain('expo.dev');
    });

    it('includes backticked build ID and direct APK download link for Base Preview Build in OTA comments when MATCHED_BUILD_ARTIFACT_URL is set', () => {
      const apkUrl = 'https://apk.christran.io/synx/synx-5.1.0-build-11.apk';
      const output = body({
        UPDATE_ID: 'grp-456-abc',
        UPDATES_JSON: JSON.stringify([{ runtimeVersion: 'rt-123' }]),
        RUNTIME_VERSION: 'rt-123',
        MATCHED_BUILD_ID: 'build-111-222',
        MATCHED_BUILD_ARTIFACT_URL: apkUrl,
      });

      expect(output).toContain(
        `- **Base Preview Build**: \`build-11\` ([Download APK](${apkUrl}))`,
      );
      expect(output).toContain(
        '<summary>Scan QR code to install matching base preview APK</summary>',
      );
      expect(output).toContain(`\`\`\`text\n${renderQrUnicode(apkUrl)}\n\`\`\``);
      expect(output).not.toContain('api.qrserver.com');
    });

    it('renders Base Preview Build safely when MATCHED_BUILD_ARTIFACT_URL is set without MATCHED_BUILD_ID', () => {
      const apkUrl =
        'https://expo.dev/artifacts/eas/SZmfWwdkEbW3qbWvEKQg5tD-bzcRjvpwbkCf9A1qgqM.apk';
      const output = body({
        UPDATE_ID: 'grp-456-abc',
        UPDATES_JSON: JSON.stringify([{ runtimeVersion: 'rt-123' }]),
        RUNTIME_VERSION: 'rt-123',
        MATCHED_BUILD_ID: '',
        MATCHED_BUILD_ARTIFACT_URL: apkUrl,
      });

      expect(output).toContain(`- **Base Preview Build**: [Download APK](${apkUrl})`);
      expect(output).toContain(
        '<summary>Scan QR code to install matching base preview APK</summary>',
      );
      expect(output).toContain(`\`\`\`text\n${renderQrUnicode(apkUrl)}\n\`\`\``);
      expect(output).not.toContain('[](https://');
      expect(output).not.toContain('api.qrserver.com');
    });
  });

  describe('deriveR2ArtifactUrl', () => {
    it('derives the default R2 APK URL from buildId and appVersion', () => {
      expect(deriveR2ArtifactUrl('bld-1234567890', '5.1.0', {})).toBe(
        'https://apk.christran.io/synx/synx-5.1.0-bld-1234.apk',
      );
    });

    it('omits version segment when appVersion is empty', () => {
      expect(deriveR2ArtifactUrl('bld-1234567890', '', {})).toBe(
        'https://apk.christran.io/synx/synx-bld-1234.apk',
      );
    });

    it('respects R2_APK_PUBLIC_BASE_URL and R2_APK_PREFIX overrides', () => {
      expect(
        deriveR2ArtifactUrl('bld-1234567890', '5.1.0', {
          R2_APK_PUBLIC_BASE_URL: 'https://cdn.example.com/',
          R2_APK_PREFIX: 'custom',
        }),
      ).toBe('https://cdn.example.com/custom/synx-5.1.0-bld-1234.apk');
    });

    it('returns an empty string when buildId is missing or whitespace', () => {
      expect(deriveR2ArtifactUrl('', '5.1.0', {})).toBe('');
      expect(deriveR2ArtifactUrl('   ', '5.1.0', {})).toBe('');
      expect(deriveR2ArtifactUrl(null, '5.1.0', {})).toBe('');
      expect(deriveR2ArtifactUrl(undefined, '5.1.0', {})).toBe('');
    });
  });

  describe('main() error and skip handling', () => {
    it('skips gracefully when SYNX_GITHUB_COMMENT_TOKEN is missing', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      await main({});
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('SYNX_GITHUB_COMMENT_TOKEN not set'),
      );
    });

    it('skips gracefully when COMMIT_SHA is missing', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      await main({ SYNX_GITHUB_COMMENT_TOKEN: 'dummy-token' });
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('No commit SHA'));
    });

    it('throws error when OTA update runtime mismatch occurs', async () => {
      // Mock global fetch to return dummy pulls and comments response
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
        async () =>
          new Response(
            JSON.stringify([
              {
                merged_at: '2026-11-08T00:00:00Z',
                number: 42,
                html_url: 'https://github.com/pull/42',
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      );

      await expect(
        main({
          SYNX_GITHUB_COMMENT_TOKEN: 'dummy-token',
          COMMIT_SHA: 'abc1234567890',
          UPDATE_ID: 'grp-mismatch',
          UPDATES_JSON: JSON.stringify([{ runtimeVersion: 'bad-hash' }]),
          FINGERPRINT_HASH: 'good-hash',
        }),
      ).rejects.toThrow(/OTA update runtime mismatch/);

      fetchSpy.mockRestore();
    });
  });

  describe('GitHub App JWT & installation token authentication (#189)', () => {
    it('normalizes escaped \\n sequences in PEM private keys', () => {
      const normalized = normalizePrivateKey('line1\\nline2\\nline3  ');
      expect(normalized).toBe('line1\nline2\nline3');
    });

    it('signs a valid RS256 JWT with issuer, iat, and exp claims', async () => {
      const { privateKey, publicKey } = await generateEphemeralRsaPemPair();
      const escapedPem = privateKey.replace(/\n/g, '\\n');
      const nowSec = 1_700_000_000;

      const jwt = createAppJwt('123456', escapedPem, nowSec);
      const parts = jwt.split('.');
      expect(parts).toHaveLength(3);

      const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      expect(header).toEqual({ alg: 'RS256', typ: 'JWT' });
      expect(payload).toEqual({
        iss: '123456',
        iat: nowSec - 60,
        exp: nowSec + 9 * 60,
      });

      const verifier = crypto.createVerify('RSA-SHA256');
      verifier.update(`${parts[0]}.${parts[1]}`);
      verifier.end();
      expect(verifier.verify(publicKey, Buffer.from(parts[2], 'base64url'))).toBe(true);
    });

    describe('mangled private key values from secret stores (ERR_OSSL_UNSUPPORTED)', () => {
      it('rebuilds a PEM whose newlines were collapsed into spaces', async () => {
        const { privateKey, publicKey } = await generateEphemeralRsaPemPair();
        const oneLine = privateKey.replace(/\n/g, ' ');

        const normalized = normalizePrivateKey(oneLine);
        expect(normalized.startsWith('-----BEGIN PRIVATE KEY-----\n')).toBe(true);
        expect(normalized.endsWith('\n-----END PRIVATE KEY-----')).toBe(true);
        expect(verifyJwtSignature(createAppJwt('123456', oneLine, 1_700_000_000), publicKey)).toBe(
          true,
        );
      });

      it('accepts a PEM with surrounding quotes, CRLF line endings, or escaped \\r\\n', async () => {
        const { privateKey, publicKey } = await generateEphemeralRsaPemPair();
        const variants = [
          `"${privateKey}"`,
          `'${privateKey}'`,
          privateKey.replace(/\n/g, '\r\n'),
          privateKey.replace(/\n/g, '\\r\\n'),
        ];
        for (const variant of variants) {
          expect(normalizePrivateKey(variant)).toBe(normalizePrivateKey(privateKey));
          expect(
            verifyJwtSignature(createAppJwt('123456', variant, 1_700_000_000), publicKey),
          ).toBe(true);
        }
      });

      it('decodes a base64-encoded PEM stored as a single line', async () => {
        const { privateKey, publicKey } = await generateEphemeralRsaPemPair();
        const encoded = Buffer.from(privateKey, 'utf8').toString('base64');

        expect(normalizePrivateKey(encoded)).toBe(normalizePrivateKey(privateKey));
        expect(verifyJwtSignature(createAppJwt('123456', encoded, 1_700_000_000), publicKey)).toBe(
          true,
        );
      });

      it("rebuilds a one-line PKCS#1 'RSA PRIVATE KEY' (GitHub's download format) without changing its label", async () => {
        const { privateKey, publicKey } = await generateEphemeralRsaPemPair();
        const pkcs1 = crypto
          .createPrivateKey(privateKey)
          .export({ type: 'pkcs1', format: 'pem' })
          .trim();
        const oneLine = pkcs1.replace(/\n/g, ' ');

        const normalized = normalizePrivateKey(oneLine);
        expect(normalized.startsWith('-----BEGIN RSA PRIVATE KEY-----\n')).toBe(true);
        expect(normalized).toBe(pkcs1);
        expect(verifyJwtSignature(createAppJwt('123456', oneLine, 1_700_000_000), publicKey)).toBe(
          true,
        );
      });

      it("throws a clear error that never echoes the secret when the key can't be parsed", () => {
        const garbage = '-----BEGIN PRIVATE KEY----- not-a-real-key-body -----END PRIVATE KEY-----';
        let caught: any;
        try {
          createAppJwt('123456', garbage, 1_700_000_000);
        } catch (err) {
          caught = err;
        }
        expect(caught?.code).toBe(INVALID_PRIVATE_KEY_CODE);
        expect(caught?.message).toContain(
          'GitHub App private key (SYNX_GITHUB_APP_PRIVATE_KEY) could not be parsed',
        );
        expect(caught?.message).not.toContain('not-a-real-key-body');

        expect(() => createAppJwt('123456', 'just-some-token-value', 1_700_000_000)).toThrow(
          /No '-----BEGIN \.\.\. PRIVATE KEY-----' marker was found/,
        );
      });
    });

    describe('EAS file-type environment variables', () => {
      it('reads the key from the file path EAS injects for file variables', async () => {
        const { privateKey } = await generateEphemeralRsaPemPair();
        const existsSync = vi.fn(
          (p: string) => p === '/home/expo/env/SYNX_GITHUB_APP_PRIVATE_KEY.pem',
        );
        const readFileSync = vi.fn(() => privateKey);
        const fakeFs = makeFakeFs({ existsSync, readFileSync });

        expect(loadPrivateKey('/home/expo/env/SYNX_GITHUB_APP_PRIVATE_KEY.pem', fakeFs)).toBe(
          privateKey,
        );
        expect(readFileSync).toHaveBeenCalledWith(
          '/home/expo/env/SYNX_GITHUB_APP_PRIVATE_KEY.pem',
          'utf8',
        );
      });

      it('returns PEM text and non-existent paths unchanged without touching the filesystem for PEMs', async () => {
        const { privateKey } = await generateEphemeralRsaPemPair();
        const existsSync = vi.fn(() => false);
        const readFileSync = vi.fn();
        const fakeFs = makeFakeFs({ existsSync, readFileSync });

        expect(loadPrivateKey(privateKey, fakeFs)).toBe(privateKey);
        expect(existsSync).not.toHaveBeenCalled();
        expect(loadPrivateKey('/missing/key.pem', fakeFs)).toBe('/missing/key.pem');
        expect(readFileSync).not.toHaveBeenCalled();
      });

      it('signs with a key loaded from a file path inside getInstallationToken', async () => {
        const { privateKey, publicKey } = await generateEphemeralRsaPemPair();
        const keyPath = '/home/expo/env/key.pem';
        const fakeFs = makeFakeFs({
          existsSync: vi.fn((p: string) => p === keyPath),
          readFileSync: vi.fn(() => privateKey),
        });
        const fetchMock = async (_input: RequestInfo | URL, init?: RequestInit) => {
          const authHeader =
            init?.headers &&
            typeof init.headers === 'object' &&
            !Array.isArray(init.headers) &&
            !(init.headers instanceof Headers)
              ? init.headers.Authorization
              : '';
          const jwt = (authHeader || '').replace('Bearer ', '');
          expect(verifyJwtSignature(jwt, publicKey)).toBe(true);
          return new Response(JSON.stringify({ token: 'ghs_from_file_key' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        };
        const fetchSpy = vi.fn(fetchMock);

        const auth = await getInstallationToken(
          {
            SYNX_GITHUB_APP_ID: '123456',
            SYNX_GITHUB_APP_PRIVATE_KEY: keyPath,
            SYNX_GITHUB_APP_INSTALLATION_ID: '999',
          },
          fetchSpy,
          fakeFs,
        );
        expect(auth).toEqual({ token: 'ghs_from_file_key', source: 'github-app' });
        expect(fetchSpy).toHaveBeenCalledWith(
          'https://api.github.com/app/installations/999/access_tokens',
          expect.objectContaining({ method: 'POST' }),
        );
      });
    });

    it('falls back to SYNX_GITHUB_COMMENT_TOKEN when the App private key is malformed', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const fetchMock = vi.fn<typeof fetch>();

      const auth = await getInstallationToken(
        {
          SYNX_GITHUB_APP_ID: '123456',
          SYNX_GITHUB_APP_PRIVATE_KEY:
            '-----BEGIN RSA PRIVATE KEY----- broken -----END RSA PRIVATE KEY-----',
          SYNX_GITHUB_COMMENT_TOKEN: 'pat-fallback-token',
        },
        fetchMock,
      );

      expect(auth).toEqual({ token: 'pat-fallback-token', source: 'pat' });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('Falling back to SYNX_GITHUB_COMMENT_TOKEN'),
      );
    });

    it('still fails loudly on a malformed App private key when no PAT fallback is configured', async () => {
      await expect(
        getInstallationToken(
          {
            SYNX_GITHUB_APP_ID: '123456',
            SYNX_GITHUB_APP_PRIVATE_KEY:
              '-----BEGIN RSA PRIVATE KEY----- broken -----END RSA PRIVATE KEY-----',
          },
          vi.fn<typeof fetch>(),
        ),
      ).rejects.toMatchObject({ code: INVALID_PRIVATE_KEY_CODE });
    });

    it('resolves installation dynamically and exchanges JWT for an installation token', async () => {
      const { privateKey } = await generateEphemeralRsaPemPair();
      const calls: { url: string; method?: string; auth?: string }[] = [];

      const mockFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const headers = init?.headers ? new Headers(init.headers) : new Headers();
        calls.push({ url, method: init?.method, auth: headers.get('Authorization') ?? undefined });

        if (url === 'https://api.github.com/repos/sYnVerse/sYnX/installation') {
          return new Response(JSON.stringify({ id: 987654 }), { status: 200 });
        }
        if (url === 'https://api.github.com/app/installations/987654/access_tokens') {
          return new Response(JSON.stringify({ token: 'ghs_app_install_tok' }), { status: 201 });
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      };

      const result = await getInstallationToken(
        {
          SYNX_GITHUB_APP_ID: '555111',
          SYNX_GITHUB_APP_PRIVATE_KEY: privateKey,
        },
        mockFetch,
      );

      expect(result).toEqual({ token: 'ghs_app_install_tok', source: 'github-app' });
      expect(calls).toHaveLength(2);
      expect(calls[0].method).toBe('GET');
      expect(calls[0].auth).toMatch(/^Bearer eyJ/);
      expect(calls[1].method).toBe('POST');
      expect(calls[1].auth).toBe(calls[0].auth);
    });

    it('uses static SYNX_GITHUB_APP_INSTALLATION_ID without calling /installation', async () => {
      const { privateKey } = await generateEphemeralRsaPemPair();
      const urls: string[] = [];

      const mockFetch = async (input: RequestInfo | URL) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        urls.push(url);
        return new Response(JSON.stringify({ token: 'ghs_static_tok' }), { status: 201 });
      };

      const result = await getInstallationToken(
        {
          GITHUB_APP_ID: '555111',
          GITHUB_APP_PRIVATE_KEY: privateKey,
          SYNX_GITHUB_APP_INSTALLATION_ID: '424242',
        },
        mockFetch,
      );

      expect(result).toEqual({ token: 'ghs_static_tok', source: 'github-app' });
      expect(urls).toEqual(['https://api.github.com/app/installations/424242/access_tokens']);
    });

    it('falls back to SYNX_GITHUB_COMMENT_TOKEN when App ID or key is absent', async () => {
      const mockFetch = vi.fn<typeof fetch>();
      const result = await getInstallationToken(
        {
          SYNX_GITHUB_APP_ID: '555111',
          SYNX_GITHUB_COMMENT_TOKEN: 'github_pat_fallback',
        },
        mockFetch,
      );

      expect(result).toEqual({ token: 'github_pat_fallback', source: 'pat' });
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('falls back to GITHUB_TOKEN when App credentials and SYNX_GITHUB_COMMENT_TOKEN are absent', async () => {
      const mockFetch = vi.fn<typeof fetch>();
      const result = await getInstallationToken(
        {
          GITHUB_TOKEN: 'ghs_actions_fallback',
        },
        mockFetch,
      );

      expect(result).toEqual({ token: 'ghs_actions_fallback', source: 'github-token' });
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('uses the exchanged installation token when posting PR comments in main()', async () => {
      const { privateKey } = await generateEphemeralRsaPemPair();
      const requestLog: { url: string; auth?: string }[] = [];

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const headers = init?.headers ? new Headers(init.headers) : new Headers();
        requestLog.push({ url, auth: headers.get('Authorization') ?? undefined });

        if (url === 'https://api.github.com/app/installations/777/access_tokens') {
          return new Response(JSON.stringify({ token: 'ghs_exchanged_token' }), { status: 201 });
        }
        if (url === 'https://api.github.com/repos/sYnVerse/sYnX/commits/deadbeef1234/pulls') {
          return new Response(JSON.stringify([{ number: 99, merged_at: '2026-11-20T00:00:00Z' }]), {
            status: 200,
          });
        }
        if (url === 'https://api.github.com/repos/sYnVerse/sYnX/issues/99/comments') {
          return new Response(
            JSON.stringify({ html_url: 'https://github.com/sYnVerse/sYnX/pull/99#issuecomment-1' }),
            { status: 201 },
          );
        }
        throw new Error(`Unexpected URL: ${url}`);
      });

      await main({
        SYNX_GITHUB_APP_ID: '12345',
        SYNX_GITHUB_APP_PRIVATE_KEY: privateKey,
        SYNX_GITHUB_APP_INSTALLATION_ID: '777',
        SYNX_GITHUB_COMMENT_TOKEN: 'pat-should-not-be-used',
        COMMIT_SHA: 'deadbeef1234',
        UPDATE_ID: 'grp-1',
        UPDATES_JSON: JSON.stringify([{ runtimeVersion: 'fp-1' }]),
        FINGERPRINT_HASH: 'fp-1',
      });

      expect(requestLog.map((r) => r.url)).toEqual([
        'https://api.github.com/app/installations/777/access_tokens',
        'https://api.github.com/repos/sYnVerse/sYnX/commits/deadbeef1234/pulls',
        'https://api.github.com/repos/sYnVerse/sYnX/issues/99/comments',
      ]);
      expect(requestLog[0].auth).toMatch(/^Bearer eyJ/);
      expect(requestLog[1].auth).toBe('Bearer ghs_exchanged_token');
      expect(requestLog[2].auth).toBe('Bearer ghs_exchanged_token');
      fetchSpy.mockRestore();
    });

    it('throws when GitHub App installation token exchange returns an HTTP error', async () => {
      const { privateKey } = await generateEphemeralRsaPemPair();
      const mockFetch = async () => new Response('Unauthorized', { status: 401 });

      await expect(
        getInstallationToken(
          {
            SYNX_GITHUB_APP_ID: '12345',
            SYNX_GITHUB_APP_PRIVATE_KEY: privateKey,
            SYNX_GITHUB_APP_INSTALLATION_ID: '777',
          },
          mockFetch,
        ),
      ).rejects.toThrow(/401 Unauthorized/);
    });

    it('derives R2 APK artifact URL when main() comments on an APK build', async () => {
      const expectedApkUrl = 'https://apk.christran.io/synx/synx-4.1.0-bld-900.apk';
      let postedComment = '';

      const fetchMock = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url === 'https://api.github.com/repos/sYnVerse/sYnX/commits/deadbeef1234/pulls') {
          return new Response(JSON.stringify([{ number: 312, merged_at: null }]), { status: 200 });
        }
        if (url === 'https://api.github.com/repos/sYnVerse/sYnX/issues/312/comments') {
          const parsedBody: unknown = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
          postedComment =
            parsedBody &&
            typeof parsedBody === 'object' &&
            'body' in parsedBody &&
            typeof parsedBody.body === 'string'
              ? parsedBody.body
              : '';
          return new Response(
            JSON.stringify({
              html_url: 'https://github.com/sYnVerse/sYnX/pull/312#issuecomment-1',
            }),
            { status: 201 },
          );
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      await main(
        {
          SYNX_GITHUB_COMMENT_TOKEN: 'ghp_test',
          COMMIT_SHA: 'deadbeef1234',
          BUILD_ID: 'bld-900',
          BUILD_STATUS: 'success',
          APP_VERSION: '4.1.0',
          APP_BUILD_VERSION: '32',
        },
        { fetchImpl: fetchMock },
      );

      expect(postedComment).toContain(`**[Download APK](${expectedApkUrl})**`);
      expect(postedComment).toContain(`\`\`\`text\n${renderQrUnicode(expectedApkUrl)}\n\`\`\``);
      expect(postedComment).not.toContain('api.qrserver.com');
      expect(postedComment).not.toContain('Expo Build');
    });

    it('derives MATCHED_BUILD_ID R2 artifact URL when main() comments on an OTA update', async () => {
      const expectedApkUrl = 'https://apk.christran.io/synx/synx-bld-matc.apk';
      let postedComment = '';

      const fetchMock = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url === 'https://api.github.com/repos/sYnVerse/sYnX/commits/deadbeef1234/pulls') {
          return new Response(JSON.stringify([{ number: 312, merged_at: null }]), { status: 200 });
        }
        if (url === 'https://api.github.com/repos/sYnVerse/sYnX/issues/312/comments') {
          const parsedBody: unknown = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
          postedComment =
            parsedBody &&
            typeof parsedBody === 'object' &&
            'body' in parsedBody &&
            typeof parsedBody.body === 'string'
              ? parsedBody.body
              : '';
          return new Response(
            JSON.stringify({
              html_url: 'https://github.com/sYnVerse/sYnX/pull/312#issuecomment-2',
            }),
            { status: 201 },
          );
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      await main(
        {
          SYNX_GITHUB_COMMENT_TOKEN: 'ghp_test',
          COMMIT_SHA: 'deadbeef1234',
          UPDATE_ID: 'grp-ota-1',
          UPDATES_JSON: JSON.stringify([{ runtimeVersion: 'fp-ota-1' }]),
          FINGERPRINT_HASH: 'fp-ota-1',
          MATCHED_BUILD_ID: 'bld-matched-1',
        },
        { fetchImpl: fetchMock },
      );

      expect(postedComment).toContain(
        `- **Base Preview Build**: \`bld-matc\` ([Download APK](${expectedApkUrl}))`,
      );
      expect(postedComment).toContain(
        '<summary>Scan QR code to install matching base preview APK</summary>',
      );
      expect(postedComment).toContain(`\`\`\`text\n${renderQrUnicode(expectedApkUrl)}\n\`\`\``);
      expect(postedComment).not.toContain('api.qrserver.com');
    });
  });
});
