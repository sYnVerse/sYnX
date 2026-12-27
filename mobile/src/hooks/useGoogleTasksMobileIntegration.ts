import { useCallback, useEffect, useRef } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { callMobileApi } from '../api/callMobileApi';
import { useMobileRealtimeSync, verifyMobileSessionAfterRevoke } from '../services/realtimeSync';
import { API_ENDPOINTS, GOOGLE_TASKS_SYNC_REASON, GOOGLE_TASKS_TOAST_UPDATED } from '../shared';

interface UseGoogleTasksMobileIntegrationOptions {
  token: string | null;
  isLoading: boolean;
  user: { userId?: string | null } | null;
  activeListId: string | null;
  showToast: (message: string, variant?: 'success' | 'error' | 'info') => void;
}

function shouldShowGoogleSyncToast(input: {
  reason: string;
  eventListId?: string;
  activeListId: string | null;
  lastToastAt: number;
  now: number;
}): boolean {
  if (input.reason !== GOOGLE_TASKS_SYNC_REASON) return false;
  if (input.eventListId && input.activeListId && input.eventListId !== input.activeListId)
    return false;
  return input.now - input.lastToastAt >= 4000;
}

function triggerMobileOpenSync(): void {
  void Promise.resolve()
    .then(() => callMobileApi(API_ENDPOINTS.googleTasks.sync(), { force: false }))
    .catch(() => {});
}

export function useGoogleTasksMobileIntegration(options: UseGoogleTasksMobileIntegrationOptions) {
  const { token, isLoading, user, activeListId, showToast } = options;
  const userId = user?.userId ?? null;
  const syncedUserRef = useRef<string | null>(null);

  useEffect(() => {
    const ready = Boolean(token && !isLoading && userId);
    if (!ready || syncedUserRef.current === userId) return;
    syncedUserRef.current = userId;
    triggerMobileOpenSync();
  }, [isLoading, token, userId]);

  const lastToastAtRef = useRef(0);
  return useCallback(
    (reason: string, eventListId?: string) => {
      const now = Date.now();
      if (
        !shouldShowGoogleSyncToast({
          reason,
          eventListId,
          activeListId,
          lastToastAt: lastToastAtRef.current,
          now,
        })
      )
        return;
      lastToastAtRef.current = now;
      showToast(GOOGLE_TASKS_TOAST_UPDATED, 'info');
    },
    [activeListId, showToast],
  );
}

export function useMainAppRealtimeSync(input: {
  token: string | null;
  isLoading: boolean;
  user: { userId?: string | null } | null;
  activeListId: string | null;
  queryClient: QueryClient;
  showToast: (message: string, variant?: 'success' | 'error' | 'info') => void;
  onListRemoved: (removedListId: string, reasonCode?: number) => void;
}) {
  const onExternalSyncReason = useGoogleTasksMobileIntegration(input);
  return useMobileRealtimeSync({
    enabled: Boolean(input.token) && !input.isLoading,
    userId: input.user?.userId ?? null,
    activeListId: input.activeListId,
    queryClient: input.queryClient,
    onListRemoved: input.onListRemoved,
    onSessionRevoked: () => {
      void verifyMobileSessionAfterRevoke();
    },
    onExternalSyncReason,
  });
}
