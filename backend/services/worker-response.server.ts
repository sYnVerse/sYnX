import { getRefreshedCookies } from "./auth.server";
import { applySecurityHeaders } from "./security-headers";
import {
  resolveNativeUpdateConfig,
  checkNativeUpdateRequired,
  parseBuildNumber,
  buildUpgradeRequiredBody,
  isNativeUpdateExemptPath,
  type NativeUpdateClientContext,
  type NativeUpdateEvaluation,
} from "@synx/shared";

export type NativeUpdateHeaderEvaluation = {
  required: boolean;
  isBlocking: boolean;
  downloadUrl?: string;
  evaluation?: NativeUpdateEvaluation;
};

/**
 * Checks diagnostic mobile headers (X-sYnX-Platform, X-sYnX-Runtime-Version,
 * X-sYnX-Client-Version, X-sYnX-Build-Number / X-sYnX-Binary-Version / X-App-Build)
 * and determines if a native binary upgrade is required because OTAs are no longer supported.
 * Evaluates Android and iOS clients (skips when platform is missing, web, or unspecified).
 */
export function evaluateNativeUpdateHeaders(
  request: Request,
  env?: Record<string, string | undefined> | null
): NativeUpdateHeaderEvaluation {
  const platform = (
    request.headers.get("X-sYnX-Platform") ||
    new URL(request.url).searchParams.get("platform") ||
    ""
  ).toLowerCase();

  if (platform !== "android" && platform !== "ios") {
    return { required: false, isBlocking: false };
  }

  const runtimeVersion = request.headers.get("X-sYnX-Runtime-Version");
  const appVersion = request.headers.get("X-sYnX-Client-Version");
  const rawBuild =
    request.headers.get("X-App-Build") ||
    request.headers.get("X-sYnX-Build-Number") ||
    request.headers.get("X-sYnX-Binary-Version");
  const buildVersion = parseBuildNumber(rawBuild);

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
    request.headers.get("X-sYnX-Channel") ||
    new URL(request.url).searchParams.get("channel") ||
    ""
  ).toLowerCase();
  const isBlocking = channel === "development" ? false : evalResult.isBlocking;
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
  nativeCheck: NativeUpdateHeaderEvaluation
): void {
  // Only advertise the required header for hard blocks. Optional
  // (build_behind_latest) updates are communicated via /api/v1/mobile/version JSON
  // so clients do not escalate a soft prompt into the full-screen gate.
  if (nativeCheck.required && nativeCheck.isBlocking) {
    headers.set("X-sYnX-Native-Update-Required", "1");
    if (nativeCheck.downloadUrl) {
      headers.set("X-sYnX-Native-Update-Url", nativeCheck.downloadUrl);
    }
  }
}

/**
 * Returns a 426 Upgrade Required response when the client is below the native
 * floor, without running the route handler. Exempt paths (version + download)
 * return null so they keep working for older clients.
 */
export function maybeNativeUpgradeRequiredResponse(
  request: Request,
  env?: unknown
): Response | null {
  const envRecord = (env as Record<string, string | undefined>) ?? null;
  const pathname = new URL(request.url).pathname;
  if (isNativeUpdateExemptPath(pathname)) {
    return null;
  }

  const nativeCheck = evaluateNativeUpdateHeaders(request, envRecord);
  if (!nativeCheck.required || !nativeCheck.isBlocking || !nativeCheck.evaluation) {
    return null;
  }

  const headers = applySecurityHeaders(new Headers());
  headers.set("Content-Type", "application/json");
  headers.set("Cache-Control", "private, no-cache, no-store");
  applyNativeUpdateHeaders(headers, nativeCheck);
  const refreshedCookies = getRefreshedCookies(request);
  for (const cookie of refreshedCookies) {
    headers.append("Set-Cookie", cookie);
  }

  return new Response(JSON.stringify(buildUpgradeRequiredBody(nativeCheck.evaluation)), {
    status: 426,
    statusText: "Upgrade Required",
    headers,
  });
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
  env?: unknown
): Response {
  const envRecord = (env as Record<string, string | undefined>) ?? null;
  const nativeCheck = evaluateNativeUpdateHeaders(request, envRecord);
  const pathname = new URL(request.url).pathname;
  const shouldReturn426 =
    nativeCheck.required &&
    nativeCheck.isBlocking &&
    Boolean(nativeCheck.evaluation) &&
    !isNativeUpdateExemptPath(pathname);

  if (shouldReturn426 && nativeCheck.evaluation) {
    const headers = applySecurityHeaders(new Headers());
    headers.set("Content-Type", "application/json");
    headers.set("Cache-Control", "private, no-cache, no-store");
    applyNativeUpdateHeaders(headers, nativeCheck);
    const refreshedCookies = getRefreshedCookies(request);
    for (const cookie of refreshedCookies) {
      headers.append("Set-Cookie", cookie);
    }
    return new Response(JSON.stringify(buildUpgradeRequiredBody(nativeCheck.evaluation)), {
      status: 426,
      statusText: "Upgrade Required",
      headers,
    });
  }

  const headers = applySecurityHeaders(new Headers(response.headers));
  const refreshedCookies = getRefreshedCookies(request);
  for (const cookie of refreshedCookies) {
    headers.append("Set-Cookie", cookie);
  }

  applyNativeUpdateHeaders(headers, nativeCheck);

  if (response.status === 101) {
    const responseWithSocket = response as Response & { webSocket?: WebSocket };
    if (responseWithSocket.webSocket) {
      return new Response(null, {
        status: 101,
        statusText: response.statusText,
        headers,
        webSocket: responseWithSocket.webSocket,
      } as ResponseInit);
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
  return new Response("An unexpected error occurred", {
    status: 500,
    headers: applySecurityHeaders(new Headers()),
  });
}
