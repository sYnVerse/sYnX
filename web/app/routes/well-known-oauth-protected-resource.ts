import type { Route } from "./+types/well-known-oauth-protected-resource";
import { getCloudflareContext } from "@synx/backend/services/context.server";
import { handleOAuthProtectedResourceMetadata } from "@synx/backend/services/mcp-server.server";

export async function loader({ request, context }: Route.LoaderArgs) {
  const { env } = getCloudflareContext(context);
  return handleOAuthProtectedResourceMetadata(request, env);
}
