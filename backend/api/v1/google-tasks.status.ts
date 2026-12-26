import type { ApiRouteArgs } from "../types";
import { getCloudflareContext } from "../../services/context.server";
import { getRequestApiAuth } from "../../services/auth-context.server";
import { getGoogleTasksStatus } from "../../services/google-tasks-sync.server";
import { internalServerError } from "../../services/request-body.server";

export async function loader({ request, context }: ApiRouteArgs) {
  const env = getCloudflareContext(context).env;
  const user = await getRequestApiAuth(request, context);
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const status = await getGoogleTasksStatus({ db: env.DB, env, userId: user.userId });
    return Response.json(status, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    return internalServerError("google-tasks.status", "Failed to load Google Tasks status", err);
  }
}
