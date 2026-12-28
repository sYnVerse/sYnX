import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:test';
import { action as todoByIdAction } from '../backend/api/v1/todos.$id';
import * as listSyncBroadcast from '../backend/services/list-sync-broadcast.server';
import { UpdateTodoSchema } from '../shared';
import * as v from 'valibot';

vi.mock('../backend/services/auth.server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../backend/services/auth.server')>();
  return {
    ...actual,
    verifyBearerToken: vi.fn(async () => ({
      userId: 'move-owner',
      email: 'owner@example.com',
      token: 'test-token',
    })),
  };
});

const OWNER_ID = 'move-owner';
const OTHER_USER_ID = 'other-user';

function putTodo(todoId: string, body: Record<string, unknown>): Promise<Response> {
  return todoByIdAction({
    request: new Request(`https://synx.test/api/v1/todos/${todoId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-token',
      },
      body: JSON.stringify(body),
    }),
    params: { id: todoId },
    context: { cloudflare: { env } },
  });
}

describe('Move tasks between lists API (#396)', () => {
  let db: D1Database;

  beforeEach(async () => {
    db = env.DB;
    const now = Date.now();
    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, 'private')",
      )
      .bind('list-src', 'Source List', OWNER_ID, now)
      .run();
    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, 'private')",
      )
      .bind('list-dest', 'Destination List', OWNER_ID, now)
      .run();
    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, 'public_read')",
      )
      .bind('list-readonly', 'Read Only List', OTHER_USER_ID, now)
      .run();
    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, 'private')",
      )
      .bind('list-private-other', 'Other Private', OTHER_USER_ID, now)
      .run();

    await db
      .prepare(
        `INSERT INTO todos (
          id, list_id, text, completed, priority, reminder_at, recurrence,
          duration_minutes, started_at, started_by, created_at, version
        ) VALUES (?, ?, ?, 0, 'high', ?, 'daily', 30, ?, ?, ?, 1)`,
      )
      .bind('todo-1', 'list-src', 'Task to move', now + 60_000, now - 10_000, OWNER_ID, now)
      .run();

    await db
      .prepare(
        'INSERT INTO todos (id, list_id, parent_id, text, completed, created_at, version) VALUES (?, ?, ?, ?, 0, ?, 1)',
      )
      .bind('sub-1', 'list-src', 'todo-1', 'Child subtask', now)
      .run();

    await db
      .prepare(
        `INSERT INTO task_completions (
          id, todo_id, list_id, user_id, started_by, task_text, completed_at, duration_seconds, source
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 120, 'web')`,
      )
      .bind('comp-1', 'todo-1', 'list-src', OWNER_ID, OWNER_ID, 'Task to move', now - 5_000)
      .run();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await db.exec('DELETE FROM task_completions');
    await db.exec('DELETE FROM list_archives');
    await db.exec('DELETE FROM list_activity');
    await db.exec('DELETE FROM todos');
    await db.exec('DELETE FROM lists');
  });

  it('validates listId in UpdateTodoSchema', () => {
    const parsed = v.parse(UpdateTodoSchema, { listId: 'list-dest' });
    expect(parsed.listId).toBe('list-dest');
  });

  it('moves task and subtasks, preserves fields/completions, logs activity, and broadcasts to both lists', async () => {
    const broadcastSpy = vi.spyOn(listSyncBroadcast, 'broadcastListUpdate');

    const res = await putTodo('todo-1', { listId: 'list-dest' });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      success: boolean;
      todo: {
        id: string;
        listId: string;
        priority: string;
        durationMinutes: number;
        startedAt: number;
      };
    };
    expect(json.success).toBe(true);
    expect(json.todo.listId).toBe('list-dest');
    expect(json.todo.priority).toBe('high');
    expect(json.todo.durationMinutes).toBe(30);
    expect(json.todo.startedAt).toBeTypeOf('number');

    const movedSub = await db
      .prepare("SELECT list_id FROM todos WHERE id = 'sub-1'")
      .first<{ list_id: string }>();
    expect(movedSub?.list_id).toBe('list-dest');

    const completion = await db
      .prepare("SELECT id, todo_id FROM task_completions WHERE id = 'comp-1'")
      .first<{ id: string; todo_id: string }>();
    expect(completion?.todo_id).toBe('todo-1');

    const activities = await db
      .prepare('SELECT list_id, summary FROM list_activity ORDER BY list_id')
      .all<{ list_id: string; summary: string }>();
    expect(activities.results?.map((a) => a.list_id).sort()).toEqual(['list-dest', 'list-src']);

    const broadcastLists = broadcastSpy.mock.calls.map((c) => c[2].listId).sort();
    expect(broadcastLists).toEqual(['list-dest', 'list-src']);
  });

  it('rejects moves to read-only (403), private (403), or missing (404) destination lists', async () => {
    const resReadOnly = await putTodo('todo-1', { listId: 'list-readonly' });
    expect(resReadOnly.status).toBe(403);

    const resPrivate = await putTodo('todo-1', { listId: 'list-private-other' });
    expect(resPrivate.status).toBe(403);

    const resMissing = await putTodo('todo-1', { listId: 'list-does-not-exist' });
    expect(resMissing.status).toBe(404);

    const stillInSrc = await db
      .prepare("SELECT list_id FROM todos WHERE id = 'todo-1'")
      .first<{ list_id: string }>();
    expect(stillInSrc?.list_id).toBe('list-src');
  });

  it('increments lists.revision on both source and destination lists when moving a task with no subtasks', async () => {
    const now = Date.now();
    await db
      .prepare(
        'INSERT INTO todos (id, list_id, text, completed, created_at, version) VALUES (?, ?, ?, 0, ?, 1)',
      )
      .bind('solo-1', 'list-src', 'Solo task', now)
      .run();

    const beforeSrc = await db
      .prepare("SELECT revision FROM lists WHERE id = 'list-src'")
      .first<{ revision: number }>();
    const beforeDest = await db
      .prepare("SELECT revision FROM lists WHERE id = 'list-dest'")
      .first<{ revision: number }>();

    const res = await putTodo('solo-1', { listId: 'list-dest' });
    expect(res.status).toBe(200);

    const afterSrc = await db
      .prepare("SELECT revision FROM lists WHERE id = 'list-src'")
      .first<{ revision: number }>();
    const afterDest = await db
      .prepare("SELECT revision FROM lists WHERE id = 'list-dest'")
      .first<{ revision: number }>();

    expect(Number(afterSrc?.revision)).toBe(Number(beforeSrc?.revision ?? 0) + 1);
    expect(Number(afterDest?.revision)).toBe(Number(beforeDest?.revision ?? 0) + 1);
  });

  it('rejects moving a subtask independently (400) and leaves it in source list', async () => {
    const res = await putTodo('sub-1', { listId: 'list-dest' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Subtasks cannot be moved independently' });

    const stillInSrc = await db
      .prepare("SELECT list_id FROM todos WHERE id = 'sub-1'")
      .first<{ list_id: string }>();
    expect(stillInSrc?.list_id).toBe('list-src');
  });

  it('rejects moving a task into an archived destination list (400) and leaves it in source list', async () => {
    const now = Date.now();
    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, 'private')",
      )
      .bind('list-archived', 'Archived List', OWNER_ID, now)
      .run();
    await db
      .prepare('INSERT INTO list_archives (list_id, user_id, archived_at) VALUES (?, ?, ?)')
      .bind('list-archived', OWNER_ID, now)
      .run();

    const res = await putTodo('todo-1', { listId: 'list-archived' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Cannot move tasks to an archived list' });

    const stillInSrc = await db
      .prepare("SELECT list_id FROM todos WHERE id = 'todo-1'")
      .first<{ list_id: string }>();
    expect(stillInSrc?.list_id).toBe('list-src');
  });

  it('returns 403 when moving a task into an archived read-only destination list', async () => {
    await db
      .prepare('INSERT INTO list_archives (list_id, user_id, archived_at) VALUES (?, ?, ?)')
      .bind('list-readonly', OWNER_ID, Date.now())
      .run();

    const res = await putTodo('todo-1', { listId: 'list-readonly' });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: 'Edit permission denied for destination list',
    });

    const stillInSrc = await db
      .prepare("SELECT list_id FROM todos WHERE id = 'todo-1'")
      .first<{ list_id: string }>();
    expect(stillInSrc?.list_id).toBe('list-src');
  });
});
