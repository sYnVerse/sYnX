import type { ApiRouteArgs } from "../types";
import { getCloudflareContext } from "../../services/context.server";
import { getRequestApiAuth } from "../../services/auth-context.server";
import {
  exchangeGoogleAuthCode,
  fetchGoogleUserInfo,
  getGoogleTasksConfig,
  resolveGoogleTasksRedirectUri,
} from "../../services/google-tasks-client.server";
import {
  constantTimeEqual,
  encryptGoogleToken,
} from "../../services/google-crypto.server";
import {
  getHostOnlyCookieAttributes,
  parseCookieValue,
  parseSafeRedirectTo,
} from "../../services/auth-cookies.server";
import { scheduleGoogleTasksPull } from "../../services/google-tasks-sync.server";
import { GOOGLE_TASKS_SCOPE } from "@synx/shared";
import { GOOGLE_TASKS_STATE_COOKIE } from "./google-tasks.connect";

type OAuthStateRow = {
  state: string;
  user_id: string;
  code_verifier: string;
  return_to: string | null;
  expires_at: number;
};

function redirectWithResult(
  requestUrl: string,
  returnTo: string,
  status: "connected" | "error",
  errorCode?: string
): Response {
  const origin = new URL(requestUrl).origin;
  const target = new URL(parseSafeRedirectTo(returnTo) ?? "/?settings=google-tasks", origin);
  target.searchParams.set("google_tasks", status);
  if (errorCode) {
    target.searchParams.set("google_tasks_error", errorCode);
  }
  const clearCookie = `${GOOGLE_TASKS_STATE_COOKIE}=; ${getHostOnlyCookieAttributes(
    requestUrl,
    0
  )}`;
  return new Response(null, {
    status: 302,
    headers: {
      Location: target.toString(),
      "Cache-Control": "no-store",
      "X-Frame-Options": "DENY",
      "Set-Cookie": clearCookie,
    },
  });
}

export async function loader({ request, context }: ApiRouteArgs) {
  const cf = getCloudflareContext(context);
  const env = cf.env;
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const oauthError = url.searchParams.get("error");

  if (oauthError) {
    return redirectWithResult(request.url, "/?settings=google-tasks", "error", oauthError);
  }

  if (!code || !state) {
    return redirectWithResult(request.url, "/?settings=google-tasks", "error", "missing_params");
  }

  const cookieState = parseCookieValue(request.headers.get("Cookie"), GOOGLE_TASKS_STATE_COOKIE);
  if (!cookieState || !constantTimeEqual(cookieState, state)) {
    return redirectWithResult(request.url, "/?settings=google-tasks", "error", "invalid_state");
  }

  const config = getGoogleTasksConfig(env);
  if (!config) {
    return redirectWithResult(request.url, "/?settings=google-tasks", "error", "not_configured");
  }

  const now = Date.now();
  const stateRow = await env.DB.prepare(
    "SELECT state, user_id, code_verifier, return_to, expires_at FROM google_oauth_states WHERE state = ?"
  )
    .bind(state)
    .first<OAuthStateRow>();

  // Always consume the state row immediately to prevent replay.
  if (stateRow) {
    await env.DB.prepare("DELETE FROM google_oauth_states WHERE state = ?").bind(state).run();
  }

  if (!stateRow || stateRow.expires_at < now) {
    return redirectWithResult(request.url, "/?settings=google-tasks", "error", "state_expired");
  }

  const user = await getRequestApiAuth(request, context);
  if (!user || user.userId !== stateRow.user_id) {
    return redirectWithResult(
      request.url,
      stateRow.return_to ?? "/?settings=google-tasks",
      "error",
      "auth_mismatch"
    );
  }

  try {
    const redirectUri = resolveGoogleTasksRedirectUri(config, request.url);
    const tokens = await exchangeGoogleAuthCode({
      config,
      code,
      codeVerifier: stateRow.code_verifier,
      redirectUri,
    });

    if (!tokens.refresh_token) {
      // Check if user already has a stored refresh token from an earlier consent.
      const existing = await env.DB.prepare(
        "SELECT encrypted_refresh_token FROM google_connections WHERE user_id = ?"
      )
        .bind(user.userId)
        .first<{ encrypted_refresh_token: string }>();
      if (!existing) {
        return redirectWithResult(
          request.url,
          stateRow.return_to ?? "/?settings=google-tasks",
          "error",
          "missing_refresh_token"
        );
      }
      await env.DB.prepare(
        `UPDATE google_connections
         SET needs_reconnect = 0, sync_enabled = 1, last_error = NULL,
             last_error_at = NULL, updated_at = ?
         WHERE user_id = ?`
      )
        .bind(now, user.userId)
        .run();
    } else {
      const userInfo = await fetchGoogleUserInfo(tokens.access_token);
      const encryptedRefreshToken = await encryptGoogleToken(
        tokens.refresh_token,
        config.tokenKey
      );
      const grantedScope = tokens.scope || GOOGLE_TASKS_SCOPE;

      await env.DB.prepare(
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
           updated_at = excluded.updated_at`
      )
        .bind(
          user.userId,
          userInfo.sub,
          userInfo.email ?? null,
          encryptedRefreshToken,
          grantedScope,
          now,
          now
        )
        .run();
    }

    // Start initial background sync without blocking the redirect.
    scheduleGoogleTasksPull(cf.ctx, env, user.userId, { force: true });

    return redirectWithResult(
      request.url,
      stateRow.return_to ?? "/?settings=google-tasks",
      "connected"
    );
  } catch (err) {
    console.error("[GoogleTasks] OAuth callback failed:", err);
    return redirectWithResult(
      request.url,
      stateRow.return_to ?? "/?settings=google-tasks",
      "error",
      "token_exchange_failed"
    );
  }
}
