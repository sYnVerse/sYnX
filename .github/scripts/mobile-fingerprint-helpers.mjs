export const NATIVE_INSTALL_INPUTS = [
  "package.json",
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
    const hasExplicitId = Boolean(source?.id || source?.filePath);
    const id =
      source?.id ??
      source?.filePath ??
      (Array.isArray(source?.reasons) && source.reasons.length > 0
        ? source.reasons.join(", ")
        : "unknown");
    const reasons =
      hasExplicitId && Array.isArray(source?.reasons) && source.reasons.length > 0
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
export function buildFingerprintSummary({
  baseHash,
  headHash,
  diffItems = [],
  usedFreshInstall = false,
}) {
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
