import { describe, expect, it } from 'vitest';
import workflowYaml from '../.github/workflows/mobile-android-preview.yml?raw';
import wearWorkflowYaml from '../.github/workflows/mobile-wear-preview.yml?raw';
import {
  findMatchingAndroidBuild,
  isVersionIncrement,
  parseEasBuildOutput,
  parseEasUpdateOutput,
  parseJsonOutput,
  parseMobileAppVersion,
  parseWearAppVersion,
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
});
