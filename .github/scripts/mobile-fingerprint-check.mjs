#!/usr/bin/env node
/**
 * Warning-only Android runtime fingerprint check for mobile CI.
 *
 * Compares @expo/fingerprint (platforms: ["android"]) between origin/main and
 * HEAD so reviewers see before merge whether a PR ships OTA-only or triggers a
 * native Android APK build.
 *
 * Accuracy note for postinstall (mobile/scripts/patch-expo-widgets.js):
 * If package-lock.json, mobile/package.json, or mobile/scripts/patch-expo-widgets.js
 * changed relative to origin/main, we run `npm ci` inside a temporary git worktree
 * for origin/main so its node_modules reflect origin/main's actual postinstall output.
 * Otherwise, we symlink the existing node_modules into the temp worktree so pure-JS
 * PRs finish in a few seconds.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "../..");
const require = createRequire(import.meta.url);

export const NATIVE_INSTALL_INPUTS = [
  "package-lock.json",
  "mobile/package.json",
  "mobile/scripts/patch-expo-widgets.js",
];

/**
 * Returns true if any changed file path affects installed native modules or
 * postinstall patches (requiring a fresh `npm ci` in the base worktree).
 */
export function hasNativeInstallChanges(changedFiles) {
  const normalized = new Set(
    changedFiles.map((f) => f.trim().replace(/\\/g, "/")).filter(Boolean)
  );
  return NATIVE_INSTALL_INPUTS.some((input) => normalized.has(input));
}

/**
 * Formats diff items from @expo/fingerprint's diffFingerprints output into a
 * concise, human-readable list of lines.
 */
export function formatFingerprintDiff(diffItems) {
  if (!Array.isArray(diffItems) || diffItems.length === 0) {
    return ["(no individual source differences reported)"];
  }

  return diffItems.map((item) => {
    const op = item?.op ?? "changed";
    const source = item?.addedSource ?? item?.removedSource ?? item?.source ?? {};
    const type = source?.type ?? "unknown";
    const id =
      source?.id ??
      source?.filePath ??
      (Array.isArray(source?.reasons) && source.reasons.length > 0
        ? source.reasons.join(", ")
        : "unknown");
    const reasons =
      Array.isArray(source?.reasons) && source.reasons.length > 0
        ? ` [${source.reasons.join(", ")}]`
        : "";
    return `- ${op}: ${type}:${id}${reasons}`;
  });
}

/**
 * Builds the Markdown section written to $GITHUB_STEP_SUMMARY.
 *
 * @param {object} params
 * @param {string} params.baseHash
 * @param {string} params.headHash
 * @param {Array<Record<string, any>>} [params.diffItems]
 * @param {boolean} [params.usedFreshInstall]
 */
export function buildFingerprintSummary({ baseHash, headHash, diffItems = [], usedFreshInstall = false }) {
  if (baseHash === headHash) {
    return [
      "## Android runtime fingerprint",
      "",
      `Android runtime fingerprint unchanged (\`${headHash}\`) — merging to \`main\` will ship **OTA-only**.`,
      "",
    ].join("\n");
  }

  const lines = [
    "## Android runtime fingerprint",
    "",
    `Android runtime fingerprint changed (\`${baseHash}\` → \`${headHash}\`). Merging to \`main\` will trigger a **native Android APK build** instead of an OTA update.`,
    "",
    usedFreshInstall
      ? "_Base fingerprint computed with a fresh `npm ci` worktree because native install inputs changed._"
      : "_Base fingerprint reused existing `node_modules` (no native install input changes detected)._",
    "",
    "### Changed sources",
    "",
    ...formatFingerprintDiff(diffItems),
    "",
  ];
  return lines.join("\n");
}

function runGit(args, options = {}) {
  return execFileSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  }).trim();
}

function symlinkIfExists(target, linkPath) {
  if (!fs.existsSync(target) || fs.existsSync(linkPath)) return;
  const type = process.platform === "win32" ? "junction" : "dir";
  fs.symlinkSync(target, linkPath, type);
}

function appendStepSummary(markdown) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  fs.appendFileSync(summaryPath, markdown, "utf8");
}

function loadExpoFingerprint() {
  const mobileDir = path.join(repoRoot, "mobile");
  return require(require.resolve("@expo/fingerprint", { paths: [mobileDir, repoRoot] }));
}

async function main() {
  const { createFingerprintAsync, diffFingerprints } = loadExpoFingerprint();
  const mobileDir = path.join(repoRoot, "mobile");

  runGit(["fetch", "--no-tags", "--depth=1", "origin", "main"]);

  const diffOutput = runGit(["diff", "--name-only", "origin/main...HEAD"]);
  const changedFiles = diffOutput ? diffOutput.split(/\r?\n/) : [];
  const needsFreshInstall = hasNativeInstallChanges(changedFiles);

  console.log(
    `Computing HEAD Android runtime fingerprint (needsFreshBaseInstall=${needsFreshInstall})...`
  );
  const headFingerprint = await createFingerprintAsync(mobileDir, {
    platforms: ["android"],
  });

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "synx-fp-base-"));
  const worktreeDir = path.join(tempRoot, "repo");
  let worktreeAdded = false;

  try {
    runGit(["worktree", "add", "--detach", worktreeDir, "origin/main"]);
    worktreeAdded = true;

    const baseMobileDir = path.join(worktreeDir, "mobile");
    if (needsFreshInstall) {
      console.log(
        "Native install inputs changed; running npm ci in temporary origin/main worktree..."
      );
      execFileSync("npm", ["ci", "--prefer-offline", "--no-audit", "--no-fund"], {
        cwd: worktreeDir,
        stdio: "inherit",
        shell: process.platform === "win32",
      });
    } else {
      symlinkIfExists(path.join(repoRoot, "node_modules"), path.join(worktreeDir, "node_modules"));
      symlinkIfExists(path.join(mobileDir, "node_modules"), path.join(baseMobileDir, "node_modules"));
    }

    console.log("Computing origin/main Android runtime fingerprint...");
    const baseFingerprint = await createFingerprintAsync(baseMobileDir, {
      platforms: ["android"],
    });

    if (baseFingerprint.hash === headFingerprint.hash) {
      const msg = `Android runtime fingerprint unchanged (${headFingerprint.hash}) — merging to main will ship OTA-only.`;
      console.log(msg);
      appendStepSummary(
        buildFingerprintSummary({
          baseHash: baseFingerprint.hash,
          headHash: headFingerprint.hash,
          usedFreshInstall: needsFreshInstall,
        })
      );
      return;
    }

    const diffItems = diffFingerprints(baseFingerprint, headFingerprint);
    const formattedLines = formatFingerprintDiff(diffItems);
    console.log(
      `::warning::Android runtime fingerprint changed (${baseFingerprint.hash} -> ${headFingerprint.hash}). Merging to main will trigger a native Android APK build instead of an OTA update.`
    );
    console.log("Changed sources:");
    for (const line of formattedLines) {
      console.log(`  ${line}`);
    }
    appendStepSummary(
      buildFingerprintSummary({
        baseHash: baseFingerprint.hash,
        headHash: headFingerprint.hash,
        diffItems,
        usedFreshInstall: needsFreshInstall,
      })
    );
  } finally {
    if (worktreeAdded) {
      try {
        runGit(["worktree", "remove", "--force", worktreeDir]);
      } catch (cleanupErr) {
        console.warn("Failed to remove temporary git worktree:", cleanupErr?.message ?? cleanupErr);
      }
    }
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch (rmErr) {
      console.warn("Failed to remove temporary fingerprint dir:", rmErr?.message ?? rmErr);
    }
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isEntrypoint) {
  main().catch((err) => {
    console.error("mobile-fingerprint-check failed:", err);
    process.exit(1);
  });
}
