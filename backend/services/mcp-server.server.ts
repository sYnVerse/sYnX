import type { RouterContextProvider } from "react-router";
import { verifyAccessToken, type AuthEnv } from "./auth.server";
import { getCloudflareContext } from "./context.server";
import { isGuestId } from "./guest-access.server";
import {
  MCP_TOOL_DEFINITIONS,
  callMcpTool,
  isKnownMcpTool,
} from "./mcp-tools.server";
import { readRequestBodyWithLimit } from "./request-body.server";
import { applySecurityHeaders } from "./security-headers";
import type { ListSyncDO } from "../durable-objects/list-sync-do";

export const MCP_ENDPOINT_PATH = "/mcp";
export const OAUTH_PROTECTED_RESOURCE_PATH = "/.well-known/oauth-protected-resource";

export const MCP_RESOURCE_URL = "https://synx.christran.io/mcp";
export const MCP_RESOURCE_METADATA_URL =
  "https://synx.christran.io/.well-known/oauth-protected-resource";
export const MCP_DEFAULT_ISSUER = "https://auth.christran.io";

export const MCP_SCOPES_SUPPORTED = [
  "lists:read",
  "lists:write",
  "tasks:read",
  "tasks:write",
] as const;

export const MCP_SERVER_INFO = {
  name: "synx-mcp",
  title: "sYnX Task & Wishlist Server",
  version: "1.0.0",
} as const;

export const MCP_SUPPORTED_PROTOCOL_VERSIONS = [
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
] as const;

export const MCP_LATEST_PROTOCOL_VERSION = MCP_SUPPORTED_PROTOCOL_VERSIONS[0];

/** Maximum allowed JSON-RPC POST payload size (64 KiB). */
export const MCP_MAX_REQUEST_BYTES = 64 * 1024;

/** Maximum requests per minute per authenticated user on `/mcp`. */
export const MCP_RATE_LIMIT_PER_MINUTE = 60;
const MCP_RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_FALLBACK_RATE_LIMIT_KEYS = 1000;

export interface McpEnv extends AuthEnv {
  DB?: D1Database;
  LIST_SYNC_DO?: DurableObjectNamespace<ListSyncDO>;
  GUEST_WRITE_LIMITER?: RateLimit;
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
}

type McpExecutionCtx = {
  waitUntil?: (promise: Promise<unknown>) => void;
} | null | undefined;

const fallbackRateBuckets = new Map<string, { count: number; resetAt: number }>();

/** Resets the in-memory fallback rate limiter (test helper). */
export function resetMcpRateLimitForTests(): void {
  fallbackRateBuckets.clear();
}

function checkFallbackRateLimit(key: string, now = Date.now()): boolean {
  const existing = fallbackRateBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    if (fallbackRateBuckets.size >= MAX_FALLBACK_RATE_LIMIT_KEYS) {
      for (const [bucketKey, bucket] of fallbackRateBuckets.entries()) {
        if (bucket.resetAt <= now) fallbackRateBuckets.delete(bucketKey);
      }
      if (fallbackRateBuckets.size >= MAX_FALLBACK_RATE_LIMIT_KEYS) {
        const oldestKey = fallbackRateBuckets.keys().next().value;
        if (oldestKey !== undefined) fallbackRateBuckets.delete(oldestKey);
      }
    }
    fallbackRateBuckets.set(key, {
      count: 1,
      resetAt: now + MCP_RATE_LIMIT_WINDOW_MS,
    });
    return true;
  }
  if (existing.count >= MCP_RATE_LIMIT_PER_MINUTE) {
    return false;
  }
  existing.count += 1;
  return true;
}

/**
 * Checks per-user rate limit on `/mcp`. Reuses the existing Workers Rate Limiting
 * binding (`GUEST_WRITE_LIMITER`) under an isolated `mcp:<userId>` key prefix so no
 * new KV or limiter binding is required, with a bounded per-isolate fallback when
 * the binding is absent or errors.
 */
export async function checkMcpRateLimit(
  env: McpEnv | null | undefined,
  userId: string
): Promise<boolean> {
  const key = `mcp:${userId}`;
  const limiter = env?.GUEST_WRITE_LIMITER;
  if (limiter && typeof limiter.limit === "function") {
    try {
      const result = await limiter.limit({ key });
      return Boolean(result?.success);
    } catch (err) {
      console.error("[MCP] Rate limit binding failed, falling back to isolate limiter:", err);
      return checkFallbackRateLimit(key);
    }
  }
  return checkFallbackRateLimit(key);
}

function applyMcpCorsHeaders(headers: Headers): Headers {
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  headers.set(
    "Access-Control-Allow-Headers",
    "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID"
  );
  headers.set(
    "Access-Control-Expose-Headers",
    "WWW-Authenticate, Mcp-Protocol-Version, Mcp-Session-Id"
  );
  headers.set("Access-Control-Max-Age", "86400");
  return headers;
}

function applyMetadataCorsHeaders(headers: Headers): Headers {
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  headers.set("Access-Control-Max-Age", "86400");
  return headers;
}

function buildJsonResponse(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>,
  cors: "mcp" | "metadata" = "mcp"
): Response {
  const headers = applySecurityHeaders(new Headers());
  if (cors === "metadata") {
    applyMetadataCorsHeaders(headers);
  } else {
    applyMcpCorsHeaders(headers);
  }
  headers.set("Content-Type", "application/json; charset=utf-8");
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  return new Response(JSON.stringify(body), { status, headers });
}

type JsonRpcId = string | number | null;

function jsonRpcResult(
  id: JsonRpcId,
  result: unknown,
  protocolVersion?: string
): Response {
  return buildJsonResponse(
    { jsonrpc: "2.0", id, result },
    200,
    {
      "Cache-Control": "no-store",
      ...(protocolVersion ? { "Mcp-Protocol-Version": protocolVersion } : {}),
    }
  );
}

function jsonRpcError(
  id: JsonRpcId,
  code: number,
  message: string,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return buildJsonResponse(
    { jsonrpc: "2.0", id, error: { code, message } },
    status,
    {
      "Cache-Control": "no-store",
      ...extraHeaders,
    }
  );
}

function buildUnauthorizedResponse(): Response {
  return buildJsonResponse(
    {
      error: "Unauthorized",
      error_description: "Valid sYnID Bearer access token required.",
    },
    401,
    {
      "WWW-Authenticate": `Bearer resource_metadata="${MCP_RESOURCE_METADATA_URL}"`,
      "Cache-Control": "no-store",
    }
  );
}

/**
 * Extracts strictly an `Authorization: Bearer <token>` header value.
 * Never inspects session cookies.
 */
export function extractStrictBearerToken(request: Request): string | null {
  const header = request.headers.get("Authorization");
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) return null;
  return match[1];
}

/**
 * Authenticates an MCP request strictly via sYnID Bearer access token validation
 * (`verifyAccessToken`). Session cookies are never accepted or refreshed.
 */
export async function authenticateMcpBearerRequest(
  request: Request,
  env: McpEnv | null | undefined
): Promise<{ userId: string; email: string } | null> {
  const token = extractStrictBearerToken(request);
  if (!token) return null;

  const verified = await verifyAccessToken(request, env, token);
  if (!verified || !verified.userId || isGuestId(verified.userId)) {
    return null;
  }
  return verified;
}

function resolveIssuer(env: McpEnv | null | undefined): string {
  const raw = env?.OPENAUTH_ISSUER?.trim();
  const base = raw && raw.length > 0 ? raw : MCP_DEFAULT_ISSUER;
  return base.replace(/\/+$/, "");
}

/**
 * Serves RFC 9728 OAuth 2.0 Protected Resource Metadata at
 * `/.well-known/oauth-protected-resource`.
 */
export function handleOAuthProtectedResourceMetadata(
  request: Request,
  env: McpEnv | null | undefined
): Response {
  const method = request.method.toUpperCase();
  if (method === "OPTIONS") {
    const headers = applyMetadataCorsHeaders(applySecurityHeaders(new Headers()));
    return new Response(null, { status: 204, headers });
  }
  if (method !== "GET" && method !== "HEAD") {
    return buildJsonResponse(
      { error: "Method not allowed" },
      405,
      { Allow: "GET, HEAD, OPTIONS" },
      "metadata"
    );
  }

  const metadata = {
    resource: MCP_RESOURCE_URL,
    authorization_servers: [resolveIssuer(env)],
    bearer_methods_supported: ["header"],
    scopes_supported: [...MCP_SCOPES_SUPPORTED],
    resource_documentation: "https://synx.christran.io/features#mcp",
  };

  if (method === "HEAD") {
    const headers = applyMetadataCorsHeaders(applySecurityHeaders(new Headers()));
    headers.set("Content-Type", "application/json; charset=utf-8");
    headers.set("Cache-Control", "public, max-age=3600");
    return new Response(null, { status: 200, headers });
  }

  return buildJsonResponse(
    metadata,
    200,
    { "Cache-Control": "public, max-age=3600" },
    "metadata"
  );
}

function negotiateProtocolVersion(requested: unknown): string {
  if (typeof requested === "string") {
    if (
      (MCP_SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
    ) {
      return requested;
    }
  }
  return MCP_LATEST_PROTOCOL_VERSION;
}

function isValidJsonRpcId(id: unknown): id is JsonRpcId {
  return (
    id === null ||
    typeof id === "string" ||
    (typeof id === "number" && Number.isFinite(id))
  );
}

/**
 * Handles requests to the OAuth-protected Streamable HTTP MCP endpoint (`/mcp`).
 */
export async function handleMcpRequest(
  request: Request,
  env: McpEnv | null | undefined,
  ctx?: McpExecutionCtx
): Promise<Response> {
  const method = request.method.toUpperCase();

  if (method === "OPTIONS") {
    const headers = applyMcpCorsHeaders(applySecurityHeaders(new Headers()));
    return new Response(null, { status: 204, headers });
  }

  // Strictly require a valid sYnID Bearer token for all non-preflight methods.
  const user = await authenticateMcpBearerRequest(request, env);
  if (!user) {
    return buildUnauthorizedResponse();
  }

  if (method === "GET" || method === "DELETE") {
    // Stateless Streamable HTTP server: no unsolicited SSE stream or session termination.
    return buildJsonResponse(
      { error: "Method not allowed. Send JSON-RPC requests via POST." },
      405,
      { Allow: "POST, OPTIONS", "Cache-Control": "no-store" }
    );
  }

  if (method !== "POST") {
    return buildJsonResponse(
      { error: "Method not allowed" },
      405,
      { Allow: "POST, OPTIONS", "Cache-Control": "no-store" }
    );
  }

  const allowed = await checkMcpRateLimit(env, user.userId);
  if (!allowed) {
    return jsonRpcError(
      null,
      -32000,
      "Rate limit exceeded. Please wait a minute before retrying.",
      429,
      { "Retry-After": "60" }
    );
  }

  const bodyResult = await readRequestBodyWithLimit(request, MCP_MAX_REQUEST_BYTES);
  if (!bodyResult.ok) {
    if (bodyResult.tooLarge) {
      return jsonRpcError(
        null,
        -32600,
        "Request body exceeds maximum allowed size.",
        413
      );
    }
    return jsonRpcError(null, -32700, "Failed to read request body.", 400);
  }

  let message: unknown;
  try {
    message = JSON.parse(bodyResult.text);
  } catch {
    return jsonRpcError(null, -32700, "Parse error: invalid JSON body.", 400);
  }

  if (
    typeof message !== "object" ||
    message === null ||
    Array.isArray(message)
  ) {
    return jsonRpcError(
      null,
      -32600,
      "Invalid Request: expected a single JSON-RPC 2.0 object.",
      400
    );
  }

  const rpc = message as Record<string, unknown>;
  if (rpc.jsonrpc !== "2.0" || typeof rpc.method !== "string") {
    return jsonRpcError(
      isValidJsonRpcId(rpc.id) ? rpc.id : null,
      -32600,
      "Invalid Request: missing jsonrpc 2.0 or method.",
      400
    );
  }

  const hasId = Object.prototype.hasOwnProperty.call(rpc, "id");
  const id: JsonRpcId = hasId && isValidJsonRpcId(rpc.id) ? rpc.id : null;
  if (hasId && !isValidJsonRpcId(rpc.id)) {
    return jsonRpcError(null, -32600, "Invalid Request: invalid id.", 400);
  }

  const params =
    rpc.params !== undefined &&
    typeof rpc.params === "object" &&
    rpc.params !== null &&
    !Array.isArray(rpc.params)
      ? (rpc.params as Record<string, unknown>)
      : rpc.params === undefined
        ? {}
        : null;

  if (params === null) {
    return jsonRpcError(id, -32602, "Invalid params: expected an object.");
  }

  const headerProtocolVersion = request.headers.get("Mcp-Protocol-Version") ?? undefined;

  // Notifications have no `id` and expect `202 Accepted` with empty body.
  if (!hasId) {
    const headers = applyMcpCorsHeaders(applySecurityHeaders(new Headers()));
    headers.set("Cache-Control", "no-store");
    if (headerProtocolVersion) {
      headers.set("Mcp-Protocol-Version", negotiateProtocolVersion(headerProtocolVersion));
    }
    return new Response(null, { status: 202, headers });
  }

  switch (rpc.method) {
    case "initialize": {
      const protocolVersion = negotiateProtocolVersion(params.protocolVersion);
      return jsonRpcResult(
        id,
        {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: MCP_SERVER_INFO,
          instructions:
            "Use synx_list_lists to find list IDs, then query tasks/Smart Views or create/update/complete tasks. Wishlist Surprise Mode hides claim status from list owners.",
        },
        protocolVersion
      );
    }

    case "ping": {
      return jsonRpcResult(id, {}, headerProtocolVersion);
    }

    case "tools/list": {
      return jsonRpcResult(
        id,
        { tools: MCP_TOOL_DEFINITIONS },
        headerProtocolVersion
      );
    }

    case "tools/call": {
      const toolName = params.name;
      if (typeof toolName !== "string" || !isKnownMcpTool(toolName)) {
        return jsonRpcError(
          id,
          -32602,
          "Invalid params: unknown tool name."
        );
      }

      if (!env?.DB) {
        return jsonRpcError(id, -32603, "Internal server error.");
      }

      try {
        const result = await callMcpTool(toolName, params.arguments, {
          env: {
            DB: env.DB,
            LIST_SYNC_DO: env.LIST_SYNC_DO,
            FIREBASE_SERVICE_ACCOUNT_JSON: env.FIREBASE_SERVICE_ACCOUNT_JSON,
          },
          ctx: ctx ?? null,
          request,
          user,
        });
        return jsonRpcResult(id, result, headerProtocolVersion);
      } catch (err) {
        console.error(`[MCP] Tool "${toolName}" failed:`, err);
        return jsonRpcError(id, -32603, "Internal server error.");
      }
    }

    default:
      return jsonRpcError(id, -32601, `Method not found: ${rpc.method}`);
  }
}

/**
 * Worker-level fast path for `/mcp` and `/.well-known/oauth-protected-resource`
 * so CORS preflight (`OPTIONS`) and Bearer-only auth run before React Router.
 * Returns `null` for all other paths.
 */
export async function handleMcpWorkerRequest(
  request: Request,
  context: RouterContextProvider
): Promise<Response | null> {
  const url = new URL(request.url);
  let pathname = url.pathname;
  if (pathname.length > 1 && pathname.endsWith("/")) {
    pathname = pathname.slice(0, -1);
  }

  if (pathname === OAUTH_PROTECTED_RESOURCE_PATH) {
    const { env } = getCloudflareContext(context);
    return handleOAuthProtectedResourceMetadata(request, env);
  }

  if (pathname === MCP_ENDPOINT_PATH) {
    const { env, ctx } = getCloudflareContext(context);
    return handleMcpRequest(request, env, ctx);
  }

  return null;
}
