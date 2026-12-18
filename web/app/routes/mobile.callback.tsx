import { useSyncExternalStore } from "react";
import type { Route } from "./+types/mobile.callback";
import { RouteErrorBoundary } from "~/components/RouteErrorBoundary";

const ANDROID_PACKAGE_ID = "io.christran.synx";
const CALLBACK_HOST = "synx.christran.io";
const CALLBACK_PATH = "/mobile/callback";

/**
 * Builds an Android Intent fallback URI targeting the exact sYnX App Link
 * path and package so users stuck in Chrome Custom Tabs can return with one tap.
 */
export function buildAndroidCallbackIntentUrl(search: string): string {
  const trimmed = search.trim();
  const normalizedSearch =
    !trimmed || trimmed === "?"
      ? ""
      : trimmed.startsWith("?")
        ? trimmed
        : `?${trimmed}`;
  return `intent://${CALLBACK_HOST}${CALLBACK_PATH}${normalizedSearch}#Intent;scheme=https;package=${ANDROID_PACKAGE_ID};end`;
}

/** Returns true when the browser user agent indicates an Android device. */
export function isAndroidUserAgent(userAgent?: string | null): boolean {
  return /android/i.test(userAgent ?? "");
}

const emptySubscribe = () => () => {};
const getServerCallbackIntentUrl = (): string | null => null;
export const getClientCallbackIntentUrl = (): string | null => {
  if (typeof window === "undefined") return null;
  if (!isAndroidUserAgent(window.navigator?.userAgent)) return null;
  return buildAndroidCallbackIntentUrl(window.location.search);
};

/**
 * Mobile OAuth redirect target for App Links / PKCE.
 * Intentionally does NOT exchange the authorization code — the Expo app
 * completes the token exchange client-side with its code_verifier.
 */
export const meta: Route.MetaFunction = () => [
  { name: "referrer", content: "no-referrer" },
];

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const hasCode = Boolean(url.searchParams.get("code"));

  // Never log the full URL (may contain the auth code).
  console.log(`[mobile/callback] Pass-through hit; code present: ${hasCode}`);

  return Response.json(
    { ok: true },
    {
      headers: {
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    }
  );
}

export default function MobileCallback() {
  // Read window.location.search strictly on the client so the auth code is never serialized into SSR HTML.
  const intentUrl = useSyncExternalStore(
    emptySubscribe,
    getClientCallbackIntentUrl,
    getServerCallbackIntentUrl
  );

  return (
    <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-slate-200 px-6 text-center gap-4">
      <h1 className="text-xl font-semibold text-slate-100">sYnX</h1>
      <p className="text-slate-400 text-sm max-w-sm">
        Sign-in handoff complete. You can return to the sYnX Android app.{" "}
        {intentUrl
          ? "If the app did not open automatically, tap below or switch back to it manually."
          : "If the app did not open automatically, switch back to it manually."}
      </p>
      {intentUrl ? (
        <a
          href={intentUrl}
          rel="noreferrer"
          className="inline-flex items-center justify-center px-5 py-2.5 rounded-lg text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors"
        >
          Open sYnX
        </a>
      ) : null}
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return (
    <RouteErrorBoundary
      error={error}
      routeId="mobile.callback"
      preset="mobileCallback"
    />
  );
}
