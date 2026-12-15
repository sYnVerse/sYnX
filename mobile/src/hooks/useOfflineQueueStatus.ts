import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import * as apiClientModule from "../api/client";
import {
  drainOfflineOutbox,
  getOfflineOutboxStatus,
  readOfflineOutboxOps,
  subscribeOfflineOutboxStatus,
  type OfflineOutboxStatus,
} from "../services/offlineOutbox";
import { syncAllWidgets } from "../services/widgetSync";

export interface OfflineQueueBannerState {
  isOnline: boolean;
  pendingCount: number;
  hasReplayError: boolean;
  isDraining: boolean;
}

/**
 * Formats the compact offline queue status pill text, or returns null when
 * online with an empty, error-free queue.
 */
export function formatOfflineQueueBanner({
  isOnline,
  pendingCount,
  hasReplayError,
  isDraining,
}: OfflineQueueBannerState): string | null {
  if (isOnline && pendingCount === 0 && !hasReplayError) {
    return null;
  }

  const changeWord = pendingCount === 1 ? "change" : "changes";

  if (isDraining) {
    return pendingCount > 0
      ? `Syncing ${pendingCount} ${changeWord}...`
      : "Syncing changes...";
  }

  if (hasReplayError && pendingCount > 0) {
    return "Sync failed · Tap to retry";
  }

  if (!isOnline && pendingCount > 0) {
    return `Offline · ${pendingCount} ${changeWord} waiting to sync`;
  }

  if (!isOnline) {
    return "Offline · Changes will sync when reconnected";
  }

  return `${pendingCount} ${changeWord} waiting to sync`;
}

/**
 * React hook exposing reactive offline queue status and a manual retry trigger.
 */
export function useOfflineQueueStatus() {
  const queryClient = useQueryClient();
  const [isOnline, setIsOnline] = useState<boolean>(() => {
    try {
      return apiClientModule.getMobileOnlineStatus();
    } catch {
      return true;
    }
  });
  const [outboxStatus, setOutboxStatus] = useState<OfflineOutboxStatus>(() =>
    getOfflineOutboxStatus()
  );

  useEffect(() => {
    let active = true;
    void readOfflineOutboxOps().then((ops) => {
      if (!active) return;
      setOutboxStatus((prev) => ({
        ...prev,
        pendingCount: ops.length,
        hasReplayError: ops.length === 0 ? false : prev.hasReplayError,
      }));
    });

    const unsubOutbox = subscribeOfflineOutboxStatus((next) => {
      if (active) setOutboxStatus(next);
    });
    let unsubNet = () => {};
    try {
      unsubNet = apiClientModule.subscribeMobileNetworkStatus((online) => {
        if (active) setIsOnline(online);
      });
    } catch {
      // Partial mock in unit tests may omit subscribeMobileNetworkStatus
    }

    return () => {
      active = false;
      unsubOutbox();
      unsubNet();
    };
  }, []);

  const retrySync = useCallback(async () => {
    await drainOfflineOutbox(queryClient, {
      syncWidgets: () => syncAllWidgets(queryClient, { flushPendingUndo: true }),
    });
  }, [queryClient]);

  const bannerText = formatOfflineQueueBanner({
    isOnline,
    pendingCount: outboxStatus.pendingCount,
    hasReplayError: outboxStatus.hasReplayError,
    isDraining: outboxStatus.isDraining,
  });

  return {
    isOnline,
    pendingCount: outboxStatus.pendingCount,
    hasReplayError: outboxStatus.hasReplayError,
    isDraining: outboxStatus.isDraining,
    bannerText,
    retrySync,
  };
}
