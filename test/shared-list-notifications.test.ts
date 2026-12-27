import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { RouterContextProvider } from 'react-router';
import { env } from 'cloudflare:test';

let currentApiUser: { userId: string; email: string; token: string } | null = null;
vi.mock('../backend/services/auth-context.server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../backend/services/auth-context.server')>();
  return {
    ...actual,
    getRequestApiAuth: vi.fn(async () => currentApiUser),
  };
});

import { cloudflareContext } from '../backend/services/context.server';
import {
  getDueReminderRecipients,
  suppressDueRemindersForArchivedRecipients,
} from '../backend/services/due-reminders.server';
import {
  listSharedWithMe,
  recordSharedListAccess,
  setSharedListNotificationsMuted,
} from '../backend/services/shared-lists.server';
import { serializeListRows } from '../backend/services/api-helpers.server';
import { action as listSharedAction } from '../backend/api/v1/lists.$id.shared';
import { loader as listsLoader } from '../backend/api/v1/lists';

function makeContext(user: { userId: string; email: string; token: string } | null) {
  currentApiUser = user;
  const ctx = new RouterContextProvider();
  ctx.set(cloudflareContext, {
    env: { ...env } as unknown as Env,
    ctx: { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext,
  });
  return ctx;
}

describe('shared-list reminder fan-out & notification preferences (#484)', () => {
  let db: D1Database;
  const now = 1_700_000_000_000;
  const ownerId = 'owner-1';
  const collabA = 'collab-a';
  const collabB = 'collab-b';
  const collabMuted = 'collab-muted';

  beforeEach(async () => {
    db = env.DB;
  });

  afterEach(async () => {
    currentApiUser = null;
    await db.exec('DELETE FROM list_archives');
    await db.exec('DELETE FROM shared_list_access');
    await db.exec('DELETE FROM todos');
    await db.exec('DELETE FROM lists');
    await db.exec('DELETE FROM user_settings');
  });

  async function seedUser(userId: string, email: string) {
    await db
      .prepare(
        'INSERT INTO user_settings (user_id, email, email_enabled, sms_enabled) VALUES (?, ?, 1, 0)',
      )
      .bind(userId, email)
      .run();
  }

  async function seedList(id: string, owner: string, shareMode: string, name = 'Shared List') {
    await db
      .prepare(
        'INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)',
      )
      .bind(id, name, owner, now - 10_000, shareMode)
      .run();
  }

  async function seedDueTodo(
    id: string,
    listId: string,
    reminderUserId: string | null = null,
    reminderAt = now - 1000,
  ) {
    await db
      .prepare(
        `INSERT INTO todos (id, list_id, text, completed, created_at, reminder_at, reminder_sent, reminder_user_id)
         VALUES (?, ?, ?, 0, ?, ?, 0, ?)`,
      )
      .bind(id, listId, `Task ${id}`, now - 5000, reminderAt, reminderUserId)
      .run();
  }

  it('fans out public_edit reminders to owner and unmuted collaborators with deduplication', async () => {
    await seedUser(ownerId, 'owner@example.com');
    await seedUser(collabA, 'a@example.com');
    await seedUser(collabB, 'b@example.com');

    await seedList('list-edit', ownerId, 'public_edit');
    await recordSharedListAccess(db, collabA, 'list-edit', false);
    await recordSharedListAccess(db, collabB, 'list-edit', false);
    // Even if an owner row somehow exists in shared_list_access, UNION deduplicates it.
    await db
      .prepare(
        'INSERT INTO shared_list_access (user_id, list_id, opened_at, notifications_muted) VALUES (?, ?, ?, 0)',
      )
      .bind(ownerId, 'list-edit', now - 1000)
      .run();

    // Reminder created by owner (or legacy null reminder_user_id)
    await seedDueTodo('todo-owner', 'list-edit', null);
    // Reminder created by collaborator A
    await seedDueTodo('todo-collab', 'list-edit', collabA);

    const rows = await getDueReminderRecipients(db, now);
    const recipientsForOwnerTodo = rows
      .filter((r) => r.id === 'todo-owner')
      .map((r) => r.userId)
      .sort();
    const recipientsForCollabTodo = rows
      .filter((r) => r.id === 'todo-collab')
      .map((r) => r.userId)
      .sort();

    expect(recipientsForOwnerTodo).toEqual([collabA, collabB, ownerId]);
    expect(recipientsForCollabTodo).toEqual([collabA, collabB, ownerId]);
  });

  it('does not fan out reminders to collaborators on public_read or private lists', async () => {
    await seedUser(ownerId, 'owner@example.com');
    await seedUser(collabA, 'a@example.com');

    await seedList('list-read', ownerId, 'public_read');
    await seedList('list-priv', ownerId, 'private');
    await recordSharedListAccess(db, collabA, 'list-read', false);
    await recordSharedListAccess(db, collabA, 'list-priv', false);

    await seedDueTodo('todo-read', 'list-read', ownerId);
    await seedDueTodo('todo-priv', 'list-priv', ownerId);

    const rows = await getDueReminderRecipients(db, now);
    expect(rows.filter((r) => r.id === 'todo-read').map((r) => r.userId)).toEqual([ownerId]);
    expect(rows.filter((r) => r.id === 'todo-priv').map((r) => r.userId)).toEqual([ownerId]);
  });

  it('excludes muted collaborators while keeping owner and unmuted collaborators', async () => {
    await seedUser(ownerId, 'owner@example.com');
    await seedUser(collabA, 'a@example.com');
    await seedUser(collabMuted, 'muted@example.com');

    await seedList('list-mute', ownerId, 'public_edit');
    await recordSharedListAccess(db, collabA, 'list-mute', false);
    await recordSharedListAccess(db, collabMuted, 'list-mute', false);

    const updated = await setSharedListNotificationsMuted(db, collabMuted, 'list-mute', true);
    expect(updated).toBe(true);

    await seedDueTodo('todo-1', 'list-mute', ownerId);

    const rows = await getDueReminderRecipients(db, now);
    const recipientIds = rows
      .filter((r) => r.id === 'todo-1')
      .map((r) => r.userId)
      .sort();
    expect(recipientIds).toEqual([collabA, ownerId]);

    // Verify shared list access is still intact and notificationsMuted is exposed
    const shared = await listSharedWithMe(db, collabMuted);
    expect(shared.map((l) => l.id)).toEqual(['list-mute']);
    const serialized = await serializeListRows(db, shared, collabMuted);
    expect(serialized[0].notificationsMuted).toBe(true);
  });

  it('suppresses only the archiving user and only marks reminder_sent when zero eligible recipients remain', async () => {
    await seedUser(ownerId, 'owner@example.com');
    await seedUser(collabA, 'a@example.com');
    await seedUser(collabMuted, 'muted@example.com');

    await seedList('list-arch', ownerId, 'public_edit');
    await recordSharedListAccess(db, collabA, 'list-arch', false);
    await recordSharedListAccess(db, collabMuted, 'list-arch', false);
    await setSharedListNotificationsMuted(db, collabMuted, 'list-arch', true);

    await seedDueTodo('todo-arch', 'list-arch', ownerId);

    // Owner archives the list: collaborator A is still unarchived & unmuted
    await db
      .prepare('INSERT INTO list_archives (user_id, list_id, archived_at) VALUES (?, ?, ?)')
      .bind(ownerId, 'list-arch', now - 2000)
      .run();

    const suppressedAfterOwner = await suppressDueRemindersForArchivedRecipients(db, now);
    expect(suppressedAfterOwner).toBe(0);

    const rowsAfterOwnerArchive = await getDueReminderRecipients(db, now);
    expect(rowsAfterOwnerArchive.map((r) => r.userId)).toEqual([collabA]);

    // Now collaborator A also archives the list (collabMuted is muted, so zero eligible remain)
    await db
      .prepare('INSERT INTO list_archives (user_id, list_id, archived_at) VALUES (?, ?, ?)')
      .bind(collabA, 'list-arch', now - 2000)
      .run();

    const suppressedAfterAll = await suppressDueRemindersForArchivedRecipients(db, now);
    expect(suppressedAfterAll).toBe(1);

    const todoRow = await db
      .prepare('SELECT reminder_sent FROM todos WHERE id = ?')
      .bind('todo-arch')
      .first<{ reminder_sent: number }>();
    expect(todoRow?.reminder_sent).toBe(1);
    expect(await getDueReminderRecipients(db, now)).toEqual([]);
  });

  it('handles PATCH /api/v1/lists/:id/shared auth, validation, persistence, and keeps access', async () => {
    await seedList('list-api', ownerId, 'public_edit');
    await recordSharedListAccess(db, collabA, 'list-api', false);

    // Unauthenticated -> 401
    const unauthRes = await listSharedAction({
      request: new Request('http://localhost/api/v1/lists/list-api/shared', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notificationsMuted: true }),
      }),
      params: { id: 'list-api' },
      context: makeContext(null),
    });
    expect(unauthRes.status).toBe(401);

    // Invalid method -> 405
    const methodRes = await listSharedAction({
      request: new Request('http://localhost/api/v1/lists/list-api/shared', {
        method: 'POST',
      }),
      params: { id: 'list-api' },
      context: makeContext({ userId: collabA, email: 'a@example.com', token: 'tok' }),
    });
    expect(methodRes.status).toBe(405);

    // Invalid payload -> 400
    const badRes = await listSharedAction({
      request: new Request('http://localhost/api/v1/lists/list-api/shared', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notificationsMuted: 'yes' }),
      }),
      params: { id: 'list-api' },
      context: makeContext({ userId: collabA, email: 'a@example.com', token: 'tok' }),
    });
    expect(badRes.status).toBe(400);

    // Owner cannot mute via shared_list_access -> 404
    const ownerRes = await listSharedAction({
      request: new Request('http://localhost/api/v1/lists/list-api/shared', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notificationsMuted: true }),
      }),
      params: { id: 'list-api' },
      context: makeContext({ userId: ownerId, email: 'owner@example.com', token: 'tok' }),
    });
    expect(ownerRes.status).toBe(404);

    // Collaborator without shared_list_access -> 404
    const strangerRes = await listSharedAction({
      request: new Request('http://localhost/api/v1/lists/list-api/shared', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notificationsMuted: true }),
      }),
      params: { id: 'list-api' },
      context: makeContext({ userId: collabB, email: 'b@example.com', token: 'tok' }),
    });
    expect(strangerRes.status).toBe(404);

    // Collaborator with access mutes notifications -> 200
    const muteRes = await listSharedAction({
      request: new Request('http://localhost/api/v1/lists/list-api/shared', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notificationsMuted: true }),
      }),
      params: { id: 'list-api' },
      context: makeContext({ userId: collabA, email: 'a@example.com', token: 'tok' }),
    });
    expect(muteRes.status).toBe(200);
    expect(await muteRes.json()).toEqual({ success: true, notificationsMuted: true });

    // GET /api/v1/lists?scope=shared reflects notificationsMuted: true and preserves access
    const getRes = await listsLoader({
      request: new Request('http://localhost/api/v1/lists?scope=shared'),
      params: {},
      context: makeContext({ userId: collabA, email: 'a@example.com', token: 'tok' }),
    });
    expect(getRes.status).toBe(200);
    const getData = (await getRes.json()) as {
      lists: Array<{ id: string; notificationsMuted?: boolean }>;
    };
    expect(getData.lists).toHaveLength(1);
    expect(getData.lists[0].id).toBe('list-api');
    expect(getData.lists[0].notificationsMuted).toBe(true);

    // Unmute -> 200
    const unmuteRes = await listSharedAction({
      request: new Request('http://localhost/api/v1/lists/list-api/shared', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notificationsMuted: false }),
      }),
      params: { id: 'list-api' },
      context: makeContext({ userId: collabA, email: 'a@example.com', token: 'tok' }),
    });
    expect(unmuteRes.status).toBe(200);
    expect(await unmuteRes.json()).toEqual({ success: true, notificationsMuted: false });
  });

  it('excludes a muted collaborator even when they are reminder_user_id', async () => {
    await seedUser(ownerId, 'owner@example.com');
    await seedUser(collabA, 'a@example.com');
    await seedUser(collabMuted, 'muted@example.com');

    await seedList('list-muted-creator', ownerId, 'public_edit');
    await recordSharedListAccess(db, collabA, 'list-muted-creator', false);
    await recordSharedListAccess(db, collabMuted, 'list-muted-creator', false);
    await setSharedListNotificationsMuted(db, collabMuted, 'list-muted-creator', true);

    await seedDueTodo('todo-muted-creator', 'list-muted-creator', collabMuted);

    const rows = await getDueReminderRecipients(db, now);
    const recipientIds = rows
      .filter((r) => r.id === 'todo-muted-creator')
      .map((r) => r.userId)
      .sort();
    expect(recipientIds).toEqual([collabA, ownerId]);
  });

  it('suppresses a reminder when owner archived and the reminder_user_id collaborator is muted', async () => {
    await seedUser(ownerId, 'owner@example.com');
    await seedUser(collabMuted, 'muted@example.com');

    await seedList('list-arch-muted-creator', ownerId, 'public_edit');
    await recordSharedListAccess(db, collabMuted, 'list-arch-muted-creator', false);
    await setSharedListNotificationsMuted(db, collabMuted, 'list-arch-muted-creator', true);

    await seedDueTodo('todo-arch-muted-creator', 'list-arch-muted-creator', collabMuted);

    await db
      .prepare('INSERT INTO list_archives (user_id, list_id, archived_at) VALUES (?, ?, ?)')
      .bind(ownerId, 'list-arch-muted-creator', now - 2000)
      .run();

    const suppressed = await suppressDueRemindersForArchivedRecipients(db, now);
    expect(suppressed).toBe(1);

    const todoRow = await db
      .prepare('SELECT reminder_sent FROM todos WHERE id = ?')
      .bind('todo-arch-muted-creator')
      .first<{ reminder_sent: number }>();
    expect(todoRow?.reminder_sent).toBe(1);
    expect(await getDueReminderRecipients(db, now)).toEqual([]);
  });
});
