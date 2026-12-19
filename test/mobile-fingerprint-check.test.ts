import { describe, expect, it } from "vitest";
import {
  NATIVE_INSTALL_INPUTS,
  buildFingerprintSummary,
  formatFingerprintDiff,
  hasNativeInstallChanges,
} from "../.github/scripts/mobile-fingerprint-helpers.mjs";

describe("mobile-fingerprint-check helpers", () => {
  it("detects native install input changes that require a fresh npm ci worktree", () => {
    expect(NATIVE_INSTALL_INPUTS).toEqual([
      "package.json",
      "package-lock.json",
      "mobile/package.json",
      "mobile/scripts/patch-expo-widgets.js",
    ]);

    expect(hasNativeInstallChanges([])).toBe(false);
    expect(
      hasNativeInstallChanges([
        "mobile/src/screens/TasksScreen.tsx",
        "shared/deep-link.ts",
      ])
    ).toBe(false);

    expect(hasNativeInstallChanges(["package.json"])).toBe(true);
    expect(hasNativeInstallChanges(["package-lock.json"])).toBe(true);
    expect(hasNativeInstallChanges(["mobile/package.json"])).toBe(true);
    expect(hasNativeInstallChanges(["mobile\\scripts\\patch-expo-widgets.js"])).toBe(true);
  });

  it("formats @expo/fingerprint diff items cleanly", () => {
    expect(formatFingerprintDiff([])).toEqual([
      "(no individual source differences reported)",
    ]);

    expect(
      formatFingerprintDiff([
        {
          op: "changed",
          addedSource: {
            type: "file",
            filePath: "app.json",
            reasons: ["expoConfigExternalFile"],
          },
        },
        {
          op: "removed",
          removedSource: {
            type: "contents",
            id: "expoAutolinkingAndroid",
          },
        },
        {
          op: "added",
          addedSource: {
            type: "dir",
            reasons: ["bareNativeDir"],
          },
        },
      ])
    ).toEqual([
      "- changed: file:app.json [expoConfigExternalFile]",
      "- removed: contents:expoAutolinkingAndroid",
      "- added: dir:bareNativeDir",
    ]);
  });

  it("builds step summaries for unchanged and drifted fingerprints", () => {
    const unchanged = buildFingerprintSummary({
      baseHash: "abc123",
      headHash: "abc123",
    });
    expect(unchanged).toContain("## Android runtime fingerprint");
    expect(unchanged).toContain("abc123");
    expect(unchanged).toContain("OTA-only");

    const drifted = buildFingerprintSummary({
      baseHash: "base-1",
      headHash: "head-2",
      usedFreshInstall: true,
      diffItems: [
        {
          op: "changed",
          addedSource: {
            type: "file",
            filePath: "mobile/scripts/patch-expo-widgets.js",
            reasons: ["patch"],
          },
        },
      ],
    });
    expect(drifted).toContain("base-1");
    expect(drifted).toContain("head-2");
    expect(drifted).toContain("native Android APK build");
    expect(drifted).toContain("fresh `npm ci` worktree");
    expect(drifted).toContain("- changed: file:mobile/scripts/patch-expo-widgets.js [patch]");
  });
});
