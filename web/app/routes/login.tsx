import type { Route } from "./+types/login";
import { href, redirect } from "react-router";
import { RouteErrorBoundary } from "~/components/RouteErrorBoundary";
import {
  getAuthClient,
  parseAccountVaultCookie,
  parseAuthSessionCookie,
  parseRefreshCookie,
  parseSafeRedirectTo,
  parseSessionIdCookie,
  parseTestLoginRequest,
  serializeAccountVaultCookie,
  serializeAuthSessionCookie,
  serializePkceCookie,
  verifyAccessToken,
  type AuthEnv,
} from "@synx/backend/services/auth.server";
import { clearAuthRefreshCookie, clearAuthSessionIdCookie } from "@synx/backend/services/auth-cookies.server";
import {
  MAX_WEB_ACCOUNTS,
  countVaultAccounts,
  generateVaultId,
  upsertVaultAccount,
} from "@synx/backend/services/account-vault.server";
import { syncUserProfileOnSignIn } from "@synx/backend/services/user-profile.server";
import { getCloudflareContext } from "@synx/backend/services/context.server";

async function ensureVaultWithCurrentAccount(
  request: Request,
  env: (AuthEnv & { DB?: D1Database }) | null | undefined,
): Promise<string> {
  const existingVaultId = parseAccountVaultCookie(request);
  const vaultId = existingVaultId || generateVaultId();
  const db = env?.DB;
  if (!db) return vaultId;

  const currentAccess = parseAuthSessionCookie(request);
  if (currentAccess) {
    const currentVerified = await verifyAccessToken(request, env, currentAccess).catch(() => null);
    if (currentVerified) {
      const currentRefresh = parseRefreshCookie(request);
      const currentSessionId = parseSessionIdCookie(request);
      await upsertVaultAccount(db, {
        vaultId,
        userId: currentVerified.userId,
        email: currentVerified.email,
        displayName: null,
        accessToken: currentAccess,
        refreshToken: currentRefresh,
        sessionId: currentSessionId,
        updatedAt: Date.now() - 1,
      });
    }
  }
  return vaultId;
}

export const loader = async ({ request, context }: Route.LoaderArgs) => {
  const { env } = getCloudflareContext(context);
  const urlObj = new URL(request.url);
  const addAccount =
    urlObj.searchParams.get("addAccount") === "1" ||
    urlObj.searchParams.get("addAccount") === "true";

  const testLogin = parseTestLoginRequest(request, env);
  if (testLogin.allowed) {
    if (testLogin.error) {
      return new Response(testLogin.error.message, { status: testLogin.error.status });
    }
    if (testLogin.session) {
      const { userId, email, displayName, suggestedName, redirectTo, token } = testLogin.session;
      const db = env.DB;
      if (db) {
        try {
          await syncUserProfileOnSignIn(db, userId, email);
          if (displayName) {
            await db
              .prepare(
                `INSERT INTO user_settings (user_id, email, display_name)
                 VALUES (?, ?, ?)
                 ON CONFLICT(user_id) DO UPDATE SET email = excluded.email, display_name = excluded.display_name`,
              )
              .bind(userId, email, displayName)
              .run();
          }
          if (suggestedName) {
            await db
              .prepare(
                `INSERT INTO user_settings (user_id, email, suggested_display_name, display_name_suggestion_dismissed)
                 VALUES (?, ?, ?, 0)
                 ON CONFLICT(user_id) DO UPDATE SET
                   email = excluded.email,
                   suggested_display_name = excluded.suggested_display_name,
                   display_name_suggestion_dismissed = 0`,
              )
              .bind(userId, email, suggestedName)
              .run();
          }
        } catch (e) {
          console.error("Local test auth user sync failed:", e);
        }
      }

      const headers = new Headers();
      let vaultId: string | null = null;
      if (db) {
        vaultId = await ensureVaultWithCurrentAccount(request, env);
        const upsert = await upsertVaultAccount(db, {
          vaultId,
          userId,
          email,
          displayName: displayName ?? null,
          accessToken: token,
          refreshToken: null,
          sessionId: null,
          updatedAt: Date.now(),
        });
        if (!upsert.ok) {
          return new Response(`Account limit reached (max ${MAX_WEB_ACCOUNTS} accounts)`, {
            status: 400,
          });
        }
        headers.append("Set-Cookie", serializeAccountVaultCookie(request.url, vaultId));
      }

      headers.append("Set-Cookie", serializeAuthSessionCookie(request.url, token));
      headers.append("Set-Cookie", clearAuthRefreshCookie(request.url));
      headers.append("Set-Cookie", clearAuthSessionIdCookie(request.url));

      const destination =
        addAccount && redirectTo === "/" ? "/?switched=1" : redirectTo;
      return redirect(destination, { headers });
    }
  }

  let vaultId: string | null = parseAccountVaultCookie(request);
  if (addAccount && env.DB) {
    vaultId = await ensureVaultWithCurrentAccount(request, env);
    const count = await countVaultAccounts(env.DB, vaultId);
    if (count >= MAX_WEB_ACCOUNTS) {
      return redirect("/?accountLimit=1", {
        headers: {
          "Set-Cookie": serializeAccountVaultCookie(request.url, vaultId),
        },
      });
    }
  }

  const client = getAuthClient(request, env);
  const callbackUrl = urlObj.origin + href("/callback");

  // PKCE S256 is required by sYnID (REQUIRE_PKCE). OpenAuth returns challenge.state + verifier.
  const { url, challenge } = await client.authorize(callbackUrl, "code", {
    pkce: true,
  });

  if (!challenge?.state || !challenge?.verifier) {
    console.error("OpenAuth authorize did not return a PKCE challenge");
    return redirect(href("/"));
  }

  let redirectTo = parseSafeRedirectTo(urlObj.searchParams.get("redirectTo"));
  if (!redirectTo && !addAccount) {
    const referer = request.headers.get("Referer");
    if (referer) {
      try {
        const refUrl = new URL(referer);
        if (refUrl.origin === urlObj.origin) {
          const path = refUrl.pathname + refUrl.search;
          redirectTo = parseSafeRedirectTo(path);
        }
      } catch {
        // ignore malformed referer
      }
    }
  }

  const authUrl = new URL(url);
  if (addAccount) {
    authUrl.searchParams.set("prompt", "login");
  }

  const headers = new Headers();
  headers.append(
    "Set-Cookie",
    serializePkceCookie(request.url, {
      state: challenge.state,
      verifier: challenge.verifier,
      redirectTo,
      addAccount: addAccount || undefined,
    }),
  );
  if (vaultId) {
    headers.append("Set-Cookie", serializeAccountVaultCookie(request.url, vaultId));
  }

  return redirect(authUrl.toString(), { headers });
};

export default function Login() {
  return (
    <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-slate-200">
      <p>Redirecting to authentication server...</p>
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} routeId="login" preset="auth" />;
}
