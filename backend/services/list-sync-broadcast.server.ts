import {
  X_SYNX_CLIENT_ID_HEADER,
  X_SYNX_DEVICE_ID_HEADER,
  type ShareMode,
  type UserChannelServerEvent,
} from '@synx/shared';
import type { ListSyncDO } from '../durable-objects/list-sync-do';
import {
  dispatchSilentSyncPush,
  hasSilentSyncPushConfig,
  resolveSilentSyncUrgency,
  type SyncPushUrgencyOption,
} from './sync-push.server';
import { scheduleGoogleTasksPushForList } from './google-tasks-push.server';
import type { GoogleTasksEnv } from './google-tasks-core.server';
import type { ApnsEnv } from './apns.server';

type WaitUntilContext =
  | {
      waitUntil?: (promise: Promise<unknown>) => void;
    }
  | null
  | undefined;

type SyncEnv =
  | (ApnsEnv & {
      DB?: D1Database;
      LIST_SYNC_DO?: DurableObjectNamespace<ListSyncDO>;
      FIREBASE_SERVICE_ACCOUNT_JSON?: string;
      GOOGLE_TASKS_CLIENT_ID?: string;
      GOOGLE_TASKS_CLIENT_SECRET?: string;
      GOOGLE_TASKS_TOKEN_KEY?: string;
      GOOGLE_TASKS_REDIRECT_URI?: string;
    })
  | null
  | undefined;

function runInWaitUntil(ctx: WaitUntilContext, task: Promise<unknown>): void {
  const guarded = task.catch((err) => {
    console.error('[ListSync] Best-effort broadcast failed:', err);
  });
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(guarded);
  }
}

export function getListSyncStub(
  env: SyncEnv,
  channelName: string,
): DurableObjectStub<ListSyncDO> | null {
  const ns = env?.LIST_SYNC_DO;
  if (!ns) return null;
  const id = ns.idFromName(channelName);
  return ns.get(id);
}

/**
 * Clones incoming WebSocket upgrade headers while stripping any spoofed internal
 * `X-Sync-*` headers before the Worker attaches verified metadata for `ListSyncDO`.
 */
export function cloneSanitizedSyncUpgradeHeaders(incoming: Headers): Headers {
  const headers = new Headers(incoming);
  for (const name of [...headers.keys()]) {
    if (name.toLowerCase().startsWith('x-sync-')) {
      headers.delete(name);
    }
  }
  return headers;
}

/**
 * Extracts `X-sYnX-Client-Id` header or optional `clientId` form field from an incoming mutation request
 * so the acting client tab/app can skip redundant self-echoes.
 */
export function getRequestClientId(request: Request, formData?: FormData | null): string | null {
  const headerVal = request.headers.get(X_SYNX_CLIENT_ID_HEADER)?.trim();
  if (headerVal) return headerVal.slice(0, 128);
  const formVal = formData?.get('clientId') ?? formData?.get('_clientId');
  if (typeof formVal === 'string' && formVal.trim()) {
    return formVal.trim().slice(0, 128);
  }
  return null;
}

/**
 * Extracts `X-sYnX-Device-Id` header so silent FCM sync pushes skip the acting device.
 */
export function getRequestDeviceId(request: Request): string | null {
  const headerVal = request.headers.get(X_SYNX_DEVICE_ID_HEADER)?.trim();
  return headerVal ? headerVal.slice(0, 128) : null;
}

export const MAX_USER_CHANNEL_FANOUT = 25;

const COLLABORATOR_USER_CHANNEL_REASONS = new Set([
  'list_created',
  'list_renamed',
  'list_category_changed',
  'list_archived',
  'list_unarchived',
  'list_deleted',
  'share_mode_changed',
]);

function buildCappedUserRecipients(
  ownerId: string,
  extraUserIds: readonly string[] = [],
): Set<string> {
  const recipients = new Set<string>();
  if (ownerId) {
    recipients.add(ownerId);
  }
  for (const userId of extraUserIds) {
    if (!userId) continue;
    if (recipients.size >= MAX_USER_CHANNEL_FANOUT) break;
    recipients.add(userId);
  }
  return recipients;
}

async function listCollaboratorUserIds(
  db: D1Database,
  listId: string,
  limit: number = MAX_USER_CHANNEL_FANOUT,
): Promise<string[]> {
  try {
    const safeLimit = Math.max(1, Math.min(MAX_USER_CHANNEL_FANOUT, Math.floor(limit)));
    const { results } = await db
      .prepare(
        'SELECT user_id FROM shared_list_access WHERE list_id = ? ORDER BY opened_at DESC LIMIT ?',
      )
      .bind(listId, safeLimit)
      .all<{ user_id: string }>();
    return (results || []).map((r) => r.user_id).filter(Boolean);
  } catch (err) {
    console.error('[ListSync] Failed to query shared_list_access:', err);
    return [];
  }
}

export async function getListCollaboratorUserIds(
  db: D1Database | undefined,
  listId: string,
  shareMode?: string | null,
): Promise<string[]> {
  if (!db || !listId) return [];
  if (shareMode === 'private') return [];
  return listCollaboratorUserIds(db, listId, MAX_USER_CHANNEL_FANOUT);
}

async function resolveListMetadata(
  db: D1Database,
  listId: string,
): Promise<{ ownerId: string; shareMode: ShareMode; revision: number } | null> {
  const row = await db
    .prepare('SELECT owner_id, share_mode, revision FROM lists WHERE id = ?')
    .bind(listId)
    .first<{ owner_id: string; share_mode: string | null; revision: number | null }>();
  if (!row) return null;
  const rawMode = row.share_mode || 'private';
  const shareMode: ShareMode =
    rawMode === 'public_edit' || rawMode === 'public_read' ? rawMode : 'private';
  return {
    ownerId: row.owner_id,
    shareMode,
    revision: Number(row.revision ?? 0),
  };
}

export interface BroadcastListUpdateOptions {
  listId: string;
  revision?: number;
  ownerId?: string;
  shareMode?: ShareMode | (string & {}) | null;
  actorClientId?: string | null;
  actorDeviceId?: string | null;
  reason?: string;
  /** Controls two-tier Stage 3 silent FCM urgency ("high" = 15s, "normal" = 60s, "none" = skip). */
  pushUrgency?: SyncPushUrgencyOption;
  /** Optional extra user-channel event (e.g. `delete_requests_changed`) sent alongside `lists_changed`. */
  userEventType?: 'lists_changed' | 'delete_requests_changed';
  /** Skip broadcasting to `user:{userId}` channels (when only task order/content changed? No, counts can change). */
  skipUserBroadcast?: boolean;
  /** Override whether `shared_list_access` visitors receive a user-channel ping (defaults to list-level changes only). */
  includeCollaborators?: boolean;
  /** Exclude a specific signed-in user (e.g. list owner under Surprise Mode) from WS/user/push fan-out. */
  excludeUserId?: string | null;
}

function hasGoogleTasksConfig(env: SyncEnv): boolean {
  return Boolean(
    env?.GOOGLE_TASKS_CLIENT_ID && env.GOOGLE_TASKS_CLIENT_SECRET && env.GOOGLE_TASKS_TOKEN_KEY,
  );
}

function hasAnySyncTarget(env: SyncEnv): boolean {
  if (!env) return false;
  return Boolean(env.LIST_SYNC_DO || hasSilentSyncPushConfig(env) || hasGoogleTasksConfig(env));
}

function toShareMode(raw: string | null | undefined): ShareMode | undefined {
  if (raw === 'private' || raw === 'public_read' || raw === 'public_edit') {
    return raw;
  }
  return undefined;
}

function enqueueUserListChangedBroadcasts(
  env: SyncEnv,
  recipients: Iterable<string>,
  options: {
    listId: string;
    reason?: string;
    actorClientId?: string | null;
    userEventType?: 'lists_changed' | 'delete_requests_changed';
  },
  tasks: Promise<unknown>[],
): void {
  const eventType = options.userEventType ?? 'lists_changed';
  const actorClientId = options.actorClientId ?? null;
  for (const userId of recipients) {
    if (!userId) continue;
    const userStub = getListSyncStub(env, `user:${userId}`);
    if (!userStub) continue;
    const event: UserChannelServerEvent =
      eventType === 'delete_requests_changed'
        ? { type: 'delete_requests_changed', listId: options.listId, actorClientId }
        : {
            type: 'lists_changed',
            listId: options.listId,
            reason: options.reason,
            actorClientId,
          };
    tasks.push(userStub.broadcastUser(event));
  }
}

function enqueueSilentSyncPush(
  env: SyncEnv,
  params: {
    listId: string;
    revision: number;
    recipients: Set<string>;
    actorDeviceId?: string | null;
    urgency: 'high' | 'normal';
  },
  tasks: Promise<unknown>[],
): void {
  if (!hasSilentSyncPushConfig(env) || params.recipients.size === 0) return;
  tasks.push(
    dispatchSilentSyncPush(env, {
      listId: params.listId,
      revision: params.revision,
      recipientUserIds: [...params.recipients],
      actorDeviceId: params.actorDeviceId ?? null,
      urgency: params.urgency,
    }),
  );
}

async function resolveBroadcastMeta(
  env: NonNullable<SyncEnv>,
  options: BroadcastListUpdateOptions,
): Promise<{ ownerId?: string; shareMode?: ShareMode; revision: number } | null> {
  let ownerId = options.ownerId;
  let shareMode = toShareMode(options.shareMode);
  let revision = options.revision;

  const missingMeta = ownerId === undefined || shareMode === undefined || revision === undefined;
  if (missingMeta && env.DB) {
    const meta = await resolveListMetadata(env.DB, options.listId);
    if (!meta) return null;
    ownerId ??= meta.ownerId;
    shareMode ??= meta.shareMode;
    revision ??= meta.revision;
  }

  return { ownerId, shareMode, revision: revision ?? 0 };
}

function buildFilteredRecipients(
  ownerId: string,
  extraUserIds: readonly string[],
  excludeUserId?: string | null,
): Set<string> {
  const recipients = buildCappedUserRecipients(ownerId, extraUserIds);
  if (excludeUserId) {
    recipients.delete(excludeUserId);
  }
  return recipients;
}

async function runBroadcastListUpdate(
  ctx: WaitUntilContext,
  env: NonNullable<SyncEnv>,
  options: BroadcastListUpdateOptions,
): Promise<void> {
  const meta = await resolveBroadcastMeta(env, options);
  if (!meta) return;

  const { ownerId, shareMode, revision } = meta;
  const tasks: Promise<unknown>[] = [];
  const listStub = getListSyncStub(env, `list:${options.listId}`);
  if (listStub) {
    tasks.push(
      listStub.broadcastList({
        listId: options.listId,
        revision,
        actorClientId: options.actorClientId ?? null,
        reason: options.reason,
        ...(options.excludeUserId ? { excludeUserId: options.excludeUserId } : {}),
      }),
    );
  }

  const pushUrgency = resolveSilentSyncUrgency(options.reason, options.pushUrgency);
  const canPush = pushUrgency !== 'none' && Boolean(ownerId) && hasSilentSyncPushConfig(env);
  const shouldUserBroadcast = !options.skipUserBroadcast && Boolean(ownerId);
  const includeCollaborators =
    options.includeCollaborators ?? COLLABORATOR_USER_CHANNEL_REASONS.has(options.reason ?? '');

  const collaborators = await loadCollaboratorsIfNeeded(env, {
    listId: options.listId,
    shareMode,
    needForUsers: shouldUserBroadcast && includeCollaborators,
    needForPush: canPush,
  });

  if (shouldUserBroadcast && ownerId) {
    const userRecipients = buildFilteredRecipients(
      ownerId,
      includeCollaborators ? collaborators : [],
      options.excludeUserId,
    );
    enqueueUserListChangedBroadcasts(env, userRecipients, options, tasks);
  }

  if (canPush && ownerId) {
    const pushRecipients = buildFilteredRecipients(ownerId, collaborators, options.excludeUserId);
    enqueueSilentSyncPush(
      env,
      {
        listId: options.listId,
        revision,
        recipients: pushRecipients,
        actorDeviceId: options.actorDeviceId,
        urgency: pushUrgency,
      },
      tasks,
    );
  }

  await Promise.allSettled(tasks);

  if (ownerId && env.DB) {
    scheduleGoogleTasksPushForList(ctx, env as GoogleTasksEnv, {
      listId: options.listId,
      ownerId,
      reason: options.reason,
    });
  }
}

async function loadCollaboratorsIfNeeded(
  env: NonNullable<SyncEnv>,
  params: {
    listId: string;
    shareMode?: ShareMode;
    needForUsers: boolean;
    needForPush: boolean;
  },
): Promise<string[]> {
  if (!env.DB || !params.shareMode || params.shareMode === 'private') {
    return [];
  }
  if (!params.needForUsers && !params.needForPush) {
    return [];
  }
  return listCollaboratorUserIds(env.DB, params.listId, MAX_USER_CHANNEL_FANOUT);
}

/**
 * Best-effort `ctx.waitUntil` broadcast to `list:<listId>`, impacted `user:<userId>` channels,
 * and throttled Stage 3 Android silent FCM sync pushes for non-acting devices.
 * Performs zero extra D1 reads on private lists when `ownerId`, `shareMode`, and `revision` are passed.
 */
export function broadcastListUpdate(
  ctx: WaitUntilContext,
  env: SyncEnv,
  options: BroadcastListUpdateOptions,
): void {
  if (!env || !options.listId || !hasAnySyncTarget(env)) return;
  runInWaitUntil(ctx, runBroadcastListUpdate(ctx, env, options));
}

export function broadcastListShareModeChange(
  ctx: WaitUntilContext,
  env: SyncEnv,
  options: {
    listId: string;
    ownerId: string;
    shareMode: ShareMode;
    revision: number;
    actorClientId?: string | null;
    actorDeviceId?: string | null;
  },
): void {
  if (!env || !options.listId || !hasAnySyncTarget(env)) return;

  runInWaitUntil(
    ctx,
    (async () => {
      const tasks: Promise<unknown>[] = [];
      const listStub = getListSyncStub(env, `list:${options.listId}`);
      if (listStub) {
        tasks.push(
          listStub
            .enforceListAccess({
              listId: options.listId,
              ownerId: options.ownerId,
              shareMode: options.shareMode,
            })
            .then(() =>
              listStub.broadcastList({
                listId: options.listId,
                revision: options.revision,
                actorClientId: options.actorClientId ?? null,
                reason: 'share_mode_changed',
              }),
            ),
        );
      }

      const collaborators = env.DB
        ? await listCollaboratorUserIds(env.DB, options.listId, MAX_USER_CHANNEL_FANOUT)
        : [];
      const recipients = buildCappedUserRecipients(options.ownerId, collaborators);

      enqueueUserListChangedBroadcasts(
        env,
        recipients,
        {
          listId: options.listId,
          reason: 'share_mode_changed',
          actorClientId: options.actorClientId,
        },
        tasks,
      );
      enqueueSilentSyncPush(
        env,
        {
          listId: options.listId,
          revision: options.revision,
          recipients,
          actorDeviceId: options.actorDeviceId,
          urgency: options.shareMode === 'private' ? 'high' : 'normal',
        },
        tasks,
      );

      await Promise.allSettled(tasks);
    })(),
  );
}

export function broadcastListDeleted(
  ctx: WaitUntilContext,
  env: SyncEnv,
  options: {
    listId: string;
    ownerId: string;
    collaboratorUserIds?: string[];
    actorClientId?: string | null;
    actorDeviceId?: string | null;
  },
): void {
  if (!env || !options.listId || !hasAnySyncTarget(env)) return;

  runInWaitUntil(
    ctx,
    (async () => {
      const tasks: Promise<unknown>[] = [];
      const listStub = getListSyncStub(env, `list:${options.listId}`);
      if (listStub) {
        tasks.push(listStub.closeListDeleted(options.listId));
      }

      const recipients = buildCappedUserRecipients(
        options.ownerId,
        options.collaboratorUserIds ?? [],
      );
      enqueueUserListChangedBroadcasts(
        env,
        recipients,
        {
          listId: options.listId,
          reason: 'list_deleted',
          actorClientId: options.actorClientId,
        },
        tasks,
      );
      enqueueSilentSyncPush(
        env,
        {
          listId: options.listId,
          revision: 0,
          recipients,
          actorDeviceId: options.actorDeviceId,
          urgency: 'high',
        },
        tasks,
      );

      await Promise.allSettled(tasks);
    })(),
  );
}

export function broadcastUserEvent(
  ctx: WaitUntilContext,
  env: SyncEnv,
  userId: string,
  event: Exclude<UserChannelServerEvent, { type: 'connected' } | { type: 'session_revoked' }>,
): void {
  if (!env?.LIST_SYNC_DO || !userId) return;
  const userStub = getListSyncStub(env, `user:${userId}`);
  if (!userStub) return;
  runInWaitUntil(ctx, userStub.broadcastUser(event));
}

/**
 * Broadcasts a per-user archive/unarchive event over WebSocket AND dispatches a
 * `normal`-priority Stage 3 silent FCM `sync_list` push to that user's non-acting
 * Android devices so backgrounded widgets and tray reminders update.
 */
export function broadcastUserListArchiveChange(
  ctx: WaitUntilContext,
  env: SyncEnv,
  options: {
    userId: string;
    listId: string;
    archived: boolean;
    revision?: number;
    actorClientId?: string | null;
    actorDeviceId?: string | null;
  },
): void {
  if (!env || !options.userId || !options.listId) return;
  const tasks: Promise<unknown>[] = [];
  const userStub = getListSyncStub(env, `user:${options.userId}`);
  if (userStub) {
    tasks.push(
      userStub.broadcastUser({
        type: 'list_archived',
        listId: options.listId,
        archived: options.archived,
        actorClientId: options.actorClientId ?? null,
      }),
    );
  }
  if (hasSilentSyncPushConfig(env)) {
    tasks.push(
      dispatchSilentSyncPush(env, {
        listId: options.listId,
        revision: options.revision ?? 0,
        recipientUserIds: [options.userId],
        actorDeviceId: options.actorDeviceId ?? null,
        urgency: 'normal',
      }),
    );
  }
  if (tasks.length === 0) return;
  runInWaitUntil(ctx, Promise.allSettled(tasks));
}

async function listUserSyncListIds(db: D1Database, userId: string): Promise<string[]> {
  const ids = new Set<string>();
  try {
    const owned = await db
      .prepare('SELECT id FROM lists WHERE owner_id = ?')
      .bind(userId)
      .all<{ id: string }>();
    for (const row of owned.results || []) {
      if (row.id) ids.add(row.id);
    }
  } catch (err) {
    console.error('[ListSync] Failed to query user owned lists on session revoke:', err);
  }
  try {
    const shared = await db
      .prepare('SELECT list_id FROM shared_list_access WHERE user_id = ?')
      .bind(userId)
      .all<{ list_id: string }>();
    for (const row of shared.results || []) {
      if (row.list_id) ids.add(row.list_id);
    }
  } catch (err) {
    console.error('[ListSync] Failed to query user shared lists on session revoke:', err);
  }
  return [...ids];
}

/**
 * Revokes WebSocket sessions on `user:<userId>` and known `list:<listId>` channels
 * (lists owned by `userId` or present in `shared_list_access`).
 *
 * Note on public lists without a `shared_list_access` row: an authenticated viewer
 * whose socket was opened on an unrecorded public list will not be matched by D1
 * query here, so closing that `list:` socket relies on the `user:` channel's
 * `session_revoked` frame (handled by both web and mobile clients to tear down
 * both `user` and `list` channels immediately) plus session checks on reconnect.
 */
export function broadcastSessionRevoked(
  ctx: WaitUntilContext,
  env: SyncEnv,
  userId: string,
  options?: { sessionId?: string | null; reason?: string },
): void {
  if (!env?.LIST_SYNC_DO || !userId) return;

  runInWaitUntil(
    ctx,
    (async () => {
      const revokeArgs = {
        userId,
        sessionId: options?.sessionId ?? null,
        reason: options?.reason,
      };
      const tasks: Promise<unknown>[] = [];
      const userStub = getListSyncStub(env, `user:${userId}`);
      if (userStub) {
        tasks.push(userStub.revokeSession(revokeArgs));
      }
      if (env.DB) {
        const listIds = await listUserSyncListIds(env.DB, userId);
        for (const listId of listIds) {
          const listStub = getListSyncStub(env, `list:${listId}`);
          if (listStub) {
            tasks.push(listStub.revokeSession(revokeArgs));
          }
        }
      }
      await Promise.allSettled(tasks);
    })(),
  );
}
