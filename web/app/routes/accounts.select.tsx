import type { Route } from "./+types/accounts.select";
import { href, redirect, useLoaderData } from "react-router";
import { RouteErrorBoundary } from "~/components/RouteErrorBoundary";
import { ProfileAvatar } from "~/components/profile-avatar";
import { getProfileLabel } from "~/profile-label";
import { SignOutConfirmModal, useSignOutConfirm } from "~/components/SignOutConfirmModal";
import {
  buildAuthClearCookieHeaders,
  clearAccountVaultCookie,
  parseAccountVaultCookie,
} from "@synx/backend/services/auth.server";
import {
  MAX_WEB_ACCOUNTS,
  listVaultAccounts,
  listVaultSlots,
} from "@synx/backend/services/account-vault.server";
import { activateWebAccountSlot } from "@synx/backend/services/web-account-switch.server";
import { getCloudflareContext } from "@synx/backend/services/context.server";

export const loader = async ({ request, context }: Route.LoaderArgs) => {
  const { env } = getCloudflareContext(context);
  const vaultId = parseAccountVaultCookie(request);
  if (!vaultId || !env.DB) {
    return redirect(href("/"));
  }

  const slots = await listVaultSlots(env.DB, vaultId);
  if (slots.length === 0) {
    const headers = buildAuthClearCookieHeaders(request.url);
    headers.append("Set-Cookie", clearAccountVaultCookie(request.url));
    return redirect(href("/"), { headers });
  }

  if (slots.length === 1) {
    const activated = await activateWebAccountSlot(request, env, vaultId, slots[0]);
    if (activated.ok) {
      return redirect(`${href("/")}?switched=1`, { headers: activated.headers });
    }
    const headers = buildAuthClearCookieHeaders(request.url);
    headers.append("Set-Cookie", clearAccountVaultCookie(request.url));
    return redirect(href("/"), { headers });
  }

  const accounts = await listVaultAccounts(env.DB, vaultId);
  if (accounts.length === 0) {
    const headers = buildAuthClearCookieHeaders(request.url);
    headers.append("Set-Cookie", clearAccountVaultCookie(request.url));
    return redirect(href("/"), { headers });
  }

  return {
    accounts,
    maxAccounts: MAX_WEB_ACCOUNTS,
  };
};

export default function AccountsSelect() {
  const { accounts, maxAccounts } = useLoaderData<typeof loader>();
  const { pendingSignOut, handleSignOutSubmit, cancelSignOut, confirmSignOut } =
    useSignOutConfirm();

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <div
        data-testid="account-select-card"
        className="w-full max-w-md rounded-2xl bg-slate-900/90 border border-white/10 shadow-2xl p-6"
      >
        <div className="mb-5 text-center">
          <h1 className="text-xl font-bold text-slate-100 font-display">Choose an account</h1>
          <p className="text-xs text-slate-400 mt-1">
            Select which signed-in account to continue with.
          </p>
        </div>

        <div className="space-y-2.5">
          {accounts.map((account) => {
            const label = getProfileLabel({
              email: account.email,
              displayName: account.displayName,
              displayNameSet: true,
            });
            return (
              <form key={account.userId} method="post" action={href("/accounts/switch")}>
                <input type="hidden" name="targetUserId" value={account.userId} />
                <button
                  type="submit"
                  data-testid={`select-account-${account.userId}`}
                  className="w-full flex items-center gap-3 p-3 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] text-left transition-colors cursor-pointer"
                >
                  <ProfileAvatar
                    url={account.avatarUrl}
                    initials={label.initials}
                    className="w-10 h-10 rounded-full bg-indigo-600/80 flex items-center justify-center text-white font-bold text-sm shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-slate-100 truncate">
                      {label.primary}
                    </div>
                    <div className="text-xs text-slate-400 truncate">{account.email}</div>
                  </div>
                  <span className="text-xs font-semibold text-indigo-400 shrink-0">Continue</span>
                </button>
              </form>
            );
          })}
        </div>

        <div className="mt-5 pt-4 border-t border-white/[0.08] flex flex-col gap-2">
          {accounts.length < maxAccounts ? (
            <a
              href={`${href("/login")}?addAccount=1`}
              data-testid="select-add-account"
              className="w-full text-center text-xs font-semibold text-slate-200 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] rounded-xl px-4 py-2.5 transition-colors"
            >
              Add another account
            </a>
          ) : null}

          <form
            method="post"
            action={href("/logout")}
            onSubmit={(e) => handleSignOutSubmit(e, { all: true })}
          >
            <input type="hidden" name="all" value="true" />
            <button
              type="submit"
              data-testid="select-sign-out-all"
              className="w-full text-center text-xs font-semibold text-rose-400 hover:text-rose-300 bg-rose-500/10 hover:bg-rose-500/15 border border-rose-500/20 rounded-xl px-4 py-2.5 transition-colors cursor-pointer"
            >
              Sign out of all accounts
            </button>
          </form>
        </div>
      </div>
      <SignOutConfirmModal
        pendingSignOut={pendingSignOut}
        onCancel={cancelSignOut}
        onConfirm={confirmSignOut}
      />
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} routeId="accounts.select" preset="auth" />;
}
