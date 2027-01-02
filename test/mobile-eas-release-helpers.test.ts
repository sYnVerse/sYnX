import { describe, expect, it } from 'vitest';
import playWorkflowYaml from '../.github/workflows/mobile-android-play-release.yml?raw';
import workflowYaml from '../.github/workflows/mobile-android-preview.yml?raw';
import wearWorkflowYaml from '../.github/workflows/mobile-wear-preview.yml?raw';
import wearPlayWorkflowYaml from '../.github/workflows/mobile-wear-play-release.yml?raw';
import easJson from '../mobile/eas.json';
import rootEasJson from '../eas.json';
import mobileGitignore from '../mobile/.gitignore?raw';
import {
  findMatchingAndroidBuild,
  isVersionIncrement,
  parseEasBuildOutput,
  parseEasUpdateOutput,
  parseJsonOutput,
  parseMobileAppVersion,
  parseWearAppVersion,
  resolvePlayReleaseAction,
  resolvePlaySubmitProfile,
  resolveWearPlaySubmitProfile,
  resolveReleaseAction,
} from '../.github/scripts/mobile-eas-release-helpers.mjs';

describe('mobile-eas-release-helpers', () => {
  describe('parseJsonOutput', () => {
    it('parses plain JSON arrays and objects', () => {
      expect(parseJsonOutput('[{"id":"b1"}]')).toEqual([{ id: 'b1' }]);
      expect(parseJsonOutput('{"id":"b2"}')).toEqual({ id: 'b2' });
    });

    it('extracts JSON when EAS CLI emits leading or trailing notices', () => {
      const noisyArray = 'Notice: updating cache\n[{"id":"u1","group":"g1"}]\nDone.';
      expect(parseJsonOutput(noisyArray)).toEqual([{ id: 'u1', group: 'g1' }]);

      const noisyObj = 'Warning: tip\n{"id":"b3","status":"FINISHED"}\n';
      expect(parseJsonOutput(noisyObj)).toEqual({ id: 'b3', status: 'FINISHED' });
    });

    it('throws on empty or invalid output', () => {
      expect(() => parseJsonOutput('')).toThrow(/Empty/);
      expect(() => parseJsonOutput(null)).toThrow(/Empty/);
      expect(() => parseJsonOutput(undefined)).toThrow(/Empty/);
      expect(() => parseJsonOutput('no json here')).toThrow(/Failed to parse JSON/);
    });

    it('accepts Buffer input from child_process output', () => {
      expect(parseJsonOutput(Buffer.from('{"id":"from-buffer"}'))).toEqual({ id: 'from-buffer' });
    });
  });

  describe('findMatchingAndroidBuild', () => {
    it('matches finished builds by runtimeVersion, fingerprintHash, or nested fingerprint.hash', () => {
      const builds = [
        { id: 'in-progress', status: 'IN_PROGRESS', runtimeVersion: 'fp-1' },
        { id: 'by-runtime', status: 'FINISHED', runtimeVersion: 'fp-1' },
        { id: 'by-fp-hash', status: 'FINISHED', fingerprintHash: 'fp-2' },
        { id: 'by-nested-fp', status: 'FINISHED', fingerprint: { hash: 'fp-3' } },
      ];

      expect(findMatchingAndroidBuild(builds, 'fp-1')?.id).toBe('by-runtime');
      expect(findMatchingAndroidBuild(builds, 'fp-2')?.id).toBe('by-fp-hash');
      expect(findMatchingAndroidBuild(builds, 'fp-3')?.id).toBe('by-nested-fp');
      expect(findMatchingAndroidBuild(builds, 'fp-missing')).toBeNull();
      expect(findMatchingAndroidBuild([], 'fp-1')).toBeNull();
      expect(findMatchingAndroidBuild(builds, '')).toBeNull();
      expect(findMatchingAndroidBuild(builds, null)).toBeNull();
      expect(
        findMatchingAndroidBuild(
          [{ id: 'num-fp', status: 'FINISHED', fingerprintHash: '12345' }],
          12345,
        )?.id,
      ).toBe('num-fp');
    });
  });

  describe('parseEasUpdateOutput', () => {
    it('extracts the Android group ID from an array of updates', () => {
      const raw = JSON.stringify([
        { id: 'upd-ios', group: 'grp-ios', platform: 'ios', runtimeVersion: 'fp-ios' },
        { id: 'upd-and', group: 'grp-and', platform: 'android', runtimeVersion: 'fp-and' },
      ]);

      expect(parseEasUpdateOutput(raw, 'android')).toEqual({
        updateId: 'grp-and',
        groupId: 'grp-and',
        runtimeVersion: 'fp-and',
        platform: 'android',
      });
    });

    it('supports wrapped { updates: [...] } objects and falls back to id when group is absent', () => {
      expect(
        parseEasUpdateOutput({
          updates: [{ id: 'upd-only', platform: 'android', runtimeVersion: 'fp-1' }],
        }),
      ).toEqual({
        updateId: 'upd-only',
        groupId: 'upd-only',
        runtimeVersion: 'fp-1',
        platform: 'android',
      });
    });

    it('throws when updates are missing or lack IDs', () => {
      expect(() => parseEasUpdateOutput([])).toThrow(/No updates found/);
      expect(() => parseEasUpdateOutput([{}])).toThrow(/Missing update\/group ID/);
    });

    it('handles Buffer raw input and non-string platform fallback', () => {
      const buf = Buffer.from(
        JSON.stringify([
          { id: 'upd-buf', group: 'grp-buf', platform: 'android', runtimeVersion: 'fp-b' },
        ]),
      );
      expect(parseEasUpdateOutput(buf, null)).toEqual({
        updateId: 'grp-buf',
        groupId: 'grp-buf',
        runtimeVersion: 'fp-b',
        platform: 'android',
      });
    });
  });

  describe('parseEasBuildOutput', () => {
    it('extracts build metadata from either an object or a single-element array', () => {
      const build = {
        id: 'build-123',
        status: 'FINISHED',
        runtimeVersion: 'fp-abc',
        appVersion: '5.6.1',
        appBuildVersion: 65,
      };

      expect(parseEasBuildOutput(JSON.stringify(build))).toEqual({
        buildId: 'build-123',
        status: 'FINISHED',
        runtimeVersion: 'fp-abc',
        appVersion: '5.6.1',
        appBuildVersion: '65',
      });
      expect(parseEasBuildOutput([build]).buildId).toBe('build-123');
    });

    it('throws when build output is empty or missing id', () => {
      expect(() => parseEasBuildOutput([])).toThrow(/No build found/);
      expect(() => parseEasBuildOutput({ status: 'FINISHED' })).toThrow(/Missing build id/);
    });

    it('accepts Buffer input for build output', () => {
      const buf = Buffer.from(
        JSON.stringify({
          id: 'build-buf',
          status: 'FINISHED',
          runtimeVersion: 'fp-buf',
          appVersion: '5.10.0',
          appBuildVersion: 70,
        }),
      );
      expect(parseEasBuildOutput(buf).buildId).toBe('build-buf');
    });
  });

  describe('resolveReleaseAction', () => {
    it('honors explicit modes and auto-selects based on matchedBuildId', () => {
      expect(resolveReleaseAction({ mode: 'ota', matchedBuildId: '' })).toBe('ota');
      expect(resolveReleaseAction({ mode: 'apk', matchedBuildId: 'build-1' })).toBe('apk');
      expect(resolveReleaseAction({ mode: 'auto', matchedBuildId: 'build-1' })).toBe('ota');
      expect(resolveReleaseAction({ mode: 'auto', matchedBuildId: '' })).toBe('apk');
      expect(resolveReleaseAction({ mode: null, matchedBuildId: 12345 })).toBe('ota');
      expect(resolveReleaseAction({ mode: undefined, matchedBuildId: null })).toBe('apk');
      expect(resolveReleaseAction()).toBe('apk');
    });
  });

  describe('resolvePlayReleaseAction', () => {
    it('honors explicit modes and auto-selects ota vs aab based on matchedBuildId', () => {
      expect(resolvePlayReleaseAction({ mode: 'ota', matchedBuildId: '' })).toBe('ota');
      expect(resolvePlayReleaseAction({ mode: 'aab', matchedBuildId: 'build-1' })).toBe('aab');
      expect(resolvePlayReleaseAction({ mode: 'OTA', matchedBuildId: '' })).toBe('ota');
      expect(resolvePlayReleaseAction({ mode: ' AAB ', matchedBuildId: 'build-1' })).toBe('aab');
      expect(resolvePlayReleaseAction({ mode: 'auto', matchedBuildId: 'build-1' })).toBe('ota');
      expect(resolvePlayReleaseAction({ mode: 'auto', matchedBuildId: '' })).toBe('aab');
      expect(resolvePlayReleaseAction({ mode: null, matchedBuildId: 12345 })).toBe('ota');
      expect(resolvePlayReleaseAction({ mode: undefined, matchedBuildId: null })).toBe('aab');
      expect(resolvePlayReleaseAction()).toBe('aab');
    });

    it('rejects unsupported Play release modes (including apk)', () => {
      expect(() => resolvePlayReleaseAction({ mode: 'apk' })).toThrow(/Invalid Play release mode/);
      expect(() => resolvePlayReleaseAction({ mode: 'invalid' })).toThrow(
        /Invalid Play release mode/,
      );
    });
  });

  function assertSubmitProfilesMatchEasJson(
    resolver: (params: { track: string; releaseStatus: string }) => string,
    cases: ReadonlyArray<readonly [string, string, string]>,
  ) {
    expect(rootEasJson).toEqual(easJson);
    const submit = easJson.submit as Record<string, { android?: Record<string, string> }>;
    for (const [track, releaseStatus, profileName] of cases) {
      const resolved = resolver({ track, releaseStatus });
      expect(resolved).toBe(profileName);
      expect(submit[resolved]?.android).toEqual({
        serviceAccountKeyPath: './google-play-service-account.json',
        track,
        releaseStatus,
      });
    }
  }

  function extractWorkflowOnBlock(yamlText: string): string {
    const onBlockMatch = yamlText.match(/^on:\n([\s\S]*?)^permissions:/m);
    expect(onBlockMatch, 'Expected on: block').not.toBeNull();
    return onBlockMatch![1];
  }

  describe('resolvePlaySubmitProfile', () => {
    it('maps every (track, releaseStatus) dropdown combination to matching root and mobile eas.json submit profiles', () => {
      assertSubmitProfilesMatchEasJson(resolvePlaySubmitProfile, [
        ['internal', 'completed', 'play-internal'],
        ['internal', 'draft', 'play-internal-draft'],
        ['alpha', 'completed', 'play-closed'],
        ['alpha', 'draft', 'play-closed-draft'],
        ['beta', 'completed', 'play-open'],
        ['beta', 'draft', 'play-open-draft'],
        ['production', 'completed', 'production'],
        ['production', 'draft', 'play-production-draft'],
      ]);
    });

    it('normalizes casing and surrounding whitespace for track and releaseStatus', () => {
      expect(resolvePlaySubmitProfile({ track: ' ALPHA ', releaseStatus: ' Draft ' })).toBe(
        'play-closed-draft',
      );
      expect(resolvePlaySubmitProfile({ track: 'INTERNAL', releaseStatus: 'DRAFT' })).toBe(
        'play-internal-draft',
      );
      expect(resolvePlaySubmitProfile({ track: 'BETA', releaseStatus: 'DRAFT' })).toBe(
        'play-open-draft',
      );
      expect(resolvePlaySubmitProfile({ track: 'PRODUCTION', releaseStatus: 'COMPLETED' })).toBe(
        'production',
      );
    });

    it('throws for invalid or missing track and releaseStatus values', () => {
      expect(() => resolvePlaySubmitProfile({ track: '', releaseStatus: 'draft' })).toThrow(
        /Invalid Google Play track/,
      );
      expect(() => resolvePlaySubmitProfile({ track: 'nightly', releaseStatus: 'draft' })).toThrow(
        /Invalid Google Play track/,
      );
      expect(() =>
        resolvePlaySubmitProfile({ track: 'alpha', releaseStatus: 'inProgress' }),
      ).toThrow(/Invalid Google Play release status/);
      expect(() => resolvePlaySubmitProfile({ track: 'alpha', releaseStatus: '' })).toThrow(
        /Invalid Google Play release status/,
      );
      expect(() => resolvePlaySubmitProfile()).toThrow(/Invalid Google Play track/);
    });
  });

  describe('resolveWearPlaySubmitProfile', () => {
    it('maps every Wear OS (track, releaseStatus) combination to matching root and mobile eas.json submit profiles', () => {
      assertSubmitProfilesMatchEasJson(resolveWearPlaySubmitProfile, [
        ['wear:internal', 'completed', 'wear-play-internal'],
        ['wear:internal', 'draft', 'wear-play-internal-draft'],
        ['wear:alpha', 'completed', 'wear-play-closed'],
        ['wear:alpha', 'draft', 'wear-play-closed-draft'],
        ['wear:production', 'completed', 'wear-play-production'],
        ['wear:production', 'draft', 'wear-play-production-draft'],
      ]);
    });

    it('normalizes casing and surrounding whitespace for Wear OS track and releaseStatus', () => {
      expect(
        resolveWearPlaySubmitProfile({ track: ' WEAR:ALPHA ', releaseStatus: ' Draft ' }),
      ).toBe('wear-play-closed-draft');
      expect(resolveWearPlaySubmitProfile({ track: 'WEAR:INTERNAL', releaseStatus: 'DRAFT' })).toBe(
        'wear-play-internal-draft',
      );
      expect(
        resolveWearPlaySubmitProfile({ track: 'WEAR:PRODUCTION', releaseStatus: 'COMPLETED' }),
      ).toBe('wear-play-production');
    });

    it('throws for invalid or non-Wear tracks and invalid releaseStatus values', () => {
      expect(() =>
        resolveWearPlaySubmitProfile({ track: 'internal', releaseStatus: 'completed' }),
      ).toThrow(/Invalid Google Play Wear OS track/);
      expect(() =>
        resolveWearPlaySubmitProfile({ track: 'wear:beta', releaseStatus: 'draft' }),
      ).toThrow(/Invalid Google Play Wear OS track/);
      expect(() => resolveWearPlaySubmitProfile({ track: '', releaseStatus: 'draft' })).toThrow(
        /Invalid Google Play Wear OS track/,
      );
      expect(() =>
        resolveWearPlaySubmitProfile({ track: 'wear:alpha', releaseStatus: 'inProgress' }),
      ).toThrow(/Invalid Google Play release status/);
      expect(() =>
        resolveWearPlaySubmitProfile({ track: 'wear:alpha', releaseStatus: '' }),
      ).toThrow(/Invalid Google Play release status/);
      expect(() => resolveWearPlaySubmitProfile()).toThrow(/Invalid Google Play Wear OS track/);
    });
  });

  describe('mobile/eas.json and mobile/.gitignore Play release config', () => {
    it('configures Wear OS Play submit profiles with wear: track prefixes', () => {
      const submit = easJson.submit as Record<string, { android?: Record<string, string> }>;
      expect(submit['wear-play-internal']?.android).toEqual({
        serviceAccountKeyPath: './google-play-service-account.json',
        track: 'wear:internal',
        releaseStatus: 'completed',
      });
      expect(submit['wear-play-internal-draft']?.android).toEqual({
        serviceAccountKeyPath: './google-play-service-account.json',
        track: 'wear:internal',
        releaseStatus: 'draft',
      });
      expect(submit['wear-play-closed']?.android).toEqual({
        serviceAccountKeyPath: './google-play-service-account.json',
        track: 'wear:alpha',
        releaseStatus: 'completed',
      });
      expect(submit['wear-play-closed-draft']?.android).toEqual({
        serviceAccountKeyPath: './google-play-service-account.json',
        track: 'wear:alpha',
        releaseStatus: 'draft',
      });
      expect(submit['wear-play-production']?.android).toEqual({
        serviceAccountKeyPath: './google-play-service-account.json',
        track: 'wear:production',
        releaseStatus: 'completed',
      });
      expect(submit['wear-play-production-draft']?.android).toEqual({
        serviceAccountKeyPath: './google-play-service-account.json',
        track: 'wear:production',
        releaseStatus: 'draft',
      });
    });

    it('ignores google-play-service-account.json while keeping existing mobile ignores intact', () => {
      const lines = mobileGitignore.split('\n').map((line) => line.trim());
      for (const entry of [
        'node_modules/',
        'google-services.json',
        'google-play-service-account.json',
        '*.apk',
        '*.aab',
        '*.jks',
        '*.keystore',
        'wear/build/',
        'wear/.gradle/',
        'modules/*/android/build/',
        'modules/*/android/.gradle/',
      ]) {
        expect(lines).toContain(entry);
      }
    });
  });

  describe('parseMobileAppVersion', () => {
    it('extracts SemVer from single- or double-quoted MOBILE_APP_VERSION exports', () => {
      expect(parseMobileAppVersion("export const MOBILE_APP_VERSION = '5.9.1';\n")).toBe('5.9.1');
      expect(parseMobileAppVersion('export const MOBILE_APP_VERSION = "5.10.0";\n')).toBe('5.10.0');
      expect(parseMobileAppVersion("  export   const MOBILE_APP_VERSION='6.0.0'")).toBe('6.0.0');
    });

    it('ignores commented exports and returns null when missing or invalid', () => {
      expect(parseMobileAppVersion("// export const MOBILE_APP_VERSION = '1.2.3';")).toBeNull();
      expect(parseMobileAppVersion("export const MOBILE_APP_VERSION = 'v5.9.1';")).toBeNull();
      expect(parseMobileAppVersion("export const MOBILE_APP_VERSION = '5.9';")).toBeNull();
      expect(parseMobileAppVersion('export const OTHER = "1.2.3";')).toBeNull();
      expect(parseMobileAppVersion('')).toBeNull();
      expect(parseMobileAppVersion(null)).toBeNull();
    });
  });

  describe('parseWearAppVersion', () => {
    it('extracts SemVer from single- or double-quoted WEAR_APP_VERSION exports', () => {
      expect(parseWearAppVersion("export const WEAR_APP_VERSION = '1.0.0';\n")).toBe('1.0.0');
      expect(parseWearAppVersion('export const WEAR_APP_VERSION = "1.2.3";\n')).toBe('1.2.3');
      expect(parseWearAppVersion("  export   const WEAR_APP_VERSION='2.0.0'")).toBe('2.0.0');
    });

    it('ignores commented exports and returns null when missing or invalid', () => {
      expect(parseWearAppVersion("// export const WEAR_APP_VERSION = '1.0.0';")).toBeNull();
      expect(parseWearAppVersion("export const WEAR_APP_VERSION = 'v1.0.0';")).toBeNull();
      expect(parseWearAppVersion("export const WEAR_APP_VERSION = '1.0';")).toBeNull();
      expect(parseWearAppVersion("export const MOBILE_APP_VERSION = '5.9.2';")).toBeNull();
      expect(parseWearAppVersion('')).toBeNull();
      expect(parseWearAppVersion(null)).toBeNull();
    });
  });

  describe('isVersionIncrement', () => {
    it('returns true for numeric patch, minor, and major bumps', () => {
      expect(isVersionIncrement('5.9.1', '5.9.2')).toBe(true);
      expect(isVersionIncrement('5.9.9', '5.9.10')).toBe(true);
      expect(isVersionIncrement('5.9.1', '5.10.0')).toBe(true);
      expect(isVersionIncrement('5.9.1', '6.0.0')).toBe(true);
      expect(isVersionIncrement('9.9.9', '10.0.0')).toBe(true);
    });

    it('returns true when previousVersion is null or empty and currentVersion is valid SemVer', () => {
      expect(isVersionIncrement(null, '5.9.1')).toBe(true);
      expect(isVersionIncrement(undefined, '5.9.1')).toBe(true);
      expect(isVersionIncrement('', '5.9.1')).toBe(true);
      expect(isVersionIncrement('   ', '5.9.1')).toBe(true);
    });

    it('returns false for unchanged versions, downgrades, and invalid inputs', () => {
      expect(isVersionIncrement('5.9.1', '5.9.1')).toBe(false);
      expect(isVersionIncrement('5.9.2', '5.9.1')).toBe(false);
      expect(isVersionIncrement('5.10.0', '5.9.9')).toBe(false);
      expect(isVersionIncrement('6.0.0', '5.9.9')).toBe(false);
      expect(isVersionIncrement('5.9.1', null)).toBe(false);
      expect(isVersionIncrement('5.9.1', '')).toBe(false);
      expect(isVersionIncrement('5.9.1', 'v5.9.2')).toBe(false);
      expect(isVersionIncrement('5.9.1', '5.9.2-beta.1')).toBe(false);
      expect(isVersionIncrement('invalid', '5.9.2')).toBe(false);
      expect(isVersionIncrement(null, 'invalid')).toBe(false);
    });
  });

  describe('mobile-android-preview.yml version gate and skip guard', () => {
    function extractJobBlock(yamlText: string, jobName: string): string {
      const lines = yamlText.split('\n');
      const startIndex = lines.findIndex((line) => line === `  ${jobName}:`);
      expect(startIndex, `Expected job "${jobName}" in workflow`).toBeGreaterThanOrEqual(0);
      let endIndex = lines.length;
      for (let i = startIndex + 1; i < lines.length; i++) {
        if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[i])) {
          endIndex = i;
          break;
        }
      }
      return lines.slice(startIndex + 1, endIndex).join('\n');
    }

    function extractJobIf(jobBlock: string): string {
      const match = jobBlock.match(/^ {4}if:\s*(.+)$/m);
      expect(match, 'Expected job-level `if:` condition').not.toBeNull();
      return match![1].trim().replace(/^\$\{\{\s*|\s*\}\}$/g, '');
    }

    it('narrows push.paths strictly to shared/mobile-version.ts', () => {
      const pathsMatch = workflowYaml.match(/^ {4}paths:\n((?: {6}- .+\n?)+)/m);
      expect(pathsMatch, 'Expected on.push.paths list').not.toBeNull();
      const entries = pathsMatch![1]
        .trimEnd()
        .split('\n')
        .map((line) => line.replace(/^ {6}- /, '').replace(/^['"]|['"]$/g, ''));
      expect(entries).toEqual(['shared/mobile-version.ts']);
    });

    it('guards gate push events with [eas skip] and [skip eas] while allowing workflow_dispatch', () => {
      const gateBlock = extractJobBlock(workflowYaml, 'gate');
      const gateIf = extractJobIf(gateBlock);

      expect(gateIf).toBe(
        "github.event_name != 'push' || (!contains(github.event.head_commit.message, '[eas skip]') && !contains(github.event.head_commit.message, '[skip eas]'))",
      );
      expect(gateBlock).toMatch(/^ {4}outputs:\n {6}should_release:/m);
    });

    it('gates release on gate.outputs.should_release == true', () => {
      const releaseBlock = extractJobBlock(workflowYaml, 'release');
      const releaseIf = extractJobIf(releaseBlock);

      expect(releaseBlock).toMatch(/^ {4}needs:\n {6}- gate$/m);
      expect(releaseIf).toBe("needs.gate.outputs.should_release == 'true'");
    });

    it('skips post_publish automatically when gate or release is skipped', () => {
      const postPublishBlock = extractJobBlock(workflowYaml, 'post_publish');
      const postPublishIf = extractJobIf(postPublishBlock);

      expect(postPublishBlock).toMatch(/^ {4}needs:\n {6}- release$/m);
      expect(postPublishIf).not.toMatch(/\b(always|skipped|failure)\s*\(/i);
    });
  });

  describe('mobile-wear-preview.yml version gate and build job', () => {
    function extractJobBlock(yamlText: string, jobName: string): string {
      const lines = yamlText.split('\n');
      const startIndex = lines.findIndex((line) => line === `  ${jobName}:`);
      expect(startIndex, `Expected job "${jobName}" in workflow`).toBeGreaterThanOrEqual(0);
      let endIndex = lines.length;
      for (let i = startIndex + 1; i < lines.length; i++) {
        if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[i])) {
          endIndex = i;
          break;
        }
      }
      return lines.slice(startIndex + 1, endIndex).join('\n');
    }

    function extractJobIf(jobBlock: string): string {
      const match = jobBlock.match(/^ {4}if:\s*(.+)$/m);
      expect(match, 'Expected job-level `if:` condition').not.toBeNull();
      return match![1].trim().replace(/^\$\{\{\s*|\s*\}\}$/g, '');
    }

    it('narrows push.paths strictly to shared/wear-version.ts', () => {
      const pathsMatch = wearWorkflowYaml.match(/^ {4}paths:\n((?: {6}- .+\n?)+)/m);
      expect(pathsMatch, 'Expected on.push.paths list').not.toBeNull();
      const entries = pathsMatch![1]
        .trimEnd()
        .split('\n')
        .map((line) => line.replace(/^ {6}- /, '').replace(/^['"]|['"]$/g, ''));
      expect(entries).toEqual(['shared/wear-version.ts']);
    });

    it('guards gate push events with [eas skip] and [skip eas] while allowing workflow_dispatch', () => {
      const gateBlock = extractJobBlock(wearWorkflowYaml, 'gate');
      const gateIf = extractJobIf(gateBlock);

      expect(gateIf).toBe(
        "github.event_name != 'push' || (!contains(github.event.head_commit.message, '[eas skip]') && !contains(github.event.head_commit.message, '[skip eas]'))",
      );
      expect(gateBlock).toMatch(/^ {4}outputs:\n {6}should_release:/m);
      expect(gateBlock).toContain('wear_version: ${{ steps.check.outputs.wear_version }}');
    });

    it('gates build_wear on gate.outputs.should_release == true and does not invoke eas-post-publish.yml', () => {
      const buildBlock = extractJobBlock(wearWorkflowYaml, 'build_wear');
      const buildIf = extractJobIf(buildBlock);

      expect(buildBlock).toMatch(/^ {4}needs:\n {6}- gate$/m);
      expect(buildIf).toBe("needs.gate.outputs.should_release == 'true'");
      expect(buildBlock).toContain('--profile wear-preview');
      expect(buildBlock).toContain('parseEasBuildOutput');
      expect(wearWorkflowYaml).not.toMatch(
        /uses:\s*\.\/\.github\/workflows\/eas-post-publish\.yml/,
      );
    });
  });

  describe('mobile-android-play-release.yml workflow configuration', () => {
    it('triggers only on workflow_dispatch with mode, track, and release_status inputs', () => {
      const onBlock = extractWorkflowOnBlock(playWorkflowYaml);

      expect(onBlock).toContain('workflow_dispatch:');
      expect(onBlock).not.toMatch(/^ {2}push:/m);
      expect(onBlock).not.toMatch(/^ {2}pull_request:/m);
      expect(onBlock).toContain('default: auto');
      expect(onBlock).toContain('default: alpha');
      expect(onBlock).toContain('default: draft');
    });

    it('uses its own concurrency group, avoids eas-post-publish.yml, and always cleans up the key', () => {
      expect(playWorkflowYaml).toContain('group: mobile-android-play-release-${{ github.ref }}');
      expect(playWorkflowYaml).toContain('cancel-in-progress: false');
      expect(playWorkflowYaml).not.toMatch(
        /uses:\s*\.\/\.github\/workflows\/eas-post-publish\.yml/,
      );
      expect(playWorkflowYaml).toContain(
        '- name: Remove Google Play service account key\n        if: always()\n        run: rm -f mobile/google-play-service-account.json',
      );
      expect(playWorkflowYaml).toContain('0o600');
      expect(playWorkflowYaml).toContain('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_BASE64');
      expect(playWorkflowYaml).toContain(
        'eas-cli submit --platform android --profile "$SUBMIT_PROFILE" --id "$BUILD_ID" --non-interactive',
      );
    });

    it('fails fast on missing service account secret before building the AAB', () => {
      const validateIdx = playWorkflowYaml.indexOf('- id: validate_submit');
      const buildIdx = playWorkflowYaml.indexOf('- id: build_aab');
      const submitIdx = playWorkflowYaml.indexOf('- id: submit_play');

      expect(validateIdx).toBeGreaterThan(-1);
      expect(buildIdx).toBeGreaterThan(validateIdx);
      expect(submitIdx).toBeGreaterThan(buildIdx);
    });
  });

  describe('mobile-wear-play-release.yml workflow configuration', () => {
    it('triggers only on workflow_dispatch with track, release_status, skip_submit, and existing_build_id inputs', () => {
      const onBlock = extractWorkflowOnBlock(wearPlayWorkflowYaml);

      expect(onBlock).toContain('workflow_dispatch:');
      expect(onBlock).not.toMatch(/^ {2}push:/m);
      expect(onBlock).not.toMatch(/^ {2}pull_request:/m);
      expect(onBlock).toContain('default: wear:internal');
      expect(onBlock).toContain('default: completed');
      expect(onBlock).toContain('skip_submit:');
      expect(onBlock).toContain('default: false');
      expect(onBlock).toContain('existing_build_id:');
    });

    it('uses its own concurrency group, avoids eas-post-publish.yml, builds wear-production, and always cleans up the key', () => {
      expect(wearPlayWorkflowYaml).toContain('group: mobile-wear-play-release-${{ github.ref }}');
      expect(wearPlayWorkflowYaml).toContain('cancel-in-progress: false');
      expect(wearPlayWorkflowYaml).not.toMatch(
        /uses:\s*\.\/\.github\/workflows\/eas-post-publish\.yml/,
      );
      expect(wearPlayWorkflowYaml).toContain('parseWearAppVersion');
      expect(wearPlayWorkflowYaml).toContain('resolveWearPlaySubmitProfile');
      expect(wearPlayWorkflowYaml).toContain(
        'eas-cli build --platform android --profile wear-production --non-interactive --wait --json',
      );
      expect(wearPlayWorkflowYaml).toContain(
        'eas-cli submit --platform android --profile "$SUBMIT_PROFILE" --id "$BUILD_ID" --non-interactive',
      );
      expect(wearPlayWorkflowYaml).toContain('0o600');
      expect(wearPlayWorkflowYaml).toContain('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_BASE64');
      expect(wearPlayWorkflowYaml).toContain(
        '- name: Remove Google Play service account key\n        if: always()\n        run: rm -f mobile/google-play-service-account.json',
      );
    });

    it('validates secrets before building and supports skip_submit and existing_build_id', () => {
      const validateIdx = wearPlayWorkflowYaml.indexOf('- id: validate_submit');
      const buildIdx = wearPlayWorkflowYaml.indexOf('- id: build_wear');
      const submitIdx = wearPlayWorkflowYaml.indexOf('- id: submit_play');

      expect(validateIdx).toBeGreaterThan(-1);
      expect(buildIdx).toBeGreaterThan(validateIdx);
      expect(submitIdx).toBeGreaterThan(buildIdx);
      expect(wearPlayWorkflowYaml).toContain(
        "if: steps.validate_submit.outputs.existing_build_id == ''",
      );
      expect(wearPlayWorkflowYaml).toContain('if: inputs.skip_submit != true');
      expect(wearPlayWorkflowYaml).toContain('WEAR_APP_VERSION');
    });
  });
});
