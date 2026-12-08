import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { RouterContextProvider } from "react-router";
import { env } from "cloudflare:test";

let currentApiUser: { userId: string; email: string | null } | null = null;
vi.mock("../backend/services/auth-context.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../backend/services/auth-context.server")>();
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
} from "../backend/services/to-do-manager";
import { cloudflareContext } from "../backend/services/context.server";
import { action as todoByIdAction } from "../backend/api/v1/todos.$id";
import { action as todoCompletedAction } from "../backend/api/v1/todos.$id.completed";
import { action as todoStartAction } from "../backend/api/v1/todos.$id.start";
import { action as todoUndoRepeatAction } from "../backend/api/v1/todos.$id.undo-repeat";
import { loader as todosLoader, action as todosAction } from "../backend/api/v1/todos";
import { action as listsAction } from "../backend/api/v1/lists";
import { action as listByIdAction } from "../backend/api/v1/lists.$id";
import { action as listShareModeAction } from "../backend/api/v1/lists.$id.share-mode";
import { action as devicesAction } from "../backend/api/v1/devices";
import {
  approvePendingDelete,
  declinePendingDelete,
  requestOrPerformDelete,
} from "../backend/services/pending-deletes.server";
import type { ListActionContext } from "../web/app/features/list/actions/context";
import {
  handleUpdatePriority,
  handleUpdateText,
} from "../web/app/features/list/actions/task-fields.server";
import {
  handleCancelStartTask,
  handleSetCompleted,
  handleStartTask,
  handleUndoRepeatTask,
} from "../web/app/features/list/actions/tasks.server";
import {
  handleRenameList,
  handleUpdateListCategory,
  handleUpdateShareMode,
} from "../web/app/features/list/actions/lists.server";
import { X_SYNX_DEVICE_ID_HEADER } from "../shared";

function makeApiContext(userId: string) {
  currentApiUser = { userId, email: `${userId}@example.com` };
  const ctx = new RouterContextProvider();
  ctx.set(cloudflareContext, { env, ctx: { waitUntil: () => {} } as unknown as ExecutionContext });
  return { ctx, userId };
}

describe("Stage 1a: versions, revisions, field-level merge, and device_id", () => {
  let db: D1Database;
  let manager: TodoManager;
  const listId = "stage1a-list";
  const ownerId = "owner-1";
  const collabId = "collab-1";

  beforeEach(async () => {
    db = env.DB;
    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)"
      )
      .bind(listId, "Stage 1a List", ownerId, Date.now(), "public_edit")
      .run();
    manager = new TodoManager(db, listId);
  });

  afterEach(async () => {
    await db.exec("DELETE FROM device_tokens");
    await db.exec("DELETE FROM auth_sessions");
    await db.exec("DELETE FROM list_activity");
    await db.exec("DELETE FROM pending_delete_requests");
    await db.exec("DELETE FROM task_completions");
    await db.exec("DELETE FROM todos");
    await db.exec("DELETE FROM lists");
  });

  async function getListRevision(): Promise<number> {
    const row = await db
      .prepare("SELECT revision FROM lists WHERE id = ?")
      .bind(listId)
      .first<{ revision: number }>();
    return Number(row?.revision ?? 0);
  }

  it("initializes todos.version = 1 and lists.revision = 0", async () => {
    expect(await getListRevision()).toBe(0);
    const todo = await manager.create("Initial task");
    expect(todo.version).toBe(1);
    expect(await getListRevision()).toBe(1);
  });

  it("allows concurrent edits to different fields via baseFields without conflict", async () => {
    const created = await manager.create("Buy milk", "none");
    expect(created.version).toBe(1);
    const revAfterCreate = await getListRevision();

    // Device A edits text (base text = "Buy milk")
    const afterA = await manager.updateFields(
      created.id,
      { text: "Buy oat milk" },
      { baseFields: { text: "Buy milk" } }
    );
    expect(afterA.text).toBe("Buy oat milk");
    expect(afterA.version).toBe(2);
    expect(await getListRevision()).toBe(revAfterCreate + 1);

    // Device B (still on v1) edits priority (base priority = "none") -> no conflict!
    const afterB = await manager.updateFields(
      created.id,
      { priority: "high" },
      { baseFields: { priority: "none" } }
    );
    expect(afterB.text).toBe("Buy oat milk");
    expect(afterB.priority).toBe("high");
    expect(afterB.version).toBe(3);
    expect(await getListRevision()).toBe(revAfterCreate + 2);
  });

  it("throws VersionConflictError on conflicting edits to the same field without bumping revision", async () => {
    const created = await manager.create("Original text");
    await manager.updateFields(
      created.id,
      { text: "Device A text" },
      { baseFields: { text: "Original text" } }
    );
    const revBeforeConflict = await getListRevision();

    let caught: unknown;
    try {
      await manager.updateFields(
        created.id,
        { text: "Device B text" },
        { baseFields: { text: "Original text" } }
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(VersionConflictError);
    const conflict = caught as VersionConflictError;
    expect(conflict.code).toBe("version_conflict");
    expect(conflict.currentTodo.text).toBe("Device A text");
    expect(conflict.currentTodo.version).toBe(2);
    expect(conflict.conflictingFields).toEqual(["text"]);
    expect(await getListRevision()).toBe(revBeforeConflict);
  });

  it("treats convergent edits (server already equals new value) as non-conflicting", async () => {
    const created = await manager.create("Old");
    await manager.updateFields(created.id, { text: "Same target" });
    const converged = await manager.updateFields(
      created.id,
      { text: "Same target" },
      { baseFields: { text: "Old" } }
    );
    expect(converged.text).toBe("Same target");
    expect(converged.version).toBe(3);
  });

  it("throws TodoNotFoundError when updating a missing todo", async () => {
    await expect(
      manager.updateFields("missing-id", { text: "Nope" }, { baseFields: { text: "Old" } })
    ).rejects.toBeInstanceOf(TodoNotFoundError);
  });

  it("bumps lists.revision (not todos.version) on reorder and setCompletionDuration, and never on no-ops", async () => {
    const t1 = await manager.create("First");
    const t2 = await manager.create("Second");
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
    await manager.delete("does-not-exist");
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

  it("enforces canEditReminderText on PUT /api/v1/todos/:id even when reminderAt is co-submitted and preserves reminder owner/sent state", async () => {
    const reminderAt = Date.now() + 60_000;
    const created = await manager.create(
      "Owner reminder task",
      "none",
      reminderAt,
      undefined,
      "none",
      null,
      ownerId,
      ownerId
    );
    await manager.markReminderSent(created.id);
    const { ctx } = makeApiContext(collabId);

    // Collaborator tries to change text while co-submitting reminderAt -> 403
    const res403 = await todoByIdAction({
      request: new Request(`https://example.com/api/v1/todos/${created.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: "Hijacked text",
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
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: "Owner reminder task",
          priority: "high",
          reminderAt,
        }),
      }),
      params: { id: created.id },
      context: ctx,
    });
    expect(res200.status).toBe(200);
    const body = (await res200.json()) as {
      success: boolean;
      todo: {
        listId: string;
        priority: string;
        version: number;
        reminderUserId?: string;
        reminderSent?: boolean;
      };
    };
    expect(body.success).toBe(true);
    expect(body.todo.listId).toBe(listId);
    expect(body.todo.priority).toBe("high");
    expect(body.todo.version).toBe(2);
    expect(body.todo.reminderUserId).toBe(ownerId);
    expect(body.todo.reminderSent).toBe(true);

    // Subsequent text edit by collaborator is still forbidden because reminder_user_id remained ownerId
    const res403After = await todoByIdAction({
      request: new Request(`https://example.com/api/v1/todos/${created.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: "Still cannot hijack",
          reminderAt,
        }),
      }),
      params: { id: created.id },
      context: ctx,
    });
    expect(res403After.status).toBe(403);
  });

  it("enforces expectedVersion cleanly in setCompleted with subtasks and uncomplete atomicity", async () => {
    const parent = await manager.create("Parent task");
    const subComplete = await manager.create("Sub A", "none", undefined, parent.id);
    const subPromote = await manager.create("Sub B", "none", undefined, parent.id);

    // Advance parent version to 2
    await manager.updateFields(parent.id, { text: "Parent updated" });
    const revBeforeConflict = await getListRevision();

    // Stale expectedVersion with subtaskAction: "complete" -> 409 without mutating subtasks or inserting completions
    const { ctx } = makeApiContext(ownerId);
    const conflictRes = await todoCompletedAction({
      request: new Request(`https://example.com/api/v1/todos/${parent.id}/completed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          completed: true,
          subtaskAction: "complete",
          expectedVersion: 1,
        }),
      }),
      params: { id: parent.id },
      context: ctx,
    });
    expect(conflictRes.status).toBe(409);
    const conflictBody = (await conflictRes.json()) as {
      code: string;
      todo: { completed: boolean; version: number };
    };
    expect(conflictBody.code).toBe("version_conflict");
    expect(conflictBody.todo.completed).toBe(false);
    expect(conflictBody.todo.version).toBe(2);
    expect(await getListRevision()).toBe(revBeforeConflict);

    const todosAfterConflict = await manager.list();
    expect(todosAfterConflict.find((t) => t.id === subComplete.id)?.completed).toBe(false);
    expect(todosAfterConflict.find((t) => t.id === subPromote.id)?.parentId).toBe(parent.id);
    const completionRows = await db
      .prepare("SELECT id FROM task_completions WHERE list_id = ?")
      .bind(listId)
      .all();
    expect(completionRows.results).toHaveLength(0);

    // Matching expectedVersion completes parent + subtasks and returns incremented subtask versions
    const okRes = await todoCompletedAction({
      request: new Request(`https://example.com/api/v1/todos/${parent.id}/completed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          completed: true,
          subtaskAction: "complete",
          expectedVersion: 2,
        }),
      }),
      params: { id: parent.id },
      context: ctx,
    });
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as {
      todo: { completed: boolean; version: number };
      updatedSubtasks: Array<{ id: string; completed: boolean; version: number }>;
    };
    expect(okBody.todo.completed).toBe(true);
    expect(okBody.todo.version).toBe(3);
    expect(okBody.updatedSubtasks).toHaveLength(2);
    expect(okBody.updatedSubtasks.every((s) => s.completed && s.version === 2)).toBe(true);

    // Stale expectedVersion on uncomplete -> 409 without voiding completion
    const uncompleteConflict = await todoCompletedAction({
      request: new Request(`https://example.com/api/v1/todos/${parent.id}/completed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          completed: false,
          expectedVersion: 2,
        }),
      }),
      params: { id: parent.id },
      context: ctx,
    });
    expect(uncompleteConflict.status).toBe(409);
    const activeParentComp = await db
      .prepare("SELECT voided_at FROM task_completions WHERE todo_id = ?")
      .bind(parent.id)
      .first<{ voided_at: number | null }>();
    expect(activeParentComp?.voided_at).toBeNull();

    // Matching expectedVersion uncompletes and voids completion atomically
    const uncompleteOk = await todoCompletedAction({
      request: new Request(`https://example.com/api/v1/todos/${parent.id}/completed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          completed: false,
          expectedVersion: 3,
        }),
      }),
      params: { id: parent.id },
      context: ctx,
    });
    expect(uncompleteOk.status).toBe(200);
    const voidedParentComp = await db
      .prepare("SELECT voided_at FROM task_completions WHERE todo_id = ?")
      .bind(parent.id)
      .first<{ voided_at: number | null }>();
    expect(voidedParentComp?.voided_at).not.toBeNull();

    // Stale expectedVersion with subtaskAction: "promote" also rejects cleanly
    await manager.updateFields(parent.id, { priority: "medium" }); // version 4 -> 5
    const promoteConflict = await expect(
      manager.setCompleted(parent.id, true, {
        userId: ownerId,
        isOwner: true,
        subtaskAction: "promote",
        expectedVersion: 4,
      })
    ).rejects.toBeInstanceOf(VersionConflictError);
    void promoteConflict;
    const afterPromoteConflict = await manager.list();
    expect(afterPromoteConflict.find((t) => t.id === subPromote.id)?.parentId).toBe(parent.id);
  });

  it("enforces expectedVersion & expectedReminderAt on startTodo, cancelStartTodo, and undoRepeatCompletion", async () => {
    const reminderAt = Date.now() + 120_000;
    const created = await manager.create(
      "Timed repeat",
      "none",
      reminderAt,
      undefined,
      "daily",
      null,
      ownerId,
      ownerId
    );
    const { ctx } = makeApiContext(ownerId);

    // Cancelling when idle does not bump version or revision
    const revBeforeIdleCancel = await getListRevision();
    const idleRes = await todoStartAction({
      request: new Request(`https://example.com/api/v1/todos/${created.id}/start?expectedVersion=1`, {
        method: "DELETE",
      }),
      params: { id: created.id },
      context: ctx,
    });
    expect(idleRes.status).toBe(200);
    const idleBody = (await idleRes.json()) as { todo: { version: number } };
    expect(idleBody.todo.version).toBe(1);
    expect(await getListRevision()).toBe(revBeforeIdleCancel);

    // Start rejects wrong expectedReminderAt
    const startBadReminder = await todoStartAction({
      request: new Request(`https://example.com/api/v1/todos/${created.id}/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedVersion: 1,
          expectedReminderAt: reminderAt + 1000,
        }),
      }),
      params: { id: created.id },
      context: ctx,
    });
    expect(startBadReminder.status).toBe(409);
    const startBadReminderBody = (await startBadReminder.json()) as { conflictingFields?: string[] };
    expect(startBadReminderBody.conflictingFields).toEqual(["reminderAt"]);

    // Start rejects wrong expectedVersion
    const startBadVersion = await todoStartAction({
      request: new Request(`https://example.com/api/v1/todos/${created.id}/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedVersion: 99 }),
      }),
      params: { id: created.id },
      context: ctx,
    });
    expect(startBadVersion.status).toBe(409);

    // Start succeeds with matching expectedVersion and expectedReminderAt (v1 -> v2)
    const startOk = await todoStartAction({
      request: new Request(`https://example.com/api/v1/todos/${created.id}/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedVersion: 1,
          expectedReminderAt: reminderAt,
        }),
      }),
      params: { id: created.id },
      context: ctx,
    });
    expect(startOk.status).toBe(200);
    const startOkBody = (await startOk.json()) as { todo: { version: number; startedAt?: number } };
    expect(startOkBody.todo.version).toBe(2);
    expect(startOkBody.todo.startedAt).toBeTruthy();

    // DELETE /start with stale expectedVersion in query or body returns 409
    const cancelConflict = await todoStartAction({
      request: new Request(`https://example.com/api/v1/todos/${created.id}/start`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedVersion: 1 }),
      }),
      params: { id: created.id },
      context: ctx,
    });
    expect(cancelConflict.status).toBe(409);

    // DELETE /start with matching expectedVersion succeeds (v2 -> v3)
    const cancelOk = await todoStartAction({
      request: new Request(
        `https://example.com/api/v1/todos/${created.id}/start?expectedVersion=2&expectedReminderAt=${reminderAt}`,
        { method: "DELETE" }
      ),
      params: { id: created.id },
      context: ctx,
    });
    expect(cancelOk.status).toBe(200);
    const cancelOkBody = (await cancelOk.json()) as { todo: { version: number; startedAt?: number } };
    expect(cancelOkBody.todo.version).toBe(3);
    expect(cancelOkBody.todo.startedAt).toBeUndefined();

    // Complete recurring task (v3 -> v4) then test undoRepeatCompletion version conflict
    const completed = await manager.setCompleted(created.id, true, {
      userId: ownerId,
      isOwner: true,
      expectedVersion: 3,
    });
    expect(completed.rescheduled).toBe(true);
    expect(completed.todo.version).toBe(4);
    const completionId = completed.completion!.id;

    const undoConflict = await todoUndoRepeatAction({
      request: new Request(`https://example.com/api/v1/todos/${created.id}/undo-repeat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ completionId, expectedVersion: 3 }),
      }),
      params: { id: created.id },
      context: ctx,
    });
    expect(undoConflict.status).toBe(409);
    const stillUnvoided = await db
      .prepare("SELECT voided_at FROM task_completions WHERE id = ?")
      .bind(completionId)
      .first<{ voided_at: number | null }>();
    expect(stillUnvoided?.voided_at).toBeNull();

    const undoOk = await todoUndoRepeatAction({
      request: new Request(`https://example.com/api/v1/todos/${created.id}/undo-repeat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ completionId, expectedVersion: 4 }),
      }),
      params: { id: created.id },
      context: ctx,
    });
    expect(undoOk.status).toBe(200);
    const undoOkBody = (await undoOk.json()) as { undone: boolean; todo: { version: number; reminderAt?: number } };
    expect(undoOkBody.undone).toBe(true);
    expect(undoOkBody.todo.version).toBe(5);
    expect(undoOkBody.todo.reminderAt).toBe(reminderAt);
  });

  it("exposes list revisions on lists and todos APIs and bumps revisions accurately on pending deletes", async () => {
    const { ctx } = makeApiContext(ownerId);

    const createListRes = await listsAction({
      request: new Request("https://example.com/api/v1/lists", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "API List" }),
      }),
      params: {},
      context: ctx,
    });
    expect(createListRes.status).toBe(201);
    const createdListBody = (await createListRes.json()) as { list: { id: string; revision: number } };
    expect(createdListBody.list.revision).toBe(0);
    const newListId = createdListBody.list.id;

    // No-op rename/share-mode updates do not bump revision; actual changes do
    const noopRename = await listByIdAction({
      request: new Request(`https://example.com/api/v1/lists/${newListId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "API List" }),
      }),
      params: { id: newListId },
      context: ctx,
    });
    expect(((await noopRename.json()) as { list: { revision: number } }).list.revision).toBe(0);

    const renameRes = await listByIdAction({
      request: new Request(`https://example.com/api/v1/lists/${newListId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Renamed List" }),
      }),
      params: { id: newListId },
      context: ctx,
    });
    expect(((await renameRes.json()) as { list: { revision: number } }).list.revision).toBe(1);

    const shareRes = await listShareModeAction({
      request: new Request(`https://example.com/api/v1/lists/${newListId}/share-mode`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shareMode: "public_edit" }),
      }),
      params: { id: newListId },
      context: ctx,
    });
    expect(((await shareRes.json()) as { list: { revision: number } }).list.revision).toBe(2);

    const postTodoRes = await todosAction({
      request: new Request("https://example.com/api/v1/todos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listId: newListId, text: "First todo" }),
      }),
      params: {},
      context: ctx,
    });
    expect(postTodoRes.status).toBe(201);
    const postTodoBody = (await postTodoRes.json()) as { listRevision: number; todo: { id: string } };
    expect(postTodoBody.listRevision).toBe(3);

    const getTodosRes = await todosLoader({
      request: new Request(`https://example.com/api/v1/todos?listId=${newListId}`),
      params: {},
      context: ctx,
    });
    expect(((await getTodosRes.json()) as { listRevision: number }).listRevision).toBe(3);

    // Collaborator requests delete -> bumps revision (3 -> 4); owner declines -> bumps revision (4 -> 5)
    const req1 = await requestOrPerformDelete(db, {
      listId: newListId,
      userId: collabId,
      isOwner: false,
      canEdit: true,
      targetType: "task",
      targetId: postTodoBody.todo.id,
    });
    expect(req1.kind).toBe("requested");
    const revRowAfterReq = await db
      .prepare("SELECT revision FROM lists WHERE id = ?")
      .bind(newListId)
      .first<{ revision: number }>();
    expect(revRowAfterReq?.revision).toBe(4);

    if (req1.kind === "requested") {
      await declinePendingDelete(db, req1.requestId, ownerId);
    }
    const revRowAfterDecline = await db
      .prepare("SELECT revision FROM lists WHERE id = ?")
      .bind(newListId)
      .first<{ revision: number }>();
    expect(revRowAfterDecline?.revision).toBe(5);

    // Collaborator requests delete again (5 -> 6), target todo is deleted by owner directly (6 -> 7),
    // wait: request another todo so request stays pending, then delete the todo via SQL to simulate stale target,
    // and verify approvePendingDelete still bumps revision once (6 -> 7)
    const secondTodo = await new TodoManager(db, newListId).create("Stale target"); // rev 6
    const req2 = await requestOrPerformDelete(db, {
      listId: newListId,
      userId: collabId,
      isOwner: false,
      canEdit: true,
      targetType: "task",
      targetId: secondTodo.id,
    }); // rev 7
    await db.prepare("DELETE FROM todos WHERE id = ?").bind(secondTodo.id).run();
    if (req2.kind === "requested") {
      const approved = await approvePendingDelete(db, req2.requestId, ownerId);
      expect(approved.kind).toBe("approved");
    }
    const revRowAfterStaleApprove = await db
      .prepare("SELECT revision FROM lists WHERE id = ?")
      .bind(newListId)
      .first<{ revision: number }>();
    expect(revRowAfterStaleApprove?.revision).toBe(8);
  });

  it("validates concurrency inputs and surfaces 409/revision updates in web action handlers", async () => {
    const todo = await manager.create("Web task", "none");
    await manager.updateFields(todo.id, { priority: "low" }); // v1 -> v2

    const makeWebCtx = (formData: FormData): ListActionContext => ({
      request: new Request("https://example.com/"),
      db,
      env,
      userId: ownerId,
      email: `${ownerId}@example.com`,
      isLoggedIn: true,
      activeListId: listId,
      formData,
      intent: "",
      hasOwnership: true,
      isCollaborative: false,
      activeShareMode: "public_edit",
      listOwnerId: ownerId,
      todoManager: manager,
      scheduleActivityLog: () => {},
      waitUntil: () => {},
    });

    // Invalid expectedReminderAt -> 400 on start
    const badStartForm = new FormData();
    badStartForm.set("id", todo.id);
    badStartForm.set("expectedReminderAt", "not-a-number");
    const badStartRes = (await handleStartTask(makeWebCtx(badStartForm))) as Response;
    expect(badStartRes.status).toBe(400);

    // Invalid baseFields -> 400
    const badBaseForm = new FormData();
    badBaseForm.set("id", todo.id);
    badBaseForm.set("priority", "high");
    badBaseForm.set("baseFields", "{bad-json");
    const badBaseRes = (await handleUpdatePriority(makeWebCtx(badBaseForm))) as Response;
    expect(badBaseRes.status).toBe(400);

    // Conflicting baseFields -> 409
    const conflictForm = new FormData();
    conflictForm.set("id", todo.id);
    conflictForm.set("priority", "high");
    conflictForm.set("baseFields", JSON.stringify({ priority: "none" }));
    const conflictRes = (await handleUpdatePriority(makeWebCtx(conflictForm))) as Response;
    expect(conflictRes.status).toBe(409);
    const conflictPayload = (await conflictRes.json()) as {
      code: string;
      conflictingFields?: string[];
      todo: { priority: string; version: number };
    };
    expect(conflictPayload.code).toBe("version_conflict");
    expect(conflictPayload.conflictingFields).toEqual(["priority"]);
    expect(conflictPayload.todo.priority).toBe("low");
    expect(conflictPayload.todo.version).toBe(2);

    // Non-conflicting baseFields on text -> succeeds (v2 -> v3)
    const textForm = new FormData();
    textForm.set("id", todo.id);
    textForm.set("text", "Web task edited");
    textForm.set("baseFields", JSON.stringify({ text: "Web task" }));
    const textResult = (await handleUpdateText(makeWebCtx(textForm))) as {
      success: boolean;
      todo: { text: string; version: number };
    };
    expect(textResult.success).toBe(true);
    expect(textResult.todo.text).toBe("Web task edited");
    expect(textResult.todo.version).toBe(3);

    // Start, cancelStart, setCompleted, and undoRepeat propagate 409 cleanly
    const staleStartForm = new FormData();
    staleStartForm.set("id", todo.id);
    staleStartForm.set("expectedVersion", "2");
    expect(((await handleStartTask(makeWebCtx(staleStartForm))) as Response).status).toBe(409);

    const staleCancelForm = new FormData();
    staleCancelForm.set("id", todo.id);
    staleCancelForm.set("expectedVersion", "2");
    expect(((await handleCancelStartTask(makeWebCtx(staleCancelForm))) as Response).status).toBe(409);

    const staleCompleteForm = new FormData();
    staleCompleteForm.set("id", todo.id);
    staleCompleteForm.set("completed", "true");
    staleCompleteForm.set("expectedVersion", "2");
    expect(((await handleSetCompleted(makeWebCtx(staleCompleteForm))) as Response).status).toBe(409);

    // Set up repeat undo conflict
    await manager.updateFields(todo.id, { recurrence: "daily" }); // v3 -> v4
    await manager.setCompleted(todo.id, true, { userId: ownerId, isOwner: true }); // v4 -> v5
    const staleUndoForm = new FormData();
    staleUndoForm.set("id", todo.id);
    staleUndoForm.set("expectedVersion", "4");
    expect(((await handleUndoRepeatTask(makeWebCtx(staleUndoForm))) as Response).status).toBe(409);

    // Web list rename / category / share mode bump revision only when changed
    const revBeforeListUpdates = await getListRevision();
    const renameForm = new FormData();
    renameForm.set("listId", listId);
    renameForm.set("newName", "Stage 1a List"); // same name -> no bump
    await handleRenameList(makeWebCtx(renameForm));
    expect(await getListRevision()).toBe(revBeforeListUpdates);

    renameForm.set("newName", "Stage 1a Updated");
    await handleRenameList(makeWebCtx(renameForm));
    expect(await getListRevision()).toBe(revBeforeListUpdates + 1);

    const catForm = new FormData();
    catForm.set("listId", listId);
    catForm.set("category", "Work");
    await handleUpdateListCategory(makeWebCtx(catForm));
    expect(await getListRevision()).toBe(revBeforeListUpdates + 2);

    const shareForm = new FormData();
    shareForm.set("listId", listId);
    shareForm.set("shareMode", "public_read");
    await handleUpdateShareMode(makeWebCtx(shareForm));
    expect(await getListRevision()).toBe(revBeforeListUpdates + 3);
  });

  it("persists device_id on POST /api/v1/devices from body or X-sYnX-Device-Id header", async () => {
    const { ctx } = makeApiContext(ownerId);

    const res = await devicesAction({
      request: new Request("https://example.com/api/v1/devices", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [X_SYNX_DEVICE_ID_HEADER]: "device-abc-123",
        },
        body: JSON.stringify({
          token: "fcm-token-1",
          platform: "android",
        }),
      }),
      params: {},
      context: ctx,
    });
    expect(res.status).toBe(201);

    const row = await db
      .prepare("SELECT device_id FROM device_tokens WHERE user_id = ? AND token = ?")
      .bind(ownerId, "fcm-token-1")
      .first<{ device_id: string | null }>();
    expect(row?.device_id).toBe("device-abc-123");
  });
});
