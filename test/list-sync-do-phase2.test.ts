import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExecutionContext, env as workerEnv } from 'cloudflare:test';
import { RouterContextProvider } from 'react-router';
import {
  SYNC_HEARTBEAT_INTERVAL_MS,
  SYNC_RECONNECTING_STATUS_DELAY_MS,
  SYNC_RECONNECT_BASE_MS,
  SYNC_RECONNECT_MAX_MS,
  SYNC_STATUS_OFFLINE_TEXT,
  SYNC_STATUS_RECONNECTING_TEXT,
  SYNC_WS_CLOSE_FORBIDDEN,
  SYNC_WS_CLOSE_NOT_FOUND,
  SYNC_WS_CLOSE_UNAUTHORIZED,
  X_SYNX_CLIENT_ID_HEADER,
  computeSyncReconnectDelayMs,
  isTerminalSyncCloseCode,
  isTerminalSyncProbeStatus,
  parseSyncServerEvent,
  shouldShowReconnectingStatus,
} from '../shared/sync-events';
import { handleApiRequest } from '../backend/api/router';
import { cloudflareContext } from '../backend/services/context.server';
import * as authServer from '../backend/services/auth.server';
import {
  AUTH_SESSION_COOKIE,
  AUTH_SESSION_ID_COOKIE,
} from '../backend/services/auth-cookies.server';
import { finalizeWorkerResponse } from '../backend/services/worker-response.server';
import { createAuthSession, revokeAuthSessionById } from '../backend/services/auth-sessions.server';
import { MAX_USER_CHANNEL_FANOUT } from '../backend/services/list-sync-broadcast.server';
import { TodoManager } from '../backend/services/to-do-manager';
import {
  getWebSyncClientId,
  installWebSyncFetchHeader,
} from '../web/app/features/list/realtime-client-id';
import { resolveWebSyncStatusText } from '../web/app/features/list/hooks/useRealtimeSync';
import { action as logoutAction, loader as logoutLoader } from '../web/app/routes/logout';

function createProvider(options?: {
  waitUntilCalls?: Promise<unknown>[];
  guestLimiterAllow?: boolean;
  db?: D1Database;
}): RouterContextProvider {
  const provider = new RouterContextProvider();
  const waitUntil = vi.fn((promise: Promise<unknown>) => {
    options?.waitUntilCalls?.push(promise);
  });
  const baseEnv = workerEnv;
  const baseCtx = createExecutionContext();
  const ctx: ExecutionContext = Object.assign(baseCtx, {
    waitUntil,
  });
  provider.set(cloudflareContext, {
    env: {
      ...baseEnv,
      DB: options?.db ?? baseEnv.DB,
      LIST_SYNC_DO: baseEnv.LIST_SYNC_DO,
      ...(options?.guestLimiterAllow === undefined
        ? {}
        : {
            GUEST_WRITE_LIMITER: {
              limit: vi.fn(async () => ({ success: Boolean(options.guestLimiterAllow) })),
            },
          }),
    },
    ctx,
  });
  return provider;
}

function collectSocketEvents(ws: WebSocket) {
  const messages: string[] = [];
  let closed: { code: number; reason: string } | null = null;
  let closeResolve!: (val: { code: number; reason: string }) => void;
  const closedPromise = new Promise<{ code: number; reason: string }>((resolve) => {
    closeResolve = resolve;
  });

  ws.addEventListener('message', (event) => {
    messages.push(typeof event.data === 'string' ? event.data : String(event.data));
  });
  ws.addEventListener('close', (event) => {
    closed = { code: event.code, reason: event.reason };
    closeResolve(closed);
  });
  ws.accept();

  const waitForMessage = async (predicate: (raw: string) => boolean, timeoutMs = 2000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const found = messages.find(predicate);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 15));
    }
    throw new Error(`Timed out waiting for WS message. Received: ${JSON.stringify(messages)}`);
  };

  return { messages, waitForMessage, closedPromise, getClosed: () => closed };
}

describe('Stage 2: ListSyncDO, WS routes, 101 passthrough, and shared sync events', () => {
  let db: D1Database;
  const openSockets: WebSocket[] = [];
  const ownerId = 'user-sync-owner';
  const collabId = 'user-sync-collab';
  const listId = 'list-sync-shared-1';
  const privateListId = 'list-sync-private-1';

  function trackSocket(ws: WebSocket | null | undefined): WebSocket {
    if (!ws) throw new Error('Expected response.webSocket');
    openSockets.push(ws);
    return ws;
  }

  beforeEach(async () => {
    vi.restoreAllMocks();
    db = workerEnv.DB;
    const now = Date.now();
    await db.batch([
      db
        .prepare(
          "INSERT OR REPLACE INTO lists (id, name, owner_id, share_mode, created_at, revision) VALUES (?, ?, ?, 'public_edit', ?, 5)",
        )
        .bind(listId, 'Shared Sync List', ownerId, now),
      db
        .prepare(
          "INSERT OR REPLACE INTO lists (id, name, owner_id, share_mode, created_at, revision) VALUES (?, ?, ?, 'private', ?, 2)",
        )
        .bind(privateListId, 'Private Sync List', ownerId, now),
      db
        .prepare(
          'INSERT OR REPLACE INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)',
        )
        .bind(collabId, listId, now),
    ]);
  });

  afterEach(async () => {
    while (openSockets.length > 0) {
      const ws = openSockets.pop()!;
      try {
        ws.close(1000, 'test cleanup');
      } catch {
        // Ignore
      }
    }
    await new Promise((r) => setTimeout(r, 20));
    await db.batch([
      db
        .prepare('DELETE FROM task_completions WHERE list_id IN (?, ?)')
        .bind(listId, privateListId),
      db
        .prepare('DELETE FROM pending_delete_requests WHERE list_id IN (?, ?)')
        .bind(listId, privateListId),
      db
        .prepare('DELETE FROM shared_list_access WHERE list_id IN (?, ?)')
        .bind(listId, privateListId),
      db.prepare('DELETE FROM list_archives WHERE list_id IN (?, ?)').bind(listId, privateListId),
      db.prepare('DELETE FROM list_activity WHERE list_id IN (?, ?)').bind(listId, privateListId),
      db.prepare('DELETE FROM todos WHERE list_id IN (?, ?)').bind(listId, privateListId),
      db.prepare('DELETE FROM lists WHERE id IN (?, ?)').bind(listId, privateListId),
      db.prepare('DELETE FROM auth_session_tokens WHERE user_id IN (?, ?)').bind(ownerId, collabId),
      db.prepare('DELETE FROM auth_sessions WHERE user_id IN (?, ?)').bind(ownerId, collabId),
    ]);
    vi.restoreAllMocks();
  });

  describe('shared/sync-events helpers', () => {
    it('computes full-jitter backoff with 100ms minimum floor and guards non-finite attempts', () => {
      expect(SYNC_RECONNECT_BASE_MS).toBe(1000);
      expect(SYNC_RECONNECT_MAX_MS).toBe(30_000);
      expect(SYNC_HEARTBEAT_INTERVAL_MS).toBe(30_000);
      expect(SYNC_RECONNECTING_STATUS_DELAY_MS).toBe(5000);

      expect(computeSyncReconnectDelayMs(0, 0)).toBe(100);
      expect(computeSyncReconnectDelayMs(Number.NaN, 0)).toBe(100);
      expect(computeSyncReconnectDelayMs(Number.NaN, 0.5)).toBe(500);
      expect(computeSyncReconnectDelayMs(0, 0.5)).toBe(500);
      expect(computeSyncReconnectDelayMs(2, 0.9999)).toBe(3999);
      expect(computeSyncReconnectDelayMs(10, 0.9999)).toBe(29_997);

      expect(isTerminalSyncProbeStatus(401)).toBe(true);
      expect(isTerminalSyncProbeStatus(403)).toBe(true);
      expect(isTerminalSyncProbeStatus(404)).toBe(true);
      expect(isTerminalSyncProbeStatus(429)).toBe(false);
    });

    it('gates Reconnecting status on 5s threshold and validates metadata-only frames', () => {
      expect(shouldShowReconnectingStatus(null, 10_000)).toBe(false);
      expect(shouldShowReconnectingStatus(5000, 9999)).toBe(false);
      expect(shouldShowReconnectingStatus(5000, 10_000)).toBe(true);

      expect(isTerminalSyncCloseCode(4401)).toBe(true);
      expect(isTerminalSyncCloseCode(4403)).toBe(true);
      expect(isTerminalSyncCloseCode(4404)).toBe(true);
      expect(isTerminalSyncCloseCode(1000)).toBe(false);

      expect(parseSyncServerEvent('pong')).toBeNull();
      expect(parseSyncServerEvent('not-json')).toBeNull();
      // Reject empty listId and negative or non-integer revisions on connected/list_updated
      expect(
        parseSyncServerEvent(JSON.stringify({ type: 'connected', listId: '', revision: 0 })),
      ).toBeNull();
      expect(
        parseSyncServerEvent(JSON.stringify({ type: 'connected', listId: '   ', revision: 0 })),
      ).toBeNull();
      expect(
        parseSyncServerEvent(JSON.stringify({ type: 'connected', listId, revision: -1 })),
      ).toBeNull();
      expect(
        parseSyncServerEvent(JSON.stringify({ type: 'connected', listId, revision: 1.5 })),
      ).toBeNull();
      expect(
        parseSyncServerEvent(JSON.stringify({ type: 'list_updated', listId: '', revision: 1 })),
      ).toBeNull();
      expect(
        parseSyncServerEvent(JSON.stringify({ type: 'list_updated', listId, revision: -1 })),
      ).toBeNull();
      expect(
        parseSyncServerEvent(JSON.stringify({ type: 'list_updated', listId, revision: 2.5 })),
      ).toBeNull();
      expect(
        parseSyncServerEvent(
          JSON.stringify({
            type: 'list_updated',
            listId: `  ${listId}  `,
            revision: 6,
            actorClientId: 'c1',
          }),
        ),
      ).toEqual({ type: 'list_updated', listId, revision: 6, actorClientId: 'c1' });
      expect(
        parseSyncServerEvent(JSON.stringify({ type: 'list_archived', listId, archived: true })),
      ).toEqual({ type: 'list_archived', listId, archived: true });
      expect(parseSyncServerEvent(JSON.stringify({ type: 'google_tasks_changed' }))).toEqual({
        type: 'google_tasks_changed',
      });
    });
  });

  describe('finalizeWorkerResponse 101 passthrough', () => {
    it('preserves response.webSocket on status 101 without throwing RangeError', () => {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      server.accept();
      openSockets.push(client, server);

      const wsResponse = new Response(null, {
        status: 101,
        webSocket: client,
      });
      const req = new Request('https://synx.christran.io/api/v1/sync/ws', {
        headers: { Upgrade: 'websocket' },
      });

      const finalized = finalizeWorkerResponse(req, wsResponse, {});
      expect(finalized.status).toBe(101);
      expect(Reflect.get(finalized, 'webSocket')).toBe(client);
      expect(finalized.headers.get('X-Content-Type-Options')).toBe('nosniff');
    });
  });

  describe('WS upgrade auth, guest rate limiting, and catch-up', () => {
    it('returns 426 for non-WebSocket HTTP requests to WS endpoints', async () => {
      const res1 = await handleApiRequest(
        new Request(`https://synx.christran.io/api/v1/lists/${listId}/ws`),
        createProvider(),
      );
      expect(res1?.status).toBe(426);

      const res2 = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/sync/ws'),
        createProvider(),
      );
      expect(res2?.status).toBe(426);
    });

    it('enforces auth and list permissions on WS upgrade routes', async () => {
      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValue(null);

      const unauthUser = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/sync/ws', {
          headers: { Upgrade: 'websocket' },
        }),
        createProvider(),
      );
      expect(unauthUser?.status).toBe(401);

      const unauthList = await handleApiRequest(
        new Request(`https://synx.christran.io/api/v1/lists/${listId}/ws`, {
          headers: { Upgrade: 'websocket' },
        }),
        createProvider(),
      );
      expect(unauthList?.status).toBe(401);

      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValue({
        userId: collabId,
        email: `${collabId}@example.com`,
        token: 'tok-collab',
      });

      const privateDenied = await handleApiRequest(
        new Request(`https://synx.christran.io/api/v1/lists/${privateListId}/ws`, {
          headers: { Upgrade: 'websocket' },
        }),
        createProvider(),
      );
      expect(privateDenied?.status).toBe(403);

      const missingList = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/lists/non-existent-list/ws', {
          headers: { Upgrade: 'websocket' },
        }),
        createProvider(),
      );
      expect(missingList?.status).toBe(404);
    });

    it('rejects revoked or expired token sessions with 401 and fails closed with 503 on D1 errors', async () => {
      const revokedSid = await createAuthSession(db, {
        userId: ownerId,
        source: 'mobile',
        accessToken: 'tok-ws-revoked',
      });
      await revokeAuthSessionById(db, revokedSid, 'logout');

      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValue({
        userId: ownerId,
        email: `${ownerId}@example.com`,
        token: 'tok-ws-revoked',
      });

      const revokedSync = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/sync/ws', {
          headers: { Upgrade: 'websocket' },
        }),
        createProvider(),
      );
      expect(revokedSync?.status).toBe(401);

      const revokedList = await handleApiRequest(
        new Request(`https://synx.christran.io/api/v1/lists/${listId}/ws`, {
          headers: { Upgrade: 'websocket' },
        }),
        createProvider(),
      );
      expect(revokedList?.status).toBe(401);

      // Revoked Bearer token cannot bypass session check by sending an active synx_session_id cookie
      const activeCookieSid = await createAuthSession(db, {
        userId: ownerId,
        source: 'web',
        accessToken: 'tok-ws-active-cookie',
      });
      const revokedBearerWithCookieSync = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/sync/ws', {
          headers: {
            Upgrade: 'websocket',
            Authorization: 'Bearer tok-ws-revoked',
            Cookie: `${AUTH_SESSION_ID_COOKIE}=${activeCookieSid}`,
          },
        }),
        createProvider(),
      );
      expect(revokedBearerWithCookieSync?.status).toBe(401);

      const revokedBearerWithCookieList = await handleApiRequest(
        new Request(`https://synx.christran.io/api/v1/lists/${listId}/ws`, {
          headers: {
            Upgrade: 'websocket',
            Authorization: 'Bearer tok-ws-revoked',
            Cookie: `${AUTH_SESSION_ID_COOKIE}=${activeCookieSid}`,
          },
        }),
        createProvider(),
      );
      expect(revokedBearerWithCookieList?.status).toBe(401);

      // Expired access token in auth_session_tokens also resolves non-active ("revoked") -> 401
      await createAuthSession(db, {
        userId: ownerId,
        source: 'mobile',
        accessToken: 'tok-ws-expired',
        accessExpiresAt: Date.now() - 60_000,
      });
      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValue({
        userId: ownerId,
        email: `${ownerId}@example.com`,
        token: 'tok-ws-expired',
      });
      const expiredSync = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/sync/ws', {
          headers: { Upgrade: 'websocket' },
        }),
        createProvider(),
      );
      expect(expiredSync?.status).toBe(401);

      // Transient D1 error during checkAccessTokenSession fails closed with 503
      const failingDb = new Proxy(db, {
        get(target, prop, receiver) {
          if (prop === 'prepare') {
            return vi.fn((sql: string) => {
              if (sql.includes('auth_session_tokens')) {
                return {
                  bind: () => ({
                    first: async () => {
                      throw new Error('D1 transient outage');
                    },
                  }),
                };
              }
              return target.prepare(sql);
            });
          }
          return Reflect.get(target, prop, receiver);
        },
      });

      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValue({
        userId: ownerId,
        email: `${ownerId}@example.com`,
        token: 'tok-ws-d1-down',
      });
      const outageSync = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/sync/ws', {
          headers: { Upgrade: 'websocket' },
        }),
        createProvider({ db: failingDb }),
      );
      expect(outageSync?.status).toBe(503);

      const outageList = await handleApiRequest(
        new Request(`https://synx.christran.io/api/v1/lists/${listId}/ws`, {
          headers: { Upgrade: 'websocket' },
        }),
        createProvider({ db: failingDb }),
      );
      expect(outageList?.status).toBe(503);
    });

    it('gates guest WS upgrades on guest_session + GUEST_WRITE_LIMITER and sends connected catch-up', async () => {
      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValue(null);
      const guestCookie = 'guest_session=guest_11111111-1111-4111-8111-111111111111';

      const rateLimited = await handleApiRequest(
        new Request(`https://synx.christran.io/api/v1/lists/${listId}/ws`, {
          headers: { Upgrade: 'websocket', Cookie: guestCookie },
        }),
        createProvider({ guestLimiterAllow: false }),
      );
      expect(rateLimited?.status).toBe(429);

      const res = await handleApiRequest(
        new Request(
          `https://synx.christran.io/api/v1/lists/${listId}/ws?lastSeenRevision=3&clientId=guest-tab`,
          {
            headers: { Upgrade: 'websocket', Cookie: guestCookie },
          },
        ),
        createProvider({ guestLimiterAllow: true }),
      );
      expect(res?.status).toBe(101);
      const ws = trackSocket(res?.webSocket);
      const ev = collectSocketEvents(ws);

      const connectedRaw = await ev.waitForMessage((m) => m.includes('"connected"'));
      expect(JSON.parse(connectedRaw)).toEqual({
        type: 'connected',
        listId,
        revision: 5,
        catchUpNeeded: true,
      });

      // Zero-wake ping/pong auto-response
      ws.send('ping');
      const pong = await ev.waitForMessage((m) => m === 'pong');
      expect(pong).toBe('pong');
    });
  });

  describe('dual-channel waitUntil broadcasts, access revocation, and session revocation', () => {
    it('broadcasts metadata-only list_updated skipping actorClientId, and revokes non-owners on private share-mode', async () => {
      // Connect owner socket (tab-owner) and collaborator socket (tab-collab) to list:{listId}
      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
        userId: ownerId,
        email: `${ownerId}@example.com`,
        token: 'tok-owner',
      });
      const ownerRes = await handleApiRequest(
        new Request(`https://synx.christran.io/api/v1/lists/${listId}/ws?clientId=tab-owner`, {
          headers: { Upgrade: 'websocket' },
        }),
        createProvider(),
      );
      expect(ownerRes?.status).toBe(101);
      const ownerWs = trackSocket(ownerRes?.webSocket);
      const ownerEvents = collectSocketEvents(ownerWs);
      await ownerEvents.waitForMessage((m) => m.includes('"connected"'));

      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
        userId: collabId,
        email: `${collabId}@example.com`,
        token: 'tok-collab',
      });
      const collabRes = await handleApiRequest(
        new Request(`https://synx.christran.io/api/v1/lists/${listId}/ws?clientId=tab-collab`, {
          headers: { Upgrade: 'websocket' },
        }),
        createProvider(),
      );
      expect(collabRes?.status).toBe(101);
      const collabWs = trackSocket(collabRes?.webSocket);
      const collabEvents = collectSocketEvents(collabWs);
      await collabEvents.waitForMessage((m) => m.includes('"connected"'));

      // Connect owner and collaborator to their respective user:{userId} channels
      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
        userId: ownerId,
        email: `${ownerId}@example.com`,
        token: 'tok-owner',
      });
      const ownerUserRes = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/sync/ws?clientId=owner-rail', {
          headers: { Upgrade: 'websocket' },
        }),
        createProvider(),
      );
      expect(ownerUserRes?.status).toBe(101);
      const ownerUserWs = trackSocket(ownerUserRes?.webSocket);
      const ownerUserEvents = collectSocketEvents(ownerUserWs);
      await ownerUserEvents.waitForMessage((m) => m.includes('"connected"'));

      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
        userId: collabId,
        email: `${collabId}@example.com`,
        token: 'tok-collab',
      });
      const collabUserRes = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/sync/ws?clientId=tab-collab', {
          headers: { Upgrade: 'websocket' },
        }),
        createProvider(),
      );
      expect(collabUserRes?.status).toBe(101);
      const collabUserWs = trackSocket(collabUserRes?.webSocket);
      const collabUserEvents = collectSocketEvents(collabUserWs);
      await collabUserEvents.waitForMessage((m) => m.includes('"connected"'));

      // Owner creates a task via POST /api/v1/todos with X-sYnX-Client-Id: tab-owner
      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValue({
        userId: ownerId,
        email: `${ownerId}@example.com`,
        token: 'tok-owner',
      });
      const waitUntilCalls: Promise<unknown>[] = [];
      const createRes = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/todos', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            [X_SYNX_CLIENT_ID_HEADER]: 'tab-owner',
          },
          body: JSON.stringify({
            listId,
            text: 'Sensitive secret task text',
          }),
        }),
        createProvider({ waitUntilCalls }),
      );
      expect(createRes?.status).toBe(201);
      await Promise.all(waitUntilCalls);

      // Collaborator receives metadata-only list_updated on list channel; no task text leaked
      const listMsg = await collabEvents.waitForMessage((m) => m.includes('"list_updated"'));
      expect(listMsg).not.toContain('Sensitive secret task text');
      expect(JSON.parse(listMsg)).toMatchObject({
        type: 'list_updated',
        listId,
        revision: 6,
        reason: 'task_created',
      });

      // Owner user channel receives lists_changed for rail count; shared-list visitor does NOT
      const ownerUserMsg = await ownerUserEvents.waitForMessage((m) =>
        m.includes('"lists_changed"'),
      );
      expect(JSON.parse(ownerUserMsg)).toMatchObject({
        type: 'lists_changed',
        listId,
        reason: 'task_created',
      });
      await new Promise((r) => setTimeout(r, 30));
      expect(collabUserEvents.messages.some((m) => m.includes('"lists_changed"'))).toBe(false);

      // List-level rename DOES fan out to shared-list visitor's user channel
      const renameWaitUntil: Promise<unknown>[] = [];
      const renameRes = await handleApiRequest(
        new Request(`https://synx.christran.io/api/v1/lists/${listId}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            [X_SYNX_CLIENT_ID_HEADER]: 'tab-owner',
          },
          body: JSON.stringify({ name: 'Renamed Shared Sync List' }),
        }),
        createProvider({ waitUntilCalls: renameWaitUntil }),
      );
      expect(renameRes?.status).toBe(200);
      await Promise.all(renameWaitUntil);
      const renamedUserMsg = await collabUserEvents.waitForMessage((m) =>
        m.includes('"list_renamed"'),
      );
      expect(JSON.parse(renamedUserMsg)).toMatchObject({
        type: 'lists_changed',
        listId,
        reason: 'list_renamed',
      });

      // Acting tab-owner skipped its own echo
      expect(ownerEvents.messages.some((m) => m.includes('"list_updated"'))).toBe(false);

      // Owner switches share_mode to private -> collaborator list socket receives access_revoked & 4403 close; owner stays open!
      const shareWaitUntil: Promise<unknown>[] = [];
      const shareRes = await handleApiRequest(
        new Request(`https://synx.christran.io/api/v1/lists/${listId}/share-mode`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            [X_SYNX_CLIENT_ID_HEADER]: 'tab-owner',
          },
          body: JSON.stringify({ shareMode: 'private' }),
        }),
        createProvider({ waitUntilCalls: shareWaitUntil }),
      );
      expect(shareRes?.status).toBe(200);
      await Promise.all(shareWaitUntil);

      const closedInfo = await collabEvents.closedPromise;
      expect(closedInfo.code).toBe(SYNC_WS_CLOSE_FORBIDDEN);
      expect(collabEvents.messages.some((m) => m.includes('"access_revoked"'))).toBe(true);
      expect(ownerEvents.getClosed()).toBeNull();
    });

    it('closes list sockets with 4404 on list deletion and closes user socket with 4401 on session revoke', async () => {
      const sessionA = await createAuthSession(db, {
        userId: ownerId,
        source: 'mobile',
        accessToken: 'tok-owner-a',
      });

      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
        userId: ownerId,
        email: `${ownerId}@example.com`,
        token: 'tok-owner-a',
      });
      const listRes = await handleApiRequest(
        new Request(`https://synx.christran.io/api/v1/lists/${privateListId}/ws?clientId=c1`, {
          headers: { Upgrade: 'websocket' },
        }),
        createProvider(),
      );
      const listWs = trackSocket(listRes?.webSocket);
      const listEv = collectSocketEvents(listWs);
      await listEv.waitForMessage((m) => m.includes('"connected"'));

      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
        userId: ownerId,
        email: `${ownerId}@example.com`,
        token: 'tok-owner-a',
      });
      const userRes = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/sync/ws?clientId=c1', {
          headers: { Upgrade: 'websocket' },
        }),
        createProvider(),
      );
      const userWs = trackSocket(userRes?.webSocket);
      const userEv = collectSocketEvents(userWs);
      await userEv.waitForMessage((m) => m.includes('"connected"'));

      // Delete privateListId -> 4404 close
      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValue({
        userId: ownerId,
        email: `${ownerId}@example.com`,
        token: 'tok-owner-a',
      });
      const delWaitUntil: Promise<unknown>[] = [];
      const delRes = await handleApiRequest(
        new Request(`https://synx.christran.io/api/v1/lists/${privateListId}`, {
          method: 'DELETE',
        }),
        createProvider({ waitUntilCalls: delWaitUntil }),
      );
      expect(delRes?.status).toBe(200);
      await Promise.all(delWaitUntil);

      const listClosed = await listEv.closedPromise;
      expect(listClosed.code).toBe(SYNC_WS_CLOSE_NOT_FOUND);
      expect(listEv.messages.some((m) => m.includes('"list_deleted"'))).toBe(true);

      // Revoke sessionA -> 4401 close on user channel
      const revokeWaitUntil: Promise<unknown>[] = [];
      const revokeRes = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/sessions/revoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sessionA }),
        }),
        createProvider({ waitUntilCalls: revokeWaitUntil }),
      );
      expect(revokeRes?.status).toBe(200);
      await Promise.all(revokeWaitUntil);

      const userClosed = await userEv.closedPromise;
      expect(userClosed.code).toBe(SYNC_WS_CLOSE_UNAUTHORIZED);
      expect(userEv.messages.some((m) => m.includes('"session_revoked"'))).toBe(true);
    });

    it('broadcasts list_updated when setCompletionDuration bumps lists.revision', async () => {
      const manager = new TodoManager(db, listId);
      const created = await manager.create(
        'Timed task',
        'none',
        undefined,
        undefined,
        'none',
        15,
        ownerId,
      );
      const { completion } = await manager.setCompleted(created.id, true, {
        userId: ownerId,
        isOwner: true,
      });
      expect(completion?.id).toBeTruthy();

      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
        userId: collabId,
        email: `${collabId}@example.com`,
        token: 'tok-collab',
      });
      const wsRes = await handleApiRequest(
        new Request(`https://synx.christran.io/api/v1/lists/${listId}/ws?clientId=collab-tab`, {
          headers: { Upgrade: 'websocket' },
        }),
        createProvider(),
      );
      const ws = trackSocket(wsRes?.webSocket);
      const ev = collectSocketEvents(ws);
      await ev.waitForMessage((m) => m.includes('"connected"'));

      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValue({
        userId: ownerId,
        email: `${ownerId}@example.com`,
        token: 'tok-owner',
      });
      const waitUntilCalls: Promise<unknown>[] = [];
      const res = await handleApiRequest(
        new Request(`https://synx.christran.io/api/v1/completions/${completion!.id}/duration`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            [X_SYNX_CLIENT_ID_HEADER]: 'owner-tab',
          },
          body: JSON.stringify({ durationMinutes: 25 }),
        }),
        createProvider({ waitUntilCalls }),
      );
      expect(res?.status).toBe(200);
      await Promise.all(waitUntilCalls);

      const msg = await ev.waitForMessage((m) => m.includes('"completion_duration_updated"'));
      expect(JSON.parse(msg)).toMatchObject({
        type: 'list_updated',
        listId,
        reason: 'completion_duration_updated',
      });
    });

    it('preserves sessionless sockets on targeted sessionId revoke, closes owner list: sockets on revoke, and strips spoofed X-Sync-* headers', async () => {
      const sessionA = await createAuthSession(db, {
        userId: ownerId,
        source: 'mobile',
        accessToken: 'tok-owner-session-a',
      });

      // Socket 1 (with sessionA) on BOTH user:owner and list:{listId}, plus spoofed X-Sync-* headers
      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
        userId: ownerId,
        email: `${ownerId}@example.com`,
        token: 'tok-owner-session-a',
      });
      const sessionUserRes = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/sync/ws?clientId=with-session', {
          headers: {
            Upgrade: 'websocket',
            'X-Sync-Session-Id': 'spoofed-session',
            'X-Sync-User-Id': 'spoofed-user',
            'X-Sync-Is-Guest': '1',
          },
        }),
        createProvider(),
      );
      expect(sessionUserRes?.status).toBe(101);
      const sessionUserEv = collectSocketEvents(trackSocket(sessionUserRes?.webSocket));
      await sessionUserEv.waitForMessage((m) => m.includes('"connected"'));

      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
        userId: ownerId,
        email: `${ownerId}@example.com`,
        token: 'tok-owner-session-a',
      });
      const sessionListRes = await handleApiRequest(
        new Request(`https://synx.christran.io/api/v1/lists/${listId}/ws?clientId=list-session`, {
          headers: {
            Upgrade: 'websocket',
            'X-Sync-Last-Seen-Revision': '999',
            'X-Sync-Channel': 'user',
          },
        }),
        createProvider(),
      );
      expect(sessionListRes?.status).toBe(101);
      const sessionListEv = collectSocketEvents(trackSocket(sessionListRes?.webSocket));
      const listConnected = JSON.parse(
        await sessionListEv.waitForMessage((m) => m.includes('"connected"')),
      );
      // Spoofed X-Sync-Last-Seen-Revision was stripped so catchUpNeeded is not true
      expect(listConnected).toEqual({
        type: 'connected',
        listId,
        revision: 5,
      });

      // Socket 2 (no sessionId: local test token) on user:owner + collaborator on list:{listId}
      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
        userId: ownerId,
        email: `${ownerId}@example.com`,
        token: 'e2e_test_session:user-sync-owner:owner%40example.com',
      });
      const noSessionUserRes = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/sync/ws?clientId=no-session', {
          headers: { Upgrade: 'websocket' },
        }),
        createProvider(),
      );
      const noSessionUserEv = collectSocketEvents(trackSocket(noSessionUserRes?.webSocket));
      await noSessionUserEv.waitForMessage((m) => m.includes('"connected"'));

      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
        userId: collabId,
        email: `${collabId}@example.com`,
        token: 'tok-collab',
      });
      const collabListRes = await handleApiRequest(
        new Request(`https://synx.christran.io/api/v1/lists/${listId}/ws?clientId=collab-list`, {
          headers: { Upgrade: 'websocket' },
        }),
        createProvider(),
      );
      const collabListEv = collectSocketEvents(trackSocket(collabListRes?.webSocket));
      await collabListEv.waitForMessage((m) => m.includes('"connected"'));

      // Revoking sessionA must close BOTH sessionA's user: AND list: sockets,
      // while leaving the sessionless owner socket and collaborator's list: socket open!
      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValue({
        userId: ownerId,
        email: `${ownerId}@example.com`,
        token: 'tok-owner-session-a',
      });
      const revokeWaitUntil: Promise<unknown>[] = [];
      const revokeRes = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/sessions/revoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sessionA }),
        }),
        createProvider({ waitUntilCalls: revokeWaitUntil }),
      );
      expect(revokeRes?.status).toBe(200);
      await Promise.all(revokeWaitUntil);

      expect((await sessionUserEv.closedPromise).code).toBe(SYNC_WS_CLOSE_UNAUTHORIZED);
      expect((await sessionListEv.closedPromise).code).toBe(SYNC_WS_CLOSE_UNAUTHORIZED);
      await new Promise((r) => setTimeout(r, 30));
      expect(noSessionUserEv.getClosed()).toBeNull();
      expect(collabListEv.getClosed()).toBeNull();
    });

    it('caps list-level collaborator user-channel fan-out at MAX_USER_CHANNEL_FANOUT and broadcasts from PUT/completed todo routes', async () => {
      // Seed > MAX_USER_CHANNEL_FANOUT collaborators in shared_list_access
      const now = Date.now();
      const visitorIds: string[] = [];
      for (let i = 0; i < MAX_USER_CHANNEL_FANOUT + 5; i++) {
        visitorIds.push(`visitor-cap-${i}`);
      }
      try {
        await db.batch(
          visitorIds.map((vid, idx) =>
            db
              .prepare(
                'INSERT OR REPLACE INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)',
              )
              .bind(vid, listId, now + idx),
          ),
        );

        // Spy on LIST_SYNC_DO idFromName via a wrapped namespace
        const calledNames: string[] = [];
        const baseEnv = workerEnv;
        const wrappedProvider = new RouterContextProvider();
        const waitUntilCalls: Promise<unknown>[] = [];
        const spyNamespace = new Proxy(baseEnv.LIST_SYNC_DO, {
          get(target, prop) {
            if (prop === 'idFromName') {
              return (name: string) => {
                calledNames.push(name);
                return target.idFromName(name);
              };
            }
            const value: unknown = Reflect.get(target, prop, target);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
        const wrappedCtx = Object.assign(createExecutionContext(), {
          waitUntil: (p: Promise<unknown>) => {
            waitUntilCalls.push(p);
          },
        });
        wrappedProvider.set(cloudflareContext, {
          env: {
            ...baseEnv,
            LIST_SYNC_DO: spyNamespace,
          },
          ctx: wrappedCtx,
        });

        vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValue({
          userId: ownerId,
          email: `${ownerId}@example.com`,
          token: 'tok-owner',
        });

        // 1. Task update route (PUT /api/v1/todos/:id) -> bumps revision, broadcasts list_updated, ONLY owner user: channel
        const manager = new TodoManager(db, listId);
        const task = await manager.create(
          'Route broadcast task',
          'none',
          undefined,
          undefined,
          'none',
          undefined,
          ownerId,
        );

        const putRes = await handleApiRequest(
          new Request(`https://synx.christran.io/api/v1/todos/${task.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: 'Route broadcast task v2' }),
          }),
          wrappedProvider,
        );
        expect(putRes?.status).toBe(200);
        await Promise.all(waitUntilCalls);
        const putUserChannels = calledNames.filter((n) => n.startsWith('user:'));
        expect(putUserChannels).toEqual([`user:${ownerId}`]);

        // 2. Task completed route (POST /api/v1/todos/:id/completed) -> broadcasts list_updated & skips visitors
        calledNames.length = 0;
        waitUntilCalls.length = 0;
        const completeRes = await handleApiRequest(
          new Request(`https://synx.christran.io/api/v1/todos/${task.id}/completed`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ completed: true }),
          }),
          wrappedProvider,
        );
        expect(completeRes?.status).toBe(200);
        await Promise.all(waitUntilCalls);
        expect(calledNames).toContain(`list:${listId}`);
        expect(calledNames.filter((n) => n.startsWith('user:'))).toEqual([`user:${ownerId}`]);

        // 3. List rename route (PUT /api/v1/lists/:id) -> collaborator fan-out capped at MAX_USER_CHANNEL_FANOUT total users
        calledNames.length = 0;
        waitUntilCalls.length = 0;
        const renameRes = await handleApiRequest(
          new Request(`https://synx.christran.io/api/v1/lists/${listId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Capped Fanout List' }),
          }),
          wrappedProvider,
        );
        expect(renameRes?.status).toBe(200);
        await Promise.all(waitUntilCalls);
        const renameUserChannels = new Set(calledNames.filter((n) => n.startsWith('user:')));
        expect(renameUserChannels.has(`user:${ownerId}`)).toBe(true);
        expect(renameUserChannels.size).toBe(MAX_USER_CHANNEL_FANOUT);
      } finally {
        await db.batch(
          visitorIds.map((vid) =>
            db
              .prepare('DELETE FROM shared_list_access WHERE user_id = ? AND list_id = ?')
              .bind(vid, listId),
          ),
        );
      }
    });

    it('covers all remaining Stage 2 API v1 mutation routes and logout.tsx WS session revocation', async () => {
      // Connect ownerUser, collabUser, and collabList sockets
      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
        userId: ownerId,
        email: `${ownerId}@example.com`,
        token: 'tok-owner',
      });
      const ownerUserEv = collectSocketEvents(
        trackSocket(
          (
            await handleApiRequest(
              new Request('https://synx.christran.io/api/v1/sync/ws?clientId=owner-u', {
                headers: { Upgrade: 'websocket' },
              }),
              createProvider(),
            )
          )?.webSocket,
        ),
      );
      await ownerUserEv.waitForMessage((m) => m.includes('"connected"'));

      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
        userId: collabId,
        email: `${collabId}@example.com`,
        token: 'tok-collab',
      });
      const collabUserEv = collectSocketEvents(
        trackSocket(
          (
            await handleApiRequest(
              new Request('https://synx.christran.io/api/v1/sync/ws?clientId=collab-u', {
                headers: { Upgrade: 'websocket' },
              }),
              createProvider(),
            )
          )?.webSocket,
        ),
      );
      await collabUserEv.waitForMessage((m) => m.includes('"connected"'));

      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
        userId: collabId,
        email: `${collabId}@example.com`,
        token: 'tok-collab',
      });
      const collabListEv = collectSocketEvents(
        trackSocket(
          (
            await handleApiRequest(
              new Request(`https://synx.christran.io/api/v1/lists/${listId}/ws?clientId=collab-l`, {
                headers: { Upgrade: 'websocket' },
              }),
              createProvider(),
            )
          )?.webSocket,
        ),
      );
      await collabListEv.waitForMessage((m) => m.includes('"connected"'));

      const ownerAuth = { userId: ownerId, email: `${ownerId}@example.com`, token: 'tok-owner' };
      const collabAuth = {
        userId: collabId,
        email: `${collabId}@example.com`,
        token: 'tok-collab',
      };
      vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValue(ownerAuth);

      const waitUntilCalls: Promise<unknown>[] = [];
      let createdNewListId = '';
      let tempSharedListId = '';
      try {
        // 1. POST /api/v1/lists -> user channel receives list_created
        const createListRes = await handleApiRequest(
          new Request('https://synx.christran.io/api/v1/lists', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', [X_SYNX_CLIENT_ID_HEADER]: 'owner-web' },
            body: JSON.stringify({ name: 'Stage 2 Created List' }),
          }),
          createProvider({ waitUntilCalls }),
        );
        expect(createListRes?.status).toBe(201);
        createdNewListId = (await createListRes!.json<{ list: { id: string } }>()).list.id;
        await Promise.all(waitUntilCalls.splice(0));
        expect(
          JSON.parse(await ownerUserEv.waitForMessage((m) => m.includes('"list_created"'))),
        ).toMatchObject({
          type: 'lists_changed',
          listId: createdNewListId,
          reason: 'list_created',
        });

        // 2. POST & DELETE /api/v1/lists/:id/archive -> user channel receives list_archived true & false
        const archRes = await handleApiRequest(
          new Request(`https://synx.christran.io/api/v1/lists/${createdNewListId}/archive`, {
            method: 'POST',
            headers: { [X_SYNX_CLIENT_ID_HEADER]: 'owner-web' },
          }),
          createProvider({ waitUntilCalls }),
        );
        expect(archRes?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(
          JSON.parse(await ownerUserEv.waitForMessage((m) => m.includes('"archived":true'))),
        ).toMatchObject({ type: 'list_archived', listId: createdNewListId, archived: true });

        const unarchRes = await handleApiRequest(
          new Request(`https://synx.christran.io/api/v1/lists/${createdNewListId}/archive`, {
            method: 'DELETE',
            headers: { [X_SYNX_CLIENT_ID_HEADER]: 'owner-web' },
          }),
          createProvider({ waitUntilCalls }),
        );
        expect(unarchRes?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(
          JSON.parse(await ownerUserEv.waitForMessage((m) => m.includes('"archived":false'))),
        ).toMatchObject({ type: 'list_archived', listId: createdNewListId, archived: false });

        // 3. DELETE /api/v1/lists/:id/shared -> collaborator receives shared_list_removed
        tempSharedListId = 'list-temp-shared-remove';
        await db.batch([
          db
            .prepare(
              "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, 'Shared Rm', ?, 'public_edit', ?)",
            )
            .bind(tempSharedListId, ownerId, Date.now()),
          db
            .prepare(
              'INSERT INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)',
            )
            .bind(collabId, tempSharedListId, Date.now()),
        ]);
        vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce(collabAuth);
        const rmSharedRes = await handleApiRequest(
          new Request(`https://synx.christran.io/api/v1/lists/${tempSharedListId}/shared`, {
            method: 'DELETE',
            headers: { [X_SYNX_CLIENT_ID_HEADER]: 'collab-web' },
          }),
          createProvider({ waitUntilCalls }),
        );
        expect(rmSharedRes?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(
          JSON.parse(await collabUserEv.waitForMessage((m) => m.includes('"shared_list_removed"'))),
        ).toMatchObject({
          type: 'lists_changed',
          listId: tempSharedListId,
          reason: 'shared_list_removed',
        });

        // 4. toggle, undo-repeat, start, cancel start, reorder, clear-completed, and delete-requests on listId
        const manager = new TodoManager(db, listId);
        const rep = await manager.create(
          'Repeat API',
          'none',
          Date.now() + 60_000,
          undefined,
          'daily',
          10,
          ownerId,
        );
        const plain = await manager.create(
          'Plain API',
          'none',
          undefined,
          undefined,
          'none',
          15,
          ownerId,
        );
        const done = await manager.create(
          'Done API',
          'none',
          undefined,
          undefined,
          'none',
          null,
          ownerId,
        );
        await manager.setCompleted(done.id, true, { userId: ownerId, isOwner: true });

        // toggle
        const toggleRes = await handleApiRequest(
          new Request(`https://synx.christran.io/api/v1/todos/${rep.id}/toggle`, {
            method: 'POST',
            headers: { [X_SYNX_CLIENT_ID_HEADER]: 'owner-web' },
          }),
          createProvider({ waitUntilCalls }),
        );
        expect(toggleRes?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(
          JSON.parse(await collabListEv.waitForMessage((m) => m.includes('"task_completed"'))),
        ).toMatchObject({ type: 'list_updated', listId, reason: 'task_completed' });

        // undo-repeat
        const undoRes = await handleApiRequest(
          new Request(`https://synx.christran.io/api/v1/todos/${rep.id}/undo-repeat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', [X_SYNX_CLIENT_ID_HEADER]: 'owner-web' },
            body: JSON.stringify({}),
          }),
          createProvider({ waitUntilCalls }),
        );
        expect(undoRes?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(
          JSON.parse(await collabListEv.waitForMessage((m) => m.includes('"task_uncompleted"'))),
        ).toMatchObject({ type: 'list_updated', listId, reason: 'task_uncompleted' });

        // start & cancel start
        const startRes = await handleApiRequest(
          new Request(`https://synx.christran.io/api/v1/todos/${plain.id}/start`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', [X_SYNX_CLIENT_ID_HEADER]: 'owner-web' },
            body: JSON.stringify({ startedAt: Date.now() }),
          }),
          createProvider({ waitUntilCalls }),
        );
        expect(startRes?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(
          JSON.parse(await collabListEv.waitForMessage((m) => m.includes('"task_started"'))),
        ).toMatchObject({ type: 'list_updated', listId, reason: 'task_started' });

        const cancelStartRes = await handleApiRequest(
          new Request(`https://synx.christran.io/api/v1/todos/${plain.id}/start`, {
            method: 'DELETE',
            headers: { [X_SYNX_CLIENT_ID_HEADER]: 'owner-web' },
          }),
          createProvider({ waitUntilCalls }),
        );
        expect(cancelStartRes?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(
          JSON.parse(await collabListEv.waitForMessage((m) => m.includes('"task_start_canceled"'))),
        ).toMatchObject({ type: 'list_updated', listId, reason: 'task_start_canceled' });

        // reorder
        const reorderRes = await handleApiRequest(
          new Request('https://synx.christran.io/api/v1/todos/reorder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', [X_SYNX_CLIENT_ID_HEADER]: 'owner-web' },
            body: JSON.stringify({ listId, orderedIds: [plain.id, rep.id] }),
          }),
          createProvider({ waitUntilCalls }),
        );
        expect(reorderRes?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(
          JSON.parse(await collabListEv.waitForMessage((m) => m.includes('"tasks_reordered"'))),
        ).toMatchObject({ type: 'list_updated', listId, reason: 'tasks_reordered' });

        // clear-completed
        const clearRes = await handleApiRequest(
          new Request(`https://synx.christran.io/api/v1/todos/clear-completed?listId=${listId}`, {
            method: 'POST',
            headers: { [X_SYNX_CLIENT_ID_HEADER]: 'owner-web' },
          }),
          createProvider({ waitUntilCalls }),
        );
        expect(clearRes?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(
          JSON.parse(await collabListEv.waitForMessage((m) => m.includes('"clear_completed"'))),
        ).toMatchObject({ type: 'list_updated', listId, reason: 'clear_completed' });

        // delete-requests: collaborator requests task delete -> owner declines -> requests again -> owner approves -> collaborator requests list delete -> owner approves (4404 close)
        vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce(collabAuth);
        const reqDel1 = await handleApiRequest(
          new Request(`https://synx.christran.io/api/v1/todos/${plain.id}`, { method: 'DELETE' }),
          createProvider({ waitUntilCalls }),
        );
        const reqDel1Body = await reqDel1!.json<{ requestId: string }>();
        await Promise.all(waitUntilCalls.splice(0));
        await ownerUserEv.waitForMessage((m) => m.includes('"delete_requests_changed"'));

        const declineRes = await handleApiRequest(
          new Request(`https://synx.christran.io/api/v1/delete-requests/${reqDel1Body.requestId}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ decision: 'decline' }),
          }),
          createProvider({ waitUntilCalls }),
        );
        expect(declineRes?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(
          JSON.parse(await collabListEv.waitForMessage((m) => m.includes('"delete_declined"'))),
        ).toMatchObject({ type: 'list_updated', listId, reason: 'delete_declined' });

        vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce(collabAuth);
        const reqDel2 = await handleApiRequest(
          new Request(`https://synx.christran.io/api/v1/todos/${plain.id}`, { method: 'DELETE' }),
          createProvider({ waitUntilCalls }),
        );
        const reqDel2Body = await reqDel2!.json<{ requestId: string }>();
        await Promise.all(waitUntilCalls.splice(0));

        const approveTaskRes = await handleApiRequest(
          new Request(`https://synx.christran.io/api/v1/delete-requests/${reqDel2Body.requestId}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ decision: 'approve' }),
          }),
          createProvider({ waitUntilCalls }),
        );
        expect(approveTaskRes?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(
          JSON.parse(await collabListEv.waitForMessage((m) => m.includes('"delete_approved"'))),
        ).toMatchObject({ type: 'list_updated', listId, reason: 'delete_approved' });

        vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce(collabAuth);
        const reqListDel = await handleApiRequest(
          new Request(`https://synx.christran.io/api/v1/lists/${listId}`, { method: 'DELETE' }),
          createProvider({ waitUntilCalls }),
        );
        const reqListDelBody = await reqListDel!.json<{ requestId: string }>();
        await Promise.all(waitUntilCalls.splice(0));

        const approveListRes = await handleApiRequest(
          new Request(
            `https://synx.christran.io/api/v1/delete-requests/${reqListDelBody.requestId}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ decision: 'approve' }),
            },
          ),
          createProvider({ waitUntilCalls }),
        );
        expect(approveListRes?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect((await collabListEv.closedPromise).code).toBe(SYNC_WS_CLOSE_NOT_FOUND);
        expect(collabListEv.messages.some((m) => m.includes('"list_deleted"'))).toBe(true);

        // 5. logout.tsx action (POST ?local=true) & loader (GET ?local=true) revoke WS sessions on both user: and list: DOs
        const sidPost = await createAuthSession(db, {
          userId: ownerId,
          source: 'web',
          accessToken: 'web-tok-post',
        });
        const sidGet = await createAuthSession(db, {
          userId: ownerId,
          source: 'web',
          accessToken: 'web-tok-get',
        });
        vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
          userId: ownerId,
          email: `${ownerId}@example.com`,
          token: 'web-tok-post',
        });
        const postUserEv = collectSocketEvents(
          trackSocket(
            (
              await handleApiRequest(
                new Request('https://synx.christran.io/api/v1/sync/ws?clientId=web-post-u', {
                  headers: { Upgrade: 'websocket', Cookie: `${AUTH_SESSION_ID_COOKIE}=${sidPost}` },
                }),
                createProvider(),
              )
            )?.webSocket,
          ),
        );
        await postUserEv.waitForMessage((m) => m.includes('"connected"'));

        vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
          userId: ownerId,
          email: `${ownerId}@example.com`,
          token: 'web-tok-post',
        });
        const postListEv = collectSocketEvents(
          trackSocket(
            (
              await handleApiRequest(
                new Request(
                  `https://synx.christran.io/api/v1/lists/${privateListId}/ws?clientId=web-post-l`,
                  {
                    headers: {
                      Upgrade: 'websocket',
                      Cookie: `${AUTH_SESSION_ID_COOKIE}=${sidPost}`,
                    },
                  },
                ),
                createProvider(),
              )
            )?.webSocket,
          ),
        );
        await postListEv.waitForMessage((m) => m.includes('"connected"'));

        vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce({
          userId: ownerId,
          email: `${ownerId}@example.com`,
          token: 'web-tok-get',
        });
        const getUserEv = collectSocketEvents(
          trackSocket(
            (
              await handleApiRequest(
                new Request('https://synx.christran.io/api/v1/sync/ws?clientId=web-get-u', {
                  headers: { Upgrade: 'websocket', Cookie: `${AUTH_SESSION_ID_COOKIE}=${sidGet}` },
                }),
                createProvider(),
              )
            )?.webSocket,
          ),
        );
        await getUserEv.waitForMessage((m) => m.includes('"connected"'));

        vi.spyOn(authServer, 'verifyAccessToken').mockResolvedValueOnce({
          userId: ownerId,
          email: `${ownerId}@example.com`,
        });
        const logoutWait1: Promise<unknown>[] = [];
        await logoutAction({
          request: new Request('https://synx.christran.io/logout?local=true', {
            method: 'POST',
            headers: {
              Cookie: `${AUTH_SESSION_COOKIE}=web-tok-post; ${AUTH_SESSION_ID_COOKIE}=${sidPost}`,
            },
          }),
          params: {},
          context: createProvider({ waitUntilCalls: logoutWait1 }),
          url: new URL('https://synx.christran.io/logout'),
          pattern: '/logout',
        });
        await Promise.all(logoutWait1);

        expect((await postUserEv.closedPromise).code).toBe(SYNC_WS_CLOSE_UNAUTHORIZED);
        expect((await postListEv.closedPromise).code).toBe(SYNC_WS_CLOSE_UNAUTHORIZED);
        await new Promise((r) => setTimeout(r, 20));
        expect(getUserEv.getClosed()).toBeNull();

        vi.spyOn(authServer, 'verifyAccessToken').mockResolvedValueOnce({
          userId: ownerId,
          email: `${ownerId}@example.com`,
        });
        const logoutWait2: Promise<unknown>[] = [];
        await logoutLoader({
          request: new Request('https://synx.christran.io/logout?local=true', {
            headers: {
              Cookie: `${AUTH_SESSION_COOKIE}=web-tok-get; ${AUTH_SESSION_ID_COOKIE}=${sidGet}`,
            },
          }),
          params: {},
          context: createProvider({ waitUntilCalls: logoutWait2 }),
          url: new URL('https://synx.christran.io/logout'),
          pattern: '/logout',
        });
        await Promise.all(logoutWait2);
        expect((await getUserEv.closedPromise).code).toBe(SYNC_WS_CLOSE_UNAUTHORIZED);
      } finally {
        const cleanupIds = [createdNewListId, tempSharedListId].filter(Boolean);
        if (cleanupIds.length > 0) {
          for (const id of cleanupIds) {
            await db.batch([
              db.prepare('DELETE FROM task_completions WHERE list_id = ?').bind(id),
              db.prepare('DELETE FROM pending_delete_requests WHERE list_id = ?').bind(id),
              db.prepare('DELETE FROM list_archives WHERE list_id = ?').bind(id),
              db.prepare('DELETE FROM list_activity WHERE list_id = ?').bind(id),
              db.prepare('DELETE FROM shared_list_access WHERE list_id = ?').bind(id),
              db.prepare('DELETE FROM todos WHERE list_id = ?').bind(id),
              db.prepare('DELETE FROM lists WHERE id = ?').bind(id),
            ]);
          }
        }
      }
    });
  });

  describe('Web quiet sync status & fetch X-sYnX-Client-Id helper', () => {
    it('resolves quiet sync status text cleanly', () => {
      expect(
        resolveWebSyncStatusText({
          isOnline: true,
          hasQueuedSaves: false,
          isReconnectingSlow: false,
        }),
      ).toBeNull();
      expect(
        resolveWebSyncStatusText({
          isOnline: false,
          hasQueuedSaves: true,
          isReconnectingSlow: true,
        }),
      ).toBe(SYNC_STATUS_OFFLINE_TEXT);
      expect(
        resolveWebSyncStatusText({
          isOnline: true,
          hasQueuedSaves: false,
          isReconnectingSlow: true,
        }),
      ).toBe(SYNC_STATUS_RECONNECTING_TEXT);
    });

    it('attaches X-sYnX-Client-Id on same-origin mutating fetch calls', async () => {
      const fetchCalls: Array<{ headers: Headers }> = [];
      const origWindow = (globalThis as { window?: unknown }).window;
      const mockWindow = {
        location: { href: 'https://synx.christran.io/list-1', origin: 'https://synx.christran.io' },
        fetch: vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
          fetchCalls.push({ headers: new Headers(init?.headers) });
          return new Response('ok');
        }),
      };
      (globalThis as { window?: unknown }).window = mockWindow;
      try {
        installWebSyncFetchHeader();
        const clientId = getWebSyncClientId();
        await mockWindow.fetch('/list-1', { method: 'POST' });
        await mockWindow.fetch('/list-1', { method: 'GET' });
        expect(fetchCalls).toHaveLength(2);
        expect(fetchCalls[0].headers.get(X_SYNX_CLIENT_ID_HEADER)).toBe(clientId);
        expect(fetchCalls[1].headers.get(X_SYNX_CLIENT_ID_HEADER)).toBeNull();
      } finally {
        (globalThis as { window?: unknown }).window = origWindow;
      }
    });
  });

  describe('ListSyncDO silent sync push throttle', () => {
    it('allows pushes when now moves backwards (non-monotonic clock) without indefinite suppression', async () => {
      const baseEnv = workerEnv;
      const stub = baseEnv.LIST_SYNC_DO.get(
        baseEnv.LIST_SYNC_DO.idFromName('sync-push-throttle:non-monotonic-test'),
      );

      // High urgency: initial claim at t=1_000_000, then non-monotonic clock jump back to 990_000
      await expect(
        stub.claimSilentSyncPushUsers({
          listId: 'list-clock-1',
          userIds: ['u-clock'],
          urgency: 'high',
          now: 1_000_000,
        }),
      ).resolves.toEqual(['u-clock']);

      await expect(
        stub.claimSilentSyncPushUsers({
          listId: 'list-clock-1',
          userIds: ['u-clock'],
          urgency: 'high',
          now: 990_000,
        }),
      ).resolves.toEqual(['u-clock']);

      // Monotonic 5s after the reset 990_000 is properly throttled within 15s window
      await expect(
        stub.claimSilentSyncPushUsers({
          listId: 'list-clock-1',
          userIds: ['u-clock'],
          urgency: 'high',
          now: 995_000,
        }),
      ).resolves.toEqual([]);

      // Normal urgency: non-monotonic clock jump back to 900_000 resets lastAnyAt instead of suppressing
      await expect(
        stub.claimSilentSyncPushUsers({
          listId: 'list-clock-1',
          userIds: ['u-clock'],
          urgency: 'normal',
          now: 900_000,
        }),
      ).resolves.toEqual(['u-clock']);

      await expect(
        stub.claimSilentSyncPushUsers({
          listId: 'list-clock-1',
          userIds: ['u-clock'],
          urgency: 'normal',
          now: 910_000,
        }),
      ).resolves.toEqual([]);
    });
  });
});
