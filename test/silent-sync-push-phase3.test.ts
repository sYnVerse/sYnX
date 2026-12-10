import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env as workerEnv } from "cloudflare:test";
import { RouterContextProvider } from "react-router";
import {
  SILENT_SYNC_HIGH_THROTTLE_MS,
  SILENT_SYNC_NORMAL_THROTTLE_MS,
  SILENT_SYNC_PUSH_TYPE,
  X_SYNX_DEVICE_ID_HEADER,
  buildSilentSyncCollapseKey,
  extractNotificationTapTarget,
  extractSilentSyncPushData,
  shouldCancelScheduledReminderOnSync,
  shouldDismissPresentedReminderOnSync,
  shouldSuppressNotificationForSilentSync,
} from "../shared";
import { handleApiRequest } from "../backend/api/router";
import { cloudflareContext } from "../backend/services/context.server";
import * as authContextServer from "../backend/services/auth-context.server";
import { dispatchSilentSyncPush } from "../backend/services/sync-push.server";
import { TodoManager } from "../backend/services/to-do-manager";

async function makeTempServiceAccountJson(): Promise<string> {
  const keyPair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"]
  )) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey));
  let binary = "";
  for (let i = 0; i < pkcs8.byteLength; i++) {
    binary += String.fromCharCode(pkcs8[i]);
  }
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(binary)}\n-----END PRIVATE KEY-----`;
  return JSON.stringify({
    project_id: "synx-test",
    client_email: "fcm@synx-test.iam.gserviceaccount.com",
    private_key: pem,
  });
}

interface SentFcmMessage {
  token: string;
  notification?: unknown;
  apns?: unknown;
  data?: Record<string, string>;
  android?: {
    priority?: string;
    collapse_key?: string;
  };
}

function mockFcmFetch(sentMessages: SentFcmMessage[]) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const target = new URL(typeof url === "string" ? url : url.toString());
    if (target.hostname === "oauth2.googleapis.com") {
      return new Response(JSON.stringify({ access_token: "ya29.stage3-test" }), { status: 200 });
    }
    if (target.hostname === "fcm.googleapis.com") {
      const body = JSON.parse(String(init?.body)) as { message: SentFcmMessage };
      sentMessages.push(body.message);
      return new Response(JSON.stringify({ name: "projects/synx-test/messages/1" }), { status: 200 });
    }
    throw new Error(`Unexpected fetch URL in Stage 3 test: ${target.toString()}`);
  });
}

describe("Stage 3: Two-tier silent FCM push, ListSyncDO throttling, and policy helpers", () => {
  let db: D1Database;
  const baseEnv = workerEnv as unknown as Env;
  const ownerId = "user-stage3-owner";
  const collabId = "user-stage3-collab";
  const listA = "list-stage3-a";
  const listB = "list-stage3-b";

  beforeEach(async () => {
    vi.restoreAllMocks();
    db = baseEnv.DB;
    const now = Date.now();
    await db.batch([
      db
        .prepare(
          "INSERT OR REPLACE INTO lists (id, name, owner_id, share_mode, created_at, revision) VALUES (?, ?, ?, 'public_edit', ?, 10)"
        )
        .bind(listA, "Stage 3 List A", ownerId, now),
      db
        .prepare(
          "INSERT OR REPLACE INTO lists (id, name, owner_id, share_mode, created_at, revision) VALUES (?, ?, ?, 'private', ?, 3)"
        )
        .bind(listB, "Stage 3 List B", ownerId, now),
      db
        .prepare(
          "INSERT OR REPLACE INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)"
        )
        .bind(collabId, listA, now),
    ]);
  });

  afterEach(async () => {
    await db.batch([
      db.prepare("DELETE FROM device_tokens WHERE user_id IN (?, ?)").bind(ownerId, collabId),
      db.prepare("DELETE FROM shared_list_access WHERE list_id IN (?, ?)").bind(listA, listB),
      db.prepare("DELETE FROM task_completions WHERE list_id IN (?, ?)").bind(listA, listB),
      db.prepare("DELETE FROM todos WHERE list_id IN (?, ?)").bind(listA, listB),
      db.prepare("DELETE FROM lists WHERE id IN (?, ?)").bind(listA, listB),
    ]);
    vi.restoreAllMocks();
  });

  describe("Stage 3A: Backend sync-push.server.ts and ListSyncDO throttling", () => {
    it("skips the acting device, includes device_id IS NULL and other Android devices, and excludes iOS", async () => {
      const saJson = await makeTempServiceAccountJson();
      const now = Date.now();
      await db.batch([
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id) VALUES (?, ?, ?, 'android', ?, ?)"
          )
          .bind("dt-actor", ownerId, "tok-actor-android", now, "device-actor-1"),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id) VALUES (?, ?, ?, 'android', ?, ?)"
          )
          .bind("dt-tablet", ownerId, "tok-tablet-android", now, "device-tablet-2"),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id) VALUES (?, ?, ?, 'android', ?, NULL)"
          )
          .bind("dt-legacy-null", ownerId, "tok-null-android", now),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id) VALUES (?, ?, ?, 'ios', ?, ?)"
          )
          .bind("dt-ios", ownerId, "tok-ios-device", now, "device-ios-3"),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id) VALUES (?, ?, ?, 'android', ?, ?)"
          )
          .bind("dt-collab", collabId, "tok-collab-android", now, "device-collab-4"),
      ]);

      const sent: SentFcmMessage[] = [];
      mockFcmFetch(sent);

      const res = await dispatchSilentSyncPush(
        {
          DB: db,
          LIST_SYNC_DO: baseEnv.LIST_SYNC_DO,
          FIREBASE_SERVICE_ACCOUNT_JSON: saJson,
        },
        {
          listId: listA,
          revision: 11,
          recipientUserIds: [ownerId, collabId],
          actorDeviceId: "device-actor-1",
          urgency: "high",
          now: 1_000_000,
        }
      );

      expect(res.dispatchedCount).toBe(3);
      expect(sent.map((m) => m.token).sort()).toEqual([
        "tok-collab-android",
        "tok-null-android",
        "tok-tablet-android",
      ]);
      for (const msg of sent) {
        expect(msg.notification).toBeUndefined();
        expect(msg.apns).toBeUndefined();
        expect(msg.data).toEqual({
          type: SILENT_SYNC_PUSH_TYPE,
          listId: listA,
          revision: "11",
          accountUserId: msg.token === "tok-collab-android" ? collabId : ownerId,
        });
        expect(msg.data?.title).toBeUndefined();
        expect(msg.data?.message).toBeUndefined();
        expect(msg.android).toEqual({
          priority: "high",
          collapse_key: buildSilentSyncCollapseKey(listA),
        });
        expect(msg.android?.collapse_key).toBe(`sync_${listA}`);
      }
    });

    it("enforces two-tier per-(user, list) throttle in ListSyncDO (15s high, 60s normal, high bypasses normal)", async () => {
      const saJson = await makeTempServiceAccountJson();
      const now = Date.now();
      await db.batch([
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id) VALUES (?, ?, ?, 'android', ?, ?)"
          )
          .bind("dt-o2", ownerId, "tok-o2", now, "dev-o2"),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id) VALUES (?, ?, ?, 'android', ?, ?)"
          )
          .bind("dt-c2", collabId, "tok-c2", now, "dev-c2"),
      ]);

      const sent: SentFcmMessage[] = [];
      mockFcmFetch(sent);
      const syncEnv = {
        DB: db,
        LIST_SYNC_DO: baseEnv.LIST_SYNC_DO,
        FIREBASE_SERVICE_ACCOUNT_JSON: saJson,
      };
      const t0 = 5_000_000;

      // 1. Normal push on listA at t0 -> allowed for ownerId
      const r1 = await dispatchSilentSyncPush(syncEnv, {
        listId: listA,
        revision: 1,
        recipientUserIds: [ownerId],
        urgency: "normal",
        now: t0,
      });
      expect(r1.dispatchedCount).toBe(1);
      expect(sent.at(-1)?.android?.priority).toBe("normal");

      // 2. Normal push on listA at t0 + 30s -> throttled (60s window)
      const r2 = await dispatchSilentSyncPush(syncEnv, {
        listId: listA,
        revision: 2,
        recipientUserIds: [ownerId],
        urgency: "normal",
        now: t0 + 30_000,
      });
      expect(r2.dispatchedCount).toBe(0);

      // 3. Normal push for a DIFFERENT user (collabId) on listA at t0 + 30s -> NOT throttled
      const rCollab = await dispatchSilentSyncPush(syncEnv, {
        listId: listA,
        revision: 2,
        recipientUserIds: [collabId],
        urgency: "normal",
        now: t0 + 30_000,
      });
      expect(rCollab.dispatchedCount).toBe(1);

      // 4. Normal push for ownerId on a DIFFERENT list (listB) at t0 + 30s -> NOT throttled
      const rListB = await dispatchSilentSyncPush(syncEnv, {
        listId: listB,
        revision: 4,
        recipientUserIds: [ownerId],
        urgency: "normal",
        now: t0 + 30_000,
      });
      expect(rListB.dispatchedCount).toBe(1);

      // 5. High (reminder) push on listA for ownerId at t0 + 31s -> NOT blocked by earlier normal push
      const rHigh1 = await dispatchSilentSyncPush(syncEnv, {
        listId: listA,
        revision: 3,
        recipientUserIds: [ownerId],
        urgency: "high",
        now: t0 + 31_000,
      });
      expect(rHigh1.dispatchedCount).toBe(1);
      expect(sent.at(-1)?.android?.priority).toBe("high");

      // 6. High push on listA for ownerId at t0 + 31s + 5s -> throttled (15s window)
      const rHighThrottled = await dispatchSilentSyncPush(syncEnv, {
        listId: listA,
        revision: 4,
        recipientUserIds: [ownerId],
        urgency: "high",
        now: t0 + 31_000 + 5_000,
      });
      expect(rHighThrottled.dispatchedCount).toBe(0);

      // 7. High push on listA for ownerId at t0 + 31s + 15s -> allowed
      const rHigh2 = await dispatchSilentSyncPush(syncEnv, {
        listId: listA,
        revision: 5,
        recipientUserIds: [ownerId],
        urgency: "high",
        now: t0 + 31_000 + SILENT_SYNC_HIGH_THROTTLE_MS,
      });
      expect(rHigh2.dispatchedCount).toBe(1);

      // 8. Normal push on listA for ownerId at t0 + 31s + 15s + 10s (< 60s since last high) -> throttled
      const rNormalAfterHigh = await dispatchSilentSyncPush(syncEnv, {
        listId: listA,
        revision: 6,
        recipientUserIds: [ownerId],
        urgency: "normal",
        now: t0 + 31_000 + SILENT_SYNC_HIGH_THROTTLE_MS + 10_000,
      });
      expect(rNormalAfterHigh.dispatchedCount).toBe(0);

      // 9. Normal push >= 60s after last high -> allowed
      const rNormalRecovered = await dispatchSilentSyncPush(syncEnv, {
        listId: listA,
        revision: 7,
        recipientUserIds: [ownerId],
        urgency: "normal",
        now: t0 + 31_000 + SILENT_SYNC_HIGH_THROTTLE_MS + SILENT_SYNC_NORMAL_THROTTLE_MS,
      });
      expect(rNormalRecovered.dispatchedCount).toBe(1);
    });

    it("wires /api/v1 mutations through waitUntil to send high push for reminders and normal for reorder, skipping actor device", async () => {
      const saJson = await makeTempServiceAccountJson();
      const now = Date.now();
      await db.batch([
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id) VALUES (?, ?, ?, 'android', ?, ?)"
          )
          .bind("dt-act", ownerId, "tok-act", now, "dev-act"),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id) VALUES (?, ?, ?, 'android', ?, ?)"
          )
          .bind("dt-other", ownerId, "tok-other", now, "dev-other"),
      ]);

      const manager = new TodoManager(db, listB);
      const reminderTask = await manager.create(
        "Pay rent",
        "high",
        now + 60_000,
        undefined,
        "none",
        null,
        ownerId,
        ownerId
      );
      const plainTask = await manager.create(
        "Plain task",
        "none",
        undefined,
        undefined,
        "none",
        null,
        ownerId,
        ownerId
      );

      vi.spyOn(authContextServer, "getRequestApiAuth").mockResolvedValue({
        userId: ownerId,
        email: "owner@example.com",
        token: "tok-test-owner",
      });

      const sent: SentFcmMessage[] = [];
      mockFcmFetch(sent);

      const waitUntilCalls: Promise<unknown>[] = [];
      const provider = new RouterContextProvider();
      provider.set(cloudflareContext, {
        env: {
          DB: db,
          LIST_SYNC_DO: baseEnv.LIST_SYNC_DO,
          FIREBASE_SERVICE_ACCOUNT_JSON: saJson,
        } as unknown as Env,
        ctx: {
          waitUntil: (p: Promise<unknown>) => {
            waitUntilCalls.push(p);
          },
          passThroughOnException: vi.fn(),
        } as unknown as ExecutionContext,
      });

      // Reorder (non-reminder mutation) on listB -> Android normal priority
      const reorderReq = new Request("https://synx.test/api/v1/todos/reorder", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [X_SYNX_DEVICE_ID_HEADER]: "dev-act",
        },
        body: JSON.stringify({
          listId: listB,
          orderedIds: [plainTask.id, reminderTask.id],
        }),
      });
      const reorderRes = await handleApiRequest(reorderReq, provider);
      expect(reorderRes?.status).toBe(200);
      await Promise.all(waitUntilCalls.splice(0));

      expect(sent).toHaveLength(1);
      expect(sent[0].token).toBe("tok-other");
      expect(sent[0].android?.priority).toBe("normal");
      expect(sent[0].android?.collapse_key).toBe(`sync_${listB}`);

      // Complete reminder task on listB from dev-act -> high priority (not blocked by prior normal)
      const completeReq = new Request(`https://synx.test/api/v1/todos/${reminderTask.id}/completed`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [X_SYNX_DEVICE_ID_HEADER]: "dev-act",
        },
        body: JSON.stringify({ completed: true }),
      });
      const completeRes = await handleApiRequest(completeReq, provider);
      expect(completeRes?.status).toBe(200);
      await Promise.all(waitUntilCalls.splice(0));

      expect(sent).toHaveLength(2);
      expect(sent[1].token).toBe("tok-other");
      expect(sent[1].android?.priority).toBe("high");
      expect(sent[1].data?.type).toBe("sync_list");
      expect(sent[1].data?.listId).toBe(listB);
      expect(sent[1].data?.accountUserId).toBe(ownerId);
    });
  });

  describe("Stage 3B shared policy: banner suppression, snooze survival, 404/403 purge, active-account scoping", () => {
    it("identifies sync_list payloads for foreground banner suppression and ignores tap navigation", () => {
      const fcmNotification = {
        request: {
          identifier: "fcm-1",
          content: {
            data: {
              type: "sync_list",
              listId: listA,
              revision: "42",
              accountUserId: ownerId,
            },
          },
        },
      };
      expect(shouldSuppressNotificationForSilentSync(fcmNotification)).toBe(true);
      expect(
        shouldSuppressNotificationForSilentSync({
          request: {
            identifier: "fcm-2",
            content: {
              dataString: JSON.stringify({
                type: "sync_list",
                listId: listA,
                revision: "42",
                accountUserId: ownerId,
              }),
            },
          },
        })
      ).toBe(true);
      expect(
        extractSilentSyncPushData({
          data: { type: "sync_list", listId: listA, revision: "9", accountUserId: ownerId },
        })
      ).toEqual({
        type: "sync_list",
        listId: listA,
        revision: 9,
        accountUserId: ownerId,
      });

      // Normal reminder notifications must NOT be suppressed
      expect(
        shouldSuppressNotificationForSilentSync({
          request: {
            identifier: "reminder_t1",
            content: { title: "List", body: "Call Mom", data: { todoId: "t1", listId: listA } },
          },
        })
      ).toBe(false);

      expect(
        extractNotificationTapTarget({
          actionIdentifier: "default",
          notification: fcmNotification,
        })
      ).toBeNull();
    });

    it("preserves #110 local snoozes on repeating tasks and cancels stale snoozes or 404/403 lists", () => {
      const dueTime = 1_700_000_000_000;
      const snoozedTime = dueTime + 10 * 60_000;
      const nextOccurrence = dueTime + 24 * 60 * 60_000;

      const repeatingUncompleted = new Map([
        ["t-repeat", { completed: false, reminderAt: dueTime, recurrence: "daily" }],
        ["t-repeat-advanced", { completed: false, reminderAt: nextOccurrence, recurrence: "daily" }],
        ["t-done", { completed: true, reminderAt: dueTime, recurrence: "none" }],
      ]);

      // Repeating task NOT completed elsewhere: keep #110 local snooze!
      expect(
        shouldCancelScheduledReminderOnSync(
          {
            todoId: "t-repeat",
            listId: listA,
            accountUserId: ownerId,
            expectedReminderAt: dueTime,
            triggerTimestampMs: snoozedTime,
          },
          { listId: listA, accountUserId: ownerId, listRemoved: false, todoById: repeatingUncompleted }
        )
      ).toBe(false);

      // Repeating task completed on another device (reminderAt moved): cancel stale local snooze!
      expect(
        shouldCancelScheduledReminderOnSync(
          {
            todoId: "t-repeat-advanced",
            listId: listA,
            accountUserId: ownerId,
            expectedReminderAt: dueTime,
            triggerTimestampMs: snoozedTime,
          },
          { listId: listA, accountUserId: ownerId, listRemoved: false, todoById: repeatingUncompleted }
        )
      ).toBe(true);

      // Completed or deleted task: cancel scheduled reminder and dismiss presented banner!
      expect(
        shouldCancelScheduledReminderOnSync(
          { todoId: "t-done", listId: listA, expectedReminderAt: dueTime },
          { listId: listA, listRemoved: false, todoById: repeatingUncompleted }
        )
      ).toBe(true);
      expect(
        shouldDismissPresentedReminderOnSync(
          { todoId: "t-done", listId: listA, expectedReminderAt: dueTime },
          { listId: listA, listRemoved: false, todoById: repeatingUncompleted }
        )
      ).toBe(true);

      // 404 / 403 listRemoved = true purges all notifications for the list, without touching other accounts or lists
      expect(
        shouldCancelScheduledReminderOnSync(
          { todoId: "t-repeat", listId: listA, accountUserId: ownerId, expectedReminderAt: dueTime },
          { listId: listA, accountUserId: ownerId, listRemoved: true, todoById: new Map() }
        )
      ).toBe(true);
      expect(
        shouldDismissPresentedReminderOnSync(
          { todoId: "t-repeat", listId: listA, accountUserId: collabId, expectedReminderAt: dueTime },
          { listId: listA, accountUserId: ownerId, listRemoved: true, todoById: new Map() }
        )
      ).toBe(false);
    });
  });
});
