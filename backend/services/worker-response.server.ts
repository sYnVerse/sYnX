import { getRefreshedCookies } from './auth.server';
import { applySecurityHeaders } from './security-headers';
import {
  resolveNativeUpdateConfig,
  checkNativeUpdateRequired,
  parseBuildNumber,
  buildUpgradeRequiredBody,
  isNativeUpdateExemptPath,
  type NativeUpdateClientContext,
  type NativeUpdateEvaluation,
} from '@synx/shared';

export type NativeUpdateHeaderEvaluation = {
  required: boolean;
  isBlocking: boolean;
  downloadUrl?: string;
  evaluation?: NativeUpdateEvaluation;
};

function isBlockingNativeUpdate(
  nativeCheck: NativeUpdateHeaderEvaluation,
): nativeCheck is NativeUpdateHeaderEvaluation & { evaluation: NativeUpdateEvaluation } {
  return nativeCheck.required && nativeCheck.isBlocking && Boolean(nativeCheck.evaluation);
}

function appendRefreshedCookies(headers: Headers, request: Request): void {
  for (const cookie of getRefreshedCookies(request)) {
    headers.append('Set-Cookie', cookie);
  }
}

function buildNativeUpgradeRequiredResponse(
  request: Request,
  nativeCheck: NativeUpdateHeaderEvaluation & { evaluation: NativeUpdateEvaluation },
): Response {
  const headers = applySecurityHeaders(new Headers());
  headers.set('Content-Type', 'application/json');
  headers.set('Cache-Control', 'private, no-cache, no-store');
  applyNativeUpdateHeaders(headers, nativeCheck);
  appendRefreshedCookies(headers, request);
  return new Response(JSON.stringify(buildUpgradeRequiredBody(nativeCheck.evaluation)), {
    status: 426,
    statusText: 'Upgrade Required',
    headers,
  });
}

function resolvePlatform(request: Request): 'android' | 'ios' | null {
  const raw = (
    request.headers.get('X-sYnX-Platform') ||
    new URL(request.url).searchParams.get('platform') ||
    ''
  ).toLowerCase();
  return raw === 'android' || raw === 'ios' ? raw : null;
}

function readBuildVersionHeader(headers: Headers): number | null {
  const rawBuild =
    headers.get('X-App-Build') ||
    headers.get('X-sYnX-Build-Number') ||
    headers.get('X-sYnX-Binary-Version');
  return parseBuildNumber(rawBuild);
}

/**
 * Checks diagnostic mobile headers (X-sYnX-Platform, X-sYnX-Runtime-Version,
 * X-sYnX-Client-Version, X-sYnX-Build-Number / X-sYnX-Binary-Version / X-App-Build)
 * and determines if a native binary upgrade is required because OTAs are no longer supported.
 * Evaluates Android and iOS clients (skips when platform is missing, web, or unspecified).
 */
export function evaluateNativeUpdateHeaders(
  request: Request,
  env?: Record<string, string | undefined> | null,
): NativeUpdateHeaderEvaluation {
  const platform = resolvePlatform(request);
  if (!platform) {
    return { required: false, isBlocking: false };
  }

  const runtimeVersion = request.headers.get('X-sYnX-Runtime-Version');
  const appVersion = request.headers.get('X-sYnX-Client-Version');
  const buildVersion = readBuildVersionHeader(request.headers);

  if (!runtimeVersion && !appVersion && buildVersion == null) {
    return { required: false, isBlocking: false };
  }

  const client: NativeUpdateClientContext = {
    platform,
    appVersion,
    buildVersion,
    runtimeVersion,
  };

  const effectiveConfig = resolveNativeUpdateConfig(platform, env);
  const evalResult = checkNativeUpdateRequired(client, effectiveConfig);
  const channel = (
    request.headers.get('X-sYnX-Channel') ||
    new URL(request.url).searchParams.get('channel') ||
    ''
  ).toLowerCase();
  const isBlocking = channel === 'development' ? false : evalResult.isBlocking;
  const evaluation: NativeUpdateEvaluation =
    isBlocking === evalResult.isBlocking ? evalResult : { ...evalResult, isBlocking };

  return {
    required: evaluation.updateRequired,
    isBlocking,
    downloadUrl: evaluation.downloadUrl,
    evaluation,
  };
}

function applyNativeUpdateHeaders(
  headers: Headers,
  nativeCheck: NativeUpdateHeaderEvaluation,
): void {
  // Only advertise the required header for hard blocks. Optional
  // (build_behind_latest) updates are communicated via /api/v1/mobile/version JSON
  // so clients do not escalate a soft prompt into the full-screen gate.
  if (nativeCheck.required && nativeCheck.isBlocking) {
    headers.set('X-sYnX-Native-Update-Required', '1');
    if (nativeCheck.downloadUrl) {
      headers.set('X-sYnX-Native-Update-Url', nativeCheck.downloadUrl);
    }
  }
}

/**
 * Returns a 426 Upgrade Required response when the client is below the native
 * floor, without running the route handler. Exempt paths (version + download)
 * return null so they keep working for older clients.
 */
function toEnvRecord(env: unknown): Record<string, string | undefined> | null {
  if (typeof env !== 'object' || env === null) return null;
  const record: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string' || value === undefined) {
      record[key] = value;
    }
  }
  return record;
}

export function maybeNativeUpgradeRequiredResponse(
  request: Request,
  env?: unknown,
): Response | null {
  const envRecord = toEnvRecord(env);
  const pathname = new URL(request.url).pathname;
  if (isNativeUpdateExemptPath(pathname)) {
    return null;
  }

  const nativeCheck = evaluateNativeUpdateHeaders(request, envRecord);
  if (!isBlockingNativeUpdate(nativeCheck)) {
    return null;
  }

  return buildNativeUpgradeRequiredResponse(request, nativeCheck);
}

/**
 * Wraps the Remix response for the worker: adds the security headers and any
 * session cookies refreshed while handling `request`.
 *
 * Prefer `maybeNativeUpgradeRequiredResponse` before routing so blocked writes
 * never hit the database. This helper remains as a defensive fallback and still
 * attaches native-update headers for blocking clients on exempt/passthrough paths.
 */
export function finalizeWorkerResponse(
  request: Request,
  response: Response,
  env?: unknown,
): Response {
  const envRecord = toEnvRecord(env);
  const nativeCheck = evaluateNativeUpdateHeaders(request, envRecord);
  const pathname = new URL(request.url).pathname;

  if (!isNativeUpdateExemptPath(pathname) && isBlockingNativeUpdate(nativeCheck)) {
    return buildNativeUpgradeRequiredResponse(request, nativeCheck);
  }

  const headers = applySecurityHeaders(new Headers(response.headers));
  appendRefreshedCookies(headers, request);
  applyNativeUpdateHeaders(headers, nativeCheck);

  if (response.status === 101) {
    if (response.webSocket) {
      return new Response(null, {
        status: 101,
        statusText: response.statusText,
        headers,
        webSocket: response.webSocket,
      });
    }
    return response;
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** The worker's response when handling a request throws. */
export function unexpectedErrorResponse(): Response {
  return new Response('An unexpected error occurred', {
    status: 500,
    headers: applySecurityHeaders(new Headers()),
  });
}
