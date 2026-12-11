import type { ApiRouteArgs } from "../types";
import { SessionBodySchema } from "@synx/shared";
import { getCloudflareContext } from "../../services/context.server";
import { getRequestApiAuth } from "../../services/auth-context.server";
import { isLocalTestToken } from "../../services/auth.server";
import { revokeAuthSessionForToken } from "../../services/auth-sessions.server";
import { broadcastSessionRevoked } from "../../services/list-sync-broadcast.server";
import { internalServerError, parseJsonBody } from "../../services/request-body.server";

/**
 * POST /api/v1/sessions/revoke
 * Revokes the caller's mobile session and its current bearer access token.
 */
export async function action({ request, context }: ApiRouteArgs) {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const user = await getRequestApiAuth(request, context);
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (isLocalTestToken(user.token)) {
    return Response.json({ revoked: true, sessionId: null });
  }

  const bodyResult = await parseJsonBody(request, SessionBodySchema, { allowEmpty: true });
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const sessionId = bodyResult.data.sessionId ?? null;

  const { env, ctx: cfCtx } = getCloudflareContext(context);
  try {
    const result = await revokeAuthSessionForToken(env.DB as D1Database, {
      token: user.token,
      userId: user.userId,
      source: "mobile",
      sessionId,
      reason: "logout_mobile",
    });

    broadcastSessionRevoked(cfCtx, env, user.userId, {
      sessionId: result.sessionId,
      reason: "Session revoked",
    });

    return Response.json({ revoked: true, sessionId: result.sessionId });
  } catch (err: unknown) {
    return internalServerError("sessions.revoke", "Failed to revoke auth session", err);
  }
}
