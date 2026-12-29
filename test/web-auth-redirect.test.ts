import { describe, it, expect, vi } from 'vitest';
import { createExecutionContext, env as workerEnv } from 'cloudflare:test';
import { RouterContextProvider } from 'react-router';
import { cloudflareContext } from '../backend/services/context.server';
import {
  parseSafeRedirectTo,
  serializePkceCookie,
  parsePkceCookie,
  PKCE_COOKIE_NAME,
} from '../backend/services/auth-cookies.server';
import { loader as callbackLoader } from '../web/app/routes/callback';
import { loader as indexLoader, action as indexAction } from '../web/app/routes/_index';
import { opensApp } from './android-app-links.test';

function makeDbProxy(mockDb: { prepare: unknown; batch?: unknown }): D1Database {
  return new Proxy(workerEnv.DB, {
    get(target, prop, receiver) {
      if (prop === 'prepare') return mockDb.prepare;
      if (prop === 'batch' && mockDb.batch !== undefined) return mockDb.batch;
      return Reflect.get(target, prop, receiver);
    },
  });
}

function makeRouteArgs(
  request: Request,
  envOverrides: Partial<Env> & { ALLOW_DEV_TEST_AUTH?: string } = {},
  pattern = '/',
) {
  const provider = new RouterContextProvider();
  provider.set(cloudflareContext, {
    env: { ...workerEnv, ...envOverrides },
    ctx: createExecutionContext(),
  });
  return { request, context: provider, params: {}, url: new URL(request.url), pattern };
}

function makeAuthClientStub(
  exchange: ReturnType<typeof vi.fn>,
): NonNullable<
  Awaited<ReturnType<typeof import('../backend/services/auth.server').getAuthClient>>
> {
  return Object.assign(Object.create(null), { exchange });
}

async function unwrapLoaderData(res: unknown): Promise<Record<string, any>> {
  if (res instanceof Response) {
    if (res.status >= 300 && res.status < 400) {
      throw new Error(`Loader returned redirect ${res.status} to ${res.headers.get('Location')}`);
    }
    const body: unknown = await res.json();
    return body && typeof body === 'object' ? Object.assign({}, body) : {};
  }
  if (res && typeof res === 'object' && 'data' in res && res.data && typeof res.data === 'object') {
    return Object.assign({}, res.data);
  }
  return res && typeof res === 'object' ? Object.assign({}, res) : {};
}

describe('parseSafeRedirectTo', () => {
  it('allows safe relative paths', () => {
    expect(parseSafeRedirectTo('/')).toBe('/');
    expect(parseSafeRedirectTo('/3f2b8c1e-9a4d-4f6b-8e2a-1c5d7e9f0a3b')).toBe(
      '/3f2b8c1e-9a4d-4f6b-8e2a-1c5d7e9f0a3b',
    );
    expect(parseSafeRedirectTo('/list/3f2b8c1e-9a4d-4f6b-8e2a-1c5d7e9f0a3b')).toBe(
      '/list/3f2b8c1e-9a4d-4f6b-8e2a-1c5d7e9f0a3b',
    );
    expect(parseSafeRedirectTo('/tasks?status=completed')).toBe('/tasks?status=completed');
  });

  it('rejects open-redirect attempts and protocol-relative URLs', () => {
    expect(parseSafeRedirectTo('//evil.com')).toBeUndefined();
    expect(parseSafeRedirectTo('///evil.com')).toBeUndefined();
    expect(parseSafeRedirectTo('/\\evil.com')).toBeUndefined();
    expect(parseSafeRedirectTo('\\evil.com')).toBeUndefined();
    expect(parseSafeRedirectTo('https://evil.com')).toBeUndefined();
    expect(parseSafeRedirectTo('javascript:alert(1)')).toBeUndefined();
    expect(parseSafeRedirectTo(null)).toBeUndefined();
    expect(parseSafeRedirectTo('')).toBeUndefined();
  });

  it('rejects auth loops targeting login, logout, or callback', () => {
    expect(parseSafeRedirectTo('/login')).toBeUndefined();
    expect(parseSafeRedirectTo('/logout')).toBeUndefined();
    expect(parseSafeRedirectTo('/callback')).toBeUndefined();
    expect(parseSafeRedirectTo('/mobile/callback')).toBeUndefined();
    expect(parseSafeRedirectTo('/login?foo=bar')).toBeUndefined();
  });
});

describe('OAuth PKCE challenge cookie with redirectTo', () => {
  it('round-trips state, verifier, and safe redirectTo', () => {
    const cookie = serializePkceCookie('https://synx.christran.io/login', {
      state: 'state-123',
      verifier: 'verifier-456',
      redirectTo: '/list/custom-list-id',
    });
    const value = cookie.split(';')[0].slice(`${PKCE_COOKIE_NAME}=`.length);
    const req = new Request('https://synx.christran.io/callback', {
      headers: { Cookie: `${PKCE_COOKIE_NAME}=${value}` },
    });
    const parsed = parsePkceCookie(req);

    expect(parsed).toEqual({
      state: 'state-123',
      verifier: 'verifier-456',
      redirectTo: '/list/custom-list-id',
    });
  });

  it('discards unsafe redirectTo when parsing PKCE cookie', () => {
    const payload = JSON.stringify({
      state: 'state-123',
      verifier: 'verifier-456',
      redirectTo: '//malicious.example.com/steal',
    });
    const req = new Request('https://synx.christran.io/callback', {
      headers: {
        Cookie: `${PKCE_COOKIE_NAME}=${encodeURIComponent(payload)}`,
      },
    });
    const parsed = parsePkceCookie(req);

    expect(parsed?.state).toBe('state-123');
    expect(parsed?.verifier).toBe('verifier-456');
    expect(parsed?.redirectTo).toBeUndefined();
  });
});

describe('app/routes/callback loader behavior (#196)', () => {
  it('rejects when state or code is missing', async () => {
    const req = new Request('https://synx.christran.io/callback');
    const res = await callbackLoader(makeRouteArgs(req, {}, '/callback'));

    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/login');
  });

  it('rejects when PKCE cookie does not match state', async () => {
    const cookie = serializePkceCookie('https://synx.christran.io/login', {
      state: 'state-original',
      verifier: 'verifier-1',
    });
    const value = cookie.split(';')[0].slice(`${PKCE_COOKIE_NAME}=`.length);
    const req = new Request('https://synx.christran.io/callback?code=abc&state=state-tampered', {
      headers: { Cookie: `${PKCE_COOKIE_NAME}=${value}` },
    });
    const res = await callbackLoader(makeRouteArgs(req, {}, '/callback'));

    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/login');
  });

  it('completes sign-in and returns HTTP 302 redirect to / without landing screen', async () => {
    const authModule = await import('../backend/services/auth.server');
    const providerModule = await import('../backend/services/provider-profile.server');

    vi.spyOn(authModule, 'getAuthClient').mockReturnValue(
      makeAuthClientStub(
        vi.fn().mockResolvedValue({
          tokens: { access: 'access-token-123', refresh: 'refresh-token-456' },
        }),
      ),
    );
    vi.spyOn(authModule, 'verifyAccessToken').mockResolvedValue({
      userId: 'user-123',
      email: 'user@example.com',
    });
    vi.spyOn(providerModule, 'syncProviderProfile').mockResolvedValue();

    const cookie = serializePkceCookie('https://synx.christran.io/login', {
      state: 'state-ok',
      verifier: 'verifier-ok',
      // No specific redirectTo
    });
    const value = cookie.split(';')[0].slice(`${PKCE_COOKIE_NAME}=`.length);

    const req = new Request('https://synx.christran.io/callback?code=auth-code&state=state-ok', {
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        Cookie: `${PKCE_COOKIE_NAME}=${value}`,
      },
    });

    const res = await callbackLoader(makeRouteArgs(req, {}, '/callback'));

    // Standard HTTP 302 redirect directly to /
    expect(res.status).toBe(302);
    const location = res.headers.get('Location');
    expect(location).toBe('/');

    // Contract test: destination must NOT open the mobile app
    const targetPath = new URL(location!, 'https://synx.christran.io').pathname;
    expect(opensApp(targetPath)).toBe(false);

    // Session and refresh cookies are set
    const setCookieHeaders = res.headers.getSetCookie?.() || [];
    expect(setCookieHeaders.some((c) => c.includes('synx_auth_session'))).toBe(true);
    expect(setCookieHeaders.some((c) => c.includes('synx_refresh_session'))).toBe(true);
    expect(setCookieHeaders.some((c) => c.includes(`${PKCE_COOKIE_NAME}=;`))).toBe(true);
  });

  it('passes safe redirectTo as query param on / redirect', async () => {
    const authModule = await import('../backend/services/auth.server');
    const providerModule = await import('../backend/services/provider-profile.server');

    vi.spyOn(authModule, 'getAuthClient').mockReturnValue(
      makeAuthClientStub(
        vi.fn().mockResolvedValue({
          tokens: { access: 'access-token-123', refresh: 'refresh-token-456' },
        }),
      ),
    );
    vi.spyOn(authModule, 'verifyAccessToken').mockResolvedValue({
      userId: 'user-123',
      email: 'user@example.com',
    });
    vi.spyOn(providerModule, 'syncProviderProfile').mockResolvedValue();

    const targetListId = '3f2b8c1e-9a4d-4f6b-8e2a-1c5d7e9f0a3b';
    const cookie = serializePkceCookie('https://synx.christran.io/login', {
      state: 'state-ok-2',
      verifier: 'verifier-ok-2',
      redirectTo: `/list/${targetListId}`,
    });
    const value = cookie.split(';')[0].slice(`${PKCE_COOKIE_NAME}=`.length);

    const req = new Request('https://synx.christran.io/callback?code=auth-code&state=state-ok-2', {
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        Cookie: `${PKCE_COOKIE_NAME}=${value}`,
      },
    });

    const res = await callbackLoader(makeRouteArgs(req, {}, '/callback'));

    expect(res.status).toBe(302);
    const location = res.headers.get('Location');
    expect(location).toBe(`/?redirectTo=${encodeURIComponent(`/list/${targetListId}`)}`);

    // Contract test: destination pathname (/) must NOT open the mobile app
    const targetPath = new URL(location!, 'https://synx.christran.io').pathname;
    expect(opensApp(targetPath)).toBe(false);
  });
});

describe('app/routes/_index loader behavior (#196)', () => {
  it('renders list data directly on / for logged-in users without issuing HTTP 302 redirect', async () => {
    const firstListId = '3f2b8c1e-9a4d-4f6b-8e2a-1c5d7e9f0a3b';
    const mockDb = {
      prepare: vi.fn((sql: string) => {
        if (
          sql.includes('SELECT id FROM lists WHERE owner_id = ?') ||
          (sql.includes('FROM lists l') && sql.includes('list_archives'))
        ) {
          return {
            bind: vi.fn().mockReturnValue({
              first: vi.fn().mockResolvedValue({ id: firstListId }),
            }),
          };
        }
        if (sql.includes('SELECT * FROM lists WHERE owner_id = ?')) {
          return {
            bind: vi.fn().mockReturnValue({
              all: vi.fn().mockResolvedValue({
                results: [
                  {
                    id: firstListId,
                    name: 'My Tasks',
                    owner_id: 'user-1',
                    created_at: 1000,
                  },
                ],
              }),
            }),
          };
        }
        if (sql.includes('SELECT * FROM todos WHERE list_id = ?')) {
          return {
            bind: vi.fn().mockReturnValue({
              all: vi.fn().mockResolvedValue({ results: [] }),
            }),
          };
        }
        return {
          bind: vi.fn().mockReturnValue({
            first: vi.fn().mockResolvedValue(null),
            all: vi.fn().mockResolvedValue({ results: [] }),
            run: vi.fn().mockResolvedValue({ success: true }),
          }),
        };
      }),
    };

    const req = new Request('http://localhost/', {
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        Cookie: 'synx_auth_session=e2e_test_session:user-1:user@example.com',
      },
    });

    const res = await indexLoader(
      makeRouteArgs(req, { DB: makeDbProxy(mockDb), ALLOW_DEV_TEST_AUTH: 'true' }),
    );

    // Must NOT return an HTTP 302 redirect
    expect(res instanceof Response ? res.status : 200).not.toBe(302);
    expect(res instanceof Response ? res.headers.get('Location') : null).toBeNull();
    const data = await unwrapLoaderData(res);
    expect(data).toBeDefined();
    expect(data.isLoggedIn).toBe(true);
    expect(data.activeListId).toBe(firstListId);
    expect(data.lists).toHaveLength(1);
    expect(data.lists[0].id).toBe(firstListId);
  });

  it('contract test: _index never redirects to a path claimed by Android App Links', async () => {
    const firstListId = '3f2b8c1e-9a4d-4f6b-8e2a-1c5d7e9f0a3b';
    const mockDb = {
      prepare: vi.fn((sql: string) => {
        if (
          sql.includes('SELECT id FROM lists WHERE owner_id = ?') ||
          (sql.includes('FROM lists l') && sql.includes('list_archives'))
        ) {
          return {
            bind: vi.fn().mockReturnValue({
              first: vi.fn().mockResolvedValue({ id: firstListId }),
            }),
          };
        }
        if (sql.includes('SELECT * FROM lists WHERE owner_id = ?')) {
          return {
            bind: vi.fn().mockReturnValue({
              all: vi.fn().mockResolvedValue({
                results: [
                  {
                    id: firstListId,
                    name: 'My Tasks',
                    owner_id: 'user-1',
                    created_at: 1000,
                  },
                ],
              }),
            }),
          };
        }
        if (sql.includes('SELECT * FROM todos WHERE list_id = ?')) {
          return {
            bind: vi.fn().mockReturnValue({
              all: vi.fn().mockResolvedValue({ results: [] }),
            }),
          };
        }
        return {
          bind: vi.fn().mockReturnValue({
            first: vi
              .fn()
              .mockResolvedValue({ id: firstListId, owner_id: 'user-1', share_mode: 'private' }),
            all: vi.fn().mockResolvedValue({ results: [] }),
            run: vi.fn().mockResolvedValue({ success: true }),
          }),
        };
      }),
    };

    const req = new Request('http://localhost/', {
      headers: {
        Cookie: 'synx_auth_session=e2e_test_session:user-1:user@example.com',
      },
    });

    const res = await indexLoader(
      makeRouteArgs(req, { DB: makeDbProxy(mockDb), ALLOW_DEV_TEST_AUTH: 'true' }),
    );

    const redirectLoc = res instanceof Response ? res.headers.get('Location') : null;
    expect(redirectLoc ? opensApp(new URL(redirectLoc, 'http://localhost').pathname) : false).toBe(
      false,
    );
    const data = await unwrapLoaderData(res);
    expect(data).toBeDefined();
    expect(data.activeListId).toBe(firstListId);
  });

  it('handles guest users on / by generating guest session and returning list data', async () => {
    const mockDb = {
      prepare: vi.fn().mockReturnValue({
        bind: vi.fn().mockReturnValue({
          first: vi.fn().mockResolvedValue(null),
          all: vi.fn().mockResolvedValue({ results: [] }),
          run: vi.fn().mockResolvedValue({ success: true }),
        }),
      }),
    };

    const req = new Request('http://localhost/', {
      headers: {
        Accept: 'text/html,application/xhtml+xml',
      },
    });

    const res = await indexLoader(makeRouteArgs(req, { DB: makeDbProxy(mockDb) }));

    // Guest response should not redirect to /<uuid>
    expect(res instanceof Response ? res.status : 200).not.toBe(302);
    expect(res instanceof Response ? res.headers.get('Location') : null).toBeNull();
    const data = await unwrapLoaderData(res);
    expect(data).toBeDefined();
    expect(data.isLoggedIn).toBe(false);
    expect(data.activeListId).toBeDefined();
    expect(data.activeListId).toBe(data.userId);
    expect(Array.isArray(data.lists)).toBe(true);

    const rawInit =
      res && typeof res === 'object' && 'init' in res && res.init && typeof res.init === 'object'
        ? res.init
        : null;
    const rawHeaders = rawInit && 'headers' in rawInit ? rawInit.headers : undefined;
    const responseHeaders =
      res instanceof Response
        ? res.headers
        : rawHeaders instanceof Headers
          ? rawHeaders
          : Array.isArray(rawHeaders)
            ? new Headers(rawHeaders)
            : rawHeaders && typeof rawHeaders === 'object'
              ? new Headers(
                  Object.entries(rawHeaders).filter(
                    (entry): entry is [string, string] => typeof entry[1] === 'string',
                  ),
                )
              : new Headers();
    expect(responseHeaders.get('Set-Cookie')).toContain(`guest_session=${data.userId}`);
  });

  it('renders list data when primary list query fails and preferredId falls back to userId', async () => {
    const listId = '3f2b8c1e-9a4d-4f6b-8e2a-1c5d7e9f0a3b';
    const mockDb = {
      prepare: vi.fn((sql: string) => {
        if (
          sql.includes('SELECT id FROM lists WHERE owner_id = ?') ||
          (sql.includes('FROM lists l') && sql.includes('list_archives'))
        ) {
          // Simulate query failure in _index loader
          throw new Error('D1 query failure in _index');
        }
        if (sql.includes('SELECT * FROM lists WHERE owner_id = ?')) {
          return {
            bind: vi.fn().mockReturnValue({
              all: vi.fn().mockResolvedValue({
                results: [
                  {
                    id: listId,
                    name: 'My Tasks',
                    owner_id: 'user-1',
                    created_at: 1000,
                  },
                ],
              }),
            }),
          };
        }
        if (sql.includes('SELECT * FROM lists WHERE id = ?')) {
          return {
            bind: vi.fn().mockReturnValue({
              first: vi.fn().mockResolvedValue({
                id: listId,
                name: 'My Tasks',
                owner_id: 'user-1',
                share_mode: 'private',
              }),
            }),
          };
        }
        if (sql.includes('SELECT * FROM todos WHERE list_id = ?')) {
          return {
            bind: vi.fn().mockReturnValue({
              all: vi.fn().mockResolvedValue({ results: [] }),
            }),
          };
        }
        return {
          bind: vi.fn().mockReturnValue({
            first: vi.fn().mockResolvedValue(null),
            all: vi.fn().mockResolvedValue({ results: [] }),
            run: vi.fn().mockResolvedValue({ success: true }),
          }),
        };
      }),
    };

    const req = new Request('http://localhost/', {
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        Cookie: 'synx_auth_session=e2e_test_session:user-1:user@example.com',
      },
    });

    const res = await indexLoader(
      makeRouteArgs(req, { DB: makeDbProxy(mockDb), ALLOW_DEV_TEST_AUTH: 'true' }),
    );

    expect(res instanceof Response ? res.status : 200).not.toBe(302);
    expect(res instanceof Response ? res.headers.get('Location') : null).toBeNull();
    const data = await unwrapLoaderData(res);
    expect(data).toBeDefined();
    expect(data.isLoggedIn).toBe(true);
    expect(data.activeListId).toBe(listId);
    expect(data.lists[0].id).toBe(listId);
  });

  it('supplies resolved list id to listAction when mutating tasks on /', async () => {
    const listId = '3f2b8c1e-9a4d-4f6b-8e2a-1c5d7e9f0a3b';
    let insertedTodo: any = null;
    const mockDb = {
      batch: vi.fn((stmts: Array<{ run: () => Promise<unknown> }>) =>
        Promise.all(stmts.map((s) => s.run())),
      ),
      prepare: vi.fn((sql: string) => {
        return {
          bind: vi.fn((...args: any[]) => {
            if (sql.includes('INSERT INTO todos')) {
              insertedTodo = { id: args[0], list_id: args[1], text: args[2] };
            }
            return {
              first: vi.fn().mockImplementation(() => {
                if (
                  sql.includes('SELECT id FROM lists WHERE owner_id = ?') ||
                  (sql.includes('FROM lists l') && sql.includes('list_archives'))
                ) {
                  return Promise.resolve({ id: listId });
                }
                if (sql.includes('FROM lists WHERE id = ?')) {
                  return Promise.resolve({
                    id: listId,
                    name: 'My Tasks',
                    owner_id: 'user-1',
                    share_mode: 'private',
                  });
                }
                if (sql.includes('COUNT(*)')) {
                  return Promise.resolve({ n: 0 });
                }
                return Promise.resolve(null);
              }),
              all: vi.fn().mockResolvedValue({ results: [] }),
              run: vi.fn().mockResolvedValue({ success: true }),
            };
          }),
        };
      }),
    };

    const formData = new FormData();
    formData.append('intent', 'create');
    formData.append('text', 'Test Task on Root');

    const req = new Request('http://localhost/', {
      method: 'POST',
      headers: {
        Cookie: 'synx_auth_session=e2e_test_session:user-1:user@example.com',
      },
      body: formData,
    });

    const res = await indexAction(
      makeRouteArgs(req, { DB: makeDbProxy(mockDb), ALLOW_DEV_TEST_AUTH: 'true' }),
    );

    expect(res).toBeDefined();
    expect(insertedTodo).not.toBeNull();
    expect(insertedTodo.list_id).toBe(listId);
    expect(insertedTodo.text).toBe('Test Task on Root');
  });

  it('POST /?redirectTo=/<inaccessible-id> falls back to the primary list (#201)', async () => {
    const primaryListId = '11111111-1111-4111-8111-111111111111';
    const privateListId = '22222222-2222-4222-8222-222222222222';
    let insertedTodo: { id: string; list_id: string; text: string } | null = null;
    const insertedLists: unknown[] = [];

    const mockDb = {
      batch: vi.fn((stmts: Array<{ run: () => Promise<unknown> }>) =>
        Promise.all(stmts.map((s) => s.run())),
      ),
      prepare: vi.fn((sql: string) => ({
        bind: vi.fn((...args: any[]) => {
          if (sql.includes('INSERT INTO todos')) {
            insertedTodo = { id: args[0], list_id: args[1], text: args[2] };
          }
          if (sql.includes('INSERT INTO lists')) {
            insertedLists.push(args);
          }
          return {
            first: vi.fn().mockImplementation(() => {
              if (
                sql.includes('SELECT id FROM lists WHERE owner_id = ?') ||
                (sql.includes('FROM lists l') && sql.includes('list_archives'))
              ) {
                return Promise.resolve({ id: primaryListId });
              }
              if (sql.includes('FROM lists WHERE id = ?')) {
                const requestedId = args[0];
                if (requestedId === privateListId) {
                  return Promise.resolve({
                    id: privateListId,
                    name: 'Other User Private List',
                    owner_id: 'user-2',
                    share_mode: 'private',
                  });
                }
                if (requestedId === primaryListId) {
                  return Promise.resolve({
                    id: primaryListId,
                    name: 'My Tasks',
                    owner_id: 'user-1',
                    share_mode: 'private',
                  });
                }
                return Promise.resolve(null);
              }
              if (sql.includes('COUNT(*)')) {
                return Promise.resolve({ n: 0 });
              }
              return Promise.resolve(null);
            }),
            all: vi.fn().mockResolvedValue({ results: [] }),
            run: vi.fn().mockResolvedValue({ success: true }),
          };
        }),
      })),
    };

    const formData = new FormData();
    formData.append('intent', 'create');
    formData.append('text', 'Fallback Primary Task');

    const req = new Request(`http://localhost/?redirectTo=/${privateListId}`, {
      method: 'POST',
      headers: {
        Cookie: 'synx_auth_session=e2e_test_session:user-1:user@example.com',
      },
      body: formData,
    });

    const res = await indexAction(
      makeRouteArgs(req, { DB: makeDbProxy(mockDb), ALLOW_DEV_TEST_AUTH: 'true' }),
    );

    expect(res).toBeDefined();
    expect(insertedTodo).not.toBeNull();
    expect(insertedTodo!.list_id).toBe(primaryListId);
    expect(insertedTodo!.text).toBe('Fallback Primary Task');
    expect(insertedLists).toHaveLength(0);
  });

  it('POST /?redirectTo=/<accessible-id> targets that accessible list instead of primary (#201)', async () => {
    const primaryListId = '11111111-1111-4111-8111-111111111111';
    const secondaryOwnedId = '33333333-3333-4333-8333-333333333333';
    const sharedEditId = '44444444-4444-4444-8444-444444444444';
    const insertedTodos: Array<{ list_id: string; text: string }> = [];

    const createMockDb = () => ({
      batch: vi.fn((stmts: Array<{ run: () => Promise<unknown> }>) =>
        Promise.all(stmts.map((s) => s.run())),
      ),
      prepare: vi.fn((sql: string) => ({
        bind: vi.fn((...args: any[]) => {
          if (sql.includes('INSERT INTO todos')) {
            insertedTodos.push({ list_id: args[1], text: args[2] });
          }
          return {
            first: vi.fn().mockImplementation(() => {
              if (
                sql.includes('SELECT id FROM lists WHERE owner_id = ?') ||
                (sql.includes('FROM lists l') && sql.includes('list_archives'))
              ) {
                return Promise.resolve({ id: primaryListId });
              }
              if (sql.includes('FROM lists WHERE id = ?')) {
                if (args[0] === secondaryOwnedId) {
                  return Promise.resolve({
                    id: secondaryOwnedId,
                    owner_id: 'user-1',
                    share_mode: 'private',
                  });
                }
                if (args[0] === sharedEditId) {
                  return Promise.resolve({
                    id: sharedEditId,
                    owner_id: 'user-2',
                    share_mode: 'public_edit',
                  });
                }
                return Promise.resolve(null);
              }
              if (sql.includes('COUNT(*)')) {
                return Promise.resolve({ n: 0 });
              }
              return Promise.resolve(null);
            }),
            all: vi.fn().mockResolvedValue({ results: [] }),
            run: vi.fn().mockResolvedValue({ success: true }),
          };
        }),
      })),
    });

    // Owned secondary list
    const ownedForm = new FormData();
    ownedForm.append('intent', 'create');
    ownedForm.append('text', 'Secondary Owned Task');
    await indexAction(
      makeRouteArgs(
        new Request(`http://localhost/?redirectTo=/${secondaryOwnedId}`, {
          method: 'POST',
          headers: {
            Cookie: 'synx_auth_session=e2e_test_session:user-1:user@example.com',
          },
          body: ownedForm,
        }),
        { DB: makeDbProxy(createMockDb()), ALLOW_DEV_TEST_AUTH: 'true' },
      ),
    );

    // Collaborative shared list
    const sharedForm = new FormData();
    sharedForm.append('intent', 'create');
    sharedForm.append('text', 'Shared Collab Task');
    await indexAction(
      makeRouteArgs(
        new Request(`http://localhost/?redirectTo=/list/${sharedEditId}`, {
          method: 'POST',
          headers: {
            Cookie: 'synx_auth_session=e2e_test_session:user-1:user@example.com',
          },
          body: sharedForm,
        }),
        { DB: makeDbProxy(createMockDb()), ALLOW_DEV_TEST_AUTH: 'true' },
      ),
    );

    expect(insertedTodos).toEqual([
      { list_id: secondaryOwnedId, text: 'Secondary Owned Task' },
      { list_id: sharedEditId, text: 'Shared Collab Task' },
    ]);
  });

  it('POST /?redirectTo=/<inaccessible-id> does not create a default list when user has none (#201)', async () => {
    const missingListId = '55555555-5555-4555-8555-555555555555';
    const insertedLists: unknown[] = [];

    const mockDb = {
      batch: vi.fn((stmts: Array<{ run: () => Promise<unknown> }>) =>
        Promise.all(stmts.map((s) => s.run())),
      ),
      prepare: vi.fn((sql: string) => ({
        bind: vi.fn((...args: any[]) => {
          if (sql.includes('INSERT INTO lists')) {
            insertedLists.push(args);
          }
          return {
            first: vi.fn().mockResolvedValue(null),
            all: vi.fn().mockResolvedValue({ results: [] }),
            run: vi.fn().mockResolvedValue({ success: true }),
          };
        }),
      })),
    };

    const formData = new FormData();
    formData.append('intent', 'create');
    formData.append('text', 'Should Not Create List');

    const res = await indexAction(
      makeRouteArgs(
        new Request(`http://localhost/?redirectTo=/${missingListId}`, {
          method: 'POST',
          headers: {
            Cookie: 'synx_auth_session=e2e_test_session:user-1:user@example.com',
          },
          body: formData,
        }),
        { DB: makeDbProxy(mockDb), ALLOW_DEV_TEST_AUTH: 'true' },
      ),
    );

    expect(res).toBeInstanceOf(Response);
    expect(res instanceof Response ? res.status : 0).toBe(403);
    expect(insertedLists).toHaveLength(0);
  });
});
