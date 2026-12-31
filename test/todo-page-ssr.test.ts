import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { createRoutesStub } from 'react-router';
import { describe, expect, it } from 'vitest';
import TodoPage from '../web/app/features/list/TodoPage';

function makeLoaderData(overrides: {
  isLoggedIn?: boolean;
  activeListId?: string;
  lists?: Array<Record<string, unknown>>;
  todos?: Array<Record<string, unknown>>;
}) {
  const isLoggedIn = overrides.isLoggedIn ?? false;
  const activeListId = overrides.activeListId ?? 'calendar';
  const lists = overrides.lists ?? [];
  const todos = overrides.todos ?? [];

  return {
    userId: isLoggedIn ? 'user-1' : 'guest-1',
    email: isLoggedIn ? 'user@example.com' : '',
    isLoggedIn,
    settings: {
      emailEnabled: false,
      smsEnabled: false,
      phoneNumber: '',
      phoneCarrier: '',
      discordWebhookUrl: '',
      displayName: isLoggedIn ? 'Test User' : 'Guest',
      displayNameSet: isLoggedIn,
      timeZone: 'UTC',
      archiveSuggestionsEnabled: true,
      avatarUrl: null,
      suggestedDisplayName: null,
    },
    signedInAccounts: [],
    lists,
    activeListId,
    todos,
    completionStatsByTodoId: {},
    pendingDeleteRequests: [],
    ownedPendingDeleteRequests: Promise.resolve([]),
    listActivity: Promise.resolve([]),
    providerProfile: Promise.resolve({ avatarUrl: null, suggestedDisplayName: null }),
    stats: {
      totalLists: lists.length,
      totalTasks: todos.length,
      completedTasks: 0,
    },
  };
}

function renderTodoPageSsr(url: string, loaderData: ReturnType<typeof makeLoaderData>): string {
  const Stub = createRoutesStub([
    {
      path: '/:id',
      Component: TodoPage,
      HydrateFallback: () => null,
    },
  ]);

  return renderToString(
    createElement(Stub, {
      initialEntries: [url],
      hydrationData: {
        loaderData: {
          '0': loaderData,
        },
      },
    }),
  );
}

describe('TodoPage SSR regression (SYNX-SERVER-8 / #624)', () => {
  it('renders guest /calendar?date=2026-12-25 without Too many re-renders', () => {
    const html = renderTodoPageSsr(
      '/calendar?date=2026-12-25',
      makeLoaderData({ isLoggedIn: false, activeListId: 'calendar' }),
    );
    expect(html).toContain('sYnX');
  });

  it('renders guest /calendar?q=milk without Too many re-renders', () => {
    const html = renderTodoPageSsr(
      '/calendar?q=milk',
      makeLoaderData({ isLoggedIn: false, activeListId: 'calendar' }),
    );
    expect(html).toContain('value="milk"');
  });

  it('renders guest /calendar?date=2026-12-30 without Too many re-renders', () => {
    const html = renderTodoPageSsr(
      '/calendar?date=2026-12-30',
      makeLoaderData({ isLoggedIn: false, activeListId: 'calendar' }),
    );
    expect(html).toContain('sYnX');
  });

  it('renders guest /calendar?action=newTask without Too many re-renders', () => {
    const html = renderTodoPageSsr(
      '/calendar?action=newTask',
      makeLoaderData({ isLoggedIn: false, activeListId: 'calendar' }),
    );
    expect(html).toContain('sYnX');
  });

  it('renders /list-1?task=task-123 for a signed-in user without Too many re-renders', () => {
    const todo = {
      id: 'task-123',
      listId: 'list-1',
      text: 'Buy milk',
      completed: false,
      createdAt: Date.now(),
      priority: 'none',
      recurrence: 'none',
      version: 1,
      canDeleteDirectly: true,
    };
    const list = {
      id: 'list-1',
      name: 'Groceries',
      owner_id: 'user-1',
      created_at: Date.now(),
      share_mode: 'private',
      is_wishlist: false,
      hide_claims_from_owner: true,
      revision: 1,
      archived_at: null,
      todos: [todo],
    };

    const html = renderTodoPageSsr(
      '/list-1?task=task-123',
      makeLoaderData({
        isLoggedIn: true,
        activeListId: 'list-1',
        lists: [list],
        todos: [todo],
      }),
    );
    expect(html).toContain('Groceries');
    expect(html).toContain('Buy milk');
  });

  it('renders guest /list-1?view=overdue&task=t-9 without Too many re-renders', () => {
    const html = renderTodoPageSsr(
      '/list-1?view=overdue&task=t-9',
      makeLoaderData({ isLoggedIn: false, activeListId: 'list-1' }),
    );
    expect(html).toContain('sYnX');
  });
});
