import { createClient } from '@openauthjs/openauth/client';
import { createSubjects } from '@openauthjs/openauth/subject';
import { href } from 'react-router';
import { object, string } from 'valibot';
import {
  buildAuthClearCookieHeaders,
  clearAuthSessionIdCookie,
  parseAccountVaultCookie,
  parseAuthSessionCookie,
  parseGuestSessionCookie,
  parseRefreshCookie,
  parseSafeRedirectTo,
  parseSessionIdCookie,
  serializeAuthRefreshCookie,
  serializeAuthSessionCookie,
  serializeAuthSessionIdCookie,
} from './auth-cookies.server';
import { updateVaultAccountTokens } from './account-vault.server';
import {
  attachTokenToAuthSession,
  checkAccessTokenSession,
  isAuthSessionRevoked,
  revokeAuthSessionById,
} from './auth-sessions.server';
import { isGuestId } from './guest-access.server';
import { verifyAccessJwtWithJwks } from './jwks-verifier.server';

export {
  ACCOUNT_VAULT_COOKIE,
  AUTH_SESSION_COOKIE,
  AUTH_SESSION_ID_COOKIE,
  GUEST_SESSION_COOKIE,
  GUEST_SESSION_MAX_AGE_SECONDS,
  PKCE_COOKIE_NAME,
  PKCE_MAX_AGE_SECONDS,
  ACCESS_TOKEN_MAX_AGE_SECONDS,
  REFRESH_TOKEN_MAX_AGE_SECONDS,
  buildAuthClearCookieHeaders,
  buildCentralLogoutClearHeaders,
  clearAccountVaultCookie,
  clearAuthSessionIdCookie,
  clearPkceCookie,
  getCookieAttributes,
  getCookieDomain,
  getHostOnlyCookieAttributes,
  getPkceCookieAttributes,
  parseAccountVaultCookie,
  parseAuthSessionCookie,
  parseCookieValue,
  parseGuestSessionCookie,
  parsePkceCookie,
  parseRefreshCookie,
  parseSafeRedirectTo,
  parseSessionIdCookie,
  serializeAccountVaultCookie,
  serializeAuthRefreshCookie,
  serializeAuthSessionCookie,
  serializeAuthSessionIdCookie,
  serializeGuestSessionCookie,
  serializePkceCookie,
} from './auth-cookies.server';
export type { OAuthPkceChallenge } from './auth-cookies.server';

export interface AuthEnv {
  DB?: D1Database;
  CLIENT_ID_MAP?: string | Record<string, string>;
  OPENAUTH_ISSUER?: string;
  SYNX_ALLOWED_CLIENT_IDS?: string;
  ALLOW_DEV_TEST_AUTH?: string;
  ALLOW_DEV_REDIRECTS?: string;
}

export const LOCAL_TEST_TOKEN_PREFIX = 'e2e_test_session:';

export function isLocalTestAuthAllowed(request: Request, env: AuthEnv | null | undefined): boolean {
  if (env?.ALLOW_DEV_TEST_AUTH !== 'true') return false;

  try {
    const url = new URL(request.url);
    if (url.protocol !== 'http:') return false;
    const host = url.hostname.toLowerCase();
    return (
      host === '127.0.0.1' ||
      host === 'localhost' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.localhost')
    );
  } catch {
    return false;
  }
}

export function mintLocalTestToken({ userId, email }: { userId: string; email: string }): string {
  return `${LOCAL_TEST_TOKEN_PREFIX}${encodeURIComponent(userId)}:${encodeURIComponent(email)}`;
}

export function isLocalTestToken(token: string | null | undefined): boolean {
  return Boolean(token && token.startsWith(LOCAL_TEST_TOKEN_PREFIX));
}

export function parseLocalTestToken(token: string): { userId: string; email: string } | null {
  if (!isLocalTestToken(token)) return null;
  const payload = token.slice(LOCAL_TEST_TOKEN_PREFIX.length);
  const colon = payload.indexOf(':');
  if (colon <= 0) return null;
  try {
    const userId = decodeURIComponent(payload.slice(0, colon)).trim();
    const email = decodeURIComponent(payload.slice(colon + 1)).trim();
    if (!userId || !email || userId === 'guest' || userId.startsWith('guest_') || isGuestId(userId))
      return null;
    return { userId, email };
  } catch {
    return null;
  }
}

export interface TestLoginResult {
  allowed: boolean;
  error?: { message: string; status: number };
  session?: {
    userId: string;
    email: string;
    displayName?: string;
    suggestedName?: string;
    redirectTo: string;
    token: string;
  };
}

export function parseTestLoginRequest(
  request: Request,
  env: AuthEnv | null | undefined,
): TestLoginResult {
  if (!isLocalTestAuthAllowed(request, env)) {
    return { allowed: false };
  }

  const url = new URL(request.url);
  const isTestLoginRequested =
    url.searchParams.get('test_login') === 'true' ||
    url.searchParams.get('test_login') === '1' ||
    url.searchParams.has('test_user_id') ||
    url.searchParams.has('userId');

  if (!isTestLoginRequested) {
    return { allowed: false };
  }

  const hasRawUserIdParam = url.searchParams.has('test_user_id') || url.searchParams.has('userId');
  const rawUserId = (
    url.searchParams.get('test_user_id') || url.searchParams.get('userId')
  )?.trim();

  if (hasRawUserIdParam && !rawUserId) {
    return {
      allowed: true,
      error: { message: 'Invalid test user ID: ID cannot be empty', status: 400 },
    };
  }

  if (
    rawUserId &&
    (rawUserId === 'guest' || rawUserId.startsWith('guest_') || isGuestId(rawUserId))
  ) {
    return {
      allowed: true,
      error: {
        message: 'Invalid test user ID: guest IDs cannot be used for authenticated sessions',
        status: 400,
      },
    };
  }

  const rawEmail = (url.searchParams.get('test_email') || url.searchParams.get('email'))?.trim();

  if (rawEmail && !rawEmail.includes('@')) {
    return {
      allowed: true,
      error: { message: 'Invalid test email: must be a valid email address', status: 400 },
    };
  }

  const guestId = parseGuestSessionCookie(request);

  const userId =
    rawUserId || (guestId ? `user_${guestId}` : `user_e2e_${crypto.randomUUID().slice(0, 8)}`);
  const email = rawEmail || `${userId}@e2e.local`;
  const displayName = (
    url.searchParams.get('test_display_name') || url.searchParams.get('displayName')
  )?.trim();
  const suggestedName = (
    url.searchParams.get('test_suggested_name') || url.searchParams.get('suggestedName')
  )?.trim();
  const redirectToRaw = url.searchParams.get('redirectTo')?.trim();
  const redirectTo = parseSafeRedirectTo(redirectToRaw) || '/';

  const token = mintLocalTestToken({ userId, email });

  return {
    allowed: true,
    session: {
      userId,
      email,
      displayName,
      suggestedName,
      redirectTo,
      token,
    },
  };
}

export const subjects = createSubjects({
  user: object({
    id: string(),
    email: string(),
  }),
});

const clients = new Map<string, ReturnType<typeof createClient>>();

function redirect(url: string, init?: ResponseInit): Response {
  const headers = new Headers(init?.headers);
  headers.set('Location', url);
  return new Response(null, {
    status: init?.status ?? 302,
    headers,
  });
}

/**
 * Request-scoped storage for refreshed session cookies minted during SSR.
 * Collected by server.ts to append Set-Cookie headers onto outgoing responses.
 */
const requestRefreshedCookiesMap = new WeakMap<Request, string[]>();

export function getRefreshedCookies(request: Request): string[] {
  return requestRefreshedCookiesMap.get(request) || [];
}

export function recordRefreshedCookies(request: Request, cookies: string[]) {
  const existing = requestRefreshedCookiesMap.get(request) || [];
  requestRefreshedCookiesMap.set(request, [...existing, ...cookies]);
}

function lookupClientIdInMap(map: object, hostname: string): string | null {
  const entries = Object.entries(map);
  const exact = entries.find(([key, value]) => key === hostname && typeof value === 'string');
  if (exact && typeof exact[1] === 'string') return exact[1];
  const partial = entries.find(
    ([key, value]) => hostname.includes(key) && typeof value === 'string',
  );
  return partial && typeof partial[1] === 'string' ? partial[1] : null;
}

function getClientID(
  request: Request,
  env: AuthEnv | null | undefined,
  defaultClientID: string,
): string {
  const url = new URL(request.url);
  if (!env?.CLIENT_ID_MAP) return defaultClientID;
  try {
    const map: unknown =
      typeof env.CLIENT_ID_MAP === 'string' ? JSON.parse(env.CLIENT_ID_MAP) : env.CLIENT_ID_MAP;
    if (map && typeof map === 'object') {
      return lookupClientIdInMap(map, url.hostname) ?? defaultClientID;
    }
  } catch (e) {
    console.error('Failed to parse CLIENT_ID_MAP:', e);
  }
  return defaultClientID;
}

export function getAuthSettings(request: Request, env: AuthEnv | null | undefined) {
  const clientID = getClientID(request, env, 'synx');
  const issuer = (env && env.OPENAUTH_ISSUER) || 'https://auth.christran.io';
  return { clientID, issuer };
}

export function getAuthClient(request: Request, env: AuthEnv | null | undefined) {
  const { clientID, issuer } = getAuthSettings(request, env);
  const cacheKey = `${clientID}:${issuer}`;
  let client = clients.get(cacheKey);
  if (!client) {
    client = createClient({
      clientID,
      issuer,
    });
    clients.set(cacheKey, client);
  }
  return client;
}

/**
 * OAuth client IDs whose sYnID access tokens sYnX accepts. sYnID issues every
 * access token with `aud` set to the client ID that requested it, and the same
 * issuer signs tokens for other apps (illusYn, sYnapse). OpenAuth's
 * `client.verify` checks the signature, issuer, expiry, and token mode, but not
 * the audience, so sYnX checks it here. Both the web app and the mobile app sign
 * in as `synx`.
 */
export const DEFAULT_ALLOWED_CLIENT_IDS: readonly string[] = ['synx'];

/**
 * Allowed audiences for this deployment. `SYNX_ALLOWED_CLIENT_IDS` (comma-separated)
 * can override the default, e.g. for a preview host mapped to another client via
 * `CLIENT_ID_MAP`. Unset or empty falls back to the safe default.
 */
export function getAllowedClientIDs(env: AuthEnv | null | undefined): string[] {
  const raw = env?.SYNX_ALLOWED_CLIENT_IDS;
  if (typeof raw === 'string') {
    const ids = raw
      .split(',')
      .map((id) => id.trim())
      .filter((id) => id.length > 0);
    if (ids.length > 0) return ids;
  }
  return [...DEFAULT_ALLOWED_CLIENT_IDS];
}

/**
 * True when a verified token's `aud` claim names only allowed clients.
 * A missing or empty audience is rejected.
 */
export function isAllowedAudience(aud: unknown, allowed: readonly string[]): boolean {
  const values = typeof aud === 'string' ? [aud] : Array.isArray(aud) ? aud : [];
  if (values.length === 0) return false;
  return values.every((value) => typeof value === 'string' && allowed.includes(value));
}

export type VerifiedAccessToken = { userId: string; email: string };

export type VerifiedMcpAccessToken = {
  userId: string;
  email: string;
  /** Parsed OAuth scopes when the signed JWT carried a `scope` claim, or `null` when omitted. */
  scopes: string[] | null;
  /** Sanitized verified client ID from `azp` (preferred) or `client_id`. */
  clientId: string | null;
  /** Sanitized verified client display name from `client_name`. */
  clientName: string | null;
};

const MAX_MCP_CLIENT_ID_LENGTH = 64;
const MAX_MCP_CLIENT_NAME_LENGTH = 64;

/**
 * Strips ASCII control characters and collapses whitespace without regex control ranges.
 */
function stripControlCharsAndCollapse(raw: string): string {
  let out = '';
  let prevSpace = false;
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    const isControlOrSpace = code <= 0x20 || code === 0x7f;
    if (isControlOrSpace) {
      if (out.length > 0 && !prevSpace) {
        out += ' ';
        prevSpace = true;
      }
    } else {
      out += raw[i];
      prevSpace = false;
    }
  }
  return prevSpace ? out.slice(0, -1) : out;
}

/**
 * Sanitizes and bounds a verified OAuth client ID (from `azp` / `client_id`).
 */
export function sanitizeMcpClientId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const cleaned = trimmed.replace(/[^a-zA-Z0-9._:-]/g, '_').slice(0, MAX_MCP_CLIENT_ID_LENGTH);
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Sanitizes and bounds a verified OAuth client display name (from `client_name`).
 */
export function sanitizeMcpClientName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = stripControlCharsAndCollapse(raw).slice(0, MAX_MCP_CLIENT_NAME_LENGTH);
  return cleaned.length > 0 ? cleaned : null;
}

function parseVerifiedScopes(
  hasScopeClaim: boolean | undefined,
  rawScope: string | undefined,
): string[] | null {
  if (!hasScopeClaim) return null;
  if (typeof rawScope !== 'string') {
    // Non-string scope claim fails closed to empty scope set.
    return [];
  }
  const trimmed = rawScope.trim();
  if (!trimmed) return [];
  return [...new Set(trimmed.split(/\s+/).filter((s) => s.length > 0))];
}

/**
 * Single entry point for validating a sYnID access token in sYnX first-party
 * web and mobile (`/api/v1/*`) paths.
 * Verifies the ES256 signature, issuer, expiry, access mode, subject schema,
 * allowed first-party audience (`aud`), and server-side revocation state in
 * `auth_sessions`. MCP resource-audience tokens are strictly rejected here.
 */
export async function verifyAccessToken(
  request: Request,
  env: AuthEnv | null | undefined,
  token: string | null | undefined,
): Promise<VerifiedAccessToken | null> {
  if (!token) return null;
  if (isLocalTestToken(token)) {
    if (!isLocalTestAuthAllowed(request, env)) return null;
    return parseLocalTestToken(token);
  }
  const { issuer } = getAuthSettings(request, env);
  try {
    const verified = await verifyAccessJwtWithJwks(token, { issuer, subjects });
    if (!verified) return null;
    if (!isAllowedAudience(verified.aud, getAllowedClientIDs(env))) {
      console.warn('Rejected sYnID access token issued to another client');
      return null;
    }
    if (env?.DB) {
      const sessionStatus = await checkAccessTokenSession(env.DB, token);
      if (sessionStatus.status === 'revoked') {
        return null;
      }
    }
    const properties = verified.subject.properties;
    return {
      userId: properties.id,
      email: properties.email,
    };
  } catch {
    // Verification error (e.g. expired, malformed, JWKS unavailable)
    return null;
  }
}

function verifyLocalMcpTestToken(
  request: Request,
  env: AuthEnv | null | undefined,
  token: string,
): VerifiedMcpAccessToken | null {
  if (!isLocalTestAuthAllowed(request, env)) return null;
  const parsed = parseLocalTestToken(token);
  if (!parsed) return null;
  return {
    ...parsed,
    scopes: null,
    clientId: null,
    clientName: null,
  };
}

async function safeVerifyAccessJwt(token: string, issuer: string) {
  try {
    return await verifyAccessJwtWithJwks(token, { issuer, subjects });
  } catch {
    return null;
  }
}

async function isTokenSessionRevoked(db: D1Database | undefined, token: string): Promise<boolean> {
  if (!db) return false;
  try {
    const sessionStatus = await checkAccessTokenSession(db, token);
    return sessionStatus.status === 'revoked';
  } catch {
    // Fail closed on session lookup errors, matching outer catch semantics.
    return true;
  }
}

/**
 * Dedicated verifier for the remote Streamable HTTP `/mcp` endpoint.
 * Accepts verified sYnID ES256 access tokens with `aud` matching either the
 * MCP resource URL (`mcpResourceUrl`) or `SYNX_ALLOWED_CLIENT_IDS` (for
 * backward compatibility), and returns verified `scope`, `azp`/`client_id`,
 * and `client_name` claims. Never called by web/mobile/API auth paths.
 */
export async function verifyMcpAccessToken(
  request: Request,
  env: AuthEnv | null | undefined,
  token: string | null | undefined,
  mcpResourceUrl: string,
): Promise<VerifiedMcpAccessToken | null> {
  if (!token) return null;
  if (isLocalTestToken(token)) {
    return verifyLocalMcpTestToken(request, env, token);
  }
  const { issuer } = getAuthSettings(request, env);
  const verified = await safeVerifyAccessJwt(token, issuer);
  if (!verified) return null;
  const allowedAudiences = [...getAllowedClientIDs(env), mcpResourceUrl];
  if (!isAllowedAudience(verified.aud, allowedAudiences)) {
    console.warn('Rejected sYnID MCP access token with unexpected audience');
    return null;
  }
  if (await isTokenSessionRevoked(env?.DB, token)) {
    return null;
  }
  const properties = verified.subject.properties;
  return {
    userId: properties.id,
    email: properties.email,
    scopes: parseVerifiedScopes(verified.hasScopeClaim, verified.scope),
    clientId: sanitizeMcpClientId(verified.azp ?? verified.clientId),
    clientName: sanitizeMcpClientName(verified.clientName),
  };
}

const reconciledCentralLogoutRequests = new WeakSet<Request>();

/**
 * Reconciles central sYnID logout when sYnID cleared the shared `.christran.io`
 * auth cookies (`synx_auth_session`, `synx_refresh_session`) while sYnX's
 * host-only `synx_session_id` cookie is still present on the next request.
 */
async function reconcileCentralLogout(
  request: Request,
  env: AuthEnv | null | undefined,
): Promise<void> {
  if (reconciledCentralLogoutRequests.has(request)) return;
  reconciledCentralLogoutRequests.add(request);

  const sessionId = parseSessionIdCookie(request);
  if (!sessionId) return;
  if (parseAuthSessionCookie(request) || parseRefreshCookie(request)) return;

  if (env?.DB) {
    try {
      await revokeAuthSessionById(env.DB, sessionId, 'logout_central');
    } catch (err) {
      console.error('Failed to revoke centrally logged-out session:', err);
    }
  }
  recordRefreshedCookies(request, [clearAuthSessionIdCookie(request.url)]);
}

/**
 * Attempts silent session renewal using the synx_refresh_session cookie.
 * On success, verifies the new access token, links it to the active server-side session,
 * records refreshed Set-Cookie headers, and returns the authenticated user payload.
 */
export async function trySilentRefresh(
  request: Request,
  env: AuthEnv | null | undefined,
  expiredToken?: string | null,
): Promise<{ userId: string; email: string; token: string } | null> {
  const refreshToken = parseRefreshCookie(request);
  if (!refreshToken) return null;

  const sessionId = parseSessionIdCookie(request);
  if (sessionId && env?.DB) {
    try {
      if (await isAuthSessionRevoked(env.DB, sessionId)) {
        return null;
      }
    } catch (err) {
      console.error('Failed to check session revocation before refresh:', err);
    }
  }

  const client = getAuthClient(request, env);
  try {
    const refreshed = await client.refresh(refreshToken, {
      access: expiredToken || undefined,
    });
    if (refreshed.err || !refreshed.tokens) {
      return null;
    }

    const newAccessToken = refreshed.tokens.access;
    // Never hand back (or store) a refreshed token minted for another client.
    const verified = await verifyAccessToken(request, env, newAccessToken);
    if (!verified) {
      return null;
    }

    let attachedSessionId: string | null = null;
    if (env?.DB) {
      const attached = await attachTokenToAuthSession(env.DB, {
        sessionId,
        userId: verified.userId,
        source: 'web',
        accessToken: newAccessToken,
      });
      if (!attached.ok) {
        return null;
      }
      attachedSessionId = attached.sessionId;
    }

    const cookieHeaders: string[] = [serializeAuthSessionCookie(request.url, newAccessToken)];
    if (refreshed.tokens.refresh) {
      cookieHeaders.push(serializeAuthRefreshCookie(request.url, refreshed.tokens.refresh));
    }
    if (attachedSessionId && attachedSessionId !== sessionId) {
      cookieHeaders.push(serializeAuthSessionIdCookie(request.url, attachedSessionId));
    }
    recordRefreshedCookies(request, cookieHeaders);

    if (env?.DB) {
      const vaultId = parseAccountVaultCookie(request);
      if (vaultId) {
        try {
          await updateVaultAccountTokens(env.DB, vaultId, verified.userId, {
            accessToken: newAccessToken,
            refreshToken: refreshed.tokens.refresh ?? refreshToken,
            sessionId: attachedSessionId ?? sessionId,
          });
        } catch (vaultErr) {
          console.error('Failed to sync refreshed tokens into web account vault:', vaultErr);
        }
      }
    }

    return {
      userId: verified.userId,
      email: verified.email,
      token: newAccessToken,
    };
  } catch (err) {
    console.error('Web silent refresh failed:', err);
    return null;
  }
}

export async function requireUser(request: Request, env: AuthEnv | null | undefined) {
  await reconcileCentralLogout(request, env);
  const token = parseAuthSessionCookie(request);

  const verified = await verifyAccessToken(request, env, token);
  if (verified && token) {
    return { ...verified, token };
  }

  // Attempt silent renewal if the access token is missing, expired, or not issued to sYnX
  const renewed = await trySilentRefresh(request, env, token);
  if (renewed) {
    return renewed;
  }

  // Both token verification and refresh failed: clear cookies and redirect to login
  throw redirect(href('/login'), {
    headers: buildAuthClearCookieHeaders(request.url),
  });
}

export interface OptionalUserResult {
  userId: string;
  email: string;
  isLoggedIn: boolean;
  guestId: string | null;
  isNewGuest: boolean;
  /** The verified sYnID access token (server-side only; never send to the client). */
  accessToken: string | null;
}

/**
 * Cache resolved user/guest identity per incoming Request so repeated loader
 * calls on a single SSR turn (e.g. `_index` delegating to `listLoader`) reuse
 * the same minted guest ID and avoid redundant token verification.
 */
const requestOptionalUserMap = new WeakMap<Request, Promise<OptionalUserResult>>();

async function resolveOptionalUser(
  request: Request,
  env: AuthEnv | null | undefined,
): Promise<OptionalUserResult> {
  await reconcileCentralLogout(request, env);
  const token = parseAuthSessionCookie(request);

  const verified = await verifyAccessToken(request, env, token);
  if (verified) {
    return {
      userId: verified.userId,
      email: verified.email,
      isLoggedIn: true,
      guestId: null,
      isNewGuest: false,
      /** The verified sYnID access token (server-side only; never send to the client). */
      accessToken: token,
    };
  }

  // Attempt silent renewal if access token is missing or expired
  const renewed = await trySilentRefresh(request, env, token);
  if (renewed) {
    return {
      userId: renewed.userId,
      email: renewed.email,
      isLoggedIn: true,
      guestId: null,
      isNewGuest: false,
      accessToken: renewed.token,
    };
  }

  // Handle guest fallback
  // Only accept a cookie that holds an id this app minted (guest_<uuid>);
  // anything else gets a fresh guest id, so a guest can never act as another
  // user's id.
  const guestCandidate = parseGuestSessionCookie(request);
  let guestId: string | null = guestCandidate && isGuestId(guestCandidate) ? guestCandidate : null;
  let isNewGuest = false;
  if (!guestId) {
    guestId = `guest_${crypto.randomUUID()}`;
    isNewGuest = true;
  }

  return {
    userId: guestId,
    email: 'Guest User',
    isLoggedIn: false,
    guestId,
    isNewGuest,
    accessToken: null as string | null,
  };
}

export function getOptionalUser(
  request: Request,
  env: AuthEnv | null | undefined,
): Promise<OptionalUserResult> {
  const cached = requestOptionalUserMap.get(request);
  if (cached) return cached;
  const pending = resolveOptionalUser(request, env);
  requestOptionalUserMap.set(request, pending);
  return pending;
}

export async function verifyBearerToken(request: Request, env: AuthEnv | null | undefined) {
  const authHeader = request.headers.get('Authorization') || '';
  let token: string | null = null;
  const isBearer = authHeader.startsWith('Bearer ');
  if (isBearer) {
    token = authHeader.substring(7).trim();
  }

  if (!isBearer) {
    await reconcileCentralLogout(request, env);
  }
  const cookieToken = parseAuthSessionCookie(request);

  if (!token && cookieToken) {
    token = cookieToken;
  }

  const verified = await verifyAccessToken(request, env, token);
  if (verified && token) {
    return { ...verified, token };
  }

  // If this was a cookie-backed session and the access token expired, try silent refresh
  if (!isBearer) {
    const renewed = await trySilentRefresh(request, env, token);
    if (renewed) {
      return {
        userId: renewed.userId,
        email: renewed.email,
        token: renewed.token,
      };
    }
  }

  return null;
}

/**
 * Resolves the auth session binding for an authenticated WebSocket upgrade.
 * - Uses `synx_session_id` cookie or skips lookup for local E2E test tokens.
 * - Rejects revoked/expired (and any non-"active" / non-"untracked") token sessions with 401.
 * - Fails closed with 503 on transient D1 errors so clients retry with backoff rather
 *   than holding an unbound socket that bypasses session-revocation disconnects.
 */
export async function resolveSyncUpgradeSession(
  db: D1Database,
  request: Request,
  token: string,
): Promise<{ ok: true; sessionId: string | null } | { ok: false; response: Response }> {
  const cookieSessionId = parseSessionIdCookie(request);
  if (isLocalTestToken(token)) {
    return { ok: true, sessionId: cookieSessionId };
  }

  const hasBearer = (request.headers.get('Authorization') || '').startsWith('Bearer ');

  try {
    const tokenSession = await checkAccessTokenSession(db, token);
    if (tokenSession.status === 'active') {
      return { ok: true, sessionId: tokenSession.sessionId };
    }
    if (tokenSession.status === 'untracked') {
      // Legacy / pre-session-tracking tokens stay allowed without a sessionId binding,
      // matching `verifyAccessToken` in this module. Never let a cookie bypass Bearer auth.
      return { ok: true, sessionId: hasBearer ? null : cookieSessionId };
    }
    return {
      ok: false,
      response: Response.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  } catch (err) {
    console.error('[SyncWS] Session lookup failed during WebSocket upgrade:', err);
    return {
      ok: false,
      response: Response.json({ error: 'Live sync temporarily unavailable' }, { status: 503 }),
    };
  }
}
