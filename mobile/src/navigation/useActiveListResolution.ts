import { useCallback, useEffect, useRef, useState } from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { callMobileApi } from '../api/callMobileApi';
import { getLastActiveListId, setLastActiveListId } from '../services/widgetPreferences';
import { syncActiveList } from '../services/widgetSync';
import { API_ENDPOINTS, SYNC_WS_CLOSE_NOT_FOUND, type TodoList } from '../shared';

export async function fetchOrCreateActiveListId(): Promise<string> {
  const res = await callMobileApi<{ lists?: { id: string }[] }>(API_ENDPOINTS.lists.list());
  const lists = (res.data.lists || []) as { id: string }[];
  if (lists.length > 0) return lists[0].id;

  const created = await callMobileApi<{ list?: { id?: string } }>(API_ENDPOINTS.lists.create(), {
    name: '🎓 My Tasks',
  });
  const newId = created.data?.list?.id;
  if (!newId) throw new Error('Could not create a default list.');
  return newId;
}

function hasCachedListEntry(queryClient: QueryClient, listId: string): boolean {
  const cachedMeta = queryClient.getQueryData<TodoList>(['list_meta', listId]);
  if (cachedMeta?.isArchived) return false;
  if (cachedMeta || queryClient.getQueryData(['todos', listId])) return true;
  const allLists = queryClient.getQueryData<TodoList[]>(['lists', 'all']);
  return Boolean(allLists?.some((l) => l.id === listId && !l.isArchived));
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}

function isMissingListError(err: unknown): boolean {
  const response = asRecord(asRecord(err)?.response);
  const status = response?.status;
  return status === 403 || status === 404;
}

function extractErrorMessage(err: unknown, fallback: string): string {
  const errObj = asRecord(err);
  const dataObj = asRecord(asRecord(errObj?.response)?.data);
  if (typeof dataObj?.error === 'string' && dataObj.error) return dataObj.error;
  if (typeof errObj?.message === 'string' && errObj.message) return errObj.message;
  return fallback;
}

function removedListToastMessage(reasonCode?: number): string {
  if (reasonCode === SYNC_WS_CLOSE_NOT_FOUND || reasonCode === 404) {
    return 'This list was deleted';
  }
  return 'You no longer have access to this list';
}

interface RemoteListVerifyOptions {
  queryClient: QueryClient;
  lastId: string;
  hasPendingDeepLink: () => boolean;
  isStale: () => boolean;
}

async function fetchAndCacheList(queryClient: QueryClient, listId: string) {
  const res = await callMobileApi<{ list?: TodoList }>(API_ENDPOINTS.lists.get(listId));
  const fetchedList = res.data?.list;
  if (fetchedList) queryClient.setQueryData(['list_meta', listId], fetchedList);
  return fetchedList;
}

async function clearArchivedLastList(hasPendingDeepLink: () => boolean): Promise<boolean> {
  if (hasPendingDeepLink()) return false;
  await setLastActiveListId(null);
  return true;
}

async function resolveCachedOrRemoteListId(
  options: RemoteListVerifyOptions,
): Promise<string | null> {
  const { queryClient, lastId, hasPendingDeepLink, isStale } = options;
  const cachedMeta = queryClient.getQueryData<TodoList>(['list_meta', lastId]);
  if (cachedMeta?.isArchived && (await clearArchivedLastList(hasPendingDeepLink))) {
    return null;
  }

  try {
    const fetchedList = await fetchAndCacheList(queryClient, lastId);
    if (isStale()) return null;
    if (fetchedList?.isArchived && (await clearArchivedLastList(hasPendingDeepLink))) {
      return null;
    }
    return lastId;
  } catch (err: unknown) {
    if (isStale()) return null;
    if (!isMissingListError(err)) return lastId;
    await setLastActiveListId(null);
    return null;
  }
}

interface CachedResolveResult {
  listId: string | null;
  needsBackgroundVerify: boolean;
}

async function lookupCachedOrLastList(
  options: Omit<RemoteListVerifyOptions, 'lastId'>,
): Promise<CachedResolveResult> {
  const lastId = await getLastActiveListId();
  if (options.isStale()) return { listId: null, needsBackgroundVerify: false };

  if (lastId && hasCachedListEntry(options.queryClient, lastId)) {
    return { listId: lastId, needsBackgroundVerify: !options.hasPendingDeepLink() };
  }
  if (lastId) {
    const verified = await resolveCachedOrRemoteListId({ ...options, lastId });
    return { listId: verified, needsBackgroundVerify: false };
  }
  const firstCached = options.queryClient
    .getQueryData<TodoList[]>(['lists', 'all'])
    ?.find((l) => !l.isArchived);
  if (firstCached && !options.hasPendingDeepLink()) {
    return { listId: firstCached.id, needsBackgroundVerify: true };
  }
  return { listId: null, needsBackgroundVerify: false };
}

function refreshListMetaInBackground(options: {
  queryClient: QueryClient;
  listId: string;
  isStale: () => boolean;
  hasPendingDeepLink: () => boolean;
  onRemoved: (listId: string) => Promise<void>;
}): void {
  fetchAndCacheList(options.queryClient, options.listId)
    .then(async (refreshed) => {
      if (options.isStale() || !refreshed?.isArchived || options.hasPendingDeepLink()) return;
      await options.onRemoved(options.listId);
    })
    .catch(async (err: unknown) => {
      if (options.isStale() || !isMissingListError(err)) return;
      await options.onRemoved(options.listId);
    });
}

function clearListQueries(queryClient: QueryClient, listId: string): void {
  queryClient.removeQueries({ queryKey: ['todos', listId] });
  queryClient.removeQueries({ queryKey: ['list_meta', listId] });
  queryClient.removeQueries({ queryKey: ['delete-requests', listId] });
  void queryClient.invalidateQueries({ queryKey: ['lists'] });
}

interface RecoveryContext {
  listIdToReplace: string;
  opts?: { reasonCode?: number; notifyUser?: boolean; clearMatchingDeepLink?: boolean };
  queryClient: QueryClient;
  activeListIdRef: React.MutableRefObject<string | null>;
  pendingDeepLinkRef: React.MutableRefObject<string | null>;
  setPendingDeepLinkListId: (listId: string | null) => void;
  commitActiveListId: (listId: string | null) => void;
  setListError: (error: string | null) => void;
  showToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

function clearMatchingPendingDeepLink(ctx: RecoveryContext): void {
  if (!ctx.opts?.clearMatchingDeepLink) return;
  if (ctx.pendingDeepLinkRef.current !== ctx.listIdToReplace) return;
  ctx.setPendingDeepLinkListId(null);
}

function shouldReplaceActiveList(ctx: RecoveryContext): boolean {
  if (ctx.pendingDeepLinkRef.current) return false;
  return ctx.activeListIdRef.current === ctx.listIdToReplace;
}

function applyRecoveredFallbackList(ctx: RecoveryContext, fallbackId: string): void {
  if (!shouldReplaceActiveList(ctx)) return;
  ctx.commitActiveListId(fallbackId);
  if (ctx.opts?.notifyUser) {
    ctx.showToast(removedListToastMessage(ctx.opts.reasonCode), 'info');
  }
}

function handleRecoveryError(ctx: RecoveryContext, err: unknown): void {
  if (ctx.activeListIdRef.current !== ctx.listIdToReplace) return;
  ctx.commitActiveListId(null);
  ctx.setListError(extractErrorMessage(err, 'Failed to load your lists.'));
}

async function runListRecovery(ctx: RecoveryContext): Promise<void> {
  clearMatchingPendingDeepLink(ctx);
  await setLastActiveListId(null);
  clearListQueries(ctx.queryClient, ctx.listIdToReplace);
  if (!shouldReplaceActiveList(ctx)) return;

  try {
    const fallbackId = await fetchOrCreateActiveListId();
    applyRecoveredFallbackList(ctx, fallbackId);
  } catch (err: unknown) {
    handleRecoveryError(ctx, err);
  }
}

interface ResolveStateContext {
  opts?: { bypassCache?: boolean };
  queryClient: QueryClient;
  accountSwitchEpochRef: React.MutableRefObject<number>;
  activeListIdRef: React.MutableRefObject<string | null>;
  pendingDeepLinkRef: React.MutableRefObject<string | null>;
  commitActiveListId: (listId: string | null) => void;
  setListLoading: (loading: boolean) => void;
  setListError: (error: string | null) => void;
  onBackgroundRemoved: (listId: string) => Promise<void>;
}

async function tryApplyCachedResolution(
  ctx: ResolveStateContext,
  isStale: () => boolean,
  hasPendingDeepLink: () => boolean,
): Promise<boolean> {
  if (ctx.opts?.bypassCache) return false;
  const cached = await lookupCachedOrLastList({
    queryClient: ctx.queryClient,
    hasPendingDeepLink,
    isStale,
  });
  if (isStale()) return true;
  if (!cached.listId) return false;

  ctx.commitActiveListId(ctx.pendingDeepLinkRef.current ?? cached.listId);
  ctx.setListLoading(false);
  if (cached.needsBackgroundVerify) {
    refreshListMetaInBackground({
      queryClient: ctx.queryClient,
      listId: cached.listId,
      isStale,
      hasPendingDeepLink,
      onRemoved: ctx.onBackgroundRemoved,
    });
  }
  return true;
}

async function runResolveActiveList(ctx: ResolveStateContext): Promise<void> {
  const resolveEpoch = ctx.accountSwitchEpochRef.current;
  const isStale = () => ctx.accountSwitchEpochRef.current !== resolveEpoch;
  const hasPendingDeepLink = () => Boolean(ctx.pendingDeepLinkRef.current);

  if (ctx.pendingDeepLinkRef.current) {
    ctx.commitActiveListId(ctx.pendingDeepLinkRef.current);
    ctx.setListLoading(false);
    ctx.setListError(null);
    return;
  }
  if (!ctx.activeListIdRef.current) ctx.setListLoading(true);
  ctx.setListError(null);

  try {
    if (await tryApplyCachedResolution(ctx, isStale, hasPendingDeepLink)) return;
    const fetchedId = await fetchOrCreateActiveListId();
    if (!isStale()) ctx.commitActiveListId(ctx.pendingDeepLinkRef.current ?? fetchedId);
  } catch (err: unknown) {
    if (isStale()) return;
    console.error('Failed to resolve active list', err);
    if (!ctx.activeListIdRef.current) {
      ctx.commitActiveListId(null);
      ctx.setListError(extractErrorMessage(err, 'Failed to load your lists.'));
    }
  } finally {
    if (!isStale()) ctx.setListLoading(false);
  }
}

interface AccountLifecycleOptions {
  token: string | null;
  userId?: string;
  queryClient: QueryClient;
  epochRef: React.MutableRefObject<number>;
  activeListIdRef: React.MutableRefObject<string | null>;
  setPendingDeepLinkListId: (listId: string | null) => void;
  commitActiveListId: (listId: string | null) => void;
  resolveActiveList: (opts?: { bypassCache?: boolean }) => Promise<void>;
  onAccountSwitched: () => void;
}

function invalidateActiveListQueries(queryClient: QueryClient, listId: string | null): void {
  void queryClient.invalidateQueries({ queryKey: ['lists'] });
  if (!listId) return;
  void queryClient.invalidateQueries({ queryKey: ['todos', listId] });
  void queryClient.invalidateQueries({ queryKey: ['list_meta', listId] });
}

async function runAccountSwitchReset(
  options: AccountLifecycleOptions,
  switchEpoch: number,
): Promise<void> {
  await options.queryClient.cancelQueries();
  if (options.epochRef.current !== switchEpoch) return;
  options.queryClient.clear();
  await setLastActiveListId(null);
  if (options.epochRef.current !== switchEpoch) return;
  await options.resolveActiveList({ bypassCache: true });
}

function handleAccountLifecycleChange(
  options: AccountLifecycleOptions,
  refs: {
    wasSignedInRef: React.MutableRefObject<boolean>;
    prevUserIdRef: React.MutableRefObject<string | null>;
  },
): void {
  if (!options.token) {
    options.epochRef.current += 1;
    refs.wasSignedInRef.current = false;
    refs.prevUserIdRef.current = null;
    options.activeListIdRef.current = null;
    return;
  }
  const nextUserId = options.userId ?? null;
  if (!refs.wasSignedInRef.current) {
    options.epochRef.current += 1;
    refs.wasSignedInRef.current = true;
    refs.prevUserIdRef.current = nextUserId;
    void options.resolveActiveList();
    return;
  }
  const didSwitch = Boolean(
    nextUserId && refs.prevUserIdRef.current && nextUserId !== refs.prevUserIdRef.current,
  );
  if (didSwitch) {
    const switchEpoch = ++options.epochRef.current;
    refs.prevUserIdRef.current = nextUserId;
    options.setPendingDeepLinkListId(null);
    options.commitActiveListId(null);
    options.onAccountSwitched();
    void runAccountSwitchReset(options, switchEpoch);
    return;
  }
  if (nextUserId && !refs.prevUserIdRef.current) refs.prevUserIdRef.current = nextUserId;
  invalidateActiveListQueries(options.queryClient, options.activeListIdRef.current);
}

function useAccountListLifecycle(options: AccountLifecycleOptions): void {
  const wasSignedInRef = useRef(false);
  const prevUserIdRef = useRef<string | null>(null);
  const {
    token,
    userId,
    queryClient,
    epochRef,
    activeListIdRef,
    setPendingDeepLinkListId,
    commitActiveListId,
    resolveActiveList,
    onAccountSwitched,
  } = options;

  useEffect(
    () => () => {
      epochRef.current += 1;
    },
    [epochRef],
  );

  useEffect(() => {
    handleAccountLifecycleChange(
      {
        token,
        userId,
        queryClient,
        epochRef,
        activeListIdRef,
        setPendingDeepLinkListId,
        commitActiveListId,
        resolveActiveList,
        onAccountSwitched,
      },
      { wasSignedInRef, prevUserIdRef },
    );
  }, [
    activeListIdRef,
    commitActiveListId,
    epochRef,
    onAccountSwitched,
    queryClient,
    resolveActiveList,
    setPendingDeepLinkListId,
    token,
    userId,
  ]);
}

export interface UseActiveListResolutionOptions {
  token: string | null;
  userId?: string;
  queryClient: QueryClient;
  showToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
  onAccountSwitched: () => void;
}

export function useActiveListResolution(options: UseActiveListResolutionOptions) {
  const { token, userId, queryClient, showToast, onAccountSwitched } = options;
  const [activeListId, setActiveListId] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [pendingDeepLinkListId, setPendingDeepLinkListIdState] = useState<string | null>(null);
  const activeListIdRef = useRef<string | null>(null);
  const pendingDeepLinkRef = useRef<string | null>(null);
  const epochRef = useRef(0);

  const setPendingDeepLinkListId = useCallback((listId: string | null) => {
    pendingDeepLinkRef.current = listId;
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
    (
      listIdToReplace: string,
      opts?: { reasonCode?: number; notifyUser?: boolean; clearMatchingDeepLink?: boolean },
    ) =>
      runListRecovery({
        listIdToReplace,
        opts,
        queryClient,
        activeListIdRef,
        pendingDeepLinkRef,
        setPendingDeepLinkListId,
        commitActiveListId,
        setListError,
        showToast,
      }),
    [commitActiveListId, queryClient, setPendingDeepLinkListId, showToast],
  );

  const resolveActiveList = useCallback(
    (opts?: { bypassCache?: boolean }) =>
      runResolveActiveList({
        opts,
        queryClient,
        accountSwitchEpochRef: epochRef,
        activeListIdRef,
        pendingDeepLinkRef,
        commitActiveListId,
        setListLoading,
        setListError,
        onBackgroundRemoved: (id) => recoverFromRemovedList(id),
      }),
    [commitActiveListId, queryClient, recoverFromRemovedList],
  );

  useAccountListLifecycle({
    token,
    userId,
    queryClient,
    epochRef,
    activeListIdRef,
    setPendingDeepLinkListId,
    commitActiveListId,
    resolveActiveList,
    onAccountSwitched,
  });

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
