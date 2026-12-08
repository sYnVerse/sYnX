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
import { action as devicesAction } from "../backend/api/v1/devices";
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

  it("enforces canEditReminderText on PUT /api/v1/todos/:id even when reminderAt is co-submitted", async () => {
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

    // Collaborator resends unchanged text with updated priority -> 200 camelCase Todo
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
    const body = (await res200.json()) as { success: boolean; todo: { listId: string; priority: string; version: number } };
    expect(body.success).toBe(true);
    expect(body.todo.listId).toBe(listId);
    expect(body.todo.priority).toBe("high");
    expect(body.todo.version).toBe(2);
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
