import type { ApiRouteArgs } from "../types";
import { getCloudflareContext } from "../../services/context.server";
import { getRequestApiAuth } from "../../services/auth-context.server";
import {
  RegisterDeviceTokenSchema,
  UnregisterDeviceTokenSchema,
  X_SYNX_DEVICE_ID_HEADER,
  parseBuildNumber,
} from "@synx/shared";
import { internalServerError, parseJsonBody } from "../../services/request-body.server";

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

type ReadPushDeleteResult =
  | { ok: true; data: PushDeleteRequest | null }
  | { ok: false; response: Response };

/** Reads push token + optional account scope from query params or JSON body. */
async function readPushDeleteRequest(request: Request): Promise<ReadPushDeleteResult> {
  const params = new URL(request.url).searchParams;
  let tokenCandidate: unknown = params.get("token");
  let userIdCandidate: unknown = params.get("userId");
  let allAccountsCandidate: unknown =
    params.get("allAccounts") === "true" || params.get("allAccounts") === "1"
      ? true
      : undefined;

  let body: { token?: string | null; userId?: string | null; allAccounts?: boolean | null } | null =
    null;
  if (!tokenCandidate || !userIdCandidate || allAccountsCandidate === undefined) {
    const parsedBody = await parseJsonBody(request, UnregisterDeviceTokenSchema, {
      allowEmpty: true,
    });
    if (!parsedBody.ok) {
      return parsedBody;
    }
    body = parsedBody.data;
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

  if (typeof tokenCandidate !== "string") return { ok: true, data: null };
  const token = tokenCandidate.trim();
  if (!token || token.length > MAX_PUSH_TOKEN_LENGTH) return { ok: true, data: null };

  const userId =
    typeof userIdCandidate === "string" && userIdCandidate.trim().length > 0
      ? userIdCandidate.trim()
      : undefined;

  return {
    ok: true,
    data: {
      token,
      ...(userId ? { userId } : {}),
      ...(allAccountsCandidate ? { allAccounts: true } : {}),
    },
  };
}

export async function action({ request, context }: ApiRouteArgs) {
  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;

  if (request.method === "DELETE") {
    // Unregistering must work after the session has expired (sign-out, forced
    // sign-out), so the device's push token is enough on its own. With a valid
    // session (or explicit userId for an expired multi-account slot), delete is
    // scoped to that user unless allAccounts is true. Malformed JSON or invalid
    // body field types return 400; empty or missing-token requests return 204.
    const deleteResult = await readPushDeleteRequest(request);
    if (!deleteResult.ok) {
      return deleteResult.response;
    }
    const parsed = deleteResult.data;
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
    const bodyResult = await parseJsonBody(request, RegisterDeviceTokenSchema);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }
    const parsed = bodyResult.data;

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

    try {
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
      return internalServerError("devices", "Failed to register push token", err);
    }
  }

  return Response.json({ error: "Method not allowed" }, { status: 405 });
}
