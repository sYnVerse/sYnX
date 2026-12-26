/**
 * Thin, timeout-bounded REST client for Google OAuth 2.0 and Google Tasks API v1.
 * Every outbound call enforces an AbortSignal timeout so slow Google responses
 * never stall a Cloudflare Worker isolate.
 */

import { GOOGLE_TASKS_OPENID_SCOPES, GOOGLE_TASKS_SCOPE } from "@synx/shared";

const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";
const GOOGLE_USERINFO_ENDPOINT = "https://openidconnect.googleapis.com/v1/userinfo";
const GOOGLE_TASKS_API_BASE = "https://tasks.googleapis.com/tasks/v1";

export const GOOGLE_API_TIMEOUT_MS = 8_000;

export interface GoogleTasksConfig {
  clientId: string;
  clientSecret: string;
  tokenKey: string;
  redirectUri?: string;
}

export function getGoogleTasksConfig(env: {
  GOOGLE_TASKS_CLIENT_ID?: string;
  GOOGLE_TASKS_CLIENT_SECRET?: string;
  GOOGLE_TASKS_TOKEN_KEY?: string;
  GOOGLE_TASKS_REDIRECT_URI?: string;
} | null | undefined): GoogleTasksConfig | null {
  const clientId = env?.GOOGLE_TASKS_CLIENT_ID?.trim();
  const clientSecret = env?.GOOGLE_TASKS_CLIENT_SECRET?.trim();
  const tokenKey = env?.GOOGLE_TASKS_TOKEN_KEY?.trim();
  if (!clientId || !clientSecret || !tokenKey) return null;
  const redirectUri = env?.GOOGLE_TASKS_REDIRECT_URI?.trim() || undefined;
  return { clientId, clientSecret, tokenKey, redirectUri };
}

export function resolveGoogleTasksRedirectUri(
  config: GoogleTasksConfig,
  requestUrl: string
): string {
  if (config.redirectUri) return config.redirectUri;
  return `${new URL(requestUrl).origin}/api/v1/google-tasks/callback`;
}

export class GoogleApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly isInvalidGrant: boolean;
  readonly isRateLimit: boolean;
  readonly isNotFound: boolean;
  readonly isRetryable: boolean;

  constructor(
    message: string,
    status: number,
    options?: { code?: string; isInvalidGrant?: boolean }
  ) {
    super(message);
    this.name = "GoogleApiError";
    this.status = status;
    this.code = options?.code;
    this.isInvalidGrant = Boolean(options?.isInvalidGrant || options?.code === "invalid_grant");
    this.isRateLimit =
      status === 429 ||
      options?.code === "rateLimitExceeded" ||
      options?.code === "userRateLimitExceeded" ||
      options?.code === "quotaExceeded";
    this.isNotFound = status === 404 || status === 410;
    this.isRetryable =
      !this.isInvalidGrant && (status === 0 || status === 408 || status === 429 || status >= 500);
  }
}

export interface GoogleTaskListResource {
  id: string;
  title: string;
  updated?: string;
  etag?: string;
}

export interface GoogleTaskResource {
  id: string;
  title?: string;
  notes?: string;
  status?: "needsAction" | "completed";
  due?: string;
  completed?: string;
  deleted?: boolean;
  hidden?: boolean;
  parent?: string;
  position?: string;
  updated?: string;
  etag?: string;
}

export interface GoogleTokenResponse {
  access_token: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
}

export interface GoogleUserInfo {
  sub: string;
  email?: string;
}

function withTimeout(timeoutMs: number = GOOGLE_API_TIMEOUT_MS): AbortSignal {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(timeoutMs);
  }
  const controller = new AbortController();
  setTimeout(() => controller.abort(), timeoutMs);
  return controller.signal;
}

async function parseGoogleError(res: Response, fallback: string): Promise<GoogleApiError> {
  let message = fallback;
  let code: string | undefined;
  let isInvalidGrant = false;
  try {
    const data = (await res.json()) as {
      error?: string | { message?: string; errors?: Array<{ reason?: string }> };
      error_description?: string;
    };
    if (typeof data.error === "string") {
      code = data.error;
      if (data.error === "invalid_grant") isInvalidGrant = true;
      message = data.error_description || data.error || fallback;
    } else if (data.error && typeof data.error === "object") {
      code = data.error.errors?.[0]?.reason;
      message = data.error.message || fallback;
    }
  } catch {
    // Non-JSON error body
  }
  return new GoogleApiError(message, res.status, { code, isInvalidGrant });
}

async function googleFetch(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      signal: init.signal ?? withTimeout(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Google API request failed";
    throw new GoogleApiError(msg, 0);
  }
}

export function buildGoogleTasksAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", `${GOOGLE_TASKS_OPENID_SCOPES} ${GOOGLE_TASKS_SCOPE}`);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "false");
  url.searchParams.set("state", params.state);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export async function exchangeGoogleAuthCode(params: {
  config: GoogleTasksConfig;
  code: string;
  codeVerifier: string;
  redirectUri: string;
}): Promise<GoogleTokenResponse> {
  const body = new URLSearchParams({
    client_id: params.config.clientId,
    client_secret: params.config.clientSecret,
    code: params.code,
    code_verifier: params.codeVerifier,
    grant_type: "authorization_code",
    redirect_uri: params.redirectUri,
  });
  const res = await googleFetch(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!res.ok) {
    throw await parseGoogleError(res, `Token exchange failed (${res.status})`);
  }
  return (await res.json()) as GoogleTokenResponse;
}

export async function refreshGoogleAccessToken(params: {
  config: GoogleTasksConfig;
  refreshToken: string;
}): Promise<GoogleTokenResponse> {
  const body = new URLSearchParams({
    client_id: params.config.clientId,
    client_secret: params.config.clientSecret,
    refresh_token: params.refreshToken,
    grant_type: "refresh_token",
  });
  const res = await googleFetch(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!res.ok) {
    throw await parseGoogleError(res, `Token refresh failed (${res.status})`);
  }
  return (await res.json()) as GoogleTokenResponse;
}

export async function revokeGoogleToken(token: string): Promise<void> {
  const body = new URLSearchParams({ token });
  try {
    await googleFetch(GOOGLE_REVOKE_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
  } catch {
    // Best-effort revocation; local deletion always proceeds.
  }
}

export async function fetchGoogleUserInfo(accessToken: string): Promise<GoogleUserInfo> {
  const res = await googleFetch(GOOGLE_USERINFO_ENDPOINT, {
    method: "GET",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw await parseGoogleError(res, `Failed to load Google profile (${res.status})`);
  }
  return (await res.json()) as GoogleUserInfo;
}

function authJsonHeaders(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
  };
}

export async function listGoogleTaskLists(
  accessToken: string,
  onCall?: () => Promise<void> | void
): Promise<GoogleTaskListResource[]> {
  const items: GoogleTaskListResource[] = [];
  let pageToken: string | undefined;
  let pages = 0;

  while (pages < 10) {
    pages += 1;
    await onCall?.();
    const url = new URL(`${GOOGLE_TASKS_API_BASE}/users/@me/lists`);
    url.searchParams.set("maxResults", "100");
    if (pageToken) url.searchParams.set("pageToken", pageToken);

    const res = await googleFetch(url.toString(), {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      throw await parseGoogleError(res, `Failed to list Google task lists (${res.status})`);
    }
    const data = (await res.json()) as {
      items?: GoogleTaskListResource[];
      nextPageToken?: string;
    };
    if (Array.isArray(data.items)) {
      items.push(...data.items);
    }
    pageToken = data.nextPageToken;
    if (!pageToken) break;
  }

  return items;
}

export async function createGoogleTaskList(
  accessToken: string,
  title: string
): Promise<GoogleTaskListResource> {
  const res = await googleFetch(`${GOOGLE_TASKS_API_BASE}/users/@me/lists`, {
    method: "POST",
    headers: authJsonHeaders(accessToken),
    body: JSON.stringify({ title }),
  });
  if (!res.ok) {
    throw await parseGoogleError(res, `Failed to create Google task list (${res.status})`);
  }
  return (await res.json()) as GoogleTaskListResource;
}

export async function patchGoogleTaskList(
  accessToken: string,
  googleListId: string,
  title: string
): Promise<GoogleTaskListResource> {
  const res = await googleFetch(
    `${GOOGLE_TASKS_API_BASE}/users/@me/lists/${encodeURIComponent(googleListId)}`,
    {
      method: "PATCH",
      headers: authJsonHeaders(accessToken),
      body: JSON.stringify({ title }),
    }
  );
  if (!res.ok) {
    throw await parseGoogleError(res, `Failed to rename Google task list (${res.status})`);
  }
  return (await res.json()) as GoogleTaskListResource;
}

export async function deleteGoogleTaskList(
  accessToken: string,
  googleListId: string
): Promise<void> {
  const res = await googleFetch(
    `${GOOGLE_TASKS_API_BASE}/users/@me/lists/${encodeURIComponent(googleListId)}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (res.status === 404 || res.status === 410) return;
  if (!res.ok) {
    throw await parseGoogleError(res, `Failed to delete Google task list (${res.status})`);
  }
}

export async function listGoogleTasks(
  accessToken: string,
  googleListId: string,
  options?: {
    updatedMin?: string | null;
    showDeleted?: boolean;
    showHidden?: boolean;
    showCompleted?: boolean;
    onCall?: () => Promise<void> | void;
  }
): Promise<GoogleTaskResource[]> {
  const items: GoogleTaskResource[] = [];
  let pageToken: string | undefined;
  let pages = 0;

  while (pages < 20) {
    pages += 1;
    await options?.onCall?.();
    const url = new URL(
      `${GOOGLE_TASKS_API_BASE}/lists/${encodeURIComponent(googleListId)}/tasks`
    );
    url.searchParams.set("maxResults", "100");
    url.searchParams.set("showCompleted", options?.showCompleted === false ? "false" : "true");
    url.searchParams.set("showDeleted", options?.showDeleted === false ? "false" : "true");
    url.searchParams.set("showHidden", options?.showHidden === false ? "false" : "true");
    if (options?.updatedMin) {
      url.searchParams.set("updatedMin", options.updatedMin);
    }
    if (pageToken) {
      url.searchParams.set("pageToken", pageToken);
    }

    const res = await googleFetch(url.toString(), {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      throw await parseGoogleError(res, `Failed to list Google tasks (${res.status})`);
    }
    const data = (await res.json()) as {
      items?: GoogleTaskResource[];
      nextPageToken?: string;
    };
    if (Array.isArray(data.items)) {
      items.push(...data.items);
    }
    pageToken = data.nextPageToken;
    if (!pageToken) break;
  }

  return items;
}

export interface GoogleTaskPayload {
  title?: string;
  notes?: string | null;
  due?: string | null;
  status?: "needsAction" | "completed";
  completed?: string | null;
}

export async function insertGoogleTask(
  accessToken: string,
  googleListId: string,
  payload: GoogleTaskPayload,
  parentGoogleTaskId?: string | null
): Promise<GoogleTaskResource> {
  const url = new URL(
    `${GOOGLE_TASKS_API_BASE}/lists/${encodeURIComponent(googleListId)}/tasks`
  );
  if (parentGoogleTaskId) {
    url.searchParams.set("parent", parentGoogleTaskId);
  }
  const res = await googleFetch(url.toString(), {
    method: "POST",
    headers: authJsonHeaders(accessToken),
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw await parseGoogleError(res, `Failed to create Google task (${res.status})`);
  }
  return (await res.json()) as GoogleTaskResource;
}

export async function patchGoogleTask(
  accessToken: string,
  googleListId: string,
  googleTaskId: string,
  payload: GoogleTaskPayload
): Promise<GoogleTaskResource> {
  const res = await googleFetch(
    `${GOOGLE_TASKS_API_BASE}/lists/${encodeURIComponent(googleListId)}/tasks/${encodeURIComponent(googleTaskId)}`,
    {
      method: "PATCH",
      headers: authJsonHeaders(accessToken),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    throw await parseGoogleError(res, `Failed to update Google task (${res.status})`);
  }
  return (await res.json()) as GoogleTaskResource;
}

export async function moveGoogleTask(
  accessToken: string,
  googleListId: string,
  googleTaskId: string,
  parentGoogleTaskId: string | null
): Promise<GoogleTaskResource> {
  const url = new URL(
    `${GOOGLE_TASKS_API_BASE}/lists/${encodeURIComponent(googleListId)}/tasks/${encodeURIComponent(googleTaskId)}/move`
  );
  if (parentGoogleTaskId) {
    url.searchParams.set("parent", parentGoogleTaskId);
  }
  const res = await googleFetch(url.toString(), {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw await parseGoogleError(res, `Failed to move Google task (${res.status})`);
  }
  return (await res.json()) as GoogleTaskResource;
}

export async function deleteGoogleTask(
  accessToken: string,
  googleListId: string,
  googleTaskId: string
): Promise<void> {
  const res = await googleFetch(
    `${GOOGLE_TASKS_API_BASE}/lists/${encodeURIComponent(googleListId)}/tasks/${encodeURIComponent(googleTaskId)}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (res.status === 404 || res.status === 410) return;
  if (!res.ok) {
    throw await parseGoogleError(res, `Failed to delete Google task (${res.status})`);
  }
}

export async function getGoogleTask(
  accessToken: string,
  googleListId: string,
  googleTaskId: string
): Promise<GoogleTaskResource | null> {
  const res = await googleFetch(
    `${GOOGLE_TASKS_API_BASE}/lists/${encodeURIComponent(googleListId)}/tasks/${encodeURIComponent(googleTaskId)}`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (res.status === 404 || res.status === 410) return null;
  if (!res.ok) {
    throw await parseGoogleError(res, `Failed to fetch Google task (${res.status})`);
  }
  return (await res.json()) as GoogleTaskResource;
}
