import type { Route } from './+types/logout';
import { href, redirect } from 'react-router';
import { RouteErrorBoundary } from '~/components/RouteErrorBoundary';
import {
  buildAuthClearCookieHeaders,
  clearAccountVaultCookie,
  getAuthSettings,
  isLocalTestAuthAllowed,
  isLocalTestToken,
  parseAccountVaultCookie,
  parseAuthSessionCookie,
  parseSessionIdCookie,
  verifyAccessToken,
  type AuthEnv,
} from '@synx/backend/services/auth.server';
import {
  revokeAuthSessionById,
  revokeAuthSessionForToken,
} from '@synx/backend/services/auth-sessions.server';
import {
  clearVault,
  listVaultSlots,
  removeVaultAccount,
} from '@synx/backend/services/account-vault.server';
import { activateWebAccountSlot } from '@synx/backend/services/web-account-switch.server';
import { planLogoutAction, planLogoutLoader } from '@synx/backend/services/logout-policy.server';
import { getCloudflareContext } from '@synx/backend/services/context.server';
import { broadcastSessionRevoked } from '@synx/backend/services/list-sync-broadcast.server';

type LogoutEnv = AuthEnv & { DB?: D1Database; LIST_SYNC_DO?: Env['LIST_SYNC_DO'] };
type ExecCtx = { waitUntil?: (p: Promise<unknown>) => void } | null;

interface LogoutContext {
  request: Request;
  env: LogoutEnv | null | undefined;
  execCtx?: ExecCtx;
}

function isTruthyParam(value: FormDataEntryValue | string | null): boolean {
  return value === 'true' || value === '1';
}

async function queryUserIdBySessionId(db: D1Database, sessionId: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT user_id FROM auth_sessions WHERE id = ?')
    .bind(sessionId)
    .first<{ user_id: string }>();
  return row?.user_id ?? null;
}

async function querySlotUserId(
  db: D1Database,
  vaultId: string,
  column: 'session_id' | 'access_token',
  value: string,
): Promise<string | null> {
  const row = await db
    .prepare(`SELECT user_id FROM web_account_slots WHERE vault_id = ? AND ${column} = ?`)
    .bind(vaultId, value)
    .first<{ user_id: string }>();
  return row?.user_id ?? null;
}

async function tryRevokeAccessTokenSession(
  ctx: LogoutContext,
  accessToken: string,
  sessionId: string | null,
): Promise<{ userId: string | null; revoked: boolean }> {
  try {
    const verified = await verifyAccessToken(ctx.request, ctx.env, accessToken);
    if (!verified) return { userId: null, revoked: false };

    if (!ctx.env?.DB || isLocalTestToken(accessToken)) {
      return { userId: verified.userId, revoked: false };
    }
    const result = await revokeAuthSessionForToken(ctx.env.DB, {
      token: accessToken,
      userId: verified.userId,
      source: 'web',
      sessionId,
      reason: 'logout_local',
    });
    broadcastSessionRevoked(ctx.execCtx, ctx.env, verified.userId, {
      sessionId: result.sessionId,
      reason: 'Logged out',
    });
    return { userId: verified.userId, revoked: true };
  } catch (err) {
    console.error('Failed to revoke web token on local logout:', err);
    return { userId: null, revoked: false };
  }
}

async function revokeSessionByIdFallback(
  db: D1Database,
  sessionId: string,
  knownUserId: string | null,
): Promise<string | null> {
  try {
    await revokeAuthSessionById(db, sessionId, 'logout_local');
    return knownUserId ?? (await queryUserIdBySessionId(db, sessionId));
  } catch (err) {
    console.error('Failed to revoke web session by id on local logout:', err);
    return knownUserId;
  }
}

async function revokeLocalWebSession(
  request: Request,
  env: LogoutEnv | null | undefined,
  execCtx?: ExecCtx,
): Promise<string | null> {
  const accessToken = parseAuthSessionCookie(request);
  const sessionId = parseSessionIdCookie(request);
  const ctx: LogoutContext = { request, env, execCtx };
  let resolvedUserId: string | null = null;

  if (accessToken) {
    const tokenResult = await tryRevokeAccessTokenSession(ctx, accessToken, sessionId);
    if (tokenResult.revoked) return tokenResult.userId;
    resolvedUserId = tokenResult.userId;
  }

  if (sessionId && env?.DB) {
    resolvedUserId = await revokeSessionByIdFallback(env.DB, sessionId, resolvedUserId);
  }

  if (resolvedUserId) {
    broadcastSessionRevoked(execCtx, env, resolvedUserId, {
      sessionId,
      reason: 'Logged out',
    });
  }

  return resolvedUserId;
}

async function resolveActiveUserIdForLogout(
  request: Request,
  env: (AuthEnv & { DB?: D1Database }) | null | undefined,
  vaultId: string | null,
): Promise<string | null> {
  const accessToken = parseAuthSessionCookie(request);
  if (accessToken) {
    const verified = await verifyAccessToken(request, env, accessToken).catch(() => null);
    if (verified) return verified.userId;
  }

  const db = env?.DB;
  if (!db) return null;

  const sessionId = parseSessionIdCookie(request);
  if (sessionId) {
    const fromSession = await queryUserIdBySessionId(db, sessionId);
    if (fromSession) return fromSession;
    if (vaultId) {
      const fromSlot = await querySlotUserId(db, vaultId, 'session_id', sessionId);
      if (fromSlot) return fromSlot;
    }
  }

  if (vaultId && accessToken) {
    return querySlotUserId(db, vaultId, 'access_token', accessToken);
  }
  return null;
}

function isFormContentType(contentType: string): boolean {
  return (
    contentType.includes('application/x-www-form-urlencoded') ||
    contentType.includes('multipart/form-data')
  );
}

async function isSignOutAllRequested(request: Request): Promise<boolean> {
  const url = new URL(request.url);
  if (isTruthyParam(url.searchParams.get('all'))) return true;
  if (request.method !== 'POST') return false;

  const contentType = request.headers.get('Content-Type') || '';
  if (!isFormContentType(contentType)) return false;

  try {
    const form = await request.clone().formData();
    return isTruthyParam(form.get('all'));
  } catch {
    return false;
  }
}

async function revokeAllVaultSessions(
  db: D1Database,
  vaultId: string,
  env?: Env,
  execCtx?: ExecCtx,
): Promise<void> {
  try {
    const slots = await listVaultSlots(db, vaultId);
    for (const slot of slots) {
      if (slot.sessionId) {
        await revokeAuthSessionById(db, slot.sessionId, 'logout_all').catch(() => {});
      }
      if (env && slot.userId) {
        broadcastSessionRevoked(execCtx, env, slot.userId, {
          sessionId: slot.sessionId ?? null,
          reason: 'Signed out of all accounts',
        });
      }
    }
    await clearVault(db, vaultId);
  } catch (err) {
    console.error('Failed to revoke all vault sessions:', err);
  }
}

function buildLogoutPlanRedirect(
  requestUrl: string,
  options: { clientID: string; issuer: string; forceLocal: boolean },
  vaultId: string | null,
): Response {
  const plan = planLogoutAction(requestUrl, options);
  const headers = plan.headers ?? new Headers();
  if (vaultId) {
    headers.append('Set-Cookie', clearAccountVaultCookie(requestUrl));
  }
  return redirect(plan.location, { headers });
}

async function tryVaultSingleAccountLogout(
  request: Request,
  env: Env,
  execCtx: ExecCtx,
  vaultId: string,
): Promise<Response | null> {
  const db = env.DB;
  if (!db) return null;

  const activeUserId = await resolveActiveUserIdForLogout(request, env, vaultId);
  if (!activeUserId) return null;

  await revokeLocalWebSession(request, env, execCtx);
  const remaining = await removeVaultAccount(db, vaultId, activeUserId);

  if (remaining.length === 1) {
    const activated = await activateWebAccountSlot(request, env, vaultId, remaining[0]);
    if (activated.ok) {
      return redirect(`${href('/')}?switched=1`, { headers: activated.headers });
    }
    return null;
  }
  if (remaining.length >= 2) {
    return redirect(href('/accounts/select'), {
      headers: buildAuthClearCookieHeaders(request.url),
    });
  }
  return null;
}

export const action = async ({ request, context }: Route.ActionArgs) => {
  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const { env, ctx: execCtx } = getCloudflareContext(context);
  const { clientID, issuer } = getAuthSettings(request, env);
  const forceLocal = isLocalTestAuthAllowed(request, env);
  const isLocalOnly = new URL(request.url).searchParams.get('local') === 'true' || forceLocal;
  const vaultId = parseAccountVaultCookie(request);
  const planOptions = { clientID, issuer, forceLocal };

  if (await isSignOutAllRequested(request)) {
    await revokeLocalWebSession(request, env, execCtx);
    if (vaultId && env.DB) {
      await revokeAllVaultSessions(env.DB, vaultId, env, execCtx);
    }
    return buildLogoutPlanRedirect(request.url, planOptions, vaultId);
  }

  if (vaultId && env.DB) {
    const vaultRedirect = await tryVaultSingleAccountLogout(request, env, execCtx, vaultId);
    if (vaultRedirect) return vaultRedirect;
  }

  if (isLocalOnly) {
    await revokeLocalWebSession(request, env, execCtx);
  }
  return buildLogoutPlanRedirect(request.url, planOptions, vaultId);
};

export const loader = async ({ request, context }: Route.LoaderArgs) => {
  const { env, ctx: execCtx } = getCloudflareContext(context);
  const forceLocal = isLocalTestAuthAllowed(request, env);
  const url = new URL(request.url);
  const vaultId = parseAccountVaultCookie(request);
  const signOutAll = isTruthyParam(url.searchParams.get('all'));
  const shouldRevoke = url.searchParams.get('local') === 'true' || forceLocal || signOutAll;

  if (shouldRevoke) {
    await revokeLocalWebSession(request, env, execCtx);
    if (signOutAll && vaultId && env.DB) {
      await revokeAllVaultSessions(env.DB, vaultId, env, execCtx);
    }
  }
  const plan = planLogoutLoader(request.url, { forceLocal });
  const headers = plan.headers ? new Headers(plan.headers) : null;
  if (signOutAll && vaultId) {
    const outHeaders = headers ?? new Headers();
    outHeaders.append('Set-Cookie', clearAccountVaultCookie(request.url));
    return redirect(plan.location, { headers: outHeaders });
  }
  return redirect(plan.location, headers ? { headers } : undefined);
};

export default function Logout() {
  return null;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} routeId="logout" preset="auth" />;
}
