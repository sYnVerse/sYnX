import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RouterContextProvider } from 'react-router';
import { createExecutionContext, env } from 'cloudflare:test';
import { cloudflareContext } from '../backend/services/context.server';
import {
  MAX_STAT_DURATION_SECONDS,
  computeCompletionDurationSeconds,
  formatTaskCompletionStatsLine,
} from '../shared';
import {
  GUEST_COMPLETIONS_STORAGE_KEY,
  MAX_GUEST_COMPLETIONS,
  appendGuestCompletions,
  computeGuestCompletionStatsByTodoId,
  computeUsageStatsFromLists,
  createGuestCompletionRecord,
  parseGuestCompletions,
  removeGuestCompletionsForImport,
  removeGuestCompletionsForList,
  removeGuestCompletionsForTodos,
  updateGuestCompletionDurationMinutes,
} from '../web/app/features/list/guest-completions';
import { GUEST_STORAGE_KEY, type GuestList } from '../web/app/features/list/guest-lists';
import { prepareGuestMigrationCompletions } from '../backend/services/guest-migration';
import { action as listAction } from '../web/app/features/list/action.server';

const mocks = vi.hoisted(() => {
  const store = new Map<string, string>();
  return { store };
});

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useMemo: <T>(factory: () => T) => factory(),
  };
});

vi.mock('~/client-storage', () => ({
  readStoredValue: (key: string) => mocks.store.get(key) ?? null,
  writeStoredValue: (key: string, value: string | null) => {
    if (value === null) mocks.store.delete(key);
    else mocks.store.set(key, value);
    return true;
  },
  writeStoredValueStrict: (key: string, value: string | null) => {
    if (value === null) mocks.store.delete(key);
    else mocks.store.set(key, value);
    return true;
  },
  useHydrated: () => true,
  useStoredValue: (key: string) => [mocks.store.get(key) ?? null, vi.fn()] as const,
}));

const MIGRATE_USER_ID = 'user-guest-time-migrate';

vi.mock('../backend/services/auth.server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../backend/services/auth.server')>();
  return {
    ...actual,
    verifyBearerToken: vi.fn(async () => ({
      userId: MIGRATE_USER_ID,
      email: 'guest-time@example.com',
      token: 'test-token',
    })),
  };
});

import { useGuestLists } from '../web/app/features/list/hooks/useGuestLists';
import type { Todo } from '../backend/services/to-do-manager';

function isGuestListRecord(value: unknown): value is GuestList {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    'todos' in value &&
    Array.isArray(value.todos)
  );
}

function readGuestLists(): GuestList[] {
  const raw = mocks.store.get(GUEST_STORAGE_KEY);
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed.filter(isGuestListRecord) : [];
}

function readStoredCompletions() {
  return parseGuestCompletions(mocks.store.get(GUEST_COMPLETIONS_STORAGE_KEY));
}

describe('guest completion storage and client-side stats (#268)', () => {
  beforeEach(() => {
    mocks.store.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-01T18:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('computes rounded non-negative durations and handles malformed storage safely', () => {
    expect(computeCompletionDurationSeconds(null, 10_000)).toBeNull();
    expect(computeCompletionDurationSeconds(10_000, 10_000)).toBe(0);
    expect(computeCompletionDurationSeconds(12_000, 10_000)).toBe(0);
    expect(computeCompletionDurationSeconds(1_000, 1_600)).toBe(1);
    expect(computeCompletionDurationSeconds(1_000, 91_400)).toBe(90);

    expect(parseGuestCompletions(null)).toEqual([]);
    expect(parseGuestCompletions('{bad-json')).toEqual([]);
    expect(parseGuestCompletions('{"not":"an array"}')).toEqual([]);
    expect(
      parseGuestCompletions(
        JSON.stringify([
          null,
          { id: '', todoId: 't1', listId: 'l1', completedAt: 100 },
          { id: 'c1', todoId: 't1', listId: 'l1', completedAt: -5 },
          {
            id: 'c2',
            todoId: 't1',
            listId: 'l1',
            taskText: 'Valid',
            startedAt: 1000,
            completedAt: 61000,
            durationSeconds: 60,
            estimatedMinutes: 5,
            timeZone: 'America/Los_Angeles',
          },
          {
            id: 'c3',
            todoId: 't1',
            listId: 'l1',
            taskText: 'Bad startedAt',
            startedAt: 999_999,
            completedAt: 5000,
            durationSeconds: -10,
            estimatedMinutes: 99999,
            timeZone: 'Mars/Olympus',
          },
        ]),
      ),
    ).toEqual([
      {
        id: 'c2',
        todoId: 't1',
        listId: 'l1',
        taskText: 'Valid',
        startedAt: 1000,
        completedAt: 61000,
        durationSeconds: 60,
        estimatedMinutes: 5,
        timeZone: 'America/Los_Angeles',
      },
      {
        id: 'c3',
        todoId: 't1',
        listId: 'l1',
        taskText: 'Bad startedAt',
        startedAt: null,
        completedAt: 5000,
        durationSeconds: null,
        estimatedMinutes: null,
        timeZone: null,
      },
    ]);
  });

  it('enforces the 1,000-record retention cap keeping the most recent completions', () => {
    const existing = Array.from({ length: MAX_GUEST_COMPLETIONS }, (_, i) =>
      createGuestCompletionRecord(
        { id: `t-${i}`, listId: 'l1', text: `Task ${i}` },
        { id: `c-${i}`, completedAt: 1_000 + i },
      ),
    );
    const added = [
      createGuestCompletionRecord(
        { id: 't-new-1', listId: 'l1', text: 'New 1' },
        { id: 'c-new-1', completedAt: 50_000 },
      ),
      createGuestCompletionRecord(
        { id: 't-new-2', listId: 'l1', text: 'New 2' },
        { id: 'c-new-2', completedAt: 50_001 },
      ),
    ];

    const capped = appendGuestCompletions(existing, added);
    expect(capped).toHaveLength(MAX_GUEST_COMPLETIONS);
    expect(capped[0].id).toBe('c-new-2');
    expect(capped[1].id).toBe('c-new-1');
    expect(capped.some((r) => r.id === 'c-0')).toBe(false);
    expect(capped.some((r) => r.id === 'c-1')).toBe(false);
    expect(capped[capped.length - 1].id).toBe('c-2');
  });

  it('records timed and untimed guest check-offs, logs quick-pick duration, and formats stats lines', () => {
    const guest = useGuestLists({
      isLoggedIn: false,
      userId: 'guest_1',
      serverLists: [],
      activeListId: 'guest_1',
    });
    guest.handleGuestAction('create', { text: 'Timed task', durationMinutes: 20 });
    const timedTodo = readGuestLists()[0].todos[0];

    const startTime = Date.now() - 12 * 60_000;
    guest.handleGuestAction('start', { id: timedTodo.id, startedAt: startTime });

    let timedCallbackPayload: { id: string; durationSeconds: number | null } | null = null;
    guest.handleGuestAction('setCompleted', {
      id: timedTodo.id,
      completed: true,
      onCompleted: ({ completion }) => {
        timedCallbackPayload = completion;
      },
    });

    // Active timer cleared after completion
    expect(readGuestLists()[0].todos[0].startedAt).toBeUndefined();
    expect(readGuestLists()[0].todos[0].completed).toBe(true);
    expect(timedCallbackPayload).toMatchObject({ durationSeconds: 12 * 60 });

    const recordsAfterTimed = readStoredCompletions();
    expect(recordsAfterTimed).toHaveLength(1);
    expect(recordsAfterTimed[0]).toMatchObject({
      todoId: timedTodo.id,
      listId: 'guest_1',
      durationSeconds: 12 * 60,
      estimatedMinutes: 20,
      startedAt: startTime,
    });

    // Re-read stats via hook
    const statsAfterTimed = useGuestLists({
      isLoggedIn: false,
      userId: 'guest_1',
      serverLists: [],
      activeListId: 'guest_1',
    }).guestCompletionStatsByTodoId;
    expect(statsAfterTimed[timedTodo.id]).toMatchObject({
      count: 1,
      timedCount: 1,
      lastDurationSeconds: 12 * 60,
      averageSeconds: 12 * 60,
      estimatedMinutes: 20,
      entries: [],
    });
    expect(
      formatTaskCompletionStatsLine(statsAfterTimed[timedTodo.id], {
        isRecurring: false,
        estimatedMinutes: 20,
      }),
    ).toBe('Took 12 min • est 20 (-8)');

    // Untimed check-off records null duration, then quick-pick updates it
    guest.handleGuestAction('create', { text: 'Untimed task', durationMinutes: 15 });
    const untimedTodo = readGuestLists()[0].todos.find((t) => t.text === 'Untimed task')!;
    let untimedCompletionId = '';
    guest.handleGuestAction('setCompleted', {
      id: untimedTodo.id,
      completed: true,
      onCompleted: ({ completion }) => {
        expect(completion.durationSeconds).toBeNull();
        untimedCompletionId = completion.id;
      },
    });
    expect(untimedCompletionId).toBeTruthy();

    expect(guest.setGuestCompletionDuration(untimedCompletionId, 30)).toBe(true);
    // Second write on an already timed entry is ignored (matches server setCompletionDuration)
    expect(guest.setGuestCompletionDuration(untimedCompletionId, 60)).toBe(false);
    // Out-of-bounds values are rejected
    expect(
      updateGuestCompletionDurationMinutes(readStoredCompletions(), untimedCompletionId, 0).updated,
    ).toBe(false);

    const statsAfterQuickPick = useGuestLists({
      isLoggedIn: false,
      userId: 'guest_1',
      serverLists: [],
      activeListId: 'guest_1',
    }).guestCompletionStatsByTodoId;
    expect(
      formatTaskCompletionStatsLine(statsAfterQuickPick[untimedTodo.id], {
        isRecurring: false,
        estimatedMinutes: 15,
      }),
    ).toBe('Took 30 min • est 15 (+15)');
  });

  it('aggregates recurring task averages while excluding untimed entries and >12h outliers', () => {
    const todo: Pick<Todo, 'id' | 'durationMinutes'> = { id: 'rec-1', durationMinutes: 15 };
    const records = [
      createGuestCompletionRecord(
        { id: 'rec-1', listId: 'l1', text: 'Daily stretch', durationMinutes: 15 },
        { id: 'c1', completedAt: 5_000 },
      ),
      {
        ...createGuestCompletionRecord(
          {
            id: 'rec-1',
            listId: 'l1',
            text: 'Daily stretch',
            durationMinutes: 15,
          },
          { id: 'c2', completedAt: 4_000 },
        ),
        durationSeconds: MAX_STAT_DURATION_SECONDS + 120,
      },
      {
        ...createGuestCompletionRecord(
          {
            id: 'rec-1',
            listId: 'l1',
            text: 'Daily stretch',
            durationMinutes: 15,
          },
          { id: 'c3', completedAt: 3_000 },
        ),
        durationSeconds: 10 * 60,
      },
      {
        ...createGuestCompletionRecord(
          {
            id: 'rec-1',
            listId: 'l1',
            text: 'Daily stretch',
            durationMinutes: 15,
          },
          { id: 'c4', completedAt: 2_000 },
        ),
        durationSeconds: 20 * 60,
      },
    ];

    const stats = computeGuestCompletionStatsByTodoId(records, [todo]);
    expect(stats['rec-1']).toEqual({
      count: 4,
      timedCount: 2,
      averageSeconds: 15 * 60,
      medianSeconds: 15 * 60,
      lastDurationSeconds: 10 * 60,
      estimatedMinutes: 15,
      entries: [],
    });
    expect(
      formatTaskCompletionStatsLine(stats['rec-1'], { isRecurring: true, estimatedMinutes: 15 }),
    ).toBe('Avg 15 min over last 2 • est 15');
  });

  it('cleans up orphaned completions when deleting a task (with subtasks) or list, and relocates on move', () => {
    const guest = useGuestLists({
      isLoggedIn: false,
      userId: 'guest_1',
      serverLists: [],
      activeListId: 'guest_1',
    });
    guest.handleGuestAction('create', { text: 'Parent' });
    const parent = readGuestLists()[0].todos[0];
    guest.handleGuestAction('create', { text: 'Child', parentId: parent.id });
    const child = readGuestLists()[0].todos.find((t) => t.parentId === parent.id)!;

    guest.handleGuestAction('setCompleted', { id: child.id, completed: true });
    guest.handleGuestAction('setCompleted', { id: parent.id, completed: true });
    expect(readStoredCompletions()).toHaveLength(2);

    // Deleting parent cascades to child completions
    guest.handleGuestAction('delete', { id: parent.id });
    expect(readStoredCompletions()).toHaveLength(0);

    // Create second list, add task, complete, move to first list, verify completion listId updates
    guest.handleGuestAction('createList', { id: 'list-b', name: 'List B' });
    guest.handleGuestAction('create', { listId: 'list-b', text: 'Movable' });
    const movable = readGuestLists().find((l) => l.id === 'list-b')!.todos[0];
    guest.handleGuestAction('setCompleted', { listId: 'list-b', id: movable.id, completed: true });
    expect(readStoredCompletions()[0].listId).toBe('list-b');

    guest.handleGuestAction('updateTodo', {
      listId: 'list-b',
      id: movable.id,
      targetListId: 'guest_1',
    });
    expect(readStoredCompletions()[0].listId).toBe('guest_1');

    // Delete list cleans up completions belonging to that list
    guest.handleGuestAction('create', { listId: 'list-b', text: 'In B' });
    const inB = readGuestLists().find((l) => l.id === 'list-b')!.todos[0];
    guest.handleGuestAction('setCompleted', { listId: 'list-b', id: inB.id, completed: true });
    expect(readStoredCompletions()).toHaveLength(2);

    guest.handleGuestAction('deleteList', { listId: 'list-b' });
    const remaining = readStoredCompletions();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].todoId).toBe(movable.id);

    // Pure cleanup helpers
    expect(removeGuestCompletionsForTodos(remaining, [movable.id])).toEqual([]);
    expect(removeGuestCompletionsForList(remaining, 'guest_1')).toEqual([]);
    expect(removeGuestCompletionsForImport(remaining, { listIds: ['guest_1'] })).toEqual([]);
  });

  it('records completions on batch complete and cleans them up on batch delete', () => {
    const guest = useGuestLists({
      isLoggedIn: false,
      userId: 'guest_1',
      serverLists: [],
      activeListId: 'guest_1',
    });
    guest.handleGuestAction('create', { text: 'Batch A' });
    guest.handleGuestAction('create', { text: 'Batch B' });
    const [b, a] = readGuestLists()[0].todos;

    guest.batchAction({ action: 'complete', ids: [a.id, b.id], completed: true });
    expect(readStoredCompletions()).toHaveLength(2);

    guest.batchAction({ action: 'delete', ids: [a.id] });
    const remaining = readStoredCompletions();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].todoId).toBe(b.id);
  });

  it('never writes local completion records when a guest acts on a shared server list', () => {
    const sharedList: GuestList = {
      id: 'shared-1',
      name: 'Shared',
      owner_id: 'owner-other',
      created_at: 100,
      share_mode: 'public_edit',
      todos: [
        {
          id: 'shared-t1',
          listId: 'shared-1',
          text: 'Shared task',
          completed: false,
          createdAt: 100,
          priority: 'none',
        },
      ],
    };
    const guest = useGuestLists({
      isLoggedIn: false,
      userId: 'guest_1',
      serverLists: [sharedList],
      activeListId: 'shared-1',
    });
    const cb = vi.fn();
    guest.handleGuestAction('setCompleted', {
      id: 'shared-t1',
      completed: true,
      onCompleted: cb,
    });
    expect(cb).not.toHaveBeenCalled();
    expect(mocks.store.get(GUEST_COMPLETIONS_STORAGE_KEY)).toBeUndefined();
  });

  it('computes guest Usage Metrics identically to the server loader', () => {
    expect(computeUsageStatsFromLists([])).toEqual({
      totalLists: 0,
      totalTasks: 0,
      completedTasks: 0,
    });
    expect(
      computeUsageStatsFromLists([
        { todos: [{ completed: true }, { completed: false }] },
        { todos: [{ completed: true }] },
      ]),
    ).toEqual({
      totalLists: 2,
      totalTasks: 3,
      completedTasks: 2,
    });
  });
});

describe('guest completion carry-over on sign-in (#268)', () => {
  let db: D1Database;

  beforeEach(() => {
    db = env.DB;
  });

  afterEach(async () => {
    await db.exec('DELETE FROM task_completions');
    await db.exec('DELETE FROM todos');
    await db.exec('DELETE FROM lists');
    await db.exec('DELETE FROM user_settings');
  });

  it('validates completion fields and deduplicates within an import batch', () => {
    const now = 1_798_800_000_000;
    const map = new Map([['g-1', 'srv-1']]);
    const prepared = prepareGuestMigrationCompletions({
      rawCompletions: [
        {
          id: 'gc-1',
          todoId: 'g-1',
          taskText: 'Review notes',
          startedAt: now - 600_000,
          completedAt: now - 60_000,
          durationSeconds: 540,
          estimatedMinutes: 15,
          timeZone: 'America/Los_Angeles',
        },
        // Duplicate ID -> dropped
        {
          id: 'gc-1',
          todoId: 'g-1',
          completedAt: now - 30_000,
          durationSeconds: 100,
        },
        // Duplicate (todoId, completedAt) with different ID -> dropped
        {
          id: 'gc-2',
          todoId: 'g-1',
          completedAt: now - 60_000,
          durationSeconds: 540,
        },
        // Unknown todoId -> dropped
        {
          id: 'gc-other',
          todoId: 'unknown',
          completedAt: now - 10_000,
          durationSeconds: 60,
        },
        // Out-of-bounds duration & bad timezone -> normalized to null
        {
          id: 'gc-oob',
          todoId: 'g-1',
          completedAt: now - 5_000,
          durationSeconds: MAX_STAT_DURATION_SECONDS + 100,
          estimatedMinutes: -5,
          timeZone: 'Bad/Zone',
        },
        // Future timestamp -> dropped
        {
          id: 'gc-future',
          todoId: 'g-1',
          completedAt: now + 60 * 60 * 1000,
          durationSeconds: 60,
        },
      ],
      userId: 'u1',
      listId: 'list-srv-1',
      todoIdMap: map,
      todoTextByGuestId: new Map([['g-1', 'Fallback text']]),
      nowMs: now,
      newId: (() => {
        let i = 0;
        return () => `c-srv-${++i}`;
      })(),
    });

    expect(prepared).toEqual([
      {
        id: 'c-srv-1',
        opId: 'guest_import:u1:gc-1',
        guestTodoId: 'g-1',
        todoId: 'srv-1',
        listId: 'list-srv-1',
        taskText: 'Review notes',
        startedAt: now - 600_000,
        completedAt: now - 60_000,
        durationSeconds: 540,
        estimatedMinutes: 15,
        timeZone: 'America/Los_Angeles',
      },
      {
        id: 'c-srv-2',
        opId: 'guest_import:u1:gc-oob',
        guestTodoId: 'g-1',
        todoId: 'srv-1',
        listId: 'list-srv-1',
        taskText: 'Fallback text',
        startedAt: null,
        completedAt: now - 5_000,
        durationSeconds: null,
        estimatedMinutes: null,
        timeZone: null,
      },
    ]);
  });

  it('imports completions into task_completions, preserves startedAt on open tasks, and deduplicates retries', async () => {
    const now = Date.now();
    const startedOpenAt = now - 5 * 60_000;
    const completedAt = now - 60_000;

    const guestListsPayload = JSON.stringify([
      {
        id: 'guest-list-1',
        name: 'Errands',
        created_at: now - 10_000,
        todos: [
          {
            id: 'gt-done',
            text: 'Buy coffee',
            completed: true,
            createdAt: now - 10_000,
            durationMinutes: 10,
            startedAt: now - 9_000, // Completed task must NOT keep active started_at
          },
          {
            id: 'gt-open',
            text: 'Fold laundry',
            completed: false,
            createdAt: now - 8_000,
            durationMinutes: 25,
            startedAt: startedOpenAt,
          },
        ],
      },
    ]);
    const guestCompletionsPayload = JSON.stringify([
      {
        id: 'gc-coffee-1',
        todoId: 'gt-done',
        listId: 'guest-list-1',
        taskText: 'Buy coffee',
        startedAt: completedAt - 8 * 60_000,
        completedAt,
        durationSeconds: 8 * 60,
        estimatedMinutes: 10,
        timeZone: 'America/Los_Angeles',
      },
      {
        id: 'gc-orphan',
        todoId: 'not-in-list',
        listId: 'guest-list-1',
        taskText: 'Orphan',
        startedAt: null,
        completedAt,
        durationSeconds: 120,
        estimatedMinutes: null,
        timeZone: null,
      },
    ]);

    const invokeMigrate = async () => {
      const body = new FormData();
      body.set('intent', 'migrateGuestLists');
      body.set('guestLists', guestListsPayload);
      body.set('guestCompletions', guestCompletionsPayload);

      const context = new RouterContextProvider();
      const testEnv = { ...env, ALLOW_DEV_TEST_AUTH: 'true' };
      context.set(cloudflareContext, {
        env: testEnv,
        ctx: createExecutionContext(),
      });
      const res = await listAction({
        request: new Request('http://localhost/home', {
          method: 'POST',
          headers: {
            Cookie: `synx_auth_session=e2e_test_session:${MIGRATE_USER_ID}:guest-time@example.com`,
          },
          body,
        }),
        params: { id: 'home' },
        context,
        url: new URL('https://synx.test/home'),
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
      expect(rawPayload.importedIds).toEqual(['guest-list-1']);
    };

    // First import
    await invokeMigrate();

    const { results: todos } = await db
      .prepare('SELECT id, text, completed, duration_minutes, started_at, started_by FROM todos')
      .all<{
        id: string;
        text: string;
        completed: number;
        duration_minutes: number | null;
        started_at: number | null;
        started_by: string | null;
      }>();
    const doneRow = todos.find((t) => t.text === 'Buy coffee')!;
    const openRow = todos.find((t) => t.text === 'Fold laundry')!;

    expect(doneRow.completed).toBe(1);
    expect(doneRow.duration_minutes).toBe(10);
    expect(doneRow.started_at).toBeNull();
    expect(doneRow.started_by).toBeNull();

    expect(openRow.completed).toBe(0);
    expect(openRow.duration_minutes).toBe(25);
    expect(openRow.started_at).toBe(startedOpenAt);
    expect(openRow.started_by).toBe(MIGRATE_USER_ID);

    // Retry import with identical payload -> must NOT duplicate task_completions
    await invokeMigrate();

    const { results: completions } = await db
      .prepare(
        'SELECT todo_id, task_text, user_id, started_by, completed_at, duration_seconds, estimated_minutes, time_zone, source, op_id FROM task_completions',
      )
      .all<{
        todo_id: string;
        task_text: string;
        user_id: string;
        started_by: string | null;
        completed_at: number;
        duration_seconds: number | null;
        estimated_minutes: number | null;
        time_zone: string | null;
        source: string;
        op_id: string;
      }>();
    expect(completions).toHaveLength(1);
    expect(completions[0]).toEqual({
      todo_id: doneRow.id,
      task_text: 'Buy coffee',
      user_id: MIGRATE_USER_ID,
      started_by: MIGRATE_USER_ID,
      completed_at: completedAt,
      duration_seconds: 480,
      estimated_minutes: 10,
      time_zone: 'America/Los_Angeles',
      source: 'web',
      op_id: `guest_import:${MIGRATE_USER_ID}:gc-coffee-1`,
    });
  });
});
