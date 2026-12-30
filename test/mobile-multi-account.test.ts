import { describe, it, expect } from 'vitest';
import {
  MAX_MOBILE_ACCOUNTS,
  clearAllMobileAccounts,
  createEmptyMobileAccountStore,
  migrateLegacyMobileSession,
  parseMobileAccountStore,
  removeMobileAccountOnSignOut,
  serializeMobileAccountStore,
  switchMobileAccount,
  updateMobileAccountProfile,
  updateMobileAccountTokens,
  upsertMobileAccount,
} from '../shared/mobile-session';
import {
  REMINDER_ACTION_COMPLETE,
  SUBTASK_PROMPT_NOTIFICATION_KIND,
  extractNotificationTapTarget,
  extractPendingNotificationOps,
  extractReminderNotificationActionPayload,
  extractSubtaskPromptNotificationTap,
} from '../shared/reminder-notifications';

describe('mobile multi-account session store (#270)', () => {
  it('migrates a legacy single-account session and rejects malformed JSON safely', () => {
    expect(parseMobileAccountStore('{not-valid')).toEqual(createEmptyMobileAccountStore());

    const migrated = migrateLegacyMobileSession(createEmptyMobileAccountStore(), {
      userId: 'user-1',
      email: 'u1@example.com',
      accessToken: 'acc-1',
      refreshToken: 'ref-1',
      sessionId: 'sess-1',
      now: 1000,
    });
    expect(migrated.activeUserId).toBe('user-1');
    expect(migrated.accounts).toHaveLength(1);

    const roundTrip = parseMobileAccountStore(serializeMobileAccountStore(migrated));
    expect(roundTrip).toEqual(migrated);
  });

  it('enforces max 5 accounts, allows updating existing slots, and switches accounts', () => {
    let store = createEmptyMobileAccountStore();
    for (let i = 1; i <= MAX_MOBILE_ACCOUNTS; i++) {
      const res = upsertMobileAccount(store, {
        userId: `u-${i}`,
        email: `u-${i}@example.com`,
        accessToken: `tok-${i}`,
        refreshToken: `ref-${i}`,
        updatedAt: 1000 + i,
      });
      expect(res.ok).toBe(true);
      if (res.ok) store = res.store;
    }
    expect(store.accounts).toHaveLength(5);
    expect(store.activeUserId).toBe('u-5');

    const sixth = upsertMobileAccount(store, {
      userId: 'u-6',
      email: 'u-6@example.com',
      accessToken: 'tok-6',
      refreshToken: 'ref-6',
      updatedAt: 2000,
    });
    expect(sixth).toEqual({ ok: false, reason: 'limit_reached' });

    // Re-authenticating existing account works even at 5/5
    const relogin = upsertMobileAccount(store, {
      userId: 'u-2',
      email: 'u-2@example.com',
      accessToken: 'tok-2-new',
      refreshToken: 'ref-2-new',
      updatedAt: 3000,
    });
    expect(relogin.ok).toBe(true);
    if (relogin.ok) store = relogin.store;
    expect(store.activeUserId).toBe('u-2');

    const switched = switchMobileAccount(store, 'u-1', 4000);
    expect(switched.ok).toBe(true);
    if (!switched.ok) throw new Error('Expected switchMobileAccount to succeed');
    store = switched.store;
    expect(store.activeUserId).toBe('u-1');
    expect(store.accounts[0].userId).toBe('u-1');

    const withPatchedTok = updateMobileAccountTokens(store, 'u-1', {
      accessToken: 'tok-1-rotated',
    });
    expect(withPatchedTok.accounts[0].accessToken).toBe('tok-1-rotated');

    const withProfile = updateMobileAccountProfile(withPatchedTok, 'u-1', {
      displayName: 'Alice Updated',
    });
    expect(withProfile.accounts[0].displayName).toBe('Alice Updated');
  });

  it('enforces 0/1/2+ sign-out transitions cleanly', () => {
    let store = createEmptyMobileAccountStore();
    for (const id of ['u-a', 'u-b', 'u-c']) {
      const res = upsertMobileAccount(store, {
        userId: id,
        email: `${id}@example.com`,
        accessToken: `tok-${id}`,
        refreshToken: `ref-${id}`,
        updatedAt: 1000,
      });
      if (res.ok) store = res.store;
    }

    // 3 accounts -> remove u-c -> 2 remain -> select_account prompt
    const afterC = removeMobileAccountOnSignOut(store, 'u-c');
    expect(afterC.outcome).toBe('select_account');
    if (afterC.outcome !== 'select_account') throw new Error('Expected select_account outcome');
    expect(afterC.store.activeUserId).toBeNull();
    expect(afterC.remainingAccounts.map((a) => a.userId)).toEqual(['u-a', 'u-b']);
    store = afterC.store;

    // Pick u-a, then sign out u-a -> 1 remains -> auto_switched directly to u-b
    const pickedA = switchMobileAccount(store, 'u-a', 2000);
    expect(pickedA.ok).toBe(true);
    if (pickedA.ok) store = pickedA.store;

    const afterA = removeMobileAccountOnSignOut(store, 'u-a');
    expect(afterA.outcome).toBe('auto_switched');
    if (afterA.outcome !== 'auto_switched') throw new Error('Expected auto_switched outcome');
    expect(afterA.nextAccount.userId).toBe('u-b');
    expect(afterA.store.activeUserId).toBe('u-b');
    store = afterA.store;

    // Sign out last account u-b -> 0 remain -> signed_out
    const afterB = removeMobileAccountOnSignOut(store, 'u-b');
    expect(afterB).toEqual({
      outcome: 'signed_out',
      store: clearAllMobileAccounts(),
    });
  });

  it('extracts and preserves accountUserId on reminder actions, pending ops, and notification taps', () => {
    const actionPayload = extractReminderNotificationActionPayload({
      actionIdentifier: REMINDER_ACTION_COMPLETE,
      notification: {
        request: {
          identifier: 'reminder_todo-1',
          content: {
            title: 'Work',
            body: 'Ship multi-account',
            data: {
              todoId: 'todo-1',
              listId: 'list-1',
              accountUserId: 'user-b',
            },
          },
        },
      },
    });
    expect(actionPayload?.accountUserId).toBe('user-b');

    const promptTap = extractSubtaskPromptNotificationTap({
      actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
      notification: {
        request: {
          identifier: 'subtask_prompt_todo-1',
          content: {
            data: {
              kind: SUBTASK_PROMPT_NOTIFICATION_KIND,
              todoId: 'todo-1',
              listId: 'list-1',
              accountUserId: 'user-b',
            },
          },
        },
      },
    });
    expect(promptTap?.accountUserId).toBe('user-b');

    const defaultTap = extractNotificationTapTarget({
      actionIdentifier: 'expo.modules.notifications.actions.DEFAULT',
      notification: {
        request: {
          identifier: 'notif-1',
          content: {
            data: {
              type: 'delete_request',
              listId: 'list-9',
              accountUserId: 'user-c',
            },
          },
        },
      },
    });
    expect(defaultTap).toEqual({
      notificationId: 'notif-1',
      listId: 'list-9',
      accountUserId: 'user-c',
    });

    const ops = extractPendingNotificationOps([
      {
        kind: 'complete',
        todoId: 'todo-1',
        listId: 'list-1',
        accountUserId: 'user-b',
        completed: true,
        at: 12345,
      },
      {
        kind: 'snooze',
        todoId: 'todo-2',
        listId: 'list-2',
        accountUserId: 'user-c',
        reminderAt: 99999,
        at: 12346,
      },
    ]);
    expect(ops).toHaveLength(2);
    expect(ops[0].accountUserId).toBe('user-b');
    expect(ops[1].accountUserId).toBe('user-c');
  });
});
