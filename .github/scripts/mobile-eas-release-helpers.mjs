/**
 * Pure helpers for the GitHub Actions Android preview release pipeline
 * (.github/workflows/mobile-android-preview.yml).
 *
 * Keeps EAS CLI JSON parsing, fingerprint/runtime build matching, and
 * OTA vs. APK decision logic testable without network or Expo credentials.
 */

/**
 * Parses JSON output from an EAS CLI `--json` command.
 * Tolerates leading/trailing non-JSON log lines if EAS CLI prints notices
 * around a JSON array or object payload.
 *
 * @param {string} raw
 * @param {string} [label]
 * @returns {any}
 */
export function parseJsonOutput(raw, label = 'EAS CLI output') {
  const text = String(raw ?? '').trim();
  if (!text) {
    throw new Error(`Empty ${label}`);
  }

  try {
    return JSON.parse(text);
  } catch {
    const firstBrace = text.indexOf('{');
    const firstBracket = text.indexOf('[');
    let start = -1;
    let end = -1;

    if (firstBracket !== -1 && (firstBrace === -1 || firstBracket < firstBrace)) {
      start = firstBracket;
      end = text.lastIndexOf(']');
    } else if (firstBrace !== -1) {
      start = firstBrace;
      end = text.lastIndexOf('}');
    }

    if (start !== -1 && end > start) {
      return JSON.parse(text.slice(start, end + 1));
    }

    throw new Error(`Failed to parse JSON from ${label}`);
  }
}

/**
 * Finds the first finished Android preview build whose runtimeVersion or
 * fingerprint hash matches the computed Android fingerprintHash.
 *
 * @param {Array<Record<string, any>>} builds
 * @param {string} fingerprintHash
 * @returns {Record<string, any> | null}
 */
export function findMatchingAndroidBuild(builds, fingerprintHash) {
  const target = String(fingerprintHash ?? '').trim();
  if (!target || !Array.isArray(builds)) {
    return null;
  }

  for (const build of builds) {
    if (!build || typeof build !== 'object') continue;

    if (build.status && String(build.status).trim().toUpperCase() !== 'FINISHED') {
      continue;
    }

    const candidates = [build.runtimeVersion, build.fingerprintHash, build.fingerprint?.hash]
      .filter((value) => typeof value === 'string')
      .map((value) => value.trim())
      .filter(Boolean);

    if (candidates.includes(target)) {
      return build;
    }
  }

  return null;
}

/**
 * Extracts normalized update metadata from `eas update --json` output.
 * Supports an array of updates, an `{ updates: [...] }` wrapper, or a single object.
 *
 * @param {string | Array<Record<string, any>> | Record<string, any>} raw
 * @param {string} [platform]
 * @returns {{ updateId: string, groupId: string, runtimeVersion: string, platform: string }}
 */
export function parseEasUpdateOutput(raw, platform = 'android') {
  const parsed = typeof raw === 'string' ? parseJsonOutput(raw, 'eas update --json') : raw;
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.updates)
      ? parsed.updates
      : parsed && typeof parsed === 'object'
        ? [parsed]
        : [];

  if (list.length === 0) {
    throw new Error('No updates found in eas update --json output');
  }

  const normalizedPlatform = String(platform || 'android')
    .trim()
    .toLowerCase();
  const match =
    list.find(
      (entry) =>
        entry &&
        typeof entry === 'object' &&
        String(entry.platform || '')
          .trim()
          .toLowerCase() === normalizedPlatform,
    ) || list[0];

  const groupId = String(match?.group ?? match?.groupId ?? match?.id ?? '').trim();
  const updateId = groupId || String(match?.id ?? '').trim();
  if (!updateId) {
    throw new Error('Missing update/group ID in eas update --json output');
  }

  return {
    updateId,
    groupId: groupId || updateId,
    runtimeVersion: String(match?.runtimeVersion ?? '').trim(),
    platform: String(match?.platform ?? normalizedPlatform)
      .trim()
      .toLowerCase(),
  };
}

/**
 * Extracts normalized build metadata from `eas build --json` output.
 * Supports either a single build object or a 1-element array.
 *
 * @param {string | Array<Record<string, any>> | Record<string, any>} raw
 * @returns {{ buildId: string, status: string, runtimeVersion: string, appVersion: string, appBuildVersion: string }}
 */
export function parseEasBuildOutput(raw) {
  const parsed = typeof raw === 'string' ? parseJsonOutput(raw, 'eas build --json') : raw;
  const build = Array.isArray(parsed) ? parsed[0] : parsed;

  if (!build || typeof build !== 'object') {
    throw new Error('No build found in eas build --json output');
  }

  const buildId = String(build.id ?? '').trim();
  if (!buildId) {
    throw new Error('Missing build id in eas build --json output');
  }

  return {
    buildId,
    status: String(build.status ?? '').trim(),
    runtimeVersion: String(build.runtimeVersion ?? '').trim(),
    appVersion: String(build.appVersion ?? '').trim(),
    appBuildVersion: build.appBuildVersion != null ? String(build.appBuildVersion).trim() : '',
  };
}

/**
 * Resolves whether the workflow should publish an OTA update or build an APK.
 *
 * @param {object} params
 * @param {string} [params.mode] - "auto" | "ota" | "apk"
 * @param {string} [params.matchedBuildId]
 * @returns {"ota" | "apk"}
 */
export function resolveReleaseAction({ mode = 'auto', matchedBuildId = '' } = {}) {
  const normalized = String(mode || 'auto')
    .trim()
    .toLowerCase();
  if (normalized === 'ota') return 'ota';
  if (normalized === 'apk') return 'apk';
  return String(matchedBuildId || '').trim() ? 'ota' : 'apk';
}
