import type { Route } from "./+types/accounts.switch";
import { href, redirect } from "react-router";
import { RouteErrorBoundary } from "~/components/RouteErrorBoundary";
import {
  buildAuthClearCookieHeaders,
  clearAccountVaultCookie,
  parseAccountVaultCookie,
} from "@synx/backend/services/auth.server";
import { getVaultAccount } from "@synx/backend/services/account-vault.server";
import { activateWebAccountSlot } from "@synx/backend/services/web-account-switch.server";
import { getCloudflareContext } from "@synx/backend/services/context.server";

export const loader = async () => {
  return redirect(href("/"));
};

export const action = async ({ request, context }: Route.ActionArgs) => {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const { env } = getCloudflareContext(context);
  const vaultId = parseAccountVaultCookie(request);
  if (!vaultId || !env.DB) {
    return redirect(href("/"));
  }

  let targetUserId = "";
  const contentType = request.headers.get("Content-Type") || "";
  if (contentType.includes("application/json")) {
    try {
      const body = (await request.json()) as { targetUserId?: unknown } | null;
      if (typeof body?.targetUserId === "string") {
        targetUserId = body.targetUserId.trim();
      }
    } catch {
      targetUserId = "";
    }
  } else {
    try {
      const form = await request.formData();
      const raw = form.get("targetUserId");
      if (typeof raw === "string") {
        targetUserId = raw.trim();
      }
    } catch {
      targetUserId = "";
    }
  }

  if (!targetUserId) {
    return redirect(href("/"));
  }

  const slot = await getVaultAccount(env.DB, vaultId, targetUserId);
  if (!slot) {
    return redirect(href("/"));
  }

  const result = await activateWebAccountSlot(request, env, vaultId, slot);
  if (result.ok) {
    return redirect(`${href("/")}?switched=1`, { headers: result.headers });
  }

  if (result.remaining.length >= 2) {
    return redirect(href("/accounts/select"), {
      headers: buildAuthClearCookieHeaders(request.url),
    });
  }

  if (result.remaining.length === 1) {
    const fallback = await activateWebAccountSlot(request, env, vaultId, result.remaining[0]);
    if (fallback.ok) {
      return redirect(`${href("/")}?switched=1`, { headers: fallback.headers });
    }
  }

  const headers = buildAuthClearCookieHeaders(request.url);
  headers.append("Set-Cookie", clearAccountVaultCookie(request.url));
  return redirect(href("/login"), { headers });
};

export default function AccountsSwitch() {
  return null;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} routeId="accounts.switch" preset="auth" />;
}
