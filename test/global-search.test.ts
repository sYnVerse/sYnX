import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:test';
import { loader as todosLoader } from '../backend/api/v1/todos';
import {
  findCaseInsensitiveMatches,
  searchCrossList,
  splitHighlightSegments,
} from '../shared/global-search';
import { resolveShortcutAction } from '../web/app/features/list/hooks/useKeyboardShortcuts';
import {
  buildGlobalSearchItems,
  stepGlobalSearchIndex,
} from '../web/app/features/list/components/GlobalSearchModal';

vi.mock('../backend/services/auth.server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../backend/services/auth.server')>();
  return {
    ...actual,
    verifyBearerToken: vi.fn(async () => ({
      userId: 'search-user',
      email: 'search@example.com',
      token: 'test-token',
    })),
  };
});

const USER_ID = 'search-user';
const OTHER_USER = 'other-user';

function fetchAllTodos(q?: string): Promise<Response> {
  const url = q
    ? `https://synx.test/api/v1/todos?scope=all&q=${encodeURIComponent(q)}`
    : 'https://synx.test/api/v1/todos?scope=all';
  return todosLoader({
    request: new Request(url, {
      headers: { Authorization: 'Bearer test-token' },
    }),
    params: {},
    context: { cloudflare: { env } },
  });
}

describe('Global cross-list search (#395)', () => {
  let db: D1Database;

  beforeEach(async () => {
    db = env.DB;
    const now = Date.now();
    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, 'private')",
      )
      .bind('list-own', 'Personal', USER_ID, now)
      .run();
    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, 'public_read')",
      )
      .bind('list-shared-ro', 'Team Roadmap', OTHER_USER, now)
      .run();
    await db
      .prepare('INSERT INTO shared_list_access (user_id, list_id, opened_at) VALUES (?, ?, ?)')
      .bind(USER_ID, 'list-shared-ro', now)
      .run();
    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, 'private')",
      )
      .bind('list-archived', 'Old Archive', USER_ID, now)
      .run();
    await db
      .prepare('INSERT INTO list_archives (list_id, user_id, archived_at) VALUES (?, ?, ?)')
      .bind('list-archived', USER_ID, now)
      .run();
    await db
      .prepare(
        "INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, 'private')",
      )
      .bind('list-other-private', 'Secret', OTHER_USER, now)
      .run();

    await db
      .prepare(
        'INSERT INTO todos (id, list_id, text, completed, created_at) VALUES (?, ?, ?, 0, ?)',
      )
      .bind('t-own', 'list-own', 'Buy coffee beans', now)
      .run();
    await db
      .prepare(
        'INSERT INTO todos (id, list_id, parent_id, text, completed, created_at) VALUES (?, ?, ?, ?, 0, ?)',
      )
      .bind('t-sub', 'list-own', 't-own', 'Grind coffee', now)
      .run();
    await db
      .prepare(
        'INSERT INTO todos (id, list_id, text, completed, created_at) VALUES (?, ?, ?, 0, ?)',
      )
      .bind('t-shared', 'list-shared-ro', 'Ship search feature', now)
      .run();
    await db
      .prepare(
        'INSERT INTO todos (id, list_id, text, completed, created_at) VALUES (?, ?, ?, 0, ?)',
      )
      .bind('t-arch', 'list-archived', 'Archived coffee task', now)
      .run();
    await db
      .prepare(
        'INSERT INTO todos (id, list_id, text, completed, created_at) VALUES (?, ?, ?, 0, ?)',
      )
      .bind('t-secret', 'list-other-private', 'Secret coffee task', now)
      .run();
  });

  afterEach(async () => {
    await db.exec('DELETE FROM shared_list_access');
    await db.exec('DELETE FROM list_archives');
    await db.exec('DELETE FROM todos');
    await db.exec('DELETE FROM lists');
  });

  it('GET /api/v1/todos?scope=all returns owned and shared non-archived todos with metadata', async () => {
    const res = await fetchAllTodos();
    expect(res.status).toBe(200);
    const data = await res.json<{
      success: boolean;
      todos: Array<{
        id: string;
        listId: string;
        listName: string;
        canEdit: boolean;
        isOwner: boolean;
        shareMode: string;
      }>;
    }>();

    expect(data.success).toBe(true);
    const ids = data.todos.map((t) => t.id).sort();
    expect(ids).toEqual(['t-own', 't-shared', 't-sub']);

    const own = data.todos.find((t) => t.id === 't-own');
    expect(own).toMatchObject({
      listId: 'list-own',
      listName: 'Personal',
      canEdit: true,
      isOwner: true,
      shareMode: 'private',
    });

    const shared = data.todos.find((t) => t.id === 't-shared');
    expect(shared).toMatchObject({
      listId: 'list-shared-ro',
      listName: 'Team Roadmap',
      canEdit: false,
      isOwner: false,
      shareMode: 'public_read',
    });
  });

  it('GET /api/v1/todos?scope=all&q=... filters case-insensitively', async () => {
    const res = await fetchAllTodos('COFFEE');
    expect(res.status).toBe(200);
    const data = await res.json<{ todos: Array<{ id: string }> }>();
    expect(data.todos.map((t) => t.id).sort()).toEqual(['t-own', 't-sub']);
  });

  it('matches, highlights, sorts incomplete before completed, and groups cross-list results', () => {
    const ranges = findCaseInsensitiveMatches('Buy Coffee beans', 'coffee');
    expect(ranges).toEqual([{ start: 4, end: 10 }]);
    expect(splitHighlightSegments('Buy Coffee beans', ranges)).toEqual([
      { text: 'Buy ', matched: false },
      { text: 'Coffee', matched: true },
      { text: ' beans', matched: false },
    ]);

    const results = searchCrossList({
      lists: [
        { id: 'l1', name: 'Coffee Shop' },
        { id: 'l2', name: 'Work' },
      ],
      todos: [
        { id: 't1', listId: 'l2', listName: 'Work', text: 'Drink coffee', completed: true },
        { id: 't2', listId: 'l2', listName: 'Work', text: 'Coffee meeting', completed: false },
        { id: 't2', listId: 'l2', listName: 'Work', text: 'Coffee meeting', completed: false },
        {
          id: 't3',
          listId: 'l1',
          listName: 'Coffee Shop',
          text: 'Espresso',
          completed: false,
          parentId: 't2',
        },
      ],
      query: 'coffee',
    });

    expect(results.lists.map((l) => l.list.id)).toEqual(['l1']);
    expect(results.totalTaskMatches).toBe(2);
    expect(results.taskGroups[0]?.tasks.map((t) => t.item.id)).toEqual(['t2', 't1']);

    const empty = searchCrossList({
      lists: [{ id: 'l1', name: 'Work' }],
      todos: [],
      query: 'nonexistent',
    });
    expect(empty.lists).toEqual([]);
    expect(empty.taskGroups).toEqual([]);
    expect(empty.totalTaskMatches).toBe(0);
  });

  it('dispatches Cmd/Ctrl+K and navigates GlobalSearchModal items cleanly', () => {
    expect(
      resolveShortcutAction({
        key: 'k',
        ctrlKey: true,
        metaKey: false,
        altKey: false,
        target: Object.assign(new EventTarget(), { tagName: 'INPUT' }),
      }),
    ).toBe('toggle_global_search');

    expect(
      resolveShortcutAction(
        {
          key: 'k',
          ctrlKey: false,
          metaKey: true,
          altKey: false,
          target: Object.assign(new EventTarget(), { tagName: 'BODY' }),
        },
        { isModalOpen: true, isGlobalSearchOpen: false },
      ),
    ).toBeNull();

    const results = searchCrossList({
      lists: [{ id: 'l1', name: 'Work' }],
      todos: [{ id: 't1', listId: 'l1', listName: 'Work', text: 'Work task', completed: false }],
      query: 'work',
    });
    const navItems = buildGlobalSearchItems(results, 'work', { canQuickAdd: true });
    expect(navItems.map((i) => i.kind)).toEqual(['list', 'task', 'quick_add']);

    expect(stepGlobalSearchIndex(0, 'down', navItems.length)).toBe(1);
    expect(stepGlobalSearchIndex(2, 'down', navItems.length)).toBe(0);
    expect(stepGlobalSearchIndex(0, 'up', navItems.length)).toBe(2);
  });
});
