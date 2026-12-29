import { createElement, forwardRef, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TaskToolbar } from '../web/app/features/list/components/TaskToolbar';
import { WEB_CHANGELOG, WEB_VERSION } from '../web/app/constants/changelog';
import todoPageSource from '../web/app/features/list/TodoPage.tsx?raw';

function makeFetcher(): ComponentProps<typeof TaskToolbar>['clearFetcher'] {
  const fetcher: ComponentProps<typeof TaskToolbar>['clearFetcher'] = {
    state: 'idle',
    data: undefined,
    formMethod: undefined,
    formAction: undefined,
    formEncType: undefined,
    text: undefined,
    formData: undefined,
    json: undefined,
    load: vi.fn(),
    submit: vi.fn(),
    Form: forwardRef<HTMLFormElement, ComponentProps<'form'>>(({ children, ...rest }, ref) =>
      createElement('form', { ...rest, ref }, children),
    ),
    unstable_reset: vi.fn(),
  };
  return fetcher;
}

function makeToolbarProps(
  overrides: Partial<ComponentProps<typeof TaskToolbar>> = {},
): ComponentProps<typeof TaskToolbar> {
  return {
    searchQuery: '',
    setSearchQuery: vi.fn(),
    sortBy: 'created',
    setSavedSortBy: vi.fn(),
    filter: 'active',
    setFilter: vi.fn(),
    totalCount: 5,
    activeCount: 3,
    completedCount: 2,
    viewMode: 'list',
    changeViewMode: vi.fn(),
    pendingClearCompleted: false,
    clearFetcher: makeFetcher(),
    isLoggedIn: true,
    isSharedServerList: true,
    handleGuestAction: vi.fn(),
    isOwner: true,
    canEdit: true,
    clearCompletedNeedsApproval: false,
    activeListShareMode: 'public_read',
    setShowActivityModal: vi.fn(),
    showSharePopover: false,
    setShowSharePopover: vi.fn(),
    sharePopoverRef: { current: null },
    listFetcher: makeFetcher(),
    activeListId: 'list-wishlist-1',
    ownDisplayName: 'Alex',
    showToast: vi.fn(),
    searchInputRef: { current: null },
    isSelectionMode: false,
    hasSelectableTasks: true,
    selectedCount: 0,
    isAllSelected: false,
    onEnterSelectionMode: vi.fn(),
    onExitSelectionMode: vi.fn(),
    onSelectAll: vi.fn(),
    onDeselectAll: vi.fn(),
    isWishlist: false,
    hideClaimsFromOwner: true,
    ...overrides,
  };
}

describe('TaskToolbar Wishlist Mode declutter', () => {
  it('hides task-only controls and renders a compact single row in Wishlist Mode', () => {
    const html = renderToStaticMarkup(
      createElement(
        TaskToolbar,
        makeToolbarProps({
          isWishlist: true,
          onAddWishlistItem: vi.fn(),
          showSharePopover: true,
        }),
      ),
    );

    // Wishlist controls kept
    expect(html).toContain('placeholder="Search gifts..."');
    expect(html).toContain('aria-label="Search gifts"');
    expect(html).toContain('data-testid="mobile-toolbar-search-toggle"');
    expect(html).toContain('data-testid="wishlist-add-gift-btn"');
    expect(html).toContain('Add Gift');
    expect(html).toContain('Activity');
    expect(html).toContain('Share List (View-Only)');
    expect(html).toContain('Hide claimed gifts from me');
    expect(html).toContain('Copy Sharing Link');

    // Task-only controls omitted
    expect(html).not.toContain('Search tasks...');
    expect(html).not.toContain('Sort by');
    expect(html).not.toContain('data-testid="switch-to-manual-sort"');
    expect(html).not.toContain('data-testid="list-select-mode-toggle"');
    expect(html).not.toContain('data-testid="list-selection-controls"');
    expect(html).not.toContain('Clear completed');
    expect(html).not.toContain('📝 List');
    expect(html).not.toContain('📅 Calendar');
    expect(html).not.toContain('data-testid="mobile-toolbar-view-toggle"');
    expect(html).not.toContain('data-testid="mobile-toolbar-more-toggle"');
  });

  it('hides Add Gift button for non-editors in Wishlist Mode', () => {
    const html = renderToStaticMarkup(
      createElement(
        TaskToolbar,
        makeToolbarProps({
          isWishlist: true,
          isOwner: false,
          canEdit: false,
          onAddWishlistItem: vi.fn(),
        }),
      ),
    );

    expect(html).not.toContain('data-testid="wishlist-add-gift-btn"');
    expect(html).not.toContain('aria-label="Activity"');
    expect(html).toContain('placeholder="Search gifts..."');
    expect(html).toContain('Share List (View-Only)');
  });

  it('retains full task toolbar controls for non-wishlist lists', () => {
    const html = renderToStaticMarkup(
      createElement(
        TaskToolbar,
        makeToolbarProps({
          isWishlist: false,
        }),
      ),
    );

    expect(html).toContain('placeholder="Search tasks..."');
    expect(html).toContain('All');
    expect(html).toContain('Active');
    expect(html).toContain('Done');
    expect(html).toContain('Sort by');
    expect(html).toContain('data-testid="switch-to-manual-sort"');
    expect(html).toContain('data-testid="list-select-mode-toggle"');
    expect(html).toContain('Clear completed');
    expect(html).toContain('📝 List');
    expect(html).toContain('📅 Calendar');
    expect(html).toContain('data-testid="mobile-toolbar-view-toggle"');
    expect(html).toContain('data-testid="mobile-toolbar-more-toggle"');
    expect(html).not.toContain('data-testid="wishlist-add-gift-btn"');
  });
});

describe('TodoPage Wishlist Mode state guards', () => {
  const source = todoPageSource;

  it('forces list view and all filter when activeIsWishlist is true', () => {
    expect(source).toMatch(
      /const effectiveViewMode:\s*['"]list['"]\s*\|\s*['"]calendar['"]\s*=\s*activeIsWishlist\s*\?\s*['"]list['"]\s*:\s*viewMode;/,
    );
    expect(source).toMatch(
      /const effectiveFilter:\s*Filter\s*=\s*activeIsWishlist\s*\?\s*['"]all['"]\s*:\s*filter;/,
    );
    expect(source).toMatch(/filter:\s*effectiveFilter,\s*searchQuery,\s*sortBy/);
    expect(source).toMatch(/\{effectiveViewMode === ['"]calendar['"] \? \(/);
  });

  it('disables selection mode, bulk bar, CreateTaskForm, and overdue banner in Wishlist Mode', () => {
    expect(source).toMatch(
      /if \(\s*activeIsWishlist \|\|\s*activeTimeInsights \|\|\s*effectiveViewMode !== ['"]list['"] \|\|\s*!canEdit \|\|\s*isActiveListArchived\s*\)/,
    );
    expect(source).toContain('{isSelectionMode && !activeIsWishlist && (');
    expect(source).toContain('{!activeIsWishlist && activeOverdueCount > 0 && (');
    expect(source).toContain('onAddWishlistItem={');
    expect(source).toContain('No gifts on this wishlist yet.');
    expect(source).toContain('No matching gifts in this wishlist.');
  });
});

describe('web changelog v7.5.1 entry', () => {
  it('records the v7.5.1 FIX entry directly above v7.5.0', () => {
    expect(WEB_CHANGELOG[0]?.version).toBe(WEB_VERSION);
    const idx = WEB_CHANGELOG.findIndex((entry) => entry.version === 'v7.5.1');
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(WEB_CHANGELOG[idx]?.changes[0]?.type).toBe('FIX');
    expect(WEB_CHANGELOG[idx + 1]?.version).toBe('v7.5.0');
  });
});
