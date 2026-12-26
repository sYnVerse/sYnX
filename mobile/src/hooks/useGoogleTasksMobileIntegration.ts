import { useCallback, useEffect, useRef } from "react";
import { callMobileApi } from "../api/callMobileApi";
import {
  API_ENDPOINTS,
  GOOGLE_TASKS_SYNC_REASON,
  GOOGLE_TASKS_TOAST_UPDATED,
} from "../shared";

interface UseGoogleTasksMobileIntegrationOptions {
  token: string | null;
  isLoading: boolean;
  user: { userId?: string | null } | null;
  activeListId: string | null;
  showToast: (message: string, variant?: "success" | "error" | "info") => void;
}

/**
 * Triggers a non-blocking Google Tasks background pull when signed in and
 * returns a callback for "Updated from Google Tasks" WebSocket toast notices.
 */
export function useGoogleTasksMobileIntegration(options: UseGoogleTasksMobileIntegrationOptions) {
  const { token, isLoading, user, activeListId, showToast } = options;
  const userId = user?.userId ?? null;
  const syncedUserRef = useRef<string | null>(null);

  useEffect(() => {
    if (!token || isLoading || !userId) return;
    if (syncedUserRef.current === userId) return;
    syncedUserRef.current = userId;
    void Promise.resolve()
      .then(() => callMobileApi(API_ENDPOINTS.googleTasks.sync(), { force: false }))
      .catch(() => {});
  }, [isLoading, token, userId]);

  const lastToastAtRef = useRef(0);
  return useCallback(
    (reason: string, eventListId?: string) => {
      if (reason !== GOOGLE_TASKS_SYNC_REASON) return;
      if (eventListId && activeListId && eventListId !== activeListId) return;
      const now = Date.now();
      if (now - lastToastAtRef.current < 4000) return;
      lastToastAtRef.current = now;
      showToast(GOOGLE_TASKS_TOAST_UPDATED, "info");
    },
    [activeListId, showToast]
  );
}
