import { useCallback, useEffect, useRef, useState } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { callMobileApi } from "../api/callMobileApi";
import { getLastActiveListId, setLastActiveListId } from "../services/widgetPreferences";
import { syncActiveList } from "../services/widgetSync";
import { API_ENDPOINTS, SYNC_WS_CLOSE_NOT_FOUND, type TodoList } from "../shared";

export async function fetchOrCreateActiveListId(): Promise<string> {
  const res = await callMobileApi<{ lists?: { id: string }[] }>(API_ENDPOINTS.lists.list());
  const lists = (res.data.lists || []) as { id: string }[];
  if (lists.length > 0) return lists[0].id;

  const created = await callMobileApi<{ list?: { id?: string } }>(API_ENDPOINTS.lists.create(), {
    name: "🎓 My Tasks",
  });
  const newId = created.data?.list?.id as string | undefined;
  if (!newId) throw new Error("Could not create a default list.");
  return newId;
}

function hasCachedListEntry(queryClient: QueryClient, listId: string): boolean {
  const cachedMeta = queryClient.getQueryData<TodoList>(["list_meta", listId]);
  if (cachedMeta?.isArchived) return false;
  return Boolean(
    cachedMeta ||
      queryClient.getQueryData(["todos", listId]) ||
      queryClient
        .getQueryData<TodoList[]>(["lists", "all"])
        ?.some((l) => l.id === listId && !l.isArchived)
  );
}

function isMissingListError(err: unknown): boolean {
  const status = (err as { response?: { status?: number } })?.response?.status;
  return status === 403 || status === 404;
}

function extractErrorMessage(err: unknown, fallback: string): string {
  const maybeErr = err as { response?: { data?: { error?: string } }; message?: string };
  return maybeErr?.response?.data?.error || maybeErr?.message || fallback;
}

async function resolveCachedOrRemoteListId(options: {
  queryClient: QueryClient;
  lastId: string;
  hasPendingDeepLink: () => boolean;
  isStale: () => boolean;
}): Promise<string | null> {
  const { queryClient, lastId, hasPendingDeepLink, isStale } = options;
  const cachedMeta = queryClient.getQueryData<TodoList>(["list_meta", lastId]);
  if (cachedMeta?.isArchived && !hasPendingDeepLink()) {
    await setLastActiveListId(null);
    return isStale() ? null : null;
  }
  try {
    const res = await callMobileApi<{ list?: TodoList }>(API_ENDPOINTS.lists.get(lastId));
    if (isStale()) return null;
    const fetchedList = res.data?.list as TodoList | undefined;
    if (fetchedList) queryClient.setQueryData(["list_meta", lastId], fetchedList);
    if (fetchedList?.isArchived && !hasPendingDeepLink()) {
      await setLastActiveListId(null);
      return null;
    }
    return lastId;
  } catch (e: unknown) {
    if (isStale()) return null;
    if (isMissingListError(e)) {
      await setLastActiveListId(null);
      return null;
    }
    return lastId;
  }
}

export interface UseActiveListResolutionOptions {
  token: string | null;
  userId?: string;
  queryClient: QueryClient;
  showToast: (message: string, tone?: "info" | "success" | "error") => void;
  onAccountSwitched: () => void;
}

export function useActiveListResolution(options: UseActiveListResolutionOptions) {
  const { token, userId, queryClient, showToast, onAccountSwitched } = options;
  const [activeListId, setActiveListId] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [pendingDeepLinkListId, setPendingDeepLinkListIdState] = useState<string | null>(null);

  const activeListIdRef = useRef<string | null>(null);
  const pendingDeepLinkListIdRef = useRef<string | null>(null);
  const accountSwitchEpochRef = useRef(0);
  const wasSignedInRef = useRef(false);
  const prevActiveUserIdRef = useRef<string | null>(null);

  const setPendingDeepLinkListId = useCallback((listId: string | null) => {
    pendingDeepLinkListIdRef.current = listId;
    setPendingDeepLinkListIdState(listId);
  }, []);

  const commitActiveListId = useCallback((listId: string | null) => {
    activeListIdRef.current = listId;
    setActiveListId(listId);
  }, []);

  useEffect(() => {
    activeListIdRef.current = activeListId;
  }, [activeListId]);

  useEffect(() => {
    if (!activeListId) return;
    void setLastActiveListId(activeListId);
    syncActiveList(activeListId, undefined, undefined, queryClient).catch(() => {});
  }, [activeListId, queryClient]);

  const recoverFromRemovedList = useCallback(
    async (
      listIdToReplace: string,
      opts?: { reasonCode?: number; notifyUser?: boolean; clearMatchingDeepLink?: boolean }
    ) => {
      if (opts?.clearMatchingDeepLink && pendingDeepLinkListIdRef.current === listIdToReplace) {
        setPendingDeepLinkListId(null);
      }
      await setLastActiveListId(null);
      queryClient.removeQueries({ queryKey: ["todos", listIdToReplace] });
      queryClient.removeQueries({ queryKey: ["list_meta", listIdToReplace] });
      queryClient.removeQueries({ queryKey: ["delete-requests", listIdToReplace] });
      void queryClient.invalidateQueries({ queryKey: ["lists"] });

      if (pendingDeepLinkListIdRef.current || activeListIdRef.current !== listIdToReplace) {
        return;
      }
      try {
        const fallbackId = await fetchOrCreateActiveListId();
        if (pendingDeepLinkListIdRef.current || activeListIdRef.current !== listIdToReplace) {
          return;
        }
        commitActiveListId(fallbackId);
        if (opts?.notifyUser) {
          const message =
            opts.reasonCode === SYNC_WS_CLOSE_NOT_FOUND || opts.reasonCode === 404
              ? "This list was deleted"
              : "You no longer have access to this list";
          showToast(message, "info");
        }
      } catch (fallbackErr: unknown) {
        if (activeListIdRef.current !== listIdToReplace) return;
        commitActiveListId(null);
        setListError(extractErrorMessage(fallbackErr, "Failed to load your lists."));
      }
    },
    [commitActiveListId, queryClient, setPendingDeepLinkListId, showToast]
  );

  const refreshListMetaInBackground = useCallback(
    (listIdToVerify: string, resolveEpoch: number) => {
      callMobileApi<{ list?: TodoList }>(API_ENDPOINTS.lists.get(listIdToVerify))
        .then(async (res) => {
          if (accountSwitchEpochRef.current !== resolveEpoch) return;
          const refreshedList = res.data?.list as TodoList | undefined;
          if (!refreshedList) return;
          queryClient.setQueryData(["list_meta", listIdToVerify], refreshedList);
          if (refreshedList.isArchived && !pendingDeepLinkListIdRef.current) {
            await recoverFromRemovedList(listIdToVerify);
          }
        })
        .catch(async (e: unknown) => {
          if (accountSwitchEpochRef.current !== resolveEpoch) return;
          if (isMissingListError(e)) await recoverFromRemovedList(listIdToVerify);
        });
    },
    [queryClient, recoverFromRemovedList]
  );

  const resolveActiveList = useCallback(
    async (opts?: { bypassCache?: boolean }) => {
      const resolveEpoch = accountSwitchEpochRef.current;
      const isStale = () => accountSwitchEpochRef.current !== resolveEpoch;
      const hasPending = () => Boolean(pendingDeepLinkListIdRef.current);

      if (pendingDeepLinkListIdRef.current) {
        commitActiveListId(pendingDeepLinkListIdRef.current);
        setListLoading(false);
        setListError(null);
        return;
      }

      if (!activeListIdRef.current) setListLoading(true);
      setListError(null);

      try {
        if (!opts?.bypassCache) {
          const lastId = await getLastActiveListId();
          if (isStale()) return;
          if (lastId && hasCachedListEntry(queryClient, lastId)) {
            commitActiveListId(pendingDeepLinkListIdRef.current ?? lastId);
            setListLoading(false);
            if (!hasPending()) refreshListMetaInBackground(lastId, resolveEpoch);
            return;
          }
          if (lastId) {
            const verified = await resolveCachedOrRemoteListId({
              queryClient,
              lastId,
              hasPendingDeepLink: hasPending,
              isStale,
            });
            if (isStale()) return;
            if (verified) {
              commitActiveListId(pendingDeepLinkListIdRef.current ?? verified);
              return;
            }
          }
          const firstCached = queryClient
            .getQueryData<TodoList[]>(["lists", "all"])
            ?.find((l) => !l.isArchived);
          if (firstCached && !hasPending()) {
            commitActiveListId(firstCached.id);
            setListLoading(false);
            refreshListMetaInBackground(firstCached.id, resolveEpoch);
            return;
          }
        }

        const fetchedId = await fetchOrCreateActiveListId();
        if (isStale()) return;
        commitActiveListId(pendingDeepLinkListIdRef.current ?? fetchedId);
      } catch (e: unknown) {
        if (isStale()) return;
        console.error("Failed to resolve active list", e);
        if (!activeListIdRef.current) {
          commitActiveListId(null);
          setListError(extractErrorMessage(e, "Failed to load your lists."));
        }
      } finally {
        if (!isStale()) setListLoading(false);
      }
    },
    [commitActiveListId, queryClient, refreshListMetaInBackground]
  );

  const isSignedIn = Boolean(token);
  useEffect(() => {
    return () => {
      accountSwitchEpochRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (!isSignedIn) {
      accountSwitchEpochRef.current += 1;
      wasSignedInRef.current = false;
      prevActiveUserIdRef.current = null;
      activeListIdRef.current = null;
      return;
    }
    const nextUserId = userId ?? null;
    if (!wasSignedInRef.current) {
      accountSwitchEpochRef.current += 1;
      wasSignedInRef.current = true;
      prevActiveUserIdRef.current = nextUserId;
      void resolveActiveList();
      return;
    }
    if (nextUserId && prevActiveUserIdRef.current && nextUserId !== prevActiveUserIdRef.current) {
      const switchEpoch = ++accountSwitchEpochRef.current;
      prevActiveUserIdRef.current = nextUserId;
      setPendingDeepLinkListId(null);
      commitActiveListId(null);
      onAccountSwitched();
      void (async () => {
        await queryClient.cancelQueries();
        if (accountSwitchEpochRef.current !== switchEpoch) return;
        queryClient.clear();
        await setLastActiveListId(null);
        if (accountSwitchEpochRef.current !== switchEpoch) return;
        await resolveActiveList({ bypassCache: true });
      })();
      return;
    }
    if (nextUserId && !prevActiveUserIdRef.current) {
      prevActiveUserIdRef.current = nextUserId;
    }
    void queryClient.invalidateQueries({ queryKey: ["lists"] });
    const currentListId = activeListIdRef.current;
    if (currentListId) {
      void queryClient.invalidateQueries({ queryKey: ["todos", currentListId] });
      void queryClient.invalidateQueries({ queryKey: ["list_meta", currentListId] });
    }
  }, [
    commitActiveListId,
    isSignedIn,
    onAccountSwitched,
    queryClient,
    resolveActiveList,
    setPendingDeepLinkListId,
    token,
    userId,
  ]);

  const clearForSignOut = useCallback(() => {
    setActiveListId(null);
    setListError(null);
    setListLoading(false);
  }, []);

  return {
    activeListId,
    activeListIdRef,
    listLoading,
    setListLoading,
    listError,
    setListError,
    pendingDeepLinkListId,
    setPendingDeepLinkListId,
    commitActiveListId,
    recoverFromRemovedList,
    resolveActiveList,
    clearForSignOut,
  };
}
