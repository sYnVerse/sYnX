import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RouterContextProvider } from 'react-router';
import { env as workerEnv } from 'cloudflare:test';
import { handleApiRequest } from '../backend/api/router';
import { cloudflareContext } from '../backend/services/context.server';
import * as authServer from '../backend/services/auth.server';
import * as broadcastServer from '../backend/services/list-sync-broadcast.server';
import { getSmartViewBounds } from '../shared/smart-views';
import { fromWallClock, toWallClock } from '../shared/time-zone';

function createProvider(): RouterContextProvider {
  const provider = new RouterContextProvider();
  provider.set(cloudflareContext, {
    env: { DB: workerEnv.DB } as unknown as Env,
    ctx: { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext,
  });
  return provider;
}

async function callReschedule(
  method: string,
  body?: unknown,
  token = 'test-token',
): Promise<Response> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await handleApiRequest(
    new Request('https://synx.test/api/v1/todos/reschedule-overdue', {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
    createProvider(),
  );
  if (!res) {
    throw new Error('Expected API router to handle /api/v1/todos/reschedule-overdue');
  }
  return res;
}

async function clearTables(db: D1Database): Promise<void> {
  await db.exec('DELETE FROM list_archives');
  await db.exec('DELETE FROM shared_list_access');
  await db.exec('DELETE FROM todos');
  await db.exec('DELETE FROM lists');
}

async function seedList(
  db: D1Database,
  opts: { id: string; name: string; ownerId: string; shareMode: string; revision?: number },
): Promise<void> {
  await db
    .prepare(
      'INSERT INTO lists (id, name, owner_id, created_at, share_mode, revision) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .bind(opts.id, opts.name, opts.ownerId, 1000, opts.shareMode, opts.revision ?? 0)
    .run();
}

async function seedTodo(
  db: D1Database,
  opts: {
    id: string;
    listId: string;
    text: string;
    completed?: number;
    reminderAt: number | null;
    reminderSent?: number;
    version?: number;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO todos (id, list_id, text, completed, created_at, reminder_at, reminder_sent, version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      opts.id,
      opts.listId,
      opts.text,
      opts.completed ?? 0,
      1000,
      opts.reminderAt,
      opts.reminderSent ?? 0,
      opts.version ?? 1,
    )
    .run();
}

async function archiveListForUser(db: D1Database, userId: string, listId: string): Promise<void> {
  await db
    .prepare('INSERT INTO list_archives (user_id, list_id, archived_at) VALUES (?, ?, ?)')
    .bind(userId, listId, 1000)
    .run();
}

async function grantSharedAccess(db: D1Database, userId: string, listId: string): Promise<void> {
  await db
    .prepare('INSERT INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)')
    .bind(userId, listId, 1000)
    .run();
}

describe('POST /api/v1/todos/reschedule-overdue (#397)', () => {
  let db: D1Database;
  const userId = 'overdue-user-1';
  const otherOwnerId = 'overdue-other-owner';

  beforeEach(async () => {
    db = workerEnv.DB;
    vi.restoreAllMocks();
    vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValue({
      userId,
      email: 'overdue@example.com',
      token: 'test-token',
    });

    await clearTables(db);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await clearTables(db);
  });

  it('returns 405 for non-POST methods and 401 when unauthenticated', async () => {
    const getRes = await callReschedule('GET');
    expect(getRes.status).toBe(405);

    vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce(null);
    const unauthRes = await callReschedule('POST', { target: 'today' }, '');
    expect(unauthRes.status).toBe(401);
  });

  it('returns 400 for invalid target or malformed JSON', async () => {
    const badTarget = await callReschedule('POST', { target: 'next_week' });
    expect(badTarget.status).toBe(400);

    const badJsonRes = await handleApiRequest(
      new Request('https://synx.test/api/v1/todos/reschedule-overdue', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
        body: '{bad-json',
      }),
      createProvider(),
    );
    expect(badJsonRes?.status).toBe(400);
  });

  it('enforces 404 and 403 guards when listId is provided', async () => {
    const missingRes = await callReschedule('POST', {
      target: 'today',
      listId: 'missing-list',
    });
    expect(missingRes.status).toBe(404);

    await seedList(db, {
      id: 'read-only-list',
      name: 'Read Only',
      ownerId: otherOwnerId,
      shareMode: 'public_read',
    });

    const forbiddenRes = await callReschedule('POST', {
      target: 'today',
      listId: 'read-only-list',
    });
    expect(forbiddenRes.status).toBe(403);
  });

  it('returns 400 when listId points to a list archived by the user', async () => {
    await seedList(db, {
      id: 'archived-list',
      name: 'Archived',
      ownerId: userId,
      shareMode: 'private',
    });
    await archiveListForUser(db, userId, 'archived-list');

    const archivedRes = await callReschedule('POST', {
      target: 'today',
      listId: 'archived-list',
    });
    expect(archivedRes.status).toBe(400);
    expect(await archivedRes.json()).toEqual({
      error: 'Cannot reschedule overdue tasks in an archived list',
    });
  });

  it('reschedules only overdue incomplete reminder tasks in a single list, preserving today-earlier tasks and bumping version/revision', async () => {
    const zone = 'America/Los_Angeles';
    const fixedNow = fromWallClock(
      { year: 2026, month: 6, day: 15, hour: 14, minute: 20, second: 0, millisecond: 0 },
      zone,
    );
    vi.useFakeTimers();
    vi.setSystemTime(fixedNow);

    const bounds = getSmartViewBounds(fixedNow, zone);
    const overdueReminder = fromWallClock(
      { year: 2026, month: 6, day: 10, hour: 9, minute: 30, second: 0, millisecond: 0 },
      zone,
    );
    const dueEarlierToday = fromWallClock(
      { year: 2026, month: 6, day: 15, hour: 10, minute: 0, second: 0, millisecond: 0 },
      zone,
    );

    await seedList(db, {
      id: 'list-1',
      name: 'Inbox',
      ownerId: userId,
      shareMode: 'private',
      revision: 3,
    });
    await seedTodo(db, {
      id: 't-overdue',
      listId: 'list-1',
      text: 'Overdue',
      reminderAt: overdueReminder,
      reminderSent: 1,
      version: 2,
    });
    await seedTodo(db, {
      id: 't-today-earlier',
      listId: 'list-1',
      text: 'Due earlier today',
      reminderAt: dueEarlierToday,
      reminderSent: 1,
      version: 4,
    });
    await seedTodo(db, {
      id: 't-today-boundary',
      listId: 'list-1',
      text: 'At midnight today',
      reminderAt: bounds.startOfToday,
    });
    await seedTodo(db, {
      id: 't-completed-old',
      listId: 'list-1',
      text: 'Done old',
      completed: 1,
      reminderAt: overdueReminder,
      reminderSent: 1,
    });
    await seedTodo(db, { id: 't-no-rem', listId: 'list-1', text: 'No reminder', reminderAt: null });

    const broadcastSpy = vi.spyOn(broadcastServer, 'broadcastListUpdate');

    const res = await callReschedule('POST', { target: 'today', timeZone: zone, listId: 'list-1' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      updatedCount: 1,
      updatedListIds: ['list-1'],
      target: 'today',
    });

    const updated = await db
      .prepare(
        'SELECT reminder_at, reminder_sent, reminder_user_id, version FROM todos WHERE id = ?',
      )
      .bind('t-overdue')
      .first<{
        reminder_at: number;
        reminder_sent: number;
        reminder_user_id: string | null;
        version: number;
      }>();
    expect(updated?.reminder_sent).toBe(0);
    expect(updated?.reminder_user_id).toBe(userId);
    expect(updated?.version).toBe(3);
    expect(toWallClock(updated!.reminder_at, zone)).toMatchObject({
      year: 2026,
      month: 6,
      day: 15,
      hour: 15,
      minute: 0,
    });

    const untouchedToday = await db
      .prepare('SELECT reminder_at, version FROM todos WHERE id = ?')
      .bind('t-today-earlier')
      .first<{ reminder_at: number; version: number }>();
    expect(untouchedToday).toEqual({ reminder_at: dueEarlierToday, version: 4 });

    const untouchedBoundary = await db
      .prepare('SELECT reminder_at, version FROM todos WHERE id = ?')
      .bind('t-today-boundary')
      .first<{ reminder_at: number; version: number }>();
    expect(untouchedBoundary).toEqual({ reminder_at: bounds.startOfToday, version: 1 });

    const listRow = await db
      .prepare('SELECT revision FROM lists WHERE id = ?')
      .bind('list-1')
      .first<{ revision: number }>();
    expect(listRow?.revision).toBe(4);

    expect(broadcastSpy).toHaveBeenCalledTimes(1);
    expect(broadcastSpy.mock.calls[0]?.[2]).toMatchObject({
      listId: 'list-1',
      reason: 'overdue_rescheduled',
    });
  });

  it('reschedules across editable non-archived lists and skips read-only and archived lists', async () => {
    const zone = 'UTC';
    const fixedNow = Date.UTC(2026, 5, 15, 11, 0, 0);
    vi.useFakeTimers();
    vi.setSystemTime(fixedNow);

    const overdueReminder = Date.UTC(2026, 5, 12, 8, 45, 0);

    await seedList(db, {
      id: 'owned-active',
      name: 'Owned Active',
      ownerId: userId,
      shareMode: 'private',
    });
    await seedList(db, {
      id: 'owned-archived',
      name: 'Owned Archived',
      ownerId: userId,
      shareMode: 'private',
    });
    await archiveListForUser(db, userId, 'owned-archived');
    await seedList(db, {
      id: 'shared-edit',
      name: 'Shared Edit',
      ownerId: otherOwnerId,
      shareMode: 'public_edit',
      revision: 5,
    });
    await grantSharedAccess(db, userId, 'shared-edit');
    await seedList(db, {
      id: 'shared-read',
      name: 'Shared Read',
      ownerId: otherOwnerId,
      shareMode: 'public_read',
      revision: 2,
    });
    await grantSharedAccess(db, userId, 'shared-read');

    await seedTodo(db, {
      id: 't-owned',
      listId: 'owned-active',
      text: 'A',
      reminderAt: overdueReminder,
      reminderSent: 1,
    });
    await seedTodo(db, {
      id: 't-arch',
      listId: 'owned-archived',
      text: 'B',
      reminderAt: overdueReminder,
      reminderSent: 1,
    });
    await seedTodo(db, {
      id: 't-edit',
      listId: 'shared-edit',
      text: 'C',
      reminderAt: overdueReminder,
      reminderSent: 1,
    });
    await seedTodo(db, {
      id: 't-read',
      listId: 'shared-read',
      text: 'D',
      reminderAt: overdueReminder,
      reminderSent: 1,
    });

    const res = await callReschedule('POST', { target: 'tomorrow', timeZone: zone });
    expect(res.status).toBe(200);
    const payload = (await res.json()) as {
      updatedCount: number;
      updatedListIds: string[];
      target: string;
    };
    expect(payload.updatedCount).toBe(2);
    expect(payload.updatedListIds.sort()).toEqual(['owned-active', 'shared-edit']);
    expect(payload.target).toBe('tomorrow');

    const getReminderAt = (id: string) =>
      db
        .prepare('SELECT reminder_at FROM todos WHERE id = ?')
        .bind(id)
        .first<{ reminder_at: number }>();

    expect((await getReminderAt('t-owned'))?.reminder_at).toBe(Date.UTC(2026, 5, 16, 8, 45, 0));
    expect((await getReminderAt('t-arch'))?.reminder_at).toBe(overdueReminder);
    expect((await getReminderAt('t-read'))?.reminder_at).toBe(overdueReminder);

    const emptyRes = await callReschedule('POST', { target: 'today', timeZone: zone });
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.json()).toEqual({ updatedCount: 0, updatedListIds: [], target: 'today' });
  });
});
