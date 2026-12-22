import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { env } from "cloudflare:test";
import {
  getDueReminderRecipients,
  suppressDueRemindersForArchivedRecipients,
} from "../backend/services/due-reminders.server";
import { recordSharedListAccess } from "../backend/services/shared-lists.server";

describe("shared-list reminder fan-out & archive suppression (#484)", () => {
  let db: D1Database;
  const now = 1_700_000_000_000;
  const ownerId = "owner-1";
  const collabA = "collab-a";
  const collabB = "collab-b";

  beforeEach(async () => {
    db = env.DB;
  });

  afterEach(async () => {
    await db.exec("DELETE FROM list_archives");
    await db.exec("DELETE FROM shared_list_access");
    await db.exec("DELETE FROM todos");
    await db.exec("DELETE FROM lists");
    await db.exec("DELETE FROM user_settings");
  });

  async function seedUser(userId: string, email: string) {
    await db
      .prepare(
        "INSERT INTO user_settings (user_id, email, email_enabled, sms_enabled) VALUES (?, ?, 1, 0)"
      )
      .bind(userId, email)
      .run();
  }

  async function seedList(id: string, owner: string, shareMode: string, name = "Shared List") {
    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)"
      )
      .bind(id, name, owner, now - 10_000, shareMode)
      .run();
  }

  async function seedDueTodo(
    id: string,
    listId: string,
    reminderUserId: string | null = null,
    reminderAt = now - 1000
  ) {
    await db
      .prepare(
        `INSERT INTO todos (id, list_id, text, completed, created_at, reminder_at, reminder_sent, reminder_user_id)
         VALUES (?, ?, ?, 0, ?, ?, 0, ?)`
      )
      .bind(id, listId, `Task ${id}`, now - 5000, reminderAt, reminderUserId)
      .run();
  }

  it("fans out public_edit reminders to owner and collaborators with deduplication", async () => {
    await seedUser(ownerId, "owner@example.com");
    await seedUser(collabA, "a@example.com");
    await seedUser(collabB, "b@example.com");

    await seedList("list-edit", ownerId, "public_edit");
    await recordSharedListAccess(db, collabA, "list-edit", false);
    await recordSharedListAccess(db, collabB, "list-edit", false);
    // Even if an owner row somehow exists in shared_list_access, UNION deduplicates it.
    await db
      .prepare(
        "INSERT INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)"
      )
      .bind(ownerId, "list-edit", now - 1000)
      .run();

    // Reminder created by owner (or legacy null reminder_user_id)
    await seedDueTodo("todo-owner", "list-edit", null);
    // Reminder created by collaborator A
    await seedDueTodo("todo-collab", "list-edit", collabA);

    const rows = await getDueReminderRecipients(db, now);
    const recipientsForOwnerTodo = rows
      .filter((r) => r.id === "todo-owner")
      .map((r) => r.userId)
      .sort();
    const recipientsForCollabTodo = rows
      .filter((r) => r.id === "todo-collab")
      .map((r) => r.userId)
      .sort();

    expect(recipientsForOwnerTodo).toEqual([collabA, collabB, ownerId]);
    expect(recipientsForCollabTodo).toEqual([collabA, collabB, ownerId]);
  });

  it("does not fan out reminders to collaborators on public_read or private lists", async () => {
    await seedUser(ownerId, "owner@example.com");
    await seedUser(collabA, "a@example.com");

    await seedList("list-read", ownerId, "public_read");
    await seedList("list-priv", ownerId, "private");
    await recordSharedListAccess(db, collabA, "list-read", false);
    await recordSharedListAccess(db, collabA, "list-priv", false);

    await seedDueTodo("todo-read", "list-read", ownerId);
    await seedDueTodo("todo-priv", "list-priv", ownerId);

    const rows = await getDueReminderRecipients(db, now);
    expect(rows.filter((r) => r.id === "todo-read").map((r) => r.userId)).toEqual([ownerId]);
    expect(rows.filter((r) => r.id === "todo-priv").map((r) => r.userId)).toEqual([ownerId]);
  });

  it("suppresses only the archiving user and only marks reminder_sent when zero eligible recipients remain", async () => {
    await seedUser(ownerId, "owner@example.com");
    await seedUser(collabA, "a@example.com");

    await seedList("list-arch", ownerId, "public_edit");
    await recordSharedListAccess(db, collabA, "list-arch", false);

    await seedDueTodo("todo-arch", "list-arch", ownerId);

    // Owner archives the list: collaborator A is still unarchived
    await db
      .prepare("INSERT INTO list_archives (user_id, list_id, archived_at) VALUES (?, ?, ?)")
      .bind(ownerId, "list-arch", now - 2000)
      .run();

    const suppressedAfterOwner = await suppressDueRemindersForArchivedRecipients(db, now);
    expect(suppressedAfterOwner).toBe(0);

    const rowsAfterOwnerArchive = await getDueReminderRecipients(db, now);
    expect(rowsAfterOwnerArchive.map((r) => r.userId)).toEqual([collabA]);

    // Now collaborator A also archives the list: zero eligible recipients remain
    await db
      .prepare("INSERT INTO list_archives (user_id, list_id, archived_at) VALUES (?, ?, ?)")
      .bind(collabA, "list-arch", now - 2000)
      .run();

    const suppressedAfterAll = await suppressDueRemindersForArchivedRecipients(db, now);
    expect(suppressedAfterAll).toBe(1);

    const todoRow = await db
      .prepare("SELECT reminder_sent FROM todos WHERE id = ?")
      .bind("todo-arch")
      .first<{ reminder_sent: number }>();
    expect(todoRow?.reminder_sent).toBe(1);
    expect(await getDueReminderRecipients(db, now)).toEqual([]);
  });
});
