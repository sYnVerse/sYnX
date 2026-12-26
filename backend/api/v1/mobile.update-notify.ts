import * as v from "valibot";
import {
  ANDROID_DOWNLOAD_REDIRECT_URL,
  APP_UPDATE_NOTIFICATION_CHANNEL,
  APP_UPDATE_NOTIFICATION_KIND_NATIVE,
  APP_UPDATE_NOTIFICATION_KIND_OTA,
  NotifyMobileUpdateSchema,
  isAllowedIosUpdateUrl,
} from "@synx/shared";
import type { ApiRouteArgs } from "../types";
import { getCloudflareContext } from "../../services/context.server";
import { sendFCMPushNotification, type FCMMessagePayload } from "../../services/fcm.server";
import { sendApnsPushNotification, type ApnsEnv } from "../../services/apns.server";
import { internalServerError, parseJsonBody } from "../../services/request-body.server";

async function constantTimeSecretMatch(candidate: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [candidateDigest, expectedDigest] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(candidate)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const a = new Uint8Array(candidateDigest);
  const b = new Uint8Array(expectedDigest);
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function extractBearerToken(request: Request): string | null {
  const authHeader = request.headers.get("Authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

async function queryTargetDeviceTokens(
  db: D1Database,
  parsed: v.InferOutput<typeof NotifyMobileUpdateSchema>,
  channel: string
): Promise<string[]> {
  if (parsed.kind === "ota") {
    const res = await db
      .prepare(
        `SELECT DISTINCT token FROM device_tokens
         WHERE channel = ? AND platform = ? AND runtime_version = ?`
      )
      .bind(channel, parsed.platform, parsed.runtimeVersion)
      .all<{ token: string }>();
    return (res.results || []).map((row) => row.token);
  }

  // A native build push only ever goes to devices that do not already have this
  // build or a newer one. A known build number decides on its own; the stored
  // runtime is only consulted when the device never reported a build number.
  const binds: (string | number)[] = [channel, parsed.platform];
  let needsUpdate: string;
  if (parsed.buildVersion != null) {
    if (parsed.runtimeVersion) {
      needsUpdate =
        "(build_version < ? OR (build_version IS NULL AND runtime_version IS NOT NULL AND runtime_version != ?))";
      binds.push(parsed.buildVersion, parsed.runtimeVersion);
    } else {
      needsUpdate = "build_version < ?";
      binds.push(parsed.buildVersion);
    }
  } else if (parsed.runtimeVersion) {
    // Without a build number in the request there is nothing to compare builds against.
    needsUpdate = "(runtime_version IS NOT NULL AND runtime_version != ?)";
    binds.push(parsed.runtimeVersion);
  } else {
    return [];
  }

  // Devices on these runtimes get the OTA push instead, so skip them here.
  const excluded = (parsed.excludeRuntimeVersions ?? [])
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  let sql = `SELECT DISTINCT token FROM device_tokens WHERE channel = ? AND platform = ? AND ${needsUpdate}`;
  if (excluded.length > 0) {
    sql += ` AND (runtime_version IS NULL OR runtime_version NOT IN (${excluded.map(() => "?").join(", ")}))`;
    binds.push(...excluded);
  }

  const res = await db
    .prepare(sql)
    .bind(...binds)
    .all<{ token: string }>();
  return (res.results || []).map((row) => row.token);
}

function resolveUpdatePushDownloadUrl(
  parsed: v.InferOutput<typeof NotifyMobileUpdateSchema>
): string {
  if (parsed.platform === "ios") {
    return isAllowedIosUpdateUrl(parsed.downloadUrl) ? parsed.downloadUrl.trim() : "";
  }
  return parsed.downloadUrl || ANDROID_DOWNLOAD_REDIRECT_URL;
}

function buildUpdatePushPayload(
  parsed: v.InferOutput<typeof NotifyMobileUpdateSchema>,
  channel: string
): FCMMessagePayload {
  if (parsed.kind === "ota") {
    return {
      title: channel === "preview" ? "sYnX preview update ready" : "sYnX update ready",
      body: "Open sYnX to download and apply the latest update.",
      channelId: APP_UPDATE_NOTIFICATION_CHANNEL,
      data: {
        kind: APP_UPDATE_NOTIFICATION_KIND_OTA,
        channel,
        ...(parsed.runtimeVersion ? { runtimeVersion: parsed.runtimeVersion } : {}),
        ...(parsed.updateId ? { updateId: parsed.updateId } : {}),
      },
    };
  }

  const downloadUrl = resolveUpdatePushDownloadUrl(parsed);
  const versionLabel = parsed.appVersion
    ? `sYnX v${parsed.appVersion}${parsed.buildVersion != null ? ` (${parsed.buildVersion})` : ""}`
    : "A new native build of sYnX";

  return {
    title: channel === "preview" ? "New sYnX preview build" : "New sYnX build available",
    body: `${versionLabel} is ready to install.`,
    channelId: APP_UPDATE_NOTIFICATION_CHANNEL,
    data: {
      kind: APP_UPDATE_NOTIFICATION_KIND_NATIVE,
      channel,
      ...(downloadUrl ? { downloadUrl } : {}),
      ...(parsed.runtimeVersion ? { runtimeVersion: parsed.runtimeVersion } : {}),
      ...(parsed.appVersion ? { appVersion: parsed.appVersion } : {}),
      ...(parsed.buildVersion != null ? { buildVersion: String(parsed.buildVersion) } : {}),
    },
  };
}

function dispatchUpdatePushToTokens(options: {
  tokens: readonly string[];
  platform: "android" | "ios";
  payload: FCMMessagePayload;
  env: Record<string, string | undefined> & ApnsEnv & { DB?: D1Database };
  channel: string;
}): Promise<boolean[]> {
  return Promise.all(
    options.tokens.map((token) =>
      options.platform === "ios"
        ? sendApnsPushNotification(token, options.payload, options.env, {
            channel: options.channel,
          })
        : sendFCMPushNotification(token, options.payload, options.env)
    )
  );
}

export async function action({ request, context }: ApiRouteArgs) {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const env = getCloudflareContext(context).env as unknown as Record<string, string | undefined> &
    ApnsEnv & {
      DB?: D1Database;
    };
  const expectedSecret = (env.MOBILE_UPDATE_NOTIFY_SECRET || "").trim();
  if (!expectedSecret) {
    return Response.json({ error: "Update notifications are not configured" }, { status: 503 });
  }

  const bearerToken = extractBearerToken(request);
  if (!bearerToken || !(await constantTimeSecretMatch(bearerToken, expectedSecret))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const bodyResult = await parseJsonBody(request, NotifyMobileUpdateSchema);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const parsed = bodyResult.data;

  if (parsed.kind === "ota" && !parsed.runtimeVersion) {
    return Response.json(
      { error: "runtimeVersion is required for OTA update notifications" },
      { status: 400 }
    );
  }
  if (parsed.kind === "native_build" && parsed.buildVersion == null && !parsed.runtimeVersion) {
    return Response.json(
      { error: "buildVersion or runtimeVersion is required for native_build notifications" },
      { status: 400 }
    );
  }

  const db = env.DB;
  if (!db) {
    return Response.json({ error: "Database unavailable" }, { status: 500 });
  }

  try {
    const channel = parsed.channel.trim().toLowerCase();
    const tokens = await queryTargetDeviceTokens(db, parsed, channel);
    if (tokens.length === 0) {
      return Response.json({ targeted: 0, sent: 0, failed: 0 }, { status: 200 });
    }

    const payload = buildUpdatePushPayload(parsed, channel);
    const outcomes = await dispatchUpdatePushToTokens({
      tokens,
      platform: parsed.platform,
      payload,
      env,
      channel,
    });
    const sent = outcomes.filter(Boolean).length;
    const failed = outcomes.length - sent;

    return Response.json({ targeted: tokens.length, sent, failed }, { status: 200 });
  } catch (err: unknown) {
    return internalServerError("mobile.update-notify", "Failed to send update notifications", err);
  }
}
