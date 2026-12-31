import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import { href, type FetcherWithComponents } from 'react-router';
import type { GuestActionPayload } from '~/guest-context';
import {
  DEFAULT_TASK_SORT_MODE,
  TASK_SORT_OPTIONS,
  getShareModeLabel,
  getSharedNameNotice,
  isMakingListPublic,
  resolveTaskSortMode,
  type ListActivityEntry,
  type TaskSortMode,
} from '@synx/shared';
import type { Filter } from '../hooks/useVisibleTodos';

const TASK_SORT_EMOJI: Record<TaskSortMode, string> = {
  created: '🕒',
  priority: '🔴',
  reminder: '⏰',
  alphabetical: '🔤',
  manual: '↕️',
};

const filterButtons: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'completed', label: 'Done' },
];

interface TaskToolbarProps {
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  sortBy: TaskSortMode;
  setSavedSortBy: (mode: TaskSortMode) => void;
  filter: Filter;
  setFilter: (filter: Filter) => void;
  totalCount: number;
  activeCount: number;
  completedCount: number;
  viewMode: 'list' | 'calendar';
  changeViewMode: (mode: 'list' | 'calendar') => void;
  pendingClearCompleted: boolean;
  clearFetcher: FetcherWithComponents<unknown>;
  isLoggedIn: boolean;
  isSharedServerList: boolean;
  handleGuestAction: (intent: string, payload?: GuestActionPayload) => void;
  isOwner: boolean;
  canEdit?: boolean;
  clearCompletedNeedsApproval: boolean;
  activeListShareMode: 'private' | 'public_read' | 'public_edit';
  loaderListActivity?: unknown;
  setActivityEntries?: (entries: ListActivityEntry[]) => void;
  setActivityHasMore?: (hasMore: boolean) => void;
  setShowActivityModal: (show: boolean) => void;
  showSharePopover: boolean;
  setShowSharePopover: Dispatch<SetStateAction<boolean>>;
  sharePopoverRef: RefObject<HTMLDivElement | null>;
  listFetcher: FetcherWithComponents<unknown>;
  activeListId?: string;
  ownDisplayName: string | null | undefined;
  showToast: (msg: string) => void;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  isSelectionMode?: boolean;
  hasSelectableTasks?: boolean;
  selectedCount?: number;
  isAllSelected?: boolean;
  onEnterSelectionMode?: () => void;
  onExitSelectionMode?: () => void;
  onSelectAll?: () => void;
  onDeselectAll?: () => void;
  isWishlist?: boolean;
  hideClaimsFromOwner?: boolean;
  onAddWishlistItem?: () => void;
}

export function TaskToolbar({
  searchQuery,
  setSearchQuery,
  sortBy,
  setSavedSortBy,
  filter,
  setFilter,
  totalCount,
  activeCount,
  completedCount,
  viewMode,
  changeViewMode,
  pendingClearCompleted,
  clearFetcher,
  isLoggedIn,
  isSharedServerList,
  handleGuestAction,
  isOwner,
  canEdit = false,
  clearCompletedNeedsApproval,
  activeListShareMode,
  loaderListActivity,
  setActivityEntries,
  setActivityHasMore,
  setShowActivityModal,
  showSharePopover,
  setShowSharePopover,
  sharePopoverRef,
  listFetcher,
  activeListId,
  ownDisplayName,
  showToast,
  searchInputRef,
  isSelectionMode = false,
  hasSelectableTasks = false,
  selectedCount = 0,
  isAllSelected = false,
  onEnterSelectionMode,
  onExitSelectionMode,
  onSelectAll,
  onDeselectAll,
  isWishlist = false,
  hideClaimsFromOwner = true,
  onAddWishlistItem,
}: TaskToolbarProps) {
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const mobileMoreBtnRef = useRef<HTMLButtonElement | null>(null);

  const isMobileSearchExpanded = mobileSearchOpen || searchQuery.length > 0;
  const hasMobileMenuBadge = sortBy !== DEFAULT_TASK_SORT_MODE || pendingClearCompleted;

  useEffect(() => {
    if (!mobileMenuOpen) return undefined;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target;
      if (
        target instanceof Node &&
        !mobileMenuRef.current?.contains(target) &&
        !mobileMoreBtnRef.current?.contains(target)
      ) {
        setMobileMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileMenuOpen]);

  const handleToggleMobileSearch = () => {
    setMobileMenuOpen(false);
    setShowSharePopover(false);
    if (isMobileSearchExpanded) {
      setMobileSearchOpen(false);
      return;
    }
    setMobileSearchOpen(true);
    requestAnimationFrame(() => {
      searchInputRef?.current?.focus();
    });
  };

  const shareMenu = (
    <div ref={sharePopoverRef} className="relative full:order-10 flex items-center shrink-0">
      <button
        type="button"
        onClick={() => {
          setMobileMenuOpen(false);
          setShowSharePopover((prev) => !prev);
        }}
        aria-label={`Share List (${activeListShareMode === 'private' ? 'Private' : activeListShareMode === 'public_read' ? 'View-Only' : 'Collaborative'})`}
        className="flex items-center justify-center gap-1.5 w-9 h-9 full:w-auto full:h-auto rounded-xl full:rounded-none border border-white/[0.06] full:border-0 bg-white/[0.03] full:bg-transparent text-xs text-slate-400 hover:text-themeAccentText font-semibold transition-colors duration-200 cursor-pointer"
      >
        <svg
          className="w-4 h-4 full:w-3.5 full:h-3.5"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="18" cy="5" r="3" />
          <circle cx="6" cy="12" r="3" />
          <circle cx="18" cy="19" r="3" />
          <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
          <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
        </svg>
        <span className="hidden full:inline">
          Share List (
          {activeListShareMode === 'private'
            ? 'Private'
            : activeListShareMode === 'public_read'
              ? 'View-Only'
              : 'Collaborative'}
          )
        </span>
      </button>

      {showSharePopover && (
        <div className="absolute right-0 top-full mt-2.5 z-[60] bg-slate-900 border border-white/10 rounded-xl p-4 shadow-2xl min-w-[260px] flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              Share Settings
            </span>
            <p className="text-[10px] text-slate-400">
              Configure access permissions for this list.
            </p>
          </div>

          {isOwner ? (
            <div className="flex flex-col gap-2">
              {(['private', 'public_read', 'public_edit'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`w-full text-left text-xs font-semibold p-2.5 rounded-lg border transition-all duration-200 flex items-center justify-between
                    ${
                      activeListShareMode === mode
                        ? 'bg-themeAccentBg border-themeAccentRing text-themeAccentText'
                        : 'bg-white/[0.02] border-white/[0.04] text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                    }`}
                  onClick={() => {
                    void listFetcher.submit(
                      {
                        intent: 'updateShareMode',
                        listId: activeListId || '',
                        shareMode: mode,
                      },
                      { method: 'post' },
                    );
                    showToast(
                      isMakingListPublic(activeListShareMode, mode)
                        ? `✓ Shared as ${getShareModeLabel(mode)}. ${getSharedNameNotice(mode, ownDisplayName)}`
                        : `✓ Share permission updated to ${getShareModeLabel(mode)}!`,
                    );
                  }}
                >
                  <span>
                    {mode === 'private'
                      ? '🔒 Private'
                      : mode === 'public_read'
                        ? '👁 View-Only'
                        : '🤝 Collaborative'}
                  </span>
                  {activeListShareMode === mode && <span className="text-xs">✓</span>}
                </button>
              ))}
              <p className="text-[10px] text-slate-400 leading-snug">
                {getSharedNameNotice(activeListShareMode, ownDisplayName)}
                {activeListShareMode === 'public_edit' &&
                  ' Anyone with the link can view; editors must sign in.'}
                {isWishlist &&
                  ' Guests can claim gifts without signing in on View-Only or Collaborative lists.'}
              </p>
              {isWishlist && (
                <label className="mt-1 flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] border border-white/[0.06] px-2.5 py-2 cursor-pointer">
                  <span className="text-[11px] font-semibold text-slate-200">
                    Hide claimed gifts from me
                  </span>
                  <input
                    type="checkbox"
                    checked={hideClaimsFromOwner}
                    onChange={(e) => {
                      void listFetcher.submit(
                        {
                          intent: 'updateWishlistSettings',
                          listId: activeListId || '',
                          isWishlist: 'true',
                          hideClaimsFromOwner: e.target.checked ? 'true' : 'false',
                        },
                        { method: 'post' },
                      );
                      showToast(
                        e.target.checked
                          ? 'Surprise Mode ON — claims hidden'
                          : 'Surprise Mode OFF — claims visible',
                      );
                    }}
                    className="w-3.5 h-3.5 accent-themeAccentFrom rounded cursor-pointer"
                  />
                </label>
              )}
            </div>
          ) : (
            <div className="bg-white/[0.02] border border-white/[0.04] rounded-lg p-2.5 text-[11px] text-slate-500">
              You do not own this list. Permissions are managed by the owner.
            </div>
          )}

          <hr className="border-white/[0.06]" />

          <button
            type="button"
            disabled={activeListShareMode === 'private' && !isOwner}
            onClick={() => {
              const url = activeListId
                ? `${window.location.origin}${href('/list/:id', { id: activeListId })}`
                : window.location.href;
              void navigator.clipboard.writeText(url).then(() => {
                showToast('✓ Link copied to clipboard!');
              });
              setShowSharePopover(false);
            }}
            className="w-full text-center text-xs font-semibold text-white bg-themeAccentFrom hover:bg-themeAccentTo rounded-xl py-2 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Copy Sharing Link
          </button>
        </div>
      )}
    </div>
  );

  if (isWishlist) {
    return (
      <div className="shrink-0 relative flex flex-wrap items-center gap-x-2 full:gap-x-3 gap-y-2.5 mb-3 full:mb-5 border-b border-white/[0.04] pb-3 full:pb-4 min-w-0">
        {/* Search Box: expandable row on mobile, inline flex-1 on desktop */}
        <div
          className={`relative min-w-0 order-3 basis-full full:order-1 full:basis-auto full:flex-1 full:max-w-sm ${
            isMobileSearchExpanded ? 'block' : 'hidden full:block'
          }`}
        >
          <input
            ref={searchInputRef}
            type="text"
            placeholder="Search gifts..."
            aria-label="Search gifts"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full min-w-0 text-xs rounded-xl bg-white/[0.03] border border-white/[0.06] text-slate-200 placeholder-slate-500 pl-8 pr-7 py-2 full:py-2.5 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50"
          />
          <svg
            className="w-4 h-4 text-slate-500 absolute left-2.5 top-2.5 full:top-3"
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
          {searchQuery && (
            <button
              type="button"
              title="Clear search"
              onClick={() => setSearchQuery('')}
              className="text-slate-500 hover:text-slate-300 absolute right-2.5 top-2 full:top-2.5 text-xs font-bold cursor-pointer"
            >
              ✕
            </button>
          )}
        </div>

        {/* Right actions group */}
        <div className="order-2 ml-auto flex items-center gap-1.5 full:gap-3 shrink-0">
          {canEdit && onAddWishlistItem && (
            <button
              type="button"
              data-testid="wishlist-add-gift-btn"
              onClick={onAddWishlistItem}
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-xl bg-themeAccentFrom hover:bg-themeAccentTo text-white shadow-md transition-colors cursor-pointer shrink-0"
            >
              <span aria-hidden="true">🎁</span>
              <span>Add Gift</span>
            </button>
          )}

          {/* Mobile Search toggle */}
          <button
            type="button"
            data-testid="mobile-toolbar-search-toggle"
            aria-label="Search gifts"
            aria-expanded={isMobileSearchExpanded}
            onClick={handleToggleMobileSearch}
            className={`full:hidden inline-flex items-center justify-center w-9 h-9 rounded-xl border transition-colors cursor-pointer ${
              isMobileSearchExpanded
                ? 'bg-themeAccentBg border-themeAccentRing text-themeAccentText'
                : 'bg-white/[0.03] border-white/[0.06] text-slate-400 hover:text-slate-200'
            }`}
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
                d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
              />
            </svg>
          </button>

          {/* Activity button (owners only) */}
          {isOwner && isLoggedIn && (
            <button
              type="button"
              aria-label="Activity"
              onClick={() => {
                if (setActivityEntries && Array.isArray(loaderListActivity)) {
                  setActivityEntries(
                    loaderListActivity.filter(
                      (item): item is ListActivityEntry =>
                        typeof item === 'object' && item !== null && 'id' in item,
                    ),
                  );
                  setActivityHasMore?.(loaderListActivity.length >= 50);
                }
                setShowActivityModal(true);
              }}
              className="flex items-center justify-center gap-1.5 w-9 h-9 full:w-auto full:h-auto rounded-xl full:rounded-none border border-white/[0.06] full:border-0 bg-white/[0.03] full:bg-transparent text-xs text-slate-400 hover:text-themeAccentText font-semibold transition-colors duration-200 cursor-pointer shrink-0"
            >
              <svg
                className="w-4 h-4 full:w-3.5 full:h-3.5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
              <span className="hidden full:inline">Activity</span>
            </button>
          )}

          {shareMenu}
        </div>
      </div>
    );
  }

  return (
    <div className="shrink-0 relative flex flex-wrap items-center gap-x-2 full:gap-x-3 gap-y-2.5 full:gap-y-3.5 mb-3 full:mb-5 border-b border-white/[0.04] pb-3 full:pb-5 min-w-0">
      {/* Search Box: inline row on mobile when expanded, left side of Row 1 on desktop */}
      <div
        className={`relative min-w-0 order-3 basis-full full:order-1 full:basis-auto full:flex-1 full:max-w-sm ${
          isMobileSearchExpanded ? 'block' : 'hidden full:block'
        }`}
      >
        <input
          ref={searchInputRef}
          type="text"
          placeholder="Search tasks..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full min-w-0 text-xs rounded-xl bg-white/[0.03] border border-white/[0.06] text-slate-200 placeholder-slate-500 pl-8 pr-7 py-2 full:py-2.5 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50"
        />
        <svg
          className="w-4 h-4 text-slate-500 absolute left-2.5 top-2.5 full:top-3"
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
        {searchQuery && (
          <button
            type="button"
            title="Clear search"
            onClick={() => setSearchQuery('')}
            className="text-slate-500 hover:text-slate-300 absolute right-2.5 top-2 full:top-2.5 text-xs font-bold cursor-pointer"
          >
            ✕
          </button>
        )}
      </div>

      {/* Desktop Row 1/Row 2 break */}
      <div className="hidden full:block full:basis-full full:h-0 full:order-3" aria-hidden="true" />

      {/* Filter buttons: left of mobile Row 1, left of desktop Row 2 */}
      <div className="order-1 full:order-4 flex gap-0.5 full:gap-1 bg-white/[0.02] border border-white/[0.04] rounded-xl p-1 self-center full:self-start shrink-0">
        {filterButtons.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={`text-[11px] full:text-xs font-semibold px-2 full:px-3.5 py-1.5 rounded-lg transition-all duration-200 cursor-pointer whitespace-nowrap
              ${
                filter === f.key
                  ? 'bg-themeAccentBg text-themeAccentText shadow-sm'
                  : 'text-slate-500 hover:text-slate-350'
              }`}
          >
            {f.label}
            <span className="ml-1 full:ml-1.5 opacity-50 font-bold tabular-nums">
              {f.key === 'all' ? totalCount : f.key === 'active' ? activeCount : completedCount}
            </span>
          </button>
        ))}
      </div>

      {/* Desktop view switcher */}
      <div className="hidden full:flex full:order-5 gap-1 bg-white/[0.02] border border-white/[0.04] rounded-xl p-1 self-start shrink-0">
        <button
          type="button"
          onClick={() => changeViewMode('list')}
          className={`text-xs font-semibold px-3.5 py-1.5 rounded-lg transition-all duration-200 cursor-pointer
            ${
              viewMode === 'list'
                ? 'bg-themeAccentBg text-themeAccentText shadow-sm'
                : 'text-slate-500 hover:text-slate-350'
            }`}
        >
          📝 List
        </button>
        <button
          type="button"
          onClick={() => changeViewMode('calendar')}
          className={`text-xs font-semibold px-3.5 py-1.5 rounded-lg transition-all duration-200 cursor-pointer
            ${
              viewMode === 'calendar'
                ? 'bg-themeAccentBg text-themeAccentText shadow-sm'
                : 'text-slate-500 hover:text-slate-350'
            }`}
        >
          📅 Calendar
        </button>
      </div>

      {/* Desktop spacer pushing actions right on Row 2 */}
      <div className="hidden full:block full:flex-1 full:order-6" aria-hidden="true" />

      {/* Selection controls bar: compact full-width row below toolbar on mobile, inline on desktop */}
      {viewMode === 'list' &&
        canEdit &&
        (hasSelectableTasks || isSelectionMode) &&
        isSelectionMode && (
          <div
            className="order-4 basis-full full:order-7 full:basis-auto flex items-center justify-between full:justify-start gap-1.5"
            data-testid="list-selection-controls"
          >
            <span className="text-xs font-semibold text-themeAccentText px-2 py-1 rounded-lg bg-themeAccentBg border border-themeAccentRing/25 tabular-nums">
              {selectedCount} selected
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={isAllSelected ? onDeselectAll : onSelectAll}
                data-testid="list-select-all"
                className="text-xs font-semibold px-2.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-slate-200 border border-white/[0.08] transition-colors cursor-pointer"
              >
                {isAllSelected ? 'Deselect all' : 'Select all'}
              </button>
              <button
                type="button"
                onClick={onExitSelectionMode}
                data-testid="list-select-mode-cancel"
                className="text-xs font-semibold px-2.5 py-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        )}

      {/* Sort & Actions: popover menu on mobile, unwrapped into Desktop Row 1 & Row 2 via full:contents */}
      <div
        ref={mobileMenuRef}
        className={
          mobileMenuOpen
            ? 'absolute right-0 top-11 z-50 w-64 rounded-xl bg-slate-900 border border-white/10 p-3 shadow-2xl flex flex-col items-stretch gap-2.5 full:contents'
            : 'hidden full:contents'
        }
      >
        {/* Sort Dropdown (Desktop Row 1 right) */}
        <div className="full:order-2 full:ml-auto flex flex-col items-stretch full:items-end gap-1 shrink-0">
          <div className="flex items-center justify-between full:justify-start gap-2">
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              Sort by
            </span>
            <select
              aria-label="Sort by"
              value={sortBy}
              onChange={(e) =>
                setSavedSortBy(resolveTaskSortMode(DEFAULT_TASK_SORT_MODE, e.target.value))
              }
              className="rounded-xl bg-white/[0.03] border border-white/[0.06] text-slate-300 text-xs px-3 py-2 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50 cursor-pointer appearance-none bg-slate-900 pr-8 relative max-w-[11rem]"
              style={{
                backgroundImage: `url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 20 20'%3E%3Cpath stroke='%2394a3b8' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.5' d='m6 8 4 4 4-4'/%3E%3C/svg%3E")`,
                backgroundPosition: 'right 0.5rem center',
                backgroundSize: '1.25rem',
                backgroundRepeat: 'no-repeat',
              }}
            >
              {TASK_SORT_OPTIONS.map((opt) => (
                <option
                  key={opt.value}
                  value={opt.value}
                  className="bg-slate-900 text-slate-100"
                  style={{ backgroundColor: '#0f172a', color: '#f8fafc' }}
                >
                  {`${TASK_SORT_EMOJI[opt.value]} ${opt.label}`}
                </option>
              ))}
            </select>
          </div>
          {canEdit && viewMode === 'list' && sortBy !== 'manual' && (
            <p className="text-[11px] text-slate-500 text-left full:text-right">
              <span className="hidden full:inline">Reordering moves tied tasks here &mdash; </span>
              <button
                type="button"
                data-testid="switch-to-manual-sort"
                onClick={() => {
                  setSavedSortBy('manual');
                  setMobileMenuOpen(false);
                }}
                className="text-themeAccentText hover:underline font-medium cursor-pointer"
              >
                Switch to Manual
              </button>
              <span className="hidden full:inline"> to order freely.</span>
            </p>
          )}
        </div>

        {/* Select button (Desktop Row 2 right) */}
        {viewMode === 'list' &&
          canEdit &&
          (hasSelectableTasks || isSelectionMode) &&
          !isSelectionMode && (
            <button
              type="button"
              onClick={() => {
                onEnterSelectionMode?.();
                setMobileMenuOpen(false);
              }}
              data-testid="list-select-mode-toggle"
              className="full:order-7 text-left full:text-center text-xs font-semibold px-3 py-2 full:py-1.5 rounded-xl bg-white/[0.03] hover:bg-white/[0.08] text-slate-300 border border-white/[0.06] transition-colors cursor-pointer shrink-0"
            >
              Select
            </button>
          )}

        {/* Clear completed / Clear requested (Desktop Row 2 right) */}
        {completedCount > 0 && !pendingClearCompleted && (
          <clearFetcher.Form
            method="post"
            className="full:order-8 shrink-0"
            onSubmit={() => {
              if (!isLoggedIn && !isSharedServerList) {
                handleGuestAction('clearCompleted', {});
              }
              setMobileMenuOpen(false);
            }}
          >
            <input type="hidden" name="intent" value="clearCompleted" />
            <button
              type="submit"
              className="w-full full:w-auto text-left full:text-center text-xs text-slate-400 full:text-slate-500 hover:text-rose-400 font-semibold py-1.5 full:py-0 px-1 full:px-0 transition-colors duration-200 cursor-pointer bg-transparent"
            >
              {isOwner || !isSharedServerList || !clearCompletedNeedsApproval
                ? 'Clear completed'
                : 'Request clear completed'}
            </button>
          </clearFetcher.Form>
        )}
        {pendingClearCompleted && (
          <span
            className="full:order-8 text-xs text-amber-300/90 font-semibold px-1 full:px-0 shrink-0"
            title="Waiting for the list owner"
          >
            Clear requested
          </span>
        )}

        {/* Activity button (Desktop Row 2 right) */}
        {isOwner && isLoggedIn && (
          <button
            type="button"
            onClick={() => {
              if (setActivityEntries && Array.isArray(loaderListActivity)) {
                setActivityEntries(
                  loaderListActivity.filter(
                    (item): item is ListActivityEntry =>
                      typeof item === 'object' && item !== null && 'id' in item,
                  ),
                );
                setActivityHasMore?.(loaderListActivity.length >= 50);
              }
              setShowActivityModal(true);
              setMobileMenuOpen(false);
            }}
            className="full:order-9 flex items-center gap-1.5 text-xs text-slate-400 hover:text-themeAccentText font-semibold py-1.5 full:py-0 px-1 full:px-0 transition-colors duration-200 cursor-pointer bg-transparent shrink-0"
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
                d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
              />
            </svg>
            Activity
          </button>
        )}
      </div>

      {/* Right mobile icon controls group (unwrapped on desktop via full:contents) */}
      <div className="order-2 ml-auto flex items-center gap-1 full:contents shrink-0">
        {/* 1. Mobile Search toggle */}
        <button
          type="button"
          data-testid="mobile-toolbar-search-toggle"
          aria-label="Search tasks"
          aria-expanded={isMobileSearchExpanded}
          onClick={handleToggleMobileSearch}
          className={`full:hidden inline-flex items-center justify-center w-9 h-9 rounded-xl border transition-colors cursor-pointer ${
            isMobileSearchExpanded
              ? 'bg-themeAccentBg border-themeAccentRing text-themeAccentText'
              : 'bg-white/[0.03] border-white/[0.06] text-slate-400 hover:text-slate-200'
          }`}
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
              d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
            />
          </svg>
        </button>

        {/* 2. Mobile View toggle (list <-> calendar) */}
        <button
          type="button"
          data-testid="mobile-toolbar-view-toggle"
          aria-label={viewMode === 'list' ? 'Switch to calendar view' : 'Switch to list view'}
          onClick={() => changeViewMode(viewMode === 'list' ? 'calendar' : 'list')}
          className="full:hidden inline-flex items-center justify-center w-9 h-9 rounded-xl border border-white/[0.06] bg-white/[0.03] text-slate-300 hover:text-white transition-colors cursor-pointer text-sm leading-none"
        >
          <span aria-hidden="true">{viewMode === 'list' ? '📅' : '📝'}</span>
        </button>

        {/* 3. Mobile Sort & Actions menu toggle */}
        <button
          ref={mobileMoreBtnRef}
          type="button"
          data-testid="mobile-toolbar-more-toggle"
          aria-label="Sort and actions"
          aria-expanded={mobileMenuOpen}
          onClick={() => {
            setShowSharePopover(false);
            setMobileMenuOpen((prev) => !prev);
          }}
          className={`full:hidden relative inline-flex items-center justify-center w-9 h-9 rounded-xl border transition-colors cursor-pointer ${
            mobileMenuOpen
              ? 'bg-themeAccentBg border-themeAccentRing text-themeAccentText'
              : 'bg-white/[0.03] border-white/[0.06] text-slate-400 hover:text-slate-200'
          }`}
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
              d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4"
            />
          </svg>
          {hasMobileMenuBadge && (
            <span
              data-testid="mobile-toolbar-more-indicator"
              className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-themeAccentFrom"
              aria-hidden="true"
            />
          )}
        </button>

        {/* 4. Enhanced Share Menu (single ref + popover for mobile & desktop) */}
        {shareMenu}
      </div>
    </div>
  );
}
