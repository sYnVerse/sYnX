import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RouterContextProvider } from 'react-router';
import { env as workerEnv } from 'cloudflare:test';
import { BATCH_TODO_MAX_IDS, type BatchTodoResponse } from '@synx/shared';
import { MAX_TASKS_PER_LIST } from '@synx/shared/write-limits';
import { handleApiRequest } from '../backend/api/router';
import { cloudflareContext } from '../backend/services/context.server';
import * as authServer from '../backend/services/auth.server';
import * as broadcastServer from '../backend/services/list-sync-broadcast.server';

function createProvider(): RouterContextProvider {
  const provider = new RouterContextProvider();
  provider.set(cloudflareContext, {
    env: { DB: workerEnv.DB } as unknown as Env,
    ctx: { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext,
  });
  return provider;
}

async function callBatch(
  method: string,
  body?: unknown,
  token = 'test-token',
  headersExtra: Record<string, string> = {},
): Promise<Response> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...headersExtra,
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await handleApiRequest(
    new Request('https://synx.test/api/v1/todos/batch', {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
    createProvider(),
  );
  if (!res) {
    throw new Error('Expected API router to handle /api/v1/todos/batch');
  }
  return res;
}

async function callScopeAll(token = 'test-token'): Promise<Response> {
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await handleApiRequest(
    new Request('https://synx.test/api/v1/todos?scope=all', {
      method: 'GET',
      headers,
    }),
    createProvider(),
  );
  if (!res) {
    throw new Error('Expected API router to handle /api/v1/todos?scope=all');
  }
  return res;
}

describe('POST /api/v1/todos/batch & GET /api/v1/todos?scope=all (#397, #447)', () => {
  let db: D1Database;
  const userId = 'batch-user-1';
  const otherOwnerId = 'batch-other-owner';
  const thirdUserId = 'batch-other-collab';

  beforeEach(async () => {
    db = workerEnv.DB;
    vi.restoreAllMocks();
    vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValue({
      userId,
      email: 'batch@example.com',
      token: 'test-token',
    });

    await db.exec('DELETE FROM pending_delete_requests');
    await db.exec('DELETE FROM task_completions');
    await db.exec('DELETE FROM list_activity');
    await db.exec('DELETE FROM list_archives');
    await db.exec('DELETE FROM shared_list_access');
    await db.exec('DELETE FROM todos');
    await db.exec('DELETE FROM lists');
  });

  afterEach(async () => {
    vi.useRealTimers();
    await db.exec('DELETE FROM pending_delete_requests');
    await db.exec('DELETE FROM task_completions');
    await db.exec('DELETE FROM list_activity');
    await db.exec('DELETE FROM list_archives');
    await db.exec('DELETE FROM shared_list_access');
    await db.exec('DELETE FROM todos');
    await db.exec('DELETE FROM lists');
  });

  it('enforces auth (401), method guard (405), and request validation (400)', async () => {
    const getRes = await callBatch('GET');
    expect(getRes.status).toBe(405);

    vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValueOnce(null);
    const unauthRes = await callBatch('POST', { action: 'delete', ids: ['t1'] }, '');
    expect(unauthRes.status).toBe(401);

    const emptyIdsRes = await callBatch('POST', { action: 'delete', ids: [] });
    expect(emptyIdsRes.status).toBe(400);

    const tooManyIds = Array.from({ length: BATCH_TODO_MAX_IDS + 1 }, (_, i) => `t-${i}`);
    const maxIdsRes = await callBatch('POST', { action: 'delete', ids: tooManyIds });
    expect(maxIdsRes.status).toBe(400);

    const invalidActionRes = await callBatch('POST', { action: 'archive', ids: ['t1'] });
    expect(invalidActionRes.status).toBe(400);

    // Non-finite reminderAt (e.g. string or Infinity serialized or rejected by schema)
    const nonFiniteRes = await callBatch('POST', {
      action: 'reschedule',
      ids: ['t1'],
      reminderAt: 'not-a-number',
    });
    expect(nonFiniteRes.status).toBe(400);
  });

  it('routes /api/v1/todos/batch without matching /api/v1/todos/:id', async () => {
    const res = await callBatch('POST', {
      action: 'delete',
      ids: ['nonexistent-id'],
    });
    expect(res.status).toBe(200);
    const payload = (await res.json()) as BatchTodoResponse;
    expect(payload).toEqual({
      success: true,
      action: 'delete',
      updatedListIds: [],
      deletedIds: [],
      requestedIds: [],
      alreadyRequestedIds: [],
      skipped: [{ id: 'nonexistent-id', reason: 'not_found' }],
    });
  });

  describe('action: complete', () => {
    it('completes mixed normal and recurring tasks, advancing recurring from immutable anchor', async () => {
      const now = Date.UTC(2026, 11, 16, 12, 0, 0);
      const anchorAt = Date.UTC(2026, 11, 1, 9, 0, 0);
      const reminderAt = Date.UTC(2026, 11, 16, 9, 0, 0);
      const expectedNextAt = Date.UTC(2027, 0, 1, 9, 0, 0);
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'private', ?)",
        )
        .bind('list-1', 'Work', userId, now)
        .run();

      await db
        .prepare(
          `INSERT INTO todos (id, list_id, text, completed, recurrence, reminder_at, recurrence_anchor_at, reminder_user_id, created_at)
           VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?)`,
        )
        .bind('normal-1', 'list-1', 'Normal task', 'none', null, null, null, now)
        .run();

      await db
        .prepare(
          `INSERT INTO todos (id, list_id, text, completed, recurrence, reminder_at, recurrence_anchor_at, reminder_user_id, created_at)
           VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?)`,
        )
        .bind('recur-1', 'list-1', 'Monthly review', 'monthly', reminderAt, anchorAt, userId, now)
        .run();

      const res = await callBatch('POST', {
        action: 'complete',
        ids: ['normal-1', 'recur-1'],
      });
      expect(res.status).toBe(200);
      const payload = (await res.json()) as BatchTodoResponse;
      expect(payload.success).toBe(true);
      expect(payload.action).toBe('complete');
      expect(payload.completedIds).toEqual(['normal-1']);
      expect(payload.rescheduledIds).toEqual(['recur-1']);
      expect(payload.alreadyCompletedIds).toEqual([]);
      expect(payload.updatedListIds).toEqual(['list-1']);
      expect(payload.skipped).toEqual([]);

      const normalRow = await db
        .prepare('SELECT completed FROM todos WHERE id = ?')
        .bind('normal-1')
        .first<{ completed: number }>();
      expect(normalRow?.completed).toBe(1);

      const recurRow = await db
        .prepare('SELECT completed, reminder_at, recurrence_anchor_at FROM todos WHERE id = ?')
        .bind('recur-1')
        .first<{
          completed: number;
          reminder_at: number | null;
          recurrence_anchor_at: number | null;
        }>();
      expect(recurRow?.completed).toBe(0);
      expect(recurRow?.recurrence_anchor_at).toBe(anchorAt);
      expect(recurRow?.reminder_at).toBe(expectedNextAt);
    });

    it('returns openSubtasksConflicts when subtaskAction is omitted and succeeds with complete or promote', async () => {
      const now = Date.UTC(2026, 3, 10, 12, 0, 0);
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'private', ?)",
        )
        .bind('list-sub', 'Subtasks List', userId, now)
        .run();

      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, completed, created_at) VALUES (?, ?, ?, 0, ?)',
        )
        .bind('parent-1', 'list-sub', 'Parent One', now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, parent_id, text, completed, created_at) VALUES (?, ?, ?, ?, 0, ?)',
        )
        .bind('sub-1', 'list-sub', 'parent-1', 'Child One', now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, completed, created_at) VALUES (?, ?, ?, 0, ?)',
        )
        .bind('plain-1', 'list-sub', 'Plain One', now)
        .run();

      // Omitting subtaskAction records conflict without aborting plain-1
      const conflictRes = await callBatch('POST', {
        action: 'complete',
        ids: ['parent-1', 'plain-1'],
      });
      expect(conflictRes.status).toBe(200);
      const conflictPayload = (await conflictRes.json()) as BatchTodoResponse;
      expect(conflictPayload.completedIds).toEqual(['plain-1']);
      expect(conflictPayload.openSubtasksConflicts).toEqual([
        {
          id: 'parent-1',
          text: 'Parent One',
          openSubtaskCount: 1,
          pendingDeleteCount: 0,
        },
      ]);

      // With subtaskAction: "complete", parent and subtask are both completed
      const completeRes = await callBatch('POST', {
        action: 'complete',
        ids: ['parent-1'],
        subtaskAction: 'complete',
      });
      expect(completeRes.status).toBe(200);
      const completePayload = (await completeRes.json()) as BatchTodoResponse;
      expect(completePayload.completedIds).toEqual(['parent-1']);
      expect(completePayload.openSubtasksConflicts).toBeUndefined();

      const sub1Row = await db
        .prepare('SELECT completed FROM todos WHERE id = ?')
        .bind('sub-1')
        .first<{ completed: number }>();
      expect(sub1Row?.completed).toBe(1);

      // With subtaskAction: "promote", parent completes and open subtask is promoted to top-level
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, completed, created_at) VALUES (?, ?, ?, 0, ?)',
        )
        .bind('parent-2', 'list-sub', 'Parent Two', now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, parent_id, text, completed, created_at) VALUES (?, ?, ?, ?, 0, ?)',
        )
        .bind('sub-2', 'list-sub', 'parent-2', 'Child Two', now)
        .run();

      const promoteRes = await callBatch('POST', {
        action: 'complete',
        ids: ['parent-2'],
        subtaskAction: 'promote',
      });
      expect(promoteRes.status).toBe(200);
      const promotePayload = (await promoteRes.json()) as BatchTodoResponse;
      expect(promotePayload.completedIds).toEqual(['parent-2']);

      const sub2Row = await db
        .prepare('SELECT parent_id, completed FROM todos WHERE id = ?')
        .bind('sub-2')
        .first<{ parent_id: string | null; completed: number }>();
      expect(sub2Row?.parent_id).toBeNull();
      expect(sub2Row?.completed).toBe(0);
    });
  });

  describe('action: reschedule', () => {
    it('preserves recurrence_anchor_at by default, updates when requested, and clears anchor when reminderAt is null', async () => {
      const now = Date.UTC(2026, 3, 10, 12, 0, 0);
      const anchorAt = Date.UTC(2026, 3, 1, 9, 0, 0);
      const initialReminder = Date.UTC(2026, 3, 5, 9, 0, 0);
      const newReminder = Date.UTC(2026, 3, 12, 14, 0, 0);
      const updatedReminder = Date.UTC(2026, 3, 15, 16, 0, 0);

      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'private', ?)",
        )
        .bind('list-resched', 'Resched', userId, now)
        .run();

      await db
        .prepare(
          `INSERT INTO todos (id, list_id, text, completed, recurrence, reminder_at, recurrence_anchor_at, created_at)
           VALUES (?, ?, ?, 0, 'weekly', ?, ?, ?)`,
        )
        .bind('r1', 'list-resched', 'Weekly sync', initialReminder, anchorAt, now)
        .run();

      // Default: updateRecurrenceAnchor omitted -> preserves anchorAt
      const res1 = await callBatch('POST', {
        action: 'reschedule',
        ids: ['r1'],
        reminderAt: newReminder,
      });
      expect(res1.status).toBe(200);
      const payload1 = (await res1.json()) as BatchTodoResponse;
      expect(payload1.rescheduledIds).toEqual(['r1']);
      expect(payload1.updatedListIds).toEqual(['list-resched']);

      let row = await db
        .prepare('SELECT reminder_at, recurrence_anchor_at FROM todos WHERE id = ?')
        .bind('r1')
        .first<{ reminder_at: number | null; recurrence_anchor_at: number | null }>();
      expect(row?.reminder_at).toBe(newReminder);
      expect(row?.recurrence_anchor_at).toBe(anchorAt);

      // updateRecurrenceAnchor: true -> updates anchor
      const res2 = await callBatch('POST', {
        action: 'reschedule',
        ids: ['r1'],
        reminderAt: updatedReminder,
        updateRecurrenceAnchor: true,
      });
      expect(res2.status).toBe(200);
      row = await db
        .prepare('SELECT reminder_at, recurrence_anchor_at FROM todos WHERE id = ?')
        .bind('r1')
        .first<{ reminder_at: number | null; recurrence_anchor_at: number | null }>();
      expect(row?.reminder_at).toBe(updatedReminder);
      expect(row?.recurrence_anchor_at).toBe(updatedReminder);

      // Clearing reminder (reminderAt: null) -> clears recurrence_anchor_at
      const res3 = await callBatch('POST', {
        action: 'reschedule',
        ids: ['r1'],
        reminderAt: null,
      });
      expect(res3.status).toBe(200);
      row = await db
        .prepare('SELECT reminder_at, recurrence_anchor_at FROM todos WHERE id = ?')
        .bind('r1')
        .first<{ reminder_at: number | null; recurrence_anchor_at: number | null }>();
      expect(row?.reminder_at).toBeNull();
      expect(row?.recurrence_anchor_at).toBeNull();
    });
  });

  describe('action: move', () => {
    it('moves cross-list, deduplicates parent+subtask, skips standalone subtasks & already-in-list, and emits 1 broadcast per list', async () => {
      const now = Date.UTC(2026, 3, 10, 12, 0, 0);
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'private', ?)",
        )
        .bind('src-list', 'Source', userId, now)
        .run();
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'private', ?)",
        )
        .bind('dest-list', 'Destination', userId, now)
        .run();

      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, completed, created_at) VALUES (?, ?, ?, 0, ?)',
        )
        .bind('p1', 'src-list', 'Parent 1', now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, parent_id, text, completed, created_at) VALUES (?, ?, ?, ?, 0, ?)',
        )
        .bind('s1', 'src-list', 'p1', 'Sub 1', now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, completed, created_at) VALUES (?, ?, ?, 0, ?)',
        )
        .bind('p2', 'src-list', 'Parent 2', now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, parent_id, text, completed, created_at) VALUES (?, ?, ?, ?, 0, ?)',
        )
        .bind('s2', 'src-list', 'p2', 'Standalone Sub', now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, completed, created_at) VALUES (?, ?, ?, 0, ?)',
        )
        .bind('already', 'dest-list', 'Already in dest', now)
        .run();

      const broadcastSpy = vi.spyOn(broadcastServer, 'broadcastListUpdate');

      const res = await callBatch('POST', {
        action: 'move',
        ids: ['p1', 's1', 's2', 'already'],
        targetListId: 'dest-list',
      });
      expect(res.status).toBe(200);
      const payload = (await res.json()) as BatchTodoResponse;
      expect(payload.movedIds).toEqual(['p1']);
      expect(payload.updatedListIds).toEqual(['src-list', 'dest-list']);
      expect(payload.skipped).toEqual([
        { id: 's2', reason: 'subtask_cannot_move_independently' },
        { id: 'already', reason: 'already_in_list' },
      ]);

      const p1Row = await db
        .prepare('SELECT list_id FROM todos WHERE id = ?')
        .bind('p1')
        .first<{ list_id: string }>();
      const s1Row = await db
        .prepare('SELECT list_id FROM todos WHERE id = ?')
        .bind('s1')
        .first<{ list_id: string }>();
      expect(p1Row?.list_id).toBe('dest-list');
      expect(s1Row?.list_id).toBe('dest-list');

      // One broadcast per affected list (src-list and dest-list)
      expect(broadcastSpy).toHaveBeenCalledTimes(2);
      const broadcastedLists = broadcastSpy.mock.calls.map((call) => call[2].listId);
      expect(broadcastedLists).toEqual(['src-list', 'dest-list']);
    });

    it('rejects read-only (403) or archived (400) destination and skips when destination is full', async () => {
      const now = Date.UTC(2026, 3, 10, 12, 0, 0);
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'private', ?)",
        )
        .bind('src-l', 'Source', userId, now)
        .run();
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'public_read', ?)",
        )
        .bind('ro-dest', 'ReadOnly', otherOwnerId, now)
        .run();
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'private', ?)",
        )
        .bind('arch-dest', 'Archived', userId, now)
        .run();
      await db
        .prepare('INSERT INTO list_archives (list_id, user_id, archived_at) VALUES (?, ?, ?)')
        .bind('arch-dest', userId, now)
        .run();
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'private', ?)",
        )
        .bind('full-dest', 'Full', userId, now)
        .run();

      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, completed, created_at) VALUES (?, ?, ?, 0, ?)',
        )
        .bind('m1', 'src-l', 'Move me', now)
        .run();

      const roRes = await callBatch('POST', {
        action: 'move',
        ids: ['m1'],
        targetListId: 'ro-dest',
      });
      expect(roRes.status).toBe(403);

      const archRes = await callBatch('POST', {
        action: 'move',
        ids: ['m1'],
        targetListId: 'arch-dest',
      });
      expect(archRes.status).toBe(400);

      // Fill full-dest to MAX_TASKS_PER_LIST
      const stmts = Array.from({ length: MAX_TASKS_PER_LIST }, (_, idx) =>
        db
          .prepare(
            'INSERT INTO todos (id, list_id, text, completed, created_at) VALUES (?, ?, ?, 0, ?)',
          )
          .bind(`fill-${idx}`, 'full-dest', `Task ${idx}`, now),
      );
      await db.batch(stmts);

      const fullRes = await callBatch('POST', {
        action: 'move',
        ids: ['m1'],
        targetListId: 'full-dest',
      });
      expect(fullRes.status).toBe(200);
      const fullPayload = (await fullRes.json()) as BatchTodoResponse;
      expect(fullPayload.movedIds).toEqual([]);
      expect(fullPayload.skipped).toEqual([{ id: 'm1', reason: 'destination_list_full' }]);

      // Non-existent destination list returns 404
      const missingDestRes = await callBatch('POST', {
        action: 'move',
        ids: ['m1'],
        targetListId: 'does-not-exist',
      });
      expect(missingDestRes.status).toBe(404);

      // Parent + subtask both selected when destination is full reports both in skipped
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, parent_id, text, completed, created_at) VALUES (?, ?, ?, ?, 0, ?)',
        )
        .bind('m1-sub', 'src-l', 'm1', 'Move child', now)
        .run();

      const fullParentSubRes = await callBatch('POST', {
        action: 'move',
        ids: ['m1', 'm1-sub'],
        targetListId: 'full-dest',
      });
      expect(fullParentSubRes.status).toBe(200);
      const fullParentSubPayload = (await fullParentSubRes.json()) as BatchTodoResponse;
      expect(fullParentSubPayload.movedIds).toEqual([]);
      expect(fullParentSubPayload.skipped).toEqual([
        { id: 'm1', reason: 'destination_list_full' },
        { id: 'm1-sub', reason: 'destination_list_full' },
      ]);
    });
  });

  describe('reschedule edge cases & chunking', () => {
    it('skips subtasks, avoids high-urgency broadcast when clearing already-null reminder, and skips no-op writes', async () => {
      const now = Date.UTC(2026, 3, 10, 12, 0, 0);
      const existingReminder = Date.UTC(2026, 3, 12, 9, 0, 0);
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'private', ?)",
        )
        .bind('list-edge', 'Edge', userId, now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, reminder_at, version, created_at) VALUES (?, ?, ?, ?, 1, ?)',
        )
        .bind('e-parent', 'list-edge', 'Parent', null, now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, parent_id, text, reminder_at, version, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)',
        )
        .bind('e-sub', 'list-edge', 'e-parent', 'Subtask', null, now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, reminder_at, version, created_at) VALUES (?, ?, ?, ?, 1, ?)',
        )
        .bind('e-with-rem', 'list-edge', 'With reminder', existingReminder, now)
        .run();

      const broadcastSpy = vi.spyOn(broadcastServer, 'broadcastListUpdate');

      // Unchanged reminderAt (null -> null) and subtask skip
      const noopRes = await callBatch('POST', {
        action: 'reschedule',
        ids: ['e-parent', 'e-sub'],
        reminderAt: null,
      });
      expect(noopRes.status).toBe(200);
      const noopPayload = (await noopRes.json()) as BatchTodoResponse;
      expect(noopPayload.rescheduledIds).toEqual([]);
      expect(noopPayload.updatedListIds).toEqual([]);
      expect(noopPayload.skipped).toEqual([
        { id: 'e-sub', reason: 'subtask_cannot_be_rescheduled' },
      ]);
      expect(broadcastSpy).not.toHaveBeenCalled();

      const unchangedRow = await db
        .prepare('SELECT version FROM todos WHERE id = ?')
        .bind('e-parent')
        .first<{ version: number }>();
      expect(unchangedRow?.version).toBe(1);

      // Unchanged non-null reminderAt with updateRecurrenceAnchor: false -> no-op, no version bump
      const sameRemRes = await callBatch('POST', {
        action: 'reschedule',
        ids: ['e-with-rem'],
        reminderAt: existingReminder,
        updateRecurrenceAnchor: false,
      });
      expect(sameRemRes.status).toBe(200);
      expect(broadcastSpy).not.toHaveBeenCalled();
      const sameRemRow = await db
        .prepare('SELECT version FROM todos WHERE id = ?')
        .bind('e-with-rem')
        .first<{ version: number }>();
      expect(sameRemRow?.version).toBe(1);

      // Clearing reminder on e-parent with updateRecurrenceAnchor: true (had no reminder) -> normal urgency
      const clearNullRes = await callBatch('POST', {
        action: 'reschedule',
        ids: ['e-parent'],
        reminderAt: null,
        updateRecurrenceAnchor: true,
      });
      expect(clearNullRes.status).toBe(200);
      expect(broadcastSpy).toHaveBeenCalledTimes(1);
      expect(broadcastSpy.mock.calls[0]?.[2].pushUrgency).toBe('normal');
    });

    it('handles > 50 IDs across D1 query chunks cleanly', async () => {
      const now = Date.UTC(2026, 3, 10, 12, 0, 0);
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'private', ?)",
        )
        .bind('list-chunk', 'Chunk', userId, now)
        .run();

      const ids: string[] = [];
      const stmts = Array.from({ length: 55 }, (_, idx) => {
        const id = `chunk-${idx}`;
        ids.push(id);
        return db
          .prepare(
            'INSERT INTO todos (id, list_id, text, completed, created_at) VALUES (?, ?, ?, 0, ?)',
          )
          .bind(id, 'list-chunk', `Task ${idx}`, now);
      });
      await db.batch(stmts);

      const res = await callBatch('POST', {
        action: 'complete',
        ids,
      });
      expect(res.status).toBe(200);
      const payload = (await res.json()) as BatchTodoResponse;
      expect(payload.completedIds).toHaveLength(55);
      expect(payload.skipped).toEqual([]);
      expect(payload.updatedListIds).toEqual(['list-chunk']);
    });
  });

  describe('action: delete', () => {
    it("deletes owner tasks directly, deletes collaborator own tasks, and creates/deduplicates delete requests for others' tasks", async () => {
      const now = Date.UTC(2026, 3, 10, 12, 0, 0);
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'private', ?)",
        )
        .bind('owned-l', 'Owned', userId, now)
        .run();
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'public_edit', ?)",
        )
        .bind('shared-l', 'Shared', otherOwnerId, now)
        .run();
      await db
        .prepare('INSERT INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)')
        .bind(userId, 'shared-l', now)
        .run();

      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .bind('own-t', 'owned-l', 'Owned task', userId, now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .bind('collab-own-t', 'shared-l', 'Collab own task', userId, now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .bind('other-t', 'shared-l', 'Other user task', thirdUserId, now)
        .run();

      const res1 = await callBatch('POST', {
        action: 'delete',
        ids: ['own-t', 'collab-own-t', 'other-t'],
      });
      expect(res1.status).toBe(200);
      const payload1 = (await res1.json()) as BatchTodoResponse;
      expect(payload1.deletedIds).toEqual(['own-t', 'collab-own-t']);
      expect(payload1.requestedIds).toEqual(['other-t']);
      expect(payload1.alreadyRequestedIds).toEqual([]);
      expect(payload1.updatedListIds).toEqual(['owned-l', 'shared-l']);
      expect(payload1.skipped).toEqual([]);

      // Repeat delete on other-t -> reported in alreadyRequestedIds without duplicate activity log
      const res2 = await callBatch('POST', {
        action: 'delete',
        ids: ['other-t'],
      });
      expect(res2.status).toBe(200);
      const payload2 = (await res2.json()) as BatchTodoResponse;
      expect(payload2.deletedIds).toEqual([]);
      expect(payload2.requestedIds).toEqual([]);
      expect(payload2.alreadyRequestedIds).toEqual(['other-t']);
      expect(payload2.updatedListIds).toEqual([]);

      const activityCount = await db
        .prepare(
          "SELECT COUNT(*) AS n FROM list_activity WHERE list_id = ? AND task_id = ? AND action = 'delete_requested'",
        )
        .bind('shared-l', 'other-t')
        .first<{ n: number }>();
      expect(activityCount?.n).toBe(1);

      // Delete parent + subtask both in ids succeeds cleanly without error
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .bind('del-parent', 'owned-l', 'Delete Parent', userId, now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, parent_id, text, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .bind('del-sub', 'owned-l', 'del-parent', 'Delete Sub', userId, now)
        .run();

      const parentSubDelRes = await callBatch('POST', {
        action: 'delete',
        ids: ['del-parent', 'del-sub'],
      });
      expect(parentSubDelRes.status).toBe(200);
      const parentSubDelPayload = (await parentSubDelRes.json()) as BatchTodoResponse;
      expect(parentSubDelPayload.success).toBe(true);
      expect(parentSubDelPayload.deletedIds).toContain('del-parent');
    });
  });

  describe('mixed permissions, archived source lists & missing IDs', () => {
    it('mutates editable task and returns exact skipped reasons for read-only, archived, and missing IDs', async () => {
      const now = Date.UTC(2026, 3, 10, 12, 0, 0);
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'private', ?)",
        )
        .bind('edit-l', 'Editable', userId, now)
        .run();
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'public_read', ?)",
        )
        .bind('ro-l', 'ReadOnly', otherOwnerId, now)
        .run();
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'private', ?)",
        )
        .bind('arch-l', 'Archived', userId, now)
        .run();
      await db
        .prepare('INSERT INTO list_archives (list_id, user_id, archived_at) VALUES (?, ?, ?)')
        .bind('arch-l', userId, now)
        .run();

      await db
        .prepare('INSERT INTO todos (id, list_id, text, created_at) VALUES (?, ?, ?, ?)')
        .bind('t-edit', 'edit-l', 'Editable', now)
        .run();
      await db
        .prepare('INSERT INTO todos (id, list_id, text, created_at) VALUES (?, ?, ?, ?)')
        .bind('t-ro', 'ro-l', 'ReadOnly', now)
        .run();
      await db
        .prepare('INSERT INTO todos (id, list_id, text, created_at) VALUES (?, ?, ?, ?)')
        .bind('t-arch', 'arch-l', 'Archived', now)
        .run();

      const res = await callBatch('POST', {
        action: 'complete',
        ids: ['t-edit', 't-ro', 't-arch', 't-missing'],
      });
      expect(res.status).toBe(200);
      const payload = (await res.json()) as BatchTodoResponse;
      expect(payload.completedIds).toEqual(['t-edit']);
      expect(payload.updatedListIds).toEqual(['edit-l']);
      expect(payload.skipped).toEqual([
        { id: 't-missing', reason: 'not_found' },
        { id: 't-ro', reason: 'forbidden' },
        { id: 't-arch', reason: 'list_archived' },
      ]);
    });
  });

  describe('GET /api/v1/todos?scope=all', () => {
    it('returns accurate pendingDelete and canDeleteDirectly across owned and shared lists', async () => {
      const now = Date.UTC(2026, 3, 10, 12, 0, 0);
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'private', ?)",
        )
        .bind('s-owned', 'Owned', userId, now)
        .run();
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'public_edit', ?)",
        )
        .bind('s-shared-edit', 'Shared Edit', otherOwnerId, now)
        .run();
      await db
        .prepare('INSERT INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)')
        .bind(userId, 's-shared-edit', now)
        .run();
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'public_read', ?)",
        )
        .bind('s-shared-read', 'Shared Read', otherOwnerId, now)
        .run();
      await db
        .prepare('INSERT INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)')
        .bind(userId, 's-shared-read', now)
        .run();

      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .bind('t-owned', 's-owned', 'Owner task', userId, now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .bind('t-collab-mine', 's-shared-edit', 'Collab mine', userId, now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .bind('t-collab-theirs', 's-shared-edit', 'Collab theirs', thirdUserId, now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .bind('t-readonly', 's-shared-read', 'Read only', otherOwnerId, now)
        .run();

      await db
        .prepare(
          `INSERT INTO pending_delete_requests (id, list_id, requester_id, target_type, target_id, created_at)
           VALUES (?, ?, ?, 'task', ?, ?)`,
        )
        .bind('req-1', 's-shared-edit', userId, 't-collab-theirs', now)
        .run();

      const res = await callScopeAll();
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        success: boolean;
        todos: Array<{
          id: string;
          pendingDelete?: boolean;
          canDeleteDirectly?: boolean;
        }>;
      };
      expect(data.success).toBe(true);
      const byId = new Map(data.todos.map((t) => [t.id, t]));

      expect(byId.get('t-owned')?.pendingDelete).toBe(false);
      expect(byId.get('t-owned')?.canDeleteDirectly).toBe(true);

      expect(byId.get('t-collab-mine')?.pendingDelete).toBe(false);
      expect(byId.get('t-collab-mine')?.canDeleteDirectly).toBe(true);

      expect(byId.get('t-collab-theirs')?.pendingDelete).toBe(true);
      expect(byId.get('t-collab-theirs')?.canDeleteDirectly).toBe(false);

      expect(byId.get('t-readonly')?.pendingDelete).toBe(false);
      expect(byId.get('t-readonly')?.canDeleteDirectly).toBe(false);
    });
  });

  describe('audit hardening edge cases', () => {
    it('orders bulk complete subtasks-before-parents when completing and parents-before-subtasks when uncompleting', async () => {
      const now = Date.UTC(2026, 3, 10, 12, 0, 0);
      await db
        .prepare('INSERT INTO lists (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)')
        .bind('l-order', 'Order Test', userId, now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, completed, created_at) VALUES (?, ?, ?, 0, ?)',
        )
        .bind('p-order', 'l-order', 'Parent', now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, parent_id, text, completed, created_at) VALUES (?, ?, ?, ?, 0, ?)',
        )
        .bind('s-order', 'l-order', 'p-order', 'Subtask', now + 1)
        .run();

      // Parent-first order in request should still complete both without openSubtasksConflicts
      const completeRes = await callBatch('POST', {
        action: 'complete',
        ids: ['p-order', 's-order'],
        completed: true,
      });
      expect(completeRes.status).toBe(200);
      const completePayload = (await completeRes.json()) as BatchTodoResponse;
      expect(completePayload.openSubtasksConflicts).toBeUndefined();
      expect(completePayload.completedIds).toEqual(['s-order', 'p-order']);

      // Subtask-first order when uncompleting should still uncomplete both without parent_completed error
      const uncompleteRes = await callBatch('POST', {
        action: 'complete',
        ids: ['s-order', 'p-order'],
        completed: false,
      });
      expect(uncompleteRes.status).toBe(200);
      const uncompletePayload = (await uncompleteRes.json()) as BatchTodoResponse;
      expect(uncompletePayload.skipped).toEqual([]);
      expect(uncompletePayload.completedIds).toEqual(['p-order', 's-order']);
    });

    it('dedupes cascade-deleted subtasks in bulk delete while still deleting collaborator-owned subtasks under requested parents', async () => {
      const now = Date.UTC(2026, 3, 10, 12, 0, 0);
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'private', ?)",
        )
        .bind('l-del-own', 'Owned', userId, now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .bind('p-own', 'l-del-own', 'Own Parent', userId, now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, parent_id, text, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .bind('s-own', 'l-del-own', 'p-own', 'Own Subtask', userId, now + 1)
        .run();

      // Deleting [subtask, parent] in either order deletes parent cleanly with skipped: []
      const ownRes = await callBatch('POST', {
        action: 'delete',
        ids: ['s-own', 'p-own'],
      });
      expect(ownRes.status).toBe(200);
      const ownPayload = (await ownRes.json()) as BatchTodoResponse;
      expect(ownPayload.deletedIds).toEqual(['p-own']);
      expect(ownPayload.skipped).toEqual([]);

      // Shared list: parent owned by otherOwnerId, subtask created by collaborator userId
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'public_edit', ?)",
        )
        .bind('l-del-shared', 'Shared', otherOwnerId, now)
        .run();
      await db
        .prepare('INSERT INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)')
        .bind(userId, 'l-del-shared', now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .bind('p-theirs', 'l-del-shared', 'Their Parent', otherOwnerId, now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, parent_id, text, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .bind('s-mine', 'l-del-shared', 'p-theirs', 'My Subtask', userId, now + 1)
        .run();

      const sharedRes = await callBatch('POST', {
        action: 'delete',
        ids: ['p-theirs', 's-mine'],
      });
      expect(sharedRes.status).toBe(200);
      const sharedPayload = (await sharedRes.json()) as BatchTodoResponse;
      expect(sharedPayload.requestedIds).toEqual(['p-theirs']);
      expect(sharedPayload.deletedIds).toEqual(['s-mine']);
      expect(sharedPayload.skipped).toEqual([]);
    });

    it('handles mid-batch CompletionAttributionError and InvalidSubtaskParentError per item without aborting earlier rows', async () => {
      const now = Date.UTC(2026, 3, 10, 12, 0, 0);
      await db
        .prepare(
          "INSERT INTO lists (id, name, owner_id, share_mode, created_at) VALUES (?, ?, ?, 'public_edit', ?)",
        )
        .bind('l-attr', 'Shared Attr', otherOwnerId, now)
        .run();
      await db
        .prepare('INSERT INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)')
        .bind(userId, 'l-attr', now)
        .run();

      // Completed by userId (can be uncompleted by userId)
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, completed, created_by, created_at) VALUES (?, ?, ?, 1, ?, ?)',
        )
        .bind('t-mine-done', 'l-attr', 'Mine done', userId, now)
        .run();
      await db
        .prepare(
          "INSERT INTO task_completions (id, todo_id, list_id, task_text, user_id, completed_at, source) VALUES (?, ?, ?, ?, ?, ?, 'app')",
        )
        .bind('comp-mine', 't-mine-done', 'l-attr', 'Mine done', userId, now)
        .run();
      // Completed by otherOwnerId (cannot be uncompleted by collaborator userId -> CompletionAttributionError)
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, completed, created_by, created_at) VALUES (?, ?, ?, 1, ?, ?)',
        )
        .bind('t-owner-done', 'l-attr', 'Owner done', otherOwnerId, now + 1)
        .run();
      await db
        .prepare(
          "INSERT INTO task_completions (id, todo_id, list_id, task_text, user_id, completed_at, source) VALUES (?, ?, ?, ?, ?, ?, 'app')",
        )
        .bind('comp-owner', 't-owner-done', 'l-attr', 'Owner done', otherOwnerId, now)
        .run();

      const res = await callBatch('POST', {
        action: 'complete',
        ids: ['t-mine-done', 't-owner-done'],
        completed: false,
      });
      expect(res.status).toBe(200);
      const payload = (await res.json()) as BatchTodoResponse;
      expect(payload.completedIds).toEqual(['t-mine-done']);
      expect(payload.updatedListIds).toEqual(['l-attr']);
      expect(payload.skipped).toEqual([{ id: 't-owner-done', reason: 'forbidden' }]);

      // Reopening a subtask whose parent is completed -> InvalidSubtaskParentError -> bad_request
      await db
        .prepare('INSERT INTO lists (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)')
        .bind('l-sub-err', 'Own Sub Err', userId, now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, completed, created_at) VALUES (?, ?, ?, 1, ?)',
        )
        .bind('p-done', 'l-sub-err', 'Parent done', now)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, parent_id, text, completed, created_at) VALUES (?, ?, ?, ?, 1, ?)',
        )
        .bind('s-done', 'l-sub-err', 'p-done', 'Subtask done', now + 1)
        .run();
      await db
        .prepare(
          'INSERT INTO todos (id, list_id, text, completed, created_at) VALUES (?, ?, ?, 1, ?)',
        )
        .bind('t-other-done', 'l-sub-err', 'Other done', now + 2)
        .run();

      const subRes = await callBatch('POST', {
        action: 'complete',
        ids: ['t-other-done', 's-done'],
        completed: false,
      });
      expect(subRes.status).toBe(200);
      const subPayload = (await subRes.json()) as BatchTodoResponse;
      expect(subPayload.completedIds).toEqual(['t-other-done']);
      expect(subPayload.updatedListIds).toEqual(['l-sub-err']);
      expect(subPayload.skipped).toEqual([{ id: 's-done', reason: 'bad_request' }]);
    });
  });
});
