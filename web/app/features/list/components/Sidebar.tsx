import { Suspense, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { Await, href, Link, useRevalidator, type FetcherWithComponents } from 'react-router';
import { ProfileAvatar } from '~/components/profile-avatar';
import {
  API_ENDPOINTS,
  isListCompleted,
  type PendingDeleteRequest,
  type SmartViewKind,
} from '@synx/shared';
import { callWebApi } from '~/lib/api-client';
import { SignOutConfirmModal, useSignOutConfirm } from '~/components/SignOutConfirmModal';
import type { GuestList } from '../guest-lists';
import { ChristmasSleighGlide, ChristmasSnowman, FrostSnowdriftTrim } from './ChristmasDecorations';

interface SidebarProps {
  isSidebarOpen: boolean;
  setIsSidebarOpen: Dispatch<SetStateAction<boolean>>;
  isCreatingList: boolean;
  lists: GuestList[];
  activeListId: string | undefined;
  userId: string;
  pendingDeleteRequests: PendingDeleteRequest[];
  ownedPendingDeleteRequests?: Promise<PendingDeleteRequest[]>;
  providerProfile?: Promise<{
    avatarUrl: string | null;
    suggestedDisplayName: string | null;
  } | null>;
  setListToDelete: (list: { id: string; name: string } | null) => void;
  setListToRename: (list: { id: string; name: string } | null) => void;
  setRenameInput: (name: string) => void;
  settingsFetcher: FetcherWithComponents<unknown>;
  setIsCreateListOpen: (open: boolean) => void;
  isLoggedIn: boolean;
  settings?: {
    avatarUrl?: string | null;
    [key: string]: unknown;
  };
  profileLabel: {
    primary: string;
    secondary: string;
    initials: string;
  };
  setIsProfileOpen: (open: boolean) => void;
  archiveSuggestionsEnabled?: boolean;
  onArchiveList?: (listId: string) => void;
  onUnarchiveList?: (listId: string) => void;
  draftCountsByList?: Record<string, number>;
  onOpenGlobalSearch?: () => void;
  activeSmartView?: SmartViewKind | null;
  onSelectSmartView?: (kind: SmartViewKind | null) => void;
  smartViewCounts?: Record<SmartViewKind, number>;
  activeTimeInsights?: boolean;
  onSelectTimeInsights?: (active: boolean) => void;
  isChristmasTheme?: boolean;
  festiveAnimationsActive?: boolean;
  isDocumentHidden?: boolean;
  snowmanBounceSeq?: number;
}

export function Sidebar({
  isSidebarOpen,
  setIsSidebarOpen,
  isCreatingList,
  lists,
  activeListId,
  userId,
  pendingDeleteRequests,
  ownedPendingDeleteRequests,
  providerProfile,
  setListToDelete,
  setListToRename,
  setRenameInput,
  settingsFetcher,
  setIsCreateListOpen,
  isLoggedIn,
  settings,
  profileLabel,
  setIsProfileOpen,
  archiveSuggestionsEnabled = true,
  onArchiveList,
  onUnarchiveList,
  draftCountsByList,
  onOpenGlobalSearch,
  activeSmartView = null,
  onSelectSmartView,
  smartViewCounts,
  activeTimeInsights = false,
  onSelectTimeInsights,
  isChristmasTheme = false,
  festiveAnimationsActive = false,
  isDocumentHidden = false,
  snowmanBounceSeq = 0,
}: SidebarProps) {
  const { pendingSignOut, handleSignOutSubmit, cancelSignOut, confirmSignOut } =
    useSignOutConfirm(userId);
  const revalidator = useRevalidator();
  const [isArchivedExpanded, setIsArchivedExpanded] = useState(false);
  const [mutedOverrides, setMutedOverrides] = useState<Record<string, boolean>>({});
  const [mutingListIds, setMutingListIds] = useState<Record<string, boolean>>({});
  const prevListsRef = useRef(lists);

  useEffect(() => {
    const listsChanged = prevListsRef.current !== lists;
    prevListsRef.current = lists;
    setMutedOverrides((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      let changed = false;
      const next: Record<string, boolean> = {};
      const byId = new Map(lists.map((l) => [l.id, l]));
      for (const listId of keys) {
        if (mutingListIds[listId]) {
          next[listId] = prev[listId];
          continue;
        }
        const serverList = byId.get(listId);
        if (
          !serverList ||
          Boolean(serverList.notifications_muted) === prev[listId] ||
          listsChanged
        ) {
          changed = true;
          continue;
        }
        next[listId] = prev[listId];
      }
      return changed ? next : prev;
    });
  }, [lists, mutingListIds]);

  const handleToggleSharedNotifications = async (listId: string, currentMuted: boolean) => {
    if (mutingListIds[listId]) return;
    const nextMuted = !currentMuted;
    setMutedOverrides((prev) => ({ ...prev, [listId]: nextMuted }));
    setMutingListIds((prev) => ({ ...prev, [listId]: true }));
    try {
      const res = await callWebApi(API_ENDPOINTS.lists.updateSharedPreferences(listId), {
        body: { notificationsMuted: nextMuted },
      });
      if (!res.ok) {
        throw new Error('Failed to update notification preference');
      }
      void revalidator.revalidate();
    } catch {
      setMutedOverrides((prev) => ({ ...prev, [listId]: currentMuted }));
    } finally {
      setMutingListIds((prev) => {
        const next = { ...prev };
        delete next[listId];
        return next;
      });
    }
  };
  const allOwnedLists = lists.filter((l) => l.owner_id === userId);
  const myLists = isLoggedIn ? allOwnedLists.filter((l) => !l.archived_at) : allOwnedLists;
  const sharedLists = isLoggedIn
    ? lists.filter((l) => l.owner_id !== userId && !l.archived_at)
    : lists.filter((l) => l.owner_id !== userId);
  const archivedLists = isLoggedIn
    ? lists
        .filter((l) => Boolean(l.archived_at))
        .sort((a, b) => (b.archived_at ?? 0) - (a.archived_at ?? 0))
    : [];
  if (archivedLists.length === 0 && isArchivedExpanded) {
    setIsArchivedExpanded(false);
  }
  const activeListIsArchived = archivedLists.some((l) => l.id === activeListId);
  const showArchivedLists = isArchivedExpanded || activeListIsArchived;

  const renderListRow = (list: GuestList, opts: { shared?: boolean; archived?: boolean }) => {
    const isActive = list.id === activeListId;
    const isRowShared = opts.shared ?? list.owner_id !== userId;
    const isCompletedList =
      !opts.archived && isLoggedIn && archiveSuggestionsEnabled && isListCompleted(list.todos);
    const remainingCount = (list.todos || []).filter((t) => !t.completed).length;
    const pendingForList = pendingDeleteRequests.filter((r) => r.listId === list.id).length;
    const unsavedDraftCount = draftCountsByList?.[list.id] ?? 0;
    const unsavedDraftLabel =
      unsavedDraftCount === 1 ? '1 unsaved edit' : `${unsavedDraftCount} unsaved edits`;
    const listPendingDelete = pendingDeleteRequests.some(
      (r) => r.listId === list.id && r.targetType === 'list',
    );
    const shouldPrefetch = !isActive && (isLoggedIn || isRowShared);
    return (
      <div
        key={list.id}
        className={`group relative flex items-center justify-between rounded-xl px-3 py-2.5 transition-all duration-200 border
          ${
            isActive
              ? 'bg-themeAccentBg border-themeAccentRing text-themeAccentText'
              : 'bg-transparent border-transparent text-slate-400 hover:text-slate-200 hover:bg-themeCardHover'
          }`}
      >
        <Link
          to={href('/:id', { id: list.id })}
          prefetch={shouldPrefetch ? 'intent' : 'none'}
          onClick={() => setIsSidebarOpen(false)}
          className="flex items-center gap-2.5 flex-1 min-w-0"
        >
          <svg
            className={`w-4 h-4 flex-shrink-0 ${isActive ? 'text-themeAccentText' : 'text-slate-500'}`}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
            />
          </svg>
          <span className="text-xs font-semibold truncate">{list.name}</span>
          {isRowShared && list.owner_display_name ? (
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-white/[0.04] text-slate-400 font-medium shrink-0 truncate max-w-[7rem]">
              {list.owner_display_name}
            </span>
          ) : list.category ? (
            <span className="text-[9px] px-1.5 py-0.5 rounded bg-white/[0.04] text-slate-400 font-medium shrink-0">
              {list.category}
            </span>
          ) : null}
        </Link>

        <div className="flex items-center gap-1.5">
          {unsavedDraftCount > 0 && (
            <span
              data-testid={`unsaved-draft-count-${list.id}`}
              className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/35 text-amber-800 dark:text-amber-300 shrink-0"
              title={unsavedDraftLabel}
              aria-label={unsavedDraftLabel}
            >
              {unsavedDraftCount}
            </span>
          )}
          {!isRowShared &&
            (ownedPendingDeleteRequests ? (
              <Suspense fallback={null}>
                <Await resolve={ownedPendingDeleteRequests}>
                  {(resolvedPending) => {
                    const count = (resolvedPending || []).filter(
                      (r) => r.listId === list.id,
                    ).length;
                    if (count <= 0) return null;
                    return (
                      <span
                        className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300"
                        title={`${count} delete request${count === 1 ? '' : 's'} waiting`}
                      >
                        {count}
                      </span>
                    );
                  }}
                </Await>
              </Suspense>
            ) : pendingForList > 0 ? (
              <span
                className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300"
                title={`${pendingForList} delete request${pendingForList === 1 ? '' : 's'} waiting`}
              >
                {pendingForList}
              </span>
            ) : null)}
          {isCompletedList && (
            <span
              data-testid={`archive-hint-${list.id}`}
              className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 shrink-0"
              title="All tasks done — ready to archive"
            >
              All done
            </span>
          )}
          {remainingCount > 0 && (
            <span
              className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${isActive ? 'bg-themeAccentBg text-themeAccentText' : 'bg-white/5 text-slate-400'}`}
            >
              {remainingCount}
            </span>
          )}

          <div className="opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 group-focus-within:opacity-100 flex items-center gap-1 transition-opacity duration-200 bg-slate-900/90 px-1 py-0.5 rounded-md border border-white/5 shadow-sm absolute right-2">
            {isLoggedIn &&
              (opts.archived ? (
                <button
                  type="button"
                  data-testid={`unarchive-list-${list.id}`}
                  aria-label="Unarchive list"
                  title="Unarchive list"
                  onClick={() => {
                    if (onUnarchiveList) {
                      onUnarchiveList(list.id);
                    } else {
                      void settingsFetcher.submit(
                        { intent: 'unarchiveList', listId: list.id },
                        { method: 'post' },
                      );
                    }
                  }}
                  className="text-slate-400 hover:text-emerald-300 p-0.5 rounded transition-colors cursor-pointer"
                >
                  <svg
                    className="w-3.5 h-3.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6"
                    />
                  </svg>
                </button>
              ) : (
                <button
                  type="button"
                  data-testid={`archive-list-${list.id}`}
                  aria-label="Archive list"
                  title="Archive list"
                  onClick={() => {
                    if (onArchiveList) {
                      onArchiveList(list.id);
                    } else {
                      void settingsFetcher.submit(
                        { intent: 'archiveList', listId: list.id },
                        { method: 'post' },
                      );
                    }
                  }}
                  className="text-slate-500 hover:text-themeAccentText p-0.5 rounded transition-colors cursor-pointer"
                >
                  <svg
                    className="w-3.5 h-3.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4"
                    />
                  </svg>
                </button>
              ))}
            {isRowShared ? (
              <>
                {list.share_mode === 'public_edit' &&
                  (() => {
                    const isMuted =
                      list.id in mutedOverrides
                        ? mutedOverrides[list.id]
                        : Boolean(list.notifications_muted);
                    const isUpdatingMute = mutingListIds[list.id];
                    const label = isMuted ? 'Unmute notifications' : 'Mute notifications';
                    return (
                      <button
                        type="button"
                        data-testid={`toggle-shared-mute-${list.id}`}
                        aria-label={label}
                        aria-pressed={isMuted}
                        title={label}
                        disabled={isUpdatingMute}
                        onClick={() => void handleToggleSharedNotifications(list.id, isMuted)}
                        className={`p-0.5 rounded transition-colors cursor-pointer disabled:opacity-50 ${
                          isMuted
                            ? 'text-amber-300 hover:text-amber-200'
                            : 'text-slate-500 hover:text-themeAccentText'
                        }`}
                      >
                        {isMuted ? (
                          <svg
                            className="w-3.5 h-3.5"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            strokeWidth="2"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M13.73 21a2 2 0 01-3.46 0M18.63 13A17.89 17.89 0 0118 8M6.26 6.26A5.86 5.86 0 006 8c0 7-3 9-3 9h14M18 8a6 6 0 00-9.33-5M2 2l20 20"
                            />
                          </svg>
                        ) : (
                          <svg
                            className="w-3.5 h-3.5"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            strokeWidth="2"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
                            />
                          </svg>
                        )}
                      </button>
                    );
                  })()}
                {list.share_mode === 'public_edit' && !listPendingDelete && (
                  <button
                    type="button"
                    onClick={() => setListToDelete({ id: list.id, name: list.name })}
                    className="text-slate-500 hover:text-rose-400 p-0.5 rounded transition-colors"
                    title="Request delete (owner must approve)"
                    aria-label={`Request delete for ${list.name}`}
                  >
                    <svg
                      className="w-3.5 h-3.5"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                      />
                    </svg>
                  </button>
                )}
                {listPendingDelete && (
                  <span className="text-[9px] text-amber-300 px-1" title="Delete requested">
                    Pending
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    void settingsFetcher.submit(
                      { intent: 'removeSharedList', listId: list.id },
                      { method: 'post' },
                    );
                  }}
                  className="text-slate-500 hover:text-rose-400 p-0.5 rounded transition-colors"
                  title="Remove from Shared with me"
                  aria-label={`Remove ${list.name} from Shared with me`}
                >
                  <svg
                    className="w-3.5 h-3.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setListToRename({ id: list.id, name: list.name });
                    setRenameInput(list.name);
                  }}
                  className="text-slate-500 hover:text-themeAccentText p-0.5 rounded transition-colors"
                  title="Rename list"
                  aria-label={`Rename ${list.name}`}
                >
                  <svg
                    className="w-3.5 h-3.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"
                    />
                  </svg>
                </button>
                {allOwnedLists.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setListToDelete({ id: list.id, name: list.name })}
                    className="text-slate-500 hover:text-rose-400 p-0.5 rounded transition-colors"
                    title="Delete list"
                    aria-label={`Delete ${list.name}`}
                  >
                    <svg
                      className="w-3.5 h-3.5"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                      />
                    </svg>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* ── Mobile Sidebar Overlay ───────────────────────── */}
      {isSidebarOpen && (
        <div
          role="presentation"
          onClick={() => setIsSidebarOpen(false)}
          className="fixed inset-0 z-30 bg-black/60 backdrop-blur-sm docked:hidden cursor-pointer"
        />
      )}

      {/* ── Sidebar Component (Desktop and Mobile drawer) ──── */}
      <aside
        className={`fixed docked:sticky top-0 left-0 bottom-0 z-40 docked:z-10 h-full max-h-dvh docked:h-screen docked:max-h-screen w-[min(280px,85vw)] docked:w-full docked:max-w-none docked:min-w-0 bg-themeSidebar border-r border-themeBorder p-5 flex flex-col justify-between overflow-hidden transition-transform duration-300 docked:transform-none shadow-2xl docked:shadow-none
          ${isChristmasTheme ? 'backdrop-blur-md border-sky-200/20 shadow-[inset_0_1px_0_rgba(186,230,253,0.18)]' : ''}
          ${isSidebarOpen ? 'translate-x-0' : '-translate-x-full docked:translate-x-0'}`}
      >
        {isChristmasTheme && <FrostSnowdriftTrim className="absolute top-0 left-0 right-0 z-20" />}
        <div className="flex-1 flex flex-col min-h-0">
          {/* Logo */}
          <div className="hidden docked:flex items-center gap-3 mb-6">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-themeAccentFrom to-themeAccentTo flex items-center justify-center shadow-lg shadow-themeAccentFrom/25">
              <svg
                className="w-5 h-5 text-white"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth="2.5"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4"
                />
              </svg>
            </div>
            <span className="font-extrabold text-xl bg-gradient-to-r from-white to-slate-350 bg-clip-text text-transparent tracking-tight font-display">
              sYnX
            </span>
          </div>

          {onOpenGlobalSearch && (
            <button
              type="button"
              data-testid="sidebar-global-search-btn"
              onClick={() => {
                setIsSidebarOpen(false);
                onOpenGlobalSearch();
              }}
              className="w-full flex items-center justify-between gap-2 px-3 py-2 mb-4 rounded-xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.06] text-xs text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 truncate">
                <svg
                  className="w-3.5 h-3.5 shrink-0"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                  />
                </svg>
                <span className="truncate">Search &amp; jump...</span>
              </span>
              <kbd className="hidden sm:inline-flex px-1.5 py-0.5 text-[10px] font-mono text-slate-500 bg-slate-900 border border-white/10 rounded shrink-0">
                ⌘K
              </kbd>
            </button>
          )}

          {isCreatingList && (
            <div className="text-[10px] text-slate-500 flex items-center gap-1.5 px-1 mb-4">
              <svg
                className="w-3.5 h-3.5 animate-spin text-themeAccentFrom"
                fill="none"
                viewBox="0 0 24 24"
              >
                <circle
                  className="opacity-25"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  strokeWidth="4"
                />
                <path
                  className="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                />
              </svg>
              Creating list...
            </div>
          )}

          {/* Lists Section — Smart Views + My lists vs Shared with me */}
          <div className="flex-1 flex flex-col min-h-0">
            <nav className="space-y-4 overflow-y-auto flex-1 min-h-0 pr-1 scrollbar-thin overscroll-contain">
              {onSelectSmartView && (
                <div>
                  <h3 className="text-[10px] font-bold uppercase tracking-wider text-slate-500 px-1 mb-1.5">
                    Smart Views
                  </h3>
                  <div className="space-y-1">
                    {(
                      [
                        { kind: 'today', label: 'Today', icon: '☀️' },
                        { kind: 'overdue', label: 'Overdue', icon: '⚠️' },
                        { kind: 'upcoming', label: 'Upcoming', icon: '📆' },
                        { kind: 'unscheduled', label: 'Unscheduled', icon: '📥' },
                      ] as const
                    ).map(({ kind, label, icon }) => {
                      const count = smartViewCounts?.[kind] ?? 0;
                      const isSelected = activeSmartView === kind;
                      const isOverdueAlert = kind === 'overdue' && count > 0;
                      return (
                        <button
                          key={kind}
                          type="button"
                          data-testid={`sidebar-smart-view-${kind}`}
                          onClick={() => {
                            onSelectSmartView(isSelected ? null : kind);
                            setIsSidebarOpen(false);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-themeAccentBg text-themeAccentText border border-themeAccentRing/30'
                              : isOverdueAlert
                                ? 'bg-rose-500/10 text-rose-200 border border-rose-500/20 hover:bg-rose-500/15'
                                : 'text-slate-300 hover:bg-white/[0.04] border border-transparent'
                          }`}
                        >
                          <span className="flex items-center gap-2 truncate">
                            <span className="text-xs leading-none">{icon}</span>
                            <span>{label}</span>
                          </span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold tabular-nums ${
                              isOverdueAlert
                                ? 'bg-rose-500/20 text-rose-300'
                                : 'bg-white/[0.06] text-slate-400'
                            }`}
                          >
                            {count}
                          </span>
                        </button>
                      );
                    })}
                    {onSelectTimeInsights && (
                      <button
                        type="button"
                        data-testid="sidebar-time-insights"
                        aria-label="Insights"
                        onClick={() => {
                          onSelectTimeInsights(!activeTimeInsights);
                          setIsSidebarOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                          activeTimeInsights
                            ? 'bg-themeAccentBg text-themeAccentText border border-themeAccentRing/30'
                            : 'text-slate-300 hover:bg-white/[0.04] border border-transparent'
                        }`}
                      >
                        <span className="flex items-center gap-2 truncate">
                          <span className="text-xs leading-none">📊</span>
                          <span>Insights</span>
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              )}
              <div>
                <div className="flex items-center justify-between mb-2 px-1">
                  <h3 className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    My lists
                  </h3>
                  <button
                    type="button"
                    onClick={() => setIsCreateListOpen(true)}
                    className="text-slate-500 hover:text-themeAccentText p-1 rounded-md hover:bg-white/[0.04] transition-all duration-205 cursor-pointer bg-transparent"
                    title="Create new list"
                    aria-label="Create new list"
                  >
                    <svg
                      className="w-4 h-4"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth="2.5"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                    </svg>
                  </button>
                </div>
                <div className="space-y-1">
                  {myLists.map((list) => renderListRow(list, {}))}
                  {myLists.length === 0 && (
                    <p className="text-[10px] text-slate-500 px-1 py-2">No lists yet</p>
                  )}
                </div>
              </div>
              {(isLoggedIn || sharedLists.length > 0) && (
                <div>
                  <div className="flex items-center justify-between mb-2 px-1">
                    <h3 className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      Shared with me
                    </h3>
                  </div>
                  <div className="space-y-1">
                    {sharedLists.map((list) => renderListRow(list, { shared: true }))}
                    {sharedLists.length === 0 && (
                      <p className="text-[10px] text-slate-500 px-1 py-2">
                        Open a shared link to add lists here
                      </p>
                    )}
                  </div>
                </div>
              )}
              {isLoggedIn && archivedLists.length > 0 && (
                <div>
                  <button
                    type="button"
                    data-testid="archived-section-toggle"
                    aria-expanded={showArchivedLists}
                    onClick={() => setIsArchivedExpanded((open) => !open)}
                    className="w-full flex items-center justify-between mb-2 px-1 text-left cursor-pointer group"
                  >
                    <h3 className="text-[10px] font-bold uppercase tracking-wider text-slate-500 group-hover:text-slate-300 transition-colors">
                      Archived ({archivedLists.length})
                    </h3>
                    <svg
                      className={`w-3.5 h-3.5 text-slate-500 transition-transform duration-200 ${showArchivedLists ? 'rotate-180' : ''}`}
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                  {showArchivedLists && (
                    <div className="space-y-1" data-testid="archived-lists-section">
                      {archivedLists.map((list) =>
                        renderListRow(list, { shared: list.owner_id !== userId, archived: true }),
                      )}
                    </div>
                  )}
                </div>
              )}
            </nav>
          </div>
        </div>

        {/* User profile bottom widget */}
        <div className="border-t border-themeBorder pt-4 mt-4 relative z-10 shrink-0">
          {isChristmasTheme && (
            <ChristmasSleighGlide active={festiveAnimationsActive} paused={isDocumentHidden} />
          )}
          {isLoggedIn ? (
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                {providerProfile ? (
                  <Suspense
                    fallback={
                      <ProfileAvatar
                        url={settings?.avatarUrl}
                        initials={profileLabel.initials}
                        className="w-8 h-8 rounded-full bg-themeAccentBg border border-themeAccentRing/30 flex items-center justify-center text-themeAccentText font-bold text-xs flex-shrink-0 shadow-inner select-none"
                      />
                    }
                  >
                    <Await resolve={providerProfile}>
                      {(profile) => (
                        <ProfileAvatar
                          url={profile?.avatarUrl ?? settings?.avatarUrl}
                          initials={profileLabel.initials}
                          className="w-8 h-8 rounded-full bg-themeAccentBg border border-themeAccentRing/30 flex items-center justify-center text-themeAccentText font-bold text-xs flex-shrink-0 shadow-inner select-none"
                        />
                      )}
                    </Await>
                  </Suspense>
                ) : (
                  <ProfileAvatar
                    url={settings?.avatarUrl}
                    initials={profileLabel.initials}
                    className="w-8 h-8 rounded-full bg-themeAccentBg border border-themeAccentRing/30 flex items-center justify-center text-themeAccentText font-bold text-xs flex-shrink-0 shadow-inner select-none"
                  />
                )}
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-350 truncate">
                    {profileLabel.primary}
                  </p>
                  <p className="text-[9px] text-slate-500 font-medium truncate">
                    {profileLabel.secondary}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                {isChristmasTheme && (
                  <ChristmasSnowman
                    bounceSeq={snowmanBounceSeq}
                    animate={festiveAnimationsActive}
                  />
                )}
                <button
                  type="button"
                  onClick={() => setIsProfileOpen(true)}
                  className="text-slate-400 hover:text-themeAccentText p-1.5 rounded-lg hover:bg-themeCardHover border border-transparent hover:border-white/5 transition-all duration-200 cursor-pointer"
                  title="Profile, Statistics & Themes"
                  aria-label="Profile, Statistics & Themes"
                >
                  <svg
                    className="w-4 h-4"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                    />
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                    />
                  </svg>
                </button>
                <form
                  action={href('/logout')}
                  method="post"
                  className="inline"
                  onSubmit={(e) => handleSignOutSubmit(e)}
                >
                  <button
                    type="submit"
                    className="text-slate-400 hover:text-rose-400 p-1.5 rounded-lg hover:bg-rose-500/10 border border-transparent hover:border-rose-500/20 transition-all duration-200 cursor-pointer bg-transparent"
                    title="Sign Out"
                    aria-label="Sign Out"
                  >
                    <svg
                      className="w-4 h-4"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"
                      />
                    </svg>
                  </button>
                </form>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 px-1">
                  <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                  <span className="text-[10px] text-amber-400 font-bold uppercase tracking-wider">
                    Unsaved Guest
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  {isChristmasTheme && (
                    <ChristmasSnowman
                      bounceSeq={snowmanBounceSeq}
                      animate={festiveAnimationsActive}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setIsProfileOpen(true)}
                    className="text-slate-400 hover:text-themeAccentText p-1 rounded-lg hover:bg-white/[0.04] transition-all duration-200 cursor-pointer bg-transparent"
                    title="Guest Statistics & Themes"
                    aria-label="Guest Statistics & Themes"
                  >
                    <svg
                      className="w-4 h-4"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 002 2h2a2 2 0 002-2z"
                      />
                    </svg>
                  </button>
                </div>
              </div>
              <a
                href={
                  activeListId && !activeListId.startsWith('guest_')
                    ? `${href('/login')}?redirectTo=${encodeURIComponent(href('/:id', { id: activeListId }))}`
                    : href('/login')
                }
                className="w-full flex items-center justify-center gap-2 text-xs font-semibold text-white bg-gradient-to-r from-themeAccentFrom to-themeAccentTo hover:from-themeAccentFrom hover:to-themeAccentTo rounded-xl py-2.5 transition-all duration-200 cursor-pointer shadow-lg hover:shadow-themeAccentFrom/20 active:scale-98"
              >
                <svg
                  className="w-4 h-4"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth="2.5"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M11 16l-4-4m0 0l4-4m-4 4h14m-5 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"
                  />
                </svg>
                Sign In to Save Lists
              </a>
            </div>
          )}
          <div className="mt-2 pt-2 border-t border-white/[0.04] flex items-center justify-between text-[11px] text-slate-400">
            <Link to="/features" className="hover:text-themeAccentText transition-colors">
              Features
            </Link>
            <a
              href="https://christran.io/privacy"
              target="_blank"
              rel="noreferrer"
              className="hover:text-themeAccentText transition-colors"
            >
              Privacy
            </a>
          </div>
        </div>
      </aside>
      <SignOutConfirmModal
        pendingSignOut={pendingSignOut}
        onCancel={cancelSignOut}
        onConfirm={confirmSignOut}
      />
    </>
  );
}
