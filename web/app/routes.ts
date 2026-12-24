import { type RouteConfig, route } from "@react-router/dev/routes";
import { flatRoutes } from "@react-router/fs-routes";

export default [
  route(
    ".well-known/oauth-protected-resource",
    "routes/well-known-oauth-protected-resource.ts"
  ),
  route("mcp", "routes/mcp.ts"),
  ...(await flatRoutes({
    ignoredRouteFiles: ["**/mcp.ts", "**/well-known-oauth-protected-resource.ts"],
  })),
] satisfies RouteConfig;
