import { beforeAll, describe, expect, it } from 'vitest';
import { RouterContextProvider } from 'react-router';
import { createExecutionContext, env as workerEnv } from 'cloudflare:test';
import { API_ENDPOINTS, type ApiEndpoint, type HttpMethod } from '../shared/api-endpoints';
import { handleApiRequest } from '../backend/api/router';
import { cloudflareContext } from '../backend/services/context.server';

const HTTP_METHODS: ReadonlySet<string> = new Set<HttpMethod>([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
]);

function isApiEndpoint(value: unknown): value is ApiEndpoint {
  return (
    typeof value === 'object' &&
    value !== null &&
    'method' in value &&
    'path' in value &&
    typeof value.method === 'string' &&
    HTTP_METHODS.has(value.method) &&
    typeof value.path === 'string'
  );
}

function createProvider(): RouterContextProvider {
  const provider = new RouterContextProvider();
  const testEnv = {
    ...workerEnv,
    ALLOW_DEV_TEST_AUTH: 'true',
  };
  provider.set(cloudflareContext, {
    env: testEnv,
    ctx: createExecutionContext(),
  });
  return provider;
}

/**
 * Collects every endpoint builder in `API_ENDPOINTS` so adding a new endpoint
 * automatically includes it in the router contract suite.
 */
function invokeEndpointBuilder(name: string, fn: unknown, sampleId: string): ApiEndpoint {
  if (typeof fn !== 'function') {
    throw new Error(`Endpoint ${name} is not a function`);
  }
  const result: unknown = Reflect.apply(fn, undefined, [sampleId]);
  if (!isApiEndpoint(result)) {
    throw new Error(`Endpoint ${name} did not return an ApiEndpoint`);
  }
  return result;
}

function collectAllEndpoints(): Array<{ name: string; endpoint: ApiEndpoint }> {
  const sampleId = 'sample-id';
  const entries: Array<{ name: string; endpoint: ApiEndpoint }> = [];

  for (const [groupName, group] of Object.entries(API_ENDPOINTS)) {
    for (const [fnName, fn] of Object.entries(
      group as Record<string, (...args: never[]) => ApiEndpoint>,
    )) {
      const name = `${groupName}.${fnName}`;
      if (name === 'todos.completions') {
        entries.push({ name, endpoint: API_ENDPOINTS.todos.completions(sampleId, 20) });
      } else if (name === 'stats.time') {
        entries.push({ name, endpoint: API_ENDPOINTS.stats.time('range=7d') });
      } else if (name === 'lists.listAll') {
        entries.push({ name, endpoint: API_ENDPOINTS.lists.listAll() });
        entries.push({
          name: `${name}(archivedOnly)`,
          endpoint: API_ENDPOINTS.lists.listAll({ archivedOnly: true }),
        });
      } else if (name === 'lists.activity') {
        entries.push({ name, endpoint: API_ENDPOINTS.lists.activity(sampleId, 'limit=20') });
      } else {
        entries.push({ name, endpoint: invokeEndpointBuilder(name, fn, sampleId) });
      }
    }
  }

  return entries;
}

describe('API_ENDPOINTS backend router contract (#437)', () => {
  beforeAll(async () => {
    // Seed a private list so list-scoped endpoints return 401/403 rather than 404 Not Found.
    await workerEnv.DB.prepare(
      `INSERT OR IGNORE INTO lists (id, name, owner_id, share_mode, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
      .bind('sample-id', 'Sample List', 'contract-owner', 'private', Date.now())
      .run();
    await workerEnv.DB.prepare(
      `INSERT OR IGNORE INTO todos (id, list_id, text, completed, created_at)
       VALUES (?, ?, ?, 0, ?)`,
    )
      .bind('sample-id', 'sample-id', 'Sample Item', Date.now())
      .run();
  });

  const endpoints = collectAllEndpoints();

  it('covers all API_ENDPOINTS entries', () => {
    expect(endpoints.length).toBeGreaterThan(25);
  });

  it.each(endpoints)(
    '$name ($endpoint.method $endpoint.path) is matched by backend/api/router.ts without 404, 405, or 5xx',
    async ({ endpoint }) => {
      const request = new Request(`http://127.0.0.1${endpoint.path}`, {
        method: endpoint.method,
      });
      const response = await handleApiRequest(request, createProvider());

      expect(response).not.toBeNull();
      expect(response!.status).not.toBe(404);
      expect(response!.status).not.toBe(405);
      expect(response!.status).toBeLessThan(500);
    },
  );
});
