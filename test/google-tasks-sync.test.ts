import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExecutionContext, env } from 'cloudflare:test';
import { RouterContextProvider } from 'react-router';
import { cloudflareContext } from '../backend/services/context.server';
import { encryptGoogleToken } from '../backend/services/google-crypto.server';
import {
  captureAndEnqueueListDelete,
  captureAndEnqueueTodoDeletes,
  clearGoogleAccessTokenCache,
  disconnectGoogleTasks,
  getGoogleTasksStatus,
  importGoogleTaskLists,
  processGoogleSyncCron,
  pullUserFromGoogle,
  pushListToGoogleWithOptions,
  scheduleGoogleTasksPushForList,
} from '../backend/services/google-tasks-sync.server';
import {
  MAX_ACCESS_TOKEN_CACHE_ENTRIES,
  openSyncSession,
} from '../backend/services/google-tasks-core.server';
import {
  parseSafeMobileReturnUri,
  resolveGoogleTasksReturnTo,
} from '../backend/api/v1/google-tasks.connect';
import { handleApiRequest } from '../backend/api/router';
import {
  GOOGLE_TASKS_CRON_PULL_INTERVAL_MS,
  GOOGLE_TASKS_DAILY_USER_QUOTA,
  GOOGLE_TASKS_PULL_COOLDOWN_MS,
} from '@synx/shared';

const TOKEN_KEY = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';
const TEST_USER = 'gt_user_1';
const OTHER_USER = 'gt_user_2';

function reqUrl(input: RequestInfo | URL): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
}

function parseJsonBody(body: BodyInit | null | undefined): Record<string, unknown> {
  const parsed: unknown = JSON.parse(typeof body === 'string' ? body : '{}');
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? Object.fromEntries(Object.entries(parsed))
    : {};
}

function readBodyString(body: BodyInit | null | undefined, field: string): string {
  const value = parseJsonBody(body)[field];
  return typeof value === 'string' ? value : '';
}

function readOptionalBodyString(
  body: BodyInit | null | undefined,
  field: string,
): string | null | undefined {
  const value = parseJsonBody(body)[field];
  return typeof value === 'string' || value === null ? value : undefined;
}

function makeFakeListSyncDo() {
  const userEvents: Array<{ channel: string; event: unknown }> = [];
  const idToName = new Map<string, string>();
  const ns = new Proxy(env.LIST_SYNC_DO, {
    get(target, prop) {
      if (prop === 'idFromName') {
        return (name: string) => {
          const id = target.idFromName(name);
          idToName.set(id.toString(), name);
          return id;
        };
      }
      if (prop === 'get') {
        return (id: DurableObjectId) => {
          const channel = idToName.get(id.toString()) ?? id.toString();
          return {
            broadcastUser: async (event: unknown) => {
              userEvents.push({ channel, event });
            },
            broadcast: async () => {},
            broadcastList: async () => {},
            enforceListAccess: async () => {},
            revokeSession: async () => {},
          };
        };
      }
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { ns, userEvents };
}

function makeGoogleEnv(overrides?: Partial<Env> & { ALLOW_DEV_TEST_AUTH?: string }): Env {
  return {
    ...env,
    DB: env.DB,
    GOOGLE_TASKS_CLIENT_ID: 'test-client-id',
    GOOGLE_TASKS_CLIENT_SECRET: 'test-client-secret',
    GOOGLE_TASKS_TOKEN_KEY: TOKEN_KEY,
    ...overrides,
  };
}

function makeCtx(): { ctx: ExecutionContext; flush: () => Promise<void> } {
  const promises: Promise<unknown>[] = [];
  const ctx = Object.assign(createExecutionContext(), {
    waitUntil(promise: Promise<unknown>) {
      promises.push(promise);
    },
  });
  return {
    ctx,
    flush: async () => {
      await Promise.allSettled(promises);
    },
  };
}

function createRepeatMockFetch(now: number, patchedPayloads: Array<Record<string, unknown>>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = reqUrl(input);
    const method = init?.method ?? 'GET';
    if (url.includes('oauth2.googleapis.com/token')) {
      return Response.json({ access_token: 'acc-1' });
    }
    if (url.includes('/lists/gl-rep/tasks?') && method === 'GET') {
      return Response.json({
        items: [
          {
            id: 'gt-rep',
            title: 'Vitamins',
            due: '2026-07-01T00:00:00.000Z',
            status: 'completed',
            updated: new Date(now + 1000).toISOString(),
            etag: 'e2',
          },
        ],
      });
    }
    if (url.includes('/lists/gl-rep/tasks/gt-rep') && method === 'GET') {
      return Response.json({
        id: 'gt-rep',
        title: 'Vitamins',
        notes: '⏰ 9:00 AM · Medium · Daily',
        status: 'completed',
      });
    }
    if (url.includes('/lists/gl-rep/tasks/gt-rep') && method === 'PATCH') {
      const body = parseJsonBody(init?.body);
      patchedPayloads.push(body);
      return Response.json({ id: 'gt-rep', etag: 'e3', ...body });
    }
    throw new Error(`Unexpected fetch: ${method} ${url}`);
  }) as typeof fetch;
}

async function seedConnection(
  userId: string = TEST_USER,
  overrides?: { lastPullAt?: number | null; dailyCount?: number; dailyDate?: string | null },
) {
  const enc = await encryptGoogleToken({ value: 'refresh-tok-123', secret: TOKEN_KEY });
  const now = Date.now();
  await env.DB.prepare(
    `INSERT OR REPLACE INTO google_connections (
       user_id, google_account_id, google_email, encrypted_refresh_token, scope,
       sync_enabled, needs_reconnect, last_sync_at, last_pull_at, last_pull_changed_at,
       last_error, last_error_at, daily_request_date, daily_request_count, connected_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, 1, 0, NULL, ?, NULL, NULL, NULL, ?, ?, ?, ?)`,
  )
    .bind(
      userId,
      `sub-${userId}`,
      `${userId}@example.com`,
      enc,
      'https://www.googleapis.com/auth/tasks',
      overrides?.lastPullAt ?? null,
      overrides?.dailyDate ?? null,
      overrides?.dailyCount ?? 0,
      now,
      now,
    )
    .run();
}

function createPushMockFetch(
  createdLists: string[],
  createdTasks: Array<{ title: string; notes?: string | null }>,
) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = reqUrl(input);
    if (url.includes('oauth2.googleapis.com/token'))
      return Response.json({ access_token: 'acc-1' });
    if (url.endsWith('/users/@me/lists') && init?.method === 'POST') {
      const title = readBodyString(init.body, 'title');
      createdLists.push(title);
      return Response.json({ id: `gl-${createdLists.length}`, title });
    }
    if (url.includes('/lists/gl-1/tasks') && init?.method === 'POST') {
      const title = readBodyString(init.body, 'title');
      const notes = readOptionalBodyString(init.body, 'notes');
      createdTasks.push({ title, notes });
      return Response.json({ id: 'gt-1', title, etag: 'e1' });
    }
    throw new Error(`Unexpected fetch: ${init?.method} ${url}`);
  }) as typeof fetch;
}

function createDeletePullMockFetch(now: number) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = reqUrl(input);
    if (url.includes('oauth2.googleapis.com/token'))
      return Response.json({ access_token: 'acc-1' });
    if (url.includes('/lists/gl-del/tasks')) {
      return Response.json({
        items: [{ id: 'gt-del', deleted: true, updated: new Date(now + 1000).toISOString() }],
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }) as typeof fetch;
}

function createImportMockFetch() {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = reqUrl(input);
    if (url.includes('oauth2.googleapis.com/token'))
      return Response.json({ access_token: 'acc-1' });
    if (url.includes('/users/@me/lists')) {
      return Response.json({
        items: [
          { id: 'gl-groc', title: 'Groceries' },
          { id: 'gl-skip', title: 'Other' },
        ],
      });
    }
    if (url.includes('/lists/gl-groc/tasks')) {
      return Response.json({
        items: [
          { id: 'gt-sub', title: 'Buy oat milk', parent: 'gt-parent', status: 'needsAction' },
          { id: 'gt-parent', title: 'Dairy aisle', status: 'needsAction' },
        ],
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }) as typeof fetch;
}

function createInvalidGrantMockFetch(calls: string[]) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = reqUrl(input);
    calls.push(url);
    if (url.includes('oauth2.googleapis.com/token')) {
      return Response.json(
        { error: 'invalid_grant', error_description: 'Token revoked' },
        { status: 400 },
      );
    }
    if (url.includes('oauth2.googleapis.com/revoke')) return new Response(null, { status: 200 });
    throw new Error(`Unexpected fetch: ${url}`);
  }) as typeof fetch;
}

function createRetryDeleteMockFetch(state: { failImmediate: boolean; deletedUrls: string[] }) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = reqUrl(input);
    if (url.includes('oauth2.googleapis.com/token')) {
      return Response.json({ access_token: 'acc-1', expires_in: 3600 });
    }
    if (init?.method === 'DELETE') {
      if (state.failImmediate) return new Response(null, { status: 503 });
      state.deletedUrls.push(url);
      return new Response(null, { status: 204 });
    }
    return Response.json({ items: [] });
  }) as typeof fetch;
}

function createTokenCountingFetch(state: { count: number }) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = reqUrl(input);
    if (url.includes('oauth2.googleapis.com/token')) {
      state.count += 1;
      return Response.json({ access_token: `acc-${state.count}`, expires_in: 3600 });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }) as typeof fetch;
}

async function getDailyRequestCount(userId: string): Promise<number | undefined> {
  const row = await env.DB.prepare(
    'SELECT daily_request_count FROM google_connections WHERE user_id = ?',
  )
    .bind(userId)
    .first<{ daily_request_count: number }>();
  return row?.daily_request_count;
}

async function seedPushLists(now: number) {
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO lists (id, name, owner_id, created_at, share_mode, is_wishlist) VALUES ('l-work', 'Work', ?, ?, 'private', 0)",
    ).bind(TEST_USER, now),
    env.DB.prepare(
      "INSERT INTO lists (id, name, owner_id, created_at, share_mode, is_wishlist) VALUES ('l-wish', 'Gifts', ?, ?, 'public_read', 1)",
    ).bind(TEST_USER, now),
    env.DB.prepare(
      "INSERT INTO lists (id, name, owner_id, created_at, share_mode, is_wishlist) VALUES ('l-arch', 'Old', ?, ?, 'private', 0)",
    ).bind(TEST_USER, now),
    env.DB.prepare(
      "INSERT INTO list_archives (user_id, list_id, archived_at) VALUES (?, 'l-arch', ?)",
    ).bind(TEST_USER, now),
    env.DB.prepare(
      "INSERT INTO lists (id, name, owner_id, created_at, share_mode, is_wishlist) VALUES ('l-other', 'Shared', ?, ?, 'public_edit', 0)",
    ).bind(OTHER_USER, now),
    env.DB.prepare(
      "INSERT INTO todos (id, list_id, text, completed, created_at, updated_at, priority, recurrence) VALUES ('t-1', 'l-work', 'Ship PR', 0, ?, ?, 'high', 'none')",
    ).bind(now, now),
  ]);
}

async function seedSyncedTask(opts: {
  listId: string;
  listName: string;
  googleListId: string;
  todoId: string;
  googleTaskId: string;
  text: string;
  now: number;
}) {
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO lists (id, name, owner_id, created_at, share_mode, is_wishlist) VALUES (?, ?, ?, ?, 'private', 0)",
    ).bind(opts.listId, opts.listName, TEST_USER, opts.now),
    env.DB.prepare(
      'INSERT INTO google_list_links (list_id, user_id, google_list_id, google_list_title, sync_enabled, is_imported) VALUES (?, ?, ?, ?, 1, 0)',
    ).bind(opts.listId, TEST_USER, opts.googleListId, `sYnX · ${opts.listName}`),
    env.DB.prepare(
      'INSERT INTO todos (id, list_id, text, completed, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)',
    ).bind(opts.todoId, opts.listId, opts.text, opts.now, opts.now),
    env.DB.prepare(
      'INSERT INTO google_task_links (todo_id, user_id, list_id, google_list_id, google_task_id, synced_text, synced_completed, last_synced_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
    ).bind(
      opts.todoId,
      TEST_USER,
      opts.listId,
      opts.googleListId,
      opts.googleTaskId,
      opts.text,
      opts.now,
    ),
  ]);
}

function matchOptInTaskPost(input: {
  url: string;
  init: RequestInit | undefined;
  createdTasks: Array<{ title: string; parent: string | null }>;
}): Response | null {
  if (!input.url.includes('/lists/gl-opt/tasks') || input.init?.method !== 'POST') return null;
  const title = readBodyString(input.init.body, 'title');
  input.createdTasks.push({
    title,
    parent: new URL(input.url).searchParams.get('parent'),
  });
  return Response.json({
    id: title === 'Grocery run' ? 'gt-parent' : 'gt-sub',
    title,
    etag: 'e1',
  });
}

function createOptInMockFetch(
  createdLists: string[],
  createdTasks: Array<{ title: string; parent: string | null }>,
) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = reqUrl(input);
    if (url.includes('oauth2.googleapis.com/token'))
      return Response.json({ access_token: 'acc-1' });
    if (url.endsWith('/users/@me/lists') && init?.method === 'POST') {
      const title = readBodyString(init.body, 'title');
      createdLists.push(title);
      return Response.json({ id: 'gl-opt', title });
    }
    const taskRes = matchOptInTaskPost({ url, init, createdTasks });
    if (taskRes) return taskRes;
    throw new Error(`Unexpected fetch: ${init?.method ?? 'GET'} ${url}`);
  }) as typeof fetch;
}

function matchRemoteDeleteGet(input: { url: string; method: string }): Response | null {
  if (input.method !== 'GET') return null;
  if (input.url.endsWith('/tasks/gt-gone') || input.url.endsWith('/tasks/gt-edited')) {
    return new Response(null, { status: 404 });
  }
  if (input.url.endsWith('/tasks/gt-tomb')) return Response.json({ id: 'gt-tomb', deleted: true });
  return null;
}

function createRemoteDeletePushMockFetch(reinsertedTitles: string[]) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = reqUrl(input);
    const method = init?.method ?? 'GET';
    if (url.includes('oauth2.googleapis.com/token'))
      return Response.json({ access_token: 'acc-1' });
    const getRes = matchRemoteDeleteGet({ url, method });
    if (getRes) return getRes;
    if (url.includes('/lists/gl-rdel/tasks') && method === 'POST') {
      const title = readBodyString(init?.body, 'title');
      reinsertedTitles.push(title);
      return Response.json({ id: 'gt-edited-new', title, etag: 'e2' });
    }
    throw new Error(`Unexpected fetch: ${method} ${url}`);
  }) as typeof fetch;
}

function createListRenameMockFetch(calls: Array<{ method: string; url: string; body?: string }>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = reqUrl(input);
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: typeof init?.body === 'string' ? init.body : undefined });
    if (url.includes('oauth2.googleapis.com/token'))
      return Response.json({ access_token: 'acc-1' });
    if (url.includes('/users/@me/lists/gl-ren') && method === 'PATCH') {
      return Response.json({ id: 'gl-ren', title: 'sYnX · New Name' });
    }
    throw new Error(`Unexpected fetch: ${method} ${url}`);
  }) as typeof fetch;
}

function createOAuthCallbackMockFetch() {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = reqUrl(input);
    if (url.includes('oauth2.googleapis.com/token')) {
      return Response.json({
        access_token: 'acc-1',
        refresh_token: 'ref-1',
        scope: 'https://www.googleapis.com/auth/tasks',
      });
    }
    if (url.includes('openidconnect.googleapis.com/v1/userinfo')) {
      return Response.json({ sub: 'sub-1', email: 'gt_user_1@example.com' });
    }
    return Response.json({ items: [] });
  }) as typeof fetch;
}

function extractStateCookie(res: Response): { pair: string; state: string } {
  const pair = (res.headers.get('Set-Cookie') ?? '').split(';')[0];
  return { pair, state: decodeURIComponent(pair.split('=')[1] ?? '') };
}

async function seedRemoteDeleteTestRows(now: number) {
  await seedSyncedTask({
    listId: 'l-rdel',
    listName: 'Chores',
    googleListId: 'gl-rdel',
    todoId: 't-gone',
    googleTaskId: 'gt-gone',
    text: 'Deleted in Google (404)',
    now,
  });
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO todos (id, list_id, text, completed, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)',
    ).bind('t-tomb', 'l-rdel', 'Deleted in Google (tombstone)', now, now),
    env.DB.prepare(
      'INSERT INTO google_task_links (todo_id, user_id, list_id, google_list_id, google_task_id, synced_text, synced_completed, last_synced_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
    ).bind(
      't-tomb',
      TEST_USER,
      'l-rdel',
      'gl-rdel',
      'gt-tomb',
      'Deleted in Google (tombstone)',
      now,
    ),
    env.DB.prepare(
      'INSERT INTO todos (id, list_id, text, completed, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)',
    ).bind('t-edited', 'l-rdel', 'Edited after sync', now, now + 5000),
    env.DB.prepare(
      'INSERT INTO google_task_links (todo_id, user_id, list_id, google_list_id, google_task_id, synced_text, synced_completed, last_synced_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)',
    ).bind('t-edited', TEST_USER, 'l-rdel', 'gl-rdel', 'gt-edited', 'Old title', now),
  ]);
}

describe('Google Tasks sync engine and API', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    clearGoogleAccessTokenCache();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM google_sync_queue'),
      env.DB.prepare('DELETE FROM google_task_links'),
      env.DB.prepare('DELETE FROM google_list_links'),
      env.DB.prepare('DELETE FROM google_oauth_states'),
      env.DB.prepare('DELETE FROM google_connections'),
      env.DB.prepare('DELETE FROM list_archives'),
      env.DB.prepare('DELETE FROM todos'),
      env.DB.prepare('DELETE FROM lists'),
      env.DB.prepare('DELETE FROM user_settings'),
    ]);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('returns 202 immediately on POST /api/v1/google-tasks/sync even when Google hangs or fails', async () => {
    await seedConnection();
    const { ctx } = makeCtx();
    const gEnv = makeGoogleEnv({ ALLOW_DEV_TEST_AUTH: 'true' });

    let rejectGoogle!: (err: Error) => void;
    const hanging = new Promise<Response>((_, reject) => {
      rejectGoogle = reject;
    });
    hanging.catch(() => {});
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = reqUrl(input);
      if (url.includes('oauth2.googleapis.com/token')) return hanging;
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    const routerCtx = new RouterContextProvider();
    routerCtx.set(cloudflareContext, { env: gEnv, ctx });
    const req = new Request('http://127.0.0.1:8788/api/v1/google-tasks/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer e2e_test_session:${encodeURIComponent(TEST_USER)}:gt_user_1%40example.com`,
      },
      body: JSON.stringify({ force: true }),
    });

    const start = Date.now();
    const res = await handleApiRequest(req, routerCtx);
    const elapsed = Date.now() - start;

    expect(res!.status).toBe(202);
    expect(await res!.json()).toEqual({ ok: true, queued: true });
    expect(elapsed).toBeLessThan(1000);
    rejectGoogle(new Error('Google timeout'));
    await new Promise((r) => setTimeout(r, 10));
  });

  it('pushes owned non-Wishlist non-archived lists and skips Wishlist, archived, and non-owned lists', async () => {
    await seedConnection();
    await seedPushLists(Date.now());

    const createdLists: string[] = [];
    const createdTasks: Array<{ title: string; notes?: string | null }> = [];
    globalThis.fetch = createPushMockFetch(createdLists, createdTasks);

    const gEnv = makeGoogleEnv();
    await pushListToGoogleWithOptions({
      db: env.DB,
      env: gEnv,
      userId: TEST_USER,
      listId: 'l-work',
      createIfMissing: true,
    });
    await pushListToGoogleWithOptions({
      db: env.DB,
      env: gEnv,
      userId: TEST_USER,
      listId: 'l-wish',
      createIfMissing: true,
    });
    await pushListToGoogleWithOptions({
      db: env.DB,
      env: gEnv,
      userId: TEST_USER,
      listId: 'l-arch',
      createIfMissing: true,
    });
    await pushListToGoogleWithOptions({
      db: env.DB,
      env: gEnv,
      userId: TEST_USER,
      listId: 'l-other',
      createIfMissing: true,
    });

    expect(createdLists).toEqual(['sYnX · Work']);
    expect(createdTasks).toHaveLength(1);
    expect(createdTasks[0].title).toBe('Ship PR');
    expect(createdTasks[0].notes).toContain('High');
  });

  it('pulls remote check-off on a repeating task, advances occurrence, and pushes updated due back', async () => {
    await seedConnection();
    const now = Date.UTC(2026, 6, 1, 16, 0, 0);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO user_settings (user_id, time_zone) VALUES (?, 'America/Los_Angeles')",
      ).bind(TEST_USER),
      env.DB.prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode, is_wishlist) VALUES ('l-rep', 'Habits', ?, ?, 'private', 0)",
      ).bind(TEST_USER, now),
      env.DB.prepare(
        "INSERT INTO google_list_links (list_id, user_id, google_list_id, google_list_title, sync_enabled, is_imported) VALUES ('l-rep', ?, 'gl-rep', 'sYnX · Habits', 1, 0)",
      ).bind(TEST_USER),
      env.DB.prepare(
        "INSERT INTO todos (id, list_id, text, completed, created_at, updated_at, priority, reminder_at, recurrence, recurrence_anchor_at) VALUES ('t-rep', 'l-rep', 'Vitamins', 0, ?, ?, 'medium', ?, 'daily', ?)",
      ).bind(now, now, now, now),
      env.DB.prepare(
        "INSERT INTO google_task_links (todo_id, user_id, list_id, google_list_id, google_task_id, etag, synced_text, synced_due_date, synced_completed, last_synced_at) VALUES ('t-rep', ?, 'l-rep', 'gl-rep', 'gt-rep', 'e1', 'Vitamins', '2026-07-01', 0, ?)",
      ).bind(TEST_USER, now),
    ]);

    const patchedPayloads: Array<Record<string, unknown>> = [];
    globalThis.fetch = createRepeatMockFetch(now, patchedPayloads);

    const { ctx, flush } = makeCtx();
    const res = await pullUserFromGoogle({
      db: env.DB,
      env: makeGoogleEnv(),
      ctx,
      userId: TEST_USER,
      force: true,
      now: now + 5000,
    });
    await flush();

    expect(res.changedListIds).toEqual(['l-rep']);
    const updated = await env.DB.prepare(
      "SELECT completed, reminder_at FROM todos WHERE id = 't-rep'",
    ).first<{ completed: number; reminder_at: number }>();
    expect(updated?.completed).toBe(0);
    expect(updated!.reminder_at).toBeGreaterThan(now);
    expect(patchedPayloads).toHaveLength(1);
    expect(patchedPayloads[0].status).toBe('needsAction');
    expect(String(patchedPayloads[0].due)).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/);
    expect(String(patchedPayloads[0].due) > '2026-07-01T00:00:00.000Z').toBe(true);
  });

  it('deletes a synced task in sYnX when deleted in Google Tasks', async () => {
    await seedConnection();
    const now = Date.now();
    await seedSyncedTask({
      listId: 'l-del',
      listName: 'Inbox',
      googleListId: 'gl-del',
      todoId: 't-del',
      googleTaskId: 'gt-del',
      text: 'Old item',
      now,
    });
    globalThis.fetch = createDeletePullMockFetch(now);

    const { ctx, flush } = makeCtx();
    await pullUserFromGoogle({
      db: env.DB,
      env: makeGoogleEnv(),
      ctx,
      userId: TEST_USER,
      force: true,
      now: now + 5000,
    });
    await flush();
    expect(await env.DB.prepare("SELECT id FROM todos WHERE id = 't-del'").first()).toBeNull();
  });

  it('imports selected Google task lists with subtasks and marks is_imported = 1', async () => {
    await seedConnection();
    const now = Date.now();
    globalThis.fetch = createImportMockFetch();

    const { ctx, flush } = makeCtx();
    const result = await importGoogleTaskLists({
      db: env.DB,
      env: makeGoogleEnv(),
      ctx,
      userId: TEST_USER,
      googleListIds: ['gl-groc'],
      now,
    });
    await flush();

    expect(result.importedListIds).toHaveLength(1);
    expect(result.importedTaskCount).toBe(2);
    const listLink = await env.DB.prepare(
      'SELECT is_imported, google_list_id FROM google_list_links WHERE list_id = ?',
    )
      .bind(result.importedListIds[0])
      .first<{ is_imported: number; google_list_id: string }>();
    expect(listLink).toEqual({ is_imported: 1, google_list_id: 'gl-groc' });

    const tasks = await env.DB.prepare('SELECT id, text, parent_id FROM todos WHERE list_id = ?')
      .bind(result.importedListIds[0])
      .all<{ id: string; text: string; parent_id: string | null }>();
    const parent = tasks.results.find((t) => t.text === 'Dairy aisle');
    const child = tasks.results.find((t) => t.text === 'Buy oat milk');
    expect(parent?.parent_id).toBeNull();
    expect(child?.parent_id).toBe(parent?.id);
  });

  it('flags needs_reconnect on invalid_grant and clears links + revokes token on disconnect', async () => {
    await seedConnection();
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO lists (id, name, owner_id, created_at) VALUES ('l-1', 'Work', ?, ?)",
      ).bind(TEST_USER, now),
      env.DB.prepare(
        "INSERT INTO google_list_links (list_id, user_id, google_list_id, google_list_title) VALUES ('l-1', ?, 'gl-1', 'sYnX · Work')",
      ).bind(TEST_USER),
    ]);

    const calls: string[] = [];
    globalThis.fetch = createInvalidGrantMockFetch(calls);

    const { ctx } = makeCtx();
    await pullUserFromGoogle({
      db: env.DB,
      env: makeGoogleEnv(),
      ctx,
      userId: TEST_USER,
      force: true,
      now,
    });
    const status = await getGoogleTasksStatus({
      db: env.DB,
      env: makeGoogleEnv(),
      userId: TEST_USER,
      now,
    });
    expect(status.needsReconnect).toBe(true);
    expect(status.lastError).toContain('Token revoked');

    await disconnectGoogleTasks({ db: env.DB, env: makeGoogleEnv(), userId: TEST_USER });
    expect(calls.some((u) => u.includes('oauth2.googleapis.com/revoke'))).toBe(true);
    expect(
      (await getGoogleTasksStatus({ db: env.DB, env: makeGoogleEnv(), userId: TEST_USER, now }))
        .connected,
    ).toBe(false);
    const links = await env.DB.prepare(
      'SELECT COUNT(*) AS c FROM google_list_links WHERE user_id = ?',
    )
      .bind(TEST_USER)
      .first<{ c: number }>();
    expect(links?.c).toBe(0);
  });

  it('enforces per-user daily quota and retries queued deletes via cron', async () => {
    const now = Date.UTC(2026, 5, 15, 12, 0, 0);
    const today = new Date(now).toISOString().slice(0, 10);
    await seedConnection(TEST_USER, {
      dailyCount: GOOGLE_TASKS_DAILY_USER_QUOTA,
      dailyDate: today,
    });
    globalThis.fetch = vi.fn(async () => {
      throw new Error('Should not call Google when daily quota is exhausted');
    }) as typeof fetch;

    const { ctx } = makeCtx();
    const quotaRes = await pullUserFromGoogle({
      db: env.DB,
      env: makeGoogleEnv(),
      ctx,
      userId: TEST_USER,
      force: true,
      now,
    });
    expect(quotaRes.skippedReason).toBe('error');

    await env.DB.prepare('UPDATE google_connections SET daily_request_count = 0 WHERE user_id = ?')
      .bind(TEST_USER)
      .run();
    await seedSyncedTask({
      listId: 'l-c',
      listName: 'Cron',
      googleListId: 'gl-c',
      todoId: 't-c',
      googleTaskId: 'gt-c',
      text: 'Gone',
      now,
    });

    const retryState = { failImmediate: true, deletedUrls: [] as string[] };
    globalThis.fetch = createRetryDeleteMockFetch(retryState);
    const gEnv = makeGoogleEnv();
    await captureAndEnqueueTodoDeletes({ db: env.DB, ctx: null, env: gEnv, todoIds: ['t-c'], now });
    await captureAndEnqueueListDelete({ db: env.DB, ctx: null, env: gEnv, listId: 'l-c', now });
    await new Promise((r) => setTimeout(r, 20));
    retryState.failImmediate = false;
    const cronRes = await processGoogleSyncCron({
      db: env.DB,
      env: gEnv,
      ctx,
      now: now + 1000,
      pruneOAuthStates: true,
    });
    expect(cronRes.queueProcessed).toBeGreaterThanOrEqual(2);
    expect(retryState.deletedUrls.some((u) => u.includes('/tasks/gt-c'))).toBe(true);
    expect(retryState.deletedUrls.some((u) => u.includes('/users/@me/lists/gl-c'))).toBe(true);
  });

  it('uses a 30-second Google Tasks pull cooldown and 30-minute cron interval', () => {
    expect(GOOGLE_TASKS_PULL_COOLDOWN_MS).toBe(30_000);
    expect(GOOGLE_TASKS_CRON_PULL_INTERVAL_MS).toBe(30 * 60 * 1000);
  });

  it('reuses cached access tokens without charging daily quota for OAuth token refreshes', async () => {
    await seedConnection();
    const tokenState = { count: 0 };
    globalThis.fetch = createTokenCountingFetch(tokenState);

    const baseNow = Date.UTC(2026, 11, 29, 20, 0, 0);
    const openAt = (offsetMs: number) =>
      openSyncSession({ db: env.DB, env: makeGoogleEnv(), now: baseNow + offsetMs }, TEST_USER);

    expect((await openAt(0))?.accessToken).toBe('acc-1');
    expect(tokenState.count).toBe(1);
    expect(await getDailyRequestCount(TEST_USER)).toBe(0);

    expect((await openAt(58 * 60 * 1000))?.accessToken).toBe('acc-1');
    expect(tokenState.count).toBe(1);

    expect((await openAt(59 * 60 * 1000))?.accessToken).toBe('acc-2');
    expect(tokenState.count).toBe(2);

    clearGoogleAccessTokenCache(TEST_USER);
    expect((await openAt(59 * 60 * 1000 + 1000))?.accessToken).toBe('acc-3');
    expect(tokenState.count).toBe(3);
    expect(await getDailyRequestCount(TEST_USER)).toBe(0);
  });

  it('clears cached access tokens when disconnecting Google Tasks', async () => {
    await seedConnection();
    let tokenFetchCount = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = reqUrl(input);
      if (url.includes('oauth2.googleapis.com/token')) {
        tokenFetchCount += 1;
        return Response.json({ access_token: `acc-${tokenFetchCount}`, expires_in: 3600 });
      }
      if (url.includes('oauth2.googleapis.com/revoke')) {
        return new Response(null, { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    const now = Date.UTC(2026, 11, 29, 20, 0, 0);
    await openSyncSession({ db: env.DB, env: makeGoogleEnv(), now }, TEST_USER);
    expect(tokenFetchCount).toBe(1);

    await disconnectGoogleTasks({ db: env.DB, env: makeGoogleEnv(), userId: TEST_USER });
    await seedConnection();
    const afterReconnect = await openSyncSession(
      { db: env.DB, env: makeGoogleEnv(), now: now + 1000 },
      TEST_USER,
    );
    expect(afterReconnect?.accessToken).toBe('acc-2');
    expect(tokenFetchCount).toBe(2);
  });

  it('prunes expired entries and evicts the oldest entry when the token cache hits its bound', async () => {
    const enc = await encryptGoogleToken({ value: 'refresh-tok-cap', secret: TOKEN_KEY });
    const fakeConn = {
      encrypted_refresh_token: enc,
      sync_enabled: 1,
      needs_reconnect: 0,
      daily_request_date: null,
      daily_request_count: 0,
      time_zone: 'UTC',
    };
    const fakeDb = new Proxy(env.DB, {
      get(target, prop, receiver) {
        if (prop === 'prepare') {
          return () => ({ bind: () => ({ first: async () => fakeConn }) });
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    let calls = 0;
    globalThis.fetch = vi.fn(async () =>
      Response.json({ access_token: `cap-${++calls}`, expires_in: calls === 1 ? 300 : 3600 }),
    ) as typeof fetch;
    const baseNow = Date.UTC(2026, 11, 29, 20, 0, 0);
    const later = baseNow + 6 * 60 * 1000;
    const open = (userId: string, now: number) =>
      openSyncSession({ db: fakeDb, env: makeGoogleEnv(), now }, userId);
    for (let i = 0; i < MAX_ACCESS_TOKEN_CACHE_ENTRIES; i++) await open(`cap-u-${i}`, baseNow);
    await open('cap-new-1', later);
    expect((await open('cap-u-1', later))?.accessToken).toBe('cap-2');
    await open('cap-new-2', later);
    expect((await open('cap-u-1', later))?.accessToken).toBe(
      `cap-${MAX_ACCESS_TOKEN_CACHE_ENTRIES + 3}`,
    );
  });

  it('redirects mobile OAuth callback to validated synx:// URI and rejects untrusted schemes', async () => {
    expect(parseSafeMobileReturnUri('synx://settings/google-tasks')).toBe(
      'synx://settings/google-tasks',
    );
    expect(parseSafeMobileReturnUri('https://evil.example/phish')).toBeUndefined();
    expect(parseSafeMobileReturnUri('javascript:alert(1)')).toBeUndefined();
    expect(parseSafeMobileReturnUri('//evil.example/path')).toBeUndefined();
    expect(parseSafeMobileReturnUri('synx://user:pass@settings/google-tasks')).toBeUndefined();
    expect(parseSafeMobileReturnUri('synx://settings\\google-tasks')).toBeUndefined();
    expect(
      resolveGoogleTasksReturnTo({ source: 'mobile', rawReturnTo: 'https://evil.example/steal' }),
    ).toBe('synx://settings/google-tasks');

    const { ctx, flush } = makeCtx();
    const gEnv = makeGoogleEnv({ ALLOW_DEV_TEST_AUTH: 'true' });
    const authHeader = `Bearer e2e_test_session:${encodeURIComponent(TEST_USER)}:gt_user_1%40example.com`;
    const routerCtx = new RouterContextProvider();
    routerCtx.set(cloudflareContext, { env: gEnv, ctx });

    const connectRes = await handleApiRequest(
      new Request(
        'http://127.0.0.1:8788/api/v1/google-tasks/connect?source=mobile&returnTo=https%3A%2F%2Fevil.example%2Fphish&format=json',
        { headers: { Authorization: authHeader } },
      ),
      routerCtx,
    );
    expect(connectRes!.status).toBe(200);
    const { pair, state } = extractStateCookie(connectRes!);
    const savedState = await env.DB.prepare(
      'SELECT return_to FROM google_oauth_states WHERE state = ?',
    )
      .bind(state)
      .first<{ return_to: string }>();
    expect(savedState?.return_to).toBe('synx://settings/google-tasks');

    globalThis.fetch = createOAuthCallbackMockFetch();
    const cbRes = await handleApiRequest(
      new Request(
        `http://127.0.0.1:8788/api/v1/google-tasks/callback?code=auth-code&state=${encodeURIComponent(state)}`,
        { headers: { Authorization: authHeader, Cookie: pair } },
      ),
      routerCtx,
    );
    await flush();
    expect(cbRes!.status).toBe(302);
    expect(cbRes!.headers.get('Location')).toBe(
      'synx://settings/google-tasks?google_tasks=connected',
    );
    expect(cbRes!.headers.get('Cache-Control')).toBe('no-store');
    expect(cbRes!.headers.get('X-Frame-Options')).toBe('DENY');

    const errConnectRes = await handleApiRequest(
      new Request('http://127.0.0.1:8788/api/v1/google-tasks/connect?source=mobile&format=json', {
        headers: { Authorization: authHeader },
      }),
      routerCtx,
    );
    const errCookie = extractStateCookie(errConnectRes!);
    const errCbRes = await handleApiRequest(
      new Request(
        `http://127.0.0.1:8788/api/v1/google-tasks/callback?error=access_denied&state=${encodeURIComponent(errCookie.state)}`,
        { headers: { Cookie: errCookie.pair } },
      ),
      routerCtx,
    );
    expect(errCbRes!.status).toBe(302);
    expect(errCbRes!.headers.get('Location')).toBe(
      'synx://settings/google-tasks?google_tasks=error&google_tasks_error=access_denied',
    );
  });

  it('keeps unlinked lists opt-in on connect and pushes existing tasks + subtasks when enabled', async () => {
    await seedConnection();
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode, is_wishlist) VALUES ('l-opt', 'Errands', ?, ?, 'private', 0)",
      ).bind(TEST_USER, now),
      env.DB.prepare(
        "INSERT INTO todos (id, list_id, text, completed, created_at, updated_at, parent_id) VALUES ('t-parent', 'l-opt', 'Grocery run', 0, ?, ?, NULL)",
      ).bind(now, now),
      env.DB.prepare(
        "INSERT INTO todos (id, list_id, text, completed, created_at, updated_at, parent_id) VALUES ('t-sub', 'l-opt', 'Buy apples', 0, ?, ?, 't-parent')",
      ).bind(now + 10, now + 10),
    ]);

    const createdLists: string[] = [];
    const createdTasks: Array<{ title: string; parent: string | null }> = [];
    globalThis.fetch = createOptInMockFetch(createdLists, createdTasks);

    const { ctx, flush } = makeCtx();
    const gEnv = makeGoogleEnv({ ALLOW_DEV_TEST_AUTH: 'true' });
    await pullUserFromGoogle({ db: env.DB, env: gEnv, ctx, userId: TEST_USER, force: true, now });
    scheduleGoogleTasksPushForList(ctx, gEnv, { listId: 'l-opt', ownerId: TEST_USER });
    await flush();

    expect(createdLists).toHaveLength(0);
    const beforeStatus = await getGoogleTasksStatus({ db: env.DB, env: gEnv, userId: TEST_USER });
    expect(beforeStatus.lists.find((l) => l.listId === 'l-opt')?.syncEnabled).toBe(false);
    expect(beforeStatus.lists.find((l) => l.listId === 'l-opt')?.linked).toBe(false);

    const routerCtx = new RouterContextProvider();
    routerCtx.set(cloudflareContext, { env: gEnv, ctx });
    const enableRes = await handleApiRequest(
      new Request('http://127.0.0.1:8788/api/v1/google-tasks/settings', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer e2e_test_session:${encodeURIComponent(TEST_USER)}:gt_user_1%40example.com`,
        },
        body: JSON.stringify({ listSync: { listId: 'l-opt', enabled: true } }),
      }),
      routerCtx,
    );
    expect(enableRes!.status).toBe(200);
    const immediateBody = await enableRes!.json<{
      lists: Array<{ listId: string; syncEnabled: boolean }>;
    }>();
    expect(immediateBody.lists.find((l) => l.listId === 'l-opt')?.syncEnabled).toBe(true);

    await flush();
    expect(createdLists).toEqual(['sYnX · Errands']);
    expect(createdTasks).toEqual([
      { title: 'Grocery run', parent: null },
      { title: 'Buy apples', parent: 'gt-parent' },
    ]);
  });

  it('respects remote deletions on push unless modified locally after last sync', async () => {
    await seedConnection();
    await seedRemoteDeleteTestRows(Date.now());

    const reinsertedTitles: string[] = [];
    globalThis.fetch = createRemoteDeletePushMockFetch(reinsertedTitles);

    const { ctx, flush } = makeCtx();
    await pushListToGoogleWithOptions({
      db: env.DB,
      env: makeGoogleEnv(),
      userId: TEST_USER,
      listId: 'l-rdel',
      ctx,
    });
    await flush();

    expect(await env.DB.prepare("SELECT id FROM todos WHERE id = 't-gone'").first()).toBeNull();
    expect(await env.DB.prepare("SELECT id FROM todos WHERE id = 't-tomb'").first()).toBeNull();
    expect(
      await env.DB.prepare(
        "SELECT todo_id FROM google_task_links WHERE todo_id = 't-gone'",
      ).first(),
    ).toBeNull();
    expect(
      await env.DB.prepare(
        "SELECT todo_id FROM google_task_links WHERE todo_id = 't-tomb'",
      ).first(),
    ).toBeNull();
    expect(
      await env.DB.prepare("SELECT id FROM todos WHERE id = 't-edited'").first(),
    ).not.toBeNull();
    expect(reinsertedTitles).toEqual(['Edited after sync']);
  });

  it('only patches the Google Task list title when a synced list is renamed', async () => {
    await seedConnection();
    await seedSyncedTask({
      listId: 'l-ren',
      listName: 'New Name',
      googleListId: 'gl-ren',
      todoId: 't-ren-1',
      googleTaskId: 'gt-ren-1',
      text: 'Unchanged task',
      now: Date.now(),
    });
    await env.DB.prepare(
      "UPDATE google_list_links SET google_list_title = 'sYnX · Old Name' WHERE list_id = 'l-ren'",
    ).run();

    const calls: Array<{ method: string; url: string; body?: string }> = [];
    globalThis.fetch = createListRenameMockFetch(calls);

    const { ctx, flush } = makeCtx();
    scheduleGoogleTasksPushForList(ctx, makeGoogleEnv(), {
      listId: 'l-ren',
      ownerId: TEST_USER,
      reason: 'list_renamed',
    });
    await flush();

    const patchCall = calls.find(
      (c) => c.method === 'PATCH' && c.url.includes('/users/@me/lists/gl-ren'),
    );
    expect(patchCall).toBeDefined();
    expect(JSON.parse(patchCall!.body ?? '{}')).toEqual({ title: 'sYnX · New Name' });
    expect(calls.some((c) => c.url.includes('/lists/gl-ren/tasks'))).toBe(false);
  });

  it('broadcasts google_tasks_changed on connect and settings updates', async () => {
    const { ns, userEvents } = makeFakeListSyncDo();
    const { ctx, flush } = makeCtx();
    const gEnv = makeGoogleEnv({ ALLOW_DEV_TEST_AUTH: 'true', LIST_SYNC_DO: ns });
    const authHeader = `Bearer e2e_test_session:${encodeURIComponent(TEST_USER)}:gt_user_1%40example.com`;
    const routerCtx = new RouterContextProvider();
    routerCtx.set(cloudflareContext, { env: gEnv, ctx });

    const connectRes = await handleApiRequest(
      new Request('http://127.0.0.1:8788/api/v1/google-tasks/connect?source=mobile&format=json', {
        headers: { Authorization: authHeader },
      }),
      routerCtx,
    );
    const { pair, state } = extractStateCookie(connectRes!);
    globalThis.fetch = createOAuthCallbackMockFetch();
    const cbRes = await handleApiRequest(
      new Request(
        `http://127.0.0.1:8788/api/v1/google-tasks/callback?code=c1&state=${encodeURIComponent(state)}`,
        { headers: { Authorization: authHeader, Cookie: pair } },
      ),
      routerCtx,
    );
    expect(cbRes!.status).toBe(302);
    await flush();
    expect(userEvents).toEqual([
      { channel: `user:${TEST_USER}`, event: { type: 'google_tasks_changed' } },
    ]);

    await env.DB.prepare(
      "INSERT INTO lists (id, name, owner_id, created_at, share_mode, is_wishlist) VALUES ('l-ws', 'Sync', ?, ?, 'private', 0)",
    )
      .bind(TEST_USER, Date.now())
      .run();
    const globalRes = await handleApiRequest(
      new Request('http://127.0.0.1:8788/api/v1/google-tasks/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: authHeader },
        body: JSON.stringify({ syncEnabled: false }),
      }),
      routerCtx,
    );
    expect(globalRes!.status).toBe(200);
    await flush();
    expect(userEvents).toHaveLength(2);

    const listRes = await handleApiRequest(
      new Request('http://127.0.0.1:8788/api/v1/google-tasks/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: authHeader },
        body: JSON.stringify({ listSync: { listId: 'l-ws', enabled: false } }),
      }),
      routerCtx,
    );
    expect(listRes!.status).toBe(200);
    await flush();
    expect(userEvents).toHaveLength(3);
  });

  it('broadcasts google_tasks_changed on import and disconnect', async () => {
    await seedConnection();
    const { ns, userEvents } = makeFakeListSyncDo();
    const { ctx, flush } = makeCtx();
    const gEnv = makeGoogleEnv({ ALLOW_DEV_TEST_AUTH: 'true', LIST_SYNC_DO: ns });
    const authHeader = `Bearer e2e_test_session:${encodeURIComponent(TEST_USER)}:gt_user_1%40example.com`;
    const routerCtx = new RouterContextProvider();
    routerCtx.set(cloudflareContext, { env: gEnv, ctx });

    globalThis.fetch = createImportMockFetch();
    const importRes = await handleApiRequest(
      new Request('http://127.0.0.1:8788/api/v1/google-tasks/import-lists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authHeader },
        body: JSON.stringify({ googleListIds: ['gl-groc'] }),
      }),
      routerCtx,
    );
    expect(importRes!.status).toBe(200);
    await flush();
    const gtEvents = () =>
      userEvents.filter(
        (e) =>
          e.channel === `user:${TEST_USER}` &&
          typeof e.event === 'object' &&
          e.event !== null &&
          'type' in e.event &&
          e.event.type === 'google_tasks_changed',
      );
    expect(gtEvents()).toHaveLength(1);

    globalThis.fetch = createInvalidGrantMockFetch([]);
    const discRes = await handleApiRequest(
      new Request('http://127.0.0.1:8788/api/v1/google-tasks/disconnect', {
        method: 'DELETE',
        headers: { Authorization: authHeader },
      }),
      routerCtx,
    );
    expect(discRes!.status).toBe(200);
    await flush();
    expect(gtEvents()).toHaveLength(2);
  });
});
