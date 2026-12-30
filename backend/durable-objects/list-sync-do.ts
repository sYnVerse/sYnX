import { DurableObject } from 'cloudflare:workers';
import {
  SILENT_SYNC_HIGH_THROTTLE_MS,
  SILENT_SYNC_NORMAL_THROTTLE_MS,
  SYNC_WS_CLOSE_FORBIDDEN,
  SYNC_WS_CLOSE_NOT_FOUND,
  SYNC_WS_CLOSE_UNAUTHORIZED,
  parseLastSeenRevisionParam,
  type ListChannelServerEvent,
  type ShareMode,
  type SilentSyncUrgency,
  type SyncChannel,
  type UserChannelServerEvent,
} from '@synx/shared';

export interface ListSyncSocketAttachment {
  channel: SyncChannel;
  listId?: string;
  userId?: string;
  sessionId?: string | null;
  isGuest?: boolean;
  clientId?: string | null;
}

export const SYNC_INTERNAL_HEADERS = {
  channel: 'X-Sync-Channel',
  listId: 'X-Sync-List-Id',
  userId: 'X-Sync-User-Id',
  sessionId: 'X-Sync-Session-Id',
  isGuest: 'X-Sync-Is-Guest',
  clientId: 'X-Sync-Client-Id',
  listRevision: 'X-Sync-List-Revision',
  lastSeenRevision: 'X-Sync-Last-Seen-Revision',
} as const;

function safeSend(ws: WebSocket, payload: string): boolean {
  try {
    ws.send(payload);
    return true;
  } catch {
    try {
      ws.close(1011, 'Send failed');
    } catch {
      // Ignore already-closed sockets
    }
    return false;
  }
}

function safeClose(ws: WebSocket, code: number, reason: string): void {
  try {
    ws.close(code, reason);
  } catch {
    // Ignore already-closed sockets
  }
}

function isSocketAttachment(value: unknown): value is ListSyncSocketAttachment {
  if (typeof value !== 'object' || value === null) return false;
  if (!('channel' in value)) return false;
  return value.channel === 'list' || value.channel === 'user';
}

function readAttachment(ws: WebSocket): ListSyncSocketAttachment | null {
  try {
    const raw: unknown = ws.deserializeAttachment();
    return isSocketAttachment(raw) ? raw : null;
  } catch {
    return null;
  }
}

type ThrottleEntry = { lastHighAt?: number; lastAnyAt?: number };

function pruneExpiredThrottleEntries(map: Map<string, ThrottleEntry>, now: number): boolean {
  let dirty = false;
  for (const [key, entry] of map.entries()) {
    const latest = Math.max(entry.lastAnyAt ?? 0, entry.lastHighAt ?? 0);
    if (latest > 0 && now - latest >= SILENT_SYNC_NORMAL_THROTTLE_MS) {
      map.delete(key);
      dirty = true;
    }
  }
  return dirty;
}

function tryClaimThrottleSlot(
  entry: ThrottleEntry,
  urgency: SilentSyncUrgency,
  now: number,
): ThrottleEntry | null {
  if (urgency === 'high') {
    const inWindow =
      entry.lastHighAt !== undefined &&
      now >= entry.lastHighAt &&
      now - entry.lastHighAt < SILENT_SYNC_HIGH_THROTTLE_MS;
    return inWindow ? null : { lastHighAt: now, lastAnyAt: now };
  }
  const inWindow =
    entry.lastAnyAt !== undefined &&
    now >= entry.lastAnyAt &&
    now - entry.lastAnyAt < SILENT_SYNC_NORMAL_THROTTLE_MS;
  return inWindow ? null : { ...entry, lastAnyAt: now };
}

function parseUpgradeAttachment(request: Request): {
  channel: SyncChannel;
  attachment: ListSyncSocketAttachment;
  error?: Response;
} {
  const channel: SyncChannel =
    request.headers.get(SYNC_INTERNAL_HEADERS.channel) === 'user' ? 'user' : 'list';
  const listId = request.headers.get(SYNC_INTERNAL_HEADERS.listId) || undefined;
  const userId = request.headers.get(SYNC_INTERNAL_HEADERS.userId) || undefined;
  const sessionId = request.headers.get(SYNC_INTERNAL_HEADERS.sessionId) || null;
  const isGuest = request.headers.get(SYNC_INTERNAL_HEADERS.isGuest) === '1';
  const clientId = request.headers.get(SYNC_INTERNAL_HEADERS.clientId) || null;

  const attachment: ListSyncSocketAttachment = {
    channel,
    ...(listId ? { listId } : {}),
    ...(userId ? { userId } : {}),
    ...(sessionId ? { sessionId } : {}),
    isGuest,
    ...(clientId ? { clientId } : {}),
  };

  if (channel === 'list' && !listId) {
    return { channel, attachment, error: new Response('Missing listId', { status: 400 }) };
  }
  if (channel === 'user' && !userId) {
    return { channel, attachment, error: new Response('Missing userId', { status: 400 }) };
  }
  return { channel, attachment };
}

function buildWelcomePayload(request: Request, attachment: ListSyncSocketAttachment): string {
  if (attachment.channel === 'list' && attachment.listId) {
    const parsedRevision = Number(request.headers.get(SYNC_INTERNAL_HEADERS.listRevision) ?? 0);
    const revision = Number.isFinite(parsedRevision) && parsedRevision >= 0 ? parsedRevision : 0;
    const lastSeenRevision = parseLastSeenRevisionParam(
      request.headers.get(SYNC_INTERNAL_HEADERS.lastSeenRevision),
    );
    const catchUpNeeded = lastSeenRevision !== null && lastSeenRevision !== revision;
    const welcome: ListChannelServerEvent = {
      type: 'connected',
      listId: attachment.listId,
      revision,
      ...(catchUpNeeded ? { catchUpNeeded: true } : {}),
    };
    return JSON.stringify(welcome);
  }
  const welcome: UserChannelServerEvent = { type: 'connected', channel: 'user' };
  return JSON.stringify(welcome);
}

/**
 * Durable Object hub for real-time list and user WebSocket fan-out using the
 * Cloudflare WebSockets Hibernation API.
 * Channels use deterministic names: `list:<listId>` and `user:<userId>`.
 */
export class ListSyncDO extends DurableObject<Env> {
  private throttleByUser: Map<string, ThrottleEntry> | null = null;
  private throttleLoadPromise: Promise<Map<string, ThrottleEntry>> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Keep sockets hibernated across 30s client heartbeats with zero DO wakeups.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  private async loadThrottleMap(): Promise<Map<string, ThrottleEntry>> {
    if (this.throttleByUser) return this.throttleByUser;
    if (!this.throttleLoadPromise) {
      this.throttleLoadPromise = (async () => {
        const stored =
          (await this.ctx.storage.get<Record<string, ThrottleEntry>>('silent_sync_throttle')) ?? {};
        const map = new Map<string, ThrottleEntry>();
        for (const [k, v] of Object.entries(stored)) {
          if (v && typeof v === 'object') {
            map.set(k, v);
          }
        }
        this.throttleByUser = map;
        return map;
      })().finally(() => {
        this.throttleLoadPromise = null;
      });
    }
    return this.throttleLoadPromise;
  }

  /**
   * Two-tier per-(userId, listId) silent FCM throttle:
   * - `high` (reminder mutations): 15s throttle per (userId, listId), never blocked by a prior `normal` push.
   * - `normal` (other list mutations): 60s throttle per (userId, listId), suppressed if either `high` or `normal` ran recently.
   * Returns the subset of `userIds` permitted to dispatch now.
   */
  async claimSilentSyncPushUsers(input: {
    listId?: string;
    userIds: string[];
    urgency: SilentSyncUrgency;
    now?: number;
  }): Promise<string[]> {
    const now =
      typeof input.now === 'number' && Number.isFinite(input.now) ? input.now : Date.now();
    const map = await this.loadThrottleMap();
    const allowed: string[] = [];
    let dirty = pruneExpiredThrottleEntries(map, now);

    const listScope = input.listId || '';
    const seenUsers = new Set<string>();
    for (const userId of input.userIds) {
      if (!userId || seenUsers.has(userId)) continue;
      seenUsers.add(userId);
      const throttleKey = `${userId}:${listScope}`;
      const nextEntry = tryClaimThrottleSlot(map.get(throttleKey) ?? {}, input.urgency, now);
      if (!nextEntry) continue;
      map.set(throttleKey, nextEntry);
      allowed.push(userId);
      dirty = true;
    }

    if (dirty) {
      await this.ctx.storage.put('silent_sync_throttle', Object.fromEntries(map));
    }
    return allowed;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', {
        status: 426,
        headers: { Upgrade: 'websocket' },
      });
    }

    const { channel, attachment, error } = parseUpgradeAttachment(request);
    if (error) return error;

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    const tags =
      channel === 'list' && attachment.listId
        ? ['channel:list', `list:${attachment.listId.slice(0, 200)}`]
        : ['channel:user', `user:${(attachment.userId || '').slice(0, 200)}`];

    this.ctx.acceptWebSocket(server, tags);
    server.serializeAttachment(attachment);
    safeSend(server, buildWelcomePayload(request, attachment));

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (message === 'ping') {
      safeSend(ws, 'pong');
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    safeClose(ws, code, reason);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    safeClose(ws, 1011, 'WebSocket error');
  }

  async broadcastList(event: {
    listId: string;
    revision: number;
    actorClientId?: string | null;
    reason?: string;
    /** Skip all sockets owned by this signed-in user (e.g. Surprise Mode owner exclusion). */
    excludeUserId?: string | null;
  }): Promise<void> {
    const frame: ListChannelServerEvent = {
      type: 'list_updated',
      listId: event.listId,
      revision: event.revision,
      ...(event.actorClientId ? { actorClientId: event.actorClientId } : {}),
      ...(event.reason ? { reason: event.reason } : {}),
    };
    const payload = JSON.stringify(frame);

    for (const ws of this.ctx.getWebSockets()) {
      const attachment = readAttachment(ws);
      if (event.actorClientId && attachment?.clientId === event.actorClientId) {
        continue;
      }
      if (
        event.excludeUserId &&
        !attachment?.isGuest &&
        attachment?.userId === event.excludeUserId
      ) {
        continue;
      }
      safeSend(ws, payload);
    }
  }

  async enforceListAccess(input: {
    listId: string;
    ownerId: string;
    shareMode: ShareMode;
  }): Promise<void> {
    if (input.shareMode !== 'private') {
      return;
    }

    const revokedFrame: ListChannelServerEvent = {
      type: 'access_revoked',
      listId: input.listId,
    };
    const payload = JSON.stringify(revokedFrame);

    for (const ws of this.ctx.getWebSockets()) {
      const attachment = readAttachment(ws);
      const isOwnerSocket =
        !attachment?.isGuest && Boolean(attachment?.userId) && attachment?.userId === input.ownerId;
      if (isOwnerSocket) {
        continue;
      }
      safeSend(ws, payload);
      safeClose(ws, SYNC_WS_CLOSE_FORBIDDEN, 'Access revoked');
    }
  }

  async closeListDeleted(listId: string): Promise<void> {
    const deletedFrame: ListChannelServerEvent = {
      type: 'list_deleted',
      listId,
    };
    const payload = JSON.stringify(deletedFrame);

    for (const ws of this.ctx.getWebSockets()) {
      safeSend(ws, payload);
      safeClose(ws, SYNC_WS_CLOSE_NOT_FOUND, 'List deleted');
    }
  }

  async broadcastUser(
    event: Exclude<UserChannelServerEvent, { type: 'connected' } | { type: 'session_revoked' }>,
  ): Promise<void> {
    const payload = JSON.stringify(event);
    const actorClientId = 'actorClientId' in event ? event.actorClientId : undefined;

    for (const ws of this.ctx.getWebSockets()) {
      const attachment = readAttachment(ws);
      if (actorClientId && attachment?.clientId === actorClientId) {
        continue;
      }
      safeSend(ws, payload);
    }
  }

  async revokeSession(input?: {
    userId?: string | null;
    sessionId?: string | null;
    reason?: string;
  }): Promise<void> {
    const payload = JSON.stringify({ type: 'session_revoked' } satisfies UserChannelServerEvent);
    const reason = input?.reason || 'Session revoked';
    const targetSessionId = input?.sessionId || null;
    const targetUserId = input?.userId || null;

    for (const ws of this.ctx.getWebSockets()) {
      const attachment = readAttachment(ws);
      if (targetUserId && (attachment?.isGuest || attachment?.userId !== targetUserId)) {
        continue;
      }
      if (targetSessionId && attachment?.sessionId !== targetSessionId) {
        continue;
      }
      safeSend(ws, payload);
      safeClose(ws, SYNC_WS_CLOSE_UNAUTHORIZED, reason);
    }
  }
}
