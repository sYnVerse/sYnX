import type { RouterContextProvider } from 'react-router';
import {
  sanitizeMcpClientId,
  verifyMcpAccessToken,
  type AuthEnv,
  type VerifiedMcpAccessToken,
} from './auth.server';
import { getCloudflareContext } from './context.server';
import { isGuestId } from './guest-access.server';
import {
  isTrackedMcpMethod,
  runWithMcpSpan,
  setMcpSentryUser,
  type McpErrorReporter,
} from './mcp-sentry.server';
import {
  MCP_TOOL_DEFINITIONS,
  MCP_TOOL_REQUIRED_SCOPES,
  callMcpTool,
  isKnownMcpTool,
} from './mcp-tools.server';
import { readRequestBodyWithLimit } from './request-body.server';
import { applySecurityHeaders } from './security-headers';
import type { ListSyncDO } from '../durable-objects/list-sync-do';

export const MCP_ENDPOINT_PATH = '/mcp';
export const OAUTH_PROTECTED_RESOURCE_PATH = '/.well-known/oauth-protected-resource';
export const MCP_SERVER_CARD_PATH = '/.well-known/mcp/server-card.json';
export const MCP_MANIFEST_PATH = '/.well-known/mcp';

export const MCP_RESOURCE_URL = 'https://synx.christran.io/mcp';
export const MCP_RESOURCE_METADATA_URL =
  'https://synx.christran.io/.well-known/oauth-protected-resource';
export const MCP_SERVER_CARD_URL = 'https://synx.christran.io/.well-known/mcp/server-card.json';
export const MCP_MANIFEST_URL = 'https://synx.christran.io/.well-known/mcp';
export const MCP_DEFAULT_ISSUER = 'https://auth.christran.io';
export const MCP_DOCS_URL = 'https://synx.christran.io/features#mcp';
export const MCP_REPOSITORY_URL = 'https://github.com/sYnVerse/sYnX';

export const MCP_SCOPES_SUPPORTED = [
  'lists:read',
  'lists:write',
  'tasks:read',
  'tasks:write',
] as const;

export const MCP_SERVER_VERSION = '1.1.0';

export const MCP_SERVER_INFO = {
  name: 'synx-mcp',
  title: 'sYnX Task & Wishlist Server',
  description: 'Real-time collaborative task lists, smart scheduling, and spoiler-free wishlists.',
  websiteUrl: 'https://synx.christran.io',
  version: MCP_SERVER_VERSION,
  icons: [
    {
      src: 'https://synx.christran.io/icon-192.png',
      mimeType: 'image/png',
      sizes: ['192x192'],
    },
    {
      src: 'https://synx.christran.io/icon-512.png',
      mimeType: 'image/png',
      sizes: ['512x512'],
    },
    {
      src: 'https://synx.christran.io/favicon.svg',
      mimeType: 'image/svg+xml',
      sizes: ['any'],
    },
  ],
} as const;

export const MCP_SUPPORTED_PROTOCOL_VERSIONS = [
  '2026-07-28',
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
] as const;

export const MCP_LATEST_PROTOCOL_VERSION = MCP_SUPPORTED_PROTOCOL_VERSIONS[0];
export const MCP_HANDSHAKE_PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
] as const;
export const MCP_LATEST_HANDSHAKE_PROTOCOL_VERSION = MCP_HANDSHAKE_PROTOCOL_VERSIONS[0];
export const MCP_STATELESS_PROTOCOL_VERSION = '2026-07-28';

export const MCP_META_PROTOCOL_VERSION_KEY = 'io.modelcontextprotocol/protocolVersion';
export const MCP_META_CLIENT_INFO_KEY = 'io.modelcontextprotocol/clientInfo';
export const MCP_META_CLIENT_CAPABILITIES_KEY = 'io.modelcontextprotocol/clientCapabilities';
export const MCP_META_SERVER_INFO_KEY = 'io.modelcontextprotocol/serverInfo';

/** JSON-RPC error code for Streamable HTTP header/body mismatches (SEP-2243). */
export const MCP_HEADER_MISMATCH_ERROR_CODE = -32020;
/** JSON-RPC error code for unsupported MCP protocol versions (`2026-07-28` era). */
export const MCP_UNSUPPORTED_PROTOCOL_VERSION_ERROR_CODE = -32022;

/** Cache hint TTL (1 hour) for `server/discover` and static `tools/list` results (SEP-2549). */
export const MCP_DISCOVER_CACHE_TTL_MS = 3_600_000;
export const MCP_TOOLS_LIST_CACHE_TTL_MS = 3_600_000;

const MCP_SERVER_INSTRUCTIONS =
  'Use synx_list_lists to find list IDs, then query tasks/Smart Views or create/update/complete tasks. Wishlist Surprise Mode hides claim status from list owners.';

const MCP_SERVER_CAPABILITIES = {
  tools: { listChanged: false },
} as const;

/** Maximum allowed JSON-RPC POST payload size (64 KiB). */
export const MCP_MAX_REQUEST_BYTES = 64 * 1024;

/** Maximum requests per minute per authenticated user+client pair on `/mcp`. */
export const MCP_RATE_LIMIT_PER_MINUTE = 60;
/** Maximum aggregate requests per minute per authenticated user across all MCP clients. */
export const MCP_USER_RATE_LIMIT_PER_MINUTE = 120;
const MCP_RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_FALLBACK_RATE_LIMIT_KEYS = 1000;

import type { ApnsEnv } from './apns.server';

export interface McpEnv extends AuthEnv, ApnsEnv {
  DB?: D1Database;
  LIST_SYNC_DO?: DurableObjectNamespace<ListSyncDO>;
  GUEST_WRITE_LIMITER?: RateLimit;
  FIREBASE_SERVICE_ACCOUNT_JSON?: string;
}

type McpExecutionCtx =
  | {
      waitUntil?: (promise: Promise<unknown>) => void;
    }
  | null
  | undefined;

const fallbackRateBuckets = new Map<string, { count: number; resetAt: number }>();

/** Resets the in-memory fallback rate limiter (test helper). */
export function resetMcpRateLimitForTests(): void {
  fallbackRateBuckets.clear();
}

function peekFallbackRateLimit(key: string, limit: number, now = Date.now()): boolean {
  const existing = fallbackRateBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    return true;
  }
  return existing.count < limit;
}

function checkFallbackRateLimit(
  key: string,
  limit = MCP_RATE_LIMIT_PER_MINUTE,
  now = Date.now(),
): boolean {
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
  if (existing.count >= limit) {
    return false;
  }
  existing.count += 1;
  return true;
}

/**
 * Checks per-client and user-wide rate limits on `/mcp`.
 * - Per-client cap (`mcp:<userId>:<clientId>`, 60 req/min) uses the existing
 *   Workers Rate Limiting binding (`GUEST_WRITE_LIMITER`) with a bounded
 *   per-isolate fallback, so no new KV or limiter binding is required.
 * - User-wide cap (`mcp:<userId>`, 120 req/min) uses a bounded per-isolate
 *   bucket (because `GUEST_WRITE_LIMITER` is fixed at 60/min per key in
 *   `wrangler.jsonc`), ensuring one noisy client cannot starve another
 *   connected MCP client while still bounding total aggregate traffic.
 */
export async function checkMcpRateLimit(
  env: McpEnv | null | undefined,
  userId: string,
  clientId?: string | null,
): Promise<boolean> {
  const safeClientId = sanitizeMcpClientId(clientId) ?? 'default';
  const clientKey = `mcp:${userId}:${safeClientId}`;
  const userBucketKey = `mcp:user:${userId}`;
  const now = Date.now();

  // Fail fast if user-wide cap is already exhausted without consuming a client slot.
  if (!peekFallbackRateLimit(userBucketKey, MCP_USER_RATE_LIMIT_PER_MINUTE, now)) {
    return false;
  }

  let clientAllowed: boolean;
  const limiter = env?.GUEST_WRITE_LIMITER;
  if (limiter && typeof limiter.limit === 'function') {
    try {
      const result = await limiter.limit({ key: clientKey });
      clientAllowed = result?.success ?? false;
    } catch (err) {
      console.error('[MCP] Rate limit binding failed, falling back to isolate limiter:', err);
      clientAllowed = checkFallbackRateLimit(clientKey, MCP_RATE_LIMIT_PER_MINUTE, now);
    }
  } else {
    clientAllowed = checkFallbackRateLimit(clientKey, MCP_RATE_LIMIT_PER_MINUTE, now);
  }

  if (!clientAllowed) {
    return false;
  }

  // Only charge the user-wide budget for requests allowed by the per-client limiter.
  return checkFallbackRateLimit(userBucketKey, MCP_USER_RATE_LIMIT_PER_MINUTE, now);
}

function applyMcpCorsHeaders(headers: Headers): Headers {
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  headers.set(
    'Access-Control-Allow-Headers',
    'Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Mcp-Method, Mcp-Name, Last-Event-ID',
  );
  headers.set(
    'Access-Control-Expose-Headers',
    'WWW-Authenticate, Mcp-Protocol-Version, Mcp-Session-Id',
  );
  headers.set('Access-Control-Max-Age', '86400');
  return headers;
}

function applyMetadataCorsHeaders(headers: Headers): Headers {
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  headers.set('Access-Control-Max-Age', '86400');
  return headers;
}

function buildJsonResponse(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>,
  cors: 'mcp' | 'metadata' = 'mcp',
): Response {
  const headers = applySecurityHeaders(new Headers());
  if (cors === 'metadata') {
    applyMetadataCorsHeaders(headers);
  } else {
    applyMcpCorsHeaders(headers);
  }
  headers.set('Content-Type', 'application/json; charset=utf-8');
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  return new Response(JSON.stringify(body), { status, headers });
}

type JsonRpcId = string | number | null;

function jsonRpcResult(id: JsonRpcId, result: unknown, protocolVersion?: string): Response {
  return buildJsonResponse({ jsonrpc: '2.0', id, result }, 200, {
    'Cache-Control': 'no-store',
    ...(protocolVersion ? { 'Mcp-Protocol-Version': protocolVersion } : {}),
  });
}

function jsonRpcError(
  id: JsonRpcId,
  code: number,
  message: string,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return buildJsonResponse({ jsonrpc: '2.0', id, error: { code, message } }, status, {
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
}

function headerMismatchError(id: JsonRpcId, message: string): Response {
  return jsonRpcError(id, MCP_HEADER_MISMATCH_ERROR_CODE, message, 400);
}

function unsupportedProtocolVersionError(id: JsonRpcId, requested: string): Response {
  return buildJsonResponse(
    {
      jsonrpc: '2.0',
      id,
      error: {
        code: MCP_UNSUPPORTED_PROTOCOL_VERSION_ERROR_CODE,
        message: 'Unsupported protocol version',
        data: {
          supported: [...MCP_SUPPORTED_PROTOCOL_VERSIONS],
          requested,
        },
      },
    },
    400,
    { 'Cache-Control': 'no-store' },
  );
}

function buildUnauthorizedResponse(): Response {
  return buildJsonResponse(
    {
      error: 'Unauthorized',
      error_description: 'Valid sYnID Bearer access token required.',
    },
    401,
    {
      'WWW-Authenticate': `Bearer resource_metadata="${MCP_RESOURCE_METADATA_URL}"`,
      'Cache-Control': 'no-store',
    },
  );
}

function buildInsufficientScopeResponse(id: JsonRpcId, requiredScope: string): Response {
  return jsonRpcError(id, -32001, `Insufficient scope: requires "${requiredScope}".`, 403, {
    'WWW-Authenticate': `Bearer error="insufficient_scope", scope="${requiredScope}", resource_metadata="${MCP_RESOURCE_METADATA_URL}"`,
  });
}

/**
 * Extracts strictly an `Authorization: Bearer <token>` header value.
 * Never inspects session cookies.
 */
export function extractStrictBearerToken(request: Request): string | null {
  const header = request.headers.get('Authorization');
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) return null;
  return match[1];
}

/**
 * Authenticates an MCP request strictly via sYnID Bearer access token validation
 * (`verifyMcpAccessToken`). Accepts `aud: "https://synx.christran.io/mcp"` in
 * addition to `SYNX_ALLOWED_CLIENT_IDS` (backward compatibility). Session cookies
 * are never accepted or refreshed.
 */
export async function authenticateMcpBearerRequest(
  request: Request,
  env: McpEnv | null | undefined,
): Promise<VerifiedMcpAccessToken | null> {
  const token = extractStrictBearerToken(request);
  if (!token) return null;

  const verified = await verifyMcpAccessToken(request, env, token, MCP_RESOURCE_URL);
  if (!verified || !verified.userId || isGuestId(verified.userId)) {
    return null;
  }
  return verified;
}

function resolveIssuer(env: McpEnv | null | undefined): string {
  const raw = env?.OPENAUTH_ISSUER?.trim();
  const base = raw && raw.length > 0 ? raw : MCP_DEFAULT_ISSUER;
  return base.replace(/\/+$/, '');
}

function handleMetadataEndpoint(
  request: Request,
  payload: unknown,
  cacheControl: string,
): Response {
  const method = request.method.toUpperCase();
  if (method === 'OPTIONS') {
    const headers = applyMetadataCorsHeaders(applySecurityHeaders(new Headers()));
    return new Response(null, { status: 204, headers });
  }
  if (method !== 'GET' && method !== 'HEAD') {
    return buildJsonResponse(
      { error: 'Method not allowed' },
      405,
      { Allow: 'GET, HEAD, OPTIONS' },
      'metadata',
    );
  }

  if (method === 'HEAD') {
    const headers = applyMetadataCorsHeaders(applySecurityHeaders(new Headers()));
    headers.set('Content-Type', 'application/json; charset=utf-8');
    headers.set('Cache-Control', cacheControl);
    return new Response(null, { status: 200, headers });
  }

  return buildJsonResponse(payload, 200, { 'Cache-Control': cacheControl }, 'metadata');
}

/**
 * Serves RFC 9728 OAuth 2.0 Protected Resource Metadata at
 * `/.well-known/oauth-protected-resource`.
 */
export function handleOAuthProtectedResourceMetadata(
  request: Request,
  env: McpEnv | null | undefined,
): Response {
  return handleMetadataEndpoint(
    request,
    {
      resource: MCP_RESOURCE_URL,
      resource_name: MCP_SERVER_INFO.title,
      authorization_servers: [resolveIssuer(env)],
      bearer_methods_supported: ['header'],
      scopes_supported: [...MCP_SCOPES_SUPPORTED],
      resource_documentation: MCP_DOCS_URL,
    },
    'public, max-age=3600',
  );
}

/**
 * Serves the MCP Server Card (SEP-1649) at `/.well-known/mcp/server-card.json`.
 */
export function handleMcpServerCard(request: Request, env: McpEnv | null | undefined): Response {
  const issuer = resolveIssuer(env);
  return handleMetadataEndpoint(
    request,
    {
      serverInfo: MCP_SERVER_INFO,
      protocolVersion: MCP_LATEST_PROTOCOL_VERSION,
      supportedProtocolVersions: [...MCP_SUPPORTED_PROTOCOL_VERSIONS],
      endpoint: MCP_RESOURCE_URL,
      transport: {
        type: 'streamable-http',
        endpoint: MCP_RESOURCE_URL,
      },
      authentication: {
        type: 'oauth2',
        authorization_servers: [issuer],
        protected_resource_metadata: MCP_RESOURCE_METADATA_URL,
        bearer_methods_supported: ['header'],
        scopes_supported: [...MCP_SCOPES_SUPPORTED],
      },
      capabilities: {
        tools: { listChanged: false },
      },
      tools: MCP_TOOL_DEFINITIONS.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations,
      })),
      documentation: MCP_DOCS_URL,
      repository: MCP_REPOSITORY_URL,
    },
    'public, max-age=300',
  );
}

/**
 * Serves the MCP Manifest (SEP-1960) at `/.well-known/mcp`.
 */
export function handleMcpManifest(request: Request, env: McpEnv | null | undefined): Response {
  const issuer = resolveIssuer(env);
  return handleMetadataEndpoint(
    request,
    {
      name: MCP_SERVER_INFO.name,
      title: MCP_SERVER_INFO.title,
      description: MCP_SERVER_INFO.description,
      websiteUrl: MCP_SERVER_INFO.websiteUrl,
      version: MCP_SERVER_INFO.version,
      icons: MCP_SERVER_INFO.icons,
      protocolVersion: MCP_LATEST_PROTOCOL_VERSION,
      supportedProtocolVersions: [...MCP_SUPPORTED_PROTOCOL_VERSIONS],
      endpoint: MCP_RESOURCE_URL,
      transport: 'streamable-http',
      capabilities: {
        tools: { listChanged: false },
      },
      authorization_server: issuer,
      oauth_protected_resource: MCP_RESOURCE_METADATA_URL,
      server_card: MCP_SERVER_CARD_URL,
      scopes_supported: [...MCP_SCOPES_SUPPORTED],
      documentation: MCP_DOCS_URL,
      servers: [
        {
          name: MCP_SERVER_INFO.name,
          title: MCP_SERVER_INFO.title,
          description: MCP_SERVER_INFO.description,
          websiteUrl: MCP_SERVER_INFO.websiteUrl,
          version: MCP_SERVER_INFO.version,
          icons: MCP_SERVER_INFO.icons,
          url: MCP_RESOURCE_URL,
          transport: 'streamable-http',
          capabilities: {
            tools: { listChanged: false },
          },
          authentication: {
            type: 'oauth2',
            authorization_server: issuer,
            protected_resource_metadata: MCP_RESOURCE_METADATA_URL,
            scopes_supported: [...MCP_SCOPES_SUPPORTED],
          },
        },
      ],
    },
    'public, max-age=300',
  );
}

function isSupportedProtocolVersion(version: string): boolean {
  return (MCP_SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(version);
}

function isHandshakeProtocolVersion(version: string): boolean {
  return (MCP_HANDSHAKE_PROTOCOL_VERSIONS as readonly string[]).includes(version);
}

function negotiateProtocolVersion(requested: unknown): string {
  if (typeof requested === 'string' && isHandshakeProtocolVersion(requested)) {
    return requested;
  }
  return MCP_LATEST_HANDSHAKE_PROTOCOL_VERSION;
}

function isPlainObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractMetaProtocolVersion(params: Record<string, unknown>): string | undefined {
  const meta: unknown = Reflect.get(params, '_meta');
  if (!isPlainObject(meta)) return undefined;
  const raw: unknown = Reflect.get(meta, MCP_META_PROTOCOL_VERSION_KEY);
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readTrimmedHeader(request: Request, name: string): string | undefined {
  const raw = request.headers.get(name);
  if (raw === null) return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

interface ModernProtocolContext {
  isModernEra: boolean;
  effectiveProtocolVersion?: string;
  isStateless2026: boolean;
}

interface ModernHeaderValidationInput {
  request: Request;
  id: JsonRpcId;
  method: string;
  params: Record<string, unknown>;
  headerProtocolVersion?: string;
}

function resolveModernProtocolContext(
  method: string,
  params: Record<string, unknown>,
  headerProtocolVersion?: string,
): ModernProtocolContext {
  const metaProtocolVersion = extractMetaProtocolVersion(params);
  const isModernEra =
    method === 'server/discover' ||
    metaProtocolVersion !== undefined ||
    headerProtocolVersion === MCP_STATELESS_PROTOCOL_VERSION;
  const effectiveProtocolVersion =
    metaProtocolVersion ??
    headerProtocolVersion ??
    (method === 'server/discover' ? MCP_STATELESS_PROTOCOL_VERSION : undefined);
  const isStateless2026 =
    method === 'server/discover' || effectiveProtocolVersion === MCP_STATELESS_PROTOCOL_VERSION;
  return { isModernEra, effectiveProtocolVersion, isStateless2026 };
}

function validateMcpNameHeader(input: ModernHeaderValidationInput): Response | null {
  if (input.method !== 'tools/call') return null;
  const mcpNameHeader = readTrimmedHeader(input.request, 'Mcp-Name');
  if (!mcpNameHeader) {
    return headerMismatchError(
      input.id,
      'Header mismatch: missing required Mcp-Name header for tools/call.',
    );
  }
  const bodyName = typeof input.params.name === 'string' ? input.params.name : undefined;
  if (bodyName !== undefined && mcpNameHeader !== bodyName) {
    return headerMismatchError(
      input.id,
      `Header mismatch: Mcp-Name header '${mcpNameHeader}' does not match body name '${bodyName}'.`,
    );
  }
  return null;
}

function validateStatelessRoutingHeaders(input: ModernHeaderValidationInput): Response | null {
  const mcpMethodHeader = readTrimmedHeader(input.request, 'Mcp-Method');
  if (!mcpMethodHeader) {
    return headerMismatchError(
      input.id,
      `Header mismatch: missing required Mcp-Method header for '${input.method}'.`,
    );
  }
  if (mcpMethodHeader !== input.method) {
    return headerMismatchError(
      input.id,
      `Header mismatch: Mcp-Method header '${mcpMethodHeader}' does not match body method '${input.method}'.`,
    );
  }
  return validateMcpNameHeader(input);
}

function validateModernProtocolVersion(
  input: ModernHeaderValidationInput,
  ctx: ModernProtocolContext,
): Response | null {
  const metaProtocolVersion = extractMetaProtocolVersion(input.params);
  const hasProtocolHeaderMismatch =
    input.headerProtocolVersion !== undefined &&
    metaProtocolVersion !== undefined &&
    input.headerProtocolVersion !== metaProtocolVersion;
  if (hasProtocolHeaderMismatch) {
    return headerMismatchError(
      input.id,
      `Header mismatch: Mcp-Protocol-Version header '${input.headerProtocolVersion}' does not match _meta["${MCP_META_PROTOCOL_VERSION_KEY}"] value '${metaProtocolVersion}'.`,
    );
  }
  if (ctx.effectiveProtocolVersion && !isSupportedProtocolVersion(ctx.effectiveProtocolVersion)) {
    return unsupportedProtocolVersionError(input.id, ctx.effectiveProtocolVersion);
  }
  return null;
}

function validateModernProtocolAndHeaders(
  input: ModernHeaderValidationInput,
): { ok: true; ctx: ModernProtocolContext } | { ok: false; response: Response } {
  const ctx = resolveModernProtocolContext(input.method, input.params, input.headerProtocolVersion);
  const versionError = validateModernProtocolVersion(input, ctx);
  if (versionError) return { ok: false, response: versionError };

  if (ctx.isStateless2026) {
    const headerError = validateStatelessRoutingHeaders(input);
    if (headerError) return { ok: false, response: headerError };
  }

  return { ok: true, ctx };
}

function formatProtocolResult(
  payload: Record<string, unknown>,
  isStateless2026: boolean,
): Record<string, unknown> {
  return isStateless2026 ? withStatelessServerMeta(payload) : payload;
}

function withStatelessServerMeta<T extends Record<string, unknown>>(
  payload: T,
): T & {
  resultType: 'complete';
  _meta: { [MCP_META_SERVER_INFO_KEY]: typeof MCP_SERVER_INFO };
} {
  return {
    ...payload,
    resultType: 'complete',
    _meta: {
      [MCP_META_SERVER_INFO_KEY]: MCP_SERVER_INFO,
    },
  };
}

function isValidJsonRpcId(id: unknown): id is JsonRpcId {
  return id === null || typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id));
}

interface McpDispatchOptions {
  request: Request;
  env: McpEnv | null | undefined;
  ctx: McpExecutionCtx;
  user: VerifiedMcpAccessToken;
  id: JsonRpcId;
  method: string;
  params: Record<string, unknown>;
  headerProtocolVersion?: string;
  protocolCtx: ModernProtocolContext;
}

async function dispatchMcpToolCall(
  options: McpDispatchOptions,
  reportError: McpErrorReporter,
): Promise<Response> {
  const { request, env, ctx, user, id, params, headerProtocolVersion, protocolCtx } = options;
  const toolName = params.name;
  if (typeof toolName !== 'string' || !isKnownMcpTool(toolName)) {
    return jsonRpcError(id, -32602, 'Invalid params: unknown tool name.');
  }

  // Enforce per-tool scopes when the verified JWT explicitly carries a `scope` claim.
  // Tokens that omit `scope` remain allowed for backward compatibility with first-party tokens.
  if (user.scopes !== null) {
    const requiredScope = MCP_TOOL_REQUIRED_SCOPES[toolName];
    if (requiredScope && !user.scopes.includes(requiredScope)) {
      return buildInsufficientScopeResponse(id, requiredScope);
    }
  }

  if (!env?.DB) {
    return jsonRpcError(id, -32603, 'Internal server error.');
  }

  const responseProtocolVersion = protocolCtx.effectiveProtocolVersion ?? headerProtocolVersion;

  try {
    const result = await callMcpTool(toolName, params.arguments, {
      env: {
        DB: env.DB,
        LIST_SYNC_DO: env.LIST_SYNC_DO,
        FIREBASE_SERVICE_ACCOUNT_JSON: env.FIREBASE_SERVICE_ACCOUNT_JSON,
        APNS_KEY_ID: env.APNS_KEY_ID,
        APNS_TEAM_ID: env.APNS_TEAM_ID,
        APNS_PRIVATE_KEY: env.APNS_PRIVATE_KEY,
        APNS_BUNDLE_ID: env.APNS_BUNDLE_ID,
        APNS_USE_SANDBOX: env.APNS_USE_SANDBOX,
      },
      ctx: ctx ?? null,
      request,
      user: {
        userId: user.userId,
        email: user.email,
        clientId: user.clientId,
        clientName: user.clientName,
      },
    });
    return jsonRpcResult(
      id,
      formatProtocolResult({ ...result }, protocolCtx.isStateless2026),
      responseProtocolVersion,
    );
  } catch (err) {
    console.error(`[MCP] Tool "${toolName}" failed:`, err);
    reportError(err);
    return jsonRpcError(id, -32603, 'Internal server error.');
  }
}

async function dispatchTrackedMcpMethod(
  options: McpDispatchOptions,
  reportError: McpErrorReporter,
): Promise<Response> {
  const { id, method, params, headerProtocolVersion, protocolCtx } = options;
  const responseProtocolVersion = protocolCtx.effectiveProtocolVersion ?? headerProtocolVersion;

  switch (method) {
    case 'server/discover':
      return jsonRpcResult(
        id,
        withStatelessServerMeta({
          supportedVersions: [...MCP_SUPPORTED_PROTOCOL_VERSIONS],
          capabilities: MCP_SERVER_CAPABILITIES,
          instructions: MCP_SERVER_INSTRUCTIONS,
          ttlMs: MCP_DISCOVER_CACHE_TTL_MS,
          cacheScope: 'public',
        }),
        protocolCtx.effectiveProtocolVersion ?? MCP_STATELESS_PROTOCOL_VERSION,
      );

    case 'initialize': {
      const protocolVersion = negotiateProtocolVersion(params.protocolVersion);
      const initPayload = {
        protocolVersion,
        capabilities: MCP_SERVER_CAPABILITIES,
        serverInfo: MCP_SERVER_INFO,
        instructions: MCP_SERVER_INSTRUCTIONS,
      };
      return jsonRpcResult(id, initPayload, protocolVersion);
    }

    case 'ping':
      return jsonRpcResult(
        id,
        protocolCtx.isStateless2026 ? withStatelessServerMeta({}) : {},
        responseProtocolVersion,
      );

    case 'tools/list':
      return jsonRpcResult(
        id,
        protocolCtx.isStateless2026
          ? withStatelessServerMeta({
              tools: MCP_TOOL_DEFINITIONS,
              ttlMs: MCP_TOOLS_LIST_CACHE_TTL_MS,
              cacheScope: 'public',
            })
          : { tools: MCP_TOOL_DEFINITIONS },
        responseProtocolVersion,
      );

    default:
      return dispatchMcpToolCall(options, reportError);
  }
}

function resolveKnownToolName(method: string, params: Record<string, unknown>): string | undefined {
  if (method !== 'tools/call') return undefined;
  const candidate = params.name;
  return typeof candidate === 'string' && isKnownMcpTool(candidate) ? candidate : undefined;
}

function resolveSpanProtocolVersion(options: McpDispatchOptions): string | undefined {
  if (options.method === 'initialize') {
    return negotiateProtocolVersion(options.params.protocolVersion);
  }
  return options.protocolCtx.effectiveProtocolVersion ?? options.headerProtocolVersion;
}

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJsonRpcObject(
  bodyText: string,
):
  | { ok: true; id: JsonRpcId; hasId: boolean; method: string; params: Record<string, unknown> }
  | { ok: false; response: Response } {
  let message: unknown;
  try {
    message = JSON.parse(bodyText);
  } catch {
    return {
      ok: false,
      response: jsonRpcError(null, -32700, 'Parse error: invalid JSON body.', 400),
    };
  }
  if (!isRecordObject(message)) {
    return {
      ok: false,
      response: jsonRpcError(
        null,
        -32600,
        'Invalid Request: expected a single JSON-RPC 2.0 object.',
        400,
      ),
    };
  }
  if (message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return {
      ok: false,
      response: jsonRpcError(
        isValidJsonRpcId(message.id) ? message.id : null,
        -32600,
        'Invalid Request: missing jsonrpc 2.0 or method.',
        400,
      ),
    };
  }
  const hasId = Object.prototype.hasOwnProperty.call(message, 'id');
  if (hasId && !isValidJsonRpcId(message.id)) {
    return { ok: false, response: jsonRpcError(null, -32600, 'Invalid Request: invalid id.', 400) };
  }
  const id: JsonRpcId = hasId && isValidJsonRpcId(message.id) ? message.id : null;
  if (message.params === undefined) {
    return { ok: true, id, hasId, method: message.method, params: {} };
  }
  if (!isRecordObject(message.params)) {
    return { ok: false, response: jsonRpcError(id, -32602, 'Invalid params: expected an object.') };
  }
  return { ok: true, id, hasId, method: message.method, params: message.params };
}

function buildAcceptedNotificationResponse(headerProtocolVersion?: string): Response {
  const headers = applyMcpCorsHeaders(applySecurityHeaders(new Headers()));
  headers.set('Cache-Control', 'no-store');
  if (headerProtocolVersion) {
    headers.set('Mcp-Protocol-Version', headerProtocolVersion);
  }
  return new Response(null, { status: 202, headers });
}

function methodNotAllowedResponse(message: string): Response {
  return buildJsonResponse({ error: message }, 405, {
    Allow: 'POST, OPTIONS',
    'Cache-Control': 'no-store',
  });
}

function handleParsedMcpMessage(
  request: Request,
  env: McpEnv | null | undefined,
  ctx: McpExecutionCtx,
  userAndMessage: {
    user: VerifiedMcpAccessToken;
    parsed: { id: JsonRpcId; hasId: boolean; method: string; params: Record<string, unknown> };
  },
): Promise<Response> | Response {
  const { user, parsed } = userAndMessage;
  const headerProtocolVersion = readTrimmedHeader(request, 'Mcp-Protocol-Version');
  const validation = validateModernProtocolAndHeaders({
    request,
    id: parsed.id,
    method: parsed.method,
    params: parsed.params,
    headerProtocolVersion,
  });
  if (!validation.ok) return validation.response;
  if (!parsed.hasId) return buildAcceptedNotificationResponse(headerProtocolVersion);
  if (!isTrackedMcpMethod(parsed.method)) {
    return jsonRpcError(parsed.id, -32601, `Method not found: ${parsed.method}`);
  }

  const dispatchOptions: McpDispatchOptions = {
    request,
    env,
    ctx,
    user,
    id: parsed.id,
    method: parsed.method,
    params: parsed.params,
    headerProtocolVersion,
    protocolCtx: validation.ctx,
  };

  return runWithMcpSpan({
    method: dispatchOptions.method,
    toolName: resolveKnownToolName(dispatchOptions.method, dispatchOptions.params),
    clientId: user.clientId,
    protocolVersion: resolveSpanProtocolVersion(dispatchOptions),
    run: (reportError) => dispatchTrackedMcpMethod(dispatchOptions, reportError),
  });
}

/**
 * Handles requests to the OAuth-protected Streamable HTTP MCP endpoint (`/mcp`).
 */
export async function handleMcpRequest(
  request: Request,
  env: McpEnv | null | undefined,
  ctx?: McpExecutionCtx,
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method === 'OPTIONS') {
    setMcpSentryUser(null);
    const headers = applyMcpCorsHeaders(applySecurityHeaders(new Headers()));
    return new Response(null, { status: 204, headers });
  }

  // Strictly require a valid sYnID Bearer token for all non-preflight methods.
  const user = await authenticateMcpBearerRequest(request, env);
  if (!user) {
    setMcpSentryUser(null);
    return buildUnauthorizedResponse();
  }
  setMcpSentryUser(user.userId);

  if (method === 'GET' || method === 'DELETE') {
    // Stateless Streamable HTTP server: no unsolicited SSE stream or session termination.
    return methodNotAllowedResponse('Method not allowed. Send JSON-RPC requests via POST.');
  }
  if (method !== 'POST') {
    return methodNotAllowedResponse('Method not allowed');
  }

  const allowed = await checkMcpRateLimit(env, user.userId, user.clientId);
  if (!allowed) {
    return jsonRpcError(
      null,
      -32000,
      'Rate limit exceeded. Please wait a minute before retrying.',
      429,
      { 'Retry-After': '60' },
    );
  }

  const bodyResult = await readRequestBodyWithLimit(request, MCP_MAX_REQUEST_BYTES);
  if (!bodyResult.ok) {
    return bodyResult.tooLarge
      ? jsonRpcError(null, -32600, 'Request body exceeds maximum allowed size.', 413)
      : jsonRpcError(null, -32700, 'Failed to read request body.', 400);
  }

  const parsed = parseJsonRpcObject(bodyResult.text);
  if (!parsed.ok) return parsed.response;

  return handleParsedMcpMessage(request, env, ctx, { user, parsed });
}

/**
 * Worker-level fast path for `/mcp`, `/.well-known/oauth-protected-resource`,
 * `/.well-known/mcp/server-card.json`, and `/.well-known/mcp` so CORS preflight
 * (`OPTIONS`), discovery metadata, and Bearer-only auth run before React Router.
 * Returns `null` for all other paths.
 */
export async function handleMcpWorkerRequest(
  request: Request,
  context: RouterContextProvider,
): Promise<Response | null> {
  const url = new URL(request.url);
  let pathname = url.pathname;
  if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1);
  }

  if (pathname === OAUTH_PROTECTED_RESOURCE_PATH) {
    setMcpSentryUser(null);
    const { env } = getCloudflareContext(context);
    return handleOAuthProtectedResourceMetadata(request, env);
  }

  if (pathname === MCP_SERVER_CARD_PATH) {
    setMcpSentryUser(null);
    const { env } = getCloudflareContext(context);
    return handleMcpServerCard(request, env);
  }

  if (pathname === MCP_MANIFEST_PATH) {
    setMcpSentryUser(null);
    const { env } = getCloudflareContext(context);
    return handleMcpManifest(request, env);
  }

  if (pathname === MCP_ENDPOINT_PATH) {
    const { env, ctx } = getCloudflareContext(context);
    return handleMcpRequest(request, env, ctx);
  }

  return null;
}
