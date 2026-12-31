import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { env } from 'cloudflare:test';
import type { ApiRouteArgs } from '../backend/api/types';
import { loader as todosLoader } from '../backend/api/v1/todos';
import { loader as listsLoader, action as listsAction } from '../backend/api/v1/lists';
import { action as listByIdAction } from '../backend/api/v1/lists.$id';
import { action as shareModeAction } from '../backend/api/v1/lists.$id.share-mode';
import { loader as deleteRequestsLoader } from '../backend/api/v1/delete-requests';
import { action as settingsAction } from '../backend/api/v1/settings';
import { loader as todoCompletionsLoader } from '../backend/api/v1/todos.$id.completions';
import { action as markReminderSentAction } from '../backend/api/v1/todos.$id.mark-reminder-sent';
import { action as reorderAction } from '../backend/api/v1/todos.reorder';
import { action as rescheduleOverdueAction } from '../backend/api/v1/todos.reschedule-overdue';
import { listActivityForOwner } from '../backend/services/list-activity.server';
import { pendingTaskDeleteIdsForLists } from '../backend/services/pending-deletes.server';
import { getArchivedListMap } from '../backend/services/list-archives.server';
import {
  getTodoWithListAccess,
  isTodoReminderOwnerRow,
} from '../backend/services/api-helpers.server';
import { TodoManager } from '../backend/services/to-do-manager';

let mockUser: { userId: string; email: string; token: string } | null = null;

vi.mock('../backend/services/auth.server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../backend/services/auth.server')>();
  return {
    ...actual,
    verifyBearerToken: vi.fn(async () => mockUser),
  };
});

interface RoundTripCounter {
  batchCalls: number;
  singleCalls: number;
  batchSizes: number[];
  batchRowCounts: number[][];
  totalRoundTrips: () => number;
  reset: () => void;
}

function createCountingD1(rawDb: D1Database): { db: D1Database; stats: RoundTripCounter } {
  const rawStmtMap = new WeakMap<object, D1PreparedStatement>();
  const stats: RoundTripCounter = {
    batchCalls: 0,
    singleCalls: 0,
    batchSizes: [],
    batchRowCounts: [],
    totalRoundTrips: () => stats.batchCalls + stats.singleCalls,
    reset: () => {
      stats.batchCalls = 0;
      stats.singleCalls = 0;
      stats.batchSizes = [];
      stats.batchRowCounts = [];
    },
  };

  const countedMethods = new Set<PropertyKey>(['all', 'first', 'run']);

  function wrapStatement(stmt: D1PreparedStatement): D1PreparedStatement {
    const proxy = new Proxy(stmt, {
      get(target, prop) {
        if (prop === 'bind') {
          return (...values: unknown[]) => wrapStatement(target.bind(...values));
        }
        if (countedMethods.has(prop)) {
          return async (...args: unknown[]) => {
            stats.singleCalls++;
            const fn = Reflect.get(target, prop, target);
            if (typeof fn !== 'function') {
              throw new Error(`Expected D1PreparedStatement.${String(prop)} to be a function`);
            }
            return Reflect.apply(fn, target, args);
          };
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    rawStmtMap.set(proxy, stmt);
    return proxy;
  }

  const db = new Proxy(rawDb, {
    get(target, prop) {
      if (prop === 'prepare') return (query: string) => wrapStatement(target.prepare(query));
      if (prop === 'batch') {
        return async (statements: D1PreparedStatement[]) => {
          stats.batchCalls++;
          stats.batchSizes.push(statements.length);
          const unwrapped = statements.map((s) => rawStmtMap.get(s) ?? s);
          const results = await target.batch(unwrapped);
          stats.batchRowCounts.push(
            results.map((r) => (Array.isArray(r.results) ? r.results.length : 0)),
          );
          return results;
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  return { db, stats };
}

function makeLoaderArgs<
  P extends Record<string, string | undefined> = Record<string, string | undefined>,
>(url: string, db: D1Database, params?: P): ApiRouteArgs<P>;
function makeLoaderArgs(
  url: string,
  db: D1Database,
  params: Record<string, string | undefined> = {},
): ApiRouteArgs {
  return {
    request: new Request(url, {
      headers: mockUser ? { Authorization: 'Bearer test-token' } : {},
    }),
    params,
    context: { cloudflare: { env: { ...env, DB: db } } },
  };
}

function makeActionArgs<P extends Record<string, string> = Record<string, string>>(opts: {
  url: string;
  method: string;
  db: D1Database;
  body?: Record<string, unknown>;
  params: P;
}): ApiRouteArgs<P>;
function makeActionArgs(opts: {
  url: string;
  method: string;
  db: D1Database;
  body?: Record<string, unknown>;
  params?: Record<string, string>;
}): ApiRouteArgs<Record<string, string>>;
function makeActionArgs(opts: {
  url: string;
  method: string;
  db: D1Database;
  body?: Record<string, unknown>;
  params?: Record<string, string>;
}): ApiRouteArgs<Record<string, string>> {
  return {
    request: new Request(opts.url, {
      method: opts.method,
      headers: {
        ...(mockUser ? { Authorization: 'Bearer test-token' } : {}),
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
    }),
    params: opts.params ?? {},
    context: { cloudflare: { env: { ...env, DB: opts.db } } },
  };
}

const OWNER = 'batch-owner';
const OTHER = 'batch-other';
const GUEST_ID = 'guest_11111111-2222-3333-4444-555555555555';

async function seedLists(rawDb: D1Database, now: number) {
  const insertList =
    'INSERT INTO lists (id, name, owner_id, created_at, share_mode, revision, is_wishlist, hide_claims_from_owner) VALUES (?, ?, ?, ?, ?, ?, ?, ?)';
  await rawDb.batch([
    rawDb
      .prepare('INSERT INTO user_settings (user_id, email, display_name) VALUES (?, ?, ?)')
      .bind(OWNER, 'owner@example.com', 'Owner Display'),
    rawDb.prepare(insertList).bind('list-priv', 'Private List', OWNER, now, 'private', 3, 0, 1),
    rawDb
      .prepare(insertList)
      .bind('list-shared', 'Shared List', OTHER, now - 10, 'public_edit', 5, 0, 1),
    rawDb
      .prepare(insertList)
      .bind('list-wish', 'Birthday Wishlist', OWNER, now - 20, 'public_read', 2, 1, 1),
    rawDb
      .prepare(insertList)
      .bind('list-archived', 'Archived List', OWNER, now - 30, 'private', 1, 0, 1),
    rawDb.prepare(insertList).bind('list-empty', 'Empty List', OWNER, now - 40, 'private', 0, 0, 1),
    rawDb
      .prepare('INSERT INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)')
      .bind(OWNER, 'list-shared', now),
    rawDb
      .prepare('INSERT INTO list_archives (user_id, list_id, archived_at) VALUES (?, ?, ?)')
      .bind(OWNER, 'list-archived', now),
  ]);
}

async function seedTodosAndMetadata(rawDb: D1Database, now: number) {
  const insertPending =
    "INSERT INTO pending_delete_requests (id, list_id, requester_id, target_type, target_id, created_at) VALUES (?, ?, ?, 'task', ?, ?)";
  await rawDb.batch([
    rawDb
      .prepare(
        'INSERT INTO todos (id, list_id, text, completed, created_at, sort_order, reminder_at) VALUES (?, ?, ?, 0, ?, 0, ?)',
      )
      .bind('t-priv-1', 'list-priv', 'Secret task', now, now - 86_400_000 * 2),
    rawDb
      .prepare(
        'INSERT INTO todos (id, list_id, text, completed, created_at, sort_order, created_by) VALUES (?, ?, ?, 0, ?, 0, ?)',
      )
      .bind('t-shared-1', 'list-shared', 'Shared task', now, OTHER),
    rawDb
      .prepare(
        'INSERT INTO todos (id, list_id, text, completed, created_at, sort_order, claimed_at, claimed_by_name) VALUES (?, ?, ?, 0, ?, 0, ?, ?)',
      )
      .bind('t-wish-1', 'list-wish', 'Headphones', now, now, 'Friend'),
    rawDb
      .prepare(
        'INSERT INTO todos (id, list_id, text, completed, created_at, sort_order) VALUES (?, ?, ?, 0, ?, 0)',
      )
      .bind('t-arch-1', 'list-archived', 'Old task', now),
    rawDb.prepare(insertPending).bind('pd-priv-1', 'list-priv', OTHER, 't-priv-1', now),
    rawDb.prepare(insertPending).bind('pd-shared-1', 'list-shared', OWNER, 't-shared-1', now),
    rawDb.prepare(insertPending).bind('pd-wish-1', 'list-wish', OTHER, 't-wish-1', now),
    rawDb
      .prepare(
        "INSERT INTO list_activity (id, list_id, action, actor_type, actor_id, summary, created_at) VALUES (?, ?, 'task_created', 'guest', ?, 'Guest note', ?)",
      )
      .bind('act-1', 'list-priv', GUEST_ID, now),
  ]);
}

async function expectBatchDeniedWithNoGatedRows(
  resPromise: Promise<Response>,
  stats: RoundTripCounter,
  expectedStatus: number,
  expectedCounts: number[][],
) {
  const res = await resPromise;
  expect(res.status).toBe(expectedStatus);
  expect(stats.totalRoundTrips()).toBe(1);
  expect(stats.batchRowCounts).toEqual(expectedCounts);
  return res;
}

describe('batched D1 hot-path queries', () => {
  let rawDb: D1Database;
  let db: D1Database;
  let stats: RoundTripCounter;

  beforeEach(async () => {
    rawDb = env.DB;
    const wrapped = createCountingD1(rawDb);
    db = wrapped.db;
    stats = wrapped.stats;
    mockUser = { userId: OWNER, email: 'owner@example.com', token: 'tok' };
    const now = Date.now();
    await seedLists(rawDb, now);
    await seedTodosAndMetadata(rawDb, now);
  });

  afterEach(async () => {
    await rawDb.batch([
      rawDb.prepare('DELETE FROM task_completions'),
      rawDb.prepare('DELETE FROM pending_delete_requests'),
      rawDb.prepare('DELETE FROM list_activity'),
      rawDb.prepare('DELETE FROM shared_list_access'),
      rawDb.prepare('DELETE FROM list_archives'),
      rawDb.prepare('DELETE FROM todos'),
      rawDb.prepare('DELETE FROM lists'),
      rawDb.prepare('DELETE FROM user_settings'),
    ]);
  });

  describe('GET /api/v1/todos?listId=...', () => {
    it('loads list access, todos, and pending delete requests in 1 D1 batch round trip', async () => {
      const res = await todosLoader(
        makeLoaderArgs('https://synx.test/api/v1/todos?listId=list-priv', db),
      );
      expect(res.status).toBe(200);
      expect(stats.totalRoundTrips()).toBe(1);
      expect(stats.batchSizes).toEqual([3]);

      const data = await res.json<{
        success: boolean;
        todos: Array<{ id: string; pendingDelete: boolean; canDeleteDirectly: boolean }>;
        pendingDeleteRequests: Array<{ id: string; targetId: string; targetLabel: string }>;
        listRevision: number;
      }>();
      expect(data.success).toBe(true);
      expect(data.listRevision).toBe(3);
      expect(data.todos[0]).toMatchObject({
        id: 't-priv-1',
        pendingDelete: true,
        canDeleteDirectly: true,
      });
      expect(data.pendingDeleteRequests).toEqual([
        expect.objectContaining({
          id: 'pd-priv-1',
          targetId: 't-priv-1',
          targetLabel: 'Secret task',
        }),
      ]);
    });

    it('preserves todos whose legacy completed column is NULL in D1', async () => {
      await rawDb
        .prepare(
          'INSERT INTO todos (id, list_id, text, completed, created_at) VALUES (?, ?, ?, NULL, ?)',
        )
        .bind('t-priv-null-completed', 'list-priv', 'Legacy null completed', Date.now())
        .run();

      stats.reset();
      const res = await todosLoader(
        makeLoaderArgs('https://synx.test/api/v1/todos?listId=list-priv', db),
      );
      expect(res.status).toBe(200);
      const data = await res.json<{
        todos: Array<{ id: string; text: string; completed: boolean }>;
      }>();
      expect(data.todos).toContainEqual(
        expect.objectContaining({
          id: 't-priv-null-completed',
          text: 'Legacy null completed',
          completed: false,
        }),
      );
    });

    it('returns empty arrays for an empty list in 1 D1 batch round trip', async () => {
      const res = await todosLoader(
        makeLoaderArgs('https://synx.test/api/v1/todos?listId=list-empty', db),
      );
      expect(res.status).toBe(200);
      expect(stats.totalRoundTrips()).toBe(1);
      expect(await res.json()).toEqual({
        success: true,
        todos: [],
        pendingDeleteRequests: [],
        listRevision: 0,
      });
    });

    it('rejects unauthorized callers and missing lists with 0 gated rows', async () => {
      mockUser = { userId: OTHER, email: 'other@example.com', token: 'tok' };
      const denied = await expectBatchDeniedWithNoGatedRows(
        todosLoader(makeLoaderArgs('https://synx.test/api/v1/todos?listId=list-priv', db)),
        stats,
        403,
        [[1, 0, 0]],
      );
      expect(await denied.json()).toEqual({ error: 'Access denied to list' });

      stats.reset();
      await expectBatchDeniedWithNoGatedRows(
        todosLoader(makeLoaderArgs('https://synx.test/api/v1/todos?listId=does-not-exist', db)),
        stats,
        403,
        [[0, 0, 0]],
      );

      stats.reset();
      mockUser = null;
      await expectBatchDeniedWithNoGatedRows(
        todosLoader(makeLoaderArgs('https://synx.test/api/v1/todos?listId=list-priv', db)),
        stats,
        401,
        [[1, 0, 0]],
      );
    });

    it('serves anonymous callers on a public wishlist in 1 D1 batch without exposing delete requests', async () => {
      mockUser = null;
      const res = await todosLoader(
        makeLoaderArgs('https://synx.test/api/v1/todos?listId=list-wish', db),
      );
      expect(res.status).toBe(200);
      expect(stats.totalRoundTrips()).toBe(1);
      expect(stats.batchSizes).toEqual([3]);

      const data = await res.json<{
        todos: Array<{
          id: string;
          pendingDelete: boolean;
          isClaimed: boolean;
          claimedByName: string | null;
        }>;
        pendingDeleteRequests: unknown[];
      }>();
      expect(data.pendingDeleteRequests).toEqual([]);
      expect(data.todos[0]).toMatchObject({
        id: 't-wish-1',
        pendingDelete: true,
        isClaimed: true,
        claimedByName: 'Friend',
      });
    });
  });

  describe('GET /api/v1/todos?scope=all', () => {
    it('batches list discovery and todo/pending-delete reads into 2 D1 round trips', async () => {
      const res = await todosLoader(makeLoaderArgs('https://synx.test/api/v1/todos?scope=all', db));
      expect(res.status).toBe(200);
      expect(stats.totalRoundTrips()).toBe(2);
      expect(stats.singleCalls).toBe(0);

      const data = await res.json<{
        todos: Array<{ id: string; pendingDelete: boolean; isOwner: boolean }>;
      }>();
      expect(data.todos.map((t) => t.id).sort()).toEqual(['t-priv-1', 't-shared-1', 't-wish-1']);
      expect(data.todos.find((t) => t.id === 't-priv-1')?.pendingDelete).toBe(true);
      expect(data.todos.find((t) => t.id === 't-shared-1')?.isOwner).toBe(false);
    });

    it('uses 1 D1 round trip when the user has zero active lists', async () => {
      mockUser = { userId: 'brand-new-user', email: 'new@example.com', token: 'tok' };
      const res = await todosLoader(makeLoaderArgs('https://synx.test/api/v1/todos?scope=all', db));
      expect(res.status).toBe(200);
      expect(stats.totalRoundTrips()).toBe(1);
      expect(await res.json()).toEqual({ success: true, todos: [] });
    });
  });

  describe('GET and POST /api/v1/lists', () => {
    it('loads scope=all lists in 2 D1 batch round trips', async () => {
      const res = await listsLoader(makeLoaderArgs('https://synx.test/api/v1/lists?scope=all', db));
      expect(res.status).toBe(200);
      expect(stats.totalRoundTrips()).toBe(2);
      expect(stats.singleCalls).toBe(0);

      const data = await res.json<{
        lists: Array<{ id: string; openTaskCount: number; owner: { displayName: string } }>;
      }>();
      expect(data.lists.map((l) => l.id).sort()).toEqual([
        'list-empty',
        'list-priv',
        'list-shared',
        'list-wish',
      ]);
      expect(data.lists.find((l) => l.id === 'list-priv')?.owner.displayName).toBe('Owner Display');
      expect(data.lists.find((l) => l.id === 'list-priv')?.openTaskCount).toBe(1);
    });

    it('uses 1 D1 round trip when no lists match', async () => {
      mockUser = { userId: 'empty-user', email: 'empty@example.com', token: 'tok' };
      const res = await listsLoader(makeLoaderArgs('https://synx.test/api/v1/lists?scope=all', db));
      expect(res.status).toBe(200);
      expect(stats.totalRoundTrips()).toBe(1);
      expect(await res.json()).toMatchObject({ lists: [] });
    });

    it('creates a list and resolves owner display name in 1 D1 batch round trip', async () => {
      const res = await listsAction(
        makeActionArgs({
          url: 'https://synx.test/api/v1/lists',
          method: 'POST',
          db,
          body: { name: 'New Batched List' },
        }),
      );
      expect(res.status).toBe(201);
      expect(stats.totalRoundTrips()).toBe(1);
      expect(stats.batchSizes).toEqual([2]);
      const data = await res.json<{ list: { name: string; owner: { displayName: string } } }>();
      expect(data.list).toMatchObject({
        name: 'New Batched List',
        owner: { displayName: 'Owner Display' },
      });
    });
  });

  describe('PUT /api/v1/lists/:id and share-mode', () => {
    it('batches UPDATE and SELECT for list rename and share-mode updates', async () => {
      const renameRes = await listByIdAction(
        makeActionArgs<{ id: string }>({
          url: 'https://synx.test/api/v1/lists/list-priv',
          method: 'PUT',
          db,
          body: { name: 'Renamed List' },
          params: { id: 'list-priv' },
        }),
      );
      expect(renameRes.status).toBe(200);
      expect(stats.batchCalls).toBe(1);
      expect(await renameRes.json()).toMatchObject({ list: { name: 'Renamed List', revision: 4 } });

      stats.reset();
      const modeRes = await shareModeAction(
        makeActionArgs<{ id: string }>({
          url: 'https://synx.test/api/v1/lists/list-priv/share-mode',
          method: 'PUT',
          db,
          body: { shareMode: 'public_read' },
          params: { id: 'list-priv' },
        }),
      );
      expect(modeRes.status).toBe(200);
      expect(stats.batchCalls).toBe(1);
      expect(await modeRes.json()).toMatchObject({
        list: { shareMode: 'public_read', revision: 5 },
      });
    });
  });

  describe('GET /api/v1/delete-requests?listId=...', () => {
    it('checks access and fetches pending deletes in 1 batch and blocks unauthorized callers', async () => {
      const okRes = await deleteRequestsLoader(
        makeLoaderArgs('https://synx.test/api/v1/delete-requests?listId=list-priv', db),
      );
      expect(okRes.status).toBe(200);
      expect(stats.totalRoundTrips()).toBe(1);
      expect(await okRes.json()).toMatchObject({ requests: [{ id: 'pd-priv-1' }] });

      stats.reset();
      mockUser = { userId: OTHER, email: 'other@example.com', token: 'tok' };
      await expectBatchDeniedWithNoGatedRows(
        deleteRequestsLoader(
          makeLoaderArgs('https://synx.test/api/v1/delete-requests?listId=list-priv', db),
        ),
        stats,
        403,
        [[1, 0]],
      );
    });

    it('returns clear_completed and list pending delete requests alongside task requests', async () => {
      const now = Date.now();
      await rawDb.batch([
        rawDb
          .prepare(
            `INSERT INTO pending_delete_requests (id, list_id, requester_id, target_type, target_id, created_at)
             VALUES (?, ?, ?, 'clear_completed', '', ?)`,
          )
          .bind('pd-priv-clear', 'list-priv', OTHER, now + 1),
        rawDb
          .prepare(
            `INSERT INTO pending_delete_requests (id, list_id, requester_id, target_type, target_id, created_at)
             VALUES (?, ?, ?, 'list', '', ?)`,
          )
          .bind('pd-priv-list', 'list-priv', OTHER, now + 2),
      ]);

      stats.reset();
      const res = await deleteRequestsLoader(
        makeLoaderArgs('https://synx.test/api/v1/delete-requests?listId=list-priv', db),
      );
      expect(res.status).toBe(200);
      expect(stats.totalRoundTrips()).toBe(1);
      const data = await res.json<{
        requests: Array<{ id: string; targetType: string; targetId: string }>;
      }>();
      expect(data.requests.map((r) => r.targetType).sort()).toEqual([
        'clear_completed',
        'list',
        'task',
      ]);
      expect(data.requests.find((r) => r.targetType === 'clear_completed')).toMatchObject({
        id: 'pd-priv-clear',
        targetType: 'clear_completed',
        targetId: '',
      });
    });
  });

  describe('listActivityForOwner', () => {
    it('loads guest-only activity in 1 batch and rejects non-owners with 0 activity rows', async () => {
      const res = await listActivityForOwner(db, 'list-priv', OWNER);
      expect(res.kind).toBe('ok');
      expect(stats.totalRoundTrips()).toBe(1);
      expect(res.kind === 'ok' ? res.entries[0]?.summary : undefined).toBe('Guest note');

      stats.reset();
      const denied = await listActivityForOwner(db, 'list-priv', OTHER);
      expect(denied.kind).toBe('forbidden');
      expect(stats.totalRoundTrips()).toBe(1);
      expect(stats.batchRowCounts).toEqual([[1, 0]]);
    });
  });

  describe('PUT /api/v1/settings', () => {
    it('persists notification settings, display name, and optional preferences in 1 batch', async () => {
      const res = await settingsAction(
        makeActionArgs({
          url: 'https://synx.test/api/v1/settings',
          method: 'PUT',
          db,
          body: {
            emailEnabled: true,
            smsEnabled: false,
            phoneNumber: '',
            phoneCarrier: '',
            discordWebhookUrl: '',
            displayName: 'Updated Name',
            archiveSuggestionsEnabled: false,
            snoozeMinutes: 15,
          },
        }),
      );
      expect(res.status).toBe(200);
      expect(stats.totalRoundTrips()).toBe(1);
      expect(stats.batchSizes).toEqual([4]);
      expect(await res.json()).toMatchObject({
        settings: {
          emailEnabled: true,
          displayName: 'Updated Name',
          archiveSuggestionsEnabled: false,
          snoozeMinutes: 15,
        },
      });
    });
  });

  describe('single-todo JOIN access endpoints', () => {
    it('returns 403/404 from a single LEFT JOIN round trip', async () => {
      mockUser = { userId: OTHER, email: 'other@example.com', token: 'tok' };
      const forbiddenRes = await todoCompletionsLoader(
        makeLoaderArgs<{ id: string }>('https://synx.test/api/v1/todos/t-priv-1/completions', db, {
          id: 't-priv-1',
        }),
      );
      expect(forbiddenRes.status).toBe(403);
      expect(stats.totalRoundTrips()).toBe(1);

      stats.reset();
      const missingRes = await markReminderSentAction(
        makeActionArgs<{ id: string }>({
          url: 'https://synx.test/api/v1/todos/missing/mark-reminder-sent',
          method: 'POST',
          db,
          params: { id: 'missing' },
        }),
      );
      expect(missingRes.status).toBe(404);
      expect(stats.totalRoundTrips()).toBe(1);
    });

    it('strips all __list_* alias keys from the returned todo in getTodoWithListAccess', async () => {
      const isMiniTodoRow = (row: unknown): row is { id: string; list_id: string; text: string } =>
        row !== null &&
        typeof row === 'object' &&
        'id' in row &&
        typeof row.id === 'string' &&
        'list_id' in row &&
        typeof row.list_id === 'string' &&
        'text' in row &&
        typeof row.text === 'string';
      const { todo, access } = await getTodoWithListAccess(
        db,
        't-priv-1',
        OWNER,
        't.id, t.list_id, t.text',
        isMiniTodoRow,
      );

      expect(stats.totalRoundTrips()).toBe(1);
      expect(access.isOwner).toBe(true);
      expect(access.canEdit).toBe(true);
      expect(todo).toEqual({ id: 't-priv-1', list_id: 'list-priv', text: 'Secret task' });
      expect(Object.keys(todo ?? {}).filter((k) => k.startsWith('__list_'))).toEqual([]);
    });

    it('isTodoReminderOwnerRow accepts omitted, null, and string reminder_user_id and rejects wrong types', () => {
      expect(isTodoReminderOwnerRow({ list_id: 'list-1' })).toBe(true);
      expect(isTodoReminderOwnerRow({ list_id: 'list-1', reminder_user_id: undefined })).toBe(true);
      expect(isTodoReminderOwnerRow({ list_id: 'list-1', reminder_user_id: null })).toBe(true);
      expect(isTodoReminderOwnerRow({ list_id: 'list-1', reminder_user_id: 'user-1' })).toBe(true);
      expect(isTodoReminderOwnerRow({ list_id: 'list-1', reminder_user_id: 42 })).toBe(false);
      expect(isTodoReminderOwnerRow({ list_id: 'list-1', reminder_user_id: {} })).toBe(false);
      expect(isTodoReminderOwnerRow({ list_id: 'list-1', reminder_user_id: true })).toBe(false);
    });
  });

  describe('POST /api/v1/todos/reorder and reschedule-overdue', () => {
    it('batches access and parent/archive checks', async () => {
      const reorderRes = await reorderAction(
        makeActionArgs({
          url: 'https://synx.test/api/v1/todos/reorder',
          method: 'POST',
          db,
          body: { listId: 'list-priv', parentId: 'missing-parent', orderedIds: ['t-priv-1'] },
        }),
      );
      expect(reorderRes.status).toBe(400);
      expect(stats.totalRoundTrips()).toBe(1);
      expect(stats.batchSizes).toEqual([2]);

      stats.reset();
      const overdueRes = await rescheduleOverdueAction(
        makeActionArgs({
          url: 'https://synx.test/api/v1/todos/reschedule-overdue',
          method: 'POST',
          db,
          body: { listId: 'list-archived', target: 'today' },
        }),
      );
      expect(overdueRes.status).toBe(400);
      expect(stats.totalRoundTrips()).toBe(1);
      expect(stats.batchSizes).toEqual([3]);
    });
  });

  describe('multi-chunk helpers use 1 D1 batch', () => {
    it('batches >90 listIds into a single db.batch call', async () => {
      const manyListIds = Array.from({ length: 120 }, (_, i) => `fake-list-${i}`);
      manyListIds[0] = 'list-priv';
      manyListIds[95] = 'list-shared';

      const rows = await TodoManager.listRowsForLists(db, manyListIds);
      expect(stats.totalRoundTrips()).toBe(1);
      expect(rows.map((r) => r.id).sort()).toEqual(['t-priv-1', 't-shared-1']);

      stats.reset();
      const pending = await pendingTaskDeleteIdsForLists(db, manyListIds);
      expect(stats.totalRoundTrips()).toBe(1);
      expect(Array.from(pending).sort()).toEqual(['t-priv-1', 't-shared-1']);

      stats.reset();
      manyListIds[1] = 'list-archived';
      const archived = await getArchivedListMap(db, OWNER, manyListIds);
      expect(stats.totalRoundTrips()).toBe(1);
      expect(archived.has('list-archived')).toBe(true);
    });
  });
});
