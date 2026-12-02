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

  return {
    required: evalResult.updateRequired,
    isBlocking: evalResult.isBlocking,
    downloadUrl: evalResult.downloadUrl,
    evaluation: evalResult,
  };
}

/**
 * Wraps the Remix response for the worker: adds the security headers and any
 * session cookies refreshed while handling `request`.
 *
 * Outdated native clients receive HTTP 426 Upgrade Required JSON on API routes
 * (except the version endpoint and download redirect), while still getting the
 * existing X-sYnX-Native-Update-* headers for older clients.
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
    headers.set("X-sYnX-Native-Update-Required", "1");
    if (nativeCheck.downloadUrl) {
      headers.set("X-sYnX-Native-Update-Url", nativeCheck.downloadUrl);
    }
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

  if (nativeCheck.required) {
    headers.set("X-sYnX-Native-Update-Required", "1");
    if (nativeCheck.downloadUrl) {
      headers.set("X-sYnX-Native-Update-Url", nativeCheck.downloadUrl);
    }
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
