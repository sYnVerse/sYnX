import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WishlistItemCard } from '../web/app/features/list/components/WishlistItemCard';
import { SmartViewPanel } from '../web/app/features/list/components/SmartViewPanel';
import { shouldToastSubtaskCreateFailure } from '../web/app/features/list/components/TodoItem';
import { CREATE_TASK_FALLBACK_ERROR } from '../web/app/features/list/hooks/useOptimisticCreates';

describe('issue #575: real component guards for temporary optimistic rows', () => {
  it('hides edit, delete, claim, and unclaim actions on temporary WishlistItemCard rows', () => {
    const tempGift = {
      id: 'temp_123_1',
      text: 'Mechanical Keyboard',
      itemPrice: '$120',
      isClaimed: false,
      claimedByMe: false,
      canDeleteDirectly: false,
    };

    const ownerHtml = renderToStaticMarkup(
      createElement(WishlistItemCard, {
        todo: tempGift,
        isOwner: true,
        canEdit: true,
        isWishlistSurpriseMode: true,
        onEdit: () => {},
        onDelete: () => {},
        onClaim: async () => ({ ok: true }),
        onUnclaim: async () => ({ ok: true }),
      }),
    );
    expect(ownerHtml).toContain('data-optimistic-pending="true"');
    expect(ownerHtml).toContain('aria-busy="true"');
    expect(ownerHtml).not.toContain('title="Edit gift"');
    expect(ownerHtml).not.toContain('title="Remove gift"');
    expect(ownerHtml).not.toContain('title="Request delete"');

    const guestHtml = renderToStaticMarkup(
      createElement(WishlistItemCard, {
        todo: tempGift,
        isOwner: false,
        canEdit: true,
        isWishlistSurpriseMode: false,
        onEdit: () => {},
        onDelete: () => {},
        onClaim: async () => ({ ok: true }),
        onUnclaim: async () => ({ ok: true }),
      }),
    );
    expect(guestHtml).toContain('data-optimistic-pending="true"');
    expect(guestHtml).not.toContain('Claim gift');
    expect(guestHtml).not.toContain('wishlist-claim-btn-');
    expect(guestHtml).not.toContain('wishlist-unclaim-btn-');

    // Once saved with a real ID, edit/delete and claim controls appear normally
    const savedHtml = renderToStaticMarkup(
      createElement(WishlistItemCard, {
        todo: { ...tempGift, id: 'real-gift-1' },
        isOwner: false,
        canEdit: true,
        isWishlistSurpriseMode: false,
        onEdit: () => {},
        onDelete: () => {},
        onClaim: async () => ({ ok: true }),
        onUnclaim: async () => ({ ok: true }),
      }),
    );
    expect(savedHtml).not.toContain('data-optimistic-pending="true"');
    expect(savedHtml).toContain('title="Edit gift"');
    expect(savedHtml).toContain('Claim gift');
  });

  it('marks temporary rows pending and disables edit/complete controls in SmartViewPanel', () => {
    const html = renderToStaticMarkup(
      createElement(SmartViewPanel, {
        kind: 'unscheduled',
        tasks: [
          {
            id: 'temp_456_1',
            listId: 'list-1',
            listName: 'Errands',
            text: 'Pending smart task',
            completed: false,
            priority: 'none',
            recurrence: 'none',
            reminderAt: null,
            durationMinutes: null,
            startedAt: null,
            parentId: null,
            createdAt: 1_000,
            canEdit: true,
          },
        ],
        onBack: () => {},
        onJumpToList: () => {},
        onToggleComplete: () => {},
        onToggleTimer: () => {},
        onEditTask: () => {},
      }),
    );

    expect(html).toContain('data-optimistic-pending="true"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Pending smart task');
    expect(html).toContain('disabled=""');
  });

  it('never shows fallback create error toast for guest local or successful non-optimistic subtask creates', () => {
    // Guest local create (not a server submit)
    expect(
      shouldToastSubtaskCreateFailure({
        isServerSubmit: false,
        data: undefined,
      }),
    ).toBeNull();
    expect(
      shouldToastSubtaskCreateFailure({
        isServerSubmit: false,
        data: { error: 'Should be ignored' },
      }),
    ).toBeNull();

    // Successful server non-optimistic create
    expect(
      shouldToastSubtaskCreateFailure({
        isServerSubmit: true,
        data: { success: true },
      }),
    ).toBeNull();

    // Pending approval server response
    expect(
      shouldToastSubtaskCreateFailure({
        isServerSubmit: true,
        data: { success: true, pendingApproval: true, message: 'Waiting for owner' },
      }),
    ).toBe('Waiting for owner');

    // Explicit server error and missing/network error on server submit
    expect(
      shouldToastSubtaskCreateFailure({
        isServerSubmit: true,
        data: { error: 'Parent missing' },
      }),
    ).toBe('Parent missing');
    expect(
      shouldToastSubtaskCreateFailure({
        isServerSubmit: true,
        data: undefined,
      }),
    ).toBe(CREATE_TASK_FALLBACK_ERROR);
  });
});
