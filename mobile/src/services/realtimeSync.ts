import { useEffect, useRef, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";
import type { QueryClient } from "@tanstack/react-query";
import {
  SYNC_HEARTBEAT_INTERVAL_MS,
  SYNC_RECONNECTING_STATUS_DELAY_MS,
  SYNC_REVALIDATE_DEBOUNCE_MS,
  SYNC_STATUS_OFFLINE_TEXT,
  SYNC_STATUS_RECONNECTING_TEXT,
  SYNC_WS_CLOSE_NORMAL,
  X_SYNX_CLIENT_ID_HEADER,
  computeSyncReconnectDelayMs,
  isTerminalSyncCloseCode,
  parseSyncServerEvent,
  type TodoList,
} from "../shared";
import { tryDecodeMobileJwtUser } from "../shared/mobile-session";
import {
  buildSyncWsBaseUrl,
  getActiveAccountId,
  getActiveBearerToken,
  getMobileSyncClientId,
  subscribeMobileNetworkStatus,
} from "../api/client";
import {
  drainOfflineOutbox,
  readOfflineOutboxOps,
  subscribeOfflineOutbox,
} from "./offlineOutbox";
import { syncAllWidgets } from "./widgetSync";

type MobileWebSocketConstructor = new (
  url: string,
  protocols?: string | string[] | null,
  options?: { headers?: Record<string, string> }
) => WebSocket;

export function openMobileWebSocket(
  url: string,
  headers: Record<string, string>
): WebSocket {
  const WsCtor = WebSocket as unknown as MobileWebSocketConstructor;
  return new WsCtor(url, undefined, { headers });
}

export function extractRealtimeTokenUserId(token: string): string | null {
  if (token.startsWith("e2e_test_session:")) {
    const payload = token.slice("e2e_test_session:".length);
    const colon = payload.indexOf(":");
    if (colon <= 0) return null;
    try {
      const uid = decodeURIComponent(payload.slice(0, colon)).trim();
      return uid || null;
    } catch {
      return null;
    }
  }
  return tryDecodeMobileJwtUser(token)?.userId ?? null;
}

export function resolveMobileSyncStatusText(input: {
  hasQueuedSaves: boolean;
  isReconnectingSlow: boolean;
}): string | null {
  if (input.hasQueuedSaves) {
    return SYNC_STATUS_OFFLINE_TEXT;
  }
  if (input.isReconnectingSlow) {
    return SYNC_STATUS_RECONNECTING_TEXT;
  }
  return null;
}

export interface MobileRealtimeSyncControllerOptions {
  queryClient: QueryClient;
  wsBaseUrl: string;
  getClientId: () => string;
  getAccessToken: () => Promise<string | null>;
  getActiveAccountId?: () => Promise<string | null>;
  createWebSocket?: (url: string, headers: Record<string, string>) => WebSocket;
  onDrainOutbox?: () => Promise<unknown>;
  onListRemoved?: (listId: string, reasonCode?: number) => void;
  onSessionRevoked?: () => void;
  onStatusChange?: (status: { isReconnectingSlow: boolean }) => void;
}

interface MobileChannelState {
  ws: WebSocket | null;
  attempt: number;
  terminated: boolean;
  hasConnectedOnce: boolean;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  heartbeatTimer: ReturnType<typeof setInterval> | null;
  downSinceMs: number | null;
  connecting: boolean;
}

function createChannelState(): MobileChannelState {
  return {
    ws: null,
    attempt: 0,
    terminated: false,
    hasConnectedOnce: false,
    reconnectTimer: null,
    heartbeatTimer: null,
    downSinceMs: null,
    connecting: false,
  };
}

export function createMobileRealtimeSyncController(
  options: MobileRealtimeSyncControllerOptions
) {
  const createWs = options.createWebSocket ?? openMobileWebSocket;
  const listCtrl = createChannelState();
  const userCtrl = createChannelState();
  const lastSeenRevisionByListId = new Map<string, number>();

  let isForeground = AppState.currentState === "active";
  let isOnline = true;
  let currentUserId: string | null = null;
  let currentListId: string | null = null;
  let disposed = false;
  let statusDelayTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSlowState = false;
  const pendingInvalidationTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const emitSlowStatus = (slow: boolean) => {
    if (slow !== lastSlowState) {
      lastSlowState = slow;
      options.onStatusChange?.({ isReconnectingSlow: slow });
    }
  };

  const syncReconnectingIndicator = () => {
    if (disposed) return;
    if (statusDelayTimer !== null) {
      clearTimeout(statusDelayTimer);
      statusDelayTimer = null;
    }
    const listActive = Boolean(currentListId) && !listCtrl.terminated;
    const userActive = Boolean(currentUserId) && !userCtrl.terminated;
    const earliestDown = [
      listActive ? listCtrl.downSinceMs : null,
      userActive ? userCtrl.downSinceMs : null,
    ]
      .filter((v): v is number => v !== null)
      .reduce<number | null>((min, v) => (min === null || v < min ? v : min), null);

    if (earliestDown === null || !isForeground) {
      emitSlowStatus(false);
      return;
    }
    const elapsed = Date.now() - earliestDown;
    if (elapsed >= SYNC_RECONNECTING_STATUS_DELAY_MS) {
      emitSlowStatus(true);
      return;
    }
    statusDelayTimer = setTimeout(() => {
      statusDelayTimer = null;
      syncReconnectingIndicator();
    }, SYNC_RECONNECTING_STATUS_DELAY_MS - elapsed);
  };

  const stopTimers = (ctrl: MobileChannelState) => {
    if (ctrl.reconnectTimer !== null) {
      clearTimeout(ctrl.reconnectTimer);
      ctrl.reconnectTimer = null;
    }
    if (ctrl.heartbeatTimer !== null) {
      clearInterval(ctrl.heartbeatTimer);
      ctrl.heartbeatTimer = null;
    }
  };

  const closeSocket = (ctrl: MobileChannelState, code = SYNC_WS_CLOSE_NORMAL) => {
    stopTimers(ctrl);
    ctrl.connecting = false;
    const ws = ctrl.ws;
    ctrl.ws = null;
    if (ws && ws.readyState !== 3 && ws.readyState !== 2) {
      try {
        ws.close(code, "Client closing");
      } catch {
        // Ignore close errors
      }
    }
  };

  const resetChannel = (ctrl: MobileChannelState) => {
    closeSocket(ctrl);
    ctrl.terminated = false;
    ctrl.attempt = 0;
    ctrl.hasConnectedOnce = false;
    ctrl.downSinceMs = null;
  };

  const resolveVerifiedAccessToken = async (
    targetUserId: string | null
  ): Promise<string | null> => {
    if (!targetUserId) return null;
    const [token, activeAccountId] = await Promise.all([
      options.getAccessToken(),
      options.getActiveAccountId ? options.getActiveAccountId() : Promise.resolve(null),
    ]);
    if (!token) return null;
    if (activeAccountId && activeAccountId !== targetUserId) return null;
    const tokenUserId = extractRealtimeTokenUserId(token);
    if (tokenUserId && tokenUserId !== targetUserId) return null;
    return token;
  };

  const scheduleDebouncedInvalidate = (key: string, fn: () => void) => {
    const existing = pendingInvalidationTimers.get(key);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      pendingInvalidationTimers.delete(key);
      if (!disposed) fn();
    }, SYNC_REVALIDATE_DEBOUNCE_MS);
    pendingInvalidationTimers.set(key, timer);
  };

  const invalidateListQueries = (listId: string) => {
    void options.queryClient.invalidateQueries({ queryKey: ["todos", listId] });
    void options.queryClient.invalidateQueries({ queryKey: ["list_meta", listId] });
    void options.queryClient.invalidateQueries({ queryKey: ["delete-requests", listId] });
    void options.queryClient.invalidateQueries({ queryKey: ["active_list_todos_preview", listId] });
  };

  const invalidateUserLists = (listId?: string) => {
    void options.queryClient.invalidateQueries({ queryKey: ["lists"] });
    if (listId) {
      void options.queryClient.invalidateQueries({ queryKey: ["list_meta", listId] });
      void options.queryClient.invalidateQueries({ queryKey: ["delete-requests", listId] });
    }
  };

  const canConnect = () => !disposed && isForeground && isOnline;

  const scheduleReconnect = (ctrl: MobileChannelState, connectFn: () => void) => {
    if (disposed || ctrl.terminated || !isForeground) return;
    if (ctrl.reconnectTimer !== null) return;
    if (ctrl.downSinceMs === null) {
      ctrl.downSinceMs = Date.now();
      syncReconnectingIndicator();
    }
    if (!isOnline) return;
    const delayMs = computeSyncReconnectDelayMs(ctrl.attempt);
    ctrl.attempt += 1;
    ctrl.reconnectTimer = setTimeout(() => {
      ctrl.reconnectTimer = null;
      connectFn();
    }, delayMs);
  };

  const connectListChannel = async () => {
    const targetUserId = currentUserId;
    const targetListId = currentListId;
    if (!targetUserId || !targetListId || !canConnect() || listCtrl.terminated) return;
    if (listCtrl.connecting || (listCtrl.ws && listCtrl.ws.readyState <= 1)) return;

    listCtrl.connecting = true;
    try {
      const token = await resolveVerifiedAccessToken(targetUserId);
      if (
        disposed ||
        currentUserId !== targetUserId ||
        currentListId !== targetListId ||
        !canConnect() ||
        listCtrl.terminated
      ) {
        return;
      }
      if (!token) {
        scheduleReconnect(listCtrl, () => void connectListChannel());
        return;
      }

      const clientId = options.getClientId();
      const cachedMetaRev = options.queryClient.getQueryData<TodoList>([
        "list_meta",
        targetListId,
      ])?.revision;
      const lastSeen =
        lastSeenRevisionByListId.get(targetListId) ??
        (typeof cachedMetaRev === "number" ? cachedMetaRev : undefined);
      const query = new URLSearchParams({ clientId });
      if (typeof lastSeen === "number") {
        query.set("lastSeenRevision", String(lastSeen));
      }
      const url = `${options.wsBaseUrl}/api/v1/lists/${encodeURIComponent(targetListId)}/ws?${query.toString()}`;

      let ws: WebSocket;
      try {
        ws = createWs(url, {
          Authorization: `Bearer ${token}`,
          [X_SYNX_CLIENT_ID_HEADER]: clientId,
        });
      } catch {
        scheduleReconnect(listCtrl, () => void connectListChannel());
        return;
      }
      listCtrl.ws = ws;

      const onOpen = () => {
        if (disposed || listCtrl.ws !== ws) return;
        isOnline = true;
        listCtrl.attempt = 0;
        listCtrl.downSinceMs = null;
        syncReconnectingIndicator();
        stopTimers(listCtrl);
        listCtrl.heartbeatTimer = setInterval(() => {
          if (ws.readyState === 1) {
            try {
              ws.send("ping");
            } catch {
              // Close handler will reconnect
            }
          }
        }, SYNC_HEARTBEAT_INTERVAL_MS);
      };

      const onMessage = (event: { data: unknown }) => {
        if (disposed || listCtrl.ws !== ws) return;
        const parsed = parseSyncServerEvent(event.data);
        if (!parsed) return;

        if (parsed.type === "connected" && "listId" in parsed) {
          const prevSeen = lastSeenRevisionByListId.get(parsed.listId);
          const moved = prevSeen !== undefined && parsed.revision !== prevSeen;
          lastSeenRevisionByListId.set(parsed.listId, parsed.revision);
          if (parsed.catchUpNeeded || moved) {
            invalidateListQueries(parsed.listId);
          }
          listCtrl.hasConnectedOnce = true;
          return;
        }

        if (parsed.type === "list_updated") {
          const prevSeen = lastSeenRevisionByListId.get(parsed.listId);
          if (prevSeen === undefined || parsed.revision > prevSeen) {
            lastSeenRevisionByListId.set(parsed.listId, parsed.revision);
          }
          if (parsed.actorClientId && parsed.actorClientId === options.getClientId()) {
            return;
          }
          scheduleDebouncedInvalidate(`list:${parsed.listId}`, () =>
            invalidateListQueries(parsed.listId)
          );
          return;
        }

        if (parsed.type === "list_deleted" || parsed.type === "access_revoked") {
          listCtrl.terminated = true;
          closeSocket(listCtrl);
          syncReconnectingIndicator();
          invalidateListQueries(parsed.listId);
          invalidateUserLists(parsed.listId);
          options.onListRemoved?.(
            parsed.listId,
            parsed.type === "list_deleted" ? 4404 : 4403
          );
        }
      };

      const onClose = (event: { code?: number }) => {
        if (listCtrl.ws === ws) {
          listCtrl.ws = null;
        }
        stopTimers(listCtrl);
        if (disposed || currentUserId !== targetUserId || currentListId !== targetListId) return;

        const code = typeof event?.code === "number" ? event.code : 1006;
        if (isTerminalSyncCloseCode(code)) {
          listCtrl.terminated = true;
          listCtrl.downSinceMs = null;
          if (code === 4401) {
            userCtrl.terminated = true;
            userCtrl.downSinceMs = null;
            closeSocket(userCtrl);
            options.onSessionRevoked?.();
          } else {
            invalidateListQueries(targetListId);
            invalidateUserLists(targetListId);
            options.onListRemoved?.(targetListId, code);
          }
          syncReconnectingIndicator();
          return;
        }

        scheduleReconnect(listCtrl, () => void connectListChannel());
      };

      const onError = () => {
        if (listCtrl.downSinceMs === null && !listCtrl.terminated) {
          listCtrl.downSinceMs = Date.now();
          syncReconnectingIndicator();
        }
      };

      ws.onopen = onOpen;
      ws.onmessage = onMessage as (e: MessageEvent) => void;
      ws.onclose = onClose as (e: CloseEvent) => void;
      ws.onerror = onError;
    } finally {
      listCtrl.connecting = false;
    }
  };

  const connectUserChannel = async () => {
    const targetUserId = currentUserId;
    if (!targetUserId || !canConnect() || userCtrl.terminated) return;
    if (userCtrl.connecting || (userCtrl.ws && userCtrl.ws.readyState <= 1)) return;

    userCtrl.connecting = true;
    try {
      const token = await resolveVerifiedAccessToken(targetUserId);
      if (disposed || currentUserId !== targetUserId || !canConnect() || userCtrl.terminated) {
        return;
      }
      if (!token) {
        scheduleReconnect(userCtrl, () => void connectUserChannel());
        return;
      }

      const clientId = options.getClientId();
      const query = new URLSearchParams({ clientId });
      const url = `${options.wsBaseUrl}/api/v1/sync/ws?${query.toString()}`;

      let ws: WebSocket;
      try {
        ws = createWs(url, {
          Authorization: `Bearer ${token}`,
          [X_SYNX_CLIENT_ID_HEADER]: clientId,
        });
      } catch {
        scheduleReconnect(userCtrl, () => void connectUserChannel());
        return;
      }
      userCtrl.ws = ws;

      const onOpen = () => {
        if (disposed || userCtrl.ws !== ws) return;
        isOnline = true;
        userCtrl.attempt = 0;
        userCtrl.downSinceMs = null;
        syncReconnectingIndicator();
        stopTimers(userCtrl);
        userCtrl.heartbeatTimer = setInterval(() => {
          if (ws.readyState === 1) {
            try {
              ws.send("ping");
            } catch {
              // Close handler will reconnect
            }
          }
        }, SYNC_HEARTBEAT_INTERVAL_MS);
      };

      const onMessage = (event: { data: unknown }) => {
        if (disposed || userCtrl.ws !== ws) return;
        const parsed = parseSyncServerEvent(event.data);
        if (!parsed) return;

        if (parsed.type === "connected" && "channel" in parsed && parsed.channel === "user") {
          if (userCtrl.hasConnectedOnce) {
            invalidateUserLists();
          }
          userCtrl.hasConnectedOnce = true;
          return;
        }

        if (
          parsed.type === "lists_changed" ||
          parsed.type === "delete_requests_changed" ||
          parsed.type === "list_archived"
        ) {
          if (parsed.actorClientId && parsed.actorClientId === options.getClientId()) {
            return;
          }
          scheduleDebouncedInvalidate(`user:${parsed.type}:${parsed.listId ?? ""}`, () =>
            invalidateUserLists(parsed.listId)
          );
          return;
        }

        if (parsed.type === "session_revoked") {
          userCtrl.terminated = true;
          listCtrl.terminated = true;
          closeSocket(userCtrl);
          closeSocket(listCtrl);
          syncReconnectingIndicator();
          options.onSessionRevoked?.();
        }
      };

      const onClose = (event: { code?: number }) => {
        if (userCtrl.ws === ws) {
          userCtrl.ws = null;
        }
        stopTimers(userCtrl);
        if (disposed || currentUserId !== targetUserId) return;

        const code = typeof event?.code === "number" ? event.code : 1006;
        if (isTerminalSyncCloseCode(code)) {
          userCtrl.terminated = true;
          userCtrl.downSinceMs = null;
          if (code === 4401) {
            listCtrl.terminated = true;
            listCtrl.downSinceMs = null;
            closeSocket(listCtrl);
            options.onSessionRevoked?.();
          }
          syncReconnectingIndicator();
          return;
        }

        scheduleReconnect(userCtrl, () => void connectUserChannel());
      };

      const onError = () => {
        if (userCtrl.downSinceMs === null && !userCtrl.terminated) {
          userCtrl.downSinceMs = Date.now();
          syncReconnectingIndicator();
        }
      };

      ws.onopen = onOpen;
      ws.onmessage = onMessage as (e: MessageEvent) => void;
      ws.onclose = onClose as (e: CloseEvent) => void;
      ws.onerror = onError;
    } finally {
      userCtrl.connecting = false;
    }
  };

  const connectActiveChannels = () => {
    if (!canConnect()) return;
    if (currentListId) void connectListChannel();
    if (currentUserId) void connectUserChannel();
  };

  return {
    setSession(next: { userId: string | null; listId: string | null }) {
      const userChanged = next.userId !== currentUserId;
      const listChanged = next.listId !== currentListId;

      if (userChanged) {
        resetChannel(userCtrl);
        lastSeenRevisionByListId.clear();
        for (const timer of pendingInvalidationTimers.values()) {
          clearTimeout(timer);
        }
        pendingInvalidationTimers.clear();
        currentUserId = next.userId;
      }

      if (userChanged || listChanged) {
        resetChannel(listCtrl);
        currentListId = next.listId;
      }

      syncReconnectingIndicator();
      connectActiveChannels();
    },

    handleAppStateChange(nextState: AppStateStatus) {
      const active = nextState === "active";
      if (active === isForeground) return;
      isForeground = active;
      if (!active) {
        closeSocket(listCtrl);
        closeSocket(userCtrl);
        listCtrl.downSinceMs = null;
        userCtrl.downSinceMs = null;
        syncReconnectingIndicator();
        return;
      }

      listCtrl.attempt = 0;
      userCtrl.attempt = 0;
      stopTimers(listCtrl);
      stopTimers(userCtrl);
      connectActiveChannels();
      void options.onDrainOutbox?.();
    },

    handleNetworkChange(nextOnline: boolean) {
      const wasOffline = !isOnline;
      isOnline = nextOnline;
      if (!nextOnline) return;
      if (wasOffline) {
        listCtrl.attempt = 0;
        userCtrl.attempt = 0;
        stopTimers(listCtrl);
        stopTimers(userCtrl);
        connectActiveChannels();
        void options.onDrainOutbox?.();
      }
    },

    dispose() {
      disposed = true;
      if (statusDelayTimer !== null) {
        clearTimeout(statusDelayTimer);
        statusDelayTimer = null;
      }
      for (const timer of pendingInvalidationTimers.values()) {
        clearTimeout(timer);
      }
      pendingInvalidationTimers.clear();
      closeSocket(listCtrl);
      closeSocket(userCtrl);
    },
  };
}

export interface UseMobileRealtimeSyncOptions {
  enabled: boolean;
  userId: string | null;
  activeListId: string | null;
  queryClient: QueryClient;
  onListRemoved?: (listId: string, reasonCode?: number) => void;
  onSessionRevoked?: () => void;
}

export function useMobileRealtimeSync({
  enabled,
  userId,
  activeListId,
  queryClient,
  onListRemoved,
  onSessionRevoked,
}: UseMobileRealtimeSyncOptions): { syncStatusText: string | null } {
  const [hasQueuedSaves, setHasQueuedSaves] = useState(false);
  const [isReconnectingSlow, setIsReconnectingSlow] = useState(false);
  const callbacksRef = useRef({ onListRemoved, onSessionRevoked });
  useEffect(() => {
    callbacksRef.current = { onListRemoved, onSessionRevoked };
  });

  const controllerRef = useRef<ReturnType<typeof createMobileRealtimeSyncController> | null>(
    null
  );

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const controller = createMobileRealtimeSyncController({
      queryClient,
      wsBaseUrl: buildSyncWsBaseUrl(),
      getClientId: getMobileSyncClientId,
      getAccessToken: getActiveBearerToken,
      getActiveAccountId,
      onDrainOutbox: () =>
        drainOfflineOutbox(queryClient, {
          syncWidgets: () => syncAllWidgets(queryClient, { flushPendingUndo: true }),
        }),
      onListRemoved: (listId, code) => callbacksRef.current.onListRemoved?.(listId, code),
      onSessionRevoked: () => callbacksRef.current.onSessionRevoked?.(),
      onStatusChange: ({ isReconnectingSlow: slow }) => setIsReconnectingSlow(slow),
    });
    controllerRef.current = controller;

    const appStateSub = AppState.addEventListener("change", (nextState) => {
      controller.handleAppStateChange(nextState);
    });
    const networkUnsub = subscribeMobileNetworkStatus((online) => {
      controller.handleNetworkChange(online);
    });

    return () => {
      appStateSub.remove();
      networkUnsub();
      controller.dispose();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, [enabled, queryClient]);

  useEffect(() => {
    if (!enabled || !controllerRef.current) return;
    controllerRef.current.setSession({
      userId,
      listId: activeListId,
    });
  }, [enabled, userId, activeListId]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let cancelled = false;
    const syncOutboxCount = () => {
      void readOfflineOutboxOps().then((ops) => {
        if (!cancelled) {
          setHasQueuedSaves(ops.length > 0);
        }
      });
    };
    syncOutboxCount();
    const unsubOutbox = subscribeOfflineOutbox((count) => {
      if (!cancelled) {
        setHasQueuedSaves(count > 0);
      }
    });
    return () => {
      cancelled = true;
      unsubOutbox();
    };
  }, [enabled]);

  return {
    syncStatusText: enabled
      ? resolveMobileSyncStatusText({
          hasQueuedSaves,
          isReconnectingSlow,
        })
      : null,
  };
}

/**
 * Best-effort probe used when `user:{userId}` receives 4401 `session_revoked` so
 * `apiClient`'s 401 refresh/revocation path confirms whether to sign out.
 */
export async function verifyMobileSessionAfterRevoke(): Promise<void> {
  try {
    await apiClient.get("/api/v1/lists", { timeout: 5000 });
  } catch {
    // 401 interceptor handles sign-out if refresh fails or session is revoked
  }
}
