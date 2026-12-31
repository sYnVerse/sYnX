import { describe, it, expect, vi, beforeEach } from 'vitest';
import { RouterContextProvider } from 'react-router';
import { createExecutionContext, env as workerEnv } from 'cloudflare:test';
const sentryMocks = vi.hoisted(() => ({
  setUser: vi.fn(),
}));

vi.mock('@sentry/cloudflare', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@sentry/cloudflare')>();
  return {
    ...actual,
    setUser: sentryMocks.setUser,
  };
});

import * as authServer from '../backend/services/auth.server';
import { cloudflareContext } from '../backend/services/context.server';
import {
  apiAuthContext,
  authMiddleware,
  getRequestApiAuth,
  getRequestWebAuth,
  shouldResolveApiAuth,
  shouldResolveWebAuth,
  webAuthContext,
} from '../backend/services/auth-context.server';
import { loader as indexLoader } from '../web/app/routes/_index';
import { action as devicesAction } from '../backend/api/v1/devices';
import { action as deleteRequestAction } from '../backend/api/v1/delete-requests.$id';

function createProvider(env: Partial<Env> = {}): RouterContextProvider {
  const provider = new RouterContextProvider();
  const fullEnv: Env = { ...workerEnv, ...env };
  provider.set(cloudflareContext, {
    env: fullEnv,
    ctx: createExecutionContext(),
  });
  return provider;
}

describe('React Router auth middleware (#165)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    sentryMocks.setUser.mockClear();
  });

  it('classifies web, protected API, public API, and auth paths accurately', () => {
    expect(shouldResolveWebAuth('/')).toBe(true);
    expect(shouldResolveWebAuth('/list-123')).toBe(true);
    expect(shouldResolveWebAuth('/list/list-123')).toBe(true);
    expect(shouldResolveWebAuth('/list-123.data')).toBe(true);

    expect(shouldResolveWebAuth('/login')).toBe(false);
    expect(shouldResolveWebAuth('/login.data')).toBe(false);
    expect(shouldResolveWebAuth('/callback')).toBe(false);
    expect(shouldResolveWebAuth('/logout')).toBe(false);
    expect(shouldResolveWebAuth('/mobile/callback')).toBe(false);
    expect(shouldResolveWebAuth('/download/android')).toBe(false);
    expect(shouldResolveWebAuth('/api/v1/lists')).toBe(false);

    expect(shouldResolveApiAuth('/api/v1/lists')).toBe(true);
    expect(shouldResolveApiAuth('/api/v1/todos/123/completed')).toBe(true);
    expect(shouldResolveApiAuth('/api/v1/mobile/version')).toBe(false);
    expect(shouldResolveApiAuth('/list-123')).toBe(false);
  });

  it('resolves web auth once per request in middleware and reuses it across loader calls', async () => {
    const spy = vi.spyOn(authServer, 'getOptionalUser').mockResolvedValue({
      userId: 'guest_mid-1',
      email: 'Guest User',
      isLoggedIn: false,
      guestId: 'guest_mid-1',
      isNewGuest: true,
      accessToken: null,
    });
    const bearerSpy = vi.spyOn(authServer, 'verifyBearerToken');

    const request = new Request('http://127.0.0.1:8787/');
    const context = createProvider({ DB: workerEnv.DB });

    const response = await authMiddleware(
      { request, params: {}, context, url: new URL(request.url), pattern: '/' },
      async () => {
        const first = await getRequestWebAuth(request, context);
        expect(first.userId).toBe('guest_mid-1');
        // Simulate _index loader delegating to listLoader without re-running getOptionalUser.
        const result = await indexLoader({
          request,
          params: {},
          context,
          url: new URL(request.url),
          pattern: '/',
        });
        expect(result).toBeTruthy();
        return new Response('ok', { status: 200 });
      },
    );

    expect(response).toBeInstanceOf(Response);
    expect(response?.status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(bearerSpy).not.toHaveBeenCalled();
    expect(context.get(webAuthContext)?.userId).toBe('guest_mid-1');
  });

  it('resolves API bearer auth once per request in middleware and preserves 405 before 401', async () => {
    const spy = vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValue({
      userId: 'api-user-1',
      email: 'api@example.com',
      token: 'tok-123',
    });
    const webSpy = vi.spyOn(authServer, 'getOptionalUser');

    const request = new Request('http://127.0.0.1:8787/api/v1/delete-requests/req-1', {
      method: 'GET',
      headers: { Authorization: 'Bearer tok-123' },
    });
    const context = createProvider();

    const response = await authMiddleware(
      {
        request,
        params: { id: 'req-1' },
        context,
        url: new URL(request.url),
        pattern: '/api/v1/delete-requests/:id',
      },
      async () => {
        const user = await getRequestApiAuth(request, context);
        expect(user?.userId).toBe('api-user-1');
        return deleteRequestAction({
          request,
          params: { id: 'req-1' },
          context,
          url: new URL(request.url),
          pattern: '/api/v1/delete-requests/:id',
        });
      },
    );

    expect(response?.status).toBe(405);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(webSpy).not.toHaveBeenCalled();
    expect(context.get(apiAuthContext)?.user?.userId).toBe('api-user-1');
  });

  it('skips auth resolution for /api/v1/mobile/version and /login', async () => {
    const webSpy = vi.spyOn(authServer, 'getOptionalUser');
    const bearerSpy = vi.spyOn(authServer, 'verifyBearerToken');

    for (const url of [
      'http://127.0.0.1:8787/api/v1/mobile/version',
      'http://127.0.0.1:8787/login',
    ]) {
      const request = new Request(url);
      const context = createProvider();
      await authMiddleware(
        {
          request,
          params: {},
          context,
          url: new URL(request.url),
          pattern: new URL(request.url).pathname,
        },
        async () => new Response('ok'),
      );
      expect(context.get(webAuthContext)).toBeNull();
      expect(context.get(apiAuthContext)).toBeNull();
    }

    expect(webSpy).not.toHaveBeenCalled();
    expect(bearerSpy).not.toHaveBeenCalled();
  });

  it('keeps DELETE /api/v1/devices resilient when token verification throws', async () => {
    vi.spyOn(authServer, 'verifyBearerToken').mockRejectedValue(new Error('network down'));

    const bind = vi.fn();
    const originalPrepare = workerEnv.DB.prepare.bind(workerEnv.DB);
    const prepare = vi.spyOn(workerEnv.DB, 'prepare').mockImplementation((query: string) => {
      const stmt = originalPrepare(query);
      const originalBind = stmt.bind.bind(stmt);
      vi.spyOn(stmt, 'bind').mockImplementation((...values: unknown[]) => {
        bind(...values);
        const bound = originalBind(...values);
        vi.spyOn(bound, 'run').mockResolvedValue({
          success: true,
          results: [],
          meta: {
            duration: 0,
            size_after: 0,
            rows_read: 0,
            rows_written: 0,
            last_row_id: 0,
            changed_db: false,
            changes: 0,
          },
        });
        return bound;
      });
      return stmt;
    });

    const request = new Request('http://127.0.0.1:8787/api/v1/devices?token=push-abc', {
      method: 'DELETE',
    });
    const context = createProvider();

    const response = await authMiddleware(
      {
        request,
        params: {},
        context,
        url: new URL(request.url),
        pattern: '/api/v1/devices',
      },
      async () =>
        devicesAction({
          request,
          params: {},
          context,
          url: new URL(request.url),
          pattern: '/api/v1/devices',
        }),
    );

    expect(response?.status).toBe(204);
    expect(prepare).toHaveBeenCalledWith('DELETE FROM device_tokens WHERE token = ?');
    expect(bind).toHaveBeenCalledWith('push-abc');
    expect(sentryMocks.setUser).toHaveBeenLastCalledWith(null);
  });

  it('sets opaque sYnID UUID on Sentry scope for signed-in web/API middleware requests (#629)', async () => {
    const validUuid = '550e8400-e29b-41d4-a716-446655440000';
    const run = (url: string, pattern: string, env: Partial<Env> = {}) => {
      const request = new Request(url);
      return authMiddleware(
        { request, params: {}, context: createProvider(env), url: new URL(url), pattern },
        async () => new Response('ok'),
      );
    };

    vi.spyOn(authServer, 'getOptionalUser').mockResolvedValueOnce({
      userId: validUuid,
      email: 'signed-in@example.com',
      isLoggedIn: true,
      guestId: null,
      isNewGuest: false,
      accessToken: 'tok-web',
    });
    await run('http://127.0.0.1:8787/list-1', '/:id', { DB: workerEnv.DB });
    expect(sentryMocks.setUser).toHaveBeenLastCalledWith({ id: validUuid });

    vi.spyOn(authServer, 'getOptionalUser').mockResolvedValueOnce({
      userId: validUuid,
      email: 'Guest User',
      isLoggedIn: false,
      guestId: 'guest_123',
      isNewGuest: true,
      accessToken: null,
    });
    await run('http://127.0.0.1:8787/list-2', '/:id', { DB: workerEnv.DB });
    expect(sentryMocks.setUser).toHaveBeenLastCalledWith(null);

    vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
      userId: validUuid,
      email: 'api@example.com',
      token: 'tok-api',
    });
    await run('http://127.0.0.1:8787/api/v1/lists', '/api/v1/lists');
    expect(sentryMocks.setUser).toHaveBeenLastCalledWith({ id: validUuid });

    vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce(null);
    await run('http://127.0.0.1:8787/api/v1/lists', '/api/v1/lists');
    expect(sentryMocks.setUser).toHaveBeenLastCalledWith(null);
  });

  it('clears Sentry user for non-UUID IDs and skipped paths, and sets it on direct helpers (#629)', async () => {
    const validUuid = '550e8400-e29b-41d4-a716-446655440000';

    vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
      userId: 'not-a-uuid',
      email: 'bad@example.com',
      token: 'tok-bad',
    });
    const nonUuidReq = new Request('http://127.0.0.1:8787/api/v1/lists');
    await authMiddleware(
      {
        request: nonUuidReq,
        params: {},
        context: createProvider(),
        url: new URL(nonUuidReq.url),
        pattern: '/api/v1/lists',
      },
      async () => new Response('ok'),
    );
    expect(sentryMocks.setUser).toHaveBeenLastCalledWith(null);

    sentryMocks.setUser.mockClear();
    const loginReq = new Request('http://127.0.0.1:8787/login');
    await authMiddleware(
      {
        request: loginReq,
        params: {},
        context: createProvider(),
        url: new URL(loginReq.url),
        pattern: '/login',
      },
      async () => new Response('ok'),
    );
    expect(sentryMocks.setUser).toHaveBeenCalledWith(null);

    sentryMocks.setUser.mockClear();
    vi.spyOn(authServer, 'getOptionalUser').mockResolvedValueOnce({
      userId: validUuid,
      email: 'direct@example.com',
      isLoggedIn: true,
      guestId: null,
      isNewGuest: false,
      accessToken: 'tok-direct',
    });
    await getRequestWebAuth(new Request('http://127.0.0.1:8787/'), createProvider());
    expect(sentryMocks.setUser).toHaveBeenLastCalledWith({ id: validUuid });

    vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
      userId: validUuid,
      email: 'direct-api@example.com',
      token: 'tok-direct-api',
    });
    await getRequestApiAuth(new Request('http://127.0.0.1:8787/api/v1/lists'), createProvider());
    expect(sentryMocks.setUser).toHaveBeenLastCalledWith({ id: validUuid });
  });
});
