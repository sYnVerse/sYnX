import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExecutionContext, env as workerEnv } from 'cloudflare:test';
import { RouterContextProvider } from 'react-router';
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
} from '../shared';
import { handleApiRequest } from '../backend/api/router';
import { cloudflareContext } from '../backend/services/context.server';
import * as authContextServer from '../backend/services/auth-context.server';
import {
  buildDueReminderFcmPayload,
  getDueReminderRecipients,
} from '../backend/services/due-reminders.server';
import { sendFCMPushNotification } from '../backend/services/fcm.server';
import { broadcastListDeleted } from '../backend/services/list-sync-broadcast.server';
import {
  dispatchSilentSyncPush,
  supportsSilentSyncAppVersion,
} from '../backend/services/sync-push.server';
import { TodoManager } from '../backend/services/to-do-manager';
import { action as webListAction } from '../web/app/features/list/action.server';

async function makeTempServiceAccountJson(): Promise<string> {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));
  let binary = '';
  for (let i = 0; i < pkcs8.byteLength; i++) {
    binary += String.fromCharCode(pkcs8[i]);
  }
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(binary)}\n-----END PRIVATE KEY-----`;
  return JSON.stringify({
    project_id: 'synx-test',
    client_email: 'fcm@synx-test.iam.gserviceaccount.com',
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

function toUrlStr(url: RequestInfo | URL): string {
  return typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
}

function parseBodyRecord(body: BodyInit | null | undefined): Record<string, unknown> {
  const parsed: unknown = JSON.parse(typeof body === 'string' ? body : '{}');
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? Object.fromEntries(Object.entries(parsed))
    : {};
}

function isSentFcmMessage(value: unknown): value is SentFcmMessage {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    'token' in value &&
    typeof value.token === 'string'
  );
}

function extractFcmMessage(body: BodyInit | null | undefined): SentFcmMessage {
  const parsed = parseBodyRecord(body);
  if (isSentFcmMessage(parsed.message)) {
    return parsed.message;
  }
  throw new Error('Expected FCM message object');
}

function mockFcmFetch(sentMessages: SentFcmMessage[]) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const target = new URL(toUrlStr(url));
    if (target.hostname === 'oauth2.googleapis.com') {
      return new Response(JSON.stringify({ access_token: 'ya29.stage3-test' }), { status: 200 });
    }
    if (target.hostname === 'fcm.googleapis.com') {
      sentMessages.push(extractFcmMessage(init?.body));
      return new Response(JSON.stringify({ name: 'projects/synx-test/messages/1' }), {
        status: 200,
      });
    }
    throw new Error(`Unexpected fetch URL in Stage 3 test: ${target.toString()}`);
  });
}

describe('Stage 3: Two-tier silent FCM push, ListSyncDO throttling, and policy helpers', () => {
  let db: D1Database;
  let saJson: string;
  const baseEnv = workerEnv;
  const ownerId = 'user-stage3-owner';
  const collabId = 'user-stage3-collab';
  const listA = 'list-stage3-a';
  const listB = 'list-stage3-b';

  beforeAll(async () => {
    saJson = await makeTempServiceAccountJson();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    db = baseEnv.DB;
    const now = Date.now();
    await db.batch([
      db
        .prepare(
          "INSERT OR REPLACE INTO lists (id, name, owner_id, share_mode, created_at, revision) VALUES (?, ?, ?, 'public_edit', ?, 10)",
        )
        .bind(listA, 'Stage 3 List A', ownerId, now),
      db
        .prepare(
          "INSERT OR REPLACE INTO lists (id, name, owner_id, share_mode, created_at, revision) VALUES (?, ?, ?, 'private', ?, 3)",
        )
        .bind(listB, 'Stage 3 List B', ownerId, now),
      db
        .prepare(
          'INSERT OR REPLACE INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)',
        )
        .bind(collabId, listA, now),
    ]);
  });

  afterEach(async () => {
    await db.batch([
      db.prepare('DELETE FROM device_tokens WHERE user_id IN (?, ?)').bind(ownerId, collabId),
      db.prepare('DELETE FROM shared_list_access WHERE list_id IN (?, ?)').bind(listA, listB),
      db.prepare('DELETE FROM task_completions WHERE list_id IN (?, ?)').bind(listA, listB),
      db.prepare('DELETE FROM todos WHERE list_id IN (?, ?)').bind(listA, listB),
      db.prepare('DELETE FROM lists WHERE id IN (?, ?)').bind(listA, listB),
    ]);
    vi.restoreAllMocks();
  });

  describe('Stage 3A: Backend sync-push.server.ts and ListSyncDO throttling', () => {
    it('skips the acting device, includes device_id IS NULL and other Android devices, and excludes iOS', async () => {
      const now = Date.now();
      await db.batch([
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
          )
          .bind('dt-actor', ownerId, 'tok-actor-android', now, 'device-actor-1'),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
          )
          .bind('dt-tablet', ownerId, 'tok-tablet-android', now, 'device-tablet-2'),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, NULL, '5.0.0')",
          )
          .bind('dt-legacy-null', ownerId, 'tok-null-android', now),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'ios', ?, ?, '5.0.0')",
          )
          .bind('dt-ios', ownerId, 'tok-ios-device', now, 'device-ios-3'),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
          )
          .bind('dt-collab', collabId, 'tok-collab-android', now, 'device-collab-4'),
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
          actorDeviceId: 'device-actor-1',
          urgency: 'high',
          now: 1_000_000,
        },
      );

      expect(res.dispatchedCount).toBe(3);
      expect(sent.map((m) => m.token).sort()).toEqual([
        'tok-collab-android',
        'tok-null-android',
        'tok-tablet-android',
      ]);
      for (const msg of sent) {
        expect(msg.notification).toBeUndefined();
        expect(msg.apns).toBeUndefined();
        expect(msg.data).toEqual({
          type: SILENT_SYNC_PUSH_TYPE,
          listId: listA,
          revision: '11',
          accountUserId: msg.token === 'tok-collab-android' ? collabId : ownerId,
        });
        expect(msg.data?.title).toBeUndefined();
        expect(msg.data?.message).toBeUndefined();
        expect(msg.android).toEqual({
          priority: 'high',
          collapse_key: buildSilentSyncCollapseKey(listA),
        });
        expect(msg.android?.collapse_key).toBe(`sync_${listA}`);
      }
    });

    it('skips Android tokens with missing or < 5.0.0 app_version without consuming throttle', async () => {
      expect(supportsSilentSyncAppVersion(null)).toBe(false);
      expect(supportsSilentSyncAppVersion(undefined)).toBe(false);
      expect(supportsSilentSyncAppVersion('')).toBe(false);
      expect(supportsSilentSyncAppVersion('invalid')).toBe(false);
      expect(supportsSilentSyncAppVersion('4.9.9')).toBe(false);
      expect(supportsSilentSyncAppVersion('4.12.0')).toBe(false);
      expect(supportsSilentSyncAppVersion('5.0.0')).toBe(true);
      expect(supportsSilentSyncAppVersion('v5.0.1')).toBe(true);

      const now = Date.now();
      await db.batch([
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, NULL)",
          )
          .bind('dt-ver-null', ownerId, 'tok-ver-null', now, 'dev-ver-null'),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '')",
          )
          .bind('dt-ver-empty', ownerId, 'tok-ver-empty', now, 'dev-ver-empty'),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '4.9.9')",
          )
          .bind('dt-ver-old', ownerId, 'tok-ver-old', now, 'dev-ver-old'),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
          )
          .bind('dt-ver-500', ownerId, 'tok-ver-500', now, 'dev-ver-500'),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.2.0')",
          )
          .bind('dt-ver-520', ownerId, 'tok-ver-520', now, 'dev-ver-520'),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '4.8.1')",
          )
          .bind('dt-collab-old', collabId, 'tok-collab-old', now, 'dev-collab-old'),
      ]);

      const sent: SentFcmMessage[] = [];
      mockFcmFetch(sent);
      const syncEnv = {
        DB: db,
        LIST_SYNC_DO: baseEnv.LIST_SYNC_DO,
        FIREBASE_SERVICE_ACCOUNT_JSON: saJson,
      };

      const res = await dispatchSilentSyncPush(syncEnv, {
        listId: 'list-app-version-gate',
        revision: 3,
        recipientUserIds: [ownerId, collabId],
        urgency: 'high',
        now: 7_000_000,
      });

      expect(res.dispatchedCount).toBe(2);
      expect(res.allowedUserIds).toEqual([ownerId]);
      expect(sent.map((m) => m.token).sort()).toEqual(['tok-ver-500', 'tok-ver-520']);

      // If collabId later registers a 5.0.0 device, the skipped 4.8.1 call must not have throttled them
      await db
        .prepare(
          "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
        )
        .bind('dt-collab-500', collabId, 'tok-collab-500', now, 'dev-collab-500')
        .run();

      const resCollabUpgraded = await dispatchSilentSyncPush(syncEnv, {
        listId: 'list-app-version-gate',
        revision: 4,
        recipientUserIds: [collabId],
        urgency: 'high',
        now: 7_001_000,
      });
      expect(resCollabUpgraded.dispatchedCount).toBe(1);
      expect(sent.at(-1)?.token).toBe('tok-collab-500');
    });

    it('enforces two-tier per-(user, list) throttle in ListSyncDO (15s high, 60s normal, high bypasses normal)', async () => {
      const now = Date.now();
      await db.batch([
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
          )
          .bind('dt-o2', ownerId, 'tok-o2', now, 'dev-o2'),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
          )
          .bind('dt-c2', collabId, 'tok-c2', now, 'dev-c2'),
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
        urgency: 'normal',
        now: t0,
      });
      expect(r1.dispatchedCount).toBe(1);
      expect(sent.at(-1)?.android?.priority).toBe('normal');

      // 2. Normal push on listA at t0 + 30s -> throttled (60s window)
      const r2 = await dispatchSilentSyncPush(syncEnv, {
        listId: listA,
        revision: 2,
        recipientUserIds: [ownerId],
        urgency: 'normal',
        now: t0 + 30_000,
      });
      expect(r2.dispatchedCount).toBe(0);

      // 3. Normal push for a DIFFERENT user (collabId) on listA at t0 + 30s -> NOT throttled
      const rCollab = await dispatchSilentSyncPush(syncEnv, {
        listId: listA,
        revision: 2,
        recipientUserIds: [collabId],
        urgency: 'normal',
        now: t0 + 30_000,
      });
      expect(rCollab.dispatchedCount).toBe(1);

      // 4. Normal push for ownerId on a DIFFERENT list (listB) at t0 + 30s -> NOT throttled
      const rListB = await dispatchSilentSyncPush(syncEnv, {
        listId: listB,
        revision: 4,
        recipientUserIds: [ownerId],
        urgency: 'normal',
        now: t0 + 30_000,
      });
      expect(rListB.dispatchedCount).toBe(1);

      // 5. High (reminder) push on listA for ownerId at t0 + 31s -> NOT blocked by earlier normal push
      const rHigh1 = await dispatchSilentSyncPush(syncEnv, {
        listId: listA,
        revision: 3,
        recipientUserIds: [ownerId],
        urgency: 'high',
        now: t0 + 31_000,
      });
      expect(rHigh1.dispatchedCount).toBe(1);
      expect(sent.at(-1)?.android?.priority).toBe('high');

      // 6. High push on listA for ownerId at t0 + 31s + 5s -> throttled (15s window)
      const rHighThrottled = await dispatchSilentSyncPush(syncEnv, {
        listId: listA,
        revision: 4,
        recipientUserIds: [ownerId],
        urgency: 'high',
        now: t0 + 31_000 + 5_000,
      });
      expect(rHighThrottled.dispatchedCount).toBe(0);

      // 7. High push on listA for ownerId at t0 + 31s + 15s -> allowed
      const rHigh2 = await dispatchSilentSyncPush(syncEnv, {
        listId: listA,
        revision: 5,
        recipientUserIds: [ownerId],
        urgency: 'high',
        now: t0 + 31_000 + SILENT_SYNC_HIGH_THROTTLE_MS,
      });
      expect(rHigh2.dispatchedCount).toBe(1);

      // 8. Normal push on listA for ownerId at t0 + 31s + 15s + 10s (< 60s since last high) -> throttled
      const rNormalAfterHigh = await dispatchSilentSyncPush(syncEnv, {
        listId: listA,
        revision: 6,
        recipientUserIds: [ownerId],
        urgency: 'normal',
        now: t0 + 31_000 + SILENT_SYNC_HIGH_THROTTLE_MS + 10_000,
      });
      expect(rNormalAfterHigh.dispatchedCount).toBe(0);

      // 9. Normal push >= 60s after last high -> allowed
      const rNormalRecovered = await dispatchSilentSyncPush(syncEnv, {
        listId: listA,
        revision: 7,
        recipientUserIds: [ownerId],
        urgency: 'normal',
        now: t0 + 31_000 + SILENT_SYNC_HIGH_THROTTLE_MS + SILENT_SYNC_NORMAL_THROTTLE_MS,
      });
      expect(rNormalRecovered.dispatchedCount).toBe(1);
    });

    it('wires /api/v1 mutations through waitUntil to send high push for reminders and normal for reorder, skipping actor device', async () => {
      const now = Date.now();
      await db.batch([
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
          )
          .bind('dt-act', ownerId, 'tok-act', now, 'dev-act'),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
          )
          .bind('dt-other', ownerId, 'tok-other', now, 'dev-other'),
      ]);

      const manager = new TodoManager(db, listB);
      const reminderTask = await manager.create(
        'Pay rent',
        'high',
        now + 60_000,
        undefined,
        'none',
        null,
        ownerId,
        ownerId,
      );
      const plainTask = await manager.create(
        'Plain task',
        'none',
        undefined,
        undefined,
        'none',
        null,
        ownerId,
        ownerId,
      );

      vi.spyOn(authContextServer, 'getRequestApiAuth').mockResolvedValue({
        userId: ownerId,
        email: 'owner@example.com',
        token: 'tok-test-owner',
      });

      const sent: SentFcmMessage[] = [];
      mockFcmFetch(sent);

      const waitUntilCalls: Promise<unknown>[] = [];
      const provider = new RouterContextProvider();
      provider.set(cloudflareContext, {
        env: {
          ...baseEnv,
          DB: db,
          LIST_SYNC_DO: baseEnv.LIST_SYNC_DO,
          FIREBASE_SERVICE_ACCOUNT_JSON: saJson,
        },
        ctx: Object.assign(createExecutionContext(), {
          waitUntil: (p: Promise<unknown>) => {
            waitUntilCalls.push(p);
          },
        }),
      });

      // Reorder (non-reminder mutation) on listB -> Android normal priority
      const reorderReq = new Request('https://synx.test/api/v1/todos/reorder', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [X_SYNX_DEVICE_ID_HEADER]: 'dev-act',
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
      expect(sent[0].token).toBe('tok-other');
      expect(sent[0].android?.priority).toBe('normal');
      expect(sent[0].android?.collapse_key).toBe(`sync_${listB}`);

      // Complete reminder task on listB from dev-act -> high priority (not blocked by prior normal)
      const completeReq = new Request(
        `https://synx.test/api/v1/todos/${reminderTask.id}/completed`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            [X_SYNX_DEVICE_ID_HEADER]: 'dev-act',
          },
          body: JSON.stringify({ completed: true }),
        },
      );
      const completeRes = await handleApiRequest(completeReq, provider);
      expect(completeRes?.status).toBe(200);
      await Promise.all(waitUntilCalls.splice(0));

      expect(sent).toHaveLength(2);
      expect(sent[1].token).toBe('tok-other');
      expect(sent[1].android?.priority).toBe('high');
      expect(sent[1].data?.type).toBe('sync_list');
      expect(sent[1].data?.listId).toBe(listB);
      expect(sent[1].data?.accountUserId).toBe(ownerId);
    });

    it('removes UNREGISTERED Android device tokens during silent FCM dispatch while keeping valid ones', async () => {
      const now = Date.now();
      await db.batch([
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
          )
          .bind('dt-dead', ownerId, 'tok-dead', now, 'dev-dead'),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
          )
          .bind('dt-alive', ownerId, 'tok-alive', now, 'dev-alive'),
      ]);

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
        const target = new URL(toUrlStr(url));
        if (target.hostname === 'oauth2.googleapis.com') {
          return new Response(JSON.stringify({ access_token: 'ya29.stage3-test' }), {
            status: 200,
          });
        }
        if (target.hostname === 'fcm.googleapis.com') {
          const msg = extractFcmMessage(init?.body);
          if (msg.token === 'tok-dead') {
            return new Response(
              JSON.stringify({
                error: {
                  code: 404,
                  status: 'NOT_FOUND',
                  details: [{ errorCode: 'UNREGISTERED' }],
                },
              }),
              { status: 404 },
            );
          }
          return new Response(JSON.stringify({ name: 'projects/synx-test/messages/ok' }), {
            status: 200,
          });
        }
        throw new Error(`Unexpected fetch URL: ${target.toString()}`);
      });

      const res = await dispatchSilentSyncPush(
        { DB: db, LIST_SYNC_DO: baseEnv.LIST_SYNC_DO, FIREBASE_SERVICE_ACCOUNT_JSON: saJson },
        {
          listId: 'list-stage3-unreg',
          revision: 9,
          recipientUserIds: [ownerId],
          urgency: 'high',
          now: 9_000_000,
        },
      );

      expect(res.dispatchedCount).toBe(1);
      const remaining = await db
        .prepare('SELECT token FROM device_tokens WHERE user_id = ?')
        .bind(ownerId)
        .all<{ token: string }>();
      expect(remaining.results?.map((r) => r.token)).toEqual(['tok-alive']);
    });

    it('includes reminderAt in due-reminder cron FCM payload for headless snooze expectedReminderAt', async () => {
      const now = Date.now();
      const dueAt = now - 5_000;
      await db
        .prepare(
          "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
        )
        .bind('dt-cron', ownerId, 'tok-cron', now, 'dev-cron')
        .run();

      const manager = new TodoManager(db, listB);
      const task = await manager.create(
        'Repeat cron check',
        'medium',
        dueAt,
        undefined,
        'daily',
        null,
        ownerId,
        ownerId,
      );

      const dueRows = await getDueReminderRecipients(db, now);
      const match = dueRows.find((r) => r.id === task.id);
      expect(match).toBeDefined();
      expect(match?.reminderAt).toBe(dueAt);

      const sentPayloads: any[] = [];
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
        const target = new URL(toUrlStr(url));
        if (target.hostname === 'oauth2.googleapis.com') {
          return new Response(JSON.stringify({ access_token: 'ya29.cron' }), { status: 200 });
        }
        if (target.hostname === 'fcm.googleapis.com') {
          sentPayloads.push(parseBodyRecord(init?.body));
          return new Response(JSON.stringify({ name: 'msg/cron' }), { status: 200 });
        }
        throw new Error(`Unexpected fetch URL: ${target.toString()}`);
      });

      const ok = await sendFCMPushNotification(
        'tok-cron',
        buildDueReminderFcmPayload(match!, match!.listName || 'Reminder'),
        { FIREBASE_SERVICE_ACCOUNT_JSON: saJson, DB: db },
      );
      expect(ok).toBe(true);
      expect(sentPayloads).toHaveLength(1);
      expect(sentPayloads[0].message.data).toMatchObject({
        todoId: task.id,
        listId: listB,
        accountUserId: ownerId,
        reminderAt: String(dueAt),
        recurrence: 'daily',
      });
    });

    it('covers all remaining wired /api/v1/* routes and web actions for push priority and acting-device exclusion', async () => {
      const now = Date.now();
      const createdLists: string[] = [];

      await db.batch([
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
          )
          .bind('dt-routes-act', ownerId, 'tok-routes-act', now, 'dev-routes-act'),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
          )
          .bind('dt-routes-other', ownerId, 'tok-routes-other', now, 'dev-routes-other'),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
          )
          .bind('dt-routes-collab', collabId, 'tok-routes-collab', now, 'dev-routes-collab'),
      ]);

      const sent: SentFcmMessage[] = [];
      mockFcmFetch(sent);

      const waitUntilCalls: Promise<unknown>[] = [];
      const makeCtx = () => {
        const provider = new RouterContextProvider();
        provider.set(cloudflareContext, {
          env: {
            ...baseEnv,
            DB: db,
            LIST_SYNC_DO: baseEnv.LIST_SYNC_DO,
            FIREBASE_SERVICE_ACCOUNT_JSON: saJson,
          },
          ctx: Object.assign(createExecutionContext(), {
            waitUntil: (p: Promise<unknown>) => {
              waitUntilCalls.push(p);
            },
          }),
        });
        return provider;
      };

      const createIsolatedList = async (
        id: string,
        shareMode: 'private' | 'public_edit' = 'private',
      ) => {
        createdLists.push(id);
        await db
          .prepare(
            'INSERT OR REPLACE INTO lists (id, name, owner_id, share_mode, created_at, revision) VALUES (?, ?, ?, ?, ?, 1)',
          )
          .bind(id, `List ${id}`, ownerId, shareMode, now)
          .run();
        if (shareMode !== 'private') {
          await db
            .prepare(
              'INSERT OR REPLACE INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)',
            )
            .bind(collabId, id, now)
            .run();
        }
        return id;
      };

      try {
        vi.spyOn(authContextServer, 'getRequestApiAuth').mockResolvedValue({
          userId: ownerId,
          email: 'owner@example.com',
          token: 'tok-owner',
        });

        // 1. POST /api/v1/todos: with reminder -> high; without reminder -> normal
        const lCreateHigh = await createIsolatedList('l-s3-create-high');
        const resCreateHigh = await handleApiRequest(
          new Request('https://synx.test/api/v1/todos', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              [X_SYNX_DEVICE_ID_HEADER]: 'dev-routes-act',
            },
            body: JSON.stringify({
              listId: lCreateHigh,
              text: 'Remind me',
              reminderAt: now + 60_000,
            }),
          }),
          makeCtx(),
        );
        expect(resCreateHigh?.status).toBe(201);
        await Promise.all(waitUntilCalls.splice(0));
        expect(sent.at(-1)?.android?.priority).toBe('high');
        expect(sent.at(-1)?.token).toBe('tok-routes-other');

        const lCreateNorm = await createIsolatedList('l-s3-create-norm');
        const resCreateNorm = await handleApiRequest(
          new Request('https://synx.test/api/v1/todos', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              [X_SYNX_DEVICE_ID_HEADER]: 'dev-routes-act',
            },
            body: JSON.stringify({ listId: lCreateNorm, text: 'Plain note' }),
          }),
          makeCtx(),
        );
        expect(resCreateNorm?.status).toBe(201);
        await Promise.all(waitUntilCalls.splice(0));
        expect(sent.at(-1)?.android?.priority).toBe('normal');

        // 2. PUT /api/v1/todos/:id (reminder change -> high; text-only -> normal) & POST /start (none)
        const lEdit = await createIsolatedList('l-s3-edit');
        const mEdit = new TodoManager(db, lEdit);
        const editTodo = await mEdit.create(
          'Editable',
          'none',
          undefined,
          undefined,
          'none',
          null,
          ownerId,
          ownerId,
        );
        const resEditText = await handleApiRequest(
          new Request(`https://synx.test/api/v1/todos/${editTodo.id}`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              [X_SYNX_DEVICE_ID_HEADER]: 'dev-routes-act',
            },
            body: JSON.stringify({ text: 'Editable renamed' }),
          }),
          makeCtx(),
        );
        expect(resEditText?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(sent.at(-1)?.android?.priority).toBe('normal');

        const countBeforeStart = sent.length;
        const resStart = await handleApiRequest(
          new Request(`https://synx.test/api/v1/todos/${editTodo.id}/start`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              [X_SYNX_DEVICE_ID_HEADER]: 'dev-routes-act',
            },
            body: JSON.stringify({}),
          }),
          makeCtx(),
        );
        expect(resStart?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(sent).toHaveLength(countBeforeStart); // task_started skips silent FCM push

        const resEditRem = await handleApiRequest(
          new Request(`https://synx.test/api/v1/todos/${editTodo.id}`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              [X_SYNX_DEVICE_ID_HEADER]: 'dev-routes-act',
            },
            body: JSON.stringify({ reminderAt: now + 120_000 }),
          }),
          makeCtx(),
        );
        expect(resEditRem?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(sent.at(-1)?.android?.priority).toBe('high');

        // 3. POST /api/v1/todos/:id/toggle & DELETE /api/v1/todos/:id on reminder-bearing task -> high
        const lToggle = await createIsolatedList('l-s3-toggle');
        const mToggle = new TodoManager(db, lToggle);
        const remToggleTodo = await mToggle.create(
          'Toggle rem',
          'none',
          now + 60_000,
          undefined,
          'none',
          null,
          ownerId,
          ownerId,
        );
        const resToggle = await handleApiRequest(
          new Request(`https://synx.test/api/v1/todos/${remToggleTodo.id}/toggle`, {
            method: 'POST',
            headers: { [X_SYNX_DEVICE_ID_HEADER]: 'dev-routes-act' },
          }),
          makeCtx(),
        );
        expect(resToggle?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(sent.at(-1)?.android?.priority).toBe('high');

        const lDel = await createIsolatedList('l-s3-del-todo');
        const mDel = new TodoManager(db, lDel);
        const remDelTodo = await mDel.create(
          'Delete rem',
          'none',
          now + 60_000,
          undefined,
          'none',
          null,
          ownerId,
          ownerId,
        );
        const resDelTodo = await handleApiRequest(
          new Request(`https://synx.test/api/v1/todos/${remDelTodo.id}`, {
            method: 'DELETE',
            headers: { [X_SYNX_DEVICE_ID_HEADER]: 'dev-routes-act' },
          }),
          makeCtx(),
        );
        expect(resDelTodo?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(sent.at(-1)?.android?.priority).toBe('high');

        // 4. POST /api/v1/todos/:id/undo-repeat -> high
        const lUndo = await createIsolatedList('l-s3-undo');
        const mUndo = new TodoManager(db, lUndo);
        const repeatTodo = await mUndo.create(
          'Repeat',
          'none',
          now + 60_000,
          undefined,
          'daily',
          null,
          ownerId,
          ownerId,
        );
        await mUndo.setCompleted(repeatTodo.id, true, {
          userId: ownerId,
          isOwner: true,
          source: 'app',
        });
        const sentBeforeUndo = sent.length;
        const resUndo = await handleApiRequest(
          new Request(`https://synx.test/api/v1/todos/${repeatTodo.id}/undo-repeat`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              [X_SYNX_DEVICE_ID_HEADER]: 'dev-routes-act',
            },
            body: JSON.stringify({}),
          }),
          makeCtx(),
        );
        expect(resUndo?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(sent.length).toBe(sentBeforeUndo + 1);
        expect(sent.at(-1)?.android?.priority).toBe('high');

        // 5. POST /api/v1/todos/clear-completed -> normal
        const lClear = await createIsolatedList('l-s3-clear');
        const mClear = new TodoManager(db, lClear);
        const doneTodo = await mClear.create(
          'Done',
          'none',
          undefined,
          undefined,
          'none',
          null,
          ownerId,
          ownerId,
        );
        await mClear.setCompleted(doneTodo.id, true, {
          userId: ownerId,
          isOwner: true,
          source: 'app',
        });
        const resClear = await handleApiRequest(
          new Request(`https://synx.test/api/v1/todos/clear-completed?listId=${lClear}`, {
            method: 'POST',
            headers: { [X_SYNX_DEVICE_ID_HEADER]: 'dev-routes-act' },
          }),
          makeCtx(),
        );
        expect(resClear?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(sent.at(-1)?.android?.priority).toBe('normal');

        // 6. PUT /api/v1/lists/:id (normal) & PUT /api/v1/lists/:id/share-mode -> private (high to collaborators) & DELETE /api/v1/lists/:id (high)
        const lMeta = await createIsolatedList('l-s3-meta', 'public_edit');
        const sentBeforeRename = sent.length;
        const resRename = await handleApiRequest(
          new Request(`https://synx.test/api/v1/lists/${lMeta}`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              [X_SYNX_DEVICE_ID_HEADER]: 'dev-routes-act',
            },
            body: JSON.stringify({ name: 'Renamed List' }),
          }),
          makeCtx(),
        );
        expect(resRename?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        const renameBatch = sent.slice(sentBeforeRename);
        expect(renameBatch.map((m) => m.token).sort()).toEqual([
          'tok-routes-collab',
          'tok-routes-other',
        ]);
        expect(renameBatch.every((m) => m.android?.priority === 'normal')).toBe(true);

        const lPrivate = await createIsolatedList('l-s3-private', 'public_edit');
        const sentBeforePriv = sent.length;
        const resPriv = await handleApiRequest(
          new Request(`https://synx.test/api/v1/lists/${lPrivate}/share-mode`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              [X_SYNX_DEVICE_ID_HEADER]: 'dev-routes-act',
            },
            body: JSON.stringify({ shareMode: 'private' }),
          }),
          makeCtx(),
        );
        expect(resPriv?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        const privBatch = sent.slice(sentBeforePriv);
        expect(privBatch.map((m) => m.token).sort()).toEqual([
          'tok-routes-collab',
          'tok-routes-other',
        ]);
        expect(privBatch.every((m) => m.android?.priority === 'high')).toBe(true);

        const lDelList = await createIsolatedList('l-s3-del-list', 'public_edit');
        const sentBeforeDelList = sent.length;
        const resDelList = await handleApiRequest(
          new Request(`https://synx.test/api/v1/lists/${lDelList}`, {
            method: 'DELETE',
            headers: { [X_SYNX_DEVICE_ID_HEADER]: 'dev-routes-act' },
          }),
          makeCtx(),
        );
        expect(resDelList?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        const delListBatch = sent.slice(sentBeforeDelList);
        expect(delListBatch.map((m) => m.token).sort()).toEqual([
          'tok-routes-collab',
          'tok-routes-other',
        ]);
        expect(
          delListBatch.every((m) => m.android?.priority === 'high' && m.data?.revision === '0'),
        ).toBe(true);

        // 7. POST /api/v1/delete-requests/:id (decline -> normal; approve list -> high)
        const lDelReq = await createIsolatedList('l-s3-del-req', 'public_edit');
        const mDelReq = new TodoManager(db, lDelReq);
        const reqTask = await mDelReq.create(
          'Collab delete',
          'none',
          undefined,
          undefined,
          'none',
          null,
          ownerId,
          ownerId,
        );
        vi.spyOn(authContextServer, 'getRequestApiAuth').mockResolvedValueOnce({
          userId: collabId,
          email: 'collab@example.com',
          token: 'tok-collab',
        });
        const resRequestTaskDel = await handleApiRequest(
          new Request(`https://synx.test/api/v1/todos/${reqTask.id}`, {
            method: 'DELETE',
            headers: { [X_SYNX_DEVICE_ID_HEADER]: 'dev-routes-collab' },
          }),
          makeCtx(),
        );
        const reqTaskBody = await resRequestTaskDel!.json<{ requestId: string }>();
        await Promise.all(waitUntilCalls.splice(0));

        const sentBeforeDecline = sent.length;
        const resDecline = await handleApiRequest(
          new Request(`https://synx.test/api/v1/delete-requests/${reqTaskBody.requestId}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              [X_SYNX_DEVICE_ID_HEADER]: 'dev-routes-act',
            },
            body: JSON.stringify({ decision: 'decline' }),
          }),
          makeCtx(),
        );
        expect(resDecline?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(sent.slice(sentBeforeDecline).every((m) => m.android?.priority === 'normal')).toBe(
          true,
        );

        // Approve list deletion request -> high
        const lDelReqList = await createIsolatedList('l-s3-del-req-list', 'public_edit');
        vi.spyOn(authContextServer, 'getRequestApiAuth').mockResolvedValueOnce({
          userId: collabId,
          email: 'collab@example.com',
          token: 'tok-collab',
        });
        const resReqList = await handleApiRequest(
          new Request(`https://synx.test/api/v1/lists/${lDelReqList}`, {
            method: 'DELETE',
            headers: { [X_SYNX_DEVICE_ID_HEADER]: 'dev-routes-collab' },
          }),
          makeCtx(),
        );
        const reqListBody = await resReqList!.json<{ requestId: string }>();
        await Promise.all(waitUntilCalls.splice(0));

        const sentBeforeApprove = sent.length;
        const resApproveList = await handleApiRequest(
          new Request(`https://synx.test/api/v1/delete-requests/${reqListBody.requestId}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              [X_SYNX_DEVICE_ID_HEADER]: 'dev-routes-act',
            },
            body: JSON.stringify({ decision: 'approve' }),
          }),
          makeCtx(),
        );
        expect(resApproveList?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(sent.slice(sentBeforeApprove).some((m) => m.android?.priority === 'high')).toBe(
          true,
        );

        // 8. Web action dispatcher: updateReminder -> high; updateTodo (priority only) -> normal
        const lWeb = await createIsolatedList('l-s3-web');
        const mWeb = new TodoManager(db, lWeb);
        const webTodo = await mWeb.create(
          'Web task',
          'none',
          undefined,
          undefined,
          'none',
          null,
          ownerId,
          ownerId,
        );
        vi.spyOn(authContextServer, 'getRequestWebAuth').mockResolvedValue({
          userId: ownerId,
          email: 'owner@example.com',
          isLoggedIn: true,
          guestId: null,
          isNewGuest: false,
          accessToken: 'tok-web-owner',
        });

        const prioForm = new FormData();
        prioForm.set('intent', 'updateTodo');
        prioForm.set('id', webTodo.id);
        prioForm.set('priority', 'high');
        const sentBeforeWebPrio = sent.length;
        await webListAction({
          request: new Request(`https://synx.test/${lWeb}`, { method: 'POST', body: prioForm }),
          params: { id: lWeb },
          context: makeCtx(),
          url: new URL('https://synx.test/list-1'),
          pattern: '/:id',
        });
        await Promise.all(waitUntilCalls.splice(0));
        expect(sent.slice(sentBeforeWebPrio).every((m) => m.android?.priority === 'normal')).toBe(
          true,
        );

        const remForm = new FormData();
        remForm.set('intent', 'updateReminder');
        remForm.set('id', webTodo.id);
        remForm.set('reminderAt', String(now + 180_000));
        const sentBeforeWebRem = sent.length;
        await webListAction({
          request: new Request(`https://synx.test/${lWeb}`, { method: 'POST', body: remForm }),
          params: { id: lWeb },
          context: makeCtx(),
          url: new URL('https://synx.test/list-1'),
          pattern: '/:id',
        });
        await Promise.all(waitUntilCalls.splice(0));
        expect(sent.slice(sentBeforeWebRem).some((m) => m.android?.priority === 'high')).toBe(true);

        // 9. PUT /api/v1/todos/:id text edit on reminder-bearing task sends high urgency
        const lRemText = await createIsolatedList('l-s3-rem-text');
        const mRemText = new TodoManager(db, lRemText);
        const remTextTodo = await mRemText.create(
          'Call clinic',
          'none',
          now + 300_000,
          undefined,
          'none',
          null,
          ownerId,
          ownerId,
        );
        const sentBeforeRemText = sent.length;
        const resRemText = await handleApiRequest(
          new Request(`https://synx.test/api/v1/todos/${remTextTodo.id}`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              [X_SYNX_DEVICE_ID_HEADER]: 'dev-routes-act',
            },
            body: JSON.stringify({ text: 'Call clinic tomorrow' }),
          }),
          makeCtx(),
        );
        expect(resRemText?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(sent.slice(sentBeforeRemText).at(-1)?.android?.priority).toBe('high');

        // 10. Archive / Unarchive (API + Web) dispatch normal silent push ONLY to acting user's other devices
        const lArchApi = await createIsolatedList('l-s3-arch-api', 'public_edit');
        const sentBeforeArch = sent.length;
        const resArch = await handleApiRequest(
          new Request(`https://synx.test/api/v1/lists/${lArchApi}/archive`, {
            method: 'POST',
            headers: { [X_SYNX_DEVICE_ID_HEADER]: 'dev-routes-act' },
          }),
          makeCtx(),
        );
        expect(resArch?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        const archBatch = sent.slice(sentBeforeArch);
        expect(archBatch.map((m) => m.token)).toEqual(['tok-routes-other']);
        expect(archBatch[0]?.android?.priority).toBe('normal');

        const sentBeforeUnarchWeb = sent.length;
        const unarchForm = new FormData();
        unarchForm.set('intent', 'unarchiveList');
        unarchForm.set('listId', lArchApi);
        await webListAction({
          request: new Request(`https://synx.test/${lArchApi}`, {
            method: 'POST',
            headers: { [X_SYNX_DEVICE_ID_HEADER]: 'dev-routes-act' },
            body: unarchForm,
          }),
          params: { id: lArchApi },
          context: makeCtx(),
          url: new URL('https://synx.test/list-1'),
          pattern: '/:id',
        });
        await Promise.all(waitUntilCalls.splice(0));
        const unarchBatch = sent.slice(sentBeforeUnarchWeb);
        // Within 60s normal throttle for same (owner, list), or if different list would send normal
        expect(unarchBatch.every((m) => m.token === 'tok-routes-other')).toBe(true);

        const lArchWeb = await createIsolatedList('l-s3-arch-web', 'public_edit');
        const archForm = new FormData();
        archForm.set('intent', 'archiveList');
        archForm.set('listId', lArchWeb);
        const sentBeforeArchWeb = sent.length;
        await webListAction({
          request: new Request(`https://synx.test/${lArchWeb}`, { method: 'POST', body: archForm }),
          params: { id: lArchWeb },
          context: makeCtx(),
          url: new URL('https://synx.test/list-1'),
          pattern: '/:id',
        });
        await Promise.all(waitUntilCalls.splice(0));
        const archWebBatch = sent.slice(sentBeforeArchWeb);
        expect(archWebBatch.every((m) => m.data?.accountUserId === ownerId)).toBe(true);
        expect(archWebBatch.every((m) => m.android?.priority === 'normal')).toBe(true);
      } finally {
        for (const id of createdLists) {
          await db.batch([
            db.prepare('DELETE FROM list_archives WHERE list_id = ?').bind(id),
            db.prepare('DELETE FROM pending_delete_requests WHERE list_id = ?').bind(id),
            db.prepare('DELETE FROM list_activity WHERE list_id = ?').bind(id),
            db.prepare('DELETE FROM shared_list_access WHERE list_id = ?').bind(id),
            db.prepare('DELETE FROM task_completions WHERE list_id = ?').bind(id),
            db.prepare('DELETE FROM todos WHERE list_id = ?').bind(id),
            db.prepare('DELETE FROM lists WHERE id = ?').bind(id),
          ]);
        }
      }
    });

    it('covers all remaining Stage 2 and Stage 3 Web action intents and API edge cases', async () => {
      const now = Date.now();
      const createdLists: string[] = [];

      await db.batch([
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
          )
          .bind('dt-w-act', ownerId, 'tok-w-act', now, 'dev-w-act'),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
          )
          .bind('dt-w-other', ownerId, 'tok-w-other', now, 'dev-w-other'),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
          )
          .bind('dt-w-collab', collabId, 'tok-w-collab', now, 'dev-w-collab'),
      ]);

      const sent: SentFcmMessage[] = [];
      mockFcmFetch(sent);

      const waitUntilCalls: Promise<unknown>[] = [];
      const makeCtx = () => {
        const provider = new RouterContextProvider();
        provider.set(cloudflareContext, {
          env: {
            ...baseEnv,
            DB: db,
            LIST_SYNC_DO: baseEnv.LIST_SYNC_DO,
            FIREBASE_SERVICE_ACCOUNT_JSON: saJson,
          },
          ctx: Object.assign(createExecutionContext(), {
            waitUntil: (p: Promise<unknown>) => {
              waitUntilCalls.push(p);
            },
          }),
        });
        return provider;
      };

      const createIsolatedList = async (
        id: string,
        shareMode: 'private' | 'public_edit' = 'private',
      ) => {
        createdLists.push(id);
        await db
          .prepare(
            'INSERT OR REPLACE INTO lists (id, name, owner_id, share_mode, created_at, revision) VALUES (?, ?, ?, ?, ?, 1)',
          )
          .bind(id, `List ${id}`, ownerId, shareMode, now)
          .run();
        if (shareMode !== 'private') {
          await db
            .prepare(
              'INSERT OR REPLACE INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)',
            )
            .bind(collabId, id, now)
            .run();
        }
        return id;
      };

      const getRevision = async (id: string) => {
        const row = await db
          .prepare('SELECT revision FROM lists WHERE id = ?')
          .bind(id)
          .first<{ revision: number }>();
        return row?.revision ?? 0;
      };

      const postWebIntent = async (
        targetListId: string,
        fields: Record<string, string>,
        deviceId = 'dev-w-act',
      ) => {
        const form = new FormData();
        for (const [k, v] of Object.entries(fields)) form.set(k, v);
        const beforeCount = sent.length;
        const result = await webListAction({
          request: new Request(`https://synx.test/${targetListId}`, {
            method: 'POST',
            headers: { [X_SYNX_DEVICE_ID_HEADER]: deviceId },
            body: form,
          }),
          params: { id: targetListId },
          context: makeCtx(),
          url: new URL('https://synx.test/list-1'),
          pattern: '/:id',
        });
        await Promise.all(waitUntilCalls.splice(0));
        return { result, batch: sent.slice(beforeCount) };
      };

      const ownerApiAuth = { userId: ownerId, email: 'owner@example.com', token: 'tok-owner' };
      const ownerWebAuth = {
        userId: ownerId,
        email: 'owner@example.com',
        isLoggedIn: true,
        guestId: null,
        isNewGuest: false,
        accessToken: 'tok-web-owner',
      };
      const collabWebAuth = {
        userId: collabId,
        email: 'collab@example.com',
        isLoggedIn: true,
        guestId: null,
        isNewGuest: false,
        accessToken: 'tok-web-collab',
      };

      try {
        vi.spyOn(authContextServer, 'getRequestApiAuth').mockResolvedValue(ownerApiAuth);
        vi.spyOn(authContextServer, 'getRequestWebAuth').mockResolvedValue(ownerWebAuth);

        // 1. Remaining API edge cases: DELETE archive, cancel start, POST completions/:id/duration
        const lApiEdge = await createIsolatedList('l-w-api-edge', 'public_edit');
        await handleApiRequest(
          new Request(`https://synx.test/api/v1/lists/${lApiEdge}/archive`, {
            method: 'POST',
            headers: { [X_SYNX_DEVICE_ID_HEADER]: 'dev-w-act' },
          }),
          makeCtx(),
        );
        await Promise.all(waitUntilCalls.splice(0));

        const lApiUnarch = await createIsolatedList('l-w-api-unarch', 'public_edit');
        await db
          .prepare('INSERT INTO list_archives (user_id, list_id, archived_at) VALUES (?, ?, ?)')
          .bind(ownerId, lApiUnarch, now)
          .run();
        const sentBeforeDelArch = sent.length;
        const resDelArch = await handleApiRequest(
          new Request(`https://synx.test/api/v1/lists/${lApiUnarch}/archive`, {
            method: 'DELETE',
            headers: { [X_SYNX_DEVICE_ID_HEADER]: 'dev-w-act' },
          }),
          makeCtx(),
        );
        expect(resDelArch?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        const delArchBatch = sent.slice(sentBeforeDelArch);
        expect(delArchBatch.map((m) => m.token)).toEqual(['tok-w-other']);
        expect(delArchBatch[0]?.android?.priority).toBe('normal');

        const mApiEdge = new TodoManager(db, lApiEdge);
        const startTask = await mApiEdge.create('Cancelable timer');
        await mApiEdge.startTodo(startTask.id, ownerId, now - 10_000);
        const revBeforeCancel = await getRevision(lApiEdge);
        const sentBeforeCancel = sent.length;
        const resCancel = await handleApiRequest(
          new Request(`https://synx.test/api/v1/todos/${startTask.id}/start`, {
            method: 'DELETE',
            headers: { [X_SYNX_DEVICE_ID_HEADER]: 'dev-w-act' },
          }),
          makeCtx(),
        );
        expect(resCancel?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(await getRevision(lApiEdge)).toBeGreaterThan(revBeforeCancel);
        expect(sent.slice(sentBeforeCancel)).toHaveLength(0);

        const untimedRes = await mApiEdge.setCompleted(startTask.id, true, {
          userId: ownerId,
          isOwner: true,
        });
        expect(untimedRes.completion?.id).toBeTruthy();
        const revBeforeDur = await getRevision(lApiEdge);
        const sentBeforeCompDur = sent.length;
        const resCompDur = await handleApiRequest(
          new Request(
            `https://synx.test/api/v1/completions/${untimedRes.completion!.id}/duration`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ durationMinutes: 25 }),
            },
          ),
          makeCtx(),
        );
        expect(resCompDur?.status).toBe(200);
        await Promise.all(waitUntilCalls.splice(0));
        expect(await getRevision(lApiEdge)).toBeGreaterThan(revBeforeDur);
        expect(sent.slice(sentBeforeCompDur)).toHaveLength(0);

        // 2. tasks.server.ts Web intents: create (rem vs plain), toggle (rem vs plain), setCompleted, start, cancelStart, undoRepeat, setCompletionDuration, reorderTasks, clearCompleted, delete
        const lWebCreateRem = await createIsolatedList('l-w-create-rem');
        const rCreateRem = await postWebIntent(lWebCreateRem, {
          intent: 'create',
          text: 'Sensitive dentist appointment',
          reminderAt: String(now + 120_000),
        });
        expect(rCreateRem.batch.map((m) => m.token)).toEqual(['tok-w-other']);
        expect(rCreateRem.batch[0]?.android?.priority).toBe('high');
        expect(JSON.stringify(rCreateRem.batch[0]?.data)).not.toContain('dentist');

        const lWebCreatePlain = await createIsolatedList('l-w-create-plain');
        const rCreatePlain = await postWebIntent(lWebCreatePlain, {
          intent: 'create',
          text: 'Milk',
        });
        expect(rCreatePlain.batch.map((m) => m.token)).toEqual(['tok-w-other']);
        expect(rCreatePlain.batch[0]?.android?.priority).toBe('normal');

        const lWebToggle = await createIsolatedList('l-w-toggle');
        const tToggleRem = await new TodoManager(db, lWebToggle).create(
          'Toggle rem',
          'none',
          now + 120_000,
          undefined,
          'none',
          null,
          ownerId,
          ownerId,
        );
        const rToggleRem = await postWebIntent(lWebToggle, { intent: 'toggle', id: tToggleRem.id });
        expect(rToggleRem.batch.some((m) => m.android?.priority === 'high')).toBe(true);

        const lWebSetComp = await createIsolatedList('l-w-set-comp');
        const tSetComp = await new TodoManager(db, lWebSetComp).create(
          'SetComp rem',
          'none',
          now + 180_000,
          undefined,
          'none',
          null,
          ownerId,
          ownerId,
        );
        const rSetComp = await postWebIntent(lWebSetComp, {
          intent: 'setCompleted',
          id: tSetComp.id,
          completed: 'true',
        });
        expect(rSetComp.batch.some((m) => m.android?.priority === 'high')).toBe(true);

        const lWebTimer = await createIsolatedList('l-w-timer');
        const mWebTimer = new TodoManager(db, lWebTimer);
        const tTimer = await mWebTimer.create('Web timed task');
        const revStart = await getRevision(lWebTimer);
        const rStart = await postWebIntent(lWebTimer, { intent: 'start', id: tTimer.id });
        expect(await getRevision(lWebTimer)).toBeGreaterThan(revStart);
        expect(rStart.batch).toHaveLength(0);

        const revCancelStart = await getRevision(lWebTimer);
        const rCancelStart = await postWebIntent(lWebTimer, {
          intent: 'cancelStart',
          id: tTimer.id,
        });
        expect(await getRevision(lWebTimer)).toBeGreaterThan(revCancelStart);
        expect(rCancelStart.batch).toHaveLength(0);

        const compRow = await mWebTimer.setCompleted(tTimer.id, true, {
          userId: ownerId,
          isOwner: true,
        });
        const revCompDur = await getRevision(lWebTimer);
        const rCompDur = await postWebIntent(lWebTimer, {
          intent: 'setCompletionDuration',
          completionId: compRow.completion!.id,
          durationMinutes: '20',
        });
        expect(await getRevision(lWebTimer)).toBeGreaterThan(revCompDur);
        expect(rCompDur.batch).toHaveLength(0);

        const lWebRepeat = await createIsolatedList('l-w-repeat');
        const tRepeat = await new TodoManager(db, lWebRepeat).create(
          'Repeat task',
          'none',
          now + 240_000,
          undefined,
          'daily',
          null,
          ownerId,
          ownerId,
        );
        await postWebIntent(lWebRepeat, { intent: 'toggle', id: tRepeat.id });
        const lWebUndo = await createIsolatedList('l-w-undo');
        const mWebUndo = new TodoManager(db, lWebUndo);
        const tUndo = await mWebUndo.create(
          'Undo repeat',
          'none',
          now + 240_000,
          undefined,
          'daily',
          null,
          ownerId,
          ownerId,
        );
        await mWebUndo.toggle(tUndo.id, { userId: ownerId, isOwner: true, source: 'web' });
        const rUndo = await postWebIntent(lWebUndo, { intent: 'undoRepeat', id: tUndo.id });
        expect(rUndo.batch.some((m) => m.android?.priority === 'high')).toBe(true);

        const lWebReorder = await createIsolatedList('l-w-reorder');
        const mWebReorder = new TodoManager(db, lWebReorder);
        const tR1 = await mWebReorder.create('First');
        const tR2 = await mWebReorder.create('Second');
        const rReorder = await postWebIntent(lWebReorder, {
          intent: 'reorderTasks',
          orderedIds: JSON.stringify([tR2.id, tR1.id]),
        });
        expect(rReorder.batch.map((m) => m.token)).toEqual(['tok-w-other']);
        expect(rReorder.batch[0]?.android?.priority).toBe('normal');

        const lWebClear = await createIsolatedList('l-w-clear', 'public_edit');
        const tClear = await new TodoManager(db, lWebClear).create(
          'Done item',
          'none',
          undefined,
          undefined,
          'none',
          null,
          ownerId,
          ownerId,
        );
        await new TodoManager(db, lWebClear).setCompleted(tClear.id, true, {
          userId: ownerId,
          isOwner: true,
        });
        const rClearOwner = await postWebIntent(lWebClear, { intent: 'clearCompleted' });
        expect(
          rClearOwner.batch.every(
            (m) => m.token !== 'tok-w-act' && m.android?.priority === 'normal',
          ),
        ).toBe(true);
        expect(rClearOwner.batch.some((m) => m.token === 'tok-w-other')).toBe(true);

        // Collaborator clearCompleted & task delete -> pending approval
        const lWebCollabClear = await createIsolatedList('l-w-collab-clear', 'public_edit');
        const tCollabDone = await new TodoManager(db, lWebCollabClear).create(
          'Owner done item',
          'none',
          undefined,
          undefined,
          'none',
          null,
          ownerId,
          ownerId,
        );
        await new TodoManager(db, lWebCollabClear).setCompleted(tCollabDone.id, true, {
          userId: ownerId,
          isOwner: true,
        });
        vi.spyOn(authContextServer, 'getRequestWebAuth').mockResolvedValue(collabWebAuth);
        const rClearCollab = await postWebIntent(
          lWebCollabClear,
          { intent: 'clearCompleted' },
          'dev-w-collab',
        );
        expect(
          rClearCollab.batch.some(
            (m) => m.token === 'tok-w-other' && m.android?.priority === 'normal',
          ),
        ).toBe(true);

        const lWebDel = await createIsolatedList('l-w-del-task', 'public_edit');
        const tDel = await new TodoManager(db, lWebDel).create(
          'Del rem task',
          'none',
          now + 120_000,
          undefined,
          'none',
          null,
          ownerId,
          ownerId,
        );
        const rDelCollab = await postWebIntent(
          lWebDel,
          { intent: 'delete', id: tDel.id },
          'dev-w-collab',
        );
        expect(rDelCollab.result).toMatchObject({ pendingApproval: true });

        vi.spyOn(authContextServer, 'getRequestWebAuth').mockResolvedValue(ownerWebAuth);
        const lWebDelOwner = await createIsolatedList('l-w-del-owner');
        const tDelOwner = await new TodoManager(db, lWebDelOwner).create(
          'Owner del rem',
          'none',
          now + 120_000,
          undefined,
          'none',
          null,
          ownerId,
          ownerId,
        );
        const rDelOwner = await postWebIntent(lWebDelOwner, { intent: 'delete', id: tDelOwner.id });
        expect(rDelOwner.batch.some((m) => m.android?.priority === 'high')).toBe(true);

        // 3. task-fields.server.ts Web intents: updatePriority, updateText (plain vs rem), markReminderSent, updateRecurrence, updateDuration, updateTodo (with reminderAt)
        const lFieldPrio = await createIsolatedList('l-w-f-prio');
        const tFieldPrio = await new TodoManager(db, lFieldPrio).create('Field prio');
        const rFieldPrio = await postWebIntent(lFieldPrio, {
          intent: 'updatePriority',
          id: tFieldPrio.id,
          priority: 'high',
        });
        expect(rFieldPrio.batch.map((m) => m.token)).toEqual(['tok-w-other']);
        expect(rFieldPrio.batch[0]?.android?.priority).toBe('normal');

        const lFieldTextPlain = await createIsolatedList('l-w-f-text-p');
        const tFieldTextPlain = await new TodoManager(db, lFieldTextPlain).create('Old plain');
        const rFieldTextPlain = await postWebIntent(lFieldTextPlain, {
          intent: 'updateText',
          id: tFieldTextPlain.id,
          text: 'New plain',
        });
        expect(rFieldTextPlain.batch[0]?.android?.priority).toBe('normal');

        const lFieldTextRem = await createIsolatedList('l-w-f-text-r');
        const tFieldTextRem = await new TodoManager(db, lFieldTextRem).create(
          'Old rem',
          'none',
          now + 120_000,
          undefined,
          'none',
          null,
          ownerId,
          ownerId,
        );
        const rFieldTextRem = await postWebIntent(lFieldTextRem, {
          intent: 'updateText',
          id: tFieldTextRem.id,
          text: 'Updated rem',
        });
        expect(rFieldTextRem.batch[0]?.android?.priority).toBe('high');

        const rMarkSent = await postWebIntent(lFieldTextRem, {
          intent: 'markReminderSent',
          id: tFieldTextRem.id,
        });
        expect(rMarkSent.result).toMatchObject({ success: true });

        const lFieldRec = await createIsolatedList('l-w-f-rec');
        const tFieldRec = await new TodoManager(db, lFieldRec).create('Rec task');
        const rFieldRec = await postWebIntent(lFieldRec, {
          intent: 'updateRecurrence',
          id: tFieldRec.id,
          recurrence: 'weekly',
        });
        expect(rFieldRec.batch[0]?.android?.priority).toBe('normal');

        const lFieldDur = await createIsolatedList('l-w-f-dur');
        const tFieldDur = await new TodoManager(db, lFieldDur).create('Dur task');
        const rFieldDur = await postWebIntent(lFieldDur, {
          intent: 'updateDuration',
          id: tFieldDur.id,
          durationMinutes: '30',
        });
        expect(rFieldDur.batch[0]?.android?.priority).toBe('normal');

        const lFieldTodo = await createIsolatedList('l-w-f-todo');
        const tFieldTodo = await new TodoManager(db, lFieldTodo).create('Todo fields');
        const rFieldTodo = await postWebIntent(lFieldTodo, {
          intent: 'updateTodo',
          id: tFieldTodo.id,
          reminderAt: String(now + 300_000),
          priority: 'medium',
        });
        expect(rFieldTodo.batch.some((m) => m.android?.priority === 'high')).toBe(true);

        // 4. lists.server.ts Web intents: createList, renameList, updateListCategory, updateShareMode, deleteList (collab req + owner high)
        const rCreateList = await postWebIntent(lWebReorder, {
          intent: 'createList',
          listName: 'Created Web Stage3 List',
        });
        expect(rCreateList.batch).toHaveLength(0);
        const createdWebListRow = await db
          .prepare('SELECT id FROM lists WHERE owner_id = ? AND name = ?')
          .bind(ownerId, 'Created Web Stage3 List')
          .first<{ id: string }>();
        expect(createdWebListRow?.id).toBeTruthy();

        const lListRen = await createIsolatedList('l-w-ren', 'public_edit');
        const rRen = await postWebIntent(lListRen, {
          intent: 'renameList',
          listId: lListRen,
          newName: 'Renamed Web List',
        });
        expect(new Set(rRen.batch.map((m) => m.token))).toEqual(
          new Set(['tok-w-other', 'tok-w-collab']),
        );
        expect(rRen.batch.every((m) => m.android?.priority === 'normal')).toBe(true);

        const lListCat = await createIsolatedList('l-w-cat', 'public_edit');
        const rCat = await postWebIntent(lListCat, {
          intent: 'updateListCategory',
          listId: lListCat,
          category: 'Work',
        });
        expect(new Set(rCat.batch.map((m) => m.token))).toEqual(
          new Set(['tok-w-other', 'tok-w-collab']),
        );

        const lListShare = await createIsolatedList('l-w-share', 'public_edit');
        const rShare = await postWebIntent(lListShare, {
          intent: 'updateShareMode',
          listId: lListShare,
          shareMode: 'private',
        });
        expect(new Set(rShare.batch.map((m) => m.token))).toEqual(
          new Set(['tok-w-other', 'tok-w-collab']),
        );
        expect(rShare.batch.every((m) => m.android?.priority === 'high')).toBe(true);

        const lListDelCollab = await createIsolatedList('l-w-del-list-collab', 'public_edit');
        vi.spyOn(authContextServer, 'getRequestWebAuth').mockResolvedValue(collabWebAuth);
        const rDelListCollab = await postWebIntent(
          lListDelCollab,
          { intent: 'deleteList', listId: lListDelCollab },
          'dev-w-collab',
        );
        expect(rDelListCollab.result).toMatchObject({ pendingApproval: true });
        expect(rDelListCollab.batch.some((m) => m.android?.priority === 'normal')).toBe(true);

        vi.spyOn(authContextServer, 'getRequestWebAuth').mockResolvedValue(ownerWebAuth);
        const lListDelOwner = await createIsolatedList('l-w-del-list-owner', 'public_edit');
        const rDelListOwner = await postWebIntent(lListDelOwner, {
          intent: 'deleteList',
          listId: lListDelOwner,
        });
        expect(rDelListOwner.batch.some((m) => m.android?.priority === 'high')).toBe(true);

        // 5. account.server.ts Web intents: migrateGuestLists, removeSharedList, approveDeleteRequest, declineDeleteRequest
        const rMigrate = await postWebIntent(lWebReorder, {
          intent: 'migrateGuestLists',
          guestLists: JSON.stringify([
            { id: 'g-web-1', name: 'Migrated Guest Stage3', todos: [{ text: 'Guest item 1' }] },
          ]),
        });
        expect(rMigrate.result).toBeInstanceOf(Response);
        if (!(rMigrate.result instanceof Response)) throw new Error('Expected Response');
        const migrateJson = await rMigrate.result.json<{
          success: boolean;
          importedIds: string[];
        }>();
        expect(migrateJson.importedIds).toContain('g-web-1');

        const lRemoveShared = await createIsolatedList('l-w-rm-shared', 'public_edit');
        vi.spyOn(authContextServer, 'getRequestWebAuth').mockResolvedValue(collabWebAuth);
        await postWebIntent(
          lRemoveShared,
          { intent: 'removeSharedList', listId: lRemoveShared },
          'dev-w-collab',
        );
        const remainingShare = await db
          .prepare('SELECT 1 FROM shared_list_access WHERE user_id = ? AND list_id = ?')
          .bind(collabId, lRemoveShared)
          .first();
        expect(remainingShare).toBeNull();

        // Approve task delete request & decline request & approve list delete request via Web action
        const pendingTaskReq = await db
          .prepare(
            "SELECT id FROM pending_delete_requests WHERE list_id = ? AND target_type = 'task' LIMIT 1",
          )
          .bind(lWebDel)
          .first<{ id: string }>();
        const pendingClearReq = await db
          .prepare(
            "SELECT id FROM pending_delete_requests WHERE list_id = ? AND target_type = 'clear_completed' LIMIT 1",
          )
          .bind(lWebCollabClear)
          .first<{ id: string }>();
        const pendingListReq = await db
          .prepare(
            "SELECT id FROM pending_delete_requests WHERE list_id = ? AND target_type = 'list' LIMIT 1",
          )
          .bind(lListDelCollab)
          .first<{ id: string }>();

        vi.spyOn(authContextServer, 'getRequestWebAuth').mockResolvedValue(ownerWebAuth);
        const rApproveTask = await postWebIntent(lWebDel, {
          intent: 'approveDeleteRequest',
          requestId: pendingTaskReq!.id,
        });
        expect(
          rApproveTask.batch.some(
            (m) => m.token === 'tok-w-collab' && m.android?.priority === 'high',
          ),
        ).toBe(true);

        const rDecline = await postWebIntent(lWebCollabClear, {
          intent: 'declineDeleteRequest',
          requestId: pendingClearReq!.id,
        });
        expect(
          rDecline.batch.some(
            (m) => m.token === 'tok-w-collab' && m.android?.priority === 'normal',
          ),
        ).toBe(true);

        const rApproveList = await postWebIntent(lListDelCollab, {
          intent: 'approveDeleteRequest',
          requestId: pendingListReq!.id,
        });
        expect(rApproveList.batch.some((m) => m.android?.priority === 'high')).toBe(true);
      } finally {
        const dynamicLists = await db
          .prepare('SELECT id FROM lists WHERE owner_id IN (?, ?) AND id NOT IN (?, ?)')
          .bind(ownerId, collabId, listA, listB)
          .all<{ id: string }>();
        const allToClean = Array.from(
          new Set([...createdLists, ...(dynamicLists.results ?? []).map((r) => r.id)]),
        );
        await db
          .prepare(
            "DELETE FROM device_tokens WHERE id IN ('dt-w-act', 'dt-w-other', 'dt-w-collab')",
          )
          .run();
        for (const id of allToClean) {
          await db.batch([
            db.prepare('DELETE FROM list_archives WHERE list_id = ?').bind(id),
            db.prepare('DELETE FROM pending_delete_requests WHERE list_id = ?').bind(id),
            db.prepare('DELETE FROM list_activity WHERE list_id = ?').bind(id),
            db.prepare('DELETE FROM shared_list_access WHERE list_id = ?').bind(id),
            db.prepare('DELETE FROM task_completions WHERE list_id = ?').bind(id),
            db.prepare('DELETE FROM todos WHERE list_id = ?').bind(id),
            db.prepare('DELETE FROM lists WHERE id = ?').bind(id),
          ]);
        }
      }
    });
  });

  describe('Stage 3B shared policy: banner suppression, snooze survival, 404/403 purge, active-account scoping', () => {
    it('identifies sync_list payloads for foreground banner suppression and ignores tap navigation', () => {
      const fcmNotification = {
        request: {
          identifier: 'fcm-1',
          content: {
            data: {
              type: 'sync_list',
              listId: listA,
              revision: '42',
              accountUserId: ownerId,
            },
          },
        },
      };
      expect(shouldSuppressNotificationForSilentSync(fcmNotification)).toBe(true);
      expect(
        shouldSuppressNotificationForSilentSync({
          request: {
            identifier: 'fcm-2',
            content: {
              dataString: JSON.stringify({
                type: 'sync_list',
                listId: listA,
                revision: '42',
                accountUserId: ownerId,
              }),
            },
          },
        }),
      ).toBe(true);
      expect(
        extractSilentSyncPushData({
          data: { type: 'sync_list', listId: listA, revision: '9', accountUserId: ownerId },
        }),
      ).toEqual({
        type: 'sync_list',
        listId: listA,
        revision: 9,
        accountUserId: ownerId,
      });

      // Stringified wrapper envelopes ({ data }, { body }, { request }) unwrap recursively
      expect(
        extractSilentSyncPushData(
          JSON.stringify({
            data: { type: 'sync_list', listId: listA, revision: '11', accountUserId: ownerId },
          }),
        ),
      ).toEqual({
        type: 'sync_list',
        listId: listA,
        revision: 11,
        accountUserId: ownerId,
      });
      expect(
        extractSilentSyncPushData(
          JSON.stringify({
            body: JSON.stringify({
              request: {
                content: {
                  dataString: JSON.stringify({
                    type: 'sync_list',
                    listId: listA,
                    revision: '12',
                    accountUserId: ownerId,
                  }),
                },
              },
            }),
          }),
        ),
      ).toEqual({
        type: 'sync_list',
        listId: listA,
        revision: 12,
        accountUserId: ownerId,
      });
      // Depth guard prevents unbounded recursion on excessively nested wrappers
      expect(
        extractSilentSyncPushData(
          JSON.stringify({
            body: {
              body: {
                body: {
                  body: {
                    body: {
                      body: { type: 'sync_list', listId: listA, revision: '13' },
                    },
                  },
                },
              },
            },
          }),
        ),
      ).toBeNull();

      // Normal reminder notifications must NOT be suppressed
      expect(
        shouldSuppressNotificationForSilentSync({
          request: {
            identifier: 'reminder_t1',
            content: { title: 'List', body: 'Call Mom', data: { todoId: 't1', listId: listA } },
          },
        }),
      ).toBe(false);

      expect(
        extractNotificationTapTarget({
          actionIdentifier: 'default',
          notification: fcmNotification,
        }),
      ).toBeNull();
    });

    it('preserves #110 local snoozes on repeating tasks and cancels stale snoozes or 404/403 lists', () => {
      const dueTime = 1_700_000_000_000;
      const snoozedTime = dueTime + 10 * 60_000;
      const nextOccurrence = dueTime + 24 * 60 * 60_000;

      const repeatingUncompleted = new Map([
        ['t-repeat', { completed: false, reminderAt: dueTime, recurrence: 'daily' }],
        [
          't-repeat-advanced',
          { completed: false, reminderAt: nextOccurrence, recurrence: 'daily' },
        ],
        ['t-done', { completed: true, reminderAt: dueTime, recurrence: 'none' }],
      ]);

      // Repeating task NOT completed elsewhere: keep #110 local snooze!
      expect(
        shouldCancelScheduledReminderOnSync(
          {
            todoId: 't-repeat',
            listId: listA,
            accountUserId: ownerId,
            expectedReminderAt: dueTime,
            triggerTimestampMs: snoozedTime,
          },
          {
            listId: listA,
            accountUserId: ownerId,
            listRemoved: false,
            todoById: repeatingUncompleted,
          },
        ),
      ).toBe(false);

      // Repeating task completed on another device (reminderAt moved): cancel stale local snooze!
      expect(
        shouldCancelScheduledReminderOnSync(
          {
            todoId: 't-repeat-advanced',
            listId: listA,
            accountUserId: ownerId,
            expectedReminderAt: dueTime,
            triggerTimestampMs: snoozedTime,
          },
          {
            listId: listA,
            accountUserId: ownerId,
            listRemoved: false,
            todoById: repeatingUncompleted,
          },
        ),
      ).toBe(true);

      // Completed or deleted task: cancel scheduled reminder and dismiss presented banner!
      expect(
        shouldCancelScheduledReminderOnSync(
          { todoId: 't-done', listId: listA, expectedReminderAt: dueTime },
          { listId: listA, listRemoved: false, todoById: repeatingUncompleted },
        ),
      ).toBe(true);
      expect(
        shouldDismissPresentedReminderOnSync(
          { todoId: 't-done', listId: listA, expectedReminderAt: dueTime },
          { listId: listA, listRemoved: false, todoById: repeatingUncompleted },
        ),
      ).toBe(true);

      // 404 / 403 listRemoved = true purges all notifications for the list, without touching other accounts or lists
      expect(
        shouldCancelScheduledReminderOnSync(
          {
            todoId: 't-repeat',
            listId: listA,
            accountUserId: ownerId,
            expectedReminderAt: dueTime,
          },
          { listId: listA, accountUserId: ownerId, listRemoved: true, todoById: new Map() },
        ),
      ).toBe(true);
      expect(
        shouldDismissPresentedReminderOnSync(
          {
            todoId: 't-repeat',
            listId: listA,
            accountUserId: collabId,
            expectedReminderAt: dueTime,
          },
          { listId: listA, accountUserId: ownerId, listRemoved: true, todoById: new Map() },
        ),
      ).toBe(false);
    });

    it('broadcastListDeleted still dispatches silent push when LIST_SYNC_DO is absent', async () => {
      const now = Date.now();
      await db.batch([
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
          )
          .bind('dt-del-no-do-owner', ownerId, 'tok-del-no-do-owner', now, 'dev-other'),
        db
          .prepare(
            "INSERT INTO device_tokens (id, user_id, token, platform, updated_at, device_id, app_version) VALUES (?, ?, ?, 'android', ?, ?, '5.0.0')",
          )
          .bind('dt-del-no-do-collab', collabId, 'tok-del-no-do-collab', now, 'dev-collab'),
      ]);

      const sent: SentFcmMessage[] = [];
      mockFcmFetch(sent);
      const waitUntilCalls: Promise<unknown>[] = [];

      broadcastListDeleted(
        {
          waitUntil: (p: Promise<unknown>) => {
            waitUntilCalls.push(p);
          },
        },
        {
          DB: db,
          LIST_SYNC_DO: undefined,
          FIREBASE_SERVICE_ACCOUNT_JSON: saJson,
        },
        {
          listId: listA,
          ownerId,
          collaboratorUserIds: [collabId],
          actorDeviceId: 'dev-actor',
        },
      );

      await Promise.all(waitUntilCalls);
      expect(sent.map((m) => m.token).sort()).toEqual([
        'tok-del-no-do-collab',
        'tok-del-no-do-owner',
      ]);
      expect(
        sent.every((m) => m.android?.priority === 'high' && m.data?.type === SILENT_SYNC_PUSH_TYPE),
      ).toBe(true);
    });
  });
});
