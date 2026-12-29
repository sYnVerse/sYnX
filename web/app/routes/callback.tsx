import type { Route } from './+types/callback';
import { href, redirect } from 'react-router';
import { RouteErrorBoundary } from '~/components/RouteErrorBoundary';
import {
  getAuthClient,
  getAuthSettings,
  parseAccountVaultCookie,
  parseSafeRedirectTo,
  serializeAccountVaultCookie,
  verifyAccessToken,
} from '@synx/backend/services/auth.server';
import { createAuthSession } from '@synx/backend/services/auth-sessions.server';
import { generateVaultId, upsertVaultAccount } from '@synx/backend/services/account-vault.server';
import { syncProviderProfile } from '@synx/backend/services/provider-profile.server';
import {
  clearPkceCookie,
  parsePkceCookie,
  serializeAuthRefreshCookie,
  serializeAuthSessionCookie,
  serializeAuthSessionIdCookie,
} from '@synx/backend/services/auth-cookies.server';
import { getCloudflareContext } from '@synx/backend/services/context.server';
import { broadcastUserEvent } from '@synx/backend/services/list-sync-broadcast.server';

export const loader = async ({ request, context }: Route.LoaderArgs) => {
  const { env, ctx } = getCloudflareContext(context);
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const clearPkce = clearPkceCookie(request.url);

  const reject = () =>
    redirect(href('/login'), {
      headers: {
        'Set-Cookie': clearPkce,
      },
    });

  if (!code || !state) {
    return reject();
  }

  const challenge = parsePkceCookie(request);
  if (!challenge || challenge.state !== state || !challenge.verifier) {
    console.error('OAuth callback rejected: missing or mismatched PKCE state/verifier');
    return reject();
  }

  const client = getAuthClient(request, env);
  const callbackUrl = url.origin + href('/callback');

  try {
    const exchanged = await client.exchange(code, callbackUrl, challenge.verifier);
    if (exchanged.err) {
      console.error('Token exchange failed:', exchanged.err);
      return reject();
    }

    const { access, refresh } = exchanged.tokens;
    // Only store a session that sYnX itself will accept (valid and issued to sYnX).
    const verified = await verifyAccessToken(request, env, access);
    if (!verified) {
      console.error('Token exchange returned an access token sYnX does not accept');
      return reject();
    }
    // Pick up the provider photo / suggested name right after sign-in. Best-effort
    // and time-limited: a slow, failing or missing sYnID /userinfo never blocks sign-in.
    await syncProviderProfile(env.DB, {
      userId: verified.userId,
      email: verified.email,
      accessToken: access,
      issuer: getAuthSettings(request, env).issuer,
      force: true,
      onProfileChanged: () => {
        broadcastUserEvent(ctx, env, verified.userId, {
          type: 'user_settings_changed',
          scope: 'account',
        });
      },
    });
    let sessionId: string | null = null;
    if (env.DB) {
      sessionId = await createAuthSession(env.DB, {
        userId: verified.userId,
        source: 'web',
        accessToken: access,
      });
    }
    const headers = new Headers();
    // Always clear the short-lived PKCE cookie after a successful exchange.
    headers.append('Set-Cookie', clearPkce);

    if (env.DB) {
      const vaultId = parseAccountVaultCookie(request) || generateVaultId();
      const upsert = await upsertVaultAccount(env.DB, {
        vaultId,
        userId: verified.userId,
        email: verified.email,
        displayName: null,
        accessToken: access,
        refreshToken: refresh ?? null,
        sessionId,
        updatedAt: Date.now(),
      });
      if (!upsert.ok && challenge.addAccount) {
        return redirect('/?accountLimit=1', {
          headers: {
            'Set-Cookie': clearPkce,
          },
        });
      }
      headers.append('Set-Cookie', serializeAccountVaultCookie(request.url, vaultId));
    }

    headers.append('Set-Cookie', serializeAuthSessionCookie(request.url, access));
    if (refresh) {
      headers.append('Set-Cookie', serializeAuthRefreshCookie(request.url, refresh));
    }
    if (sessionId) {
      headers.append('Set-Cookie', serializeAuthSessionIdCookie(request.url, sessionId));
    }

    // Determine return destination
    let destination = challenge.redirectTo;
    // Guest list paths (/guest_...) were temporary in local storage; after sign-in,
    // they migrate to the user's primary/owned lists, so resolve to the owned list.
    if (destination?.startsWith('/guest_')) {
      destination = undefined;
    }

    const safeDestination = parseSafeRedirectTo(destination);
    let targetLocation = href('/');
    if (safeDestination && safeDestination !== href('/')) {
      targetLocation = `${href('/')}?redirectTo=${encodeURIComponent(safeDestination)}`;
    } else if (challenge.addAccount) {
      targetLocation = `${href('/')}?switched=1`;
    }

    // Send the browser to / (which the mobile app has never claimed).
    // The web root route resolves the primary list and renders TodoPage directly,
    // avoiding Android App Links intercepting HTTP 302 redirects to /<uuid>.
    return redirect(targetLocation, { headers });
  } catch (error) {
    console.error('Callback handler error:', error);
    return reject();
  }
};

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} routeId="callback" preset="auth" />;
}
