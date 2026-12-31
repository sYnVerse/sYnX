import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { createRoutesStub } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sentryMocks = vi.hoisted(() => ({
  setUser: vi.fn(),
}));

vi.mock('@sentry/react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@sentry/react-router')>();
  return {
    ...actual,
    setUser: sentryMocks.setUser,
  };
});

import TodoPage, { syncWebSentryUser } from '../web/app/features/list/TodoPage';

const VALID_USER_UUID = '550e8400-e29b-41d4-a716-446655440000';

describe('web Sentry user attribution (#629)', () => {
  beforeEach(() => {
    sentryMocks.setUser.mockClear();
  });

  it('sets { id } only for signed-in users with a valid UUID and clears otherwise', () => {
    syncWebSentryUser(true, VALID_USER_UUID);
    expect(sentryMocks.setUser).toHaveBeenLastCalledWith({ id: VALID_USER_UUID });

    syncWebSentryUser(false, VALID_USER_UUID);
    expect(sentryMocks.setUser).toHaveBeenLastCalledWith(null);

    syncWebSentryUser(true, 'guest_550e8400-e29b-41d4-a716-446655440000');
    expect(sentryMocks.setUser).toHaveBeenLastCalledWith(null);

    syncWebSentryUser(true, 'user@example.com');
    expect(sentryMocks.setUser).toHaveBeenLastCalledWith(null);

    syncWebSentryUser(true, '');
    expect(sentryMocks.setUser).toHaveBeenLastCalledWith(null);

    syncWebSentryUser(true, null);
    expect(sentryMocks.setUser).toHaveBeenLastCalledWith(null);
  });

  it('skips Sentry.setUser during SSR rendering of TodoPage', () => {
    const Stub = createRoutesStub([
      {
        path: '/:id',
        Component: TodoPage,
        HydrateFallback: () => null,
      },
    ]);

    const html = renderToString(
      createElement(Stub, {
        initialEntries: ['/calendar'],
        hydrationData: {
          loaderData: {
            '0': {
              userId: VALID_USER_UUID,
              email: 'user@example.com',
              isLoggedIn: true,
              settings: {
                emailEnabled: false,
                smsEnabled: false,
                phoneNumber: '',
                phoneCarrier: '',
                discordWebhookUrl: '',
                displayName: 'Test User',
                displayNameSet: true,
                timeZone: 'UTC',
                archiveSuggestionsEnabled: true,
                avatarUrl: null,
                suggestedDisplayName: null,
              },
              signedInAccounts: [],
              lists: [],
              activeListId: 'calendar',
              todos: [],
              completionStatsByTodoId: {},
              pendingDeleteRequests: [],
              ownedPendingDeleteRequests: Promise.resolve([]),
              listActivity: Promise.resolve([]),
              providerProfile: Promise.resolve({ avatarUrl: null, suggestedDisplayName: null }),
              stats: {
                totalLists: 0,
                totalTasks: 0,
                completedTasks: 0,
              },
            },
          },
        },
      }),
    );
    expect(html).toContain('sYnX');
    expect(sentryMocks.setUser).not.toHaveBeenCalled();
  });
});
