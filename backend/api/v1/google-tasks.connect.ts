import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import {
  buildGoogleTasksAuthUrl,
  getGoogleTasksConfig,
  resolveGoogleTasksRedirectUri,
} from '../../services/google-tasks-client.server';
import {
  computePkceChallenge,
  generateOAuthState,
  generatePkceVerifier,
} from '../../services/google-crypto.server';
import {
  getHostOnlyCookieAttributes,
  parseSafeRedirectTo,
} from '../../services/auth-cookies.server';

export const GOOGLE_TASKS_STATE_COOKIE = 'synx_gtasks_state';
export const GOOGLE_TASKS_MOBILE_DEFAULT_RETURN_TO = 'synx://settings/google-tasks';
const STATE_TTL_SECONDS = 600; // 10 minutes

function isValidMobileReturnHost(parsed: URL): boolean {
  if (parsed.protocol !== 'synx:') return false;
  if (parsed.username || parsed.password) return false;
  return /^[a-z0-9-]+$/i.test(parsed.host);
}

/**
 * Strictly validates a mobile deep-link return URI for Google Tasks OAuth.
 * Only allows the `synx://` scheme with no credentials, backslashes, or weird hosts.
 */
export function parseSafeMobileReturnUri(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!/^synx:\/\//i.test(trimmed) || trimmed.includes('\\')) return undefined;
  try {
    const parsed = new URL(trimmed);
    return isValidMobileReturnHost(parsed) ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function resolveGoogleTasksReturnTo(input: {
  rawReturnTo: string | null | undefined;
  source: string | null | undefined;
}): string {
  if (input.source === 'mobile') {
    return parseSafeMobileReturnUri(input.rawReturnTo) ?? GOOGLE_TASKS_MOBILE_DEFAULT_RETURN_TO;
  }
  return parseSafeRedirectTo(input.rawReturnTo) ?? '/?settings=google-tasks';
}

export async function loader({ request, context }: ApiRouteArgs) {
  const env = getCloudflareContext(context).env;
  const user = await getRequestApiAuth(request, context);
  if (!user) {
    const url = new URL(request.url);
    const returnTo = encodeURIComponent(url.pathname + url.search);
    return Response.redirect(`${url.origin}/login?redirectTo=${returnTo}`, 302);
  }

  const config = getGoogleTasksConfig(env);
  if (!config) {
    return Response.json(
      { error: 'Google Tasks sync is not configured on this server.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const url = new URL(request.url);
  const returnTo = resolveGoogleTasksReturnTo({
    rawReturnTo: url.searchParams.get('returnTo'),
    source: url.searchParams.get('source'),
  });

  const state = generateOAuthState();
  const codeVerifier = generatePkceVerifier();
  const codeChallenge = await computePkceChallenge(codeVerifier);
  const now = Date.now();
  const expiresAt = now + STATE_TTL_SECONDS * 1000;

  await env.DB.prepare(
    `INSERT INTO google_oauth_states (state, user_id, code_verifier, return_to, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(state, user.userId, codeVerifier, returnTo, expiresAt, now)
    .run();

  const redirectUri = resolveGoogleTasksRedirectUri({ config, requestUrl: request.url });
  const authUrl = buildGoogleTasksAuthUrl({
    clientId: config.clientId,
    redirectUri,
    state,
    codeChallenge,
  });

  const cookie = `${GOOGLE_TASKS_STATE_COOKIE}=${encodeURIComponent(state)}; ${getHostOnlyCookieAttributes(
    request.url,
    STATE_TTL_SECONDS,
  )}`;

  const accept = request.headers.get('Accept') ?? '';
  if (url.searchParams.get('format') === 'json' || accept.includes('application/json')) {
    return Response.json(
      { authUrl },
      {
        headers: {
          'Cache-Control': 'no-store',
          'Set-Cookie': cookie,
        },
      },
    );
  }

  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl,
      'Cache-Control': 'no-store',
      'Set-Cookie': cookie,
    },
  });
}
