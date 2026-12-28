import type { QueryClient } from '@tanstack/react-query';
import { callMobileApi } from '../api/callMobileApi';
import { API_ENDPOINTS, type GoogleTasksStatus } from '../shared';

export function googleTasksStatusQueryKey(userId: string | null | undefined) {
  return ['google-tasks-status', userId ?? null] as const;
}

export function isGoogleTasksActiveInCache(
  queryClient: QueryClient,
  userId: string | null | undefined,
): boolean {
  if (!userId) return false;
  const status = queryClient.getQueryData<GoogleTasksStatus>(googleTasksStatusQueryKey(userId));
  return Boolean(status?.connected && status.syncEnabled && !status.needsReconnect);
}

export function triggerGoogleTasksSync(options?: { force?: boolean }): void {
  const force = Boolean(options?.force);
  void Promise.resolve()
    .then(() => callMobileApi(API_ENDPOINTS.googleTasks.sync(), { force }))
    .catch(() => {});
}

type GoogleTasksChangedListener = () => void;
const changedListeners = new Set<GoogleTasksChangedListener>();

export function subscribeGoogleTasksChanged(listener: GoogleTasksChangedListener): () => void {
  changedListeners.add(listener);
  return () => {
    changedListeners.delete(listener);
  };
}

export function notifyGoogleTasksChanged(): void {
  for (const listener of [...changedListeners]) {
    listener();
  }
}

export function refreshGoogleTasksStatusCache(
  queryClient: QueryClient | undefined,
  userId: string,
): void {
  if (!queryClient) return;
  void Promise.resolve()
    .then(() => callMobileApi<GoogleTasksStatus>(API_ENDPOINTS.googleTasks.status()))
    .then((res) => {
      if (res?.data) {
        queryClient.setQueryData(googleTasksStatusQueryKey(userId), res.data);
      }
    })
    .catch(() => {});
}
