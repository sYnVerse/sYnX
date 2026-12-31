import { useCallback, useEffect, useRef, useState } from 'react';
import { useRevalidator } from 'react-router';
import {
  API_ENDPOINTS,
  SYNC_HEARTBEAT_INTERVAL_MS,
  SYNC_MAX_CONSECUTIVE_FAILURES_BEFORE_PROBE,
  SYNC_RECONNECTING_STATUS_DELAY_MS,
  SYNC_REVALIDATE_DEBOUNCE_MS,
  SYNC_STATUS_OFFLINE_TEXT,
  SYNC_STATUS_RECONNECTING_TEXT,
  SYNC_WS_CLOSE_NORMAL,
  computeSyncReconnectDelayMs,
  isTerminalSyncCloseCode,
  isTerminalSyncProbeStatus,
  parseSyncServerEvent,
  type ApiEndpoint,
  type UserSettingsSyncScope,
} from '@synx/shared';
import { callWebApi } from '~/lib/api-client';
import { getWebSyncClientId } from '../realtime-client-id';

export const GOOGLE_TASKS_CHANGED_EVENT = 'synx:google-tasks-changed';
export const USER_SETTINGS_CHANGED_EVENT = 'synx:user-settings-changed';

function emitWebGoogleTasksChanged(callback: (() => void) | undefined): void {
  callback?.();
  if (typeof window === 'undefined') return;
  if (typeof window.dispatchEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent(GOOGLE_TASKS_CHANGED_EVENT));
}

function emitWebUserSettingsChanged(
  scope: UserSettingsSyncScope,
  callback: ((scope: UserSettingsSyncScope) => void) | undefined,
): void {
  callback?.(scope);
  if (typeof window === 'undefined') return;
  if (typeof window.dispatchEvent !== 'function') return;
  window.dispatchEvent(new CustomEvent(USER_SETTINGS_CHANGED_EVENT, { detail: { scope } }));
}

export interface UseRealtimeSyncOptions {
  enabled: boolean;
  isLoggedIn: boolean;
  userId?: string;
  activeListId?: string;
  activeListRevision?: number;
  isSharedServerList: boolean;
  hasQueuedSaves?: boolean;
  onExternalSyncReason?: (reason: string, listId?: string) => void;
  onGoogleTasksChanged?: () => void;
  onUserSettingsChanged?: (scope: UserSettingsSyncScope) => void;
}

export interface UseRealtimeSyncResult {
  syncStatusText: string | null;
  isOnline: boolean;
}

interface ChannelController {
  ws: WebSocket | null;
  attempt: number;
  consecutiveFailures: number;
  hasProbed: boolean;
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
    consecutiveFailures: 0,
    hasProbed: false,
    terminated: false,
    hasConnectedOnce: false,
    reconnectTimer: null,
    heartbeatTimer: null,
    downSinceMs: null,
  };
}

function stopChannelTimers(ctrl: ChannelController): void {
  if (ctrl.reconnectTimer !== null) {
    clearTimeout(ctrl.reconnectTimer);
    ctrl.reconnectTimer = null;
  }
  if (ctrl.heartbeatTimer !== null) {
    clearInterval(ctrl.heartbeatTimer);
    ctrl.heartbeatTimer = null;
  }
}

function closeChannel(ctrl: ChannelController, code = SYNC_WS_CLOSE_NORMAL): void {
  stopChannelTimers(ctrl);
  const socket = ctrl.ws;
  ctrl.ws = null;
  if (socket && socket.readyState !== WebSocket.CLOSED && socket.readyState !== WebSocket.CLOSING) {
    try {
      socket.close(code, 'Client closing');
    } catch {
      // Ignore close failures
    }
  }
}

function resetChannelForResume(ctrl: ChannelController): void {
  ctrl.attempt = 0;
  ctrl.consecutiveFailures = 0;
  ctrl.hasProbed = false;
  stopChannelTimers(ctrl);
}

function isVisibleAndOnline(): boolean {
  return (
    (typeof document === 'undefined' || document.visibilityState === 'visible') &&
    (typeof navigator === 'undefined' || navigator.onLine)
  );
}

function startHeartbeat(ctrl: ChannelController, ws: WebSocket): void {
  stopChannelTimers(ctrl);
  ctrl.heartbeatTimer = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send('ping');
      } catch {
        // Close handler will reconnect
      }
    }
  }, SYNC_HEARTBEAT_INTERVAL_MS);
}

function scheduleCtrlReconnect(
  ctrl: ChannelController,
  isEffectActive: () => boolean,
  onStatusSync: () => void,
  connectFn: () => void,
): void {
  if (!isEffectActive() || ctrl.terminated || !isVisibleAndOnline()) return;
  if (ctrl.reconnectTimer !== null) return;
  if (ctrl.downSinceMs === null) {
    ctrl.downSinceMs = Date.now();
    onStatusSync();
  }
  const delayMs = computeSyncReconnectDelayMs(ctrl.attempt);
  ctrl.attempt += 1;
  ctrl.reconnectTimer = setTimeout(() => {
    ctrl.reconnectTimer = null;
    connectFn();
  }, delayMs);
}

async function handleNonTerminalChannelClose(params: {
  ctrl: ChannelController;
  siblingCtrl: ChannelController;
  probeEndpoint: ApiEndpoint;
  isEffectActive: () => boolean;
  onStatusSync: () => void;
  onRevalidate: () => void;
  onReconnect: () => void;
}): Promise<void> {
  const {
    ctrl,
    siblingCtrl,
    probeEndpoint,
    isEffectActive,
    onStatusSync,
    onRevalidate,
    onReconnect,
  } = params;
  ctrl.consecutiveFailures += 1;
  if (ctrl.consecutiveFailures >= SYNC_MAX_CONSECUTIVE_FAILURES_BEFORE_PROBE && !ctrl.hasProbed) {
    ctrl.hasProbed = true;
    if (ctrl.downSinceMs === null) {
      ctrl.downSinceMs = Date.now();
      onStatusSync();
    }
    const status = await probeEndpointStatus(probeEndpoint);
    if (!isEffectActive() || ctrl.terminated) return;
    if (typeof status === 'number' && isTerminalSyncProbeStatus(status)) {
      ctrl.terminated = true;
      ctrl.downSinceMs = null;
      if (status === 401) {
        siblingCtrl.terminated = true;
        siblingCtrl.downSinceMs = null;
        closeChannel(siblingCtrl);
      }
      onStatusSync();
      if (status !== 429) {
        onRevalidate();
      }
      return;
    }
  }
  onReconnect();
}

function computeEarliestDownMs(
  listEnabled: boolean,
  userEnabled: boolean,
  listCtrl: ChannelController,
  userCtrl: ChannelController,
): number | null {
  const candidates = [
    listEnabled && !listCtrl.terminated ? listCtrl.downSinceMs : null,
    userEnabled && !userCtrl.terminated ? userCtrl.downSinceMs : null,
  ].filter((v): v is number => v !== null);
  return candidates.length > 0 ? Math.min(...candidates) : null;
}

function buildWsBaseOrigin(): string {
  if (typeof window === 'undefined') return '';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}`;
}

async function probeEndpointStatus(endpoint: ApiEndpoint): Promise<number | null> {
  if (typeof fetch !== 'function') return null;
  try {
    const res = await callWebApi(endpoint, {
      credentials: 'same-origin',
    });
    return res.status;
  } catch {
    return null;
  }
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

type SyncServerEventParsed = NonNullable<ReturnType<typeof parseSyncServerEvent>>;

interface WebUserChannelEventContext {
  parsed: SyncServerEventParsed;
  clientId: string;
  userCtrl: ChannelController;
  listCtrl: ChannelController;
  onGoogleTasksChanged: (() => void) | undefined;
  onUserSettingsChanged: ((scope: UserSettingsSyncScope) => void) | undefined;
  onExternalSyncReason: ((reason: string, listId?: string) => void) | undefined;
  scheduleRevalidate: () => void;
  syncReconnectingIndicator: () => void;
  clearRevalidateTimer: () => void;
  runRevalidate: () => Promise<void>;
}

function handleWebUserConnectedEvent(ctx: WebUserChannelEventContext): void {
  if (!('channel' in ctx.parsed) || ctx.parsed.channel !== 'user') return;
  if (ctx.userCtrl.hasConnectedOnce) ctx.scheduleRevalidate();
  ctx.userCtrl.hasConnectedOnce = true;
}

function handleWebUserListChangeEvent(ctx: WebUserChannelEventContext): void {
  const { parsed } = ctx;
  if (!('actorClientId' in parsed)) return;
  if (parsed.actorClientId && parsed.actorClientId === ctx.clientId) return;
  if (parsed.type === 'lists_changed' && parsed.reason) {
    ctx.onExternalSyncReason?.(parsed.reason, parsed.listId);
  }
  ctx.scheduleRevalidate();
}

function handleWebUserSessionRevokedEvent(ctx: WebUserChannelEventContext): void {
  ctx.userCtrl.terminated = true;
  ctx.listCtrl.terminated = true;
  ctx.userCtrl.downSinceMs = null;
  ctx.listCtrl.downSinceMs = null;
  closeChannel(ctx.userCtrl);
  closeChannel(ctx.listCtrl);
  ctx.syncReconnectingIndicator();
  ctx.clearRevalidateTimer();
  void ctx.runRevalidate();
}

function handleWebUserSettingsChangedEvent(ctx: WebUserChannelEventContext): void {
  if (ctx.parsed.type !== 'user_settings_changed') return;
  if (ctx.parsed.actorClientId && ctx.parsed.actorClientId === ctx.clientId) return;
  const { scope } = ctx.parsed;
  if (scope === 'integrations' || scope === 'all') {
    emitWebGoogleTasksChanged(ctx.onGoogleTasksChanged);
  }
  emitWebUserSettingsChanged(scope, ctx.onUserSettingsChanged);
  ctx.scheduleRevalidate();
}

const WEB_USER_EVENT_HANDLERS: Partial<
  Record<SyncServerEventParsed['type'], (ctx: WebUserChannelEventContext) => void>
> = {
  connected: handleWebUserConnectedEvent,
  google_tasks_changed: (ctx) => emitWebGoogleTasksChanged(ctx.onGoogleTasksChanged),
  user_settings_changed: handleWebUserSettingsChangedEvent,
  lists_changed: handleWebUserListChangeEvent,
  delete_requests_changed: handleWebUserListChangeEvent,
  list_archived: handleWebUserListChangeEvent,
  session_revoked: handleWebUserSessionRevokedEvent,
};

function handleWebUserChannelEvent(ctx: WebUserChannelEventContext): void {
  WEB_USER_EVENT_HANDLERS[ctx.parsed.type]?.(ctx);
}

function useLatestSyncCallbacks(callbacks: {
  onExternalSyncReason?: (reason: string, listId?: string) => void;
  onGoogleTasksChanged?: () => void;
  onUserSettingsChanged?: (scope: UserSettingsSyncScope) => void;
}) {
  const onExternalSyncReasonRef = useRef(callbacks.onExternalSyncReason);
  const onGoogleTasksChangedRef = useRef(callbacks.onGoogleTasksChanged);
  const onUserSettingsChangedRef = useRef(callbacks.onUserSettingsChanged);
  useEffect(() => {
    onExternalSyncReasonRef.current = callbacks.onExternalSyncReason;
    onGoogleTasksChangedRef.current = callbacks.onGoogleTasksChanged;
    onUserSettingsChangedRef.current = callbacks.onUserSettingsChanged;
  }, [
    callbacks.onExternalSyncReason,
    callbacks.onGoogleTasksChanged,
    callbacks.onUserSettingsChanged,
  ]);
  return { onExternalSyncReasonRef, onGoogleTasksChangedRef, onUserSettingsChangedRef };
}

/**
 * Subscribes to `list:{activeListId}` (when signed in or viewing a shared D1 list)
 * and `user:{userId}` (when signed in) via `ListSyncDO` while the tab is visible.
 * The `user:{userId}` socket stays open across active list switches.
 */
export function useRealtimeSync({
  enabled,
  isLoggedIn,
  userId,
  activeListId,
  activeListRevision,
  isSharedServerList,
  hasQueuedSaves = false,
  onExternalSyncReason,
  onGoogleTasksChanged,
  onUserSettingsChanged,
}: UseRealtimeSyncOptions): UseRealtimeSyncResult {
  const revalidator = useRevalidator();
  const revalidatorRef = useRef(revalidator);
  const { onExternalSyncReasonRef, onGoogleTasksChangedRef, onUserSettingsChangedRef } =
    useLatestSyncCallbacks({ onExternalSyncReason, onGoogleTasksChanged, onUserSettingsChanged });
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [isReconnectingSlow, setIsReconnectingSlow] = useState(false);

  const listSubscribeEnabled =
    enabled && Boolean(activeListId) && (isLoggedIn || isSharedServerList);
  const userSubscribeEnabled = enabled && isLoggedIn && Boolean(userId);

  const lastSeenRevisionRef = useRef<{ listId: string; revision: number } | null>(null);
  const pendingRevisionRef = useRef<{ listId: string; revision: number } | null>(null);
  const listCtrlRef = useRef<ChannelController>(createChannelController());
  const userCtrlRef = useRef<ChannelController>(createChannelController());
  const activeListIdRef = useRef(activeListId);
  const listSubscribeEnabledRef = useRef(listSubscribeEnabled);
  const userSubscribeEnabledRef = useRef(userSubscribeEnabled);
  const statusDelayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revalidateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revalidateRunnerRef = useRef<() => void>(() => {});
  const syncIndicatorRunnerRef = useRef<() => void>(() => {});
  const mountedRef = useRef(true);
  const isUnmountedRef = useRef(false);

  useEffect(() => {
    revalidatorRef.current = revalidator;
    activeListIdRef.current = activeListId;
    listSubscribeEnabledRef.current = listSubscribeEnabled;
    userSubscribeEnabledRef.current = userSubscribeEnabled;
  });

  useEffect(() => {
    if (!activeListId) {
      lastSeenRevisionRef.current = null;
      pendingRevisionRef.current = null;
      return;
    }
    if (typeof activeListRevision !== 'number') {
      if (lastSeenRevisionRef.current?.listId !== activeListId) {
        lastSeenRevisionRef.current = null;
      }
      if (pendingRevisionRef.current?.listId !== activeListId) {
        pendingRevisionRef.current = null;
      }
      return;
    }
    const prev = lastSeenRevisionRef.current;
    if (!prev || prev.listId !== activeListId || activeListRevision >= prev.revision) {
      lastSeenRevisionRef.current = {
        listId: activeListId,
        revision: activeListRevision,
      };
    }
    const pending = pendingRevisionRef.current;
    if (!pending || pending.listId !== activeListId || activeListRevision >= pending.revision) {
      pendingRevisionRef.current = null;
    }
  }, [activeListId, activeListRevision]);

  const clearRevalidateTimer = useCallback(() => {
    if (revalidateTimerRef.current !== null) {
      clearTimeout(revalidateTimerRef.current);
      revalidateTimerRef.current = null;
    }
  }, []);

  const syncReconnectingIndicator = useCallback(() => {
    if (!mountedRef.current) return;
    if (statusDelayTimerRef.current !== null) {
      clearTimeout(statusDelayTimerRef.current);
      statusDelayTimerRef.current = null;
    }
    const earliestDown = computeEarliestDownMs(
      listSubscribeEnabledRef.current,
      userSubscribeEnabledRef.current,
      listCtrlRef.current,
      userCtrlRef.current,
    );

    if (earliestDown === null) {
      setIsReconnectingSlow(false);
      return;
    }
    const elapsed = Date.now() - earliestDown;
    if (elapsed >= SYNC_RECONNECTING_STATUS_DELAY_MS) {
      setIsReconnectingSlow(true);
      return;
    }
    statusDelayTimerRef.current = setTimeout(() => {
      statusDelayTimerRef.current = null;
      syncIndicatorRunnerRef.current();
    }, SYNC_RECONNECTING_STATUS_DELAY_MS - elapsed);
  }, []);

  const runRevalidate = useCallback(async () => {
    if (!mountedRef.current) return;
    if (revalidatorRef.current.state !== 'idle') {
      clearRevalidateTimer();
      revalidateTimerRef.current = setTimeout(() => {
        revalidateTimerRef.current = null;
        revalidateRunnerRef.current();
      }, SYNC_REVALIDATE_DEBOUNCE_MS);
      return;
    }
    const pendingBefore = pendingRevisionRef.current;
    try {
      await Promise.resolve(revalidatorRef.current.revalidate());
    } catch {
      return;
    }
    if (!mountedRef.current) return;
    if (pendingBefore && activeListIdRef.current === pendingBefore.listId) {
      const currentRev =
        lastSeenRevisionRef.current?.listId === pendingBefore.listId
          ? lastSeenRevisionRef.current.revision
          : -1;
      if (pendingBefore.revision > currentRev) {
        lastSeenRevisionRef.current = pendingBefore;
      }
      const currentPending = pendingRevisionRef.current;
      if (
        currentPending &&
        currentPending.listId === pendingBefore.listId &&
        currentPending.revision <= pendingBefore.revision
      ) {
        pendingRevisionRef.current = null;
      }
    }
  }, [clearRevalidateTimer]);

  const scheduleRevalidate = useCallback(() => {
    if (!mountedRef.current) return;
    clearRevalidateTimer();
    revalidateTimerRef.current = setTimeout(() => {
      revalidateTimerRef.current = null;
      void runRevalidate();
    }, SYNC_REVALIDATE_DEBOUNCE_MS);
  }, [clearRevalidateTimer, runRevalidate]);

  useEffect(() => {
    revalidateRunnerRef.current = () => {
      void runRevalidate();
    };
    syncIndicatorRunnerRef.current = syncReconnectingIndicator;
  }, [runRevalidate, syncReconnectingIndicator]);

  const scheduleSyncIndicator = useCallback(() => {
    queueMicrotask(() => {
      if (isUnmountedRef.current) return;
      syncReconnectingIndicator();
    });
  }, [syncReconnectingIndicator]);

  useEffect(() => {
    mountedRef.current = true;
    isUnmountedRef.current = false;
    if (typeof window === 'undefined') {
      return () => {
        mountedRef.current = false;
        isUnmountedRef.current = true;
        closeChannel(listCtrlRef.current);
        closeChannel(userCtrlRef.current);
      };
    }
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      mountedRef.current = false;
      isUnmountedRef.current = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      clearRevalidateTimer();
      if (statusDelayTimerRef.current !== null) {
        clearTimeout(statusDelayTimerRef.current);
        statusDelayTimerRef.current = null;
      }
      closeChannel(listCtrlRef.current);
      closeChannel(userCtrlRef.current);
    };
  }, [clearRevalidateTimer]);

  // User-channel lifecycle: stays open across list switches unless auth or userId changes.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') {
      return undefined;
    }
    if (!userSubscribeEnabled || !userId) {
      const staleUserCtrl = userCtrlRef.current;
      closeChannel(staleUserCtrl);
      staleUserCtrl.downSinceMs = null;
      staleUserCtrl.terminated = false;
      scheduleSyncIndicator();
      return undefined;
    }

    if (userId) {
      // Switching signed-in accounts must tear down and reopen the list socket.
    }
    const clientId = getWebSyncClientId();
    const userCtrl = createChannelController();
    userCtrlRef.current = userCtrl;
    let effectActive = true;

    const scheduleUserReconnect = () =>
      scheduleCtrlReconnect(
        userCtrl,
        () => effectActive,
        syncReconnectingIndicator,
        connectUserChannel,
      );

    const connectUserChannel = () => {
      if (!effectActive || userCtrl.terminated || !isVisibleAndOnline()) return;
      if (userCtrl.ws && userCtrl.ws.readyState <= WebSocket.OPEN) return;

      const params = new URLSearchParams({ clientId });
      const url = `${buildWsBaseOrigin()}/api/v1/sync/ws?${params.toString()}`;

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        scheduleUserReconnect();
        return;
      }
      userCtrl.ws = ws;

      ws.addEventListener('open', () => {
        if (!effectActive || userCtrl.ws !== ws) return;
        resetChannelForResume(userCtrl);
        userCtrl.downSinceMs = null;
        syncReconnectingIndicator();
        startHeartbeat(userCtrl, ws);
      });

      ws.addEventListener('message', (event) => {
        if (!effectActive || userCtrl.ws !== ws) return;
        const parsed = parseSyncServerEvent(event.data);
        if (!parsed) return;

        handleWebUserChannelEvent({
          parsed,
          clientId,
          userCtrl,
          listCtrl: listCtrlRef.current,
          onGoogleTasksChanged: onGoogleTasksChangedRef.current,
          onUserSettingsChanged: onUserSettingsChangedRef.current,
          onExternalSyncReason: onExternalSyncReasonRef.current,
          scheduleRevalidate,
          syncReconnectingIndicator,
          clearRevalidateTimer,
          runRevalidate,
        });
      });

      ws.addEventListener('close', (event) => {
        if (userCtrl.ws !== ws) return;
        userCtrl.ws = null;
        stopChannelTimers(userCtrl);
        if (!effectActive) return;

        if (isTerminalSyncCloseCode(event.code)) {
          userCtrl.terminated = true;
          userCtrl.downSinceMs = null;
          if (event.code === 4401) {
            listCtrlRef.current.terminated = true;
            listCtrlRef.current.downSinceMs = null;
            closeChannel(listCtrlRef.current);
          }
          syncReconnectingIndicator();
          clearRevalidateTimer();
          void runRevalidate();
          return;
        }

        void handleNonTerminalChannelClose({
          ctrl: userCtrl,
          siblingCtrl: listCtrlRef.current,
          probeEndpoint: API_ENDPOINTS.lists.list(),
          isEffectActive: () => effectActive,
          onStatusSync: syncReconnectingIndicator,
          onRevalidate: () => {
            clearRevalidateTimer();
            void runRevalidate();
          },
          onReconnect: scheduleUserReconnect,
        });
      });

      ws.addEventListener('error', () => {
        if (!effectActive || userCtrl.ws !== ws) return;
        if (userCtrl.downSinceMs === null && !userCtrl.terminated) {
          userCtrl.downSinceMs = Date.now();
          syncReconnectingIndicator();
        }
      });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        closeChannel(userCtrl);
        userCtrl.downSinceMs = null;
        syncReconnectingIndicator();
      } else if (document.visibilityState === 'visible' && isVisibleAndOnline()) {
        resetChannelForResume(userCtrl);
        connectUserChannel();
        if (!listSubscribeEnabledRef.current || !userCtrl.hasConnectedOnce) {
          scheduleRevalidate();
        }
      }
    };

    const handleOnline = () => {
      if (!isVisibleAndOnline()) return;
      resetChannelForResume(userCtrl);
      connectUserChannel();
      if (!listSubscribeEnabledRef.current) {
        scheduleRevalidate();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);

    if (isVisibleAndOnline()) {
      connectUserChannel();
    }

    return () => {
      effectActive = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
      closeChannel(userCtrl);
      userCtrl.downSinceMs = null;
      scheduleSyncIndicator();
    };
  }, [
    userSubscribeEnabled,
    userId,
    clearRevalidateTimer,
    runRevalidate,
    scheduleRevalidate,
    scheduleSyncIndicator,
    syncReconnectingIndicator,
    onExternalSyncReasonRef,
    onGoogleTasksChangedRef,
    onUserSettingsChangedRef,
  ]);

  // List-channel lifecycle: reconnects on list switch without disturbing the user socket.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') {
      return undefined;
    }
    if (!listSubscribeEnabled || !activeListId) {
      const staleListCtrl = listCtrlRef.current;
      closeChannel(staleListCtrl);
      staleListCtrl.downSinceMs = null;
      staleListCtrl.terminated = false;
      scheduleSyncIndicator();
      return undefined;
    }

    if (userId) {
      // Switching signed-in accounts must tear down and reopen the list socket.
    }
    const clientId = getWebSyncClientId();
    const listCtrl = createChannelController();
    listCtrlRef.current = listCtrl;
    let effectActive = true;

    const scheduleListReconnect = () =>
      scheduleCtrlReconnect(
        listCtrl,
        () => effectActive,
        syncReconnectingIndicator,
        connectListChannel,
      );

    const connectListChannel = () => {
      if (!effectActive || listCtrl.terminated || !isVisibleAndOnline()) return;
      if (listCtrl.ws && listCtrl.ws.readyState <= WebSocket.OPEN) return;

      const lastSeen =
        lastSeenRevisionRef.current?.listId === activeListId
          ? lastSeenRevisionRef.current.revision
          : undefined;
      const params = new URLSearchParams({ clientId });
      if (typeof lastSeen === 'number') {
        params.set('lastSeenRevision', String(lastSeen));
      }
      const url = `${buildWsBaseOrigin()}/api/v1/lists/${encodeURIComponent(activeListId)}/ws?${params.toString()}`;

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        scheduleListReconnect();
        return;
      }
      listCtrl.ws = ws;

      ws.addEventListener('open', () => {
        if (!effectActive || listCtrl.ws !== ws) return;
        resetChannelForResume(listCtrl);
        listCtrl.downSinceMs = null;
        syncReconnectingIndicator();
        startHeartbeat(listCtrl, ws);
      });

      ws.addEventListener('message', (event) => {
        if (!effectActive || listCtrl.ws !== ws) return;
        const parsed = parseSyncServerEvent(event.data);
        if (!parsed) return;

        if (parsed.type === 'connected' && 'listId' in parsed) {
          const prevSeen =
            lastSeenRevisionRef.current?.listId === parsed.listId
              ? lastSeenRevisionRef.current.revision
              : null;
          const moved = prevSeen !== null && parsed.revision !== prevSeen;
          if (parsed.catchUpNeeded || moved) {
            const existingPending =
              pendingRevisionRef.current?.listId === parsed.listId
                ? pendingRevisionRef.current.revision
                : -1;
            if (parsed.revision > existingPending) {
              pendingRevisionRef.current = {
                listId: parsed.listId,
                revision: parsed.revision,
              };
            }
            scheduleRevalidate();
          } else if (prevSeen === null) {
            lastSeenRevisionRef.current = {
              listId: parsed.listId,
              revision: parsed.revision,
            };
          }
          listCtrl.hasConnectedOnce = true;
          return;
        }

        if (parsed.type === 'list_updated') {
          if (parsed.actorClientId && parsed.actorClientId === clientId) {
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
            return;
          }
          const existingPending =
            pendingRevisionRef.current?.listId === parsed.listId
              ? pendingRevisionRef.current.revision
              : -1;
          if (parsed.revision > existingPending) {
            pendingRevisionRef.current = {
              listId: parsed.listId,
              revision: parsed.revision,
            };
          }
          if (parsed.reason) {
            onExternalSyncReasonRef.current?.(parsed.reason, parsed.listId);
          }
          scheduleRevalidate();
          return;
        }

        if (parsed.type === 'list_deleted' || parsed.type === 'access_revoked') {
          listCtrl.terminated = true;
          closeChannel(listCtrl);
          syncReconnectingIndicator();
          clearRevalidateTimer();
          void runRevalidate();
        }
      });

      ws.addEventListener('close', (event) => {
        if (listCtrl.ws !== ws) return;
        listCtrl.ws = null;
        stopChannelTimers(listCtrl);
        if (!effectActive) return;

        if (isTerminalSyncCloseCode(event.code)) {
          listCtrl.terminated = true;
          listCtrl.downSinceMs = null;
          if (event.code === 4401) {
            userCtrlRef.current.terminated = true;
            userCtrlRef.current.downSinceMs = null;
            closeChannel(userCtrlRef.current);
          }
          syncReconnectingIndicator();
          clearRevalidateTimer();
          void runRevalidate();
          return;
        }

        void handleNonTerminalChannelClose({
          ctrl: listCtrl,
          siblingCtrl: userCtrlRef.current,
          probeEndpoint: API_ENDPOINTS.lists.get(activeListId),
          isEffectActive: () => effectActive,
          onStatusSync: syncReconnectingIndicator,
          onRevalidate: () => {
            clearRevalidateTimer();
            void runRevalidate();
          },
          onReconnect: scheduleListReconnect,
        });
      });

      ws.addEventListener('error', () => {
        if (!effectActive || listCtrl.ws !== ws) return;
        if (listCtrl.downSinceMs === null && !listCtrl.terminated) {
          listCtrl.downSinceMs = Date.now();
          syncReconnectingIndicator();
        }
      });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        closeChannel(listCtrl);
        listCtrl.downSinceMs = null;
        syncReconnectingIndicator();
      } else if (document.visibilityState === 'visible' && isVisibleAndOnline()) {
        resetChannelForResume(listCtrl);
        connectListChannel();
      }
    };

    const handleOnline = () => {
      if (!isVisibleAndOnline()) return;
      resetChannelForResume(listCtrl);
      connectListChannel();
      scheduleRevalidate();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);

    if (isVisibleAndOnline()) {
      connectListChannel();
    }

    return () => {
      effectActive = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
      closeChannel(listCtrl);
      listCtrl.downSinceMs = null;
      scheduleSyncIndicator();
    };
  }, [
    listSubscribeEnabled,
    activeListId,
    userId,
    clearRevalidateTimer,
    runRevalidate,
    scheduleRevalidate,
    scheduleSyncIndicator,
    syncReconnectingIndicator,
    onExternalSyncReasonRef,
  ]);

  const syncStatusText = resolveWebSyncStatusText({
    isOnline,
    hasQueuedSaves,
    isReconnectingSlow: (listSubscribeEnabled || userSubscribeEnabled) && isReconnectingSlow,
  });

  return { syncStatusText, isOnline };
}
