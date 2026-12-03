import type { Route } from "./+types/download.android";
import { getCloudflareContext } from "@synx/backend/services/context.server";
import { ANDROID_DOWNLOAD_REDIRECT_URL, DEFAULT_NATIVE_UPDATE_CONFIG } from "@synx/shared";

const EXPO_BUILDS_PAGE = "https://expo.dev/accounts/chris-tran/projects/synx/builds";

function tryGetEnv(context: unknown): Record<string, string | undefined> | null {
  try {
    return (getCloudflareContext(context).env as unknown as Record<string, string | undefined>) ?? null;
  } catch {
    return null;
  }
}

export async function loader({ context }: Route.LoaderArgs) {
  const env = tryGetEnv(context);
  const targetUrl =
    env?.ANDROID_DOWNLOAD_URL ||
    env?.MOBILE_DOWNLOAD_URL ||
    DEFAULT_NATIVE_UPDATE_CONFIG.android?.downloadUrl ||
    ANDROID_DOWNLOAD_REDIRECT_URL ||
    EXPO_BUILDS_PAGE;

  // If downloadUrl still points at this Worker redirect itself, fall back to the Expo builds list
  // until the preview workflow has published a concrete latest-APK URL into ANDROID_DOWNLOAD_URL.
  const destination =
    targetUrl.includes("/download/android")
      ? EXPO_BUILDS_PAGE
      : targetUrl;

  return new Response(null, {
    status: 302,
    headers: {
      Location: destination,
      "Cache-Control": "public, max-age=300",
    },
  });
}
