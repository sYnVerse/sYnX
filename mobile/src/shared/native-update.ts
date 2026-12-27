/**
 * Native App Update & Runtime Fingerprint Compatibility
 *
 * Defines policies, comparison logic, and default floors for determining
 * when an installed native mobile binary must be upgraded because Over-The-Air
 * (OTA) updates are no longer served to its native runtime fingerprint.
 */

import { isAllowedIosUpdateUrl } from './native-update-urls';

export {
  APP_UPDATE_NOTIFICATION_CHANNEL,
  APP_UPDATE_NOTIFICATION_KIND_OTA,
  APP_UPDATE_NOTIFICATION_KIND_NATIVE,
  UPDATE_DOWNLOAD_ALLOWED_HOSTS,
  IOS_UPDATE_ALLOWED_HOSTS,
  isHttpsUpdateUrl,
  isAllowedUpdateDownloadHost,
  isAllowedIosUpdateUrl,
  isAllowedUpdateDownloadUrl,
  extractMobileUpdateNotificationTap,
  shouldShowSettingsUpdateBadge,
  shouldShowPendingOtaToast,
  type MobileUpdateNotificationTap,
} from './native-update-urls';

export type NativeUpdateReason =
  | 'runtime_mismatch'
  | 'version_below_minimum'
  | 'build_below_minimum'
  | 'build_behind_latest';

export interface NativePlatformConfig {
  latestVersion: string;
  minVersion: string;
  latestBuildVersion?: number;
  minBuildVersion?: number;
  latestRuntimeVersion?: string;
  minRuntimeVersion?: string;
  supportedRuntimeVersions?: string[];
  deprecatedRuntimeVersions?: string[];
  downloadUrl: string;
  playStoreUrl?: string;
  appStoreId?: string;
  iosDownloadUrl?: string;
  androidPackageId?: string;
  isBlocking?: boolean;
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

export const DEFAULT_ANDROID_PACKAGE_ID = 'io.christran.synx';
export const ANDROID_DOWNLOAD_REDIRECT_URL = 'https://synx.christran.io/download/android';
export const NATIVE_UPDATE_DISMISS_BACKOFF_MS = 24 * 60 * 60 * 1000;
export const NATIVE_UPDATE_DISMISSED_AT_KEY = 'synx_native_update_dismissed_at';
export const NATIVE_UPDATE_FLOOR_VERSION = '4.0.0';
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
    downloadUrl: 'https://synx.christran.io',
    isBlocking: false,
  },
};

function parseCsvList(value: string | undefined, fallback?: string[]): string[] | undefined {
  return value
    ? value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : fallback;
}

function parseOptionalInt(value: string | undefined, fallback?: number): number | undefined {
  return value ? parseInt(value, 10) : fallback;
}

function resolveBlockingFlag(flag: string | undefined, fallback?: boolean): boolean {
  if (flag === 'true') return true;
  if (flag === 'false') return false;
  return Boolean(fallback);
}

/**
 * Resolves effective platform config combining hardcoded defaults with Cloudflare environment overrides.
 */
export function resolveNativeUpdateConfig(
  platform: string = 'android',
  env?: Record<string, string | undefined> | null,
): NativePlatformConfig {
  const isIos = platform.toLowerCase() === 'ios';
  const baseConfig =
    DEFAULT_NATIVE_UPDATE_CONFIG[isIos ? 'ios' : 'android'] ?? DEFAULT_NATIVE_UPDATE_CONFIG.android;
  const rawIosDownloadUrl = env?.IOS_DOWNLOAD_URL || baseConfig.iosDownloadUrl;
  const iosDownloadUrl = isAllowedIosUpdateUrl(rawIosDownloadUrl)
    ? rawIosDownloadUrl.trim()
    : undefined;

  return {
    ...baseConfig,
    latestVersion: env?.MOBILE_LATEST_APP_VERSION || baseConfig.latestVersion,
    minVersion: env?.MOBILE_MIN_APP_VERSION || baseConfig.minVersion,
    latestBuildVersion: parseOptionalInt(
      env?.MOBILE_LATEST_BUILD_VERSION,
      baseConfig.latestBuildVersion,
    ),
    minBuildVersion: parseOptionalInt(env?.MOBILE_MIN_BUILD_VERSION, baseConfig.minBuildVersion),
    latestRuntimeVersion: env?.MOBILE_LATEST_RUNTIME_VERSION || baseConfig.latestRuntimeVersion,
    minRuntimeVersion: env?.MOBILE_MIN_RUNTIME_VERSION || baseConfig.minRuntimeVersion,
    supportedRuntimeVersions: parseCsvList(
      env?.MOBILE_SUPPORTED_RUNTIME_VERSIONS,
      baseConfig.supportedRuntimeVersions,
    ),
    deprecatedRuntimeVersions: parseCsvList(
      env?.MOBILE_DEPRECATED_RUNTIME_VERSIONS,
      baseConfig.deprecatedRuntimeVersions,
    ),
    downloadUrl: isIos
      ? iosDownloadUrl || baseConfig.downloadUrl
      : env?.ANDROID_DOWNLOAD_URL || env?.MOBILE_DOWNLOAD_URL || baseConfig.downloadUrl,
    playStoreUrl: env?.PLAY_STORE_URL || env?.ANDROID_PLAY_STORE_URL || baseConfig.playStoreUrl,
    appStoreId: env?.APP_STORE_ID || env?.IOS_APP_STORE_ID || baseConfig.appStoreId,
    iosDownloadUrl,
    androidPackageId:
      env?.ANDROID_PACKAGE_ID || baseConfig.androidPackageId || DEFAULT_ANDROID_PACKAGE_ID,
    isBlocking: resolveBlockingFlag(env?.MOBILE_BLOCK_OUTDATED_BUILDS, baseConfig.isBlocking),
    message: env?.MOBILE_UPDATE_MESSAGE || baseConfig.message,
  };
}

/**
 * Parses a semantic version string (e.g. "3.8.0" or "v3.8.0") into [major, minor, patch].
 */
export function parseSemVer(v: string | null | undefined): [number, number, number] | null {
  if (!v || typeof v !== 'string') return null;
  const match = v
    .trim()
    .replace(/^v/, '')
    .match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return [parseInt(match[1], 10), parseInt(match[2], 10), parseInt(match[3], 10)];
}

/**
 * Compares two SemVer strings. Returns 1 if a > b, -1 if a < b, 0 if equal/unparseable.
 */
export function compareSemVer(a: string | null | undefined, b: string | null | undefined): number {
  const pa = parseSemVer(a);
  const pb = parseSemVer(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

/**
 * Parses an integer build number / versionCode from a number or string.
 */
export function parseBuildNumber(v: string | number | null | undefined): number | null {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.floor(v) : null;
  const s = String(v).trim();
  const parenMatch = s.match(/\((\d+)\)/);
  const digits = parenMatch ? parenMatch[1] : /^\d+$/.test(s) ? s : null;
  if (!digits) return null;
  const num = parseInt(digits, 10);
  return Number.isNaN(num) ? null : num;
}

/**
 * Returns true if the dismiss backoff period (24 hours) is still active.
 */
export function isNativeUpdateDismissed(
  dismissedAt: number | null | undefined,
  now: number = Date.now(),
): boolean {
  if (dismissedAt == null || Number.isNaN(dismissedAt)) return false;
  return now - dismissedAt < NATIVE_UPDATE_DISMISS_BACKOFF_MS;
}

function buildEvalResult(
  config: NativePlatformConfig,
  update: {
    required: boolean;
    isBlocking: boolean;
    reason: NativeUpdateReason | null;
    message: string | null;
  },
): NativeUpdateEvaluation {
  return {
    updateRequired: update.required,
    isBlocking: update.isBlocking,
    reason: update.reason,
    message: update.message,
    downloadUrl: config.downloadUrl || ANDROID_DOWNLOAD_REDIRECT_URL,
    latestVersion: config.latestVersion,
    latestBuildVersion: config.latestBuildVersion,
    latestRuntimeVersion: config.latestRuntimeVersion,
  };
}

function hasRuntimeMismatch(
  client: NativeUpdateClientContext,
  config: NativePlatformConfig,
  parsedBuild: number | null,
): boolean {
  const runtime = client.runtimeVersion;
  if (!runtime || runtime === 'embedded') return false;
  if (config.deprecatedRuntimeVersions?.includes(runtime)) return true;

  const isAtOrAboveFloor =
    parsedBuild != null &&
    (config.minBuildVersion == null || parsedBuild >= config.minBuildVersion) &&
    (client.appVersion == null ||
      !config.minVersion ||
      compareSemVer(client.appVersion, config.minVersion) >= 0);
  if (isAtOrAboveFloor) return false;

  if (config.supportedRuntimeVersions?.length) {
    return !config.supportedRuntimeVersions.includes(runtime);
  }
  return Boolean(config.latestRuntimeVersion && runtime !== config.latestRuntimeVersion);
}

function isBehindLatestBuild(
  client: NativeUpdateClientContext,
  config: NativePlatformConfig,
  parsedBuild: number | null,
): boolean {
  const minBuildOk =
    config.minBuildVersion == null || parsedBuild == null || parsedBuild >= config.minBuildVersion;
  const buildBehind =
    parsedBuild != null &&
    config.latestBuildVersion != null &&
    minBuildOk &&
    parsedBuild < config.latestBuildVersion;
  const versionBehind =
    Boolean(
      client.appVersion &&
      config.latestVersion &&
      parseSemVer(client.appVersion) &&
      parseSemVer(config.latestVersion) &&
      compareSemVer(client.appVersion, config.latestVersion) < 0,
    ) && minBuildOk;
  return buildBehind || versionBehind;
}

/**
 * Pure evaluation function that determines if a native update is required.
 */
export function checkNativeUpdateRequired(
  client: NativeUpdateClientContext,
  config: NativePlatformConfig,
): NativeUpdateEvaluation {
  const isBlocking = Boolean(config.isBlocking);
  if (client.platform === 'web') {
    return buildEvalResult(config, {
      required: false,
      isBlocking: false,
      reason: null,
      message: null,
    });
  }
  if (
    client.appVersion &&
    config.minVersion &&
    compareSemVer(client.appVersion, config.minVersion) < 0
  ) {
    return buildEvalResult(config, {
      required: true,
      isBlocking,
      reason: 'version_below_minimum',
      message:
        config.message ||
        `sYnX ${config.minVersion} or higher is required. Please install the latest native app build.`,
    });
  }

  const parsedBuild = parseBuildNumber(client.buildVersion);
  if (
    parsedBuild != null &&
    config.minBuildVersion != null &&
    parsedBuild < config.minBuildVersion
  ) {
    return buildEvalResult(config, {
      required: true,
      isBlocking,
      reason: 'build_below_minimum',
      message:
        config.message ||
        'A newer native build of sYnX is required. Please install the latest native app update.',
    });
  }

  if (hasRuntimeMismatch(client, config, parsedBuild)) {
    return buildEvalResult(config, {
      required: true,
      isBlocking,
      reason: 'runtime_mismatch',
      message:
        config.message ||
        'A native app update is required. Over-The-Air updates are no longer supported on this build.',
    });
  }

  if (isBehindLatestBuild(client, config, parsedBuild)) {
    return buildEvalResult(config, {
      required: true,
      isBlocking: false,
      reason: 'build_behind_latest',
      message:
        config.message ||
        'A newer native build of sYnX is available. Update when you can to keep receiving the latest fixes.',
    });
  }

  return buildEvalResult(config, {
    required: false,
    isBlocking: false,
    reason: null,
    message: null,
  });
}

export type NativeUpdateOpenAction =
  | { type: 'open_urls'; urls: string[] }
  | { type: 'message'; message: string };

export interface ResolveNativeUpdateOpenActionInput {
  platform: string;
  channel?: string | null;
  downloadUrl?: string | null;
  playStoreUrl?: string | null;
  appStoreId?: string | null;
  iosDownloadUrl?: string | null;
  androidPackageId?: string | null;
}

function resolvePreviewOpenAction(
  isIos: boolean,
  input: ResolveNativeUpdateOpenActionInput,
): NativeUpdateOpenAction {
  if (isIos) {
    const iosUrl = (input.iosDownloadUrl || '').trim();
    return isAllowedIosUpdateUrl(iosUrl)
      ? { type: 'open_urls', urls: [iosUrl] }
      : {
          type: 'message',
          message:
            'An iOS update is required. Ask the sYnX maintainer for the latest TestFlight or App Store link.',
        };
  }
  const previewUrl = (input.downloadUrl || ANDROID_DOWNLOAD_REDIRECT_URL).trim();
  return { type: 'open_urls', urls: [previewUrl || ANDROID_DOWNLOAD_REDIRECT_URL] };
}

function resolveProductionOpenAction(
  isIos: boolean,
  input: ResolveNativeUpdateOpenActionInput,
): NativeUpdateOpenAction {
  if (!isIos) {
    const playStoreUrl = (input.playStoreUrl || '').trim();
    if (!playStoreUrl) {
      return {
        type: 'message',
        message:
          'A native app update is required. The Play Store listing is not configured yet, so install the latest build from your sYnX maintainer.',
      };
    }
    const packageId = input.androidPackageId || DEFAULT_ANDROID_PACKAGE_ID;
    return {
      type: 'open_urls',
      urls: [`market://details?id=${encodeURIComponent(packageId)}`, playStoreUrl],
    };
  }
  const appStoreId = (input.appStoreId || '').trim();
  if (!/^\d+$/.test(appStoreId)) {
    return {
      type: 'message',
      message:
        'A native app update is required. The App Store listing is not configured yet, so install the latest build from the App Store.',
    };
  }
  return {
    type: 'open_urls',
    urls: [
      `itms-apps://apps.apple.com/app/id${appStoreId}`,
      `https://apps.apple.com/app/id${appStoreId}`,
    ],
  };
}

/**
 * Chooses what the Update button should open, by EAS channel and platform.
 */
export function resolveNativeUpdateOpenAction(
  input: ResolveNativeUpdateOpenActionInput,
): NativeUpdateOpenAction {
  const isIos = (input.platform || 'android').toLowerCase() === 'ios';
  const channel = (input.channel || '').toLowerCase();
  if (channel === 'development') {
    return {
      type: 'message',
      message:
        'Development builds are not hard-blocked. Install a preview or production build to test store links.',
    };
  }
  if (channel === 'preview' || channel === '') {
    return resolvePreviewOpenAction(isIos, input);
  }
  return resolveProductionOpenAction(isIos, input);
}

export interface UpgradeRequiredBody {
  code: 'UPGRADE_REQUIRED';
  message: string;
  downloadUrl: string;
  isBlocking: boolean;
}

export function buildUpgradeRequiredBody(evaluation: NativeUpdateEvaluation): UpgradeRequiredBody {
  return {
    code: 'UPGRADE_REQUIRED',
    message:
      evaluation.message ||
      'A native app update is required. Please install the latest native app build.',
    downloadUrl: evaluation.downloadUrl,
    isBlocking: evaluation.isBlocking,
  };
}

/** Paths that must keep returning 200 even when the client is outdated (3.9.0 compatibility). */
export function isNativeUpdateExemptPath(pathname: string): boolean {
  let path = pathname || '/';
  while (path.length > 1 && path.endsWith('/')) {
    path = path.slice(0, -1);
  }
  return path === '/api/v1/mobile/version' || path === '/download/android';
}
