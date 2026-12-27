import { describe, expect, it } from "vitest";
import workflowYaml from "../.github/workflows/mobile-android-preview.yml?raw";
import {
  findMatchingAndroidBuild,
  parseEasBuildOutput,
  parseEasUpdateOutput,
  parseJsonOutput,
  resolveReleaseAction,
} from "../.github/scripts/mobile-eas-release-helpers.mjs";

describe("mobile-eas-release-helpers", () => {
  describe("parseJsonOutput", () => {
    it("parses plain JSON arrays and objects", () => {
      expect(parseJsonOutput('[{"id":"b1"}]')).toEqual([{ id: "b1" }]);
      expect(parseJsonOutput('{"id":"b2"}')).toEqual({ id: "b2" });
    });

    it("extracts JSON when EAS CLI emits leading or trailing notices", () => {
      const noisyArray = "Notice: updating cache\n[{\"id\":\"u1\",\"group\":\"g1\"}]\nDone.";
      expect(parseJsonOutput(noisyArray)).toEqual([{ id: "u1", group: "g1" }]);

      const noisyObj = "Warning: tip\n{\"id\":\"b3\",\"status\":\"FINISHED\"}\n";
      expect(parseJsonOutput(noisyObj)).toEqual({ id: "b3", status: "FINISHED" });
    });

    it("throws on empty or invalid output", () => {
      expect(() => parseJsonOutput("")).toThrow(/Empty/);
      expect(() => parseJsonOutput("no json here")).toThrow(/Failed to parse JSON/);
    });
  });

  describe("findMatchingAndroidBuild", () => {
    it("matches finished builds by runtimeVersion, fingerprintHash, or nested fingerprint.hash", () => {
      const builds = [
        { id: "in-progress", status: "IN_PROGRESS", runtimeVersion: "fp-1" },
        { id: "by-runtime", status: "FINISHED", runtimeVersion: "fp-1" },
        { id: "by-fp-hash", status: "FINISHED", fingerprintHash: "fp-2" },
        { id: "by-nested-fp", status: "FINISHED", fingerprint: { hash: "fp-3" } },
      ];

      expect(findMatchingAndroidBuild(builds, "fp-1")?.id).toBe("by-runtime");
      expect(findMatchingAndroidBuild(builds, "fp-2")?.id).toBe("by-fp-hash");
      expect(findMatchingAndroidBuild(builds, "fp-3")?.id).toBe("by-nested-fp");
      expect(findMatchingAndroidBuild(builds, "fp-missing")).toBeNull();
      expect(findMatchingAndroidBuild([], "fp-1")).toBeNull();
      expect(findMatchingAndroidBuild(builds, "")).toBeNull();
    });
  });

  describe("parseEasUpdateOutput", () => {
    it("extracts the Android group ID from an array of updates", () => {
      const raw = JSON.stringify([
        { id: "upd-ios", group: "grp-ios", platform: "ios", runtimeVersion: "fp-ios" },
        { id: "upd-and", group: "grp-and", platform: "android", runtimeVersion: "fp-and" },
      ]);

      expect(parseEasUpdateOutput(raw, "android")).toEqual({
        updateId: "grp-and",
        groupId: "grp-and",
        runtimeVersion: "fp-and",
        platform: "android",
      });
    });

    it("supports wrapped { updates: [...] } objects and falls back to id when group is absent", () => {
      expect(
        parseEasUpdateOutput({
          updates: [{ id: "upd-only", platform: "android", runtimeVersion: "fp-1" }],
        }),
      ).toEqual({
        updateId: "upd-only",
        groupId: "upd-only",
        runtimeVersion: "fp-1",
        platform: "android",
      });
    });

    it("throws when updates are missing or lack IDs", () => {
      expect(() => parseEasUpdateOutput([])).toThrow(/No updates found/);
      expect(() => parseEasUpdateOutput([{}])).toThrow(/Missing update\/group ID/);
    });
  });

  describe("parseEasBuildOutput", () => {
    it("extracts build metadata from either an object or a single-element array", () => {
      const build = {
        id: "build-123",
        status: "FINISHED",
        runtimeVersion: "fp-abc",
        appVersion: "5.6.1",
        appBuildVersion: 65,
      };

      expect(parseEasBuildOutput(JSON.stringify(build))).toEqual({
        buildId: "build-123",
        status: "FINISHED",
        runtimeVersion: "fp-abc",
        appVersion: "5.6.1",
        appBuildVersion: "65",
      });
      expect(parseEasBuildOutput([build]).buildId).toBe("build-123");
    });

    it("throws when build output is empty or missing id", () => {
      expect(() => parseEasBuildOutput([])).toThrow(/No build found/);
      expect(() => parseEasBuildOutput({ status: "FINISHED" })).toThrow(/Missing build id/);
    });
  });

  describe("resolveReleaseAction", () => {
    it("honors explicit modes and auto-selects based on matchedBuildId", () => {
      expect(resolveReleaseAction({ mode: "ota", matchedBuildId: "" })).toBe("ota");
      expect(resolveReleaseAction({ mode: "apk", matchedBuildId: "build-1" })).toBe("apk");
      expect(resolveReleaseAction({ mode: "auto", matchedBuildId: "build-1" })).toBe("ota");
      expect(resolveReleaseAction({ mode: "auto", matchedBuildId: "" })).toBe("apk");
      expect(resolveReleaseAction()).toBe("apk");
    });
  });

  describe("mobile-android-preview.yml skip guard", () => {
    function extractJobBlock(yamlText: string, jobName: string): string {
      const lines = yamlText.split("\n");
      const startIndex = lines.findIndex((line) => line === `  ${jobName}:`);
      expect(startIndex, `Expected job "${jobName}" in workflow`).toBeGreaterThanOrEqual(0);
      let endIndex = lines.length;
      for (let i = startIndex + 1; i < lines.length; i++) {
        if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[i])) {
          endIndex = i;
          break;
        }
      }
      return lines.slice(startIndex + 1, endIndex).join("\n");
    }

    function extractJobIf(jobBlock: string): string {
      const match = jobBlock.match(/^ {4}if:\s*(.+)$/m);
      expect(match, "Expected job-level `if:` condition").not.toBeNull();
      return match![1].trim().replace(/^\$\{\{\s*|\s*\}\}$/g, "");
    }

    it("guards push events with [eas skip] and [skip eas] while allowing workflow_dispatch", () => {
      const releaseIf = extractJobIf(extractJobBlock(workflowYaml, "release"));

      expect(releaseIf).toBe(
        "github.event_name != 'push' || (!contains(github.event.head_commit.message, '[eas skip]') && !contains(github.event.head_commit.message, '[skip eas]'))",
      );
    });

    it("skips post_publish automatically when release is skipped", () => {
      const postPublishBlock = extractJobBlock(workflowYaml, "post_publish");
      const postPublishIf = extractJobIf(postPublishBlock);

      expect(postPublishBlock).toMatch(/^ {4}needs:\n {6}- release$/m);
      expect(postPublishIf).not.toMatch(/\b(always|skipped|failure)\s*\(/i);
    });
  });
});
