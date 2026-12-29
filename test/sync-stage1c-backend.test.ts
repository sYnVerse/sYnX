import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:test';
import { TodoManager } from '../backend/services/to-do-manager';
import { handleUpdateTodoFields } from '../web/app/features/list/actions/task-fields.server';
import type { ListActionContext } from '../web/app/features/list/actions/context';
import { LIST_INTENTS } from '../web/app/features/list/actions/index.server';

describe('Stage 1c backend: updateTodo atomic modal action', () => {
  let db: D1Database;
  let manager: TodoManager;
  const listId = 'list-stage1c-1';
  const ownerId = 'user-stage1c-owner';
  const collabId = 'user-stage1c-collab';

  function makeWebCtx(
    formData: FormData,
    overrides: Partial<ListActionContext> = {},
  ): ListActionContext {
    return {
      request: new Request('https://example.com/'),
      db,
      env,
      userId: ownerId,
      email: `${ownerId}@example.com`,
      isLoggedIn: true,
      activeListId: listId,
      formData,
      intent: 'updateTodo',
      hasOwnership: true,
      isCollaborative: false,
      activeShareMode: 'public_edit',
      listOwnerId: ownerId,
      todoManager: manager,
      scheduleActivityLog: () => {},
      waitUntil: () => {},
      ...overrides,
    };
  }

  beforeEach(async () => {
    db = env.DB;
    await db
      .prepare(
        "INSERT OR REPLACE INTO lists (id, name, owner_id, share_mode, created_at, revision) VALUES (?, ?, ?, 'public_edit', ?, 0)",
      )
      .bind(listId, 'Stage 1c List', ownerId, Date.now())
      .run();
    manager = new TodoManager(db, listId);
  });

  afterEach(async () => {
    await db.prepare('DELETE FROM todos WHERE list_id = ?').bind(listId).run();
    await db.prepare('DELETE FROM lists WHERE id = ?').bind(listId).run();
    vi.restoreAllMocks();
  });

  it('registers updateTodo in LIST_INTENTS', () => {
    expect(LIST_INTENTS.updateTodo).toBe(handleUpdateTodoFields);
  });

  it('updates only changed fields atomically and preserves untouched reminder metadata', async () => {
    const initialReminder = Date.now() + 3_600_000;
    const created = await manager.create(
      'Original task',
      'low',
      initialReminder,
      undefined,
      'none',
      15,
      ownerId,
    );
    await manager.markReminderSent(created.id);

    const scheduleActivityLog = vi.fn();
    const form = new FormData();
    form.set('intent', 'updateTodo');
    form.set('id', created.id);
    form.set('priority', 'high');
    form.set('durationMinutes', '30');
    form.set('baseFields', JSON.stringify({ priority: 'low', durationMinutes: 15 }));

    const result: unknown = await handleUpdateTodoFields(
      makeWebCtx(form, { scheduleActivityLog }),
    );
    expect(result).toMatchObject({
      success: true,
      todo: {
        text: 'Original task',
        priority: 'high',
        durationMinutes: 30,
        reminderAt: initialReminder,
        reminderSent: true,
        reminderUserId: ownerId,
        version: 2,
      },
    });
    expect(scheduleActivityLog).toHaveBeenCalledTimes(1);
    expect(scheduleActivityLog.mock.calls[0][0].summary).toContain('Priority → high');
    expect(scheduleActivityLog.mock.calls[0][0].summary).toContain('Duration → 30m');
  });

  it('skips activity logging when updateTodo is a no-op', async () => {
    const created = await manager.create('Same text', 'medium');
    const scheduleActivityLog = vi.fn();
    const form = new FormData();
    form.set('id', created.id);
    form.set('priority', 'medium');
    form.set('baseFields', JSON.stringify({ priority: 'medium' }));

    const result: unknown = await handleUpdateTodoFields(
      makeWebCtx(form, { scheduleActivityLog }),
    );

    expect(result).toMatchObject({ success: true, todo: { version: 1 } });
    expect(scheduleActivityLog).not.toHaveBeenCalled();
  });

  it('enforces canEditReminderText only when submitted text differs from stored text', async () => {
    const reminderAt = Date.now() + 7_200_000;
    const taskA = await manager.create(
      'Owner reminder task A',
      'none',
      reminderAt,
      undefined,
      'none',
      null,
      ownerId,
    );
    const taskB = await manager.create(
      'Owner reminder task B',
      'none',
      reminderAt,
      undefined,
      'none',
      null,
      ownerId,
    );

    // Collaborator submits unchanged text alongside priority/reminderAt change -> allowed!
    const collabUnchangedTextForm = new FormData();
    collabUnchangedTextForm.set('id', taskA.id);
    collabUnchangedTextForm.set('text', 'Owner reminder task A');
    collabUnchangedTextForm.set('priority', 'high');
    collabUnchangedTextForm.set('reminderAt', String(reminderAt + 60_000));
    collabUnchangedTextForm.set('baseFields', JSON.stringify({ priority: 'none', reminderAt }));

    const allowedRes: unknown = await handleUpdateTodoFields(
      makeWebCtx(collabUnchangedTextForm, {
        userId: collabId,
        hasOwnership: false,
        isCollaborative: true,
      }),
    );

    expect(allowedRes).toMatchObject({
      success: true,
      todo: { priority: 'high', reminderAt: reminderAt + 60_000 },
    });

    // Collaborator attempts to change text on another user's reminder (even with reminderAt co-submitted) -> 403!
    const collabChangedTextForm = new FormData();
    collabChangedTextForm.set('id', taskB.id);
    collabChangedTextForm.set('text', 'Hijacked text');
    collabChangedTextForm.set('reminderAt', String(reminderAt + 120_000));
    collabChangedTextForm.set(
      'baseFields',
      JSON.stringify({ text: 'Owner reminder task B', reminderAt }),
    );

    const deniedRes = await handleUpdateTodoFields(
      makeWebCtx(collabChangedTextForm, {
        userId: collabId,
        hasOwnership: false,
        isCollaborative: true,
      }),
    );

    expect(deniedRes).toBeInstanceOf(Response);
    if (!(deniedRes instanceof Response)) throw new Error('expected Response');
    expect(deniedRes.status).toBe(403);
  });

  it('allows two devices editing different fields without conflict, and returns 409 with non-empty conflictingFields on same-field conflict', async () => {
    const created = await manager.create('Shared task', 'none', undefined, undefined, 'none', 15);

    // Device A edits text only
    const devAForm = new FormData();
    devAForm.set('id', created.id);
    devAForm.set('text', 'Device A title');
    devAForm.set('baseFields', JSON.stringify({ text: 'Shared task' }));
    const resA: unknown = await handleUpdateTodoFields(makeWebCtx(devAForm));
    expect(resA).toMatchObject({ success: true, todo: { text: 'Device A title' } });

    // Device B (stale base for priority, did not touch text) edits priority -> merges cleanly!
    const devBForm = new FormData();
    devBForm.set('id', created.id);
    devBForm.set('priority', 'high');
    devBForm.set('baseFields', JSON.stringify({ priority: 'none' }));
    const resB: unknown = await handleUpdateTodoFields(makeWebCtx(devBForm));
    expect(resB).toMatchObject({
      success: true,
      todo: { text: 'Device A title', priority: 'high' },
    });

    // Device C edits text and durationMinutes, with stale base for text only -> 409 names ["text"]!
    const devCForm = new FormData();
    devCForm.set('id', created.id);
    devCForm.set('text', 'Device C title');
    devCForm.set('durationMinutes', '45');
    devCForm.set('baseFields', JSON.stringify({ text: 'Shared task', durationMinutes: 15 }));
    const conflictRes = await handleUpdateTodoFields(makeWebCtx(devCForm));
    expect(conflictRes).toBeInstanceOf(Response);
    if (!(conflictRes instanceof Response)) throw new Error('expected Response');
    expect(conflictRes.status).toBe(409);
    const conflictBody = await conflictRes.json<{
      error: string;
      code: string;
      todo: { text: string; priority: string; durationMinutes?: number };
      conflictingFields: string[];
    }>();
    expect(conflictBody.code).toBe('version_conflict');
    expect(conflictBody.conflictingFields).toEqual(['text']);
    expect(conflictBody.conflictingFields.length).toBeGreaterThan(0);
    expect(conflictBody.todo.text).toBe('Device A title');
    expect(conflictBody.todo.priority).toBe('high');
  });

  it('returns 404 with code not_found when the task was deleted before updateTodo landed', async () => {
    const created = await manager.create('Doomed task', 'none');
    await manager.delete(created.id);

    const form = new FormData();
    form.set('id', created.id);
    form.set('text', 'Updated doomed');
    form.set('baseFields', JSON.stringify({ text: 'Doomed task' }));

    const res = await handleUpdateTodoFields(makeWebCtx(form));
    expect(res).toBeInstanceOf(Response);
    if (!(res instanceof Response)) throw new Error('expected Response');
    expect(res.status).toBe(404);
    const body = await res.json<{ error: string; code?: string }>();
    expect(body.code).toBe('not_found');
    expect(body.error).toMatch(/not found/i);
  });

  it('validates invalid payloads (empty text, invalid recurrence, invalid duration)', async () => {
    const created = await manager.create('Valid task', 'none');

    const emptyTextForm = new FormData();
    emptyTextForm.set('id', created.id);
    emptyTextForm.set('text', '   ');
    const emptyRes = await handleUpdateTodoFields(makeWebCtx(emptyTextForm));
    expect(emptyRes).toBeInstanceOf(Response);
    expect(emptyRes instanceof Response ? emptyRes.status : -1).toBe(400);

    const badRecurrenceForm = new FormData();
    badRecurrenceForm.set('id', created.id);
    badRecurrenceForm.set('recurrence', 'every:0:days');
    const badRecRes = await handleUpdateTodoFields(makeWebCtx(badRecurrenceForm));
    expect(badRecRes).toBeInstanceOf(Response);
    expect(badRecRes instanceof Response ? badRecRes.status : -1).toBe(400);

    const badDurationForm = new FormData();
    badDurationForm.set('id', created.id);
    badDurationForm.set('durationMinutes', '-5');
    const badDurRes = await handleUpdateTodoFields(makeWebCtx(badDurationForm));
    expect(badDurRes).toBeInstanceOf(Response);
    expect(badDurRes instanceof Response ? badDurRes.status : -1).toBe(400);
  });
});
