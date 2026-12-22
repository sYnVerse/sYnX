import type { ApiRouteArgs } from "../types";
import { getRequestApiAuth } from "../../services/auth-context.server";
import { UnfurlWishlistUrlSchema } from "@synx/shared";
import { parseJsonBody } from "../../services/request-body.server";
import { unfurlWishlistUrl, validateUnfurlTargetUrl } from "../../services/wishlist-unfurl.server";

/**
 * POST /api/v1/wishlist/unfurl
 * Authenticated-only OpenGraph / JSON-LD / URL slug product metadata autofill (#489).
 */
export async function action({ request, context }: ApiRouteArgs) {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const user = await getRequestApiAuth(request, context);
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const bodyResult = await parseJsonBody(request, UnfurlWishlistUrlSchema);
  if (!bodyResult.ok) {
    return bodyResult.response;
  }

  if (!validateUnfurlTargetUrl(bodyResult.data.url)) {
    return Response.json(
      { ok: false, error: "URL is not allowed or invalid" },
      { status: 400 }
    );
  }

  const result = await unfurlWishlistUrl(bodyResult.data.url);
  return Response.json(result);
}
