import { useCallback, useEffect, useRef, type MutableRefObject } from "react";
import {
  API_ENDPOINTS,
  GOOGLE_TASKS_SYNC_REASON,
  GOOGLE_TASKS_TOAST_UPDATED,
} from "@synx/shared";
import { callWebApi } from "~/lib/api-client";

interface UseGoogleTasksWebIntegrationOptions {
  hydrated: boolean;
  isIndexRedirecting: boolean;
  isLoggedIn: boolean;
  userId?: string;
  search: string;
  activeListId?: string;
  setIsProfileOpen: (open: boolean) => void;
  showToastRef: MutableRefObject<(msg: string, opts?: { durationMs?: number }) => void>;
}

/**
 * Handles Google Tasks OAuth callback query parameters, non-blocking sync on
 * web open, and "Updated from Google Tasks" toast notifications.
 */
export function useGoogleTasksWebIntegration(options: UseGoogleTasksWebIntegrationOptions) {
  const {
    hydrated,
    isIndexRedirecting,
    isLoggedIn,
    userId,
    search,
    activeListId,
    setIsProfileOpen,
    showToastRef,
  } = options;

  useEffect(() => {
    if (isIndexRedirecting || typeof window === "undefined") return;
    const params = new URLSearchParams(search);
    const gtStatus = params.get("google_tasks");
    const openSettings = params.get("settings") === "google-tasks";
    if (!gtStatus && !openSettings) return;

    if (openSettings) queueMicrotask(() => setIsProfileOpen(true));
    if (gtStatus === "connected") {
      showToastRef.current("✓ Google Tasks connected! Syncing in background…", { durationMs: 4000 });
    } else if (gtStatus === "error") {
      const errCode = params.get("google_tasks_error") || "unknown";
      showToastRef.current(`Couldn't connect Google Tasks (${errCode})`, { durationMs: 5000 });
    }
    params.delete("google_tasks");
    params.delete("google_tasks_error");
    params.delete("settings");
    const qs = params.toString();
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`
    );
  }, [isIndexRedirecting, search, setIsProfileOpen, showToastRef]);

  const syncedUserRef = useRef<string | null>(null);
  useEffect(() => {
    if (!hydrated || isIndexRedirecting || !isLoggedIn || !userId) return;
    if (syncedUserRef.current === userId) return;
    syncedUserRef.current = userId;
    const ep = API_ENDPOINTS.googleTasks.sync();
    void callWebApi(ep, {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force: false }),
      credentials: "same-origin",
    }).catch(() => {});
  }, [hydrated, isIndexRedirecting, isLoggedIn, userId]);

  const lastToastAtRef = useRef(0);
  return useCallback(
    (reason: string, listId?: string) => {
      if (reason !== GOOGLE_TASKS_SYNC_REASON) return;
      if (listId && activeListId && listId !== activeListId) return;
      const now = Date.now();
      if (now - lastToastAtRef.current < 4000) return;
      lastToastAtRef.current = now;
      showToastRef.current(GOOGLE_TASKS_TOAST_UPDATED, { durationMs: 3500 });
    },
    [activeListId, showToastRef]
  );
}
