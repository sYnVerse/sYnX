import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createExecutionContext, env } from 'cloudflare:test';
import { RouterContextProvider } from 'react-router';
import { handleApiRequest } from '../backend/api/router';
import { getOptionalUser } from '../backend/services/auth.server';
import { cloudflareContext } from '../backend/services/context.server';
import {
  GUEST_REMINDER_DENIAL,
  GUEST_SHARED_LIST_INTENTS,
  deleteExpiredGuestLists,
  guestIntentDenial,
  isGuestId,
  isListFull,
} from '../backend/services/guest-access.server';
import { SYNC_WS_CLOSE_NOT_FOUND } from '../shared/sync-events';
import { MAX_TASK_TEXT_LENGTH, MAX_TASKS_PER_LIST, taskTextError } from '../shared/write-limits';

const GUEST = 'guest_0b6f3c1e-2d4a-4f5b-9c8d-7e6f5a4b3c2d';
const DAY_MS = 86_400_000;

async function insertList(
  id: string,
  ownerId: string,
  createdAt: number,
  ttl: number | null = null,
) {
  await env.DB.prepare(
    "INSERT INTO lists (id, name, owner_id, created_at, expiration_ttl, share_mode) VALUES (?, ?, ?, ?, ?, 'public_edit')",
  )
    .bind(id, id, ownerId, createdAt, ttl)
    .run();
}

async function insertTodo(id: string, listId: string) {
  await env.DB.prepare('INSERT INTO todos (id, list_id, text, created_at) VALUES (?, ?, ?, ?)')
    .bind(id, listId, id, Date.now())
    .run();
}

async function listIds(): Promise<string[]> {
  const { results } = await env.DB.prepare('SELECT id FROM lists ORDER BY id').all<{
    id: string;
  }>();
  return results.map((r) => r.id);
}

describe('guest sessions', () => {
  it('only accepts guest ids the app minted', () => {
    expect(isGuestId(GUEST)).toBe(true);
    expect(isGuestId(`guest_${crypto.randomUUID()}`)).toBe(true);
    expect(isGuestId('1')).toBe(false);
    expect(isGuestId('guest_1')).toBe(false);
    expect(isGuestId(`${GUEST}x`)).toBe(false);
  });

  it("replaces a guest cookie that isn't a guest id with a new guest id", async () => {
    const kept = await getOptionalUser(
      new Request('https://synx.christran.io/', { headers: { Cookie: `guest_session=${GUEST}` } }),
      {},
    );
    expect(kept).toMatchObject({ userId: GUEST, isLoggedIn: false, isNewGuest: false });

    const replaced = await getOptionalUser(
      new Request('https://synx.christran.io/', {
        headers: { Cookie: 'guest_session=user-owner-123' },
      }),
      {},
    );
    expect(replaced.isLoggedIn).toBe(false);
    expect(replaced.isNewGuest).toBe(true);
    expect(replaced.userId).not.toBe('user-owner-123');
    expect(isGuestId(replaced.userId)).toBe(true);
  });
});

describe('guest writes on shared lists', () => {
  it('disallows all write intents on shared lists for guests', () => {
    expect(GUEST_SHARED_LIST_INTENTS.size).toBe(0);
    for (const intent of [
      'create',
      'toggle',
      'setCompleted',
      'delete',
      'updatePriority',
      'updateText',
      'updateDuration',
      'clearCompleted',
      'deleteList',
      'createList',
      'updateReminder',
      'updateRecurrence',
      'markReminderSent',
      'updateShareMode',
    ]) {
      expect(GUEST_SHARED_LIST_INTENTS.has(intent)).toBe(false);
    }
    expect(guestIntentDenial('updateReminder')).toBe(GUEST_REMINDER_DENIAL);
    expect(guestIntentDenial('createList')).toMatch(/sign in/i);
    expect(guestIntentDenial('create')).toBe('Sign in to edit this list.');
  });
});

describe('write limits', () => {
  afterEach(async () => {
    await env.DB.exec('DELETE FROM todos');
    await env.DB.exec('DELETE FROM lists');
  });

  it('rejects task text over the limit', () => {
    expect(taskTextError('a'.repeat(MAX_TASK_TEXT_LENGTH))).toBeNull();
    expect(taskTextError('a'.repeat(MAX_TASK_TEXT_LENGTH + 1))).toMatch(/up to/);
  });

  it('reports a list as full at the task limit', async () => {
    await insertList('full-list', 'user-owner-123', Date.now());
    await env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
       INSERT INTO todos (id, list_id, text, created_at) SELECT 't' || i, 'full-list', 't', 0 FROM n`,
    )
      .bind(MAX_TASKS_PER_LIST - 1)
      .run();
    expect(await isListFull(env.DB, 'full-list')).toBe(false);
    await insertTodo('last', 'full-list');
    expect(await isListFull(env.DB, 'full-list')).toBe(true);
  });
});

describe('guest list cleanup', () => {
  const now = Date.now();

  beforeEach(async () => {
    await insertList('guest-expired', GUEST, now - 2 * DAY_MS, 86400);
    await insertList('guest-fresh', GUEST, now - 60_000, 86400);
    await insertList('user-old', 'user-owner-123', now - 30 * DAY_MS, null);
    await insertList('lookalike', 'guest_not-a-uuid', now - 30 * DAY_MS, 86400);
    await insertTodo('guest-task', 'guest-expired');
    await insertTodo('user-task', 'user-old');
    await env.DB.prepare(
      "INSERT INTO shared_list_access (user_id, list_id, opened_at) VALUES ('user-owner-123', 'guest-expired', 0)",
    ).run();
  });

  afterEach(async () => {
    await env.DB.exec('DELETE FROM shared_list_access');
    await env.DB.exec('DELETE FROM todos');
    await env.DB.exec('DELETE FROM lists');
  });

  it('cron deletes only expired guest-owned lists and their rows', async () => {
    expect(await deleteExpiredGuestLists(env.DB, now)).toBe(1);
    expect(await listIds()).toEqual(['guest-fresh', 'lookalike', 'user-old']);
    const todos = await env.DB.prepare('SELECT id FROM todos').all<{ id: string }>();
    expect(todos.results.map((t) => t.id)).toEqual(['user-task']);
    const access = await env.DB.prepare('SELECT COUNT(*) AS n FROM shared_list_access').first<{
      n: number;
    }>();
    expect(access?.n).toBe(0);
  });

  it('closes open list: ListSyncDO sockets with 4404 when expired guest lists are purged', async () => {
    const connectGuestSocket = async (listId: string) => {
      const provider = new RouterContextProvider();
      provider.set(cloudflareContext, {
        env,
        ctx: createExecutionContext(),
      });
      const res = await handleApiRequest(
        new Request(`https://synx.christran.io/api/v1/lists/${listId}/ws`, {
          headers: { Upgrade: 'websocket', Cookie: `guest_session=${GUEST}` },
        }),
        provider,
      );
      expect(res?.status).toBe(101);
      const ws = res?.webSocket;
      if (!ws) throw new Error('Expected webSocket on 101 response');
      const messages: string[] = [];
      let closed: { code: number; reason: string } | null = null;
      let resolveClose!: (info: { code: number; reason: string }) => void;
      const closedPromise = new Promise<{ code: number; reason: string }>((resolve) => {
        resolveClose = resolve;
      });
      ws.addEventListener('message', (ev) => {
        messages.push(typeof ev.data === 'string' ? ev.data : String(ev.data));
      });
      ws.addEventListener('close', (ev) => {
        closed = { code: ev.code, reason: ev.reason };
        resolveClose(closed);
      });
      ws.accept();
      return { ws, messages, closedPromise, getClosed: () => closed };
    };

    const expiredSock = await connectGuestSocket('guest-expired');
    const freshSock = await connectGuestSocket('guest-fresh');
    try {
      const waitUntilCalls: Promise<unknown>[] = [];
      const deleted = await deleteExpiredGuestLists(env.DB, now, {
        env,
        ctx: { waitUntil: (p) => waitUntilCalls.push(p) },
      });
      expect(deleted).toBe(1);
      await Promise.all(waitUntilCalls);

      const closeInfo = await expiredSock.closedPromise;
      expect(closeInfo.code).toBe(SYNC_WS_CLOSE_NOT_FOUND);
      expect(
        expiredSock.messages.some(
          (m) => m.includes('"list_deleted"') && m.includes('guest-expired'),
        ),
      ).toBe(true);

      await new Promise((r) => setTimeout(r, 20));
      expect(freshSock.getClosed()).toBeNull();
    } finally {
      try {
        expiredSock.ws.close(1000, 'cleanup');
      } catch {
        // Ignore already-closed socket
      }
      try {
        freshSock.ws.close(1000, 'cleanup');
      } catch {
        // Ignore already-closed socket
      }
      await new Promise((r) => setTimeout(r, 20));
    }
  });

  it('does not close DO sockets for claimed guest lists and logs rejected DO RPCs without failing cron', async () => {
    await insertList('guest-claimed', GUEST, now - 2 * DAY_MS, 86400);

    // Simulate claiming guest-claimed immediately before db.batch runs (no pre-SELECT TOCTOU window)
    const dbProxy: D1Database = new Proxy(env.DB, {
      get(target, prop) {
        if (prop === 'batch') {
          return async <T = unknown>(statements: D1PreparedStatement[]) => {
            await env.DB.prepare(
              "UPDATE lists SET owner_id = 'user-owner-123' WHERE id = 'guest-claimed'",
            ).run();
            return env.DB.batch<T>(statements);
          };
        }
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

    const closeCalls: string[] = [];
    const doIdToName = new Map<string, string>();
    const fakeNamespace: Env['LIST_SYNC_DO'] = new Proxy(env.LIST_SYNC_DO, {
      get(target, prop) {
        if (prop === 'idFromName') {
          return (name: string) => {
            const id = target.idFromName(name);
            doIdToName.set(String(id), name);
            return id;
          };
        }
        if (prop === 'get') {
          return (id: DurableObjectId) => {
            const name = doIdToName.get(String(id)) ?? String(id);
            const stub = target.get(id);
            return new Proxy(stub, {
              get(stubTarget, stubProp) {
                if (stubProp === 'closeListDeleted') {
                  return vi.fn(async (listId: string) => {
                    closeCalls.push(listId);
                    if (name === 'list:guest-expired') {
                      throw new Error('DO RPC transient failure');
                    }
                  });
                }
                const value: unknown = Reflect.get(stubTarget, stubProp, stubTarget);
                return typeof value === 'function' ? value.bind(stubTarget) : value;
              },
            });
          };
        }
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const waitUntilCalls: Promise<unknown>[] = [];
      const deleted = await deleteExpiredGuestLists(dbProxy, now, {
        env: { LIST_SYNC_DO: fakeNamespace },
        ctx: { waitUntil: (p) => waitUntilCalls.push(p) },
      });

      expect(deleted).toBe(1);
      await Promise.all(waitUntilCalls);

      expect(closeCalls).toEqual(['guest-expired']);
      expect(closeCalls).not.toContain('guest-claimed');
      expect(await listIds()).toEqual(['guest-claimed', 'guest-fresh', 'lookalike', 'user-old']);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('guest-expired'),
        expect.any(Error),
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('chunks closeListDeleted DO RPCs across multiple batches when deleting more than 10 expired guest lists', async () => {
    const extraIds = Array.from({ length: 14 }, (_, idx) => `guest-batch-${idx + 1}`);
    for (const id of extraIds) {
      await insertList(id, GUEST, now - 2 * DAY_MS, 86400);
    }

    const closeCalls: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const doIdToName = new Map<string, string>();
    const fakeNamespace: Env['LIST_SYNC_DO'] = new Proxy(env.LIST_SYNC_DO, {
      get(target, prop) {
        if (prop === 'idFromName') {
          return (name: string) => {
            const id = target.idFromName(name);
            doIdToName.set(String(id), name);
            return id;
          };
        }
        if (prop === 'get') {
          return (id: DurableObjectId) => {
            const stub = target.get(id);
            return new Proxy(stub, {
              get(stubTarget, stubProp) {
                if (stubProp === 'closeListDeleted') {
                  return vi.fn(async (listId: string) => {
                    inFlight += 1;
                    maxInFlight = Math.max(maxInFlight, inFlight);
                    closeCalls.push(listId);
                    await Promise.resolve();
                    inFlight -= 1;
                  });
                }
                const value: unknown = Reflect.get(stubTarget, stubProp, stubTarget);
                return typeof value === 'function' ? value.bind(stubTarget) : value;
              },
            });
          };
        }
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

    const waitUntilCalls: Promise<unknown>[] = [];
    const deleted = await deleteExpiredGuestLists(env.DB, now, {
      env: { LIST_SYNC_DO: fakeNamespace },
      ctx: { waitUntil: (p) => waitUntilCalls.push(p) },
    });

    // 1 from beforeEach ("guest-expired") + 14 extra = 15 expired guest lists across 2 chunks (10 + 5)
    expect(deleted).toBe(15);
    await Promise.all(waitUntilCalls);

    expect(maxInFlight).toBeLessThanOrEqual(10);
    expect(closeCalls.sort()).toEqual(['guest-expired', ...extraIds].sort());
  });

  it('migration 0002 deletes every guest-owned list and nothing else', async () => {
    const migration = env.TEST_MIGRATIONS.find((m) => m.name.startsWith('0002_'));
    expect(migration).toBeDefined();
    for (const query of migration!.queries) {
      await env.DB.prepare(query).run();
    }
    expect(await listIds()).toEqual(['lookalike', 'user-old']);
    const todos = await env.DB.prepare('SELECT id FROM todos').all<{ id: string }>();
    expect(todos.results.map((t) => t.id)).toEqual(['user-task']);
  });
});
