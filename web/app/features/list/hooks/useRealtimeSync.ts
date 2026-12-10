import { useEffect, useRef, useState } from "react";
import { useRevalidator } from "react-router";
import {
  SYNC_HEARTBEAT_INTERVAL_MS,
  SYNC_RECONNECTING_STATUS_DELAY_MS,
  SYNC_REVALIDATE_DEBOUNCE_MS,
  SYNC_STATUS_OFFLINE_TEXT,
  SYNC_STATUS_RECONNECTING_TEXT,
  SYNC_WS_CLOSE_NORMAL,
  computeSyncReconnectDelayMs,
  isTerminalSyncCloseCode,
  parseSyncServerEvent,
} from "@synx/shared";
import { getWebSyncClientId } from "../realtime-client-id";

export interface UseRealtimeSyncOptions {
  enabled: boolean;
  isLoggedIn: boolean;
  userId?: string;
  activeListId?: string;
  activeListRevision?: number;
  isSharedServerList: boolean;
  hasQueuedSaves?: boolean;
}

export interface UseRealtimeSyncResult {
  syncStatusText: string | null;
  isOnline: boolean;
}

interface ChannelController {
  ws: WebSocket | null;
  attempt: number;
  terminated: boolean;
  hasConnectedOnce: boolean;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  heartbeatTimer: ReturnType<typeof setInterval> | null;
  downSinceMs: number | null;
}

function createChannelController(): ChannelController {
  return {
    ws: null,
    attempt: 0,
    terminated: false,
    hasConnectedOnce: false,
    reconnectTimer: null,
    heartbeatTimer: null,
    downSinceMs: null,
  };
}

function buildWsBaseOrigin(): string {
  if (typeof window === "undefined") return "";
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}`;
}

export function resolveWebSyncStatusText(input: {
  isOnline: boolean;
  hasQueuedSaves: boolean;
  isReconnectingSlow: boolean;
}): string | null {
  if (!input.isOnline && input.hasQueuedSaves) {
    return SYNC_STATUS_OFFLINE_TEXT;
  }
  if (input.isReconnectingSlow) {
    return SYNC_STATUS_RECONNECTING_TEXT;
  }
  return null;
}

/**
 * Subscribes to `list:{activeListId}` (when signed in or viewing a shared D1 list)
 * and `user:{userId}` (when signed in) via `ListSyncDO` while the tab is visible.
 */
export function useRealtimeSync({
  enabled,
  isLoggedIn,
  userId,
  activeListId,
  activeListRevision,
  isSharedServerList,
  hasQueuedSaves = false,
}: UseRealtimeSyncOptions): UseRealtimeSyncResult {
  const revalidator = useRevalidator();
  const revalidatorRef = useRef(revalidator);
  useEffect(() => {
    revalidatorRef.current = revalidator;
  });

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine !== false : true
  );
  const [isReconnectingSlow, setIsReconnectingSlow] = useState(false);

  const lastSeenRevisionRef = useRef<{ listId: string; revision: number } | null>(null);
  useEffect(() => {
    if (!activeListId || typeof activeListRevision !== "number") return;
    lastSeenRevisionRef.current = {
      listId: activeListId,
      revision: activeListRevision,
    };
  }, [activeListId, activeListRevision]);

  const listSubscribeEnabled =
    enabled && Boolean(activeListId) && (isLoggedIn || isSharedServerList);
  const userSubscribeEnabled = enabled && isLoggedIn && Boolean(userId);

  useEffect(() => {
    if (typeof window === "undefined" || typeof WebSocket === "undefined") {
      return;
    }
    if (!listSubscribeEnabled && !userSubscribeEnabled) {
      return;
    }

    const clientId = getWebSyncClientId();
    const listCtrl = createChannelController();
    const userCtrl = createChannelController();
    let revalidateTimer: ReturnType<typeof setTimeout> | null = null;
    let statusDelayTimer: ReturnType<typeof setTimeout> | null = null;
    let unmounted = false;

    const clearRevalidateTimer = () => {
      if (revalidateTimer !== null) {
        clearTimeout(revalidateTimer);
        revalidateTimer = null;
      }
    };

    const runRevalidate = () => {
      if (unmounted) return;
      if (revalidatorRef.current.state === "idle") {
        void revalidatorRef.current.revalidate();
      } else {
        scheduleRevalidate();
      }
    };

    const scheduleRevalidate = () => {
      if (unmounted) return;
      clearRevalidateTimer();
      revalidateTimer = setTimeout(() => {
        revalidateTimer = null;
        runRevalidate();
      }, SYNC_REVALIDATE_DEBOUNCE_MS);
    };

    const stopChannelTimers = (ctrl: ChannelController) => {
      if (ctrl.reconnectTimer !== null) {
        clearTimeout(ctrl.reconnectTimer);
        ctrl.reconnectTimer = null;
      }
      if (ctrl.heartbeatTimer !== null) {
        clearInterval(ctrl.heartbeatTimer);
        ctrl.heartbeatTimer = null;
      }
    };

    const closeChannel = (ctrl: ChannelController, code = SYNC_WS_CLOSE_NORMAL) => {
      stopChannelTimers(ctrl);
      const socket = ctrl.ws;
      ctrl.ws = null;
      if (socket && socket.readyState !== WebSocket.CLOSED && socket.readyState !== WebSocket.CLOSING) {
        try {
          socket.close(code, "Client closing");
        } catch {
          // Ignore close failures
        }
      }
    };

    const syncReconnectingIndicator = () => {
      if (unmounted) return;
      if (statusDelayTimer !== null) {
        clearTimeout(statusDelayTimer);
        statusDelayTimer = null;
      }
      const earliestDown = [
        listSubscribeEnabled && !listCtrl.terminated ? listCtrl.downSinceMs : null,
        userSubscribeEnabled && !userCtrl.terminated ? userCtrl.downSinceMs : null,
      ]
        .filter((v): v is number => v !== null)
        .reduce<number | null>((min, v) => (min === null || v < min ? v : min), null);

      if (earliestDown === null) {
        setIsReconnectingSlow(false);
        return;
      }
      const elapsed = Date.now() - earliestDown;
      if (elapsed >= SYNC_RECONNECTING_STATUS_DELAY_MS) {
        setIsReconnectingSlow(true);
        return;
      }
      statusDelayTimer = setTimeout(() => {
        statusDelayTimer = null;
        syncReconnectingIndicator();
      }, SYNC_RECONNECTING_STATUS_DELAY_MS - elapsed);
    };

    const isVisibleAndOnline = () =>
      (typeof document === "undefined" || document.visibilityState === "visible") &&
      (typeof navigator === "undefined" || navigator.onLine !== false);

    const scheduleReconnect = (ctrl: ChannelController, connectFn: () => void) => {
      if (unmounted || ctrl.terminated || !isVisibleAndOnline()) return;
      if (ctrl.reconnectTimer !== null) return;
      if (ctrl.downSinceMs === null) {
        ctrl.downSinceMs = Date.now();
        syncReconnectingIndicator();
      }
      const delayMs = computeSyncReconnectDelayMs(ctrl.attempt);
      ctrl.attempt += 1;
      ctrl.reconnectTimer = setTimeout(() => {
        ctrl.reconnectTimer = null;
        connectFn();
      }, delayMs);
    };

    const connectListChannel = () => {
      if (
        unmounted ||
        !listSubscribeEnabled ||
        !activeListId ||
        listCtrl.terminated ||
        !isVisibleAndOnline()
      ) {
        return;
      }
      if (listCtrl.ws && listCtrl.ws.readyState <= WebSocket.OPEN) {
        return;
      }

      const lastSeen =
        lastSeenRevisionRef.current?.listId === activeListId
          ? lastSeenRevisionRef.current.revision
          : undefined;
      const params = new URLSearchParams({ clientId });
      if (typeof lastSeen === "number") {
        params.set("lastSeenRevision", String(lastSeen));
      }
      const url = `${buildWsBaseOrigin()}/api/v1/lists/${encodeURIComponent(activeListId)}/ws?${params.toString()}`;

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        scheduleReconnect(listCtrl, connectListChannel);
        return;
      }
      listCtrl.ws = ws;

      ws.addEventListener("open", () => {
        if (unmounted || listCtrl.ws !== ws) return;
        listCtrl.attempt = 0;
        listCtrl.downSinceMs = null;
        syncReconnectingIndicator();
        stopChannelTimers(listCtrl);
        listCtrl.heartbeatTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            try {
              ws.send("ping");
            } catch {
              // Close handler will reconnect
            }
          }
        }, SYNC_HEARTBEAT_INTERVAL_MS);
      });

      ws.addEventListener("message", (event) => {
        if (unmounted || listCtrl.ws !== ws) return;
        const parsed = parseSyncServerEvent(event.data);
        if (!parsed) return;

        if (parsed.type === "connected" && "listId" in parsed) {
          const prevSeen =
            lastSeenRevisionRef.current?.listId === parsed.listId
              ? lastSeenRevisionRef.current.revision
              : null;
          const moved = prevSeen !== null && parsed.revision !== prevSeen;
          lastSeenRevisionRef.current = {
            listId: parsed.listId,
            revision: parsed.revision,
          };
          if (parsed.catchUpNeeded || moved) {
            scheduleRevalidate();
          }
          listCtrl.hasConnectedOnce = true;
          return;
        }

        if (parsed.type === "list_updated") {
          const prevSeen =
            lastSeenRevisionRef.current?.listId === parsed.listId
              ? lastSeenRevisionRef.current.revision
              : null;
          if (prevSeen === null || parsed.revision > prevSeen) {
            lastSeenRevisionRef.current = {
              listId: parsed.listId,
              revision: parsed.revision,
            };
          }
          if (parsed.actorClientId && parsed.actorClientId === clientId) {
            return;
          }
          scheduleRevalidate();
          return;
        }

        if (parsed.type === "list_deleted" || parsed.type === "access_revoked") {
          listCtrl.terminated = true;
          closeChannel(listCtrl);
          syncReconnectingIndicator();
          clearRevalidateTimer();
          runRevalidate();
        }
      });

      ws.addEventListener("close", (event) => {
        if (listCtrl.ws === ws) {
          listCtrl.ws = null;
        }
        stopChannelTimers(listCtrl);
        if (unmounted) return;

        if (isTerminalSyncCloseCode(event.code)) {
          listCtrl.terminated = true;
          listCtrl.downSinceMs = null;
          if (event.code === 4401) {
            userCtrl.terminated = true;
            userCtrl.downSinceMs = null;
            closeChannel(userCtrl);
          }
          syncReconnectingIndicator();
          clearRevalidateTimer();
          runRevalidate();
          return;
        }

        scheduleReconnect(listCtrl, connectListChannel);
      });

      ws.addEventListener("error", () => {
        if (listCtrl.downSinceMs === null && !listCtrl.terminated) {
          listCtrl.downSinceMs = Date.now();
          syncReconnectingIndicator();
        }
      });
    };

    const connectUserChannel = () => {
      if (unmounted || !userSubscribeEnabled || userCtrl.terminated || !isVisibleAndOnline()) {
        return;
      }
      if (userCtrl.ws && userCtrl.ws.readyState <= WebSocket.OPEN) {
        return;
      }

      const params = new URLSearchParams({ clientId });
      const url = `${buildWsBaseOrigin()}/api/v1/sync/ws?${params.toString()}`;

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        scheduleReconnect(userCtrl, connectUserChannel);
        return;
      }
      userCtrl.ws = ws;

      ws.addEventListener("open", () => {
        if (unmounted || userCtrl.ws !== ws) return;
        userCtrl.attempt = 0;
        userCtrl.downSinceMs = null;
        syncReconnectingIndicator();
        stopChannelTimers(userCtrl);
        userCtrl.heartbeatTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            try {
              ws.send("ping");
            } catch {
              // Close handler will reconnect
            }
          }
        }, SYNC_HEARTBEAT_INTERVAL_MS);
      });

      ws.addEventListener("message", (event) => {
        if (unmounted || userCtrl.ws !== ws) return;
        const parsed = parseSyncServerEvent(event.data);
        if (!parsed) return;

        if (parsed.type === "connected" && "channel" in parsed && parsed.channel === "user") {
          if (userCtrl.hasConnectedOnce) {
            scheduleRevalidate();
          }
          userCtrl.hasConnectedOnce = true;
          return;
        }

        if (
          parsed.type === "lists_changed" ||
          parsed.type === "delete_requests_changed" ||
          parsed.type === "list_archived"
        ) {
          if (parsed.actorClientId && parsed.actorClientId === clientId) {
            return;
          }
          scheduleRevalidate();
          return;
        }

        if (parsed.type === "session_revoked") {
          userCtrl.terminated = true;
          listCtrl.terminated = true;
          closeChannel(userCtrl);
          closeChannel(listCtrl);
          syncReconnectingIndicator();
          clearRevalidateTimer();
          runRevalidate();
        }
      });

      ws.addEventListener("close", (event) => {
        if (userCtrl.ws === ws) {
          userCtrl.ws = null;
        }
        stopChannelTimers(userCtrl);
        if (unmounted) return;

        if (isTerminalSyncCloseCode(event.code)) {
          userCtrl.terminated = true;
          userCtrl.downSinceMs = null;
          if (event.code === 4401) {
            listCtrl.terminated = true;
            listCtrl.downSinceMs = null;
            closeChannel(listCtrl);
          }
          syncReconnectingIndicator();
          clearRevalidateTimer();
          runRevalidate();
          return;
        }

        scheduleReconnect(userCtrl, connectUserChannel);
      });

      ws.addEventListener("error", () => {
        if (userCtrl.downSinceMs === null && !userCtrl.terminated) {
          userCtrl.downSinceMs = Date.now();
          syncReconnectingIndicator();
        }
      });
    };

    const connectActiveChannels = () => {
      if (!isVisibleAndOnline()) return;
      if (listSubscribeEnabled) connectListChannel();
      if (userSubscribeEnabled) connectUserChannel();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        closeChannel(listCtrl);
        closeChannel(userCtrl);
        listCtrl.downSinceMs = null;
        userCtrl.downSinceMs = null;
        syncReconnectingIndicator();
      } else if (document.visibilityState === "visible") {
        listCtrl.attempt = 0;
        userCtrl.attempt = 0;
        stopChannelTimers(listCtrl);
        stopChannelTimers(userCtrl);
        connectActiveChannels();
      }
    };

    const handleOnline = () => {
      setIsOnline(true);
      listCtrl.attempt = 0;
      userCtrl.attempt = 0;
      stopChannelTimers(listCtrl);
      stopChannelTimers(userCtrl);
      connectActiveChannels();
      scheduleRevalidate();
    };

    const handleOffline = () => {
      setIsOnline(false);
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    connectActiveChannels();

    return () => {
      unmounted = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      clearRevalidateTimer();
      if (statusDelayTimer !== null) {
        clearTimeout(statusDelayTimer);
        statusDelayTimer = null;
      }
      closeChannel(listCtrl);
      closeChannel(userCtrl);
    };
  }, [listSubscribeEnabled, userSubscribeEnabled, activeListId, userId]);

  const syncStatusText = resolveWebSyncStatusText({
    isOnline,
    hasQueuedSaves,
    isReconnectingSlow:
      (listSubscribeEnabled || userSubscribeEnabled) && isReconnectingSlow,
  });

  return { syncStatusText, isOnline };
}
