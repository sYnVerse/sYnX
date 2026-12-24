import type { Route } from "./+types/mcp";
import { getCloudflareContext } from "@synx/backend/services/context.server";
import { handleMcpRequest } from "@synx/backend/services/mcp-server.server";

function getMcpEnvAndCtx(context: unknown) {
  const cf = getCloudflareContext(context);
  return { env: cf.env, ctx: cf.ctx };
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const { env, ctx } = getMcpEnvAndCtx(context);
  return handleMcpRequest(request, env, ctx);
}

export async function action({ request, context }: Route.ActionArgs) {
  const { env, ctx } = getMcpEnvAndCtx(context);
  return handleMcpRequest(request, env, ctx);
}
