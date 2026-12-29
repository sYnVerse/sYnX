import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { RouterContextProvider } from 'react-router';
import { createExecutionContext, env } from 'cloudflare:test';

let currentApiUser: { userId: string; email: string | null } | null = null;
vi.mock('../backend/services/auth-context.server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../backend/services/auth-context.server')>();
  return {
    ...actual,
    getRequestApiAuth: vi.fn(async () => currentApiUser),
  };
});

import {
  TodoManager,
  TodoNotFoundError,
  VersionConflictError,
  setCompletionDuration,
} from '../backend/services/to-do-manager';
import { cloudflareContext } from '../backend/services/context.server';
import { action as todoByIdAction } from '../backend/api/v1/todos.$id';
import { action as todoCompletedAction } from '../backend/api/v1/todos.$id.completed';
import { action as todoStartAction } from '../backend/api/v1/todos.$id.start';
import { action as todoUndoRepeatAction } from '../backend/api/v1/todos.$id.undo-repeat';
import { action as todoToggleAction } from '../backend/api/v1/todos.$id.toggle';
import { action as todoMarkReminderSentAction } from '../backend/api/v1/todos.$id.mark-reminder-sent';
import { action as completionDurationAction } from '../backend/api/v1/completions.$id.duration';
import { loader as todosLoader, action as todosAction } from '../backend/api/v1/todos';
import { action as listsAction } from '../backend/api/v1/lists';
import { action as listByIdAction } from '../backend/api/v1/lists.$id';
import { action as listShareModeAction } from '../backend/api/v1/lists.$id.share-mode';
import { action as devicesAction } from '../backend/api/v1/devices';
import { suppressDueRemindersForArchivedRecipients } from '../backend/services/due-reminders.server';
import {
  approvePendingDelete,
  declinePendingDelete,
  requestOrPerformDelete,
} from '../backend/services/pending-deletes.server';
import type { ListActionContext } from '../web/app/features/list/actions/context';
import { handleMigrateGuestLists } from '../web/app/features/list/actions/account.server';
import {
  handleUpdatePriority,
  handleUpdateText,
} from '../web/app/features/list/actions/task-fields.server';
import {
  handleCancelStartTask,
  handleCreateTask,
  handleSetCompleted,
  handleStartTask,
  handleUndoRepeatTask,
} from '../web/app/features/list/actions/tasks.server';
import {
  handleRenameList,
  handleUpdateListCategory,
  handleUpdateShareMode,
} from '../web/app/features/list/actions/lists.server';
import { X_SYNX_DEVICE_ID_HEADER } from '../shared';

function makeApiContext(userId: string) {
  currentApiUser = { userId, email: `${userId}@example.com` };
  const ctx = new RouterContextProvider();
  ctx.set(cloudflareContext, { env, ctx: createExecutionContext() });
  return { ctx, userId };
}

describe('Stage 1a: versions, revisions, field-level merge, and device_id', () => {
  let db: D1Database;
  let manager: TodoManager;
  const listId = 'stage1a-list';
  const ownerId = 'owner-1';
  const collabId = 'collab-1';

  beforeEach(async () => {
    db = env.DB;
    await db
      .prepare(
        'INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)',
      )
      .bind(listId, 'Stage 1a List', ownerId, Date.now(), 'public_edit')
      .run();
    manager = new TodoManager(db, listId);
  });

  afterEach(async () => {
    await db.exec('DELETE FROM device_tokens');
    await db.exec('DELETE FROM auth_sessions');
    await db.exec('DELETE FROM list_activity');
    await db.exec('DELETE FROM pending_delete_requests');
    await db.exec('DELETE FROM task_completions');
    await db.exec('DELETE FROM list_archives');
    await db.exec('DELETE FROM todos');
    await db.exec('DELETE FROM lists');
  });

  async function getListRevision(): Promise<number> {
    const row = await db
      .prepare('SELECT revision FROM lists WHERE id = ?')
      .bind(listId)
      .first<{ revision: number }>();
    return row?.revision ?? 0;
  }

  it('initializes todos.version = 1 and lists.revision = 0', async () => {
    expect(await getListRevision()).toBe(0);
    const todo = await manager.create('Initial task');
    expect(todo.version).toBe(1);
    expect(await getListRevision()).toBe(1);
  });

  it('allows concurrent edits to different fields via baseFields without conflict', async () => {
    const created = await manager.create('Buy milk', 'none');
    expect(created.version).toBe(1);
    const revAfterCreate = await getListRevision();

    // Device A edits text (base text = "Buy milk")
    const afterA = await manager.updateFields(
      created.id,
      { text: 'Buy oat milk' },
      { baseFields: { text: 'Buy milk' } },
    );
    expect(afterA.text).toBe('Buy oat milk');
    expect(afterA.version).toBe(2);
    expect(await getListRevision()).toBe(revAfterCreate + 1);

    // Device B (still on v1) edits priority (base priority = "none") -> no conflict!
    const afterB = await manager.updateFields(
      created.id,
      { priority: 'high' },
      { baseFields: { priority: 'none' } },
    );
    expect(afterB.text).toBe('Buy oat milk');
    expect(afterB.priority).toBe('high');
    expect(afterB.version).toBe(3);
    expect(await getListRevision()).toBe(revAfterCreate + 2);
  });

  it('throws VersionConflictError on conflicting edits to the same field without bumping revision', async () => {
    const created = await manager.create('Original text');
    await manager.updateFields(
      created.id,
      { text: 'Device A text' },
      { baseFields: { text: 'Original text' } },
    );
    const revBeforeConflict = await getListRevision();

    let caught: unknown;
    try {
      await manager.updateFields(
        created.id,
        { text: 'Device B text' },
        { baseFields: { text: 'Original text' } },
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(VersionConflictError);
    if (!(caught instanceof VersionConflictError)) return;
    const conflict = caught;
    expect(conflict.code).toBe('version_conflict');
    expect(conflict.currentTodo.text).toBe('Device A text');
    expect(conflict.currentTodo.version).toBe(2);
    expect(conflict.conflictingFields).toEqual(['text']);
    expect(await getListRevision()).toBe(revBeforeConflict);
  });

  it('treats convergent edits (server already equals new value) as non-conflicting without bumping version or revision', async () => {
    const created = await manager.create('Old');
    await manager.updateFields(created.id, { text: 'Same target' });
    const revBeforeConvergent = await getListRevision();
    const converged = await manager.updateFields(
      created.id,
      { text: 'Same target' },
      { baseFields: { text: 'Old' } },
    );
    expect(converged.text).toBe('Same target');
    expect(converged.version).toBe(2);
    expect(await getListRevision()).toBe(revBeforeConvergent);
  });

  it('throws TodoNotFoundError when updating a missing todo', async () => {
    await expect(
      manager.updateFields('missing-id', { text: 'Nope' }, { baseFields: { text: 'Old' } }),
    ).rejects.toBeInstanceOf(TodoNotFoundError);
  });

  it('bumps lists.revision (not todos.version) on reorder and setCompletionDuration, and never on no-ops', async () => {
    const t1 = await manager.create('First');
    const t2 = await manager.create('Second');
    const revBeforeReorder = await getListRevision();

    const reordered = await manager.reorder([t2.id, t1.id]);
    expect(await getListRevision()).toBe(revBeforeReorder + 1);
    expect(reordered.find((t) => t.id === t1.id)?.version).toBe(1);
    expect(reordered.find((t) => t.id === t2.id)?.version).toBe(1);

    // markReminderSent does not bump version or revision
    const revBeforeReminderSent = await getListRevision();
    const afterSent = await manager.markReminderSent(t1.id);
    expect(afterSent.version).toBe(1);
    expect(await getListRevision()).toBe(revBeforeReminderSent);

    // No-op delete / clearCompleted do not bump revision
    await manager.delete('does-not-exist');
    await manager.clearCompleted();
    expect(await getListRevision()).toBe(revBeforeReminderSent);

    // setCompletionDuration bumps lists.revision only when a row is updated
    const completed = await manager.setCompleted(t1.id, true, { userId: ownerId, isOwner: true });
    const revAfterComplete = await getListRevision();
    expect(completed.completion?.id).toBeTruthy();

    const updatedDur = await setCompletionDuration(db, completed.completion!.id, ownerId, 15);
    expect(updatedDur?.durationSeconds).toBe(900);
    expect(await getListRevision()).toBe(revAfterComplete + 1);

    // Second call (already timed) returns null and does NOT bump revision
    const secondDur = await setCompletionDuration(db, completed.completion!.id, ownerId, 20);
    expect(secondDur).toBeNull();
    expect(await getListRevision()).toBe(revAfterComplete + 1);
  });

  it('enforces canEditReminderText on PUT /api/v1/todos/:id even when reminderAt is co-submitted and preserves reminder owner/sent state', async () => {
    const reminderAt = Date.now() + 60_000;
    const created = await manager.create(
      'Owner reminder task',
      'none',
      reminderAt,
      undefined,
      'none',
      null,
      ownerId,
      ownerId,
    );
    await manager.markReminderSent(created.id);
    const { ctx } = makeApiContext(collabId);

    // Collaborator tries to change text while co-submitting reminderAt -> 403
    const res403 = await todoByIdAction({
      request: new Request(`https://example.com/api/v1/todos/${created.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: 'Hijacked text',
          reminderAt,
        }),
      }),
      params: { id: created.id },
      context: ctx,
    });
    expect(res403.status).toBe(403);

    // Collaborator resends unchanged text + unchanged reminderAt with updated priority -> 200 camelCase Todo
    const res200 = await todoByIdAction({
      request: new Request(`https://example.com/api/v1/todos/${created.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: 'Owner reminder task',
          priority: 'high',
          reminderAt,
        }),
      }),
      params: { id: created.id },
      context: ctx,
    });
    expect(res200.status).toBe(200);
    const body = await res200.json<{
      success: boolean;
      todo: {
        listId: string;
        priority: string;
        version: number;
        reminderUserId?: string;
        reminderSent?: boolean;
      };
    }>();
    expect(body.success).toBe(true);
    expect(body.todo.listId).toBe(listId);
    expect(body.todo.priority).toBe('high');
    expect(body.todo.version).toBe(2);
    expect(body.todo.reminderUserId).toBe(ownerId);
    expect(body.todo.reminderSent).toBe(true);

    // Subsequent text edit by collaborator is still forbidden because reminder_user_id remained ownerId
    const res403After = await todoByIdAction({
      request: new Request(`https://example.com/api/v1/todos/${created.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: 'Still cannot hijack',
          reminderAt,
        }),
      }),
      params: { id: created.id },
      context: ctx,
    });
    expect(res403After.status).toBe(403);
  });

  it('enforces field-level baseFields cleanly in setCompleted across concurrent unrelated edits, subtasks, and uncomplete', async () => {
    const parent = await manager.create('Parent task');
    const subComplete = await manager.create('Sub A', 'none', undefined, parent.id);
    const subPromote = await manager.create('Sub B', 'none', undefined, parent.id);

    // Unrelated edit on another device advances parent version to 2
    await manager.updateFields(parent.id, { text: 'Parent updated' });
    const revBeforeConflict = await getListRevision();

    // Conflicting baseFields.completed with subtaskAction: "complete" -> 409 without mutating subtasks or inserting completions
    const { ctx } = makeApiContext(ownerId);
    const conflictRes = await todoCompletedAction({
      request: new Request(`https://example.com/api/v1/todos/${parent.id}/completed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          completed: true,
          subtaskAction: 'complete',
          baseFields: { completed: true },
        }),
      }),
      params: { id: parent.id },
      context: ctx,
    });
    expect(conflictRes.status).toBe(409);
    const conflictBody = await conflictRes.json<{
      code: string;
      conflictingFields?: string[];
      todo: { completed: boolean; version: number };
    }>();
    expect(conflictBody.code).toBe('version_conflict');
    expect(conflictBody.conflictingFields).toEqual(['completed']);
    expect(conflictBody.todo.completed).toBe(false);
    expect(conflictBody.todo.version).toBe(2);
    expect(await getListRevision()).toBe(revBeforeConflict);

    const todosAfterConflict = await manager.list();
    expect(todosAfterConflict.find((t) => t.id === subComplete.id)?.completed).toBe(false);
    expect(todosAfterConflict.find((t) => t.id === subPromote.id)?.parentId).toBe(parent.id);
    const completionRows = await db
      .prepare('SELECT id FROM task_completions WHERE list_id = ?')
      .bind(listId)
      .all();
    expect(completionRows.results).toHaveLength(0);

    // Matching baseFields succeeds even though unrelated field (text) moved parent to version 2
    const okRes = await todoCompletedAction({
      request: new Request(`https://example.com/api/v1/todos/${parent.id}/completed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          completed: true,
          subtaskAction: 'complete',
          baseFields: { completed: false, reminderAt: null, recurrence: 'none' },
        }),
      }),
      params: { id: parent.id },
      context: ctx,
    });
    expect(okRes.status).toBe(200);
    const okBody = await okRes.json<{
      todo: { completed: boolean; version: number };
      updatedSubtasks: Array<{ id: string; completed: boolean; version: number }>;
    }>();
    expect(okBody.todo.completed).toBe(true);
    expect(okBody.todo.version).toBe(3);
    expect(okBody.updatedSubtasks).toHaveLength(2);
    expect(okBody.updatedSubtasks.every((s) => s.completed && s.version === 2)).toBe(true);

    // Another unrelated edit advances version to 4
    await manager.updateFields(parent.id, { priority: 'low' });

    // Stale baseFields.completed on uncomplete -> 409 without voiding completion
    const uncompleteConflict = await todoCompletedAction({
      request: new Request(`https://example.com/api/v1/todos/${parent.id}/completed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          completed: false,
          baseFields: { completed: false },
        }),
      }),
      params: { id: parent.id },
      context: ctx,
    });
    expect(uncompleteConflict.status).toBe(409);
    const uncompleteConflictBody = await uncompleteConflict.json<{
      conflictingFields?: string[];
    }>();
    expect(uncompleteConflictBody.conflictingFields).toEqual(['completed']);
    const activeParentComp = await db
      .prepare('SELECT voided_at FROM task_completions WHERE todo_id = ?')
      .bind(parent.id)
      .first<{ voided_at: number | null }>();
    expect(activeParentComp?.voided_at).toBeNull();

    // Matching baseFields.completed uncompletes and voids completion atomically despite unrelated priority edit
    const uncompleteOk = await todoCompletedAction({
      request: new Request(`https://example.com/api/v1/todos/${parent.id}/completed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          completed: false,
          baseFields: { completed: true },
        }),
      }),
      params: { id: parent.id },
      context: ctx,
    });
    expect(uncompleteOk.status).toBe(200);
    const voidedParentComp = await db
      .prepare('SELECT voided_at FROM task_completions WHERE todo_id = ?')
      .bind(parent.id)
      .first<{ voided_at: number | null }>();
    expect(voidedParentComp?.voided_at).not.toBeNull();

    // Stale baseFields with subtaskAction: "promote" also rejects cleanly
    await manager.updateFields(parent.id, { priority: 'medium' }); // version 5 -> 6
    await expect(
      manager.setCompleted(parent.id, true, {
        userId: ownerId,
        isOwner: true,
        subtaskAction: 'promote',
        baseFields: { completed: true },
      }),
    ).rejects.toBeInstanceOf(VersionConflictError);
    const afterPromoteConflict = await manager.list();
    expect(afterPromoteConflict.find((t) => t.id === subPromote.id)?.parentId).toBe(parent.id);
  });

  it('enforces field-level checks and query-param cancel-start on startTodo, cancelStartTodo, and undoRepeatCompletion', async () => {
    const reminderAt = Date.now() + 120_000;
    const created = await manager.create(
      'Timed repeat',
      'none',
      reminderAt,
      undefined,
      'daily',
      null,
      ownerId,
      ownerId,
    );
    const { ctx } = makeApiContext(ownerId);

    // Unrelated text edit moves version 1 -> 2
    await manager.updateFields(created.id, { text: 'Timed repeat edited' });

    // Cancelling when idle returns 200 without bumping version or revision
    const revBeforeIdleCancel = await getListRevision();
    const idleRes = await todoStartAction({
      request: new Request(
        `https://example.com/api/v1/todos/${created.id}/start?baseStartedAt=99`,
        {
          method: 'DELETE',
        },
      ),
      params: { id: created.id },
      context: ctx,
    });
    expect(idleRes.status).toBe(200);
    const idleBody = await idleRes.json<{ todo: { version: number } }>();
    expect(idleBody.todo.version).toBe(2);
    expect(await getListRevision()).toBe(revBeforeIdleCancel);

    // Start rejects wrong reminderAt with non-empty conflictingFields
    const startBadReminder = await todoStartAction({
      request: new Request(`https://example.com/api/v1/todos/${created.id}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseFields: { startedAt: null, reminderAt: reminderAt + 1000 },
        }),
      }),
      params: { id: created.id },
      context: ctx,
    });
    expect(startBadReminder.status).toBe(409);
    const startBadReminderBody = await startBadReminder.json<{
      conflictingFields?: string[];
    }>();
    expect(startBadReminderBody.conflictingFields).toEqual(['reminderAt']);

    // Start rejects wrong baseFields.startedAt with non-empty conflictingFields
    const startBadBase = await todoStartAction({
      request: new Request(`https://example.com/api/v1/todos/${created.id}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseFields: { startedAt: 12345 } }),
      }),
      params: { id: created.id },
      context: ctx,
    });
    expect(startBadBase.status).toBe(409);
    const startBadBaseBody = await startBadBase.json<{ conflictingFields: string[] }>();
    expect(startBadBaseBody.conflictingFields).toEqual(['startedAt']);

    // Start succeeds with matching baseFields even after unrelated text edit (v2 -> v3)
    const startOk = await todoStartAction({
      request: new Request(`https://example.com/api/v1/todos/${created.id}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseFields: { startedAt: null, reminderAt },
        }),
      }),
      params: { id: created.id },
      context: ctx,
    });
    expect(startOk.status).toBe(200);
    const startOkBody = await startOk.json<{ todo: { version: number; startedAt?: number } }>();
    expect(startOkBody.todo.version).toBe(3);
    expect(startOkBody.todo.startedAt).toBeTruthy();

    // Concurrent start from another device expecting idle (startedAt: null) -> 409
    const startAlreadyRunningConflict = await todoStartAction({
      request: new Request(`https://example.com/api/v1/todos/${created.id}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseFields: { startedAt: null } }),
      }),
      params: { id: created.id },
      context: ctx,
    });
    expect(startAlreadyRunningConflict.status).toBe(409);
    const runningConflictBody = await startAlreadyRunningConflict.json<{
      conflictingFields: string[];
    }>();
    expect(runningConflictBody.conflictingFields).toEqual(['startedAt']);

    // DELETE /start reads query param ONLY (ignores body) and returns 409 on stale baseStartedAt
    const cancelConflict = await todoStartAction({
      request: new Request(
        `https://example.com/api/v1/todos/${created.id}/start?baseStartedAt=111`,
        {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ baseStartedAt: startOkBody.todo.startedAt }),
        },
      ),
      params: { id: created.id },
      context: ctx,
    });
    expect(cancelConflict.status).toBe(409);
    const cancelConflictBody = await cancelConflict.json<{ conflictingFields: string[] }>();
    expect(cancelConflictBody.conflictingFields).toEqual(['startedAt']);

    // Unrelated priority edit moves version 3 -> 4
    await manager.updateFields(created.id, { priority: 'low' });

    // DELETE /start with matching query-param baseStartedAt succeeds even after unrelated edit (v4 -> v5)
    const cancelOk = await todoStartAction({
      request: new Request(
        `https://example.com/api/v1/todos/${created.id}/start?baseStartedAt=${startOkBody.todo.startedAt}&expectedReminderAt=${reminderAt}`,
        { method: 'DELETE' },
      ),
      params: { id: created.id },
      context: ctx,
    });
    expect(cancelOk.status).toBe(200);
    const cancelOkBody = await cancelOk.json<{
      todo: { version: number; startedAt?: number };
    }>();
    expect(cancelOkBody.todo.version).toBe(5);
    expect(cancelOkBody.todo.startedAt).toBeUndefined();

    // Complete recurring task (v5 -> v6), then apply an unrelated edit (v6 -> v7)
    const completed = await manager.setCompleted(created.id, true, {
      userId: ownerId,
      isOwner: true,
      baseFields: { completed: false, reminderAt, recurrence: 'daily' },
    });
    expect(completed.rescheduled).toBe(true);
    expect(completed.todo.version).toBe(6);
    const completionId = completed.completion!.id;
    await manager.updateFields(created.id, { text: 'Timed repeat edited again' }); // v6 -> v7

    // Undo rejects when restored/rolled schedule field in baseFields differs
    const undoConflict = await todoUndoRepeatAction({
      request: new Request(`https://example.com/api/v1/todos/${created.id}/undo-repeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ completionId, baseFields: { reminderAt } }),
      }),
      params: { id: created.id },
      context: ctx,
    });
    expect(undoConflict.status).toBe(409);
    const undoConflictBody = await undoConflict.json<{ conflictingFields: string[] }>();
    expect(undoConflictBody.conflictingFields).toEqual(['reminderAt']);
    const stillUnvoided = await db
      .prepare('SELECT voided_at FROM task_completions WHERE id = ?')
      .bind(completionId)
      .first<{ voided_at: number | null }>();
    expect(stillUnvoided?.voided_at).toBeNull();

    // Undo succeeds with matching baseFields despite unrelated text edit (v7 -> v8)
    const undoOk = await todoUndoRepeatAction({
      request: new Request(`https://example.com/api/v1/todos/${created.id}/undo-repeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          completionId,
          baseFields: { completed: false, reminderAt: completed.todo.reminderAt ?? null },
        }),
      }),
      params: { id: created.id },
      context: ctx,
    });
    expect(undoOk.status).toBe(200);
    const undoOkBody = await undoOk.json<{
      undone: boolean;
      todo: { version: number; reminderAt?: number };
    }>();
    expect(undoOkBody.undone).toBe(true);
    expect(undoOkBody.todo.version).toBe(8);
    expect(undoOkBody.todo.reminderAt).toBe(reminderAt);
  });

  it('exposes list revisions on lists and todos APIs and bumps revisions accurately on pending deletes', async () => {
    const { ctx } = makeApiContext(ownerId);

    const createListRes = await listsAction({
      request: new Request('https://example.com/api/v1/lists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'API List' }),
      }),
      params: {},
      context: ctx,
    });
    expect(createListRes.status).toBe(201);
    const createdListBody = await createListRes.json<{
      list: { id: string; revision: number };
    }>();
    expect(createdListBody.list.revision).toBe(0);
    const newListId = createdListBody.list.id;

    // No-op rename/share-mode updates do not bump revision; actual changes do
    const noopRename = await listByIdAction({
      request: new Request(`https://example.com/api/v1/lists/${newListId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'API List' }),
      }),
      params: { id: newListId },
      context: ctx,
    });
    expect((await noopRename.json<{ list: { revision: number } }>()).list.revision).toBe(0);

    const renameRes = await listByIdAction({
      request: new Request(`https://example.com/api/v1/lists/${newListId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Renamed List' }),
      }),
      params: { id: newListId },
      context: ctx,
    });
    expect((await renameRes.json<{ list: { revision: number } }>()).list.revision).toBe(1);

    const shareRes = await listShareModeAction({
      request: new Request(`https://example.com/api/v1/lists/${newListId}/share-mode`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shareMode: 'public_edit' }),
      }),
      params: { id: newListId },
      context: ctx,
    });
    expect((await shareRes.json<{ list: { revision: number } }>()).list.revision).toBe(2);

    const postTodoRes = await todosAction({
      request: new Request('https://example.com/api/v1/todos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ listId: newListId, text: 'First todo' }),
      }),
      params: {},
      context: ctx,
    });
    expect(postTodoRes.status).toBe(201);
    const postTodoBody = await postTodoRes.json<{
      listRevision: number;
      todo: { id: string };
    }>();
    expect(postTodoBody.listRevision).toBe(3);

    const getTodosRes = await todosLoader({
      request: new Request(`https://example.com/api/v1/todos?listId=${newListId}`),
      params: {},
      context: ctx,
    });
    expect((await getTodosRes.json<{ listRevision: number }>()).listRevision).toBe(3);

    // Collaborator requests delete -> bumps revision (3 -> 4); owner declines -> bumps revision (4 -> 5)
    const req1 = await requestOrPerformDelete(db, {
      listId: newListId,
      userId: collabId,
      isOwner: false,
      canEdit: true,
      targetType: 'task',
      targetId: postTodoBody.todo.id,
    });
    expect(req1.kind).toBe('requested');
    const revRowAfterReq = await db
      .prepare('SELECT revision FROM lists WHERE id = ?')
      .bind(newListId)
      .first<{ revision: number }>();
    expect(revRowAfterReq?.revision).toBe(4);

    if (req1.kind === 'requested') {
      await declinePendingDelete(db, req1.requestId, ownerId);
    }
    const revRowAfterDecline = await db
      .prepare('SELECT revision FROM lists WHERE id = ?')
      .bind(newListId)
      .first<{ revision: number }>();
    expect(revRowAfterDecline?.revision).toBe(5);

    // Create a second todo (rev 5 -> 6), request delete (6 -> 7), delete the todo
    // directly in SQL to simulate a stale target, then approvePendingDelete (7 -> 8).
    const secondTodo = await new TodoManager(db, newListId).create('Stale target'); // rev 6
    const req2 = await requestOrPerformDelete(db, {
      listId: newListId,
      userId: collabId,
      isOwner: false,
      canEdit: true,
      targetType: 'task',
      targetId: secondTodo.id,
    }); // rev 7
    await db.prepare('DELETE FROM todos WHERE id = ?').bind(secondTodo.id).run();
    expect(req2.kind).toBe('requested');
    const approved =
      req2.kind === 'requested' ? await approvePendingDelete(db, req2.requestId, ownerId) : null;
    expect(approved?.kind).toBe('approved');
    const revRowAfterStaleApprove = await db
      .prepare('SELECT revision FROM lists WHERE id = ?')
      .bind(newListId)
      .first<{ revision: number }>();
    expect(revRowAfterStaleApprove?.revision).toBe(8);
  });

  it('validates concurrency inputs and surfaces 409/revision updates in web action handlers', async () => {
    const todo = await manager.create('Web task', 'none');
    await manager.updateFields(todo.id, { priority: 'low' }); // v1 -> v2

    const makeWebCtx = (formData: FormData): ListActionContext => ({
      request: new Request('https://example.com/'),
      db,
      env,
      userId: ownerId,
      email: `${ownerId}@example.com`,
      isLoggedIn: true,
      activeListId: listId,
      formData,
      intent: '',
      hasOwnership: true,
      isCollaborative: false,
      activeShareMode: 'public_edit',
      listOwnerId: ownerId,
      todoManager: manager,
      scheduleActivityLog: () => {},
      waitUntil: () => {},
    });

    // Invalid expectedReminderAt -> 400 on start
    const expectResponse = (res: unknown): Response => {
      if (!(res instanceof Response)) throw new Error('Expected Response');
      return res;
    };
    const badStartForm = new FormData();
    badStartForm.set('id', todo.id);
    badStartForm.set('expectedReminderAt', 'not-a-number');
    const badStartRes = expectResponse(await handleStartTask(makeWebCtx(badStartForm)));
    expect(badStartRes.status).toBe(400);

    // Invalid baseFields -> 400
    const badBaseForm = new FormData();
    badBaseForm.set('id', todo.id);
    badBaseForm.set('priority', 'high');
    badBaseForm.set('baseFields', '{bad-json');
    const badBaseRes = expectResponse(await handleUpdatePriority(makeWebCtx(badBaseForm)));
    expect(badBaseRes.status).toBe(400);

    // Conflicting baseFields -> 409
    const conflictForm = new FormData();
    conflictForm.set('id', todo.id);
    conflictForm.set('priority', 'high');
    conflictForm.set('baseFields', JSON.stringify({ priority: 'none' }));
    const conflictRes = expectResponse(await handleUpdatePriority(makeWebCtx(conflictForm)));
    expect(conflictRes.status).toBe(409);
    const conflictPayload = await conflictRes.json<{
      code: string;
      conflictingFields?: string[];
      todo: { priority: string; version: number };
    }>();
    expect(conflictPayload.code).toBe('version_conflict');
    expect(conflictPayload.conflictingFields).toEqual(['priority']);
    expect(conflictPayload.todo.priority).toBe('low');
    expect(conflictPayload.todo.version).toBe(2);

    // Non-conflicting baseFields on text -> succeeds (v2 -> v3)
    const textForm = new FormData();
    textForm.set('id', todo.id);
    textForm.set('text', 'Web task edited');
    textForm.set('baseFields', JSON.stringify({ text: 'Web task' }));
    const textResult = await handleUpdateText(makeWebCtx(textForm));
    expect(textResult).toMatchObject({
      success: true,
      todo: { text: 'Web task edited', version: 3 },
    });

    // Start, cancelStart, setCompleted, and undoRepeat propagate field-level 409 cleanly
    const staleStartForm = new FormData();
    staleStartForm.set('id', todo.id);
    staleStartForm.set('baseFields', JSON.stringify({ startedAt: 12345 }));
    expect(expectResponse(await handleStartTask(makeWebCtx(staleStartForm))).status).toBe(409);

    // Invalid baseStartedAt -> 400; cancel on started task with stale baseStartedAt -> 409
    await manager.startTodo(todo.id, ownerId); // v3 -> v4
    const badCancelForm = new FormData();
    badCancelForm.set('id', todo.id);
    badCancelForm.set('baseStartedAt', 'not-a-number');
    expect(expectResponse(await handleCancelStartTask(makeWebCtx(badCancelForm))).status).toBe(400);

    const staleCancelForm = new FormData();
    staleCancelForm.set('id', todo.id);
    staleCancelForm.set('baseStartedAt', '12345');
    expect(expectResponse(await handleCancelStartTask(makeWebCtx(staleCancelForm))).status).toBe(
      409,
    );

    const staleCompleteForm = new FormData();
    staleCompleteForm.set('id', todo.id);
    staleCompleteForm.set('completed', 'true');
    staleCompleteForm.set('baseFields', JSON.stringify({ completed: true }));
    expect(expectResponse(await handleSetCompleted(makeWebCtx(staleCompleteForm))).status).toBe(
      409,
    );

    // Set up repeat undo conflict
    await manager.updateFields(todo.id, { recurrence: 'daily' }); // v4 -> v5
    await manager.setCompleted(todo.id, true, { userId: ownerId, isOwner: true }); // v5 -> v6
    const staleUndoForm = new FormData();
    staleUndoForm.set('id', todo.id);
    staleUndoForm.set('baseFields', JSON.stringify({ completed: true }));
    expect(expectResponse(await handleUndoRepeatTask(makeWebCtx(staleUndoForm))).status).toBe(409);

    // Web list rename / category / share mode bump revision only when changed
    const revBeforeListUpdates = await getListRevision();
    const renameForm = new FormData();
    renameForm.set('listId', listId);
    renameForm.set('newName', 'Stage 1a List'); // same name -> no bump
    await handleRenameList(makeWebCtx(renameForm));
    expect(await getListRevision()).toBe(revBeforeListUpdates);

    renameForm.set('newName', 'Stage 1a Updated');
    await handleRenameList(makeWebCtx(renameForm));
    expect(await getListRevision()).toBe(revBeforeListUpdates + 1);

    const catForm = new FormData();
    catForm.set('listId', listId);
    catForm.set('category', 'Work');
    await handleUpdateListCategory(makeWebCtx(catForm));
    expect(await getListRevision()).toBe(revBeforeListUpdates + 2);

    const shareForm = new FormData();
    shareForm.set('listId', listId);
    shareForm.set('shareMode', 'public_read');
    await handleUpdateShareMode(makeWebCtx(shareForm));
    expect(await getListRevision()).toBe(revBeforeListUpdates + 3);
  });

  it('persists device_id on POST /api/v1/devices from body/header, enforces precedence, preserves COALESCE, and drops >128-char headers', async () => {
    const { ctx } = makeApiContext(ownerId);

    // 1. Header fallback when body omits deviceId
    const res1 = await devicesAction({
      request: new Request('https://example.com/api/v1/devices', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [X_SYNX_DEVICE_ID_HEADER]: 'device-abc-123',
        },
        body: JSON.stringify({
          token: 'fcm-token-1',
          platform: 'android',
        }),
      }),
      params: {},
      context: ctx,
    });
    expect(res1.status).toBe(201);

    const row1 = await db
      .prepare('SELECT device_id FROM device_tokens WHERE user_id = ? AND token = ?')
      .bind(ownerId, 'fcm-token-1')
      .first<{ device_id: string | null }>();
    expect(row1?.device_id).toBe('device-abc-123');

    // 2. Body deviceId takes precedence over header
    const res2 = await devicesAction({
      request: new Request('https://example.com/api/v1/devices', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [X_SYNX_DEVICE_ID_HEADER]: 'header-device',
        },
        body: JSON.stringify({
          token: 'fcm-token-1',
          platform: 'android',
          deviceId: 'body-device-wins',
        }),
      }),
      params: {},
      context: ctx,
    });
    expect(res2.status).toBe(201);
    const row2 = await db
      .prepare('SELECT device_id FROM device_tokens WHERE user_id = ? AND token = ?')
      .bind(ownerId, 'fcm-token-1')
      .first<{ device_id: string | null }>();
    expect(row2?.device_id).toBe('body-device-wins');

    // 3. Re-registering without deviceId preserves stored device_id via COALESCE
    const res3 = await devicesAction({
      request: new Request('https://example.com/api/v1/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: 'fcm-token-1',
          platform: 'android',
        }),
      }),
      params: {},
      context: ctx,
    });
    expect(res3.status).toBe(201);
    const row3 = await db
      .prepare('SELECT device_id FROM device_tokens WHERE user_id = ? AND token = ?')
      .bind(ownerId, 'fcm-token-1')
      .first<{ device_id: string | null }>();
    expect(row3?.device_id).toBe('body-device-wins');

    // 4. Over-long header (> 128 chars) is dropped (stored as null)
    const tooLongHeader = 'd'.repeat(129);
    const res4 = await devicesAction({
      request: new Request('https://example.com/api/v1/devices', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [X_SYNX_DEVICE_ID_HEADER]: tooLongHeader,
        },
        body: JSON.stringify({
          token: 'fcm-token-long',
          platform: 'android',
        }),
      }),
      params: {},
      context: ctx,
    });
    expect(res4.status).toBe(201);
    const row4 = await db
      .prepare('SELECT device_id FROM device_tokens WHERE user_id = ? AND token = ?')
      .bind(ownerId, 'fcm-token-long')
      .first<{ device_id: string | null }>();
    expect(row4?.device_id).toBeNull();
  });

  it('handles field-level merge normalization, partial conflicts, clearing reminders, no-op guards, and PUT 409 shape', async () => {
    const reminderAt = Date.now() + 60_000;
    const created = await manager.create(
      'Normalized task',
      'none',
      null,
      undefined,
      'none',
      null,
      ownerId,
      ownerId,
    );
    const revAfterCreate = await getListRevision();

    // True no-op updateFields (identical values) does NOT bump version or revision
    const noopUpdate = await manager.updateFields(created.id, {
      text: 'Normalized task',
      priority: 'none',
      reminderAt: null,
      recurrence: 'none',
      durationMinutes: null,
    });
    expect(noopUpdate.version).toBe(1);
    expect(await getListRevision()).toBe(revAfterCreate);

    // null vs missing / "none" normalizations for baseFields on untouched fields
    const afterNorm = await manager.updateFields(
      created.id,
      { text: 'Updated via normalized baseFields', recurrence: 'daily' },
      {
        baseFields: {
          priority: 'none',
          reminderAt: null,
          durationMinutes: null,
          recurrence: null,
        },
      },
    );
    expect(afterNorm.version).toBe(2);
    expect(afterNorm.recurrence).toBe('daily');

    // Equivalent recurrence spellings in baseFields ("every:1:days" == "daily")
    const afterRecurrenceNorm = await manager.updateFields(
      created.id,
      { durationMinutes: 25 },
      {
        baseFields: {
          recurrence: 'every:1:days',
          durationMinutes: null,
        },
      },
    );
    expect(afterRecurrenceNorm.version).toBe(3);
    expect(afterRecurrenceNorm.durationMinutes).toBe(25);

    // Multi-field partial conflict: whole save rejected, only conflicting field reported
    await manager.updateFields(created.id, { priority: 'high' }); // v3 -> v4
    const revBeforePartial = await getListRevision();
    let partialErr: unknown;
    try {
      await manager.updateFields(
        created.id,
        { text: 'Should not apply', priority: 'low' },
        {
          baseFields: {
            text: 'Updated via normalized baseFields',
            priority: 'none',
          },
        },
      );
    } catch (err) {
      partialErr = err;
    }
    expect(partialErr).toBeInstanceOf(VersionConflictError);
    if (!(partialErr instanceof VersionConflictError)) return;
    const vc = partialErr;
    expect(vc.conflictingFields).toEqual(['priority']);
    expect(vc.currentTodo.text).toBe('Updated via normalized baseFields');
    expect(vc.currentTodo.priority).toBe('high');
    expect(await getListRevision()).toBe(revBeforePartial);

    // Clearing reminder works and allows stale-reminder baseFields conflict check
    const withReminder = await manager.updateFields(
      created.id,
      { reminderAt },
      { reminderUserId: ownerId },
    );
    expect(withReminder.reminderAt).toBe(reminderAt);
    const cleared = await manager.updateFields(
      created.id,
      { reminderAt: null },
      { baseFields: { reminderAt } },
    );
    expect(cleared.reminderAt).toBeUndefined();

    // PUT /api/v1/todos/:id returns 409 shape on conflict and ignores whitespace-only text changes on reminder-owned tasks
    const { ctx: collabCtx } = makeApiContext(collabId);
    const ownedReminderTask = await manager.create(
      'Reminder owned',
      'none',
      reminderAt,
      undefined,
      'none',
      null,
      ownerId,
      ownerId,
    );
    const whitespacePutRes = await todoByIdAction({
      request: new Request(`https://example.com/api/v1/todos/${ownedReminderTask.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: '  Reminder owned  ',
          priority: 'medium',
          baseFields: { priority: 'none' },
        }),
      }),
      params: { id: ownedReminderTask.id },
      context: collabCtx,
    });
    expect(whitespacePutRes.status).toBe(200);
    const whitespacePutBody = await whitespacePutRes.json<{
      todo: { text: string; priority: string };
    }>();
    expect(whitespacePutBody.todo.text).toBe('Reminder owned');
    expect(whitespacePutBody.todo.priority).toBe('medium');

    // No-op PUT does not bump version or insert a task_edited entry into list_activity
    const revBeforeNoopPut = await getListRevision();
    const activityBeforeNoopPut = await db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM list_activity WHERE list_id = ? AND task_id = ? AND action = 'task_edited'",
      )
      .bind(listId, ownedReminderTask.id)
      .first<{ cnt: number }>();
    const noopPutRes = await todoByIdAction({
      request: new Request(`https://example.com/api/v1/todos/${ownedReminderTask.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ priority: 'medium' }),
      }),
      params: { id: ownedReminderTask.id },
      context: collabCtx,
    });
    expect(noopPutRes.status).toBe(200);
    expect(await getListRevision()).toBe(revBeforeNoopPut);
    const activityAfterNoopPut = await db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM list_activity WHERE list_id = ? AND task_id = ? AND action = 'task_edited'",
      )
      .bind(listId, ownedReminderTask.id)
      .first<{ cnt: number }>();
    expect(activityAfterNoopPut?.cnt).toBe(activityBeforeNoopPut?.cnt);

    const putConflictRes = await todoByIdAction({
      request: new Request(`https://example.com/api/v1/todos/${ownedReminderTask.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          priority: 'low',
          baseFields: { priority: 'none' },
        }),
      }),
      params: { id: ownedReminderTask.id },
      context: collabCtx,
    });
    expect(putConflictRes.status).toBe(409);
    const putConflictBody = await putConflictRes.json<{
      code: string;
      conflictingFields?: string[];
      todo: { priority: string; version: number };
    }>();
    expect(putConflictBody.code).toBe('version_conflict');
    expect(putConflictBody.conflictingFields).toEqual(['priority']);
    expect(putConflictBody.todo.priority).toBe('medium');
  });

  it('reports only conflicting fields on field-level 409s and guarantees non-empty conflictingFields', async () => {
    const { ctx } = makeApiContext(ownerId);
    const task = await manager.create(
      'Field-level conflict task',
      'none',
      Date.now() + 60_000,
      undefined,
      'daily',
      null,
      ownerId,
      ownerId,
    );
    const revAfterCreate = await getListRevision();

    // Update text only on remote device (v1 -> v2); priority remains "none"
    const ok = await manager.updateFields(
      task.id,
      { text: 'Updated v2' },
      { baseFields: { text: 'Field-level conflict task', priority: 'none' } },
    );
    expect(ok.version).toBe(2);
    expect(await getListRevision()).toBe(revAfterCreate + 1);

    // Submitting both text and priority where only text diverged reports only ["text"]
    const putPartialConflict = await todoByIdAction({
      request: new Request(`https://example.com/api/v1/todos/${task.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: 'Stale write',
          priority: 'high',
          baseFields: { text: 'Field-level conflict task', priority: 'none' },
        }),
      }),
      params: { id: task.id },
      context: ctx,
    });
    expect(putPartialConflict.status).toBe(409);
    const putPartialBody = await putPartialConflict.json<{ conflictingFields: string[] }>();
    expect(putPartialBody.conflictingFields).toEqual(['text']);

    // One-time task POST /completed with stale baseFields returns non-empty conflictingFields
    const oneTime = await manager.create('One time');
    await manager.updateFields(oneTime.id, { priority: 'low' }); // unrelated edit v1 -> v2
    const compStale = await todoCompletedAction({
      request: new Request(`https://example.com/api/v1/todos/${oneTime.id}/completed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ completed: true, baseFields: { completed: true } }),
      }),
      params: { id: oneTime.id },
      context: ctx,
    });
    expect(compStale.status).toBe(409);
    const compStaleBody = await compStale.json<{ conflictingFields: string[] }>();
    expect(compStaleBody.conflictingFields).toEqual(['completed']);

    // VersionConflictError defaults empty arrays to all editable fields
    const directErr = new VersionConflictError(oneTime, []);
    expect(directErr.conflictingFields.length).toBeGreaterThan(0);
  });

  it('executes recurring setCompleted atomically in a single batch and rejects touched schedule conflicts cleanly', async () => {
    const reminderAt = Date.now() + 60_000;
    const updatedReminderAt = reminderAt + 3_600_000;
    const { ctx } = makeApiContext(ownerId);
    const parent = await manager.create(
      'Recurring parent',
      'none',
      reminderAt,
      undefined,
      'daily',
      null,
      ownerId,
      ownerId,
    );
    const sub = await manager.create('Recurring child', 'none', null, parent.id);
    await manager.setCompleted(sub.id, true, { userId: ownerId, isOwner: true });
    await manager.updateFields(parent.id, { priority: 'medium' }); // unrelated edit v1 -> v2
    await manager.updateFields(parent.id, { reminderAt: updatedReminderAt }); // schedule edit v2 -> v3
    const revBeforeConflict = await getListRevision();

    // Another device edited reminderAt without completing -> stale baseFields.reminderAt returns 409
    // naming only reminderAt, leaving parent reminder, subtask completion, task_completions, and list revision untouched.
    const conflictRes = await todoCompletedAction({
      request: new Request(`https://example.com/api/v1/todos/${parent.id}/completed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          completed: true,
          baseFields: { completed: false, reminderAt, recurrence: 'daily' },
          opId: 'recurring-stale-op',
        }),
      }),
      params: { id: parent.id },
      context: ctx,
    });
    expect(conflictRes.status).toBe(409);
    const conflictBody = await conflictRes.json<{ conflictingFields: string[] }>();
    expect(conflictBody.conflictingFields).toEqual(['reminderAt']);
    expect(await getListRevision()).toBe(revBeforeConflict);

    // Recurrence changed on another device -> returns 409 naming recurrence.
    const recurrenceConflictRes = await todoCompletedAction({
      request: new Request(`https://example.com/api/v1/todos/${parent.id}/completed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          completed: true,
          baseFields: { completed: false, reminderAt: updatedReminderAt, recurrence: 'weekly' },
          opId: 'recurring-stale-op-2',
        }),
      }),
      params: { id: parent.id },
      context: ctx,
    });
    expect(recurrenceConflictRes.status).toBe(409);
    const recurrenceConflictBody = await recurrenceConflictRes.json<{
      conflictingFields: string[];
    }>();
    expect(recurrenceConflictBody.conflictingFields).toEqual(['recurrence']);
    expect(await getListRevision()).toBe(revBeforeConflict);

    const rows = await manager.list();
    expect(rows.find((r) => r.id === parent.id)?.reminderAt).toBe(updatedReminderAt);
    expect(rows.find((r) => r.id === sub.id)?.completed).toBe(true);
    const ghostCompletion = await db
      .prepare('SELECT id FROM task_completions WHERE op_id = ?')
      .bind('recurring-stale-op')
      .first<{ id: string }>();
    expect(ghostCompletion).toBeNull();

    // Unrelated text edit (v3 -> v4) does not block completing with current schedule baseFields
    await manager.updateFields(parent.id, { text: 'Recurring parent renamed' });
    const okRes = await todoCompletedAction({
      request: new Request(`https://example.com/api/v1/todos/${parent.id}/completed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          completed: true,
          baseFields: { completed: false, reminderAt: updatedReminderAt, recurrence: 'daily' },
          opId: 'recurring-ok-op',
        }),
      }),
      params: { id: parent.id },
      context: ctx,
    });
    expect(okRes.status).toBe(200);
    const okBody = await okRes.json<{ rescheduled: boolean; todo: { version: number } }>();
    expect(okBody.rescheduled).toBe(true);
    expect(okBody.todo.version).toBe(5);
  });

  it('bumps revision on delete and clearCompleted (promoting orphan subtasks), and skips bump on no-op reorder', async () => {
    const t1 = await manager.create('Delete me');
    const t2 = await manager.create('Parent done');
    const sub2 = await manager.create('Orphan sub', 'none', null, t2.id);

    await manager.reorder([t2.id, t1.id]);
    const revAfterFirstReorder = await getListRevision();
    await manager.reorder([t2.id, t1.id]);
    expect(await getListRevision()).toBe(revAfterFirstReorder);

    const deleted = await manager.delete(t1.id);
    expect(deleted).toBe(true);
    expect(await getListRevision()).toBe(revAfterFirstReorder + 1);

    await manager.setCompleted(t2.id, true, {
      userId: ownerId,
      isOwner: true,
      subtaskAction: 'complete',
    });
    // Reopen sub2 while t2 stays completed so clearCompleted promotes sub2 and bumps its version
    await db
      .prepare('UPDATE todos SET completed = 0 WHERE id = ? AND list_id = ?')
      .bind(sub2.id, listId)
      .run();
    const revBeforeClear = await getListRevision();
    const clearedAny = await manager.clearCompleted();
    expect(clearedAny).toBe(true);
    expect(await getListRevision()).toBe(revBeforeClear + 1);
    const promotedSub = (await manager.list()).find((t) => t.id === sub2.id);
    expect(promotedSub?.parentId).toBeUndefined();
    expect(promotedSub?.version).toBe((sub2.version ?? 1) + 2);
  });

  it('maps toggle, mark-reminder-sent, and completion-duration routes including 404/409 errors', async () => {
    const { ctx } = makeApiContext(ownerId);
    const t = await manager.create('Route task');

    const revBeforeToggle = await getListRevision();
    const toggleRes = await todoToggleAction({
      request: new Request(`https://example.com/api/v1/todos/${t.id}/toggle`, {
        method: 'POST',
      }),
      params: { id: t.id },
      context: ctx,
    });
    expect(toggleRes.status).toBe(200);
    expect(await getListRevision()).toBe(revBeforeToggle + 1);

    const latestComp = await db
      .prepare('SELECT id FROM task_completions WHERE todo_id = ? AND voided_at IS NULL')
      .bind(t.id)
      .first<{ id: string }>();
    expect(latestComp?.id).toBeTruthy();
    const durRes = await completionDurationAction({
      request: new Request(`https://example.com/api/v1/completions/${latestComp!.id}/duration`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ durationMinutes: 10 }),
      }),
      params: { id: latestComp!.id },
      context: ctx,
    });
    expect(durRes.status).toBe(200);
    expect(await getListRevision()).toBe(revBeforeToggle + 2);

    const toggleMissing = await todoToggleAction({
      request: new Request('https://example.com/api/v1/todos/missing-id/toggle', {
        method: 'POST',
      }),
      params: { id: 'missing-id' },
      context: ctx,
    });
    expect(toggleMissing.status).toBe(404);

    const markMissing = await todoMarkReminderSentAction({
      request: new Request('https://example.com/api/v1/todos/missing-id/mark-reminder-sent', {
        method: 'POST',
      }),
      params: { id: 'missing-id' },
      context: ctx,
    });
    expect(markMissing.status).toBe(404);

    const revBeforeMarkSent = await getListRevision();
    const markOk = await todoMarkReminderSentAction({
      request: new Request(`https://example.com/api/v1/todos/${t.id}/mark-reminder-sent`, {
        method: 'POST',
      }),
      params: { id: t.id },
      context: ctx,
    });
    expect(markOk.status).toBe(200);
    const markOkBody = await markOk.json<{ todo: { reminderSent?: boolean } }>();
    expect(markOkBody.todo.reminderSent).toBe(true);
    expect(await getListRevision()).toBe(revBeforeMarkSent);

    const pOpen = await manager.create('Parent with child');
    const cOpen = await manager.create('Open child', 'none', null, pOpen.id);
    const openErrRes = await todoToggleAction({
      request: new Request(`https://example.com/api/v1/todos/${pOpen.id}/toggle`, {
        method: 'POST',
      }),
      params: { id: pOpen.id },
      context: ctx,
    });
    expect(openErrRes.status).toBe(409);

    await manager.setCompleted(pOpen.id, true, {
      userId: ownerId,
      isOwner: true,
      subtaskAction: 'complete',
    });
    const reopenSubErrRes = await todoToggleAction({
      request: new Request(`https://example.com/api/v1/todos/${cOpen.id}/toggle`, {
        method: 'POST',
      }),
      params: { id: cOpen.id },
      context: ctx,
    });
    expect(reopenSubErrRes.status).toBe(409);
    const reopenSubBody = await reopenSubErrRes.json<{ code?: string }>();
    expect(reopenSubBody.code).toBe('parent_completed');
  });

  it('bumps revision on PUT /api/v1/lists/:id category, web handleCreateTask, and guest list migration', async () => {
    const { ctx } = makeApiContext(ownerId);

    const revBeforeListCat = await getListRevision();
    const listCatRes = await listByIdAction({
      request: new Request(`https://example.com/api/v1/lists/${listId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'Personal' }),
      }),
      params: { id: listId },
      context: ctx,
    });
    expect(listCatRes.status).toBe(200);
    expect((await listCatRes.json<{ list: { revision: number } }>()).list.revision).toBe(
      revBeforeListCat + 1,
    );

    const revBeforeWebCreate = await getListRevision();
    const createForm = new FormData();
    createForm.set('text', 'Created from web');
    await handleCreateTask({
      request: new Request('https://example.com/'),
      db,
      env,
      userId: ownerId,
      email: `${ownerId}@example.com`,
      isLoggedIn: true,
      activeListId: listId,
      formData: createForm,
      intent: 'create',
      hasOwnership: true,
      isCollaborative: false,
      activeShareMode: 'public_edit',
      listOwnerId: ownerId,
      todoManager: manager,
      scheduleActivityLog: () => {},
      waitUntil: () => {},
    });
    expect(await getListRevision()).toBe(revBeforeWebCreate + 1);

    const migrateForm = new FormData();
    migrateForm.set(
      'guestLists',
      JSON.stringify([
        {
          id: 'guest-1',
          name: 'Imported Guest List',
          created_at: Date.now(),
          todos: [{ id: 'g1', text: 'Guest item 1', completed: false }],
        },
      ]),
    );
    await handleMigrateGuestLists({
      request: new Request('https://example.com/'),
      db,
      env,
      userId: ownerId,
      email: `${ownerId}@example.com`,
      isLoggedIn: true,
      activeListId: listId,
      formData: migrateForm,
      intent: 'migrateGuestLists',
      hasOwnership: true,
      isCollaborative: false,
      activeShareMode: null,
      listOwnerId: ownerId,
      todoManager: manager,
      scheduleActivityLog: () => {},
      waitUntil: () => {},
    });
    const migratedRow = await db
      .prepare('SELECT revision FROM lists WHERE owner_id = ? AND name = ?')
      .bind(ownerId, 'Imported Guest List')
      .first<{ revision: number }>();
    expect(migratedRow?.revision).toBe(1);
  });

  it('bumps revision once on partial clear_completed and voids once on concurrent unversioned undoRepeatCompletion', async () => {
    const ownerDone = await manager.create(
      'Owner done',
      'none',
      null,
      undefined,
      'none',
      null,
      ownerId,
      ownerId,
    );
    const collabDone = await manager.create(
      'Collab done',
      'none',
      null,
      undefined,
      'none',
      null,
      ownerId,
      collabId,
    );
    await manager.setCompleted(ownerDone.id, true, { userId: ownerId, isOwner: true });
    await manager.setCompleted(collabDone.id, true, { userId: collabId, isOwner: false });

    const revBeforePartialClear = await getListRevision();
    const partialClearRes = await requestOrPerformDelete(db, {
      listId,
      userId: collabId,
      isOwner: false,
      canEdit: true,
      targetType: 'clear_completed',
    });
    expect(partialClearRes.kind).toBe('requested');
    expect(await getListRevision()).toBe(revBeforePartialClear + 1);

    const rep = await manager.create(
      'Repeat double undo',
      'none',
      Date.now() + 60_000,
      undefined,
      'daily',
      null,
      ownerId,
      ownerId,
    );
    await manager.setCompleted(rep.id, true, { userId: ownerId, isOwner: true });
    const revBeforeDoubleUndo = await getListRevision();
    const [undo1, undo2] = await Promise.all([
      manager.undoRepeatCompletion(rep.id, { userId: ownerId, isOwner: true }),
      manager.undoRepeatCompletion(rep.id, { userId: ownerId, isOwner: true }),
    ]);
    expect([undo1.undone, undo2.undone].sort((a, b) => Number(a) - Number(b))).toEqual([
      false,
      true,
    ]);
    expect(await getListRevision()).toBe(revBeforeDoubleUndo + 1);
  });

  it('does not bump version or revision on cron suppressDueRemindersForArchivedRecipients', async () => {
    const archListId = 'archived-cron-list';
    const pastReminder = Date.now() - 10_000;
    await db
      .prepare('INSERT INTO lists (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)')
      .bind(archListId, 'Archived Cron', ownerId, Date.now())
      .run();
    const archManager = new TodoManager(db, archListId);
    const archTask = await archManager.create(
      'Due while archived',
      'none',
      pastReminder,
      undefined,
      'none',
      null,
      ownerId,
      ownerId,
    );
    await db
      .prepare('INSERT INTO list_archives (user_id, list_id, archived_at) VALUES (?, ?, ?)')
      .bind(ownerId, archListId, Date.now())
      .run();
    const revBeforeSuppress = await db
      .prepare('SELECT revision FROM lists WHERE id = ?')
      .bind(archListId)
      .first<{ revision: number }>();
    const suppressedCount = await suppressDueRemindersForArchivedRecipients(db, Date.now());
    expect(suppressedCount).toBe(1);
    const revAfterSuppress = await db
      .prepare('SELECT revision FROM lists WHERE id = ?')
      .bind(archListId)
      .first<{ revision: number }>();
    const suppressedRow = await db
      .prepare('SELECT version, reminder_sent FROM todos WHERE id = ?')
      .bind(archTask.id)
      .first<{ version: number; reminder_sent: number }>();
    expect(suppressedRow?.reminder_sent).toBe(1);
    expect(suppressedRow?.version).toBe(1);
    expect(revAfterSuppress?.revision).toBe(revBeforeSuppress?.revision);
  });
});
