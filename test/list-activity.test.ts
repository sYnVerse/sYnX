import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { env } from 'cloudflare:test';
import {
  deleteRequestActivitySummary,
  isActivityListRow,
  listActivityForOwner,
  logListActivity,
} from '../backend/services/list-activity.server';

const ownerId = 'user-owner-activity';
const collaboratorId = 'user-collab-activity';
const guestId = 'guest_abcdef12-3456-7890-abcd-ef1234567890';

async function seedSharedList(listId: string, shareMode = 'public_edit') {
  await env.DB.prepare(
    'INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)',
  )
    .bind(listId, 'Shared Activity List', ownerId, Date.now(), shareMode)
    .run();
}

describe('list activity log', () => {
  let db: D1Database;

  beforeEach(async () => {
    db = env.DB;
  });

  afterEach(async () => {
    await db.exec('DELETE FROM list_activity');
    await db.exec('DELETE FROM todos');
    await db.exec('DELETE FROM lists');
    await db.exec('DELETE FROM user_settings');
  });

  it('only the list owner can read the activity log', async () => {
    const listId = 'list-activity-owner-only';
    await seedSharedList(listId);

    await logListActivity(db, {
      listId,
      action: 'task_created',
      actorId: collaboratorId,
      isOwner: false,
      shareMode: 'public_edit',
      clientIp: '198.51.100.20',
      summary: 'Hello',
    });

    const asOwner = await listActivityForOwner(db, listId, ownerId);
    expect(asOwner.kind).toBe('ok');
    if (asOwner.kind !== 'ok') return;
    expect(asOwner.entries).toHaveLength(1);
    expect(asOwner.entries[0].clientIp).toBe('198.51.100.20');

    const asCollaborator = await listActivityForOwner(db, listId, collaboratorId);
    expect(asCollaborator.kind).toBe('forbidden');
  });

  it('logs a guest delete request with guest label and IP', async () => {
    const listId = 'list-activity-guest-delete';
    const todoId = 'todo-activity-guest-delete';
    await seedSharedList(listId);
    await db
      .prepare(
        'INSERT INTO todos (id, list_id, text, completed, created_at) VALUES (?, ?, ?, 0, ?)',
      )
      .bind(todoId, listId, 'Buy milk', Date.now())
      .run();

    await logListActivity(db, {
      listId,
      taskId: todoId,
      action: 'delete_requested',
      actorId: guestId,
      isOwner: false,
      shareMode: 'public_edit',
      clientIp: '203.0.113.10',
      userAgent: 'TestAgent/1.0',
      summary: deleteRequestActivitySummary('task', 'Buy milk'),
    });

    const result = await listActivityForOwner(db, listId, ownerId);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    expect(result.entries).toHaveLength(1);
    const entry = result.entries[0];
    expect(entry.action).toBe('delete_requested');
    expect(entry.actorType).toBe('guest');
    expect(entry.actorLabel).toBe('Guest · abcdef12');
    expect(entry.clientIp).toBe('203.0.113.10');
    expect(entry.summary).toContain('Buy milk');
    expect(entry.taskId).toBe(todoId);
  });

  it('logs activity for private lists while omitting client_ip and user_agent', async () => {
    const listId = 'list-activity-private';
    await seedSharedList(listId, 'private');

    await logListActivity(db, {
      listId,
      action: 'task_created',
      actorId: ownerId,
      isOwner: true,
      shareMode: 'private',
      summary: 'Private task added',
      clientIp: '198.51.100.12',
      userAgent: 'TestBrowser/1.0',
    });

    const req = new Request('https://example.com/list', {
      headers: {
        'CF-Connecting-IP': '203.0.113.99',
        'User-Agent': 'PrivateAgent/2.0',
      },
    });
    await logListActivity(db, {
      listId,
      action: 'task_completed',
      actorId: ownerId,
      isOwner: true,
      summary: 'Private task completed without explicit shareMode',
      request: req,
    });

    const { results } = await db
      .prepare(
        'SELECT action, summary, client_ip, user_agent FROM list_activity WHERE list_id = ? ORDER BY created_at ASC, id ASC',
      )
      .bind(listId)
      .all<{
        action: string;
        summary: string;
        client_ip: string | null;
        user_agent: string | null;
      }>();

    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({
      action: 'task_created',
      summary: 'Private task added',
      client_ip: null,
      user_agent: null,
    });
    expect(results[1]).toMatchObject({
      action: 'task_completed',
      summary: 'Private task completed without explicit shareMode',
      client_ip: null,
      user_agent: null,
    });
  });

  it('skips logging cleanly when list does not exist (e.g. guest lists)', async () => {
    await logListActivity(db, {
      listId: 'guest-nonexistent-list',
      action: 'task_created',
      actorId: ownerId,
      isOwner: true,
      summary: 'Should be skipped cleanly',
    });

    const row = await db
      .prepare('SELECT COUNT(*) AS c FROM list_activity WHERE list_id = ?')
      .bind('guest-nonexistent-list')
      .first<{ c: number }>();
    expect(row?.c ?? 0).toBe(0);
  });

  it('logs task_completed when completing or rescheduling a recurring task', async () => {
    const listId = 'list-activity-rescheduled';
    const todoId = 'todo-activity-rescheduled';
    await seedSharedList(listId);

    const toggled = { completed: false, rescheduled: true };
    const action = toggled.completed || toggled.rescheduled ? 'task_completed' : 'task_uncompleted';

    await logListActivity(db, {
      listId,
      taskId: todoId,
      action,
      actorId: collaboratorId,
      isOwner: false,
      shareMode: 'public_edit',
      summary: 'Repeating workout',
    });

    const asOwner = await listActivityForOwner(db, listId, ownerId);
    expect(asOwner.kind).toBe('ok');
    if (asOwner.kind !== 'ok') return;
    expect(asOwner.entries).toHaveLength(1);
    expect(asOwner.entries[0].action).toBe('task_completed');
  });

  it('isActivityListRow accepts omitted, null, and string share_mode and rejects wrong types', () => {
    const base = { id: 'list-1', name: 'Groceries', owner_id: ownerId };
    expect(isActivityListRow(base)).toBe(true);
    expect(isActivityListRow({ ...base, share_mode: undefined })).toBe(true);
    expect(isActivityListRow({ ...base, share_mode: null })).toBe(true);
    expect(isActivityListRow({ ...base, share_mode: 'public_edit' })).toBe(true);
    expect(isActivityListRow({ ...base, share_mode: 123 })).toBe(false);
    expect(isActivityListRow({ ...base, share_mode: {} })).toBe(false);
    expect(isActivityListRow({ ...base, share_mode: false })).toBe(false);
  });
});
