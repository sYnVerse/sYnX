import type { ApiRouteArgs } from "../types";
import { DevTestLoginSchema } from "@synx/shared";
import { getCloudflareContext } from "../../services/context.server";
import { isLocalTestAuthAllowed, mintLocalTestToken } from "../../services/auth.server";
import { isGuestId } from "../../services/guest-access.server";
import { syncUserProfileOnSignIn } from "../../services/user-profile.server";
import { internalServerError, parseJsonBody } from "../../services/request-body.server";

const DEFAULT_MOBILE_E2E_USER_ID = "user_mobile_e2e";

export function loader() {
  return new Response("Not Found", { status: 404 });
}

export async function action({ request, context }: ApiRouteArgs) {
  const { env } = getCloudflareContext(context);

  // Strictly impossible outside local dev/CI: requires ALLOW_DEV_TEST_AUTH === "true"
  // AND an http:// loopback origin (127.0.0.1 / localhost / ::1 / *.localhost).
  if (!isLocalTestAuthAllowed(request, env)) {
    return new Response("Not Found", { status: 404 });
  }

  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const bodyResult = await parseJsonBody(request, DevTestLoginSchema, { allowEmpty: true });
  if (!bodyResult.ok) {
    return bodyResult.response;
  }
  const body = bodyResult.data;

  const userId = body.userId ?? DEFAULT_MOBILE_E2E_USER_ID;
  if (userId === "guest" || userId.startsWith("guest_") || isGuestId(userId)) {
    return Response.json(
      { error: "Invalid test user ID: guest IDs cannot be used for authenticated sessions" },
      { status: 400 }
    );
  }

  const email = body.email ?? `${userId}@e2e.local`;
  const displayName =
    typeof body.displayName === "string" && body.displayName.trim()
      ? body.displayName.trim()
      : undefined;

  const db = env.DB;
  if (db) {
    try {
      await syncUserProfileOnSignIn(db, userId, email);
      if (displayName) {
        await db
          .prepare(
            `INSERT INTO user_settings (user_id, email, display_name)
             VALUES (?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET email = excluded.email, display_name = excluded.display_name`
          )
          .bind(userId, email, displayName)
          .run();
      }
    } catch (err: unknown) {
      return internalServerError("dev.test-login", "Failed to prepare local test user", err);
    }
  }

  const token = mintLocalTestToken({ userId, email });

  return Response.json(
    { token, userId, email },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
