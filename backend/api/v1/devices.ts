import type { ApiRouteArgs } from "../types";
import { getCloudflareContext } from "../../services/context.server";
import { getRequestApiAuth } from "../../services/auth-context.server";
import * as v from "valibot";
import {
  RegisterDeviceTokenSchema,
  X_SYNX_DEVICE_ID_HEADER,
  parseBuildNumber,
} from "@synx/shared";

/** FCM and APNs tokens are a few hundred characters at most. */
const MAX_PUSH_TOKEN_LENGTH = 1024;

/** Trims a metadata string and drops it when empty or longer than the stored-field limit. */
function trimNonEmpty(value: unknown, maxLength = 128): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= maxLength ? trimmed : null;
}

/** Parsed DELETE payload for unregistering one or all accounts for a device token. */
interface PushDeleteRequest {
  token: string;
  userId?: string;
  allAccounts?: boolean;
}

/** Reads push token + optional account scope from query params or JSON body. */
async function readPushDeleteRequest(request: Request): Promise<PushDeleteRequest | null> {
  const params = new URL(request.url).searchParams;
  let tokenCandidate: unknown = params.get("token");
  let userIdCandidate: unknown = params.get("userId");
  let allAccountsCandidate: unknown =
    params.get("allAccounts") === "true" || params.get("allAccounts") === "1"
      ? true
      : undefined;

  let body: { token?: unknown; userId?: unknown; allAccounts?: unknown } | null = null;
  if (!tokenCandidate || !userIdCandidate || allAccountsCandidate === undefined) {
    try {
      body = (await request.json()) as {
        token?: unknown;
        userId?: unknown;
        allAccounts?: unknown;
      } | null;
    } catch {
      body = null;
    }
  }

  if (!tokenCandidate && body) {
    tokenCandidate = body.token;
  }
  if (!userIdCandidate && body) {
    userIdCandidate = body.userId;
  }
  if (allAccountsCandidate === undefined && body && typeof body.allAccounts === "boolean") {
    allAccountsCandidate = body.allAccounts;
  }

  if (typeof tokenCandidate !== "string") return null;
  const token = tokenCandidate.trim();
  if (!token || token.length > MAX_PUSH_TOKEN_LENGTH) return null;

  const userId =
    typeof userIdCandidate === "string" && userIdCandidate.trim().length > 0
      ? userIdCandidate.trim()
      : undefined;

  return {
    token,
    ...(userId ? { userId } : {}),
    ...(allAccountsCandidate ? { allAccounts: true } : {}),
  };
}

export async function action({ request, context }: ApiRouteArgs) {
  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;

  if (request.method === "DELETE") {
    // Unregistering must work after the session has expired (sign-out, forced
    // sign-out), so the device's push token is enough on its own. With a valid
    // session (or explicit userId for an expired multi-account slot), delete is
    // scoped to that user unless allAccounts is true. Always 204.
    const parsed = await readPushDeleteRequest(request);
    if (parsed) {
      try {
        if (parsed.allAccounts) {
          await db.prepare("DELETE FROM device_tokens WHERE token = ?").bind(parsed.token).run();
        } else {
          const user = await getRequestApiAuth(request, context).catch(() => null);
          const targetUserId = user?.userId ?? parsed.userId;
          if (targetUserId) {
            await db
              .prepare("DELETE FROM device_tokens WHERE token = ? AND user_id = ?")
              .bind(parsed.token, targetUserId)
              .run();
          } else {
            await db.prepare("DELETE FROM device_tokens WHERE token = ?").bind(parsed.token).run();
          }
        }
      } catch (err) {
        console.error("[devices] Failed to unregister push token:", err);
      }
    }
    return new Response(null, { status: 204 });
  }

  const user = await getRequestApiAuth(request, context);
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (request.method === "POST") {
    try {
      const body = await request.json();
      const parsed = v.parse(RegisterDeviceTokenSchema, body);
      const id = crypto.randomUUID();
      const updatedAt = Date.now();
      const rawChannel =
        trimNonEmpty(parsed.channel, 64) ??
        trimNonEmpty(request.headers.get("X-sYnX-Channel"), 64);
      const channel = rawChannel ? rawChannel.toLowerCase() : null;
      const runtimeVersion =
        trimNonEmpty(parsed.runtimeVersion, 128) ??
        trimNonEmpty(request.headers.get("X-sYnX-Runtime-Version"), 128);
      const appVersion =
        trimNonEmpty(parsed.appVersion, 64) ??
        trimNonEmpty(request.headers.get("X-sYnX-Client-Version"), 64);
      const buildVersion =
        parsed.buildVersion ??
        parseBuildNumber(
          request.headers.get("X-App-Build") ||
            request.headers.get("X-sYnX-Build-Number") ||
            request.headers.get("X-sYnX-Binary-Version")
        );
      const deviceId =
        trimNonEmpty(parsed.deviceId) ??
        trimNonEmpty(request.headers.get(X_SYNX_DEVICE_ID_HEADER));

      await db
        .prepare(
          `INSERT INTO device_tokens (id, user_id, token, platform, updated_at, channel, runtime_version, app_version, build_version, device_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, token) DO UPDATE SET
             platform = excluded.platform,
             updated_at = excluded.updated_at,
             channel = COALESCE(excluded.channel, device_tokens.channel),
             runtime_version = COALESCE(excluded.runtime_version, device_tokens.runtime_version),
             app_version = COALESCE(excluded.app_version, device_tokens.app_version),
             build_version = COALESCE(excluded.build_version, device_tokens.build_version),
             device_id = COALESCE(excluded.device_id, device_tokens.device_id)`
        )
        .bind(
          id,
          user.userId,
          parsed.token,
          parsed.platform,
          updatedAt,
          channel,
          runtimeVersion,
          appVersion,
          buildVersion,
          deviceId
        )
        .run();

      return Response.json({ success: true }, { status: 201 });
    } catch (err: unknown) {
      // request.json() throws a SyntaxError for a malformed body, v.parse
      // throws a ValiError for a bad payload, and anything else is a server
      // (database) error.
      if (err instanceof v.ValiError) {
        return Response.json({ error: err.message || "Invalid device token payload" }, { status: 400 });
      }
      if (err instanceof SyntaxError) {
        return Response.json({ error: "Invalid device token payload" }, { status: 400 });
      }
      console.error("[devices] Failed to register push token:", err);
      return Response.json({ error: "Failed to register device" }, { status: 500 });
    }
  }

  return Response.json({ error: "Method not allowed" }, { status: 405 });
}
