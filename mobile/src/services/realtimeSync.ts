import { useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import * as Network from 'expo-network';
import type { QueryClient } from '@tanstack/react-query';
import {
  API_ENDPOINTS,
  SYNC_HEARTBEAT_INTERVAL_MS,
  SYNC_MAX_CONSECUTIVE_FAILURES_BEFORE_PROBE,
  SYNC_RECONNECTING_STATUS_DELAY_MS,
  SYNC_REVALIDATE_DEBOUNCE_MS,
  SYNC_STATUS_OFFLINE_TEXT,
  SYNC_STATUS_RECONNECTING_TEXT,
  SYNC_WS_CLOSE_NORMAL,
  X_SYNX_CLIENT_ID_HEADER,
  computeSyncReconnectDelayMs,
  isTerminalSyncCloseCode,
  isTerminalSyncProbeStatus,
  parseSyncServerEvent,
  type TodoList,
  type UserSettingsSyncScope,
} from '../shared';
import { tryDecodeMobileJwtUser } from '../shared/mobile-session';
import { callMobileApi } from '../api/callMobileApi';
import {
  buildSyncWsBaseUrl,
  emitMobileNetworkStatus,
  getActiveAccountId,
  getActiveBearerToken,
  getMobileSyncClientId,
  subscribeMobileNetworkStatus,
} from '../api/client';
import { drainOfflineOutbox, readOfflineOutboxOps, subscribeOfflineOutbox } from './offlineOutbox';
import { notifyGoogleTasksChanged, refreshGoogleTasksStatusCache } from './googleTasksSync';
import { notifyUserSettingsChanged } from './userSettingsSync';
import { syncAllWidgets } from './widgetSync';

type MobileWebSocketConstructor = new (
  url: string,
  protocols?: string | string[] | null,
  options?: { headers?: Record<string, string> },
) => WebSocket;

export function openMobileWebSocket(url: string, headers: Record<string, string>): WebSocket {
  const WsCtor = WebSocket as unknown as MobileWebSocketConstructor;
  return new WsCtor(url, undefined, { headers });
}

function emitMobileGoogleTasksChanged(callback: (() => void) | undefined): void {
  notifyGoogleTasksChanged();
  callback?.();
}

function emitMobileUserSettingsChanged(
  scope: UserSettingsSyncScope,
  queryClient: QueryClient,
  options: MobileRealtimeSyncControllerOptions,
): void {
  void queryClient.invalidateQueries({ queryKey: ['user_settings'] });
  void queryClient.invalidateQueries({ queryKey: ['settings'] });
  if (scope === 'integrations' || scope === 'all') {
    emitMobileGoogleTasksChanged(options.onGoogleTasksChanged);
  }
  notifyUserSettingsChanged(scope);
  options.onUserSettingsChanged?.(scope);
}

type MobileUserEventInput = {
  parsed: NonNullable<ReturnType<typeof parseSyncServerEvent>>;
  userCtrl: MobileChannelState;
  listCtrl: MobileChannelState;
  options: MobileRealtimeSyncControllerOptions;
  invalidateUserLists: (listId?: string) => void;
  scheduleDebouncedInvalidate: (key: string, fn: () => void) => void;
  closeSocket: (ctrl: MobileChannelState, code?: number) => void;
  syncReconnectingIndicator: () => void;
};

function handleMobileUserConnected(input: MobileUserEventInput): void {
  if (input.parsed.type !== 'connected' || !('channel' in input.parsed)) return;
  if (input.parsed.channel !== 'user') return;
  if (input.userCtrl.hasConnectedOnce) {
    input.invalidateUserLists();
    emitMobileUserSettingsChanged('all', input.options.queryClient, input.options);
  }
  input.userCtrl.hasConnectedOnce = true;
}

function handleMobileUserListChange(input: MobileUserEventInput): void {
  const { parsed, options } = input;
  if (!('actorClientId' in parsed)) return;
  if (parsed.actorClientId && parsed.actorClientId === options.getClientId()) return;
  const listId = 'listId' in parsed ? parsed.listId : undefined;
  input.scheduleDebouncedInvalidate(`user:${parsed.type}:${listId ?? ''}`, () =>
    input.invalidateUserLists(listId),
  );
  if (parsed.type === 'lists_changed' && parsed.reason) {
    options.onExternalSyncReason?.(parsed.reason, listId);
  }
}

function handleMobileUserSettingsChanged(input: MobileUserEventInput): void {
  const { parsed, options } = input;
  if (parsed.type !== 'user_settings_changed') return;
  if (parsed.actorClientId && parsed.actorClientId === options.getClientId()) return;
  emitMobileUserSettingsChanged(parsed.scope, options.queryClient, options);
}

function handleMobileUserSessionRevoked(input: MobileUserEventInput): void {
  input.userCtrl.terminated = true;
  input.listCtrl.terminated = true;
  input.userCtrl.downSinceMs = null;
  input.listCtrl.downSinceMs = null;
  input.closeSocket(input.userCtrl);
  input.closeSocket(input.listCtrl);
  input.syncReconnectingIndicator();
  input.options.onSessionRevoked?.();
}

const MOBILE_USER_EVENT_HANDLERS: Partial<
  Record<
    NonNullable<ReturnType<typeof parseSyncServerEvent>>['type'],
    (input: MobileUserEventInput) => void
  >
> = {
  connected: handleMobileUserConnected,
  google_tasks_changed: (input) => emitMobileGoogleTasksChanged(input.options.onGoogleTasksChanged),
  user_settings_changed: handleMobileUserSettingsChanged,
  lists_changed: handleMobileUserListChange,
  delete_requests_changed: handleMobileUserListChange,
  list_archived: handleMobileUserListChange,
  session_revoked: handleMobileUserSessionRevoked,
};

function handleMobileUserChannelEvent(input: MobileUserEventInput): void {
  MOBILE_USER_EVENT_HANDLERS[input.parsed.type]?.(input);
}

export function extractRealtimeTokenUserId(token: string): string | null {
  if (token.startsWith('e2e_test_session:')) {
    const payload = token.slice('e2e_test_session:'.length);
    const colon = payload.indexOf(':');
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

export function isNetworkStateOnline(state: {
  isConnected?: boolean | null;
  isInternetReachable?: boolean | null;
}): boolean {
  if (state.isConnected === false || state.isInternetReachable === false) {
    return false;
  }
  return true;
}

export function resolveMobileSyncStatusText(input: {
  hasQueuedSaves: boolean;
  isReconnectingSlow: boolean;
  isOffline?: boolean;
}): string | null {
  if (input.hasQueuedSaves || input.isOffline) {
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
  probeChannel?: (
    channel: 'list' | 'user',
    listId: string | null,
    token: string,
  ) => Promise<number | null>;
  onDrainOutbox?: () => Promise<unknown>;
  onListRemoved?: (listId: string, reasonCode?: number) => void;
  onSessionRevoked?: () => void;
  onExternalSyncReason?: (reason: string, listId?: string) => void;
  onGoogleTasksChanged?: () => void;
  onUserSettingsChanged?: (scope: UserSettingsSyncScope) => void;
  onStatusChange?: (status: { isReconnectingSlow: boolean; isOffline: boolean }) => void;
}

interface MobileChannelState {
  ws: WebSocket | null;
  attempt: number;
  consecutiveFailures: number;
  hasProbed: boolean;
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
    consecutiveFailures: 0,
    hasProbed: false,
    terminated: false,
    hasConnectedOnce: false,
    reconnectTimer: null,
    heartbeatTimer: null,
    downSinceMs: null,
    connecting: false,
  };
}

function buildHttpBaseUrl(wsBaseUrl: string): string {
  if (wsBaseUrl.startsWith('wss://')) {
    return `https://${wsBaseUrl.slice('wss://'.length).replace(/\/+$/, '')}`;
  }
  if (wsBaseUrl.startsWith('ws://')) {
    return `http://${wsBaseUrl.slice('ws://'.length).replace(/\/+$/, '')}`;
  }
  return wsBaseUrl.replace(/\/+$/, '');
}

export function createMobileRealtimeSyncController(options: MobileRealtimeSyncControllerOptions) {
  const createWs = options.createWebSocket ?? openMobileWebSocket;
  const listCtrl = createChannelState();
  const userCtrl = createChannelState();
  const lastSeenRevisionByListId = new Map<string, number>();
  const pendingRevisionByListId = new Map<string, number>();

  let isForeground = AppState.currentState === 'active';
  let isOnline = true;
  let currentUserId: string | null = null;
  let currentListId: string | null = null;
  let disposed = false;
  let statusDelayTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSlowState = false;
  let lastOfflineState = false;
  let outboxDrainInFlight: Promise<unknown> | null = null;
  let outboxDrainStarted = false;
  let pendingTrailingOutboxDrain = false;
  let lastOutboxDrainAtMs = -Infinity;
  const OUTBOX_DRAIN_COOLDOWN_MS = 1_000;
  const pendingInvalidationTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const startOutboxDrain = () => {
    lastOutboxDrainAtMs = Date.now();
    outboxDrainStarted = false;
    const run = Promise.resolve()
      .then(() => {
        outboxDrainStarted = true;
        return options.onDrainOutbox!();
      })
      .catch(() => undefined)
      .finally(() => {
        if (outboxDrainInFlight === run) {
          outboxDrainInFlight = null;
          outboxDrainStarted = false;
          if (pendingTrailingOutboxDrain) {
            pendingTrailingOutboxDrain = false;
            if (!disposed && isForeground && isOnline && (currentUserId || currentListId)) {
              startOutboxDrain();
            }
          }
        }
      });
    outboxDrainInFlight = run;
  };

  const triggerOutboxDrain = (opts?: { scheduleTrailingIfBusy?: boolean }) => {
    if (disposed || !options.onDrainOutbox) return;
    if (outboxDrainInFlight) {
      if (opts?.scheduleTrailingIfBusy && outboxDrainStarted) {
        pendingTrailingOutboxDrain = true;
      }
      return;
    }
    const nowMs = Date.now();
    if (nowMs - lastOutboxDrainAtMs < OUTBOX_DRAIN_COOLDOWN_MS) return;
    startOutboxDrain();
  };

  const handleChannelOpen = (ctrl: MobileChannelState, ws: WebSocket) => {
    const wasRecovering =
      !isOnline || ctrl.attempt > 0 || ctrl.consecutiveFailures > 0 || ctrl.downSinceMs !== null;
    isOnline = true;
    ctrl.attempt = 0;
    ctrl.consecutiveFailures = 0;
    ctrl.hasProbed = false;
    ctrl.downSinceMs = null;
    syncReconnectingIndicator();
    stopTimers(ctrl);
    ctrl.heartbeatTimer = setInterval(() => {
      if (ws.readyState === 1) {
        try {
          ws.send('ping');
        } catch {
          // Close handler will reconnect
        }
      }
    }, SYNC_HEARTBEAT_INTERVAL_MS);
    if (wasRecovering) {
      emitMobileNetworkStatus(true);
      triggerOutboxDrain({ scheduleTrailingIfBusy: true });
    }
  };

  const emitStatus = (slow: boolean, offline: boolean) => {
    if (slow !== lastSlowState || offline !== lastOfflineState) {
      lastSlowState = slow;
      lastOfflineState = offline;
      options.onStatusChange?.({
        isReconnectingSlow: slow,
        isOffline: offline,
      });
    }
  };

  const syncReconnectingIndicator = () => {
    if (disposed) return;
    if (statusDelayTimer !== null) {
      clearTimeout(statusDelayTimer);
      statusDelayTimer = null;
    }
    const offline = isForeground && !isOnline;
    const listActive = Boolean(currentListId) && !listCtrl.terminated;
    const userActive = Boolean(currentUserId) && !userCtrl.terminated;
    const earliestDown = [
      listActive ? listCtrl.downSinceMs : null,
      userActive ? userCtrl.downSinceMs : null,
    ]
      .filter((v): v is number => v !== null)
      .reduce<number | null>((min, v) => (min === null || v < min ? v : min), null);

    if (earliestDown === null || !isForeground) {
      emitStatus(false, offline);
      return;
    }
    const elapsed = Date.now() - earliestDown;
    if (elapsed >= SYNC_RECONNECTING_STATUS_DELAY_MS) {
      emitStatus(true, offline);
      return;
    }
    emitStatus(false, offline);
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
        ws.close(code, 'Client closing');
      } catch {
        // Ignore close errors
      }
    }
  };

  const resetChannel = (ctrl: MobileChannelState) => {
    closeSocket(ctrl);
    ctrl.terminated = false;
    ctrl.attempt = 0;
    ctrl.consecutiveFailures = 0;
    ctrl.hasProbed = false;
    ctrl.hasConnectedOnce = false;
    ctrl.downSinceMs = null;
  };

  const resolveVerifiedAccessToken = async (
    targetUserId: string | null,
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
    void options.queryClient.invalidateQueries({ queryKey: ['todos', listId] });
    void options.queryClient.invalidateQueries({ queryKey: ['list_meta', listId] });
    void options.queryClient.invalidateQueries({ queryKey: ['delete-requests', listId] });
    void options.queryClient.invalidateQueries({ queryKey: ['active_list_todos_preview', listId] });
  };

  const hasActiveObserver = (queryKey: readonly unknown[]): boolean => {
    const query = options.queryClient.getQueryCache().find({ queryKey, exact: true });
    return Boolean(query && query.getObserversCount() > 0 && query.isActive());
  };

  const didQueryFail = (
    after: ReturnType<QueryClient['getQueryState']>,
    prevErrCount: number,
    prevFailCount: number,
  ): boolean =>
    Boolean(
      after?.status === 'error' ||
      (after?.error != null &&
        ((after.errorUpdateCount ?? 0) > prevErrCount ||
          (after.fetchFailureCount ?? 0) > prevFailCount)),
    );

  const didQueryRefetch = (
    after: ReturnType<QueryClient['getQueryState']>,
    prevDataUpdateCount: number,
    prevUpdatedAt: number,
  ): boolean =>
    Boolean(
      after &&
      after.status === 'success' &&
      after.fetchStatus === 'idle' &&
      ((after.dataUpdateCount ?? 0) > prevDataUpdateCount ||
        (after.dataUpdatedAt ?? 0) > prevUpdatedAt),
    );

  const refetchListQueries = async (listId: string) => {
    const todosKey = ['todos', listId] as const;
    const metaKey = ['list_meta', listId] as const;
    const hadActiveTodosObserver = hasActiveObserver(todosKey);
    const hadActiveMetaObserver = hasActiveObserver(metaKey);
    const todosBefore = options.queryClient.getQueryState(todosKey);
    const metaBefore = options.queryClient.getQueryState(metaKey);
    const prevTodosErrCount = todosBefore?.errorUpdateCount ?? 0;
    const prevMetaErrCount = metaBefore?.errorUpdateCount ?? 0;
    const prevTodosFailCount = todosBefore?.fetchFailureCount ?? 0;
    const prevMetaFailCount = metaBefore?.fetchFailureCount ?? 0;
    const prevTodosDataUpdateCount = todosBefore?.dataUpdateCount ?? 0;
    const prevTodosUpdatedAt = todosBefore?.dataUpdatedAt ?? 0;
    const prevMetaDataUpdateCount = metaBefore?.dataUpdateCount ?? 0;
    const prevMetaUpdatedAt = metaBefore?.dataUpdatedAt ?? 0;

    try {
      await Promise.all([
        options.queryClient.invalidateQueries({ queryKey: todosKey }),
        options.queryClient.invalidateQueries({ queryKey: metaKey }),
        options.queryClient.invalidateQueries({ queryKey: ['delete-requests', listId] }),
        options.queryClient.invalidateQueries({ queryKey: ['active_list_todos_preview', listId] }),
      ]);
    } catch {
      return;
    }

    if (disposed || currentListId !== listId) return;
    const hasActiveTodosObserver = hasActiveObserver(todosKey);
    const hasActiveMetaObserver = hasActiveObserver(metaKey);
    const todosAfter = options.queryClient.getQueryState(todosKey);
    const metaAfter = options.queryClient.getQueryState(metaKey);
    const todosFailed = didQueryFail(todosAfter, prevTodosErrCount, prevTodosFailCount);
    const metaFailed = didQueryFail(metaAfter, prevMetaErrCount, prevMetaFailCount);
    const todosRefetched = didQueryRefetch(
      todosAfter,
      prevTodosDataUpdateCount,
      prevTodosUpdatedAt,
    );
    const metaRefetched =
      hadActiveMetaObserver &&
      hasActiveMetaObserver &&
      didQueryRefetch(metaAfter, prevMetaDataUpdateCount, prevMetaUpdatedAt);

    if (
      !hadActiveTodosObserver ||
      !hasActiveTodosObserver ||
      todosFailed ||
      metaFailed ||
      !todosRefetched
    ) {
      return;
    }

    const targetRevision = pendingRevisionByListId.get(listId);
    const freshMetaRev = metaRefetched
      ? options.queryClient.getQueryData<TodoList>(metaKey)?.revision
      : undefined;
    const nextRevision = Math.max(
      lastSeenRevisionByListId.get(listId) ?? 0,
      targetRevision ?? 0,
      typeof freshMetaRev === 'number' ? freshMetaRev : 0,
    );
    if (targetRevision !== undefined || typeof freshMetaRev === 'number') {
      lastSeenRevisionByListId.set(listId, nextRevision);
    }
    if (targetRevision !== undefined && pendingRevisionByListId.get(listId) === targetRevision) {
      pendingRevisionByListId.delete(listId);
    }
  };

  const invalidateUserLists = (listId?: string) => {
    void options.queryClient.invalidateQueries({ queryKey: ['lists'] });
    if (listId) {
      void options.queryClient.invalidateQueries({ queryKey: ['list_meta', listId] });
      void options.queryClient.invalidateQueries({ queryKey: ['delete-requests', listId] });
    }
  };

  const canConnect = () => !disposed && isForeground && isOnline;

  const probeHttpStatus = async (
    channel: 'list' | 'user',
    targetListId: string | null,
    token: string,
  ): Promise<number | null> => {
    if (options.probeChannel) {
      return await options.probeChannel(channel, targetListId, token);
    }
    if (typeof fetch !== 'function') return null;
    const base = buildHttpBaseUrl(options.wsBaseUrl);
    const endpoint =
      channel === 'list' && targetListId
        ? API_ENDPOINTS.lists.get(targetListId)
        : API_ENDPOINTS.lists.list();
    const res = await fetch(`${base}${endpoint.path}`, {
      method: endpoint.method,
      headers: {
        Authorization: `Bearer ${token}`,
        [X_SYNX_CLIENT_ID_HEADER]: options.getClientId(),
      },
    });
    return res.status;
  };

  const terminateFromProbeStatus = (
    channel: 'list' | 'user',
    status: number,
    targetListId: string | null,
  ) => {
    if (status === 401) {
      listCtrl.terminated = true;
      userCtrl.terminated = true;
      listCtrl.downSinceMs = null;
      userCtrl.downSinceMs = null;
      closeSocket(listCtrl);
      closeSocket(userCtrl);
      syncReconnectingIndicator();
      options.onSessionRevoked?.();
      return;
    }

    if (channel === 'list') {
      listCtrl.terminated = true;
      listCtrl.downSinceMs = null;
      closeSocket(listCtrl);
      syncReconnectingIndicator();
      if ((status === 403 || status === 404) && targetListId) {
        invalidateListQueries(targetListId);
        invalidateUserLists(targetListId);
        options.onListRemoved?.(targetListId, status);
      }
      return;
    }

    userCtrl.terminated = true;
    userCtrl.downSinceMs = null;
    closeSocket(userCtrl);
    syncReconnectingIndicator();
  };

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

  const handleNonTerminalClose = async (
    ctrl: MobileChannelState,
    channel: 'list' | 'user',
    targetUserId: string,
    targetListId: string | null,
    connectFn: () => void,
  ) => {
    ctrl.consecutiveFailures += 1;
    if (ctrl.consecutiveFailures >= SYNC_MAX_CONSECUTIVE_FAILURES_BEFORE_PROBE && !ctrl.hasProbed) {
      ctrl.hasProbed = true;
      if (ctrl.downSinceMs === null) {
        ctrl.downSinceMs = Date.now();
        syncReconnectingIndicator();
      }
      try {
        const token = await resolveVerifiedAccessToken(targetUserId);
        if (disposed || ctrl.terminated || currentUserId !== targetUserId) return;
        if (channel === 'list' && currentListId !== targetListId) return;
        if (token) {
          const status = await probeHttpStatus(channel, targetListId, token);
          if (disposed || ctrl.terminated || currentUserId !== targetUserId) return;
          if (channel === 'list' && currentListId !== targetListId) return;
          if (typeof status === 'number' && isTerminalSyncProbeStatus(status)) {
            terminateFromProbeStatus(channel, status, targetListId);
            return;
          }
        }
      } catch {
        // Transient probe failure falls back to normal exponential backoff.
      }
    }
    scheduleReconnect(ctrl, connectFn);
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
        'list_meta',
        targetListId,
      ])?.revision;
      const lastSeen =
        lastSeenRevisionByListId.get(targetListId) ??
        (typeof cachedMetaRev === 'number' ? cachedMetaRev : undefined);
      const query = new URLSearchParams({ clientId });
      if (typeof lastSeen === 'number') {
        query.set('lastSeenRevision', String(lastSeen));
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
        handleChannelOpen(listCtrl, ws);
      };

      const onMessage = (event: { data: unknown }) => {
        if (disposed || listCtrl.ws !== ws) return;
        const parsed = parseSyncServerEvent(event.data);
        if (!parsed) return;

        if (parsed.type === 'connected' && 'listId' in parsed) {
          const prevSeen = lastSeenRevisionByListId.get(parsed.listId);
          const moved = prevSeen !== undefined && parsed.revision !== prevSeen;
          if (parsed.catchUpNeeded || moved) {
            const existingPending = pendingRevisionByListId.get(parsed.listId);
            if (existingPending === undefined || parsed.revision > existingPending) {
              pendingRevisionByListId.set(parsed.listId, parsed.revision);
            }
            void refetchListQueries(parsed.listId);
          } else if (prevSeen === undefined) {
            lastSeenRevisionByListId.set(parsed.listId, parsed.revision);
          }
          listCtrl.hasConnectedOnce = true;
          return;
        }

        if (parsed.type === 'list_updated') {
          if (parsed.actorClientId && parsed.actorClientId === options.getClientId()) {
            const prevSeen = lastSeenRevisionByListId.get(parsed.listId);
            if (prevSeen === undefined || parsed.revision > prevSeen) {
              lastSeenRevisionByListId.set(parsed.listId, parsed.revision);
            }
            return;
          }
          const existingPending = pendingRevisionByListId.get(parsed.listId);
          if (existingPending === undefined || parsed.revision > existingPending) {
            pendingRevisionByListId.set(parsed.listId, parsed.revision);
          }
          scheduleDebouncedInvalidate(`list:${parsed.listId}`, () => {
            void refetchListQueries(parsed.listId);
          });
          if (parsed.reason) {
            options.onExternalSyncReason?.(parsed.reason, parsed.listId);
          }
          return;
        }

        if (parsed.type === 'list_deleted' || parsed.type === 'access_revoked') {
          listCtrl.terminated = true;
          closeSocket(listCtrl);
          syncReconnectingIndicator();
          invalidateListQueries(parsed.listId);
          invalidateUserLists(parsed.listId);
          options.onListRemoved?.(parsed.listId, parsed.type === 'list_deleted' ? 4404 : 4403);
        }
      };

      const onClose = (event: { code?: number }) => {
        if (listCtrl.ws === ws) {
          listCtrl.ws = null;
        }
        stopTimers(listCtrl);
        if (disposed || currentUserId !== targetUserId || currentListId !== targetListId) return;

        const code = typeof event?.code === 'number' ? event.code : 1006;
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

        void handleNonTerminalClose(
          listCtrl,
          'list',
          targetUserId,
          targetListId,
          () => void connectListChannel(),
        );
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
        handleChannelOpen(userCtrl, ws);
      };

      const onMessage = (event: { data: unknown }) => {
        if (disposed || userCtrl.ws !== ws) return;
        const parsed = parseSyncServerEvent(event.data);
        if (!parsed) return;
        handleMobileUserChannelEvent({
          parsed,
          userCtrl,
          listCtrl,
          options,
          invalidateUserLists,
          scheduleDebouncedInvalidate,
          closeSocket,
          syncReconnectingIndicator,
        });
      };

      const onClose = (event: { code?: number }) => {
        if (userCtrl.ws === ws) {
          userCtrl.ws = null;
        }
        stopTimers(userCtrl);
        if (disposed || currentUserId !== targetUserId) return;

        const code = typeof event?.code === 'number' ? event.code : 1006;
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

        void handleNonTerminalClose(
          userCtrl,
          'user',
          targetUserId,
          null,
          () => void connectUserChannel(),
        );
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

  const resumeChannelsAndDrain = () => {
    listCtrl.attempt = 0;
    userCtrl.attempt = 0;
    listCtrl.consecutiveFailures = 0;
    userCtrl.consecutiveFailures = 0;
    listCtrl.hasProbed = false;
    userCtrl.hasProbed = false;
    listCtrl.downSinceMs = null;
    userCtrl.downSinceMs = null;
    stopTimers(listCtrl);
    stopTimers(userCtrl);
    syncReconnectingIndicator();
    connectActiveChannels();
    if (isOnline) {
      triggerOutboxDrain();
    }
  };

  return {
    setSession(next: { userId: string | null; listId: string | null }) {
      const userChanged = next.userId !== currentUserId;
      const listChanged = next.listId !== currentListId;

      if (userChanged) {
        pendingTrailingOutboxDrain = false;
        resetChannel(userCtrl);
        lastSeenRevisionByListId.clear();
        pendingRevisionByListId.clear();
        for (const timer of pendingInvalidationTimers.values()) {
          clearTimeout(timer);
        }
        pendingInvalidationTimers.clear();
        currentUserId = next.userId;
      }

      if (userChanged || listChanged) {
        pendingTrailingOutboxDrain = false;
        resetChannel(listCtrl);
        currentListId = next.listId;
      }

      syncReconnectingIndicator();
      connectActiveChannels();
    },

    handleAppStateChange(nextState: AppStateStatus) {
      const active = nextState === 'active';
      if (active === isForeground) return;
      isForeground = active;
      if (!active) {
        pendingTrailingOutboxDrain = false;
        closeSocket(listCtrl);
        closeSocket(userCtrl);
        listCtrl.downSinceMs = null;
        userCtrl.downSinceMs = null;
        syncReconnectingIndicator();
        return;
      }

      resumeChannelsAndDrain();
    },

    handleNetworkChange(nextOnline: boolean) {
      const wasOffline = !isOnline;
      isOnline = nextOnline;
      if (!nextOnline) {
        pendingTrailingOutboxDrain = false;
        closeSocket(listCtrl);
        closeSocket(userCtrl);
        listCtrl.downSinceMs = null;
        userCtrl.downSinceMs = null;
        syncReconnectingIndicator();
        return;
      }
      if (wasOffline) {
        resumeChannelsAndDrain();
      } else {
        syncReconnectingIndicator();
      }
    },

    dispose() {
      disposed = true;
      pendingTrailingOutboxDrain = false;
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

export function subscribeExpoNetworkStatus(options?: { onStatus?: (online: boolean) => void }): {
  probeNetworkState: (ignoreIfEventReceived: boolean) => void;
  cleanup: () => void;
} {
  const onStatus = options?.onStatus ?? emitMobileNetworkStatus;
  let cancelled = false;
  let hasReceivedNetworkEvent = false;
  let expoNetworkSub: { remove?: () => void } | null = null;

  const probeNetworkState = (ignoreIfEventReceived: boolean) => {
    if (typeof Network.getNetworkStateAsync !== 'function') {
      return;
    }
    try {
      void Network.getNetworkStateAsync()
        .then((state) => {
          if (!cancelled && (!ignoreIfEventReceived || !hasReceivedNetworkEvent) && state) {
            onStatus(isNetworkStateOnline(state));
          }
        })
        .catch(() => {
          // Ignore connectivity probe errors
        });
    } catch {
      // Ignore synchronous connectivity probe errors
    }
  };

  if (typeof Network.addNetworkStateListener === 'function') {
    try {
      expoNetworkSub = Network.addNetworkStateListener((state) => {
        hasReceivedNetworkEvent = true;
        if (!cancelled) {
          onStatus(isNetworkStateOnline(state));
        }
      });
    } catch {
      // Ignore if native network listener is unavailable (e.g. web or mocked env)
    }
  }

  probeNetworkState(true);

  return {
    probeNetworkState,
    cleanup: () => {
      cancelled = true;
      expoNetworkSub?.remove?.();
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
  onExternalSyncReason?: (reason: string, listId?: string) => void;
  onGoogleTasksChanged?: () => void;
  onUserSettingsChanged?: (scope: UserSettingsSyncScope) => void;
}

export function useMobileRealtimeSync({
  enabled,
  userId,
  activeListId,
  queryClient,
  onListRemoved,
  onSessionRevoked,
  onExternalSyncReason,
  onGoogleTasksChanged,
  onUserSettingsChanged,
}: UseMobileRealtimeSyncOptions): { syncStatusText: string | null } {
  const [hasQueuedSaves, setHasQueuedSaves] = useState(false);
  const [isReconnectingSlow, setIsReconnectingSlow] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const callbacksRef = useRef({
    userId,
    onListRemoved,
    onSessionRevoked,
    onExternalSyncReason,
    onGoogleTasksChanged,
    onUserSettingsChanged,
  });
  useEffect(() => {
    callbacksRef.current = {
      userId,
      onListRemoved,
      onSessionRevoked,
      onExternalSyncReason,
      onGoogleTasksChanged,
      onUserSettingsChanged,
    };
  });

  const controllerRef = useRef<ReturnType<typeof createMobileRealtimeSyncController> | null>(null);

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
      onExternalSyncReason: (reason, listId) =>
        callbacksRef.current.onExternalSyncReason?.(reason, listId),
      onGoogleTasksChanged: () => {
        const activeUserId = callbacksRef.current.userId;
        if (activeUserId) refreshGoogleTasksStatusCache(queryClient, activeUserId);
        callbacksRef.current.onGoogleTasksChanged?.();
      },
      onUserSettingsChanged: (scope) => {
        callbacksRef.current.onUserSettingsChanged?.(scope);
      },
      onStatusChange: ({ isReconnectingSlow: slow, isOffline: offline }) => {
        setIsReconnectingSlow(slow);
        setIsOffline(offline);
      },
    });
    controllerRef.current = controller;

    const networkUnsub = subscribeMobileNetworkStatus((online) => {
      controller.handleNetworkChange(online);
    });
    const expoNetwork = subscribeExpoNetworkStatus();
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      controller.handleAppStateChange(nextState);
      if (nextState === 'active') {
        expoNetwork.probeNetworkState(false);
      }
    });

    return () => {
      appStateSub.remove();
      expoNetwork.cleanup();
      networkUnsub();
      controller.dispose();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      setIsReconnectingSlow(false);
      setIsOffline(false);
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
          isOffline,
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
    await callMobileApi(API_ENDPOINTS.lists.list(), undefined, { timeout: 5000 });
  } catch {
    // 401 interceptor handles sign-out if refresh fails or session is revoked
  }
}
