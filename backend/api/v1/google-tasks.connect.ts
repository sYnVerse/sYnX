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
const STATE_TTL_SECONDS = 600; // 10 minutes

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
  const source = url.searchParams.get('source');
  const rawReturnTo = url.searchParams.get('returnTo');
  const returnTo =
    parseSafeRedirectTo(rawReturnTo) ??
    (source === 'mobile' ? '/?settings=google-tasks&source=mobile' : '/?settings=google-tasks');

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
