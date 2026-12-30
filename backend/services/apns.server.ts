import type { FCMMessagePayload } from './fcm.server';

export type ApnsEnvironment = 'production' | 'sandbox';

export interface ApnsEnv {
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  APNS_PRIVATE_KEY?: string;
  APNS_BUNDLE_ID?: string;
  APNS_USE_SANDBOX?: string;
  DB?: D1Database;
}

export interface ApnsDeliveryOptions {
  /** EAS update channel recorded on `device_tokens.channel`. */
  channel?: string | null;
  /** Explicit environment override (primarily for tests or manual routing). */
  environment?: ApnsEnvironment;
  /** Optional `apns-collapse-id` (truncated to Apple's 64-byte limit). */
  collapseId?: string;
  /** Optional `aps.thread-id` for alert notification grouping. */
  threadId?: string;
}

export interface ApnsSilentDataPayload {
  data: Record<string, string>;
  collapseId?: string;
}

interface ApnsCredentials {
  keyId: string;
  teamId: string;
  privateKey: string;
}

interface ApnsRequestDescriptor {
  pushType: 'alert' | 'background';
  priority: '10' | '5';
  body: Record<string, unknown>;
  collapseId?: string;
  logLabel: string;
}

interface ApnsAttemptInput {
  token: string;
  endpoint: string;
  host: string;
  topic: string;
  collapseId: string | null;
  serializedBody: string;
  descriptor: ApnsRequestDescriptor;
  env: ApnsEnv;
  allowRetry: boolean;
}

export const DEFAULT_APNS_BUNDLE_ID = 'io.christran.synx';
export const APNS_PRODUCTION_HOST = 'https://api.push.apple.com';
export const APNS_SANDBOX_HOST = 'https://api.sandbox.push.apple.com';

/**
 * Apple allows reusing a provider JWT for 20–60 minutes and throttles frequent
 * regeneration (`TooManyProviderTokenUpdates`), so cache for 50 minutes.
 */
const APNS_JWT_CACHE_TTL_MS = 50 * 60 * 1000;
const APNS_MAX_COLLAPSE_ID_BYTES = 64;

const PERMANENT_INVALID_APNS_REASONS = new Set([
  'BadDeviceToken',
  'DeviceTokenNotForTopic',
  'Unregistered',
]);

const CHANNEL_APNS_ENV: Record<string, ApnsEnvironment> = {
  development: 'sandbox',
  production: 'production',
};

type CachedJwt = { cacheKey: string; token: string; issuedAtMs: number };
let cachedJwt: CachedJwt | null = null;

/** Clears the cached APNs provider JWT (for tests or after `ExpiredProviderToken`). */
export function resetApnsJwtCache(): void {
  cachedJwt = null;
}

function trimEnvValue(value: string | undefined | null): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function extractApnsCredentials(env: ApnsEnv | null | undefined): ApnsCredentials | null {
  if (!env) return null;
  const keyId = trimEnvValue(env.APNS_KEY_ID);
  if (!keyId) return null;
  const teamId = trimEnvValue(env.APNS_TEAM_ID);
  if (!teamId) return null;
  const privateKey = trimEnvValue(env.APNS_PRIVATE_KEY);
  if (!privateKey) return null;
  return { keyId, teamId, privateKey };
}

/** Returns true when APNs ES256 signing credentials are configured in the Worker env. */
export function hasApnsConfig(env: ApnsEnv | null | undefined): boolean {
  return extractApnsCredentials(env) !== null;
}

/**
 * Routes `development` builds to the APNs sandbox gateway (`aps-environment=development`).
 * Ad-hoc (`preview`), TestFlight, and App Store (`production`) builds use the production
 * gateway unless `APNS_USE_SANDBOX=true` is explicitly configured as fallback.
 */
export function resolveApnsEnvironment(
  env: Pick<ApnsEnv, 'APNS_USE_SANDBOX'> | null | undefined,
  options?: Pick<ApnsDeliveryOptions, 'channel' | 'environment'>,
): ApnsEnvironment {
  if (options?.environment) return options.environment;
  const channel = (trimEnvValue(options?.channel) ?? '').toLowerCase();
  const mapped = CHANNEL_APNS_ENV[channel];
  if (mapped) return mapped;
  return env?.APNS_USE_SANDBOX === 'true' ? 'sandbox' : 'production';
}

export function resolveApnsHost(
  env: Pick<ApnsEnv, 'APNS_USE_SANDBOX'> | null | undefined,
  options?: Pick<ApnsDeliveryOptions, 'channel' | 'environment'>,
): string {
  return resolveApnsEnvironment(env, options) === 'sandbox'
    ? APNS_SANDBOX_HOST
    : APNS_PRODUCTION_HOST;
}

/** Copies custom payload fields to the APNs root while refusing to overwrite `aps`. */
function copyCustomData(data?: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!data) return out;
  for (const [key, value] of Object.entries(data)) {
    if (key === 'aps') continue;
    out[key] = value;
  }
  return out;
}

/** Truncates `collapseId` cleanly to <= 64 UTF-8 bytes as required by APNs. */
function sanitizeCollapseId(value: string | undefined): string | null {
  const trimmed = trimEnvValue(value);
  if (!trimmed) return null;
  const encoder = new TextEncoder();
  if (encoder.encode(trimmed).byteLength <= APNS_MAX_COLLAPSE_ID_BYTES) {
    return trimmed;
  }
  let result = '';
  let bytes = 0;
  for (const ch of trimmed) {
    const size = encoder.encode(ch).byteLength;
    if (bytes + size > APNS_MAX_COLLAPSE_ID_BYTES) break;
    result += ch;
    bytes += size;
  }
  return result || null;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlEncodeJson(obj: unknown): string {
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(obj)));
}

function normalizePrivateKeyPem(raw: string): string {
  return raw.replace(/\\n/g, '\n').trim();
}

function pemToPkcs8Buffer(pem: string): ArrayBuffer {
  const body = normalizePrivateKeyPem(pem)
    .replace('-----BEGIN PRIVATE KEY-----', '')
    .replace('-----END PRIVATE KEY-----', '')
    .replace(/\s+/g, '');
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function signEs256(input: { unsignedToken: string; privateKeyPem: string }): Promise<string> {
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToPkcs8Buffer(input.privateKeyPem),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  // WebCrypto returns raw IEEE P1363 (r || s, 64 bytes), matching JWS ES256 directly.
  const sigBuffer = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    new TextEncoder().encode(input.unsignedToken),
  );
  return bytesToBase64Url(new Uint8Array(sigBuffer));
}

async function buildJwtCacheKey(credentials: ApnsCredentials): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(normalizePrivateKeyPem(credentials.privateKey)),
  );
  return `${credentials.teamId}:${credentials.keyId}:${bytesToBase64Url(new Uint8Array(digest))}`;
}

function isCachedJwtValid(params: { cacheKey: string; nowMs: number }): boolean {
  if (!cachedJwt || cachedJwt.cacheKey !== params.cacheKey) return false;
  if (params.nowMs < cachedJwt.issuedAtMs) return false;
  return params.nowMs - cachedJwt.issuedAtMs < APNS_JWT_CACHE_TTL_MS;
}

/**
 * Generates or reuses an ES256-signed APNs provider JWT from `.p8` credentials.
 * Intentionally omits `exp` per Apple's APNs provider token specification.
 */
export async function getApnsProviderJwt(
  env: ApnsEnv,
  nowMs: number = Date.now(),
): Promise<string | null> {
  const credentials = extractApnsCredentials(env);
  if (!credentials) return null;

  try {
    const cacheKey = await buildJwtCacheKey(credentials);
    if (isCachedJwtValid({ cacheKey, nowMs }) && cachedJwt) {
      return cachedJwt.token;
    }

    const header = base64UrlEncodeJson({ alg: 'ES256', kid: credentials.keyId });
    const claims = base64UrlEncodeJson({ iss: credentials.teamId, iat: Math.floor(nowMs / 1000) });
    const unsignedToken = `${header}.${claims}`;
    const signature = await signEs256({ unsignedToken, privateKeyPem: credentials.privateKey });
    const token = `${unsignedToken}.${signature}`;
    cachedJwt = { cacheKey, token, issuedAtMs: nowMs };
    return token;
  } catch (err) {
    console.error('[APNs] Failed to sign ES256 provider JWT:', err);
    return null;
  }
}

function parseApnsErrorReason(body: string): string | null {
  try {
    const parsed: unknown = JSON.parse(body);
    return typeof parsed === 'object' &&
      parsed !== null &&
      'reason' in parsed &&
      typeof parsed.reason === 'string'
      ? parsed.reason
      : null;
  } catch {
    return null;
  }
}

/**
 * True when APNs permanently rejects a device token so we stop retrying it.
 * Leaves tokens intact on transient/auth/config failures (403, 429, 5xx, BadTopic).
 */
export function isInvalidApnsTokenResponse(status: number, body: string): boolean {
  if (status === 410) return true;
  if (status === 400) {
    const reason = parseApnsErrorReason(body);
    return reason !== null && PERMANENT_INVALID_APNS_REASONS.has(reason);
  }
  return false;
}

async function removeInvalidApnsToken(db: D1Database, token: string): Promise<void> {
  try {
    const result = await db.prepare('DELETE FROM device_tokens WHERE token = ?').bind(token).run();
    console.warn(
      `[APNs] Removed invalid device token ${token.substring(0, 10)}... (${result.meta?.changes ?? 0} row(s))`,
    );
  } catch (err) {
    console.error('[APNs] Failed to remove invalid device token:', err);
  }
}

function buildApnsHeaders(params: {
  jwt: string;
  topic: string;
  descriptor: ApnsRequestDescriptor;
  collapseId: string | null;
}): Record<string, string> {
  const headers: Record<string, string> = {
    authorization: `bearer ${params.jwt}`,
    'apns-topic': params.topic,
    'apns-push-type': params.descriptor.pushType,
    'apns-priority': params.descriptor.priority,
    'content-type': 'application/json',
  };
  if (params.collapseId) {
    headers['apns-collapse-id'] = params.collapseId;
  }
  return headers;
}

function isExpiredProviderToken(params: { status: number; reason: string | null }): boolean {
  return params.status === 403 && params.reason === 'ExpiredProviderToken';
}

async function sendApnsAttempt(input: ApnsAttemptInput): Promise<'sent' | 'retry' | 'failed'> {
  const jwt = await getApnsProviderJwt(input.env);
  if (!jwt) return 'failed';

  try {
    const response = await fetch(input.endpoint, {
      method: 'POST',
      headers: buildApnsHeaders({
        jwt,
        topic: input.topic,
        descriptor: input.descriptor,
        collapseId: input.collapseId,
      }),
      body: input.serializedBody,
    });

    if (response.ok) {
      console.log(
        `[APNs] Dispatched ${input.descriptor.logLabel} to ${input.token.substring(0, 10)}... (${input.host})`,
      );
      return 'sent';
    }

    const errText = await response.text();
    const reason = parseApnsErrorReason(errText);
    if (input.allowRetry && isExpiredProviderToken({ status: response.status, reason })) {
      resetApnsJwtCache();
      return 'retry';
    }

    console.error(
      `[APNs] ${input.descriptor.logLabel} failed with status ${response.status}: ${errText}`,
    );
    if (isInvalidApnsTokenResponse(response.status, errText) && input.env.DB) {
      await removeInvalidApnsToken(input.env.DB, input.token);
    }
    return 'failed';
  } catch (err) {
    console.error(`[APNs] Error in ${input.descriptor.logLabel}:`, err);
    return 'failed';
  }
}

async function dispatchApnsRequest(params: {
  token: string;
  descriptor: ApnsRequestDescriptor;
  env: ApnsEnv;
  options?: ApnsDeliveryOptions;
}): Promise<boolean> {
  if (!hasApnsConfig(params.env)) {
    console.warn(
      '[APNs] APNs credentials are not configured in Worker environment. Skipping push.',
    );
    return false;
  }

  const trimmedToken = params.token.trim();
  if (!trimmedToken) {
    console.warn(`[APNs] Empty device token for ${params.descriptor.logLabel}. Skipping.`);
    return false;
  }

  const topic = trimEnvValue(params.env.APNS_BUNDLE_ID) ?? DEFAULT_APNS_BUNDLE_ID;
  const host = resolveApnsHost(params.env, params.options);
  const baseAttempt: Omit<ApnsAttemptInput, 'allowRetry'> = {
    token: trimmedToken,
    endpoint: `${host}/3/device/${encodeURIComponent(trimmedToken)}`,
    host,
    topic,
    collapseId: sanitizeCollapseId(params.descriptor.collapseId),
    serializedBody: JSON.stringify(params.descriptor.body),
    descriptor: params.descriptor,
    env: params.env,
  };

  const first = await sendApnsAttempt({ ...baseAttempt, allowRetry: true });
  if (first === 'sent') return true;
  if (first === 'failed') return false;
  return (await sendApnsAttempt({ ...baseAttempt, allowRetry: false })) === 'sent';
}

/** Sends a visible APNs HTTP/2 alert notification to an iOS device token. */
export async function sendApnsPushNotification(
  token: string,
  payload: FCMMessagePayload,
  env: ApnsEnv,
  options?: ApnsDeliveryOptions,
): Promise<boolean> {
  const aps: Record<string, unknown> = {
    alert: {
      title: payload.title,
      body: payload.body,
    },
    sound: 'default',
  };
  if (payload.categoryId) {
    aps.category = payload.categoryId;
  }
  if (options?.threadId) {
    aps['thread-id'] = options.threadId;
  }

  return dispatchApnsRequest({
    token,
    descriptor: {
      pushType: 'alert',
      priority: '10',
      body: {
        aps,
        ...copyCustomData(payload.data),
      },
      collapseId: options?.collapseId ?? payload.data?.tag,
      logLabel: 'push notification',
    },
    env,
    options,
  });
}

/**
 * Sends a silent APNs background push (`content-available: 1`, `apns-priority: 5`)
 * for background list reconciliation on iOS.
 */
export async function sendApnsSilentDataPush(
  token: string,
  payload: ApnsSilentDataPayload,
  env: ApnsEnv,
  options?: ApnsDeliveryOptions,
): Promise<boolean> {
  return dispatchApnsRequest({
    token,
    descriptor: {
      pushType: 'background',
      priority: '5',
      body: {
        aps: {
          'content-available': 1,
        },
        ...copyCustomData(payload.data),
      },
      collapseId: options?.collapseId ?? payload.collapseId,
      logLabel: 'silent sync push',
    },
    env,
    options,
  });
}
