import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RouterContextProvider } from 'react-router';
import { cloudflareContext } from '../backend/services/context.server';
import { createExecutionContext, env } from 'cloudflare:test';
import {
  prepareGuestMigrationTodos,
  remapGuestTodoIds,
  resolveImportedListTitle,
} from '../backend/services/guest-migration';
import { action as listAction } from '../web/app/features/list/action.server';
import {
  computeGuestListsSignature,
  getDismissedImportSignature,
  parseImportableGuestLists,
  removeImportedGuestLists,
  shouldSuppressGuestImportPromptForSearch,
  withDismissedImportSignature,
} from '../web/app/features/list/guest-import-dismissal';
import type { GuestList } from '../web/app/features/list/guest-lists';

const MIGRATE_USER_ID = 'user-guest-migrate-test';

vi.mock('../backend/services/auth.server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../backend/services/auth.server')>();
  return {
    ...actual,
    verifyBearerToken: vi.fn(async () => ({
      userId: MIGRATE_USER_ID,
      email: 'migrator@example.com',
      token: 'test-token',
    })),
  };
});

function sequentialIds(): () => string {
  let n = 0;
  return () => `new-${++n}`;
}

describe('guest list migration id remapping', () => {
  it("points subtasks at their parent's new id within the same list", () => {
    const result = remapGuestTodoIds(
      [{ id: 'guest-parent' }, { id: 'guest-child', parentId: 'guest-parent' }],
      sequentialIds(),
    );
    expect(result).toEqual([
      { id: 'new-1', parentId: null },
      { id: 'new-2', parentId: 'new-1' },
    ]);
  });

  it('keeps the link when a subtask comes before its parent', () => {
    const result = remapGuestTodoIds(
      [{ id: 'guest-child', parentId: 'guest-parent' }, { id: 'guest-parent' }],
      sequentialIds(),
    );
    expect(result[0].parentId).toBe(result[1].id);
  });

  it("drops a parent that isn't in the list, and ignores non-string parent ids", () => {
    const result = remapGuestTodoIds(
      [
        { id: 'guest-child', parentId: 'task-in-another-list' },
        { id: 'guest-other', parentId: 42 },
        { parentId: 'guest-child' },
      ],
      sequentialIds(),
    );
    expect(result[0]).toEqual({ id: 'new-1', parentId: null });
    expect(result[1]).toEqual({ id: 'new-2', parentId: null });
    // A task with no id still gets a fresh one and keeps its in-list parent.
    expect(result[2]).toEqual({ id: 'new-3', parentId: 'new-1' });
  });

  it('never reuses the guest ids', () => {
    const result = remapGuestTodoIds([{ id: 'a' }, { id: 'b', parentId: 'a' }]);
    expect(result.map((t) => t.id)).not.toContain('a');
    expect(result.map((t) => t.id)).not.toContain('b');
    expect(new Set(result.map((t) => t.id)).size).toBe(2);
    expect(result[1].parentId).toBe(result[0].id);
  });

  it('orders parents first, flattens nested subtasks, and promotes open subtasks under completed parents (#283)', () => {
    const prepared = prepareGuestMigrationTodos(
      [
        { id: 'grandchild', parentId: 'child', completed: false, text: 'Grandchild' },
        { id: 'child', parentId: 'open-parent', completed: false, text: 'Child' },
        {
          id: 'open-child-of-done',
          parentId: 'done-parent',
          completed: false,
          text: 'Orphan open',
        },
        { id: 'done-child-of-done', parentId: 'done-parent', completed: true, text: 'Done sub' },
        { id: 'done-parent', completed: true, text: 'Done parent' },
        { id: 'open-parent', completed: false, text: 'Open parent' },
      ],
      sequentialIds(),
    );

    const byText = new Map(prepared.map((e) => [e.todo.text, e]));
    // Top-level rows come before any subtask rows so FK constraints always pass.
    const firstSubIdx = prepared.findIndex((e) => e.parentId !== null);
    expect(firstSubIdx).toBeGreaterThan(0);
    for (let i = firstSubIdx; i < prepared.length; i++) {
      expect(prepared[i].parentId).not.toBeNull();
    }

    // Open subtask stays attached to open parent.
    expect(byText.get('Child')?.parentId).toBe(byText.get('Open parent')?.id);
    // Completed subtask stays attached to completed parent.
    expect(byText.get('Done sub')?.parentId).toBe(byText.get('Done parent')?.id);
    // Legacy nested grandchild & open subtask under completed parent are promoted to top-level.
    expect(byText.get('Grandchild')?.parentId).toBeNull();
    expect(byText.get('Orphan open')?.parentId).toBeNull();
  });
});

describe('guest import prompt, duplicate disambiguation & selective confirmation (#269)', () => {
  it('disambiguates conflicting list titles with (Guest) suffixes case-insensitively', () => {
    expect(resolveImportedListTitle('Groceries', ['Work', 'Personal'])).toBe('Groceries');
    expect(resolveImportedListTitle('  work ', ['Work'])).toBe('work (Guest)');
    expect(resolveImportedListTitle('Work', ['Work', 'Work (Guest)'])).toBe('Work (Guest 2)');
    expect(resolveImportedListTitle('', ['My Tasks'])).toBe('My Tasks (Guest)');
  });

  it('filters untouched default list, tracks per-account dismissal, and removes only confirmed IDs', () => {
    const raw = JSON.stringify([
      { id: 'g1', name: 'My Tasks', owner_id: 'g', created_at: 0, todos: [] },
      {
        id: 'g2',
        name: 'Trip',
        owner_id: 'g',
        created_at: 100,
        todos: [
          {
            id: 't1',
            listId: 'g2',
            text: 'Pack bag',
            completed: false,
            createdAt: 100,
            priority: 'none',
          },
        ],
      },
      {
        id: 'g3',
        name: 'Errands',
        owner_id: 'g',
        created_at: 200,
        todos: [
          {
            id: 't2',
            listId: 'g3',
            text: 'Post office',
            completed: false,
            createdAt: 200,
            priority: 'none',
          },
        ],
      },
    ] satisfies GuestList[]);

    const importable = parseImportableGuestLists(raw);
    expect(importable.map((l) => l.id)).toEqual(['g2', 'g3']);

    const sig = computeGuestListsSignature(importable);
    const dismissedRaw = withDismissedImportSignature(null, 'user-a', sig);
    expect(getDismissedImportSignature(dismissedRaw, 'user-a')).toBe(sig);
    expect(getDismissedImportSignature(dismissedRaw, 'user-b')).toBeNull();

    // Remove only confirmed g2; g3 must stay intact
    const afterPartialRaw = removeImportedGuestLists(raw, ['g2']);
    expect(afterPartialRaw).not.toBeNull();
    const afterPartial = parseImportableGuestLists(afterPartialRaw);
    expect(afterPartial.map((l) => l.id)).toEqual(['g3']);
    expect(computeGuestListsSignature(afterPartial)).not.toBe(sig);

    // Removing the last custom list clears storage down to null
    expect(removeImportedGuestLists(afterPartialRaw, ['g3'])).toBeNull();

    expect(shouldSuppressGuestImportPromptForSearch('?switched=1')).toBe(true);
    expect(shouldSuppressGuestImportPromptForSearch('?foo=bar')).toBe(false);
  });

  describe('handleMigrateGuestLists D1 action', () => {
    let db: D1Database;

    beforeEach(() => {
      db = env.DB;
    });

    afterEach(async () => {
      await db.exec('DELETE FROM todos');
      await db.exec('DELETE FROM lists');
      await db.exec('DELETE FROM user_settings');
    });

    it('renames duplicate titles to (Guest) and returns confirmed importedIds', async () => {
      await db
        .prepare(
          'INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)',
        )
        .bind('existing-work', 'Work', MIGRATE_USER_ID, 100, 'private')
        .run();

      const body = new FormData();
      body.set('intent', 'migrateGuestLists');
      body.set(
        'guestLists',
        JSON.stringify([
          {
            id: 'guest-work-1',
            name: 'Work',
            created_at: 200,
            todos: [{ id: 'gt-1', text: 'Guest work task', completed: false, createdAt: 200 }],
          },
          {
            id: 'guest-fresh-2',
            name: 'Travel',
            created_at: 300,
            todos: [{ id: 'gt-2', text: 'Book flights', completed: false, createdAt: 300 }],
          },
        ]),
      );

      const context = new RouterContextProvider();
      const testEnv = { ...env, ALLOW_DEV_TEST_AUTH: 'true' };
      context.set(cloudflareContext, {
        env: testEnv,
        ctx: createExecutionContext(),
      });
      const res = await listAction({
        request: new Request('http://localhost/existing-work', {
          method: 'POST',
          headers: {
            Cookie: `synx_auth_session=e2e_test_session:${MIGRATE_USER_ID}:migrator@example.com`,
          },
          body,
        }),
        params: { id: 'existing-work' },
        context,
        url: new URL('https://synx.test/existing-work'),
        pattern: '/:id',
      });

      const rawPayload: unknown = res instanceof Response ? await res.json() : res;
      if (
        !rawPayload ||
        typeof rawPayload !== 'object' ||
        !('success' in rawPayload) ||
        !('importedIds' in rawPayload) ||
        !Array.isArray(rawPayload.importedIds)
      ) {
        throw new Error('Unexpected guest migration response payload');
      }
      expect(rawPayload.success).toBe(true);
      expect(rawPayload.importedIds).toEqual(['guest-work-1', 'guest-fresh-2']);

      const { results: lists } = await db
        .prepare('SELECT id, name FROM lists WHERE owner_id = ? ORDER BY created_at ASC')
        .bind(MIGRATE_USER_ID)
        .all<{ id: string; name: string }>();
      expect(lists.map((l) => l.name)).toEqual(['Work', 'Work (Guest)', 'Travel']);
    });
  });
});
