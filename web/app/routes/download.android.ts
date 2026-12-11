import type { Route } from "./+types/download.android";
import { getCloudflareContext } from "@synx/backend/services/context.server";

function tryGetEnv(context: unknown): Record<string, string | undefined> | null {
  try {
    return (getCloudflareContext(context).env as unknown as Record<string, string | undefined>) ?? null;
  } catch {
    return null;
  }
}

export async function loader({ context }: Route.LoaderArgs) {
  const env = tryGetEnv(context);
  const targetUrl = (env?.ANDROID_DOWNLOAD_URL || env?.MOBILE_DOWNLOAD_URL || "").trim();

  if (!targetUrl || targetUrl.includes("/download/android")) {
    return new Response("Android APK download is temporarily unavailable.", {
      status: 503,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  return new Response(null, {
    status: 302,
    headers: {
      Location: targetUrl,
      "Cache-Control": "public, max-age=300",
    },
  });
}
