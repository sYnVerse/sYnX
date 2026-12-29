import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import {
  exchangeGoogleAuthCode,
  fetchGoogleUserInfo,
  getGoogleTasksConfig,
  resolveGoogleTasksRedirectUri,
  type GoogleTasksConfig,
} from '../../services/google-tasks-client.server';
import { constantTimeEqual, encryptGoogleToken } from '../../services/google-crypto.server';
import {
  getHostOnlyCookieAttributes,
  parseCookieValue,
  parseSafeRedirectTo,
} from '../../services/auth-cookies.server';
import {
  clearGoogleAccessTokenCache,
  scheduleGoogleTasksPull,
} from '../../services/google-tasks-sync.server';
import { broadcastUserEvent } from '../../services/list-sync-broadcast.server';
import { GOOGLE_TASKS_SCOPE } from '@synx/shared';
import { GOOGLE_TASKS_STATE_COOKIE, parseSafeMobileReturnUri } from './google-tasks.connect';

type OAuthStateRow = {
  state: string;
  user_id: string;
  code_verifier: string;
  return_to: string | null;
  expires_at: number;
};

function redirectWithResult(input: {
  requestUrl: string;
  returnTo: string;
  status: 'connected' | 'error';
  errorCode?: string;
}): Response {
  const mobileReturn = parseSafeMobileReturnUri(input.returnTo);
  const origin = new URL(input.requestUrl).origin;
  const target = mobileReturn
    ? new URL(mobileReturn)
    : new URL(parseSafeRedirectTo(input.returnTo) ?? '/?settings=google-tasks', origin);
  target.searchParams.set('google_tasks', input.status);
  if (input.errorCode) target.searchParams.set('google_tasks_error', input.errorCode);
  const clearCookie = `${GOOGLE_TASKS_STATE_COOKIE}=; ${getHostOnlyCookieAttributes(input.requestUrl, 0)}`;
  return new Response(null, {
    status: 302,
    headers: {
      Location: target.toString(),
      'Cache-Control': 'no-store',
      'X-Frame-Options': 'DENY',
      'Set-Cookie': clearCookie,
    },
  });
}

async function consumeOAuthState(
  db: D1Database,
  state: string,
  now: number,
): Promise<OAuthStateRow | null> {
  const row = await db
    .prepare(
      'SELECT state, user_id, code_verifier, return_to, expires_at FROM google_oauth_states WHERE state = ?',
    )
    .bind(state)
    .first<OAuthStateRow>();
  if (row) {
    await db.prepare('DELETE FROM google_oauth_states WHERE state = ?').bind(state).run();
  }
  return row && row.expires_at >= now ? row : null;
}

async function persistConnectionTokens(input: {
  db: D1Database;
  config: GoogleTasksConfig;
  userId: string;
  tokens: { access_token: string; refresh_token?: string; scope?: string };
  now: number;
}): Promise<boolean> {
  const { db, config, userId, tokens, now } = input;
  clearGoogleAccessTokenCache(userId);
  if (!tokens.refresh_token) {
    const existing = await db
      .prepare('SELECT encrypted_refresh_token FROM google_connections WHERE user_id = ?')
      .bind(userId)
      .first<{ encrypted_refresh_token: string }>();
    if (!existing) return false;
    await db
      .prepare(
        'UPDATE google_connections SET needs_reconnect = 0, sync_enabled = 1, last_error = NULL, last_error_at = NULL, updated_at = ? WHERE user_id = ?',
      )
      .bind(now, userId)
      .run();
    return true;
  }

  const userInfo = await fetchGoogleUserInfo({ accessToken: tokens.access_token });
  const encrypted = await encryptGoogleToken({
    value: tokens.refresh_token,
    secret: config.tokenKey,
  });
  await db
    .prepare(
      `INSERT INTO google_connections (
         user_id, google_account_id, google_email, encrypted_refresh_token, scope,
         sync_enabled, needs_reconnect, last_sync_at, last_pull_at, last_pull_changed_at,
         last_error, last_error_at, daily_request_date, daily_request_count,
         connected_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 1, 0, NULL, NULL, NULL, NULL, NULL, NULL, 0, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         google_account_id = excluded.google_account_id,
         google_email = excluded.google_email,
         encrypted_refresh_token = excluded.encrypted_refresh_token,
         scope = excluded.scope,
         sync_enabled = 1,
         needs_reconnect = 0,
         last_error = NULL,
         last_error_at = NULL,
         updated_at = excluded.updated_at`,
    )
    .bind(
      userId,
      userInfo.sub,
      userInfo.email ?? null,
      encrypted,
      tokens.scope || GOOGLE_TASKS_SCOPE,
      now,
      now,
    )
    .run();
  return true;
}

async function completeOAuthExchange(input: {
  db: D1Database;
  config: GoogleTasksConfig;
  userId: string;
  code: string;
  codeVerifier: string;
  requestUrl: string;
  now: number;
}): Promise<boolean> {
  const redirectUri = resolveGoogleTasksRedirectUri({
    config: input.config,
    requestUrl: input.requestUrl,
  });
  const tokens = await exchangeGoogleAuthCode({
    config: input.config,
    code: input.code,
    codeVerifier: input.codeVerifier,
    redirectUri,
  });
  return persistConnectionTokens({
    db: input.db,
    config: input.config,
    userId: input.userId,
    tokens,
    now: input.now,
  });
}

async function resolveCallbackSession(input: {
  request: Request;
  context: ApiRouteArgs['context'];
  db: D1Database;
  state: string;
  now: number;
}): Promise<
  | { ok: true; stateRow: OAuthStateRow; userId: string }
  | { ok: false; code: string; returnTo?: string }
> {
  const stateRow = await consumeOAuthState(input.db, input.state, input.now);
  if (!stateRow) return { ok: false, code: 'state_expired' };
  const user = await getRequestApiAuth(input.request, input.context);
  if (!user || user.userId !== stateRow.user_id) {
    return { ok: false, code: 'auth_mismatch', returnTo: stateRow.return_to ?? undefined };
  }
  return { ok: true, stateRow, userId: user.userId };
}

function validateCallbackParams(
  request: Request,
): { ok: true; code: string; state: string } | { ok: false; errorCode: string } {
  const url = new URL(request.url);
  const oauthError = url.searchParams.get('error');
  if (oauthError) return { ok: false, errorCode: oauthError };
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state) return { ok: false, errorCode: 'missing_params' };
  const cookieState = parseCookieValue(request.headers.get('Cookie'), GOOGLE_TASKS_STATE_COOKIE);
  if (!cookieState || !constantTimeEqual({ expected: cookieState, actual: state })) {
    return { ok: false, errorCode: 'invalid_state' };
  }
  return { ok: true, code, state };
}

function hasMatchingStateCookie(request: Request, state: string | null): state is string {
  if (!state) return false;
  const cookieState = parseCookieValue(request.headers.get('Cookie'), GOOGLE_TASKS_STATE_COOKIE);
  if (!cookieState) return false;
  return constantTimeEqual({ expected: cookieState, actual: state });
}

async function resolveErrorReturnTo(input: {
  request: Request;
  db: D1Database;
  fallback: string;
  now: number;
}): Promise<string> {
  const state = new URL(input.request.url).searchParams.get('state');
  if (!hasMatchingStateCookie(input.request, state)) return input.fallback;
  const stateRow = await consumeOAuthState(input.db, state, input.now);
  return stateRow?.return_to ?? input.fallback;
}

export async function loader({ request, context }: ApiRouteArgs) {
  const cf = getCloudflareContext(context);
  const fallback = '/?settings=google-tasks';
  const fail = (errorCode: string, returnTo: string = fallback) =>
    redirectWithResult({ requestUrl: request.url, returnTo, status: 'error', errorCode });

  const now = Date.now();
  const params = validateCallbackParams(request);
  if (!params.ok) {
    const errorReturnTo = await resolveErrorReturnTo({ request, db: cf.env.DB, fallback, now });
    return fail(params.errorCode, errorReturnTo);
  }

  const config = getGoogleTasksConfig(cf.env);
  if (!config) return fail('not_configured');

  const session = await resolveCallbackSession({
    request,
    context,
    db: cf.env.DB,
    state: params.state,
    now,
  });
  if (!session.ok) return fail(session.code, session.returnTo);

  const returnTo = session.stateRow.return_to ?? fallback;
  try {
    const saved = await completeOAuthExchange({
      db: cf.env.DB,
      config,
      userId: session.userId,
      code: params.code,
      codeVerifier: session.stateRow.code_verifier,
      requestUrl: request.url,
      now,
    });
    if (!saved) return fail('missing_refresh_token', returnTo);
    scheduleGoogleTasksPull({ ctx: cf.ctx, env: cf.env, userId: session.userId, force: true });
    broadcastUserEvent(cf.ctx, cf.env, session.userId, { type: 'google_tasks_changed' });
    return redirectWithResult({ requestUrl: request.url, returnTo, status: 'connected' });
  } catch (err) {
    console.error('[GoogleTasks] OAuth callback failed:', err);
    return fail('token_exchange_failed', returnTo);
  }
}
