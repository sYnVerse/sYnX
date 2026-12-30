import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExecutionContext, env } from 'cloudflare:test';
import { RouterContextProvider } from 'react-router';
import { cloudflareContext } from '../backend/services/context.server';
import {
  TodoManager,
  VersionConflictError,
  assertD1Success,
} from '../backend/services/to-do-manager';
import { action as todoCompletedAction } from '../backend/api/v1/todos.$id.completed';
import { action as todoStartAction } from '../backend/api/v1/todos.$id.start';
import { action as todoReorderAction } from '../backend/api/v1/todos.reorder';
import {
  applySetCompletedWithSubtasksLocal,
  formatSubtaskCompletionPrompt,
  getIncompleteSubtasks,
} from '../shared';

const mocks = vi.hoisted(() => ({
  getRequestApiAuth: vi.fn(),
}));

vi.mock('../backend/services/auth-context.server', () => ({
  getRequestApiAuth: mocks.getRequestApiAuth,
}));

function makeContext(db: D1Database): RouterContextProvider {
  const ctx = createExecutionContext();
  vi.spyOn(ctx, 'waitUntil').mockImplementation((p: Promise<unknown>) => {
    void p;
  });
  const provider = new RouterContextProvider();
  provider.set(cloudflareContext, { env: { ...env, DB: db }, ctx });
  return provider;
}

describe('Stage 1b: #300 race fixes, subtask prompt, and review follow-ups', () => {
  let db: D1Database;
  let manager: TodoManager;
  const listId = 'list-stage1b-1';
  const ownerId = 'user-stage1b-owner';

  async function getListRevision(): Promise<number> {
    const row = await db
      .prepare('SELECT revision FROM lists WHERE id = ?')
      .bind(listId)
      .first<{ revision: number }>();
    return row?.revision ?? 0;
  }

  beforeEach(async () => {
    db = env.DB;
    mocks.getRequestApiAuth.mockResolvedValue({ userId: ownerId, email: 'owner@example.com' });
    await db
      .prepare(
        "INSERT OR REPLACE INTO lists (id, name, owner_id, share_mode, created_at, revision) VALUES (?, ?, ?, 'private', ?, 0)",
      )
      .bind(listId, 'Stage 1b List', ownerId, Date.now())
      .run();
    manager = new TodoManager(db, listId);
  });

  afterEach(async () => {
    await db.prepare('DELETE FROM pending_delete_requests WHERE list_id = ?').bind(listId).run();
    await db.prepare('DELETE FROM task_completions WHERE list_id = ?').bind(listId).run();
    await db.prepare('DELETE FROM todos WHERE list_id = ?').bind(listId).run();
    await db.prepare('DELETE FROM lists WHERE id = ?').bind(listId).run();
    vi.restoreAllMocks();
  });

  it('#300 item 1: does not insert a ghost task_completions row when a subtask is deleted mid-batch', async () => {
    const parent = await manager.create(
      'Parent task',
      'none',
      undefined,
      undefined,
      'none',
      null,
      undefined,
      ownerId,
    );
    const subA = await manager.create(
      'Subtask A',
      'none',
      undefined,
      parent.id,
      'none',
      null,
      undefined,
      ownerId,
    );
    const subB = await manager.create(
      'Subtask B',
      'none',
      undefined,
      parent.id,
      'none',
      null,
      undefined,
      ownerId,
    );

    // Simulate another device deleting subB between loadDescendantRows and db.batch
    const originalBatch = db.batch.bind(db);
    let intercepted = false;
    vi.spyOn(db, 'batch').mockImplementation(async (stmts: D1PreparedStatement[]) => {
      if (!intercepted) {
        intercepted = true;
        await db
          .prepare('DELETE FROM todos WHERE id = ? AND list_id = ?')
          .bind(subB.id, listId)
          .run();
      }
      return originalBatch(stmts);
    });

    const result = await manager.setCompleted(parent.id, true, {
      subtaskAction: 'complete',
      userId: ownerId,
      isOwner: true,
    });

    expect(result.todo.completed).toBe(true);
    const completions = await db
      .prepare('SELECT todo_id FROM task_completions WHERE list_id = ?')
      .bind(listId)
      .all<{ todo_id: string }>();
    const loggedTodoIds = (completions.results ?? []).map((r) => r.todo_id);
    expect(loggedTodoIds).toContain(parent.id);
    expect(loggedTodoIds).toContain(subA.id);
    expect(loggedTodoIds).not.toContain(subB.id);
  });

  it('#300 item 4: reorder filters out vanished/re-parented IDs and bumps revision only (never todos.version)', async () => {
    const a = await manager.create('Task A', 'none');
    const b = await manager.create('Task B', 'none');
    const c = await manager.create('Task C', 'none');
    await manager.delete(b.id);
    const revBefore = await getListRevision();

    // Drag payload still includes vanished task B -> skips B, reorders remaining [C, A]
    const ctx = makeContext(db);
    const res = await todoReorderAction({
      request: new Request('https://example.com/api/v1/todos/reorder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          listId,
          parentId: null,
          orderedIds: [c.id, b.id, a.id],
        }),
      }),
      params: {},
      context: ctx,
    });
    expect(res.status).toBe(200);
    const body = await res.json<{
      success: boolean;
      todos: Array<{ id: string; version?: number }>;
    }>();
    expect(body.success).toBe(true);
    expect(body.todos.map((t) => t.id)).toEqual([c.id, a.id]);
    expect(body.todos.every((t) => t.version === 1)).toBe(true);
    expect(await getListRevision()).toBe(revBefore + 1);

    // If ALL submitted IDs vanished, still rejects with 400
    const allGoneRes = await todoReorderAction({
      request: new Request('https://example.com/api/v1/todos/reorder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          listId,
          parentId: null,
          orderedIds: [b.id, 'non-existent-id'],
        }),
      }),
      params: {},
      context: ctx,
    });
    expect(allGoneRes.status).toBe(400);

    // Empty-string parentId is treated as top level (null)
    const revBeforeEmptyParent = await getListRevision();
    const emptyParentReordered = await manager.reorder([a.id, c.id], '');
    expect(emptyParentReordered.map((t) => t.id)).toEqual([a.id, c.id]);
    expect(await getListRevision()).toBe(revBeforeEmptyParent + 1);

    // No-op reorder leaves lists.revision alone
    const revBeforeNoop = await getListRevision();
    await manager.reorder([a.id, c.id], null);
    expect(await getListRevision()).toBe(revBeforeNoop);
  });

  it('reorder skips a task moved to another parent mid-request and leaves revision unchanged when nothing moves', async () => {
    const p1 = await manager.create('Parent 1', 'none');
    const p2 = await manager.create('Parent 2', 'none');
    const subA = await manager.create('Sub A', 'none', undefined, p1.id);
    const subB = await manager.create('Sub B', 'none', undefined, p1.id);
    // Normalize initial sort orders on p1 subtasks
    await manager.reorder([subA.id, subB.id], p1.id);
    const revBefore = await getListRevision();

    // Move subA under p2 right before db.batch runs (simulating concurrent re-parenting mid-request)
    const originalBatch = db.batch.bind(db);
    let intercepted = false;
    vi.spyOn(db, 'batch').mockImplementation(async (stmts: D1PreparedStatement[]) => {
      if (!intercepted) {
        intercepted = true;
        await db
          .prepare('UPDATE todos SET parent_id = ?, sort_order = 99 WHERE id = ? AND list_id = ?')
          .bind(p2.id, subA.id, listId)
          .run();
      }
      return originalBatch(stmts);
    });

    await manager.reorder([subB.id, subA.id], p1.id);
    const rows = await manager.list();
    // subA moved to p2 so its sortOrder under p2 must NOT be overwritten to 1
    const movedSubA = rows.find((r) => r.id === subA.id);
    expect(movedSubA?.parentId).toBe(p2.id);
    expect(movedSubA?.sortOrder).toBe(99);
    // subB was updated to sortOrder 0, so revision bumped by 1
    expect(rows.find((r) => r.id === subB.id)?.sortOrder).toBe(0);
    expect(await getListRevision()).toBe(revBefore + 1);
  });

  it('409 open_subtasks includes openSubtaskCount and pendingDeleteCount', async () => {
    const parent = await manager.create('Parent with pending subs', 'none');
    const s1 = await manager.create('Open sub 1', 'none', undefined, parent.id);
    const s2 = await manager.create('Pending sub 2', 'none', undefined, parent.id);
    await db
      .prepare(
        `INSERT INTO pending_delete_requests (id, list_id, requester_id, target_type, target_id, created_at)
         VALUES ('req-1', ?, 'collab-1', 'task', ?, ?)`,
      )
      .bind(listId, s2.id, Date.now())
      .run();

    const ctx = makeContext(db);
    const res = await todoCompletedAction({
      request: new Request(`https://example.com/api/v1/todos/${parent.id}/completed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ completed: true }),
      }),
      params: { id: parent.id },
      context: ctx,
    });
    expect(res.status).toBe(409);
    const body = await res.json<{
      code: string;
      openSubtaskCount: number;
      pendingDeleteCount: number;
    }>();
    expect(body.code).toBe('open_subtasks');
    expect(body.openSubtaskCount).toBe(2);
    expect(body.pendingDeleteCount).toBe(1);
    expect(s1.id).toBeDefined();
  });

  it('#300 item 5: stale undoRepeatCompletion cannot rewind reminder_at past a newer completion', async () => {
    const now = Date.now();
    const mon = now - 2 * 60 * 60 * 1000;
    const task = await manager.create(
      'Daily standup',
      'none',
      mon,
      undefined,
      'daily',
      null,
      ownerId,
      ownerId,
    );

    // Device A completes first occurrence -> advances to next day
    const c1 = await manager.setCompleted(task.id, true, {
      userId: ownerId,
      isOwner: true,
      completedAt: now - 60_000,
      timeZone: 'UTC',
    });
    expect(c1.rescheduled).toBe(true);
    const tue = c1.todo.reminderAt!;
    expect(tue).toBeGreaterThan(mon);

    // Device B completes second occurrence -> advances another day
    const c2 = await manager.setCompleted(task.id, true, {
      userId: ownerId,
      isOwner: true,
      completedAt: now - 10_000,
      timeZone: 'UTC',
    });
    expect(c2.rescheduled).toBe(true);
    const wed = c2.todo.reminderAt!;
    expect(wed).toBeGreaterThan(tue);

    const revBeforeStaleUndo = await getListRevision();

    // Device A tries to undo Monday's completion (c1) -> must be rejected as undone: false
    const staleUndo = await manager.undoRepeatCompletion(task.id, {
      completionId: c1.completion!.id,
      userId: ownerId,
      isOwner: true,
    });
    expect(staleUndo.undone).toBe(false);
    expect(staleUndo.voidedCompletionId).toBeNull();
    expect(staleUndo.todo.reminderAt).toBe(wed);
    expect(await getListRevision()).toBe(revBeforeStaleUndo);

    // Undoing the latest completion (c2) succeeds and rewinds to Tuesday
    const latestUndo = await manager.undoRepeatCompletion(task.id, {
      completionId: c2.completion!.id,
      userId: ownerId,
      isOwner: true,
    });
    expect(latestUndo.undone).toBe(true);
    expect(latestUndo.voidedCompletionId).toBe(c2.completion!.id);
    expect(latestUndo.todo.reminderAt).toBe(tue);
  });

  it('#300 item 6: assertD1Success throws when D1 reports success: false', () => {
    expect(() => assertD1Success({ success: false })).toThrow('D1 write operation failed');
    expect(() => assertD1Success({ success: true })).not.toThrow();
  });

  it('#300 item 7: starting a timer on a stale repeating occurrence returns 409 with refreshed todo', async () => {
    const now = Date.now();
    const mon = now - 2 * 60 * 60 * 1000;
    const task = await manager.create(
      'Daily workout',
      'none',
      mon,
      undefined,
      'daily',
      null,
      ownerId,
      ownerId,
    );
    const completed = await manager.setCompleted(task.id, true, {
      userId: ownerId,
      isOwner: true,
      completedAt: now - 30_000,
      timeZone: 'UTC',
    });
    const tue = completed.todo.reminderAt!;

    const ctx = makeContext(db);
    const res = await todoStartAction({
      request: new Request(`https://example.com/api/v1/todos/${task.id}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          startedAt: Date.now(),
          expectedReminderAt: mon,
          baseFields: { startedAt: null, reminderAt: mon },
        }),
      }),
      params: { id: task.id },
      context: ctx,
    });
    expect(res.status).toBe(409);
    const body = await res.json<{
      code: string;
      conflictingFields: string[];
      todo: { reminderAt: number; startedAt?: number };
    }>();
    expect(body.code).toBe('version_conflict');
    expect(body.conflictingFields).toEqual(['reminderAt']);
    expect(body.todo.reminderAt).toBe(tue);
    expect(body.todo.startedAt).toBeUndefined();
  });

  it('Open Technical Questions 4 & 13: same-state complete, stale repeating baseFields.reminderAt, and reminderSent null===0', async () => {
    // 1. Same-state non-recurring complete succeeds quietly without 409
    const oneTime = await manager.create('One-time task', 'none');
    await manager.setCompleted(oneTime.id, true, { userId: ownerId, isOwner: true });
    const revAfterFirst = await getListRevision();

    const ctx = makeContext(db);
    const dupCompleteRes = await todoCompletedAction({
      request: new Request(`https://example.com/api/v1/todos/${oneTime.id}/completed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          completed: true,
          baseFields: { completed: false, startedAt: null },
        }),
      }),
      params: { id: oneTime.id },
      context: ctx,
    });
    expect(dupCompleteRes.status).toBe(200);
    expect(await getListRevision()).toBe(revAfterFirst);

    // 2. Repeating task: completing after another device COMPLETED that occurrence returns quiet alreadyCompleted (200)
    const now = Date.now();
    const mon = now - 2 * 60 * 60 * 1000;
    const recurring = await manager.create(
      'Repeating task',
      'none',
      mon,
      undefined,
      'daily',
      null,
      ownerId,
      ownerId,
    );
    const firstRepeat = await manager.setCompleted(recurring.id, true, {
      userId: ownerId,
      isOwner: true,
      completedAt: now - 30_000,
      timeZone: 'UTC',
    });
    const tue = firstRepeat.todo.reminderAt!;
    const revAfterRepeat = await getListRevision();

    const staleRepeatRes = await todoCompletedAction({
      request: new Request(`https://example.com/api/v1/todos/${recurring.id}/completed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          completed: true,
          baseFields: { completed: false, reminderAt: mon, recurrence: 'daily' },
        }),
      }),
      params: { id: recurring.id },
      context: ctx,
    });
    expect(staleRepeatRes.status).toBe(200);
    const staleRepeatBody = await staleRepeatRes.json<{
      alreadyCompleted?: boolean;
      rescheduled?: boolean;
    }>();
    expect(staleRepeatBody.alreadyCompleted).toBe(true);
    expect(staleRepeatBody.rescheduled).toBe(false);
    expect(await getListRevision()).toBe(revAfterRepeat);

    // 2b. Repeating task: when another device only EDITED reminderAt (nobody completed it),
    // completing with stale baseFields.reminderAt returns a real 409 conflict with conflictingFields.
    const editedRepeat = await manager.create(
      'Edited repeat',
      'none',
      mon,
      undefined,
      'daily',
      null,
      ownerId,
      ownerId,
    );
    const editedReminderAt = mon + 3 * 60 * 60 * 1000;
    await manager.updateFields(editedRepeat.id, { reminderAt: editedReminderAt });
    const revAfterEdit = await getListRevision();

    const editConflictRes = await todoCompletedAction({
      request: new Request(`https://example.com/api/v1/todos/${editedRepeat.id}/completed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          completed: true,
          baseFields: { completed: false, reminderAt: mon, recurrence: 'daily' },
        }),
      }),
      params: { id: editedRepeat.id },
      context: ctx,
    });
    expect(editConflictRes.status).toBe(409);
    const editConflictBody = await editConflictRes.json<{
      code: string;
      conflictingFields: string[];
      todo: { reminderAt: number };
    }>();
    expect(editConflictBody.code).toBe('version_conflict');
    expect(editConflictBody.conflictingFields).toEqual(['reminderAt']);
    expect(editConflictBody.todo.reminderAt).toBe(editedReminderAt);
    expect(await getListRevision()).toBe(revAfterEdit);

    // 2c. Completing does NOT conflict when another device only started or cancelled the timer.
    const timedTask = await manager.create('Timed task', 'none');
    await manager.startTodo(timedTask.id, ownerId, now - 5_000);
    const completeWhileTimedRes = await todoCompletedAction({
      request: new Request(`https://example.com/api/v1/todos/${timedTask.id}/completed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          completed: true,
          baseFields: { completed: false, startedAt: null },
        }),
      }),
      params: { id: timedTask.id },
      context: ctx,
    });
    expect(completeWhileTimedRes.status).toBe(200);
    const completeWhileTimedBody = await completeWhileTimedRes.json<{
      todo: { completed: boolean; startedAt?: number };
    }>();
    expect(completeWhileTimedBody.todo.completed).toBe(true);
    expect(completeWhileTimedBody.todo.startedAt).toBeUndefined();

    // 3. reminderSent null normalizes to 0 in baseFields check on undoRepeatCompletion
    const undoWithNullReminderSent = await manager.undoRepeatCompletion(recurring.id, {
      completionId: firstRepeat.completion!.id,
      userId: ownerId,
      isOwner: true,
      baseFields: {
        completed: false,
        reminderAt: tue,
        reminderSent: null,
        startedAt: null,
      },
    });
    expect(undoWithNullReminderSent.undone).toBe(true);
    expect(undoWithNullReminderSent.todo.reminderAt).toBe(mon);

    // Confirm a true reminderSent mismatch still throws VersionConflictError
    await db
      .prepare('UPDATE todos SET reminder_sent = 1 WHERE id = ? AND list_id = ?')
      .bind(recurring.id, listId)
      .run();
    await expect(
      manager.undoRepeatCompletion(recurring.id, {
        userId: ownerId,
        isOwner: true,
        baseFields: { reminderSent: null },
      }),
    ).rejects.toBeInstanceOf(VersionConflictError);
  });

  it('#300 item 9: counts pendingDelete subtasks as open and formats confirmed prompt copy', () => {
    const parent: { id: string; completed: boolean; parentId?: string; pendingDelete?: boolean } = {
      id: 'p1',
      completed: false,
    };
    const subs = [
      { id: 's1', parentId: 'p1', completed: false },
      { id: 's2', parentId: 'p1', completed: false, pendingDelete: true },
      { id: 's3', parentId: 'p1', completed: true, pendingDelete: true },
    ];
    expect(getIncompleteSubtasks(parent, subs).map((s) => s.id)).toEqual(['s1', 's2']);

    const completedLocal = applySetCompletedWithSubtasksLocal(
      [parent, ...subs],
      'p1',
      true,
      'complete',
    )!;
    expect(completedLocal.find((t) => t.id === 's2')?.completed).toBe(true);

    const promotedLocal = applySetCompletedWithSubtasksLocal(
      [parent, ...subs],
      'p1',
      true,
      'promote',
    )!;
    expect(promotedLocal.find((t) => t.id === 's2')?.parentId).toBeUndefined();

    // Exact Dec 8 confirmed copy variants
    expect(formatSubtaskCompletionPrompt(1, 0)).toEqual({
      title: 'Complete subtasks too?',
      message:
        'This task has 1 incomplete subtask. Would you like to mark it complete too, or keep it open as a top-level task?',
      completeLabel: 'Yes, complete all',
      promoteLabel: 'No, keep open',
      cancelLabel: 'Cancel',
    });
    expect(formatSubtaskCompletionPrompt(3, 1).message).toBe(
      'This task has 3 incomplete subtasks, including 1 waiting for delete approval. Would you like to mark them complete too, or keep them open as top-level tasks?',
    );
    expect(formatSubtaskCompletionPrompt(2, 2).message).toBe(
      'This task has 2 incomplete subtasks waiting for delete approval. Would you like to mark them complete too, or keep them open as top-level tasks?',
    );
    expect(formatSubtaskCompletionPrompt(1, 1).message).toBe(
      'This task has 1 incomplete subtask waiting for delete approval. Would you like to mark it complete too, or keep it open as a top-level task?',
    );
    // Pending-delete count is capped at the open-subtask count
    expect(formatSubtaskCompletionPrompt(1, 5).message).toBe(
      'This task has 1 incomplete subtask waiting for delete approval. Would you like to mark it complete too, or keep it open as a top-level task?',
    );
  });
});
