import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExecutionContext, env as workerEnv } from 'cloudflare:test';
import { RouterContextProvider } from 'react-router';
import {
  MCP_DISCOVER_CACHE_TTL_MS,
  MCP_HANDSHAKE_PROTOCOL_VERSIONS,
  MCP_HEADER_MISMATCH_ERROR_CODE,
  MCP_LATEST_HANDSHAKE_PROTOCOL_VERSION,
  MCP_LATEST_PROTOCOL_VERSION,
  MCP_MAX_REQUEST_BYTES,
  MCP_MANIFEST_URL,
  MCP_META_CLIENT_CAPABILITIES_KEY,
  MCP_META_CLIENT_INFO_KEY,
  MCP_META_PROTOCOL_VERSION_KEY,
  MCP_META_SERVER_INFO_KEY,
  MCP_RATE_LIMIT_PER_MINUTE,
  MCP_RESOURCE_METADATA_URL,
  MCP_RESOURCE_URL,
  MCP_SERVER_CARD_URL,
  MCP_SERVER_INFO,
  MCP_SERVER_VERSION,
  MCP_STATELESS_PROTOCOL_VERSION,
  MCP_SUPPORTED_PROTOCOL_VERSIONS,
  MCP_TOOLS_LIST_CACHE_TTL_MS,
  MCP_UNSUPPORTED_PROTOCOL_VERSION_ERROR_CODE,
  MCP_USER_RATE_LIMIT_PER_MINUTE,
  handleMcpManifest,
  handleMcpRequest,
  handleMcpServerCard,
  handleMcpWorkerRequest,
  handleOAuthProtectedResourceMetadata,
  resetMcpRateLimitForTests,
  type McpEnv,
} from '../backend/services/mcp-server.server';
import {
  MAX_CATEGORY_LENGTH,
  MAX_WISHLIST_NOTES_LENGTH,
  MAX_WISHLIST_PRICE_LENGTH,
  MAX_WISHLIST_URL_LENGTH,
} from '@synx/shared/write-limits';
import { MCP_TOOL_DEFINITIONS } from '../backend/services/mcp-tools.server';
import { handleApiRequest } from '../backend/api/router';
import { AUTH_SESSION_COOKIE } from '../backend/services/auth-cookies.server';
import { shouldResolveWebAuth } from '../backend/services/auth-context.server';
import { cloudflareContext } from '../backend/services/context.server';
import * as authServer from '../backend/services/auth.server';
import mcpChangelogRaw from '../docs/mcp-changelog.md?raw';
import { resetJwksCacheForTests } from '../backend/services/jwks-verifier.server';
import { listActivityForOwner } from '../backend/services/list-activity.server';
import robotsTxt from '../web/public/robots.txt?raw';
import llmsTxt from '../web/public/llms.txt?raw';
import featuresRaw from '../web/app/routes/features.tsx?raw';
import serverJsonRaw from '../server.json?raw';

const OWNER = { userId: 'mcp-owner-1', email: 'owner@synx.test' };
const OTHER = { userId: 'mcp-other-2', email: 'other@synx.test' };
const CLAIMANT = { userId: 'mcp-claimant-3', email: 'auntmay@synx.test' };
const TEST_TOKENS = new Map<string, authServer.VerifiedMcpAccessToken>([
  ['tok-owner', { ...OWNER, scopes: null, clientId: null, clientName: null }],
  ['tok-other', { ...OTHER, scopes: null, clientId: null, clientName: null }],
  ['tok-claimant', { ...CLAIMANT, scopes: null, clientId: null, clientName: null }],
]);

function makeWaitUntil() {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(p: Promise<unknown>) {
      pending.push(p);
    },
  };
  return {
    ctx,
    flush: async () => {
      await Promise.allSettled(pending);
      pending.length = 0;
    },
  };
}

function makeFakeListSyncDO() {
  const broadcastList = vi.fn(async () => {});
  const broadcastUser = vi.fn(async () => {});
  const channels: string[] = [];

  const ns = new Proxy(workerEnv.LIST_SYNC_DO, {
    get(target, prop, receiver) {
      if (prop === 'idFromName') {
        return (name: string) => target.idFromName(name);
      }
      if (prop === 'get') {
        return (id: DurableObjectId) => {
          channels.push(id.toString());
          return {
            broadcastList,
            broadcastUser,
          };
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  return { ns, broadcastList, broadcastUser, channels };
}

function makeWorkerEnv(overrides: Partial<McpEnv> = {}): Env {
  return {
    ...workerEnv,
    ...overrides,
  };
}

function makeEnv(overrides: Partial<McpEnv> = {}): McpEnv {
  return {
    DB: workerEnv.DB,
    GUEST_WRITE_LIMITER: {
      limit: async () => ({ success: true }),
    },
    ...overrides,
  };
}

function mcpPost(
  body: unknown,
  options: { token?: string | null; headers?: Record<string, string> } = {},
): Request {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (options.token !== null && options.token !== undefined) {
    headers.set('Authorization', `Bearer ${options.token}`);
  }
  return new Request(MCP_RESOURCE_URL, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function rpcCall(
  env: McpEnv,
  method: string,
  params: Record<string, unknown> | undefined,
  token: string,
  id: number | string = 1,
  ctx?: { waitUntil?: (promise: Promise<unknown>) => void },
) {
  const res = await handleMcpRequest(
    mcpPost({ jsonrpc: '2.0', id, method, params }, { token }),
    env,
    ctx,
  );
  const json = await res.json<{
    jsonrpc: string;
    id: number | string | null;
    result?: Record<string, unknown>;
    error?: { code: number; message: string };
  }>();
  return { res, json };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isMcpToolDescriptor(value: unknown): value is {
  name: string;
  inputSchema: { type: string };
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
  };
} {
  return (
    isRecord(value) &&
    typeof value.name === 'string' &&
    isRecord(value.inputSchema) &&
    typeof value.inputSchema.type === 'string' &&
    isRecord(value.annotations) &&
    typeof value.annotations.readOnlyHint === 'boolean' &&
    typeof value.annotations.destructiveHint === 'boolean' &&
    typeof value.annotations.idempotentHint === 'boolean'
  );
}

function getRecordArray(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function getIdField(value: unknown): string {
  return isRecord(value) && typeof value.id === 'string' ? value.id : '';
}

function isToolResult(value: unknown): value is {
  content: Array<{ type: string; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
} {
  return isRecord(value) && Array.isArray(value.content);
}

async function toolCall(
  env: McpEnv,
  name: string,
  args: Record<string, unknown>,
  token: string,
  ctx?: { waitUntil?: (promise: Promise<unknown>) => void },
) {
  const { res, json } = await rpcCall(env, 'tools/call', { name, arguments: args }, token, 1, ctx);
  expect(res.status).toBe(200);
  expect(json.error).toBeUndefined();
  if (!isToolResult(json.result)) throw new Error('Expected MCP tool result');
  const result = json.result;
  const parsed: unknown = result.isError ? null : JSON.parse(result.content[0].text);
  const data = isRecord(parsed) ? parsed : null;
  return { result, data };
}

function isHttpsUrl(value: unknown): boolean {
  return typeof value === 'string' && new URL(value).protocol === 'https:';
}

function readRecordField(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

function collectArrayTypePaths(node: unknown, path: string, out: string[]): void {
  if (Array.isArray(node)) {
    node.forEach((item, index) => collectArrayTypePaths(item, `${path}[${index}]`, out));
    return;
  }
  if (typeof node !== 'object' || node === null) return;
  if (Array.isArray(Reflect.get(node, 'type'))) {
    out.push(path);
  }
  for (const [key, value] of Object.entries(node)) {
    collectArrayTypePaths(value, `${path}.${key}`, out);
  }
}

describe('Remote Streamable HTTP MCP server (#497)', () => {
  let db: D1Database;

  beforeEach(() => {
    db = workerEnv.DB;
    resetMcpRateLimitForTests();
    resetJwksCacheForTests();
    vi.spyOn(authServer, 'verifyMcpAccessToken').mockImplementation(async (_req, _env, token) => {
      if (!token) return null;
      return TEST_TOKENS.get(token) ?? null;
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await db.exec('DELETE FROM task_completions');
    await db.exec('DELETE FROM list_activity');
    await db.exec('DELETE FROM list_archives');
    await db.exec('DELETE FROM shared_list_access');
    await db.exec('DELETE FROM todos');
    await db.exec('DELETE FROM lists');
    await db.exec('DELETE FROM user_settings');
  });

  it('excludes /mcp and /.well-known from React Router web auth middleware and robots.txt', () => {
    expect(shouldResolveWebAuth('/mcp')).toBe(false);
    expect(shouldResolveWebAuth('/mcp/')).toBe(false);
    expect(shouldResolveWebAuth('/.well-known/oauth-protected-resource')).toBe(false);
    expect(shouldResolveWebAuth('/.well-known/mcp/server-card.json')).toBe(false);
    expect(shouldResolveWebAuth('/.well-known/mcp')).toBe(false);
    expect(robotsTxt).toContain('Disallow: /mcp');
    expect(llmsTxt).toContain(MCP_RESOURCE_URL);
    expect(llmsTxt).toContain(MCP_RESOURCE_METADATA_URL);
    expect(llmsTxt).toContain(MCP_SERVER_CARD_URL);
    expect(llmsTxt).toContain(MCP_MANIFEST_URL);
    expect(featuresRaw).toContain('MCP_ENDPOINT_URL');
    expect(featuresRaw).toContain('Connect with MCP');
  });

  it('serves SEP-1649 Server Card at /.well-known/mcp/server-card.json and SEP-1960 Manifest at /.well-known/mcp', async () => {
    const provider = new RouterContextProvider();
    provider.set(cloudflareContext, {
      env: makeWorkerEnv(makeEnv()),
      ctx: createExecutionContext(),
    });

    // Server Card (GET, HEAD, OPTIONS, 405)
    const cardRes = await handleMcpWorkerRequest(new Request(MCP_SERVER_CARD_URL), provider);
    expect(cardRes?.status).toBe(200);
    expect(cardRes?.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(cardRes?.headers.get('Access-Control-Allow-Methods')).toBe('GET, HEAD, OPTIONS');
    expect(cardRes?.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(cardRes?.headers.get('Cache-Control')).toBe('public, max-age=300');
    const card = await cardRes!.json<Record<string, unknown>>();
    expect(card.serverInfo).toMatchObject({ name: 'synx-mcp' });
    expect(card.endpoint).toBe(MCP_RESOURCE_URL);
    expect(card.transport).toEqual({ type: 'streamable-http', endpoint: MCP_RESOURCE_URL });
    expect(card.authentication).toMatchObject({
      type: 'oauth2',
      authorization_servers: ['https://auth.christran.io'],
      protected_resource_metadata: MCP_RESOURCE_METADATA_URL,
      scopes_supported: ['lists:read', 'lists:write', 'tasks:read', 'tasks:write'],
    });
    expect(Array.isArray(card.tools)).toBe(true);
    expect(Array.isArray(card.tools) ? card.tools.length : 0).toBe(8);

    const cardHead = handleMcpServerCard(
      new Request(MCP_SERVER_CARD_URL, { method: 'HEAD' }),
      makeEnv(),
    );
    expect(cardHead.status).toBe(200);
    expect(cardHead.headers.get('Cache-Control')).toBe('public, max-age=300');
    expect(await cardHead.text()).toBe('');

    const cardOpt = handleMcpServerCard(
      new Request(MCP_SERVER_CARD_URL, { method: 'OPTIONS' }),
      makeEnv(),
    );
    expect(cardOpt.status).toBe(204);
    expect(cardOpt.headers.get('Access-Control-Allow-Methods')).toBe('GET, HEAD, OPTIONS');

    const cardPost = handleMcpServerCard(
      new Request(MCP_SERVER_CARD_URL, { method: 'POST' }),
      makeEnv(),
    );
    expect(cardPost.status).toBe(405);

    // Manifest (GET, HEAD, OPTIONS, 405)
    const manifestRes = await handleMcpWorkerRequest(new Request(MCP_MANIFEST_URL), provider);
    expect(manifestRes?.status).toBe(200);
    expect(manifestRes?.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(manifestRes?.headers.get('Access-Control-Allow-Methods')).toBe('GET, HEAD, OPTIONS');
    expect(manifestRes?.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(manifestRes?.headers.get('Cache-Control')).toBe('public, max-age=300');
    const manifest = await manifestRes!.json<Record<string, unknown>>();
    expect(manifest).toMatchObject({
      name: 'synx-mcp',
      endpoint: MCP_RESOURCE_URL,
      transport: 'streamable-http',
      authorization_server: 'https://auth.christran.io',
      oauth_protected_resource: MCP_RESOURCE_METADATA_URL,
      server_card: MCP_SERVER_CARD_URL,
    });
    expect(Array.isArray(manifest.servers)).toBe(true);

    const manifestHead = handleMcpManifest(
      new Request(MCP_MANIFEST_URL, { method: 'HEAD' }),
      makeEnv(),
    );
    expect(manifestHead.status).toBe(200);
    expect(await manifestHead.text()).toBe('');

    const manifestOpt = handleMcpManifest(
      new Request(MCP_MANIFEST_URL, { method: 'OPTIONS' }),
      makeEnv(),
    );
    expect(manifestOpt.status).toBe(204);

    const manifestPost = handleMcpManifest(
      new Request(MCP_MANIFEST_URL, { method: 'POST' }),
      makeEnv(),
    );
    expect(manifestPost.status).toBe(405);
  });

  it('validates server.json against Official MCP Registry requirements', () => {
    const parsedServerJson: unknown = JSON.parse(serverJsonRaw);
    if (!isRecord(parsedServerJson)) throw new Error('Expected server.json object');
    const serverJson = parsedServerJson;
    expect(serverJson.$schema).toContain('modelcontextprotocol.io/schemas/');
    expect(serverJson.name).toBe('io.christran/synx');
    expect(serverJson.version).toBeTruthy();
    expect(serverJson.description).toBeTruthy();
    expect(isRecord(serverJson.repository) ? serverJson.repository.url : undefined).toBe(
      'https://github.com/sYnVerse/sYnX',
    );
    expect(serverJson.remotes).toEqual([
      {
        type: 'streamable-http',
        url: MCP_RESOURCE_URL,
      },
    ]);
  });

  it('serves RFC 9728 metadata at /.well-known/oauth-protected-resource', async () => {
    const req = new Request(MCP_RESOURCE_METADATA_URL);
    const res = handleOAuthProtectedResourceMetadata(req, makeEnv());
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    const body = await res.json<Record<string, unknown>>();
    expect(body).toEqual({
      resource: 'https://synx.christran.io/mcp',
      resource_name: MCP_SERVER_INFO.title,
      authorization_servers: ['https://auth.christran.io'],
      bearer_methods_supported: ['header'],
      scopes_supported: ['lists:read', 'lists:write', 'tasks:read', 'tasks:write'],
      resource_documentation: 'https://synx.christran.io/features#mcp',
    });

    const customIssuerRes = handleOAuthProtectedResourceMetadata(
      req,
      makeEnv({ OPENAUTH_ISSUER: 'https://auth.staging.christran.io/' }),
    );
    const customBody = await customIssuerRes.json<{ authorization_servers: string[] }>();
    expect(customBody.authorization_servers).toEqual(['https://auth.staging.christran.io']);

    const headRes = handleOAuthProtectedResourceMetadata(
      new Request(MCP_RESOURCE_METADATA_URL, { method: 'HEAD' }),
      makeEnv(),
    );
    expect(headRes.status).toBe(200);

    const optRes = handleOAuthProtectedResourceMetadata(
      new Request(MCP_RESOURCE_METADATA_URL, { method: 'OPTIONS' }),
      makeEnv(),
    );
    expect(optRes.status).toBe(204);

    const postRes = handleOAuthProtectedResourceMetadata(
      new Request(MCP_RESOURCE_METADATA_URL, { method: 'POST' }),
      makeEnv(),
    );
    expect(postRes.status).toBe(405);
  });

  it('exposes description, websiteUrl, HTTPS icons, and resource_name across MCP discovery and initialize', async () => {
    const env = makeEnv();
    const expectedIcons = [
      { src: 'https://synx.christran.io/icon-192.png', mimeType: 'image/png', sizes: ['192x192'] },
      { src: 'https://synx.christran.io/icon-512.png', mimeType: 'image/png', sizes: ['512x512'] },
      { src: 'https://synx.christran.io/favicon.svg', mimeType: 'image/svg+xml', sizes: ['any'] },
    ];
    const expectedMeta = {
      name: 'synx-mcp',
      title: MCP_SERVER_INFO.title,
      description: MCP_SERVER_INFO.description,
      websiteUrl: 'https://synx.christran.io',
      version: MCP_SERVER_INFO.version,
      icons: expectedIcons,
    };

    const init = await rpcCall(env, 'initialize', { protocolVersion: '2025-06-18' }, 'tok-owner');
    const serverInfo = init.json.result?.serverInfo;
    expect(serverInfo).toEqual(expectedMeta);
    expect(isHttpsUrl(readRecordField(serverInfo, 'websiteUrl'))).toBe(true);
    const icons = readRecordField(serverInfo, 'icons');
    expect(Array.isArray(icons)).toBe(true);
    expect(
      Array.isArray(icons) && icons.every((icon) => isHttpsUrl(readRecordField(icon, 'src'))),
    ).toBe(true);

    const card = await handleMcpServerCard(new Request(MCP_SERVER_CARD_URL), env).json<{
      serverInfo: unknown;
    }>();
    expect(card.serverInfo).toEqual(expectedMeta);

    const manifest = await handleMcpManifest(new Request(MCP_MANIFEST_URL), env).json<{
      servers: unknown[];
      [key: string]: unknown;
    }>();
    expect(manifest).toMatchObject(expectedMeta);
    expect(manifest.servers[0]).toMatchObject(expectedMeta);

    const prm = await handleOAuthProtectedResourceMetadata(
      new Request(MCP_RESOURCE_METADATA_URL),
      env,
    ).json<Record<string, unknown>>();
    expect(prm.resource_name).toBe(MCP_SERVER_INFO.title);
  });

  it('dispatches /mcp and /.well-known/oauth-protected-resource through handleMcpWorkerRequest', async () => {
    const provider = new RouterContextProvider();
    provider.set(cloudflareContext, {
      env: makeWorkerEnv(makeEnv()),
      ctx: createExecutionContext(),
    });

    const metaRes = await handleMcpWorkerRequest(new Request(MCP_RESOURCE_METADATA_URL), provider);
    expect(metaRes?.status).toBe(200);

    const preflightRes = await handleMcpWorkerRequest(
      new Request(MCP_RESOURCE_URL, { method: 'OPTIONS' }),
      provider,
    );
    expect(preflightRes?.status).toBe(204);
    expect(preflightRes?.headers.get('Access-Control-Allow-Methods')).toContain('POST');

    const missRes = await handleMcpWorkerRequest(
      new Request('https://synx.christran.io/features'),
      provider,
    );
    expect(missRes).toBeNull();
  });

  it('rejects missing, malformed, invalid, and cookie-only auth with 401 + WWW-Authenticate', async () => {
    const expectedChallenge = `Bearer resource_metadata="${MCP_RESOURCE_METADATA_URL}"`;
    const env = makeEnv();

    // Missing Authorization header
    const missing = await handleMcpRequest(
      mcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      env,
    );
    expect(missing.status).toBe(401);
    expect(missing.headers.get('WWW-Authenticate')).toBe(expectedChallenge);
    expect(missing.headers.get('Access-Control-Expose-Headers')).toContain('WWW-Authenticate');

    // Cookie-only request must NEVER bypass Bearer auth
    const cookieOnly = await handleMcpRequest(
      mcpPost(
        { jsonrpc: '2.0', id: 1, method: 'tools/list' },
        {
          headers: {
            Cookie: `${AUTH_SESSION_COOKIE}=tok-owner`,
          },
        },
      ),
      env,
    );
    expect(cookieOnly.status).toBe(401);
    expect(cookieOnly.headers.get('WWW-Authenticate')).toBe(expectedChallenge);

    // Malformed header (Basic / empty Bearer)
    for (const badAuth of ['Basic dXNlcjpwYXNz', 'Bearer ', 'Bearer a b']) {
      const bad = await handleMcpRequest(
        mcpPost(
          { jsonrpc: '2.0', id: 1, method: 'tools/list' },
          { headers: { Authorization: badAuth } },
        ),
        env,
      );
      expect(bad.status).toBe(401);
      expect(bad.headers.get('WWW-Authenticate')).toBe(expectedChallenge);
    }

    // Invalid token
    const invalid = await handleMcpRequest(
      mcpPost({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { token: 'tok-expired' }),
      env,
    );
    expect(invalid.status).toBe(401);
    expect(invalid.headers.get('WWW-Authenticate')).toBe(expectedChallenge);

    // Unauthenticated GET/DELETE also return 401
    for (const method of ['GET', 'DELETE']) {
      const res = await handleMcpRequest(new Request(MCP_RESOURCE_URL, { method }), env);
      expect(res.status).toBe(401);
      expect(res.headers.get('WWW-Authenticate')).toBe(expectedChallenge);
    }
  });

  it('supports Streamable HTTP lifecycle, OPTIONS, 405 on GET/DELETE, initialize, ping, and tools/list', async () => {
    const env = makeEnv();

    const opt = await handleMcpRequest(new Request(MCP_RESOURCE_URL, { method: 'OPTIONS' }), env);
    expect(opt.status).toBe(204);

    for (const method of ['GET', 'DELETE']) {
      const res = await handleMcpRequest(
        new Request(MCP_RESOURCE_URL, {
          method,
          headers: { Authorization: 'Bearer tok-owner' },
        }),
        env,
      );
      expect(res.status).toBe(405);
      expect(res.headers.get('Allow')).toBe('POST, OPTIONS');
    }

    // Notification returns 202 Accepted with empty body
    const notif = await handleMcpRequest(
      mcpPost({ jsonrpc: '2.0', method: 'notifications/initialized' }, { token: 'tok-owner' }),
      env,
    );
    expect(notif.status).toBe(202);
    expect(await notif.text()).toBe('');

    // Initialize negotiates protocol version
    const init = await rpcCall(
      env,
      'initialize',
      {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'test-client', version: '1.0' },
      },
      'tok-owner',
    );
    expect(init.res.status).toBe(200);
    expect(init.res.headers.get('Mcp-Protocol-Version')).toBe('2025-03-26');
    expect(init.json.result?.protocolVersion).toBe('2025-03-26');
    expect(
      isRecord(init.json.result?.serverInfo) ? init.json.result.serverInfo.name : undefined,
    ).toBe('synx-mcp');

    // Ping
    const ping = await rpcCall(env, 'ping', undefined, 'tok-owner');
    expect(ping.res.status).toBe(200);
    expect(ping.json.result).toEqual({});

    // tools/list returns all 8 synx_ tools with schemas & annotations
    const listTools = await rpcCall(env, 'tools/list', undefined, 'tok-owner');
    const rawTools = listTools.json.result?.tools;
    const tools = Array.isArray(rawTools) ? rawTools.filter(isMcpToolDescriptor) : [];
    expect(tools.map((t) => t.name)).toEqual([
      'synx_list_lists',
      'synx_create_list',
      'synx_list_tasks',
      'synx_get_smart_view',
      'synx_search_tasks',
      'synx_add_task',
      'synx_update_task',
      'synx_complete_task',
    ]);

    const byName = new Map(tools.map((t) => [t.name, t]));
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.annotations.destructiveHint).toBe(false);
    }
    expect(byName.get('synx_list_lists')?.annotations.readOnlyHint).toBe(true);
    expect(byName.get('synx_list_tasks')?.annotations.readOnlyHint).toBe(true);
    expect(byName.get('synx_get_smart_view')?.annotations.readOnlyHint).toBe(true);
    expect(byName.get('synx_search_tasks')?.annotations.readOnlyHint).toBe(true);
    expect(byName.get('synx_create_list')?.annotations.readOnlyHint).toBe(false);
    expect(byName.get('synx_add_task')?.annotations.readOnlyHint).toBe(false);
    expect(byName.get('synx_update_task')?.annotations.readOnlyHint).toBe(false);
    expect(byName.get('synx_complete_task')?.annotations.readOnlyHint).toBe(false);
    expect(byName.get('synx_complete_task')?.annotations.idempotentHint).toBe(true);
  });

  it('exercises all 8 tools end-to-end including recurring anchor preservation and DO broadcasts', async () => {
    const syncDo = makeFakeListSyncDO();
    const wait = makeWaitUntil();
    const env = makeEnv({ LIST_SYNC_DO: syncDo.ns });

    // 1. synx_create_list
    const created = await toolCall(
      env,
      'synx_create_list',
      { name: 'Work Tasks', category: 'work' },
      'tok-owner',
      wait.ctx,
    );
    expect(created.result.isError).toBeUndefined();
    const listId = getIdField(created.data?.list);
    expect(listId).toBeTruthy();

    await wait.flush();
    expect(syncDo.broadcastUser).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'lists_changed',
        listId,
        reason: 'list_created',
        actorClientId: 'mcp',
      }),
    );

    // 2. synx_list_lists
    const listsRes = await toolCall(env, 'synx_list_lists', { scope: 'mine' }, 'tok-owner');
    const listed = getRecordArray(listsRes.data?.lists);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: listId, name: 'Work Tasks', shareMode: 'private' });

    // 3. synx_add_task (including dueDate, recurrence, notes)
    const now = Date.now();
    const dueTodayMs = now + 60 * 60 * 1000;
    const dueOverdueMs = now - 48 * 60 * 60 * 1000;
    const added = await toolCall(
      env,
      'synx_add_task',
      {
        listId,
        text: 'Weekly standup prep',
        priority: 'high',
        dueDate: new Date(dueTodayMs).toISOString(),
        recurrence: 'weekly',
        notes: 'Check sprint board',
        durationMinutes: 15,
      },
      'tok-owner',
      wait.ctx,
    );
    const taskId = getIdField(added.data?.task);
    expect(taskId).toBeTruthy();
    expect(added.data?.task).toMatchObject({
      text: 'Weekly standup prep',
      priority: 'high',
      recurrence: 'weekly',
      notes: 'Check sprint board',
      durationMinutes: 15,
    });

    await wait.flush();
    expect(syncDo.broadcastList).toHaveBeenCalledWith(
      expect.objectContaining({
        listId,
        reason: 'task_created',
        actorClientId: 'mcp',
      }),
    );

    // Add overdue and unscheduled tasks
    await toolCall(
      env,
      'synx_add_task',
      {
        listId,
        text: 'Overdue invoice review',
        priority: 'medium',
        dueDate: dueOverdueMs,
      },
      'tok-owner',
      wait.ctx,
    );
    await toolCall(
      env,
      'synx_add_task',
      {
        listId,
        text: 'Someday refactor backlog',
        priority: 'low',
      },
      'tok-owner',
      wait.ctx,
    );
    await wait.flush();

    // 4. synx_list_tasks
    const tasksRes = await toolCall(
      env,
      'synx_list_tasks',
      { listId, completed: false },
      'tok-owner',
    );
    expect(tasksRes.data?.count).toBe(3);

    // 5. synx_get_smart_view
    const overdueRes = await toolCall(
      env,
      'synx_get_smart_view',
      { view: 'overdue', timeZone: 'UTC' },
      'tok-owner',
    );
    expect(getRecordArray(overdueRes.data?.tasks).map((t) => t.text)).toContain(
      'Overdue invoice review',
    );

    const unscheduledRes = await toolCall(
      env,
      'synx_get_smart_view',
      { view: 'unscheduled', timeZone: 'UTC' },
      'tok-owner',
    );
    expect(getRecordArray(unscheduledRes.data?.tasks).map((t) => t.text)).toContain(
      'Someday refactor backlog',
    );

    // 6. synx_search_tasks
    const searchRes = await toolCall(
      env,
      'synx_search_tasks',
      { query: 'invoice', priority: 'medium', completed: false },
      'tok-owner',
    );
    expect(searchRes.data?.count).toBe(1);
    expect(getRecordArray(searchRes.data?.tasks)[0]?.text).toBe('Overdue invoice review');

    // 7. synx_update_task
    const updated = await toolCall(
      env,
      'synx_update_task',
      {
        taskId,
        text: 'Weekly standup prep (updated)',
        priority: 'medium',
      },
      'tok-owner',
      wait.ctx,
    );
    expect(updated.data?.task).toMatchObject({
      id: taskId,
      text: 'Weekly standup prep (updated)',
      priority: 'medium',
    });
    await wait.flush();
    expect(syncDo.broadcastList).toHaveBeenCalledWith(
      expect.objectContaining({
        listId,
        reason: 'task_edited',
        actorClientId: 'mcp',
      }),
    );

    // 8. synx_complete_task preserves recurring schedule anchor
    const beforeComplete = await db
      .prepare('SELECT recurrence_anchor_at, reminder_at FROM todos WHERE id = ?')
      .bind(taskId)
      .first<{ recurrence_anchor_at: number | null; reminder_at: number | null }>();
    expect(beforeComplete?.recurrence_anchor_at).toBeTruthy();

    const completed = await toolCall(
      env,
      'synx_complete_task',
      { taskId, completed: true },
      'tok-owner',
      wait.ctx,
    );
    expect(completed.data?.rescheduled).toBe(true);
    await wait.flush();
    expect(syncDo.broadcastList).toHaveBeenCalledWith(
      expect.objectContaining({
        listId,
        reason: 'task_completed',
        actorClientId: 'mcp',
      }),
    );

    const afterComplete = await db
      .prepare('SELECT completed, recurrence_anchor_at, reminder_at FROM todos WHERE id = ?')
      .bind(taskId)
      .first<{
        completed: number;
        recurrence_anchor_at: number | null;
        reminder_at: number | null;
      }>();
    expect(afterComplete?.completed).toBe(0);
    expect(afterComplete?.recurrence_anchor_at).toBe(beforeComplete?.recurrence_anchor_at);
    expect((afterComplete?.reminder_at ?? 0) > (beforeComplete?.reminder_at ?? 0)).toBe(true);
  });

  it('enforces cross-user authorization on private, public_read, and public_edit lists', async () => {
    const env = makeEnv();
    const listId = 'priv-list-1';
    const taskId = 'priv-task-1';
    const now = Date.now();

    await db
      .prepare(
        'INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)',
      )
      .bind(listId, 'Owner Secret List', OWNER.userId, now, 'private')
      .run();
    await db
      .prepare(
        "INSERT INTO todos (id, list_id, text, completed, created_at, priority) VALUES (?, ?, ?, 0, ?, 'high')",
      )
      .bind(taskId, listId, 'Top secret task', now)
      .run();

    // Another user cannot read or mutate a private list
    expect((await toolCall(env, 'synx_list_tasks', { listId }, 'tok-other')).result.isError).toBe(
      true,
    );
    expect(
      (await toolCall(env, 'synx_search_tasks', { listId, query: 'secret' }, 'tok-other')).result
        .isError,
    ).toBe(true);
    expect(
      (await toolCall(env, 'synx_add_task', { listId, text: 'Intrude' }, 'tok-other')).result
        .isError,
    ).toBe(true);
    expect(
      (await toolCall(env, 'synx_update_task', { taskId, text: 'Hacked' }, 'tok-other')).result
        .isError,
    ).toBe(true);
    expect(
      (await toolCall(env, 'synx_complete_task', { taskId, completed: true }, 'tok-other')).result
        .isError,
    ).toBe(true);

    // Confirm DB unchanged
    const row = await db
      .prepare('SELECT text, completed FROM todos WHERE id = ?')
      .bind(taskId)
      .first<{ text: string; completed: number }>();
    expect(row).toEqual({ text: 'Top secret task', completed: 0 });

    // public_read: OTHER can read, cannot mutate
    await db.prepare("UPDATE lists SET share_mode = 'public_read' WHERE id = ?").bind(listId).run();
    const readRes = await toolCall(env, 'synx_list_tasks', { listId }, 'tok-other');
    expect(readRes.result.isError).toBeUndefined();
    expect(readRes.data?.count).toBe(1);
    expect(
      (await toolCall(env, 'synx_add_task', { listId, text: 'Nope' }, 'tok-other')).result.isError,
    ).toBe(true);

    // public_edit: OTHER can add
    await db.prepare("UPDATE lists SET share_mode = 'public_edit' WHERE id = ?").bind(listId).run();
    const editRes = await toolCall(env, 'synx_add_task', { listId, text: 'Allowed' }, 'tok-other');
    expect(editRes.result.isError).toBeUndefined();
    expect(isRecord(editRes.data?.task) ? editRes.data.task.text : undefined).toBe('Allowed');
  });

  it('enforces Wishlist Surprise Mode so owners never see claim status or claimer identity', async () => {
    const env = makeEnv();
    const wishlistId = 'wl-surprise-1';
    const giftId = 'gift-surprise-1';
    const now = Date.now();

    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode, is_wishlist, hide_claims_from_owner) VALUES (?, ?, ?, ?, 'public_read', 1, 1)",
      )
      .bind(wishlistId, 'Birthday Wishlist', OWNER.userId, now)
      .run();
    await db
      .prepare('INSERT INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)')
      .bind(CLAIMANT.userId, wishlistId, now)
      .run();
    await db
      .prepare(
        `INSERT INTO todos (id, list_id, text, completed, created_at, priority, item_url, item_price, claimed_at, claimed_by_user_id, claimed_by_name, claimer_token_hash)
         VALUES (?, ?, ?, 0, ?, 'none', ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        giftId,
        wishlistId,
        'Noise-canceling headphones',
        now,
        'https://example.com/headphones',
        '$299.00',
        now,
        CLAIMANT.userId,
        'Aunt May',
        'deadbeef',
      )
      .run();

    // Owner checks synx_list_tasks, synx_search_tasks, synx_get_smart_view, synx_update_task
    const ownerListTasks = await toolCall(
      env,
      'synx_list_tasks',
      { listId: wishlistId },
      'tok-owner',
    );
    const ownerSearch = await toolCall(
      env,
      'synx_search_tasks',
      { query: 'headphones' },
      'tok-owner',
    );
    const ownerSmartView = await toolCall(
      env,
      'synx_get_smart_view',
      { view: 'unscheduled' },
      'tok-owner',
    );
    const ownerUpdate = await toolCall(
      env,
      'synx_update_task',
      { taskId: giftId, itemPrice: '$279.00' },
      'tok-owner',
    );

    for (const payload of [ownerListTasks, ownerSearch, ownerSmartView, ownerUpdate]) {
      const serialized = JSON.stringify(payload);
      expect(serialized).not.toContain('Aunt May');
      expect(serialized).not.toContain(CLAIMANT.userId);
      expect(serialized).not.toContain('deadbeef');
      expect(serialized).not.toContain('"isClaimed"');
      expect(serialized).not.toContain('"claimedByName"');
      expect(serialized).not.toContain('"claimedAt"');
      expect(serialized).not.toContain('"claimedByMe"');
    }

    // Non-owner claimant DOES see claim state (still without internal user ID / hash)
    const claimantView = await toolCall(
      env,
      'synx_list_tasks',
      { listId: wishlistId },
      'tok-claimant',
    );
    const claimantTask = getRecordArray(claimantView.data?.tasks)[0];
    expect(claimantTask.isClaimed).toBe(true);
    expect(claimantTask.claimedByName).toBe('Aunt May');
    expect(claimantTask.claimedByMe).toBe(true);
    expect(JSON.stringify(claimantTask)).not.toContain('deadbeef');
    expect(JSON.stringify(claimantTask)).not.toContain(CLAIMANT.userId);

    // Owner with Surprise Mode explicitly turned off sees claim state
    await db
      .prepare('UPDATE lists SET hide_claims_from_owner = 0 WHERE id = ?')
      .bind(wishlistId)
      .run();
    const revealed = await toolCall(env, 'synx_list_tasks', { listId: wishlistId }, 'tok-owner');
    const revealedTask = getRecordArray(revealed.data?.tasks)[0];
    expect(revealedTask.isClaimed).toBe(true);
    expect(revealedTask.claimedByName).toBe('Aunt May');
    expect(revealedTask.claimedByMe).toBe(false);
  });

  it('enforces request payload size limits (413) and per-user rate limiting (429)', async () => {
    const env = makeEnv();

    // Oversized body with Content-Length header
    const oversized = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'ping',
      params: { pad: 'x'.repeat(MCP_MAX_REQUEST_BYTES + 1024) },
    });
    const res413Header = await handleMcpRequest(mcpPost(oversized, { token: 'tok-owner' }), env);
    expect(res413Header.status).toBe(413);

    // Oversized streamed body without Content-Length header
    const bigChunk = new TextEncoder().encode(oversized);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bigChunk);
        controller.close();
      },
    });
    const streamedReq = new Request(MCP_RESOURCE_URL, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-owner',
        'Content-Type': 'application/json',
      },
      body: stream,
    });
    const res413Stream = await handleMcpRequest(streamedReq, env);
    expect(res413Stream.status).toBe(413);

    // Rate limit via Workers Rate Limiting binding
    const denyEnv = makeEnv({
      GUEST_WRITE_LIMITER: {
        limit: vi.fn(async () => ({ success: false })),
      },
    });
    const denied = await handleMcpRequest(
      mcpPost({ jsonrpc: '2.0', id: 1, method: 'ping' }, { token: 'tok-owner' }),
      denyEnv,
    );
    expect(denied.status).toBe(429);
    expect(denied.headers.get('Retry-After')).toBe('60');

    // Fallback in-memory limiter when no binding is present
    const noBindingEnv = makeEnv({ GUEST_WRITE_LIMITER: undefined });
    for (let i = 0; i < MCP_RATE_LIMIT_PER_MINUTE; i++) {
      const ok = await handleMcpRequest(
        mcpPost({ jsonrpc: '2.0', id: i, method: 'ping' }, { token: 'tok-other' }),
        noBindingEnv,
      );
      expect(ok.status).toBe(200);
    }
    const overFallback = await handleMcpRequest(
      mcpPost({ jsonrpc: '2.0', id: 999, method: 'ping' }, { token: 'tok-other' }),
      noBindingEnv,
    );
    expect(overFallback.status).toBe(429);
  });

  it('handles malformed JSON-RPC requests and unknown methods/tools without leaking stack traces', async () => {
    const env = makeEnv();

    const parseErr = await handleMcpRequest(mcpPost('{not json', { token: 'tok-owner' }), env);
    expect(parseErr.status).toBe(400);
    expect((await parseErr.json<{ error: { code: number } }>()).error.code).toBe(-32700);

    const batchErr = await handleMcpRequest(
      mcpPost([{ jsonrpc: '2.0', id: 1, method: 'ping' }], { token: 'tok-owner' }),
      env,
    );
    expect(batchErr.status).toBe(400);
    expect((await batchErr.json<{ error: { code: number } }>()).error.code).toBe(-32600);

    const unknownMethod = await rpcCall(env, 'nonexistent/method', {}, 'tok-owner');
    expect(unknownMethod.json.error?.code).toBe(-32601);

    const unknownTool = await rpcCall(
      env,
      'tools/call',
      { name: 'synx_delete_everything', arguments: {} },
      'tok-owner',
    );
    expect(unknownTool.json.error?.code).toBe(-32602);
  });
});

describe('MCP OAuth audience isolation, scope enforcement, attribution, and per-client rate limiting (#529)', () => {
  const TEST_ISSUER = 'https://auth.mcp-test.invalid';
  let signingKey: CryptoKey;
  let publicJwk: JsonWebKey & { kid: string };
  let db: D1Database;

  function b64url(input: ArrayBuffer | Uint8Array | string): string {
    const bytes =
      typeof input === 'string'
        ? new TextEncoder().encode(input)
        : input instanceof Uint8Array
          ? input
          : new Uint8Array(input);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  async function signJwt(claims: Record<string, unknown>): Promise<string> {
    const header = { alg: 'ES256', kid: 'mcp-kid-1', typ: 'JWT' };
    const payload = {
      mode: 'access',
      type: 'user',
      iss: TEST_ISSUER,
      exp: Math.floor(Date.now() / 1000) + 900,
      properties: { id: OWNER.userId, email: OWNER.email },
      ...claims,
    };
    const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
    const sig = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      signingKey,
      new TextEncoder().encode(signingInput),
    );
    return `${signingInput}.${b64url(sig)}`;
  }

  beforeEach(async () => {
    db = workerEnv.DB;
    resetMcpRateLimitForTests();
    resetJwksCacheForTests();
    vi.restoreAllMocks();

    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
      'sign',
      'verify',
    ]);
    signingKey = pair.privateKey;
    publicJwk = {
      ...(await crypto.subtle.exportKey('jwk', pair.publicKey)),
      kid: 'mcp-kid-1',
      alg: 'ES256',
      use: 'sig',
    };

    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === `${TEST_ISSUER}/.well-known/oauth-authorization-server`) {
        return Response.json({
          issuer: TEST_ISSUER,
          jwks_uri: `${TEST_ISSUER}/.well-known/jwks.json`,
        });
      }
      if (url === `${TEST_ISSUER}/.well-known/jwks.json`) {
        return Response.json({ keys: [publicJwk] });
      }
      return realFetch(input, init);
    });
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await db.exec('DELETE FROM list_activity');
    await db.exec('DELETE FROM todos');
    await db.exec('DELETE FROM lists');
  });

  it('accepts MCP resource-audience JWTs on /mcp while rejecting them on /api/v1/*', async () => {
    const env = makeEnv({ OPENAUTH_ISSUER: TEST_ISSUER });
    const mcpToken = await signJwt({
      aud: MCP_RESOURCE_URL,
      azp: 'cursor-client',
      client_name: 'Cursor',
      scope: 'lists:read tasks:read',
    });
    const firstPartyToken = await signJwt({ aud: 'synx' });
    const foreignToken = await signJwt({ aud: 'illusyn' });
    const mixedAudToken = await signJwt({ aud: [MCP_RESOURCE_URL, 'https://evil.example'] });

    // /mcp accepts MCP resource-audience token
    const mcpOk = await handleMcpRequest(
      mcpPost({ jsonrpc: '2.0', id: 1, method: 'ping' }, { token: mcpToken }),
      env,
    );
    expect(mcpOk.status).toBe(200);

    // /mcp still accepts first-party `aud: "synx"` token for backward compatibility
    const mcpCompat = await handleMcpRequest(
      mcpPost({ jsonrpc: '2.0', id: 2, method: 'ping' }, { token: firstPartyToken }),
      env,
    );
    expect(mcpCompat.status).toBe(200);

    // /mcp rejects foreign and mixed audiences
    const mcpForeign = await handleMcpRequest(
      mcpPost({ jsonrpc: '2.0', id: 3, method: 'ping' }, { token: foreignToken }),
      env,
    );
    expect(mcpForeign.status).toBe(401);

    const mcpMixed = await handleMcpRequest(
      mcpPost({ jsonrpc: '2.0', id: 4, method: 'ping' }, { token: mixedAudToken }),
      env,
    );
    expect(mcpMixed.status).toBe(401);

    // /api/v1/* MUST reject MCP resource-audience token
    const provider = new RouterContextProvider();
    provider.set(cloudflareContext, {
      env: makeWorkerEnv(env),
      ctx: createExecutionContext(),
    });
    const apiWithMcpToken = await handleApiRequest(
      new Request('https://synx.christran.io/api/v1/lists', {
        headers: { Authorization: `Bearer ${mcpToken}` },
      }),
      provider,
    );
    expect(apiWithMcpToken?.status).toBe(401);

    // /api/v1/* still accepts first-party token
    const apiWithFirstParty = await handleApiRequest(
      new Request('https://synx.christran.io/api/v1/lists', {
        headers: { Authorization: `Bearer ${firstPartyToken}` },
      }),
      provider,
    );
    expect(apiWithFirstParty?.status).toBe(200);
  });

  it('enforces per-tool OAuth scopes and preserves backward compatibility when scope is omitted', async () => {
    const env = makeEnv({ OPENAUTH_ISSUER: TEST_ISSUER });
    const readOnlyToken = await signJwt({
      aud: MCP_RESOURCE_URL,
      scope: 'lists:read tasks:read',
    });
    const emptyScopeToken = await signJwt({
      aud: MCP_RESOURCE_URL,
      scope: '',
    });
    const omittedScopeToken = await signJwt({
      aud: MCP_RESOURCE_URL,
    });

    // Read-only token can call synx_list_lists
    const readOk = await rpcCall(
      env,
      'tools/call',
      { name: 'synx_list_lists', arguments: {} },
      readOnlyToken,
    );
    expect(readOk.res.status).toBe(200);
    expect(readOk.json.error).toBeUndefined();

    // Read-only token gets 403 insufficient_scope on write tools
    const writeDenied = await rpcCall(
      env,
      'tools/call',
      { name: 'synx_create_list', arguments: { name: 'Blocked List' } },
      readOnlyToken,
    );
    expect(writeDenied.res.status).toBe(403);
    expect(writeDenied.res.headers.get('WWW-Authenticate')).toBe(
      `Bearer error="insufficient_scope", scope="lists:write", resource_metadata="${MCP_RESOURCE_METADATA_URL}"`,
    );

    const addTaskDenied = await rpcCall(
      env,
      'tools/call',
      { name: 'synx_add_task', arguments: { listId: 'any', text: 'Blocked Task' } },
      readOnlyToken,
    );
    expect(addTaskDenied.res.status).toBe(403);
    expect(addTaskDenied.res.headers.get('WWW-Authenticate')).toContain('scope="tasks:write"');

    // Explicit empty scope denies scoped tools
    const emptyDenied = await rpcCall(
      env,
      'tools/call',
      { name: 'synx_list_lists', arguments: {} },
      emptyScopeToken,
    );
    expect(emptyDenied.res.status).toBe(403);
    expect(emptyDenied.res.headers.get('WWW-Authenticate')).toContain('scope="lists:read"');

    // Omitted scope stays backward-compatible
    const compatWrite = await rpcCall(
      env,
      'tools/call',
      { name: 'synx_create_list', arguments: { name: 'Compat List' } },
      omittedScopeToken,
    );
    expect(compatWrite.res.status).toBe(200);
    expect(compatWrite.json.error).toBeUndefined();
  });

  it('records verified azp/client_name attribution in list_activity and ignores spoofed headers', async () => {
    const syncDo = makeFakeListSyncDO();
    const wait = makeWaitUntil();
    const env = makeEnv({ OPENAUTH_ISSUER: TEST_ISSUER, LIST_SYNC_DO: syncDo.ns });

    const listId = 'attr-list-1';
    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, 'private')",
      )
      .bind(listId, 'Private MCP List', OWNER.userId, Date.now())
      .run();

    const verifiedToken = await signJwt({
      aud: MCP_RESOURCE_URL,
      azp: 'cursor-desktop',
      client_name: 'Cursor\r\nDesktop',
      scope: 'lists:read tasks:read tasks:write',
    });

    const addRes = await handleMcpRequest(
      mcpPost(
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'synx_add_task',
            arguments: { listId, text: 'Buy coffee beans' },
          },
        },
        {
          token: verifiedToken,
          headers: {
            'X-sYnX-Client-Id': 'spoofed-client',
            'User-Agent': 'FakeClient/9.9',
          },
        },
      ),
      env,
      wait.ctx,
    );
    expect(addRes.status).toBe(200);
    await wait.flush();

    expect(syncDo.broadcastList).toHaveBeenCalledWith(
      expect.objectContaining({
        listId,
        actorClientId: 'mcp:cursor-desktop',
      }),
    );

    const activity = await listActivityForOwner(db, listId, OWNER.userId);
    expect(activity.kind).toBe('ok');
    if (activity.kind !== 'ok') return;
    expect(activity.entries).toHaveLength(1);
    expect(activity.entries[0].actorClientId).toBe('mcp:cursor-desktop');
    expect(activity.entries[0].summary).toBe('Buy coffee beans (via MCP: Cursor Desktop)');
    // Private lists continue omitting IP/UA
    expect(activity.entries[0].clientIp).toBeNull();
    expect(activity.entries[0].userAgent).toBeNull();
  });

  it('isolates per-client rate limits while enforcing the user-wide cap', async () => {
    const counts = new Map<string, number>();
    const keyedLimiter: RateLimit = {
      limit: vi.fn(async ({ key }: { key: string }) => {
        const next = (counts.get(key) ?? 0) + 1;
        counts.set(key, next);
        return { success: next <= MCP_RATE_LIMIT_PER_MINUTE };
      }),
    };

    const env = makeEnv({ OPENAUTH_ISSUER: TEST_ISSUER, GUEST_WRITE_LIMITER: keyedLimiter });
    const clientAToken = await signJwt({ aud: MCP_RESOURCE_URL, azp: 'client-a' });
    const clientBToken = await signJwt({ aud: MCP_RESOURCE_URL, azp: 'client-b' });
    const clientCToken = await signJwt({ aud: MCP_RESOURCE_URL, azp: 'client-c' });

    // Exhaust client A (60 allowed, 61st blocked)
    for (let i = 0; i < MCP_RATE_LIMIT_PER_MINUTE; i++) {
      const ok = await handleMcpRequest(
        mcpPost({ jsonrpc: '2.0', id: i, method: 'ping' }, { token: clientAToken }),
        env,
      );
      expect(ok.status).toBe(200);
    }
    const clientABlocked = await handleMcpRequest(
      mcpPost({ jsonrpc: '2.0', id: 999, method: 'ping' }, { token: clientAToken }),
      env,
    );
    expect(clientABlocked.status).toBe(429);
    expect(counts.get(`mcp:${OWNER.userId}:client-a`)).toBe(MCP_RATE_LIMIT_PER_MINUTE + 1);

    // Client B is unaffected by noisy Client A (up to user-wide cap of 120)
    for (let i = 0; i < MCP_USER_RATE_LIMIT_PER_MINUTE - MCP_RATE_LIMIT_PER_MINUTE; i++) {
      const ok = await handleMcpRequest(
        mcpPost({ jsonrpc: '2.0', id: i, method: 'ping' }, { token: clientBToken }),
        env,
      );
      expect(ok.status).toBe(200);
    }

    // Client C is now blocked by the user-wide cap (120 aggregate requests reached)
    const clientCBlocked = await handleMcpRequest(
      mcpPost({ jsonrpc: '2.0', id: 1000, method: 'ping' }, { token: clientCToken }),
      env,
    );
    expect(clientCBlocked.status).toBe(429);
  });
});

describe('MCP 2026-07-28 stateless protocol and schema portability (#613)', () => {
  const db = workerEnv.DB;

  beforeEach(() => {
    resetMcpRateLimitForTests();
    resetJwksCacheForTests();
    vi.spyOn(authServer, 'verifyMcpAccessToken').mockImplementation(async (_req, _env, token) => {
      if (!token) return null;
      return TEST_TOKENS.get(token) ?? null;
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await db.exec('DELETE FROM list_activity');
    await db.exec('DELETE FROM todos');
    await db.exec('DELETE FROM lists');
  });

  it('uses single-type anyOf branches with zero array-type schemas across all MCP tools', () => {
    const arrayTypePaths: string[] = [];
    for (const tool of MCP_TOOL_DEFINITIONS) {
      collectArrayTypePaths(tool.inputSchema, tool.name, arrayTypePaths);
    }
    expect(arrayTypePaths).toEqual([]);

    const byName = new Map(MCP_TOOL_DEFINITIONS.map((tool) => [tool.name, tool]));
    const getProp = (toolName: string, propName: string): unknown => {
      const properties = byName.get(toolName)?.inputSchema.properties;
      return readRecordField(properties, propName);
    };

    const createListCategory = getProp('synx_create_list', 'category');
    expect(readRecordField(createListCategory, 'description')).toBeTruthy();
    expect(readRecordField(createListCategory, 'anyOf')).toEqual([
      { type: 'string', maxLength: MAX_CATEGORY_LENGTH },
      { type: 'null' },
    ]);

    const expectedMaxLengths: Record<string, number> = {
      notes: MAX_WISHLIST_NOTES_LENGTH,
      itemUrl: MAX_WISHLIST_URL_LENGTH,
      itemPrice: MAX_WISHLIST_PRICE_LENGTH,
    };

    for (const toolName of ['synx_add_task', 'synx_update_task']) {
      const dueDate = getProp(toolName, 'dueDate');
      expect(readRecordField(dueDate, 'description')).toBeTruthy();
      expect(readRecordField(dueDate, 'anyOf')).toEqual([
        { type: 'string' },
        { type: 'number' },
        { type: 'null' },
      ]);
      for (const [field, maxLength] of Object.entries(expectedMaxLengths)) {
        const prop = getProp(toolName, field);
        expect(readRecordField(prop, 'description')).toBeTruthy();
        expect(readRecordField(prop, 'anyOf')).toEqual([
          { type: 'string', maxLength },
          { type: 'null' },
        ]);
      }
      const durationMinutes = getProp(toolName, 'durationMinutes');
      expect(readRecordField(durationMinutes, 'description')).toBeTruthy();
      expect(readRecordField(durationMinutes, 'anyOf')).toEqual([
        { type: 'integer', minimum: 1, maximum: 720 },
        { type: 'null' },
      ]);
    }
  });

  it('advertises 2026-07-28 and 2025-11-25 in discovery metadata and CORS headers', async () => {
    const env = makeEnv();
    expect(MCP_LATEST_PROTOCOL_VERSION).toBe('2026-07-28');
    expect(MCP_SUPPORTED_PROTOCOL_VERSIONS).toEqual([
      '2026-07-28',
      '2025-11-25',
      '2025-06-18',
      '2025-03-26',
      '2024-11-05',
    ]);

    const card = await handleMcpServerCard(new Request(MCP_SERVER_CARD_URL), env).json<{
      protocolVersion: string;
      supportedProtocolVersions: string[];
    }>();
    expect(card.protocolVersion).toBe('2026-07-28');
    expect(card.supportedProtocolVersions).toEqual([...MCP_SUPPORTED_PROTOCOL_VERSIONS]);

    const manifest = await handleMcpManifest(new Request(MCP_MANIFEST_URL), env).json<{
      protocolVersion: string;
      supportedProtocolVersions: string[];
    }>();
    expect(manifest.protocolVersion).toBe('2026-07-28');
    expect(manifest.supportedProtocolVersions).toEqual([...MCP_SUPPORTED_PROTOCOL_VERSIONS]);

    const opt = await handleMcpRequest(new Request(MCP_RESOURCE_URL, { method: 'OPTIONS' }), env);
    expect(opt.status).toBe(204);
    const allowHeaders = opt.headers.get('Access-Control-Allow-Headers') ?? '';
    expect(allowHeaders).toContain('Mcp-Protocol-Version');
    expect(allowHeaders).toContain('Mcp-Method');
    expect(allowHeaders).toContain('Mcp-Name');
  });

  it('handles server/discover with exact 2026-07-28 DiscoverResult shape and cache hints', async () => {
    const env = makeEnv();
    const res = await handleMcpRequest(
      mcpPost(
        {
          jsonrpc: '2.0',
          id: 'discover-1',
          method: 'server/discover',
          params: {
            _meta: {
              [MCP_META_PROTOCOL_VERSION_KEY]: MCP_STATELESS_PROTOCOL_VERSION,
              [MCP_META_CLIENT_INFO_KEY]: { name: 'mcp-inspector', version: '2.13.0' },
              [MCP_META_CLIENT_CAPABILITIES_KEY]: {},
            },
          },
        },
        {
          token: 'tok-owner',
          headers: {
            'Mcp-Protocol-Version': MCP_STATELESS_PROTOCOL_VERSION,
            'Mcp-Method': 'server/discover',
          },
        },
      ),
      env,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('Mcp-Protocol-Version')).toBe(MCP_STATELESS_PROTOCOL_VERSION);
    const json = await res.json<{
      jsonrpc: string;
      id: string;
      result: Record<string, unknown>;
    }>();
    expect(json.id).toBe('discover-1');
    expect(json.result).toEqual({
      resultType: 'complete',
      supportedVersions: [...MCP_SUPPORTED_PROTOCOL_VERSIONS],
      capabilities: { tools: { listChanged: false } },
      instructions: expect.any(String),
      ttlMs: MCP_DISCOVER_CACHE_TTL_MS,
      cacheScope: 'public',
      _meta: {
        [MCP_META_SERVER_INFO_KEY]: MCP_SERVER_INFO,
      },
    });
  });

  it('handles stateless 2026-07-28 tools/list with _meta, resultType, and cache hints', async () => {
    const env = makeEnv();
    const listRes = await handleMcpRequest(
      mcpPost(
        {
          jsonrpc: '2.0',
          id: 'list-1',
          method: 'tools/list',
          params: {
            _meta: {
              [MCP_META_PROTOCOL_VERSION_KEY]: MCP_STATELESS_PROTOCOL_VERSION,
              [MCP_META_CLIENT_INFO_KEY]: { name: 'mcp-inspector', version: '2.13.0' },
              [MCP_META_CLIENT_CAPABILITIES_KEY]: {},
            },
          },
        },
        {
          token: 'tok-owner',
          headers: {
            'Mcp-Protocol-Version': MCP_STATELESS_PROTOCOL_VERSION,
            'Mcp-Method': 'tools/list',
          },
        },
      ),
      env,
    );
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get('Mcp-Protocol-Version')).toBe(MCP_STATELESS_PROTOCOL_VERSION);
    const listJson = await listRes.json<{ result: Record<string, unknown> }>();
    expect(listJson.result).toMatchObject({
      resultType: 'complete',
      ttlMs: MCP_TOOLS_LIST_CACHE_TTL_MS,
      cacheScope: 'public',
      _meta: { [MCP_META_SERVER_INFO_KEY]: MCP_SERVER_INFO },
    });
    expect(Array.isArray(listJson.result.tools)).toBe(true);
    expect(Array.isArray(listJson.result.tools) ? listJson.result.tools.length : 0).toBe(8);
  });

  it('handles stateless 2026-07-28 tools/call with _meta and Mcp-Name header', async () => {
    const env = makeEnv();
    const callRes = await handleMcpRequest(
      mcpPost(
        {
          jsonrpc: '2.0',
          id: 'call-1',
          method: 'tools/call',
          params: {
            name: 'synx_create_list',
            arguments: { name: 'Stateless List', category: null },
            _meta: {
              [MCP_META_PROTOCOL_VERSION_KEY]: MCP_STATELESS_PROTOCOL_VERSION,
              [MCP_META_CLIENT_INFO_KEY]: { name: 'mcp-inspector', version: '2.13.0' },
            },
          },
        },
        {
          token: 'tok-owner',
          headers: {
            'Mcp-Protocol-Version': MCP_STATELESS_PROTOCOL_VERSION,
            'Mcp-Method': 'tools/call',
            'Mcp-Name': 'synx_create_list',
          },
        },
      ),
      env,
    );
    expect(callRes.status).toBe(200);
    expect(callRes.headers.get('Mcp-Protocol-Version')).toBe(MCP_STATELESS_PROTOCOL_VERSION);
    const callJson = await callRes.json<{ result: Record<string, unknown> }>();
    expect(callJson.result).toMatchObject({
      resultType: 'complete',
      _meta: { [MCP_META_SERVER_INFO_KEY]: MCP_SERVER_INFO },
      structuredContent: {
        list: expect.objectContaining({ name: 'Stateless List', category: null }),
      },
    });
  });

  it('supports 2026-07-28 requests identified solely by _meta or MCP-Protocol-Version header', async () => {
    const env = makeEnv();

    // Identified by _meta only (no Mcp-Protocol-Version header)
    const metaOnly = await handleMcpRequest(
      mcpPost(
        {
          jsonrpc: '2.0',
          id: 'meta-only',
          method: 'tools/list',
          params: {
            _meta: { [MCP_META_PROTOCOL_VERSION_KEY]: MCP_STATELESS_PROTOCOL_VERSION },
          },
        },
        {
          token: 'tok-owner',
          headers: { 'Mcp-Method': 'tools/list' },
        },
      ),
      env,
    );
    expect(metaOnly.status).toBe(200);
    const metaOnlyJson = await metaOnly.json<{ result: Record<string, unknown> }>();
    expect(metaOnlyJson.result.resultType).toBe('complete');

    // Identified by header only (no _meta)
    const headerOnly = await handleMcpRequest(
      mcpPost(
        { jsonrpc: '2.0', id: 'header-only', method: 'tools/list' },
        {
          token: 'tok-owner',
          headers: {
            'Mcp-Protocol-Version': MCP_STATELESS_PROTOCOL_VERSION,
            'Mcp-Method': 'tools/list',
          },
        },
      ),
      env,
    );
    expect(headerOnly.status).toBe(200);
    const headerOnlyJson = await headerOnly.json<{ result: Record<string, unknown> }>();
    expect(headerOnlyJson.result.resultType).toBe('complete');
  });

  const HEADER_MISMATCH_CASES: Array<{
    name: string;
    body: Record<string, unknown>;
    headers: Record<string, string>;
  }> = [
    {
      name: 'missing Mcp-Method on tools/list',
      body: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      headers: { 'Mcp-Protocol-Version': MCP_STATELESS_PROTOCOL_VERSION },
    },
    {
      name: 'mismatched Mcp-Method on tools/list',
      body: { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      headers: {
        'Mcp-Protocol-Version': MCP_STATELESS_PROTOCOL_VERSION,
        'Mcp-Method': 'server/discover',
      },
    },
    {
      name: 'missing Mcp-Name on tools/call',
      body: {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'synx_list_lists', arguments: {} },
      },
      headers: {
        'Mcp-Protocol-Version': MCP_STATELESS_PROTOCOL_VERSION,
        'Mcp-Method': 'tools/call',
      },
    },
    {
      name: 'mismatched Mcp-Name on tools/call',
      body: {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'synx_list_lists', arguments: {} },
      },
      headers: {
        'Mcp-Protocol-Version': MCP_STATELESS_PROTOCOL_VERSION,
        'Mcp-Method': 'tools/call',
        'Mcp-Name': 'synx_add_task',
      },
    },
    {
      name: 'mismatched Mcp-Protocol-Version header vs _meta',
      body: {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/list',
        params: {
          _meta: { [MCP_META_PROTOCOL_VERSION_KEY]: MCP_STATELESS_PROTOCOL_VERSION },
        },
      },
      headers: {
        'Mcp-Protocol-Version': '2025-06-18',
        'Mcp-Method': 'tools/list',
      },
    },
  ];

  it.each(HEADER_MISMATCH_CASES)('rejects $name with -32020', async (tc) => {
    const env = makeEnv();
    const res = await handleMcpRequest(
      mcpPost(tc.body, { token: 'tok-owner', headers: tc.headers }),
      env,
    );
    expect(res.status, tc.name).toBe(400);
    const json = await res.json<{ error: { code: number; message: string } }>();
    expect(json.error.code, tc.name).toBe(MCP_HEADER_MISMATCH_ERROR_CODE);
  });

  it('returns UnsupportedProtocolVersionError (-32022) for unsupported modern-era versions', async () => {
    const env = makeEnv();
    const res = await handleMcpRequest(
      mcpPost(
        {
          jsonrpc: '2.0',
          id: 'bad-ver',
          method: 'server/discover',
          params: {
            _meta: { [MCP_META_PROTOCOL_VERSION_KEY]: '1999-01-01' },
          },
        },
        {
          token: 'tok-owner',
          headers: {
            'Mcp-Protocol-Version': '1999-01-01',
            'Mcp-Method': 'server/discover',
          },
        },
      ),
      env,
    );

    expect(res.status).toBe(400);
    const json = await res.json<{
      id: string;
      error: {
        code: number;
        message: string;
        data: { supported: string[]; requested: string };
      };
    }>();
    expect(json.id).toBe('bad-ver');
    expect(json.error).toEqual({
      code: MCP_UNSUPPORTED_PROTOCOL_VERSION_ERROR_CODE,
      message: 'Unsupported protocol version',
      data: {
        supported: [...MCP_SUPPORTED_PROTOCOL_VERSIONS],
        requested: '1999-01-01',
      },
    });
  });

  it('preserves legacy initialize, ping, and tools/list responses for 2025-11-25 and older versions', async () => {
    const env = makeEnv();
    for (const version of ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']) {
      const init = await rpcCall(env, 'initialize', { protocolVersion: version }, 'tok-owner');
      expect(init.res.status).toBe(200);
      expect(init.res.headers.get('Mcp-Protocol-Version')).toBe(version);
      expect(init.json.result?.protocolVersion).toBe(version);
      expect(init.json.result?.serverInfo).toEqual(MCP_SERVER_INFO);
      expect(init.json.result?.resultType).toBeUndefined();
      expect(readRecordField(init.json.result, '_meta')).toBeUndefined();

      const listRes = await handleMcpRequest(
        mcpPost(
          { jsonrpc: '2.0', id: 2, method: 'tools/list' },
          { token: 'tok-owner', headers: { 'Mcp-Protocol-Version': version } },
        ),
        env,
      );
      expect(listRes.status).toBe(200);
      const listJson = await listRes.json<{ result: Record<string, unknown> }>();
      expect(listJson.result.resultType).toBeUndefined();
      expect(listJson.result.ttlMs).toBeUndefined();
      expect(readRecordField(listJson.result, '_meta')).toBeUndefined();
    }
  });

  it.each([
    { label: 'unknown version 2025-09-01', params: { protocolVersion: '2025-09-01' } },
    { label: 'omitted protocolVersion', params: {} },
    { label: 'stateless version 2026-07-28', params: { protocolVersion: '2026-07-28' } },
  ])('falls back legacy initialize to 2025-11-25 for $label', async ({ params }) => {
    const env = makeEnv();
    expect(MCP_HANDSHAKE_PROTOCOL_VERSIONS).toEqual([
      '2025-11-25',
      '2025-06-18',
      '2025-03-26',
      '2024-11-05',
    ]);
    expect(MCP_LATEST_HANDSHAKE_PROTOCOL_VERSION).toBe('2025-11-25');

    const init = await rpcCall(env, 'initialize', params, 'tok-owner');
    expect(init.res.status).toBe(200);
    expect(init.res.headers.get('Mcp-Protocol-Version')).toBe('2025-11-25');
    expect(init.json.result?.protocolVersion).toBe('2025-11-25');

    const listRes = await handleMcpRequest(
      mcpPost(
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        { token: 'tok-owner', headers: { 'Mcp-Protocol-Version': '2025-11-25' } },
      ),
      env,
    );
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json<{ result: Record<string, unknown> }>();
    expect(listJson.result.resultType).toBeUndefined();
  });

  it.each(['1999-01-01', '2027-01-01'])(
    'rejects unsupported Mcp-Protocol-Version header %s on legacy requests without _meta',
    async (badVersion) => {
      const env = makeEnv();
      const res = await handleMcpRequest(
        mcpPost(
          { jsonrpc: '2.0', id: 'legacy-bad', method: 'tools/list' },
          { token: 'tok-owner', headers: { 'Mcp-Protocol-Version': badVersion } },
        ),
        env,
      );
      expect(res.status).toBe(400);
      const json = await res.json<{
        id: string;
        error: { code: number; message: string; data: { supported: string[]; requested: string } };
      }>();
      expect(json.error).toEqual({
        code: MCP_UNSUPPORTED_PROTOCOL_VERSION_ERROR_CODE,
        message: 'Unsupported protocol version',
        data: {
          supported: [...MCP_SUPPORTED_PROTOCOL_VERSIONS],
          requested: badVersion,
        },
      });
    },
  );

  it('continues accepting legacy tools/list requests when Mcp-Protocol-Version is omitted', async () => {
    const env = makeEnv();
    const res = await handleMcpRequest(
      mcpPost(
        { jsonrpc: '2.0', id: 'legacy-no-hdr', method: 'tools/list' },
        { token: 'tok-owner' },
      ),
      env,
    );
    expect(res.status).toBe(200);
    const json = await res.json<{ result: Record<string, unknown> }>();
    expect(Array.isArray(json.result.tools)).toBe(true);
    expect(json.result.resultType).toBeUndefined();
  });

  it('keeps MCP_SERVER_VERSION valid SemVer, synced with docs/mcp-changelog.md, and consistent across endpoints', async () => {
    expect(MCP_SERVER_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(MCP_SERVER_INFO.version).toBe(MCP_SERVER_VERSION);

    const latestHeading = mcpChangelogRaw.match(/^## v(\d+\.\d+\.\d+)\b/m);
    expect(latestHeading?.[1]).toBe(MCP_SERVER_VERSION);

    const env = makeEnv();
    const init = await rpcCall(env, 'initialize', { protocolVersion: '2025-06-18' }, 'tok-owner');
    expect(readRecordField(init.json.result?.serverInfo, 'version')).toBe(MCP_SERVER_VERSION);

    const discover = await handleMcpRequest(
      mcpPost(
        { jsonrpc: '2.0', id: 'discover-ver', method: 'server/discover' },
        {
          token: 'tok-owner',
          headers: {
            'Mcp-Protocol-Version': MCP_STATELESS_PROTOCOL_VERSION,
            'Mcp-Method': 'server/discover',
          },
        },
      ),
      env,
    );
    const discoverJson = await discover.json<{ result?: unknown }>();
    const discoverMeta = readRecordField(discoverJson.result, '_meta');
    expect(
      readRecordField(readRecordField(discoverMeta, MCP_META_SERVER_INFO_KEY), 'version'),
    ).toBe(MCP_SERVER_VERSION);

    const card = await handleMcpServerCard(new Request(MCP_SERVER_CARD_URL), env).json<{
      serverInfo?: unknown;
    }>();
    expect(readRecordField(card.serverInfo, 'version')).toBe(MCP_SERVER_VERSION);

    const manifest = await handleMcpManifest(new Request(MCP_MANIFEST_URL), env).json<{
      version?: string;
      servers?: Array<{ version?: string }>;
    }>();
    expect(manifest.version).toBe(MCP_SERVER_VERSION);
    expect(manifest.servers?.[0]?.version).toBe(MCP_SERVER_VERSION);
  });
});
