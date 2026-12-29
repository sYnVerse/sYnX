import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';
import { API_ENDPOINTS, GOOGLE_TASKS_SYNC_REASON, GOOGLE_TASKS_TOAST_UPDATED } from '@synx/shared';
import { callWebApi } from '~/lib/api-client';
import { parseSettingsCategoryParam, type SettingsCategoryId } from '../components/settings/types';

interface UseGoogleTasksWebIntegrationOptions {
  hydrated: boolean;
  isIndexRedirecting: boolean;
  isLoggedIn: boolean;
  userId?: string;
  search: string;
  activeListId?: string;
  setIsProfileOpen: (open: boolean) => void;
  setInitialSettingsCategory?: (category: SettingsCategoryId | undefined) => void;
  showToastRef: MutableRefObject<(msg: string, opts?: { durationMs?: number }) => void>;
}

function consumeOAuthQueryParams(input: {
  search: string;
  setIsProfileOpen: (open: boolean) => void;
  setInitialSettingsCategory?: (category: SettingsCategoryId | undefined) => void;
  showToast: (msg: string, opts?: { durationMs?: number }) => void;
}): void {
  const params = new URLSearchParams(input.search);
  const gtStatus = params.get('google_tasks');
  const settingsCategory = parseSettingsCategoryParam(params.get('settings'));
  if (!gtStatus && !settingsCategory) return;

  if (settingsCategory) {
    queueMicrotask(() => {
      input.setInitialSettingsCategory?.(settingsCategory);
      input.setIsProfileOpen(true);
    });
  }
  if (gtStatus === 'connected') {
    input.showToast('✓ Google Tasks connected! Syncing in background…', { durationMs: 4000 });
  } else if (gtStatus === 'error') {
    const errCode = params.get('google_tasks_error') || 'unknown';
    input.showToast(`Couldn't connect Google Tasks (${errCode})`, { durationMs: 5000 });
  }
  params.delete('google_tasks');
  params.delete('google_tasks_error');
  params.delete('settings');
  const qs = params.toString();
  const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
  window.history.replaceState(window.history.state, '', nextUrl);
}

function triggerBackgroundOpenSync(): void {
  const ep = API_ENDPOINTS.googleTasks.sync();
  void callWebApi(ep, {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ force: false }),
    credentials: 'same-origin',
  }).catch(() => {});
}

function shouldDisplayWebGoogleToast(input: {
  reason: string;
  eventListId?: string;
  activeListId?: string;
  lastToastAt: number;
  now: number;
}): boolean {
  if (input.reason !== GOOGLE_TASKS_SYNC_REASON) return false;
  if (input.eventListId && input.activeListId && input.eventListId !== input.activeListId)
    return false;
  return input.now - input.lastToastAt >= 4000;
}

export function useGoogleTasksWebIntegration(options: UseGoogleTasksWebIntegrationOptions) {
  const {
    hydrated,
    isIndexRedirecting,
    isLoggedIn,
    userId,
    search,
    activeListId,
    setIsProfileOpen,
    setInitialSettingsCategory,
    showToastRef,
  } = options;

  useEffect(() => {
    if (isIndexRedirecting || typeof window === 'undefined') return;
    consumeOAuthQueryParams({
      search,
      setIsProfileOpen,
      setInitialSettingsCategory,
      showToast: showToastRef.current,
    });
  }, [isIndexRedirecting, search, setInitialSettingsCategory, setIsProfileOpen, showToastRef]);

  const syncedUserRef = useRef<string | null>(null);
  useEffect(() => {
    const ready = hydrated && !isIndexRedirecting && Boolean(isLoggedIn && userId);
    if (!ready || syncedUserRef.current === userId) return;
    syncedUserRef.current = userId!;
    triggerBackgroundOpenSync();
  }, [hydrated, isIndexRedirecting, isLoggedIn, userId]);

  const lastToastAtRef = useRef(0);
  return useCallback(
    (reason: string, eventListId?: string) => {
      const now = Date.now();
      if (
        !shouldDisplayWebGoogleToast({
          reason,
          eventListId,
          activeListId,
          lastToastAt: lastToastAtRef.current,
          now,
        })
      )
        return;
      lastToastAtRef.current = now;
      showToastRef.current(GOOGLE_TASKS_TOAST_UPDATED, { durationMs: 3500 });
    },
    [activeListId, showToastRef],
  );
}
