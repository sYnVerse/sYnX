import { beforeEach, describe, expect, it, vi } from 'vitest';
import { env as workerEnv } from 'cloudflare:test';

const mockState = vi.hoisted(() => {
  const spans: Array<{
    options: { op?: string; name?: string; attributes?: Record<string, unknown> };
    setStatus: ReturnType<typeof vi.fn>;
  }> = [];
  const capturedExceptions: Array<{ err: unknown; hint?: unknown }> = [];
  const setUserCalls: Array<unknown> = [];
  return {
    spans,
    capturedExceptions,
    setUserCalls,
    reset() {
      spans.length = 0;
      capturedExceptions.length = 0;
      setUserCalls.length = 0;
    },
  };
});

vi.mock('@sentry/cloudflare', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@sentry/cloudflare')>();
  return {
    ...actual,
    startSpan: (
      options: { op?: string; name?: string; attributes?: Record<string, unknown> },
      callback: (span: { setStatus: (status: unknown) => void }) => unknown,
    ) => {
      const setStatus = vi.fn();
      mockState.spans.push({ options, setStatus });
      return callback({ setStatus });
    },
    captureException: (err: unknown, hint?: unknown) => {
      mockState.capturedExceptions.push({ err, hint });
      return 'event-id';
    },
    setUser: (user: unknown) => {
      mockState.setUserCalls.push(user);
    },
  };
});

import * as authServer from '../backend/services/auth.server';
import * as mcpTools from '../backend/services/mcp-tools.server';
import {
  MCP_RESOURCE_URL,
  handleMcpRequest,
  resetMcpRateLimitForTests,
  type McpEnv,
} from '../backend/services/mcp-server.server';
import {
  buildMcpSpanAttributes,
  buildMcpSpanName,
  isTrackedMcpMethod,
  runWithMcpSpan,
  sanitizeMcpProtocolVersion,
} from '../backend/services/mcp-sentry.server';
import { createTracesSampler } from '../backend/instrument.server';

const SECRET_BEARER = 'super-secret-bearer-token-value';
const SECRET_TASK_TITLE = 'Buy surprise anniversary ring';
const SECRET_LIST_NAME = 'Secret Wishlist 2026';
const SECRET_WISHLIST_ITEM = 'Espresso machine SKU-998877';
const VERIFIED_CLIENT_ID = 'claude-desktop';

function makeEnv(): McpEnv {
  return {
    DB: workerEnv.DB,
    GUEST_WRITE_LIMITER: {
      limit: async () => ({ success: true }),
    },
  };
}

function makeMcpRequest(options: { body: unknown; headers?: Record<string, string> }): Request {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('Authorization', `Bearer ${SECRET_BEARER}`);
  return new Request(MCP_RESOURCE_URL, {
    method: 'POST',
    headers,
    body: JSON.stringify(options.body),
  });
}

function assertNoSensitiveLeak(value: unknown): void {
  const serialized = JSON.stringify(value) ?? '';
  expect(serialized).not.toContain(SECRET_BEARER);
  expect(serialized).not.toContain(SECRET_TASK_TITLE);
  expect(serialized).not.toContain(SECRET_LIST_NAME);
  expect(serialized).not.toContain(SECRET_WISHLIST_ITEM);
}

describe('mcp-sentry helpers', () => {
  it('tracks only the supported MCP JSON-RPC methods', () => {
    expect(isTrackedMcpMethod('server/discover')).toBe(true);
    expect(isTrackedMcpMethod('initialize')).toBe(true);
    expect(isTrackedMcpMethod('ping')).toBe(true);
    expect(isTrackedMcpMethod('tools/list')).toBe(true);
    expect(isTrackedMcpMethod('tools/call')).toBe(true);
    expect(isTrackedMcpMethod('unknown/method')).toBe(false);
    expect(isTrackedMcpMethod('Bearer secret')).toBe(false);
  });

  it('formats span names and safe attributes per Sentry MCP conventions', () => {
    expect(buildMcpSpanName('initialize')).toBe('initialize');
    expect(buildMcpSpanName('tools/call', 'synx_list_lists')).toBe('tools/call synx_list_lists');
    expect(buildMcpSpanName('tools/call')).toBe('tools/call');

    expect(
      buildMcpSpanAttributes({
        method: 'tools/call',
        toolName: 'synx_add_task',
        clientId: VERIFIED_CLIENT_ID,
        protocolVersion: '2025-06-18',
      }),
    ).toEqual({
      'mcp.method.name': 'tools/call',
      'mcp.tool.name': 'synx_add_task',
      'mcp.transport': 'http',
      'network.transport': 'tcp',
      'mcp.client.id': VERIFIED_CLIENT_ID,
      'mcp.protocol.version': '2025-06-18',
    });
  });

  it('rejects untrusted protocol versions', () => {
    expect(sanitizeMcpProtocolVersion('2025-06-18')).toBe('2025-06-18');
    expect(sanitizeMcpProtocolVersion(' 2024-11-05 ')).toBe('2024-11-05');
    expect(sanitizeMcpProtocolVersion(`Bearer ${SECRET_BEARER}`)).toBeNull();
    expect(sanitizeMcpProtocolVersion('not-a-version')).toBeNull();
    expect(sanitizeMcpProtocolVersion(null)).toBeNull();
  });

  it('sets span error status and captures exception when wrapped callback throws', async () => {
    mockState.reset();
    const boom = new Error('unexpected boom');

    await expect(
      runWithMcpSpan({
        method: 'tools/list',
        clientId: VERIFIED_CLIENT_ID,
        protocolVersion: '2025-06-18',
        run: async () => {
          throw boom;
        },
      }),
    ).rejects.toThrow('unexpected boom');

    expect(mockState.spans).toHaveLength(1);
    expect(mockState.spans[0].setStatus).toHaveBeenCalledWith({
      code: 2,
      message: 'internal_error',
    });
    expect(mockState.capturedExceptions).toHaveLength(1);
    expect(mockState.capturedExceptions[0].err).toBe(boom);
  });
});

describe('handleMcpRequest Sentry instrumentation', () => {
  beforeEach(() => {
    mockState.reset();
    resetMcpRateLimitForTests();
    vi.restoreAllMocks();
    vi.spyOn(authServer, 'verifyMcpAccessToken').mockResolvedValue({
      userId: 'mcp-sentry-user',
      email: 'owner@synx.test',
      scopes: null,
      clientId: VERIFIED_CLIENT_ID,
      clientName: 'Claude Desktop',
    });
  });

  it.each([
    {
      method: 'initialize',
      version: '2025-06-18',
      body: {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18' },
      },
      headers: undefined as Record<string, string> | undefined,
    },
    {
      method: 'server/discover',
      version: '2026-07-28',
      body: {
        jsonrpc: '2.0',
        id: 'disc-1',
        method: 'server/discover',
        params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } },
      },
      headers: {
        'Mcp-Protocol-Version': '2026-07-28',
        'Mcp-Method': 'server/discover',
      },
    },
  ])(
    'emits mcp.server span for $method with $version',
    async ({ method, version, body, headers }) => {
      const response = await handleMcpRequest(makeMcpRequest({ body, headers }), makeEnv());

      expect(response.status).toBe(200);
      expect(mockState.spans).toHaveLength(1);
      expect(mockState.spans[0].options).toEqual({
        op: 'mcp.server',
        name: method,
        attributes: {
          'mcp.method.name': method,
          'mcp.transport': 'http',
          'network.transport': 'tcp',
          'mcp.client.id': VERIFIED_CLIENT_ID,
          'mcp.protocol.version': version,
        },
      });
      expect(mockState.capturedExceptions).toHaveLength(0);
    },
  );

  it('emits mcp.server spans for ping and tools/list and rejects untrusted header version', async () => {
    await handleMcpRequest(
      makeMcpRequest({
        body: { jsonrpc: '2.0', id: 2, method: 'ping' },
        headers: { 'Mcp-Protocol-Version': '2025-03-26' },
      }),
      makeEnv(),
    );
    await handleMcpRequest(
      makeMcpRequest({
        body: { jsonrpc: '2.0', id: 3, method: 'tools/list' },
      }),
      makeEnv(),
    );
    const rejected = await handleMcpRequest(
      makeMcpRequest({
        body: { jsonrpc: '2.0', id: 4, method: 'tools/list' },
        headers: { 'Mcp-Protocol-Version': `Bearer ${SECRET_BEARER}` },
      }),
      makeEnv(),
    );
    expect(rejected.status).toBe(400);
    const rejectedJson = await rejected.json<{ error: { code: number } }>();
    expect(rejectedJson.error.code).toBe(-32022);

    expect(mockState.spans).toHaveLength(2);
    expect(mockState.spans[0].options).toEqual({
      op: 'mcp.server',
      name: 'ping',
      attributes: {
        'mcp.method.name': 'ping',
        'mcp.transport': 'http',
        'network.transport': 'tcp',
        'mcp.client.id': VERIFIED_CLIENT_ID,
        'mcp.protocol.version': '2025-03-26',
      },
    });
    expect(mockState.spans[1].options).toEqual({
      op: 'mcp.server',
      name: 'tools/list',
      attributes: {
        'mcp.method.name': 'tools/list',
        'mcp.transport': 'http',
        'network.transport': 'tcp',
        'mcp.client.id': VERIFIED_CLIENT_ID,
      },
    });
    assertNoSensitiveLeak(mockState.spans);
  });

  it('emits tools/call span without leaking arguments, outputs, or tokens', async () => {
    vi.spyOn(mcpTools, 'callMcpTool').mockResolvedValue({
      content: [{ type: 'text', text: `${SECRET_LIST_NAME}: ${SECRET_WISHLIST_ITEM}` }],
      structuredContent: {
        title: SECRET_TASK_TITLE,
        listName: SECRET_LIST_NAME,
        item: SECRET_WISHLIST_ITEM,
      },
    });

    const response = await handleMcpRequest(
      makeMcpRequest({
        body: {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'synx_add_task',
            arguments: {
              title: SECRET_TASK_TITLE,
              listName: SECRET_LIST_NAME,
              notes: SECRET_WISHLIST_ITEM,
            },
          },
        },
        headers: { 'Mcp-Protocol-Version': '2025-06-18' },
      }),
      makeEnv(),
    );

    expect(response.status).toBe(200);
    expect(mockState.spans).toHaveLength(1);
    expect(mockState.spans[0].options).toEqual({
      op: 'mcp.server',
      name: 'tools/call synx_add_task',
      attributes: {
        'mcp.method.name': 'tools/call',
        'mcp.tool.name': 'synx_add_task',
        'mcp.transport': 'http',
        'network.transport': 'tcp',
        'mcp.client.id': VERIFIED_CLIENT_ID,
        'mcp.protocol.version': '2025-06-18',
      },
    });
    expect(mockState.spans[0].setStatus).not.toHaveBeenCalled();
    expect(mockState.capturedExceptions).toHaveLength(0);
    assertNoSensitiveLeak(mockState.spans);
  });

  it('marks span error and captures exception on tool failure while preserving JSON-RPC error', async () => {
    const failure = new Error('D1 write failed');
    vi.spyOn(mcpTools, 'callMcpTool').mockRejectedValue(failure);
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await handleMcpRequest(
      makeMcpRequest({
        body: {
          jsonrpc: '2.0',
          id: 'req-err-1',
          method: 'tools/call',
          params: {
            name: 'synx_add_task',
            arguments: { title: SECRET_TASK_TITLE },
          },
        },
      }),
      makeEnv(),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      jsonrpc: '2.0',
      id: 'req-err-1',
      error: { code: -32603, message: 'Internal server error.' },
    });
    expect(mockState.spans).toHaveLength(1);
    expect(mockState.spans[0].setStatus).toHaveBeenCalledWith({
      code: 2,
      message: 'internal_error',
    });
    expect(mockState.capturedExceptions).toHaveLength(1);
    expect(mockState.capturedExceptions[0].err).toBe(failure);
    assertNoSensitiveLeak(mockState.spans);
    assertNoSensitiveLeak(mockState.capturedExceptions);
  });

  it('omits unknown tool names and skips spans for unknown JSON-RPC methods', async () => {
    const unknownToolRes = await handleMcpRequest(
      makeMcpRequest({
        body: {
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: { name: SECRET_TASK_TITLE },
        },
      }),
      makeEnv(),
    );
    expect(await unknownToolRes.json()).toEqual({
      jsonrpc: '2.0',
      id: 5,
      error: { code: -32602, message: 'Invalid params: unknown tool name.' },
    });

    const unknownMethodRes = await handleMcpRequest(
      makeMcpRequest({
        body: { jsonrpc: '2.0', id: 6, method: 'custom/secret_method' },
      }),
      makeEnv(),
    );
    expect(await unknownMethodRes.json()).toEqual({
      jsonrpc: '2.0',
      id: 6,
      error: { code: -32601, message: 'Method not found: custom/secret_method' },
    });

    expect(mockState.spans).toHaveLength(1);
    expect(mockState.spans[0].options.name).toBe('tools/call');
    expect(mockState.spans[0].options.attributes?.['mcp.tool.name']).toBeUndefined();
    expect(mockState.capturedExceptions).toHaveLength(0);
    assertNoSensitiveLeak(mockState.spans);
  });

  it('sets opaque sYnID UUID on Sentry user scope for authenticated MCP requests and clears otherwise (#629)', async () => {
    const validUuid = '550e8400-e29b-41d4-a716-446655440000';
    mockState.reset();
    resetMcpRateLimitForTests();

    // Valid UUID sets { id }
    vi.spyOn(authServer, 'verifyMcpAccessToken').mockResolvedValueOnce({
      userId: validUuid,
      email: 'mcp@example.com',
      scopes: ['mcp:read'],
      clientId: VERIFIED_CLIENT_ID,
      clientName: 'Claude Desktop',
    });
    const okRes = await handleMcpRequest(
      makeMcpRequest({ body: { jsonrpc: '2.0', id: 1, method: 'ping' } }),
      makeEnv(),
    );
    expect(okRes.status).toBe(200);
    expect(mockState.setUserCalls).toEqual([{ id: validUuid }]);

    // Unauthenticated clears user
    mockState.reset();
    const unauthRes = await handleMcpRequest(
      new Request(MCP_RESOURCE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
      }),
      makeEnv(),
    );
    expect(unauthRes.status).toBe(401);
    expect(mockState.setUserCalls).toEqual([null]);

    // OPTIONS preflight clears user
    mockState.reset();
    const optRes = await handleMcpRequest(
      new Request(MCP_RESOURCE_URL, { method: 'OPTIONS' }),
      makeEnv(),
    );
    expect(optRes.status).toBe(204);
    expect(mockState.setUserCalls).toEqual([null]);

    // Non-UUID userId clears user
    mockState.reset();
    vi.spyOn(authServer, 'verifyMcpAccessToken').mockResolvedValueOnce({
      userId: 'non-uuid-mcp-user',
      email: 'mcp@example.com',
      scopes: ['mcp:read'],
      clientId: VERIFIED_CLIENT_ID,
      clientName: 'Claude Desktop',
    });
    const nonUuidRes = await handleMcpRequest(
      makeMcpRequest({ body: { jsonrpc: '2.0', id: 3, method: 'ping' } }),
      makeEnv(),
    );
    expect(nonUuidRes.status).toBe(200);
    expect(mockState.setUserCalls).toEqual([null]);
  });
});

describe('tracesSampler', () => {
  it('samples all routes at 1.0 in development', () => {
    const sampler = createTracesSampler('development');
    expect(sampler({ name: 'GET /api/lists' })).toBe(1.0);
    expect(sampler({ normalizedRequest: { url: 'https://synx.christran.io/mcp' } })).toBe(1.0);
    expect(sampler({ normalizedRequest: { url: 'https://synx.christran.io/' } })).toBe(1.0);
  });

  it('samples /mcp and /mcp/ at 1.0 in production across context shapes', () => {
    const sampler = createTracesSampler('production');
    expect(sampler({ normalizedRequest: { url: 'https://synx.christran.io/mcp' } })).toBe(1.0);
    expect(sampler({ normalizedRequest: { url: 'https://synx.christran.io/mcp/' } })).toBe(1.0);
    expect(sampler({ normalizedRequest: { url: 'https://synx.christran.io/mcp?debug=1' } })).toBe(
      1.0,
    );
    expect(sampler({ attributes: { 'url.path': '/mcp' } })).toBe(1.0);
    expect(sampler({ attributes: { 'http.target': '/mcp/' } })).toBe(1.0);
    expect(sampler({ attributes: { 'url.full': 'https://synx.christran.io/mcp' } })).toBe(1.0);
    expect(sampler({ location: { pathname: '/mcp' } })).toBe(1.0);
    expect(sampler({ name: 'POST /mcp' })).toBe(1.0);
    expect(sampler({ name: 'POST /mcp/' })).toBe(1.0);
  });

  it('samples non-MCP routes at 0.1 in production', () => {
    const sampler = createTracesSampler('production');
    expect(sampler({ normalizedRequest: { url: 'https://synx.christran.io/api/lists' } })).toBe(
      0.1,
    );
    expect(sampler({ normalizedRequest: { url: 'https://synx.christran.io/mcp-admin' } })).toBe(
      0.1,
    );
    expect(sampler({ normalizedRequest: { url: 'https://synx.christran.io/mcp/extra' } })).toBe(
      0.1,
    );
    expect(sampler({ attributes: { 'url.path': '/tasks' } })).toBe(0.1);
    expect(sampler({ name: 'GET /' })).toBe(0.1);
    expect(sampler({})).toBe(0.1);
  });
});
