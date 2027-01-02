/**
 * Pure helpers for the GitHub Actions Android preview release pipeline
 * (.github/workflows/mobile-android-preview.yml).
 *
 * Keeps mobile version gating, EAS CLI JSON parsing, fingerprint/runtime build
 * matching, and OTA vs. APK decision logic testable without network or Expo
 * credentials.
 */

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;
const MOBILE_APP_VERSION_RE =
  /^\s*export\s+const\s+MOBILE_APP_VERSION\s*=\s*(['"])(\d+\.\d+\.\d+)\1/m;
const WEAR_APP_VERSION_RE = /^\s*export\s+const\s+WEAR_APP_VERSION\s*=\s*(['"])(\d+\.\d+\.\d+)\1/m;

/**
 * Parses a strict `X.Y.Z` SemVer string into numeric `[major, minor, patch]` parts.
 *
 * @param {unknown} value
 * @returns {[number, number, number] | null}
 */
function parseSemVer(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const match = value.trim().match(SEMVER_RE);
  if (!match) {
    return null;
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/**
 * Extracts the SemVer string from `export const MOBILE_APP_VERSION = '...'`
 * (supporting single or double quotes). Returns `null` if missing or non-SemVer.
 *
 * @param {string | null | undefined} sourceText
 * @returns {string | null}
 */
export function parseMobileAppVersion(sourceText) {
  if (typeof sourceText !== 'string') {
    return null;
  }
  const match = sourceText.match(MOBILE_APP_VERSION_RE);
  return match ? match[2] : null;
}

/**
 * Extracts the SemVer string from `export const WEAR_APP_VERSION = '...'`
 * (supporting single or double quotes). Returns `null` if missing or non-SemVer.
 *
 * @param {string | null | undefined} sourceText
 * @returns {string | null}
 */
export function parseWearAppVersion(sourceText) {
  if (typeof sourceText !== 'string') {
    return null;
  }
  const match = sourceText.match(WEAR_APP_VERSION_RE);
  return match ? match[2] : null;
}

/**
 * Returns `true` when `currentVersion` is a valid SemVer (`X.Y.Z`) and either
 * `previousVersion` is null/empty or `currentVersion` is strictly greater than
 * `previousVersion` using numeric major/minor/patch comparison.
 *
 * @param {string | null | undefined} previousVersion
 * @param {string | null | undefined} currentVersion
 * @returns {boolean}
 */
export function isVersionIncrement(previousVersion, currentVersion) {
  const current = parseSemVer(currentVersion);
  if (!current) {
    return false;
  }

  if (previousVersion == null) {
    return true;
  }
  if (typeof previousVersion !== 'string') {
    return false;
  }

  const trimmedPrev = previousVersion.trim();
  if (!trimmedPrev) {
    return true;
  }

  const previous = parseSemVer(trimmedPrev);
  if (!previous) {
    return false;
  }

  for (let i = 0; i < 3; i++) {
    if (current[i] > previous[i]) return true;
    if (current[i] < previous[i]) return false;
  }

  return false;
}

/**
 * Coerces an untyped JS input (string, Buffer, primitive, nullish) to a trimmed string.
 *
 * @param {unknown} value
 * @returns {string}
 */
function toTrimmedString(value) {
  switch (typeof value) {
    case 'string':
      return value.trim();
    case 'number':
    case 'boolean':
    case 'bigint':
      return String(value).trim();
    default:
      return value instanceof Uint8Array ? new TextDecoder().decode(value).trim() : '';
  }
}

/**
 * Parses string or binary EAS CLI output as JSON while leaving pre-parsed objects untouched.
 *
 * @param {unknown} raw
 * @param {string} label
 * @returns {any}
 */
function parseRawEasOutput(raw, label) {
  return typeof raw === 'string' || raw instanceof Uint8Array ? parseJsonOutput(raw, label) : raw;
}

/**
 * Parses JSON output from an EAS CLI `--json` command.
 * Tolerates leading/trailing non-JSON log lines if EAS CLI prints notices
 * around a JSON array or object payload.
 *
 * @param {unknown} raw
 * @param {string} [label]
 * @returns {any}
 */
export function parseJsonOutput(raw, label = 'EAS CLI output') {
  const text = toTrimmedString(raw);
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
 * @param {unknown} fingerprintHash
 * @returns {Record<string, any> | null}
 */
export function findMatchingAndroidBuild(builds, fingerprintHash) {
  const target = toTrimmedString(fingerprintHash);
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
 * @param {unknown} raw
 * @param {unknown} [platform]
 * @returns {{ updateId: string, groupId: string, runtimeVersion: string, platform: string }}
 */
export function parseEasUpdateOutput(raw, platform = 'android') {
  const parsed = parseRawEasOutput(raw, 'eas update --json');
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

  const normalizedPlatform = toTrimmedString(platform).toLowerCase() || 'android';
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
 * @param {unknown} raw
 * @returns {{ buildId: string, status: string, runtimeVersion: string, appVersion: string, appBuildVersion: string }}
 */
export function parseEasBuildOutput(raw) {
  const parsed = parseRawEasOutput(raw, 'eas build --json');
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
 * @param {unknown} [params.mode] - "auto" | "ota" | "apk"
 * @param {unknown} [params.matchedBuildId]
 * @returns {"ota" | "apk"}
 */
export function resolveReleaseAction({ mode = 'auto', matchedBuildId = '' } = {}) {
  const normalized = toTrimmedString(mode).toLowerCase() || 'auto';
  if (normalized === 'ota') return 'ota';
  if (normalized === 'apk') return 'apk';
  return toTrimmedString(matchedBuildId) ? 'ota' : 'apk';
}

const VALID_PLAY_RELEASE_MODES = ['auto', 'ota', 'aab'];
const VALID_PLAY_RELEASE_STATUSES = ['draft', 'completed'];

const PLAY_SUBMIT_PROFILES = Object.freeze({
  internal: Object.freeze({
    completed: 'play-internal',
    draft: 'play-internal-draft',
  }),
  alpha: Object.freeze({
    completed: 'play-closed',
    draft: 'play-closed-draft',
  }),
  beta: Object.freeze({
    completed: 'play-open',
    draft: 'play-open-draft',
  }),
  production: Object.freeze({
    completed: 'production',
    draft: 'play-production-draft',
  }),
});

const WEAR_PLAY_SUBMIT_PROFILES = Object.freeze({
  'wear:internal': Object.freeze({
    completed: 'wear-play-internal',
    draft: 'wear-play-internal-draft',
  }),
  'wear:alpha': Object.freeze({
    completed: 'wear-play-closed',
    draft: 'wear-play-closed-draft',
  }),
  'wear:production': Object.freeze({
    completed: 'wear-play-production',
    draft: 'wear-play-production-draft',
  }),
});

/**
 * Looks up an own property on a plain object, returning `null` if absent.
 *
 * @template T
 * @param {Record<string, T>} map
 * @param {string} key
 * @returns {T | null}
 */
function getOwnEntry(map, key) {
  return Object.hasOwn(map, key) ? map[key] : null;
}

/**
 * Resolves a track and release status against a submit profile table.
 *
 * @param {Record<string, Record<string, string>>} profileMap
 * @param {object} [params]
 * @param {unknown} [params.track]
 * @param {unknown} [params.releaseStatus]
 * @param {string} [trackLabel]
 * @returns {string}
 */
function resolveSubmitProfile(
  profileMap,
  { track, releaseStatus } = {},
  trackLabel = 'Google Play',
) {
  const normalizedTrack = toTrimmedString(track).toLowerCase();
  const trackProfiles = getOwnEntry(profileMap, normalizedTrack);
  if (!trackProfiles) {
    const validTracks = Object.keys(profileMap).join(', ');
    throw new Error(
      `Invalid ${trackLabel} track "${normalizedTrack}". Expected one of: ${validTracks}.`,
    );
  }

  const normalizedStatus = toTrimmedString(releaseStatus).toLowerCase();
  if (!VALID_PLAY_RELEASE_STATUSES.includes(normalizedStatus)) {
    throw new Error(
      `Invalid Google Play release status "${normalizedStatus}". Expected one of: ${VALID_PLAY_RELEASE_STATUSES.join(', ')}.`,
    );
  }

  const profile = getOwnEntry(trackProfiles, normalizedStatus);
  if (!profile) {
    const supported = Object.keys(trackProfiles).join(', ');
    throw new Error(
      `No EAS submit profile is configured for track "${normalizedTrack}" with release_status "${normalizedStatus}". Supported release_status for "${normalizedTrack}": ${supported}.`,
    );
  }

  return profile;
}

/**
 * Resolves whether the Google Play release workflow should publish a
 * production-channel OTA update or build and submit an AAB.
 *
 * @param {object} [params]
 * @param {unknown} [params.mode] - "auto" | "ota" | "aab"
 * @param {unknown} [params.matchedBuildId]
 * @returns {"ota" | "aab"}
 */
export function resolvePlayReleaseAction({ mode = 'auto', matchedBuildId = '' } = {}) {
  const normalized = toTrimmedString(mode).toLowerCase() || 'auto';
  if (!VALID_PLAY_RELEASE_MODES.includes(normalized)) {
    throw new Error(
      `Invalid Play release mode "${normalized}". Expected one of: ${VALID_PLAY_RELEASE_MODES.join(', ')}.`,
    );
  }
  if (normalized === 'ota') return 'ota';
  if (normalized === 'aab') return 'aab';
  return toTrimmedString(matchedBuildId) ? 'ota' : 'aab';
}

/**
 * Maps a Google Play track and release status to its configured `mobile/eas.json`
 * submit profile name. Throws when the track, status, or combination is invalid
 * or unconfigured so draft requests can never silently submit as completed.
 *
 * @param {object} [params]
 * @param {unknown} [params.track] - "internal" | "alpha" | "beta" | "production"
 * @param {unknown} [params.releaseStatus] - "draft" | "completed"
 * @returns {string}
 */
export function resolvePlaySubmitProfile(params = {}) {
  return resolveSubmitProfile(PLAY_SUBMIT_PROFILES, params, 'Google Play');
}

/**
 * Maps a Google Play Wear OS track (`wear:*`) and release status to its
 * configured `mobile/eas.json` submit profile name. Throws when the track,
 * status, or combination is invalid or unconfigured.
 *
 * @param {object} [params]
 * @param {unknown} [params.track] - "wear:internal" | "wear:alpha" | "wear:production"
 * @param {unknown} [params.releaseStatus] - "draft" | "completed"
 * @returns {string}
 */
export function resolveWearPlaySubmitProfile(params = {}) {
  return resolveSubmitProfile(WEAR_PLAY_SUBMIT_PROFILES, params, 'Google Play Wear OS');
}
