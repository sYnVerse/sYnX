import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  inferReleaseMode,
  commitHashesMatch,
  formatGithubOutput,
  main,
} from '../mobile/scripts/resolve-eas-release.js';

function graphqlResponse(data: unknown) {
  return new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('resolve-eas-release script', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('inferReleaseMode', () => {
    it('respects explicit RELEASE_MODE', () => {
      expect(inferReleaseMode({ RELEASE_MODE: 'ota' })).toBe('ota');
      expect(inferReleaseMode({ RELEASE_MODE: 'APK' })).toBe('apk');
    });

    it('infers mode from explicit UPDATE_ID or BUILD_ID overrides', () => {
      expect(inferReleaseMode({ UPDATE_ID: 'grp-123' })).toBe('ota');
      expect(inferReleaseMode({ BUILD_ID: 'bld-456' })).toBe('apk');
    });

    it('infers mode from GitHub status context', () => {
      expect(
        inferReleaseMode({
          STATUS_CONTEXT: 'Android preview build / Publish OTA preview update (@chris-tran/synx)',
        }),
      ).toBe('ota');
      expect(
        inferReleaseMode({
          STATUS_CONTEXT: 'Android preview build / Build Android preview APK (@chris-tran/synx)',
        }),
      ).toBe('apk');
    });

    it('defaults to auto when nothing specific is provided', () => {
      expect(inferReleaseMode({})).toBe('auto');
    });
  });

  describe('commitHashesMatch', () => {
    it('matches exact and short commit SHAs (7+ chars)', () => {
      expect(commitHashesMatch('f2778bd1234567890', 'f2778bd1234567890')).toBe(true);
      expect(commitHashesMatch('f2778bd', 'F2778BD1234567890')).toBe(true);
      expect(commitHashesMatch('f2778b', 'f2778bd1234567890')).toBe(false);
      expect(commitHashesMatch('abc1234', 'def5678')).toBe(false);
    });
  });

  describe('formatGithubOutput', () => {
    it('formats single-line values as key=value lines', () => {
      expect(formatGithubOutput({ mode: 'ota', update_id: 'grp-1', build_id: '' })).toBe(
        'mode=ota\nupdate_id=grp-1\nbuild_id=\n',
      );
    });
  });

  describe('main() resolution', () => {
    it('resolves an OTA update by commit SHA, finds matching base build, and writes GITHUB_OUTPUT', async () => {
      const fs = await import('node:fs');
      const outputFile = `/tmp/eas-release-ota-${Date.now()}.txt`;
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}'));
        if (String(body.query).includes('ResolveBranchUpdates')) {
          return graphqlResponse({
            app: {
              byId: {
                updateBranchByName: {
                  updates: [
                    {
                      id: 'upd-other',
                      group: 'grp-other',
                      platform: 'ANDROID',
                      runtimeVersion: 'rt-other',
                      gitCommitHash: '1111111111111111',
                    },
                    {
                      id: 'upd-match',
                      group: 'grp-match-560',
                      platform: 'ANDROID',
                      runtimeVersion: 'rt-match-560',
                      gitCommitHash: 'f2778bdabcdef1234567890',
                    },
                  ],
                },
              },
            },
          });
        }
        if (String(body.query).includes('ResolveProjectBuilds')) {
          return graphqlResponse({
            app: {
              byId: {
                builds: [
                  {
                    id: 'bld-base-560',
                    platform: 'ANDROID',
                    status: 'FINISHED',
                    buildProfile: 'preview',
                    appVersion: '5.6.0',
                    appBuildVersion: '72',
                    runtimeVersion: 'rt-match-560',
                    gitCommitHash: 'aaaaaaa111111111',
                  },
                ],
              },
            },
          });
        }
        throw new Error(`Unexpected query: ${body.query}`);
      }) as unknown as typeof fetch;

      try {
        const result = await main(
          {
            EXPO_TOKEN: 'expo-test-token',
            COMMIT_SHA: 'f2778bd',
            STATUS_CONTEXT: 'Android preview build / Publish OTA preview update (@chris-tran/synx)',
            GITHUB_OUTPUT: outputFile,
          },
          fetchMock,
        );

        expect(result.mode).toBe('ota');
        expect(result.update_id).toBe('grp-match-560');
        expect(result.update_status).toBe('success');
        expect(result.runtime_version).toBe('rt-match-560');
        expect(result.fingerprint_hash).toBe('rt-match-560');
        expect(result.matched_build_id).toBe('bld-base-560');
        expect(result.matched_app_version).toBe('5.6.0');
        expect(result.matched_runtime_version).toBe('rt-match-560');
        expect(result.app_version).toBe('5.6.0');
        expect(result.app_build_version).toBe('72');
        expect(JSON.parse(result.updates_json)).toEqual([
          {
            id: 'upd-match',
            group: 'grp-match-560',
            runtimeVersion: 'rt-match-560',
            platform: 'android',
          },
        ]);

        const written = fs.readFileSync(outputFile, 'utf8');
        expect(written).toContain('mode=ota\n');
        expect(written).toContain('update_id=grp-match-560\n');
        expect(written).toContain('matched_build_id=bld-base-560\n');
        expect(logSpy).toHaveBeenCalled();
      } finally {
        if (fs.existsSync(outputFile)) fs.unlinkSync(outputFile);
      }
    });

    it('resolves an APK build by commit SHA', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}'));
        expect(String(body.query)).toContain('ResolveProjectBuilds');
        return graphqlResponse({
          app: {
            byId: {
              builds: [
                {
                  id: 'bld-new-apk',
                  platform: 'ANDROID',
                  status: 'FINISHED',
                  buildProfile: 'preview',
                  appVersion: '5.7.0',
                  appBuildVersion: '73',
                  runtimeVersion: 'rt-new-570',
                  gitCommitHash: 'deadbeef1234567890',
                },
              ],
            },
          },
        });
      }) as unknown as typeof fetch;

      const result = await main(
        {
          EXPO_TOKEN: 'expo-test-token',
          COMMIT_SHA: 'deadbeef1234567890',
          STATUS_CONTEXT: 'Android preview build / Build Android preview APK (@chris-tran/synx)',
        },
        fetchMock,
      );

      expect(result.mode).toBe('apk');
      expect(result.build_id).toBe('bld-new-apk');
      expect(result.build_status).toBe('success');
      expect(result.app_version).toBe('5.7.0');
      expect(result.app_build_version).toBe('73');
      expect(result.runtime_version).toBe('rt-new-570');
      expect(result.fingerprint_hash).toBe('rt-new-570');
      expect(result.update_id).toBe('');
    });

    it('supports explicit UPDATE_ID and BUILD_ID overrides', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});

      const otaFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}'));
        if (String(body.query).includes('ResolveBranchUpdates')) {
          return graphqlResponse({
            app: {
              byId: {
                updateBranchByName: {
                  updates: [
                    {
                      id: 'upd-override',
                      group: 'grp-override',
                      platform: 'ANDROID',
                      runtimeVersion: 'rt-ovr',
                      gitCommitHash: '9999999abcdef',
                    },
                  ],
                },
              },
            },
          });
        }
        return graphqlResponse({ app: { byId: { builds: [] } } });
      }) as unknown as typeof fetch;

      const otaResult = await main(
        {
          EXPO_TOKEN: 'expo-test-token',
          UPDATE_ID: 'grp-override',
        },
        otaFetch,
      );
      expect(otaResult.mode).toBe('ota');
      expect(otaResult.update_id).toBe('grp-override');
      expect(otaResult.commit_sha).toBe('9999999abcdef');

      const apkFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}'));
        expect(String(body.query)).toContain('ResolveBuildById');
        expect(body.variables).toEqual({ buildId: 'bld-explicit-1' });
        return graphqlResponse({
          builds: {
            byId: {
              id: 'bld-explicit-1',
              platform: 'ANDROID',
              status: 'FINISHED',
              appVersion: '5.6.0',
              appBuildVersion: '72',
              runtimeVersion: 'rt-explicit',
              gitCommitHash: 'abcdef1234567',
            },
          },
        });
      }) as unknown as typeof fetch;

      const apkResult = await main(
        {
          EXPO_TOKEN: 'expo-test-token',
          BUILD_ID: 'bld-explicit-1',
        },
        apkFetch,
      );
      expect(apkResult.mode).toBe('apk');
      expect(apkResult.build_id).toBe('bld-explicit-1');
      expect(apkResult.commit_sha).toBe('abcdef1234567');
    });

    it('falls back from OTA to APK in auto mode', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}'));
        if (String(body.query).includes('ResolveBranchUpdates')) {
          return graphqlResponse({ app: { byId: { updateBranchByName: { updates: [] } } } });
        }
        return graphqlResponse({
          app: {
            byId: {
              builds: [
                {
                  id: 'bld-auto-1',
                  platform: 'ANDROID',
                  status: 'FINISHED',
                  appVersion: '5.6.1',
                  appBuildVersion: '73',
                  runtimeVersion: 'rt-auto-1',
                  gitCommitHash: 'cafebabe123456',
                },
              ],
            },
          },
        });
      }) as unknown as typeof fetch;

      const result = await main(
        {
          EXPO_TOKEN: 'expo-test-token',
          COMMIT_SHA: 'cafebabe',
          RELEASE_MODE: 'auto',
        },
        fetchMock,
      );

      expect(result.mode).toBe('apk');
      expect(result.build_id).toBe('bld-auto-1');
    });

    it('throws clear errors when EXPO_TOKEN is missing or no release matches', async () => {
      await expect(main({ COMMIT_SHA: 'f2778bd' })).rejects.toThrow(/EXPO_TOKEN/);
      await expect(main({ EXPO_TOKEN: 'tok' })).rejects.toThrow(/COMMIT_SHA/);

      const emptyFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}'));
        if (String(body.query).includes('ResolveBranchUpdates')) {
          return graphqlResponse({ app: { byId: { updateBranchByName: { updates: [] } } } });
        }
        return graphqlResponse({ app: { byId: { builds: [] } } });
      }) as unknown as typeof fetch;

      await expect(
        main({ EXPO_TOKEN: 'tok', COMMIT_SHA: '0000000', RELEASE_MODE: 'ota' }, emptyFetch),
      ).rejects.toThrow(/No android EAS Update found/);

      await expect(
        main({ EXPO_TOKEN: 'tok', COMMIT_SHA: '0000000', RELEASE_MODE: 'apk' }, emptyFetch),
      ).rejects.toThrow(/No finished android EAS Build/);

      await expect(
        main({ EXPO_TOKEN: 'tok', COMMIT_SHA: '0000000', RELEASE_MODE: 'auto' }, emptyFetch),
      ).rejects.toThrow(/Could not resolve EAS release in auto mode/);
    });

    it('rejects non-FINISHED explicit builds', async () => {
      const fetchMock = vi.fn(async () =>
        graphqlResponse({
          builds: {
            byId: {
              id: 'bld-running',
              status: 'IN_PROGRESS',
            },
          },
        }),
      ) as unknown as typeof fetch;

      await expect(main({ EXPO_TOKEN: 'tok', BUILD_ID: 'bld-running' }, fetchMock)).rejects.toThrow(
        /IN_PROGRESS/,
      );
    });
  });
});
