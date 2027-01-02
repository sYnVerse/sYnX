import { createContext } from 'react';
import type { CompletionSummary, Todo } from '@synx/backend/services/to-do-manager';
import type { RecurrencePattern } from '@synx/shared';

/** Shown where a guest on someone else's shared list would set a reminder. */
export const GUEST_REMINDER_HINT = 'Sign in to set reminders';

export interface GuestCompletionCallbackPayload {
  todo: Todo;
  rescheduled: boolean;
  completion: CompletionSummary;
}

export interface GuestActionPayload {
  id?: string;
  listId?: string;
  targetListId?: string;
  name?: string;
  newName?: string;
  category?: string;
  text?: string;
  priority?: 'low' | 'medium' | 'high' | 'none';
  reminderAt?: number | null;
  parentId?: string | null;
  orderedIds?: string[];
  recurrence?: RecurrencePattern;
  updateRecurrenceAnchor?: boolean;
  durationMinutes?: number | null;
  startedAt?: number | null;
  completed?: boolean;
  subtaskAction?: 'complete' | 'promote';
  onCompleted?: (payload: GuestCompletionCallbackPayload) => void;
  isWishlist?: boolean;
  hideClaimsFromOwner?: boolean;
  itemUrl?: string | null;
  itemPrice?: string | null;
  itemImageUrl?: string | null;
  itemNotes?: string | null;
}

/**
 * Lets task components route a guest's changes to localStorage (their own
 * lists) instead of the server, and know when reminders are off limits.
 */
export const GuestContext = createContext<{
  isLoggedIn: boolean;
  /** False for a guest on someone else's shared list: reminders need an account there. */
  canSetReminders: boolean;
  currentUserId?: string;
  listOwnerId?: string;
  onGuestAction: (intent: string, payload?: GuestActionPayload) => boolean | void;
}>({
  isLoggedIn: false,
  canSetReminders: true,
  onGuestAction: () => true,
});
