import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import type { QueryClient } from '@tanstack/react-query';
import { useMobileRealtimeSync, verifyMobileSessionAfterRevoke } from '../services/realtimeSync';
import {
  googleTasksStatusQueryKey,
  isGoogleTasksActiveInCache,
  refreshGoogleTasksStatusCache,
  triggerGoogleTasksSync,
} from '../services/googleTasksSync';
import { GOOGLE_TASKS_SYNC_REASON, GOOGLE_TASKS_TOAST_UPDATED } from '../shared';

export { googleTasksStatusQueryKey, isGoogleTasksActiveInCache, triggerGoogleTasksSync };

interface UseGoogleTasksMobileIntegrationOptions {
  token: string | null;
  isLoading: boolean;
  user: { userId?: string | null } | null;
  activeListId: string | null;
  queryClient?: QueryClient;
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

function useGoogleTasksSyncEffects(input: {
  enabled: boolean;
  userId: string | null;
  queryClient: QueryClient | undefined;
}): void {
  const { enabled, userId, queryClient } = input;
  const syncedUserRef = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled || !userId) return;
    if (syncedUserRef.current === userId) return;
    syncedUserRef.current = userId;
    triggerGoogleTasksSync({ force: false });
    refreshGoogleTasksStatusCache(queryClient, userId);
  }, [enabled, queryClient, userId]);

  useEffect(() => {
    if (!enabled || !userId) return undefined;
    let prevState: string | null | undefined = AppState.currentState;
    const subscription = AppState.addEventListener('change', (nextState) => {
      const wasBackground = prevState !== 'active';
      prevState = nextState;
      if (wasBackground && nextState === 'active') {
        triggerGoogleTasksSync({ force: false });
        refreshGoogleTasksStatusCache(queryClient, userId);
      }
    });
    return () => subscription.remove();
  }, [enabled, queryClient, userId]);
}

export function useGoogleTasksMobileIntegration(options: UseGoogleTasksMobileIntegrationOptions) {
  const { token, isLoading, user, activeListId, queryClient, showToast } = options;
  const userId = user?.userId ?? null;
  useGoogleTasksSyncEffects({
    enabled: Boolean(token) && !isLoading,
    userId,
    queryClient,
  });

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
