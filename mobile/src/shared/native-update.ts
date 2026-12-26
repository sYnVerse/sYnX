/**
 * Native App Update & Runtime Fingerprint Compatibility
 *
 * Defines policies, comparison logic, and default floors for determining
 * when an installed native mobile binary must be upgraded because Over-The-Air
 * (OTA) updates are no longer served to its native runtime fingerprint.
 */

export type NativeUpdateReason =
  | "runtime_mismatch"
  | "version_below_minimum"
  | "build_below_minimum"
  | "build_behind_latest";

export interface NativePlatformConfig {
  /** Target / latest native app SemVer (e.g. "4.0.0") */
  latestVersion: string;
  /** Minimum supported native app SemVer (e.g. "4.0.0") */
  minVersion: string;
  /** Target / latest native build version code (e.g. 31 on Android) */
  latestBuildVersion?: number;
  /** Minimum required native build version code */
  minBuildVersion?: number;
  /** The runtime version (fingerprint) currently targeted by active EAS OTAs */
  latestRuntimeVersion?: string;
  /** Minimum acceptable runtime version */
  minRuntimeVersion?: string;
  /** Set of runtime versions still served OTAs (used when build number is unknown or below latest) */
  supportedRuntimeVersions?: string[];
  /** Explicit deny list of deprecated runtime versions */
  deprecatedRuntimeVersions?: string[];
  /** Destination link to download or install the native build (preview / generic) */
  downloadUrl: string;
  /** Optional https Play Store listing URL (production Android) */
  playStoreUrl?: string;
  /** Optional App Store numeric ID (production iOS) */
  appStoreId?: string;
  /** Optional iOS preview / TestFlight download URL */
  iosDownloadUrl?: string;
  /** Android applicationId used for market:// when a Play Store URL is configured */
  androidPackageId?: string;
  /** Whether the update is strictly blocking (prevents continuing in-app) */
  isBlocking?: boolean;
  /** User-facing explanation */
  message?: string;
}

export interface NativeUpdateClientContext {
  platform?: string | null;
  appVersion?: string | null;
  buildVersion?: string | number | null;
  runtimeVersion?: string | null;
}

export interface NativeUpdateEvaluation {
  updateRequired: boolean;
  isBlocking: boolean;
  reason: NativeUpdateReason | null;
  message: string | null;
  downloadUrl: string;
  latestVersion: string;
  latestBuildVersion?: number;
  latestRuntimeVersion?: string;
}

/** Default Android applicationId (only used when a Play Store URL is configured). */
export const DEFAULT_ANDROID_PACKAGE_ID = "io.christran.synx";

/** Stable Worker redirect that should point at the newest preview APK. */
export const ANDROID_DOWNLOAD_REDIRECT_URL = "https://synx.christran.io/download/android";

/** 24-hour backoff when the user taps "Later" / dismisses the update banner. */
export const NATIVE_UPDATE_DISMISS_BACKOFF_MS = 24 * 60 * 60 * 1000;

/** Storage key for recording the epoch ms when user dismissed the prompt. */
export const NATIVE_UPDATE_DISMISSED_AT_KEY = "synx_native_update_dismissed_at";

/**
 * Floor for native 4.0.0. Android versionCode / nativeBuildVersion 31 is the
 * first 4.0.0 binary; builds below this (including 3.9.0 / build 30) must update.
 */
export const NATIVE_UPDATE_FLOOR_VERSION = "4.0.0";
export const NATIVE_UPDATE_FLOOR_BUILD_VERSION = 31;

export const DEFAULT_NATIVE_UPDATE_CONFIG: Record<string, NativePlatformConfig> = {
  android: {
    latestVersion: NATIVE_UPDATE_FLOOR_VERSION,
    minVersion: NATIVE_UPDATE_FLOOR_VERSION,
    latestBuildVersion: NATIVE_UPDATE_FLOOR_BUILD_VERSION,
    minBuildVersion: NATIVE_UPDATE_FLOOR_BUILD_VERSION,
    downloadUrl: ANDROID_DOWNLOAD_REDIRECT_URL,
    androidPackageId: DEFAULT_ANDROID_PACKAGE_ID,
    isBlocking: true,
  },
  ios: {
    latestVersion: NATIVE_UPDATE_FLOOR_VERSION,
    minVersion: NATIVE_UPDATE_FLOOR_VERSION,
    downloadUrl: "https://synx.christran.io",
    // Soft prompt until APP_STORE_ID / IOS_DOWNLOAD_URL are configured; turn on
    // hard blocking with MOBILE_BLOCK_OUTDATED_BUILDS=true once a real iOS link exists.
    isBlocking: false,
  },
};

/**
 * Resolves effective platform config combining hardcoded defaults with Cloudflare environment overrides.
 */
export function resolveNativeUpdateConfig(
  platform: string = "android",
  env?: Record<string, string | undefined> | null
): NativePlatformConfig {
  const p = platform.toLowerCase() === "ios" ? "ios" : "android";
  const baseConfig = DEFAULT_NATIVE_UPDATE_CONFIG[p] || DEFAULT_NATIVE_UPDATE_CONFIG.android;

  const supportedRuntimesEnv = env?.MOBILE_SUPPORTED_RUNTIME_VERSIONS;
  const supportedRuntimeVersions = supportedRuntimesEnv
    ? supportedRuntimesEnv.split(",").map((s) => s.trim()).filter(Boolean)
    : baseConfig.supportedRuntimeVersions;

  const deprecatedRuntimesEnv = env?.MOBILE_DEPRECATED_RUNTIME_VERSIONS;
  const deprecatedRuntimeVersions = deprecatedRuntimesEnv
    ? deprecatedRuntimesEnv.split(",").map((s) => s.trim()).filter(Boolean)
    : baseConfig.deprecatedRuntimeVersions;

  const playStoreUrl = env?.PLAY_STORE_URL || env?.ANDROID_PLAY_STORE_URL || baseConfig.playStoreUrl;
  const appStoreId = env?.APP_STORE_ID || env?.IOS_APP_STORE_ID || baseConfig.appStoreId;
  const rawIosDownloadUrl = env?.IOS_DOWNLOAD_URL || baseConfig.iosDownloadUrl;
  const iosDownloadUrl = isAllowedIosUpdateUrl(rawIosDownloadUrl)
    ? rawIosDownloadUrl.trim()
    : undefined;
  const androidPackageId =
    env?.ANDROID_PACKAGE_ID || baseConfig.androidPackageId || DEFAULT_ANDROID_PACKAGE_ID;

  const platformDownloadUrl =
    p === "ios"
      ? iosDownloadUrl || baseConfig.downloadUrl
      : env?.ANDROID_DOWNLOAD_URL || env?.MOBILE_DOWNLOAD_URL || baseConfig.downloadUrl;

  return {
    ...baseConfig,
    latestVersion: env?.MOBILE_LATEST_APP_VERSION || baseConfig.latestVersion,
    minVersion: env?.MOBILE_MIN_APP_VERSION || baseConfig.minVersion,
    latestBuildVersion: env?.MOBILE_LATEST_BUILD_VERSION
      ? parseInt(env.MOBILE_LATEST_BUILD_VERSION, 10)
      : baseConfig.latestBuildVersion,
    minBuildVersion: env?.MOBILE_MIN_BUILD_VERSION
      ? parseInt(env.MOBILE_MIN_BUILD_VERSION, 10)
      : baseConfig.minBuildVersion,
    latestRuntimeVersion: env?.MOBILE_LATEST_RUNTIME_VERSION || baseConfig.latestRuntimeVersion,
    minRuntimeVersion: env?.MOBILE_MIN_RUNTIME_VERSION || baseConfig.minRuntimeVersion,
    supportedRuntimeVersions,
    deprecatedRuntimeVersions,
    downloadUrl: platformDownloadUrl,
    playStoreUrl,
    appStoreId,
    iosDownloadUrl,
    androidPackageId,
    isBlocking:
      env?.MOBILE_BLOCK_OUTDATED_BUILDS === "true"
        ? true
        : env?.MOBILE_BLOCK_OUTDATED_BUILDS === "false"
          ? false
          : Boolean(baseConfig.isBlocking),
    message: env?.MOBILE_UPDATE_MESSAGE || baseConfig.message,
  };
}

/**
 * Parses a semantic version string (e.g. "3.8.0" or "v3.8.0") into [major, minor, patch].
 */
export function parseSemVer(v: string | null | undefined): [number, number, number] | null {
  if (!v || typeof v !== "string") return null;
  const clean = v.trim().replace(/^v/, "");
  const match = clean.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return [parseInt(match[1], 10), parseInt(match[2], 10), parseInt(match[3], 10)];
}

/**
 * Compares two SemVer strings.
 * Returns 1 if a > b, -1 if a < b, and 0 if equal or unparseable.
 */
export function compareSemVer(a: string | null | undefined, b: string | null | undefined): number {
  const pa = parseSemVer(a);
  const pb = parseSemVer(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

/**
 * Parses an integer build number / versionCode from a number or string.
 * Handles pure numbers ("29" -> 29) and formatted versions ("3.7.2 (29)" -> 29).
 */
export function parseBuildNumber(v: string | number | null | undefined): number | null {
  if (v == null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? Math.floor(v) : null;
  const s = String(v).trim();
  const parenMatch = s.match(/\((\d+)\)/);
  if (parenMatch) {
    const num = parseInt(parenMatch[1], 10);
    return isNaN(num) ? null : num;
  }
  if (/^\d+$/.test(s)) {
    const num = parseInt(s, 10);
    return isNaN(num) ? null : num;
  }
  return null;
}

/**
 * Returns true if the dismiss backoff period (24 hours) is still active.
 */
export function isNativeUpdateDismissed(
  dismissedAt: number | null | undefined,
  now: number = Date.now()
): boolean {
  if (dismissedAt == null || Number.isNaN(dismissedAt)) {
    return false;
  }
  return now - dismissedAt < NATIVE_UPDATE_DISMISS_BACKOFF_MS;
}

function baseEvaluationFields(config: NativePlatformConfig, downloadUrl: string) {
  return {
    downloadUrl,
    latestVersion: config.latestVersion,
    latestBuildVersion: config.latestBuildVersion,
    latestRuntimeVersion: config.latestRuntimeVersion,
  };
}

/**
 * Pure evaluation function that determines if a native update is required
 * by checking SemVer floor, native build number (versionCode), and runtime fingerprint.
 *
 * Below the minimum: updateRequired with isBlocking from config.
 * At/above the minimum but behind latestBuildVersion: optional (non-blocking) update.
 */
export function checkNativeUpdateRequired(
  client: NativeUpdateClientContext,
  config: NativePlatformConfig
): NativeUpdateEvaluation {
  const defaultDownloadUrl = config.downloadUrl || ANDROID_DOWNLOAD_REDIRECT_URL;
  const latestVersion = config.latestVersion;
  const latestBuildVersion = config.latestBuildVersion;
  const latestRuntimeVersion = config.latestRuntimeVersion;
  const isBlocking = Boolean(config.isBlocking);
  const fields = baseEvaluationFields(config, defaultDownloadUrl);

  if (client.platform === "web") {
    return {
      updateRequired: false,
      isBlocking: false,
      reason: null,
      message: null,
      ...fields,
    };
  }

  // 1. Check SemVer floor
  if (client.appVersion && config.minVersion) {
    if (compareSemVer(client.appVersion, config.minVersion) < 0) {
      return {
        updateRequired: true,
        isBlocking,
        reason: "version_below_minimum",
        message:
          config.message ||
          `sYnX ${config.minVersion} or higher is required. Please install the latest native app build.`,
        ...fields,
      };
    }
  }

  // 2. Check native build number (e.g. Android versionCode)
  const parsedBuild = parseBuildNumber(client.buildVersion);
  if (parsedBuild != null && config.minBuildVersion != null) {
    if (parsedBuild < config.minBuildVersion) {
      return {
        updateRequired: true,
        isBlocking,
        reason: "build_below_minimum",
        message:
          config.message ||
          "A newer native build of sYnX is required. Please install the latest native app update.",
        ...fields,
      };
    }
  }

  // 3. Check runtime version (fingerprint) compatibility
  // Hashes have no natural ordering, so fingerprints are treated as allow/deny lists.
  // Unknown fingerprints on builds at or above the native floor are treated as OK.
  if (client.runtimeVersion && client.runtimeVersion !== "embedded") {
    // 3a. Explicit deny list: always requires update if matched
    if (config.deprecatedRuntimeVersions && config.deprecatedRuntimeVersions.includes(client.runtimeVersion)) {
      return {
        updateRequired: true,
        isBlocking,
        reason: "runtime_mismatch",
        message:
          config.message ||
          "A native app update is required. Over-The-Air updates are no longer supported on this build.",
        ...fields,
      };
    }

    // 3b. If build number / SemVer is below floor or unknown, check supportedRuntimeVersions
    const isAtOrAboveFloor =
      parsedBuild != null &&
      (config.minBuildVersion == null || parsedBuild >= config.minBuildVersion) &&
      (client.appVersion == null ||
        config.minVersion == null ||
        compareSemVer(client.appVersion, config.minVersion) >= 0);

    if (!isAtOrAboveFloor) {
      if (config.supportedRuntimeVersions && config.supportedRuntimeVersions.length > 0) {
        if (!config.supportedRuntimeVersions.includes(client.runtimeVersion)) {
          return {
            updateRequired: true,
            isBlocking,
            reason: "runtime_mismatch",
            message:
              config.message ||
              "A native app update is required. Over-The-Air updates are no longer supported on this build.",
            ...fields,
          };
        }
      } else if (config.latestRuntimeVersion && client.runtimeVersion !== config.latestRuntimeVersion) {
        return {
          updateRequired: true,
          isBlocking,
          reason: "runtime_mismatch",
          message:
            config.message ||
            "A native app update is required. Over-The-Air updates are no longer supported on this build.",
          ...fields,
        };
      }
    }
  }

  // 4. Optional update: at/above minimum but behind the latest native build or SemVer
  const isBuildBehindLatest =
    parsedBuild != null &&
    config.latestBuildVersion != null &&
    (config.minBuildVersion == null || parsedBuild >= config.minBuildVersion) &&
    parsedBuild < config.latestBuildVersion;

  const isVersionBehindLatest =
    Boolean(
      client.appVersion &&
        config.latestVersion &&
        parseSemVer(client.appVersion) &&
        parseSemVer(config.latestVersion) &&
        compareSemVer(client.appVersion, config.latestVersion) < 0
    ) &&
    (config.minBuildVersion == null || parsedBuild == null || parsedBuild >= config.minBuildVersion);

  if (isBuildBehindLatest || isVersionBehindLatest) {
    return {
      updateRequired: true,
      isBlocking: false,
      reason: "build_behind_latest",
      message:
        config.message ||
        "A newer native build of sYnX is available. Update when you can to keep receiving the latest fixes.",
      ...fields,
      latestVersion,
      latestBuildVersion,
      latestRuntimeVersion,
    };
  }

  return {
    updateRequired: false,
    isBlocking: false,
    reason: null,
    message: null,
    ...fields,
  };
}

export type NativeUpdateOpenAction =
  | { type: "open_urls"; urls: string[] }
  | { type: "message"; message: string };

export interface ResolveNativeUpdateOpenActionInput {
  platform: string;
  /** EAS Updates.channel (development | preview | production) */
  channel?: string | null;
  /** downloadUrl from the version API / evaluation */
  downloadUrl?: string | null;
  playStoreUrl?: string | null;
  appStoreId?: string | null;
  iosDownloadUrl?: string | null;
  androidPackageId?: string | null;
}

/**
 * Chooses what the Update button should open, by EAS channel and platform.
 * Never opens the Android APK link for iOS preview builds.
 */
export function resolveNativeUpdateOpenAction(
  input: ResolveNativeUpdateOpenActionInput
): NativeUpdateOpenAction {
  const platform = (input.platform || "android").toLowerCase() === "ios" ? "ios" : "android";
  const channel = (input.channel || "").toLowerCase();
  const packageId = input.androidPackageId || DEFAULT_ANDROID_PACKAGE_ID;

  if (channel === "development") {
    return {
      type: "message",
      message: "Development builds are not hard-blocked. Install a preview or production build to test store links.",
    };
  }

  if (channel === "preview" || channel === "") {
    if (platform === "ios") {
      const iosUrl = (input.iosDownloadUrl || "").trim();
      if (isAllowedIosUpdateUrl(iosUrl)) {
        return { type: "open_urls", urls: [iosUrl] };
      }
      return {
        type: "message",
        message:
          "An iOS update is required. Ask the sYnX maintainer for the latest TestFlight or App Store link.",
      };
    }
    const previewUrl = (input.downloadUrl || ANDROID_DOWNLOAD_REDIRECT_URL).trim();
    return { type: "open_urls", urls: [previewUrl || ANDROID_DOWNLOAD_REDIRECT_URL] };
  }

  // production (and any other non-preview channel)
  if (platform === "android") {
    const playStoreUrl = (input.playStoreUrl || "").trim();
    if (!playStoreUrl) {
      return {
        type: "message",
        message:
          "A native app update is required. The Play Store listing is not configured yet, so install the latest build from your sYnX maintainer.",
      };
    }
    const marketUrl = `market://details?id=${encodeURIComponent(packageId)}`;
    return { type: "open_urls", urls: [marketUrl, playStoreUrl] };
  }

  const appStoreId = (input.appStoreId || "").trim();
  if (!/^\d+$/.test(appStoreId)) {
    return {
      type: "message",
      message:
        "A native app update is required. The App Store listing is not configured yet, so install the latest build from the App Store.",
    };
  }
  return {
    type: "open_urls",
    urls: [
      `itms-apps://apps.apple.com/app/id${appStoreId}`,
      `https://apps.apple.com/app/id${appStoreId}`,
    ],
  };
}

/** JSON body returned with HTTP 426 Upgrade Required for outdated native clients. */
export interface UpgradeRequiredBody {
  code: "UPGRADE_REQUIRED";
  message: string;
  downloadUrl: string;
  isBlocking: boolean;
}

export function buildUpgradeRequiredBody(evaluation: NativeUpdateEvaluation): UpgradeRequiredBody {
  return {
    code: "UPGRADE_REQUIRED",
    message:
      evaluation.message ||
      "A native app update is required. Please install the latest native app build.",
    downloadUrl: evaluation.downloadUrl,
    isBlocking: evaluation.isBlocking,
  };
}

/** Paths that must keep returning 200 even when the client is outdated (3.9.0 compatibility). */
export function isNativeUpdateExemptPath(pathname: string): boolean {
  // Trim trailing slashes without a regex (avoids ReDoS on long "/.../" inputs).
  let path = pathname || "/";
  while (path.length > 1 && path.endsWith("/")) {
    path = path.slice(0, -1);
  }
  return path === "/api/v1/mobile/version" || path === "/download/android";
}

export const APP_UPDATE_NOTIFICATION_CHANNEL = "app_updates";
export const APP_UPDATE_NOTIFICATION_KIND_OTA = "ota_update";
export const APP_UPDATE_NOTIFICATION_KIND_NATIVE = "native_update";

export type MobileUpdateNotificationTap =
  | {
      kind: typeof APP_UPDATE_NOTIFICATION_KIND_OTA;
      notificationId: string;
      channel?: string;
      runtimeVersion?: string;
      updateId?: string;
    }
  | {
      kind: typeof APP_UPDATE_NOTIFICATION_KIND_NATIVE;
      notificationId: string;
      channel?: string;
      runtimeVersion?: string;
      downloadUrl?: string;
    };

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

/**
 * Returns true only for syntactically valid `https://` URLs with a non-empty host.
 * Used to validate native update download links on both the push notify endpoint
 * and the mobile tap handler before calling `Linking.openURL`.
 */
export function isHttpsUpdateUrl(value: unknown): value is string {
  const candidate = nonEmptyString(value);
  if (!candidate) return false;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "https:" && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

/**
 * Hosts a native update `downloadUrl` may point at: the Worker's own
 * `/download/android` redirect and the Cloudflare R2 APK custom domain. This is
 * the single place to add a host; both the push notify endpoint and the mobile
 * tap handler read it. An entry starting with `*.` matches subdomains only (not
 * the apex).
 */
export const UPDATE_DOWNLOAD_ALLOWED_HOSTS: readonly string[] = [
  "synx.christran.io",
  "apk.christran.io",
];

/** Returns true when `hostname` matches an entry of the update download host allowlist. */
export function isAllowedUpdateDownloadHost(
  hostname: unknown,
  allowedHosts: readonly string[] = UPDATE_DOWNLOAD_ALLOWED_HOSTS
): boolean {
  if (typeof hostname !== "string") return false;
  const host = hostname.trim().toLowerCase().replace(/\.$/, "");
  if (!host) return false;
  return allowedHosts.some((entry) => {
    const pattern = entry.trim().toLowerCase();
    if (!pattern) return false;
    if (pattern.startsWith("*.")) {
      const suffix = pattern.slice(1);
      return host.length > suffix.length && host.endsWith(suffix);
    }
    return host === pattern;
  });
}

/**
 * Hosts an iOS native update URL may point at (App Store and TestFlight only)
 * to comply with App Store Guideline 2.5.2 (no external binary sideloading).
 */
export const IOS_UPDATE_ALLOWED_HOSTS: readonly string[] = [
  "apps.apple.com",
  "itunes.apple.com",
  "testflight.apple.com",
];

const IOS_STORE_ONLY_HOSTS: readonly string[] = [
  "apps.apple.com",
  "itunes.apple.com",
];

const BLOCKED_IOS_BINARY_EXT_RE = /\.(ipa|apk|zip|plist)$/i;

function hasForbiddenUrlParts(parsed: URL): boolean {
  if (parsed.username) return true;
  if (parsed.password) return true;
  return Boolean(parsed.port);
}

/**
 * Returns true only for App Store (`https://apps.apple.com`, `https://itunes.apple.com`,
 * `itms-apps://apps.apple.com`, `itms-apps://itunes.apple.com`) or TestFlight
 * (`https://testflight.apple.com`) URLs without credentials, custom ports, or binary extensions.
 */
export function isAllowedIosUpdateUrl(value: unknown): value is string {
  const candidate = nonEmptyString(value);
  if (!candidate) return false;
  try {
    const parsed = new URL(candidate);
    if (hasForbiddenUrlParts(parsed)) return false;
    if (BLOCKED_IOS_BINARY_EXT_RE.test(parsed.pathname)) return false;
    if (parsed.protocol === "https:") {
      return isAllowedUpdateDownloadHost(parsed.hostname, IOS_UPDATE_ALLOWED_HOSTS);
    }
    if (parsed.protocol === "itms-apps:") {
      return isAllowedUpdateDownloadHost(parsed.hostname, IOS_STORE_ONLY_HOSTS);
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Returns true only for `https://` URLs on an allowed download host, with no
 * embedded credentials and no custom port. Used to validate native update
 * download links on the push notify endpoint and before `Linking.openURL`.
 */
export function isAllowedUpdateDownloadUrl(
  value: unknown,
  allowedHosts: readonly string[] = UPDATE_DOWNLOAD_ALLOWED_HOSTS
): value is string {
  const candidate = nonEmptyString(value);
  if (!candidate || !isHttpsUpdateUrl(candidate)) return false;
  try {
    const parsed = new URL(candidate);
    if (parsed.username || parsed.password || parsed.port) return false;
    return isAllowedUpdateDownloadHost(parsed.hostname, allowedHosts);
  } catch {
    return false;
  }
}

/**
 * Extracts OTA / native update navigation details when a user taps a push
 * notification dispatched by `/api/v1/mobile/update-notify`.
 */
export function extractMobileUpdateNotificationTap(
  rawEvent: unknown
): MobileUpdateNotificationTap | null {
  const root = asRecord(rawEvent);
  if (!root) return null;
  const event = typeof root.actionIdentifier === "string" ? root : asRecord(root.data);
  if (!event || !nonEmptyString(event.actionIdentifier)) return null;

  const notification = asRecord(event.notification);
  const request = asRecord(notification?.request);
  const content = asRecord(request?.content);
  let data = asRecord(content?.data);
  if (!data && typeof content?.dataString === "string") {
    try {
      data = asRecord(JSON.parse(content.dataString));
    } catch {
      data = null;
    }
  }
  if (!data) return null;

  const notificationId = typeof request?.identifier === "string" ? request.identifier : "";
  const channel = nonEmptyString(data.channel);
  const runtimeVersion = nonEmptyString(data.runtimeVersion);

  if (data.kind === APP_UPDATE_NOTIFICATION_KIND_OTA) {
    const updateId = nonEmptyString(data.updateId);
    return {
      kind: APP_UPDATE_NOTIFICATION_KIND_OTA,
      notificationId,
      ...(channel ? { channel } : {}),
      ...(runtimeVersion ? { runtimeVersion } : {}),
      ...(updateId ? { updateId } : {}),
    };
  }

  if (data.kind === APP_UPDATE_NOTIFICATION_KIND_NATIVE) {
    const downloadUrl = nonEmptyString(data.downloadUrl);
    return {
      kind: APP_UPDATE_NOTIFICATION_KIND_NATIVE,
      notificationId,
      ...(channel ? { channel } : {}),
      ...(runtimeVersion ? { runtimeVersion } : {}),
      ...(downloadUrl ? { downloadUrl } : {}),
    };
  }

  return null;
}

export function shouldShowSettingsUpdateBadge(input: {
  isUpdatePending: boolean;
  isNativeUpdateRequired: boolean;
}): boolean {
  return Boolean(input.isUpdatePending || input.isNativeUpdateRequired);
}

export function shouldShowPendingOtaToast(input: {
  isUpdatePending: boolean;
  pendingUpdateId: string | null | undefined;
  skippedUpdateId: string | null | undefined;
  isNativeBlocking?: boolean;
}): boolean {
  if (!input.isUpdatePending || input.isNativeBlocking) {
    return false;
  }
  const pendingId = nonEmptyString(input.pendingUpdateId);
  if (!pendingId) {
    return false;
  }
  const skippedId = nonEmptyString(input.skippedUpdateId);
  return !skippedId || skippedId !== pendingId;
}
