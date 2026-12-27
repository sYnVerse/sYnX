/**
 * Thin, timeout-bounded REST client for Google OAuth 2.0 and Google Tasks API v1.
 * Every outbound call enforces an AbortSignal timeout so slow Google responses
 * never stall a Cloudflare Worker isolate.
 */

import { GOOGLE_TASKS_OPENID_SCOPES, GOOGLE_TASKS_SCOPE } from '@synx/shared';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
const GOOGLE_USERINFO_ENDPOINT = 'https://openidconnect.googleapis.com/v1/userinfo';
const GOOGLE_TASKS_API_BASE = 'https://tasks.googleapis.com/tasks/v1';

export const GOOGLE_API_TIMEOUT_MS = 8_000;

const RATE_LIMIT_CODES = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded']);
const RETRYABLE_STATUSES = new Set([0, 408, 429]);
const NOT_FOUND_STATUSES = new Set([404, 410]);

export interface GoogleTasksConfig {
  clientId: string;
  clientSecret: string;
  tokenKey: string;
  redirectUri?: string;
}

export interface GoogleTasksEnvConfig {
  GOOGLE_TASKS_CLIENT_ID?: string;
  GOOGLE_TASKS_CLIENT_SECRET?: string;
  GOOGLE_TASKS_TOKEN_KEY?: string;
  GOOGLE_TASKS_REDIRECT_URI?: string;
}

export interface GoogleListRef {
  accessToken: string;
  googleListId: string;
}

export interface GoogleTaskRef extends GoogleListRef {
  googleTaskId: string;
}

export interface GoogleTaskPayload {
  title?: string;
  notes?: string | null;
  due?: string | null;
  status?: 'needsAction' | 'completed';
  completed?: string | null;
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
  status?: 'needsAction' | 'completed';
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

function trimNonEmpty(value?: string): string | undefined {
  const trimmed = value?.trim();
  return trimmed || undefined;
}

export function getGoogleTasksConfig(
  env: GoogleTasksEnvConfig | null | undefined,
): GoogleTasksConfig | null {
  const clientId = trimNonEmpty(env?.GOOGLE_TASKS_CLIENT_ID);
  const clientSecret = trimNonEmpty(env?.GOOGLE_TASKS_CLIENT_SECRET);
  const tokenKey = trimNonEmpty(env?.GOOGLE_TASKS_TOKEN_KEY);
  if (!clientId || !clientSecret || !tokenKey) return null;
  return {
    clientId,
    clientSecret,
    tokenKey,
    redirectUri: trimNonEmpty(env?.GOOGLE_TASKS_REDIRECT_URI),
  };
}

export function resolveGoogleTasksRedirectUri(input: {
  config: GoogleTasksConfig;
  requestUrl: string;
}): string {
  return (
    input.config.redirectUri ?? `${new URL(input.requestUrl).origin}/api/v1/google-tasks/callback`
  );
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
    options?: { code?: string; isInvalidGrant?: boolean },
  ) {
    super(message);
    this.name = 'GoogleApiError';
    const code = options?.code;
    this.status = status;
    this.code = code;
    this.isInvalidGrant = Boolean(options?.isInvalidGrant || code === 'invalid_grant');
    this.isRateLimit = status === 429 || (code !== undefined && RATE_LIMIT_CODES.has(code));
    this.isNotFound = NOT_FOUND_STATUSES.has(status);
    this.isRetryable = !this.isInvalidGrant && (RETRYABLE_STATUSES.has(status) || status >= 500);
  }
}

function withTimeout(timeoutMs: number = GOOGLE_API_TIMEOUT_MS): AbortSignal {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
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
    if (typeof data.error === 'string') {
      code = data.error;
      isInvalidGrant = data.error === 'invalid_grant';
      message = data.error_description || data.error || fallback;
    } else if (data.error && typeof data.error === 'object') {
      code = data.error.errors?.[0]?.reason;
      message = data.error.message || fallback;
    }
  } catch {
    // Non-JSON error body
  }
  return new GoogleApiError(message, res.status, { code, isInvalidGrant });
}

interface GoogleRequestSpec {
  url: string;
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  accessToken?: string;
  jsonBody?: unknown;
  formBody?: URLSearchParams;
  errorLabel: string;
  allowNotFound?: boolean;
}

async function sendGoogleRequest(spec: GoogleRequestSpec): Promise<Response | null> {
  const headers: Record<string, string> = {};
  if (spec.accessToken) headers.Authorization = `Bearer ${spec.accessToken}`;
  let body: string | undefined;
  if (spec.jsonBody !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(spec.jsonBody);
  } else if (spec.formBody) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = spec.formBody.toString();
  }

  let res: Response;
  try {
    res = await fetch(spec.url, {
      method: spec.method ?? 'GET',
      headers,
      body,
      signal: withTimeout(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Google API request failed';
    throw new GoogleApiError(msg, 0);
  }

  if (spec.allowNotFound && NOT_FOUND_STATUSES.has(res.status)) return null;
  if (!res.ok) {
    throw await parseGoogleError(res, `${spec.errorLabel} (${res.status})`);
  }
  return res;
}

async function requestGoogleJson<T>(spec: GoogleRequestSpec): Promise<T> {
  const res = await sendGoogleRequest(spec);
  return (await res!.json()) as T;
}

async function fetchPagedItems<T>(input: {
  baseUrl: string;
  accessToken: string;
  maxPages: number;
  errorLabel: string;
  onCall?: () => Promise<void> | void;
}): Promise<T[]> {
  const items: T[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < input.maxPages; page++) {
    await input.onCall?.();
    const url = new URL(input.baseUrl);
    url.searchParams.set('maxResults', '100');
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    const data = await requestGoogleJson<{ items?: T[]; nextPageToken?: string }>({
      url: url.toString(),
      accessToken: input.accessToken,
      errorLabel: input.errorLabel,
    });
    if (Array.isArray(data.items)) items.push(...data.items);
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }

  return items;
}

export function buildGoogleTasksAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', `${GOOGLE_TASKS_OPENID_SCOPES} ${GOOGLE_TASKS_SCOPE}`);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('include_granted_scopes', 'false');
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

export function exchangeGoogleAuthCode(params: {
  config: GoogleTasksConfig;
  code: string;
  codeVerifier: string;
  redirectUri: string;
}): Promise<GoogleTokenResponse> {
  return requestGoogleJson<GoogleTokenResponse>({
    url: GOOGLE_TOKEN_ENDPOINT,
    method: 'POST',
    formBody: new URLSearchParams({
      client_id: params.config.clientId,
      client_secret: params.config.clientSecret,
      code: params.code,
      code_verifier: params.codeVerifier,
      grant_type: 'authorization_code',
      redirect_uri: params.redirectUri,
    }),
    errorLabel: 'Token exchange failed',
  });
}

export function refreshGoogleAccessToken(params: {
  config: GoogleTasksConfig;
  refreshToken: string;
}): Promise<GoogleTokenResponse> {
  return requestGoogleJson<GoogleTokenResponse>({
    url: GOOGLE_TOKEN_ENDPOINT,
    method: 'POST',
    formBody: new URLSearchParams({
      client_id: params.config.clientId,
      client_secret: params.config.clientSecret,
      refresh_token: params.refreshToken,
      grant_type: 'refresh_token',
    }),
    errorLabel: 'Token refresh failed',
  });
}

export async function revokeGoogleToken(input: { token: string }): Promise<void> {
  try {
    await sendGoogleRequest({
      url: GOOGLE_REVOKE_ENDPOINT,
      method: 'POST',
      formBody: new URLSearchParams({ token: input.token }),
      errorLabel: 'Token revoke failed',
    });
  } catch {
    // Best-effort revocation; local deletion always proceeds.
  }
}

export function fetchGoogleUserInfo(input: { accessToken: string }): Promise<GoogleUserInfo> {
  return requestGoogleJson<GoogleUserInfo>({
    url: GOOGLE_USERINFO_ENDPOINT,
    accessToken: input.accessToken,
    errorLabel: 'Failed to load Google profile',
  });
}

export function listGoogleTaskLists(input: {
  accessToken: string;
  onCall?: () => Promise<void> | void;
}): Promise<GoogleTaskListResource[]> {
  return fetchPagedItems<GoogleTaskListResource>({
    baseUrl: `${GOOGLE_TASKS_API_BASE}/users/@me/lists`,
    accessToken: input.accessToken,
    maxPages: 10,
    errorLabel: 'Failed to list Google task lists',
    onCall: input.onCall,
  });
}

export function createGoogleTaskList(input: {
  accessToken: string;
  title: string;
}): Promise<GoogleTaskListResource> {
  return requestGoogleJson<GoogleTaskListResource>({
    url: `${GOOGLE_TASKS_API_BASE}/users/@me/lists`,
    method: 'POST',
    accessToken: input.accessToken,
    jsonBody: { title: input.title },
    errorLabel: 'Failed to create Google task list',
  });
}

export function patchGoogleTaskList(input: {
  ref: GoogleListRef;
  title: string;
}): Promise<GoogleTaskListResource> {
  return requestGoogleJson<GoogleTaskListResource>({
    url: `${GOOGLE_TASKS_API_BASE}/users/@me/lists/${encodeURIComponent(input.ref.googleListId)}`,
    method: 'PATCH',
    accessToken: input.ref.accessToken,
    jsonBody: { title: input.title },
    errorLabel: 'Failed to rename Google task list',
  });
}

export async function deleteGoogleTaskList(ref: GoogleListRef): Promise<void> {
  await sendGoogleRequest({
    url: `${GOOGLE_TASKS_API_BASE}/users/@me/lists/${encodeURIComponent(ref.googleListId)}`,
    method: 'DELETE',
    accessToken: ref.accessToken,
    errorLabel: 'Failed to delete Google task list',
    allowNotFound: true,
  });
}

export interface ListGoogleTasksOptions {
  updatedMin?: string | null;
  showDeleted?: boolean;
  showHidden?: boolean;
  showCompleted?: boolean;
  onCall?: () => Promise<void> | void;
}

export function listGoogleTasks(
  ref: GoogleListRef,
  options?: ListGoogleTasksOptions,
): Promise<GoogleTaskResource[]> {
  const url = new URL(
    `${GOOGLE_TASKS_API_BASE}/lists/${encodeURIComponent(ref.googleListId)}/tasks`,
  );
  url.searchParams.set('showCompleted', String(options?.showCompleted !== false));
  url.searchParams.set('showDeleted', String(options?.showDeleted !== false));
  url.searchParams.set('showHidden', String(options?.showHidden !== false));
  if (options?.updatedMin) url.searchParams.set('updatedMin', options.updatedMin);

  return fetchPagedItems<GoogleTaskResource>({
    baseUrl: url.toString(),
    accessToken: ref.accessToken,
    maxPages: 20,
    errorLabel: 'Failed to list Google tasks',
    onCall: options?.onCall,
  });
}

export function insertGoogleTask(input: {
  ref: GoogleListRef;
  payload: GoogleTaskPayload;
  parentGoogleTaskId?: string | null;
}): Promise<GoogleTaskResource> {
  const url = new URL(
    `${GOOGLE_TASKS_API_BASE}/lists/${encodeURIComponent(input.ref.googleListId)}/tasks`,
  );
  if (input.parentGoogleTaskId) url.searchParams.set('parent', input.parentGoogleTaskId);
  return requestGoogleJson<GoogleTaskResource>({
    url: url.toString(),
    method: 'POST',
    accessToken: input.ref.accessToken,
    jsonBody: input.payload,
    errorLabel: 'Failed to create Google task',
  });
}

export function patchGoogleTask(input: {
  ref: GoogleTaskRef;
  payload: GoogleTaskPayload;
}): Promise<GoogleTaskResource> {
  const { accessToken, googleListId, googleTaskId } = input.ref;
  return requestGoogleJson<GoogleTaskResource>({
    url: `${GOOGLE_TASKS_API_BASE}/lists/${encodeURIComponent(googleListId)}/tasks/${encodeURIComponent(googleTaskId)}`,
    method: 'PATCH',
    accessToken,
    jsonBody: input.payload,
    errorLabel: 'Failed to update Google task',
  });
}

export function moveGoogleTask(input: {
  ref: GoogleTaskRef;
  parentGoogleTaskId: string | null;
}): Promise<GoogleTaskResource> {
  const { accessToken, googleListId, googleTaskId } = input.ref;
  const url = new URL(
    `${GOOGLE_TASKS_API_BASE}/lists/${encodeURIComponent(googleListId)}/tasks/${encodeURIComponent(googleTaskId)}/move`,
  );
  if (input.parentGoogleTaskId) url.searchParams.set('parent', input.parentGoogleTaskId);
  return requestGoogleJson<GoogleTaskResource>({
    url: url.toString(),
    method: 'POST',
    accessToken,
    errorLabel: 'Failed to move Google task',
  });
}

export async function deleteGoogleTask(ref: GoogleTaskRef): Promise<void> {
  await sendGoogleRequest({
    url: `${GOOGLE_TASKS_API_BASE}/lists/${encodeURIComponent(ref.googleListId)}/tasks/${encodeURIComponent(ref.googleTaskId)}`,
    method: 'DELETE',
    accessToken: ref.accessToken,
    errorLabel: 'Failed to delete Google task',
    allowNotFound: true,
  });
}

export async function getGoogleTask(ref: GoogleTaskRef): Promise<GoogleTaskResource | null> {
  const res = await sendGoogleRequest({
    url: `${GOOGLE_TASKS_API_BASE}/lists/${encodeURIComponent(ref.googleListId)}/tasks/${encodeURIComponent(ref.googleTaskId)}`,
    accessToken: ref.accessToken,
    errorLabel: 'Failed to fetch Google task',
    allowNotFound: true,
  });
  return res ? ((await res.json()) as GoogleTaskResource) : null;
}
