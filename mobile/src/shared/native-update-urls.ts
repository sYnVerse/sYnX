export const APP_UPDATE_NOTIFICATION_CHANNEL = 'app_updates';
export const APP_UPDATE_NOTIFICATION_KIND_OTA = 'ota_update';
export const APP_UPDATE_NOTIFICATION_KIND_NATIVE = 'native_update';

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

/**
 * Hosts a native update `downloadUrl` may point at.
 */
export const UPDATE_DOWNLOAD_ALLOWED_HOSTS: readonly string[] = [
  'synx.christran.io',
  'apk.christran.io',
];

/**
 * Hosts an iOS native update URL may point at (App Store and TestFlight only).
 */
export const IOS_UPDATE_ALLOWED_HOSTS: readonly string[] = [
  'apps.apple.com',
  'itunes.apple.com',
  'testflight.apple.com',
];

const IOS_STORE_ONLY_HOSTS: readonly string[] = ['apps.apple.com', 'itunes.apple.com'];

const BLOCKED_IOS_BINARY_EXT_RE = /\.(ipa|apk|zip|plist)$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function hasForbiddenUrlParts(parsed: URL): boolean {
  return Boolean(parsed.username || parsed.password || parsed.port);
}

/**
 * Returns true only for syntactically valid `https://` URLs with a non-empty host.
 */
export function isHttpsUpdateUrl(value: unknown): value is string {
  const candidate = nonEmptyString(value);
  if (!candidate) return false;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === 'https:' && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

function matchesAllowedHostPattern(host: string, entry: string): boolean {
  const pattern = entry.trim().toLowerCase();
  if (!pattern) return false;
  if (!pattern.startsWith('*.')) return host === pattern;
  const suffix = pattern.slice(1);
  return host.length > suffix.length && host.endsWith(suffix);
}

/** Returns true when `hostname` matches an entry of the update download host allowlist. */
export function isAllowedUpdateDownloadHost(
  hostname: unknown,
  allowedHosts: readonly string[] = UPDATE_DOWNLOAD_ALLOWED_HOSTS,
): boolean {
  if (typeof hostname !== 'string') return false;
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!host) return false;
  return allowedHosts.some((entry) => matchesAllowedHostPattern(host, entry));
}

function isAllowedIosProtocolHost(parsed: URL): boolean {
  if (parsed.protocol === 'https:') {
    return isAllowedUpdateDownloadHost(parsed.hostname, IOS_UPDATE_ALLOWED_HOSTS);
  }
  if (parsed.protocol === 'itms-apps:') {
    return isAllowedUpdateDownloadHost(parsed.hostname, IOS_STORE_ONLY_HOSTS);
  }
  return false;
}

/**
 * Returns true only for App Store or TestFlight URLs without credentials,
 * custom ports, or binary extensions.
 */
export function isAllowedIosUpdateUrl(value: unknown): value is string {
  const candidate = nonEmptyString(value);
  if (!candidate) return false;
  try {
    const parsed = new URL(candidate);
    if (hasForbiddenUrlParts(parsed) || BLOCKED_IOS_BINARY_EXT_RE.test(parsed.pathname)) {
      return false;
    }
    return isAllowedIosProtocolHost(parsed);
  } catch {
    return false;
  }
}

/**
 * Returns true only for `https://` URLs on an allowed download host, with no
 * embedded credentials and no custom port.
 */
export function isAllowedUpdateDownloadUrl(
  value: unknown,
  allowedHosts: readonly string[] = UPDATE_DOWNLOAD_ALLOWED_HOSTS,
): value is string {
  const candidate = nonEmptyString(value);
  if (!candidate || !isHttpsUpdateUrl(candidate)) return false;
  try {
    const parsed = new URL(candidate);
    if (hasForbiddenUrlParts(parsed)) return false;
    return isAllowedUpdateDownloadHost(parsed.hostname, allowedHosts);
  } catch {
    return false;
  }
}

function extractNotificationDataRecord(
  content: Record<string, unknown> | null,
): Record<string, unknown> | null {
  const direct = asRecord(content?.data);
  if (direct) return direct;
  if (typeof content?.dataString !== 'string') return null;
  try {
    return asRecord(JSON.parse(content.dataString));
  } catch {
    return null;
  }
}

function resolveTapEvent(rawEvent: unknown): Record<string, unknown> | null {
  const root = asRecord(rawEvent);
  if (!root) return null;
  const event = typeof root.actionIdentifier === 'string' ? root : asRecord(root.data);
  if (!event || !nonEmptyString(event.actionIdentifier)) return null;
  return event;
}

function buildNotificationCommonFields(
  request: Record<string, unknown> | null,
  data: Record<string, unknown>,
): { notificationId: string; channel?: string; runtimeVersion?: string } {
  const notificationId = typeof request?.identifier === 'string' ? request.identifier : '';
  const channel = nonEmptyString(data.channel);
  const runtimeVersion = nonEmptyString(data.runtimeVersion);
  return {
    notificationId,
    ...(channel ? { channel } : {}),
    ...(runtimeVersion ? { runtimeVersion } : {}),
  };
}

function buildNotificationTap(
  request: Record<string, unknown> | null,
  data: Record<string, unknown>,
): MobileUpdateNotificationTap | null {
  const common = buildNotificationCommonFields(request, data);
  if (data.kind === APP_UPDATE_NOTIFICATION_KIND_OTA) {
    const updateId = nonEmptyString(data.updateId);
    return { kind: APP_UPDATE_NOTIFICATION_KIND_OTA, ...common, ...(updateId ? { updateId } : {}) };
  }
  if (data.kind === APP_UPDATE_NOTIFICATION_KIND_NATIVE) {
    const downloadUrl = nonEmptyString(data.downloadUrl);
    return {
      kind: APP_UPDATE_NOTIFICATION_KIND_NATIVE,
      ...common,
      ...(downloadUrl ? { downloadUrl } : {}),
    };
  }
  return null;
}

/**
 * Extracts OTA / native update navigation details when a user taps a push
 * notification dispatched by `/api/v1/mobile/update-notify`.
 */
export function extractMobileUpdateNotificationTap(
  rawEvent: unknown,
): MobileUpdateNotificationTap | null {
  const event = resolveTapEvent(rawEvent);
  if (!event) return null;
  const request = asRecord(asRecord(event.notification)?.request);
  const data = extractNotificationDataRecord(asRecord(request?.content));
  return data ? buildNotificationTap(request, data) : null;
}

export function shouldShowSettingsUpdateBadge(input: {
  isUpdatePending: boolean;
  isNativeUpdateRequired: boolean;
}): boolean {
  return input.isUpdatePending || input.isNativeUpdateRequired;
}

export function shouldShowPendingOtaToast(input: {
  isUpdatePending: boolean;
  pendingUpdateId: string | null | undefined;
  skippedUpdateId: string | null | undefined;
  isNativeBlocking?: boolean;
}): boolean {
  if (!input.isUpdatePending || input.isNativeBlocking) return false;
  const pendingId = nonEmptyString(input.pendingUpdateId);
  if (!pendingId) return false;
  const skippedId = nonEmptyString(input.skippedUpdateId);
  return !skippedId || skippedId !== pendingId;
}
