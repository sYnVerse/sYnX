import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RouterContextProvider } from 'react-router';
import { env as workerEnv } from 'cloudflare:test';
import { TodoManager } from '../backend/services/to-do-manager';
import { handleApiRequest } from '../backend/api/router';
import { cloudflareContext } from '../backend/services/context.server';
import * as authServer from '../backend/services/auth.server';
import { applySetCompletedLocal, nextReminderAt } from '../shared';

const LA = 'America/Los_Angeles';

function wall(ms: number, timeZone = LA): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));
}

function createProvider(): RouterContextProvider {
  const provider = new RouterContextProvider();
  provider.set(cloudflareContext, {
    env: { DB: workerEnv.DB } as unknown as Env,
    ctx: { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext,
  });
  return provider;
}

describe('recurrence anchor shared math', () => {
  it('monthly task anchored Dec 1 moved to Dec 16 cycles to Jan 1 then Feb 1', () => {
    const dec1 = Date.parse('2026-12-01T09:00:00-08:00');
    const dec16 = Date.parse('2026-12-16T09:00:00-08:00');

    const first = applySetCompletedLocal(
      {
        completed: false,
        reminderAt: dec16,
        recurrence: 'monthly',
        recurrenceAnchorAt: dec1,
      },
      true,
      LA,
      dec16,
    );
    expect(first.rescheduled).toBe(true);
    expect(wall(first.todo.reminderAt!)).toBe('Jan 1, 2027, 09:00');
    expect(first.todo.recurrenceAnchorAt).toBe(dec1);

    const jan1 = first.todo.reminderAt!;
    const second = applySetCompletedLocal(first.todo, true, LA, jan1);
    expect(second.rescheduled).toBe(true);
    expect(wall(second.todo.reminderAt!)).toBe('Feb 1, 2027, 09:00');
    expect(second.todo.recurrenceAnchorAt).toBe(dec1);
  });

  it('multi-cycle overdue weekly task (Nov 23 completed on Dec 14) advances to Dec 21', () => {
    const nov23 = Date.parse('2026-11-23T09:00:00-08:00');
    const dec14 = Date.parse('2026-12-14T10:00:00-08:00');
    const next = nextReminderAt(nov23, 'weekly', LA, nov23, dec14);
    expect(wall(next)).toBe('Dec 21, 2026, 09:00');
  });

  it('early completion (weekly due Dec 21, completed Dec 16) advances to Dec 28', () => {
    const dec21 = Date.parse('2026-12-21T09:00:00-08:00');
    const dec16 = Date.parse('2026-12-16T09:00:00-08:00');
    const next = nextReminderAt(dec21, 'weekly', LA, dec21, dec16);
    expect(wall(next)).toBe('Dec 28, 2026, 09:00');
  });

  it('supports k <= 0 when an occurrence is moved earlier than its anchor and completed before the anchor', () => {
    const dec1 = Date.parse('2026-12-01T09:00:00-08:00');
    const nov20 = Date.parse('2026-11-20T09:00:00-08:00');
    const nov25 = Date.parse('2026-11-25T09:00:00-08:00');
    expect(wall(nextReminderAt(nov20, 'monthly', LA, dec1, nov25))).toBe('Dec 1, 2026, 09:00');

    const oct15 = Date.parse('2026-10-15T09:00:00-07:00');
    expect(wall(nextReminderAt(oct15, 'monthly', LA, dec1, oct15))).toBe('Nov 1, 2026, 09:00');

    const dec21 = Date.parse('2026-12-21T09:00:00-08:00');
    const dec10 = Date.parse('2026-12-10T09:00:00-08:00');
    expect(wall(nextReminderAt(dec10, 'weekly', LA, dec21, dec10))).toBe('Dec 14, 2026, 09:00');

    const dec15 = Date.parse('2026-12-15T09:00:00-08:00');
    expect(wall(nextReminderAt(dec15, 'weekly', LA, dec21, dec15))).toBe('Dec 21, 2026, 09:00');
  });

  it('one-off reschedule pushed past next cycle (Dec 1 -> Feb 10) advances to Mar 1 without jumping backward', () => {
    const dec1 = Date.parse('2026-12-01T09:00:00-08:00');
    const feb10 = Date.parse('2027-02-10T09:00:00-08:00');
    const next = nextReminderAt(feb10, 'monthly', LA, dec1, feb10);
    expect(wall(next)).toBe('Mar 1, 2027, 09:00');
  });

  it('preserves local wall-clock time across DST spring-forward and fall-back when using anchor', () => {
    const anchorBeforeSpring = Date.parse('2027-03-08T09:00:00-08:00');
    const movedSpring = Date.parse('2027-03-10T14:00:00-08:00');
    const nextSpring = nextReminderAt(movedSpring, 'weekly', LA, anchorBeforeSpring, movedSpring);
    expect(wall(nextSpring)).toBe('Mar 15, 2027, 09:00');

    const anchorBeforeFall = Date.parse('2026-10-26T09:00:00-07:00');
    const movedFall = Date.parse('2026-10-29T15:00:00-07:00');
    const nextFall = nextReminderAt(movedFall, 'weekly', LA, anchorBeforeFall, movedFall);
    expect(wall(nextFall)).toBe('Nov 2, 2026, 09:00');
  });

  it('clamps short months and recovers month-end day (Jan 31 -> Feb 28/29 -> Mar 31)', () => {
    const jan31NonLeap = Date.parse('2027-01-31T09:00:00-08:00');
    const feb28 = nextReminderAt(jan31NonLeap, 'monthly', LA, jan31NonLeap, jan31NonLeap);
    expect(wall(feb28)).toBe('Feb 28, 2027, 09:00');
    const mar31 = nextReminderAt(feb28, 'monthly', LA, jan31NonLeap, feb28);
    expect(wall(mar31)).toBe('Mar 31, 2027, 09:00');

    const jan31Leap = Date.parse('2028-01-31T09:00:00-08:00');
    const feb29Leap = nextReminderAt(jan31Leap, 'monthly', LA, jan31Leap, jan31Leap);
    expect(wall(feb29Leap)).toBe('Feb 29, 2028, 09:00');
    const mar31Leap = nextReminderAt(feb29Leap, 'monthly', LA, jan31Leap, feb29Leap);
    expect(wall(mar31Leap)).toBe('Mar 31, 2028, 09:00');
  });

  it('yearly leap-day anchor (Feb 29, 2024) stays pinned across non-leap years and returns to Feb 29, 2028', () => {
    const feb29_2024 = Date.parse('2024-02-29T09:00:00-08:00');
    const y2025 = nextReminderAt(feb29_2024, 'every:1:years', LA, feb29_2024, feb29_2024);
    expect(wall(y2025)).toBe('Feb 28, 2025, 09:00');
    const y2026 = nextReminderAt(y2025, 'every:1:years', LA, feb29_2024, y2025);
    expect(wall(y2026)).toBe('Feb 28, 2026, 09:00');
    const y2027 = nextReminderAt(y2026, 'every:1:years', LA, feb29_2024, y2026);
    expect(wall(y2027)).toBe('Feb 28, 2027, 09:00');
    const y2028 = nextReminderAt(y2027, 'every:1:years', LA, feb29_2024, y2027);
    expect(wall(y2028)).toBe('Feb 29, 2028, 09:00');
  });
});

describe('recurrence anchor backend integration', () => {
  let db: D1Database;
  const userId = 'anchor-user-1';
  const listId = 'anchor-list-1';

  beforeEach(async () => {
    db = workerEnv.DB;
    vi.restoreAllMocks();
    vi.spyOn(authServer, 'verifyBearerToken').mockResolvedValue({
      userId,
      email: 'anchor@example.com',
      token: 'test-token',
    });

    await db.exec('DELETE FROM task_completions');
    await db.exec('DELETE FROM todos');
    await db.exec('DELETE FROM lists');
    await db
      .prepare('INSERT INTO lists (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)')
      .bind(listId, 'Anchor List', userId, Date.now())
      .run();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await db.exec('DELETE FROM task_completions');
    await db.exec('DELETE FROM todos');
    await db.exec('DELETE FROM lists');
  });

  it('overdue triage preserves recurrence_anchor_at and completion advances from anchor', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T08:00:00-08:00'));

    const dec1 = Date.parse('2026-12-01T09:00:00-08:00');
    const manager = new TodoManager(db, listId);
    const created = await manager.create(
      'Pay rent',
      'none',
      dec1,
      undefined,
      'monthly',
      null,
      userId,
      userId,
    );
    expect(created.recurrenceAnchorAt).toBe(dec1);

    const triageRes = await handleApiRequest(
      new Request('https://synx.test/api/v1/todos/reschedule-overdue', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
        body: JSON.stringify({ target: 'today', timeZone: LA }),
      }),
      createProvider(),
    );
    expect(triageRes?.status).toBe(200);

    const afterTriage = (await manager.list()).find((t) => t.id === created.id) ?? null;
    expect(afterTriage).not.toBeNull();
    expect(wall(afterTriage!.reminderAt!)).toBe('Dec 16, 2026, 09:00');
    expect(afterTriage!.recurrenceAnchorAt).toBe(dec1);

    const completed = await manager.setCompleted(created.id, true, {
      userId,
      timeZone: LA,
    });
    expect(completed.rescheduled).toBe(true);
    expect(wall(completed.todo.reminderAt!)).toBe('Jan 1, 2027, 09:00');
    expect(completed.todo.recurrenceAnchorAt).toBe(dec1);
  });

  it('PUT /api/v1/todos/:id respects updateRecurrenceAnchor false vs true and undoRepeatCompletion restores both', async () => {
    const dec1 = Date.parse('2026-12-01T09:00:00-08:00');
    const dec16 = Date.parse('2026-12-16T10:30:00-08:00');
    const dec20 = Date.parse('2026-12-20T09:00:00-08:00');
    const manager = new TodoManager(db, listId);
    const created = await manager.create(
      'Monthly task',
      'none',
      dec1,
      undefined,
      'monthly',
      null,
      userId,
      userId,
    );

    // Move this occurrence only -> anchor stays Dec 1
    const resOneOff = await handleApiRequest(
      new Request(`https://synx.test/api/v1/todos/${created.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
        body: JSON.stringify({ reminderAt: dec16, updateRecurrenceAnchor: false }),
      }),
      createProvider(),
    );
    expect(resOneOff?.status).toBe(200);
    const bodyOneOff = (await resOneOff!.json()) as {
      todo: { reminderAt: number; recurrenceAnchorAt: number };
    };
    expect(bodyOneOff.todo.reminderAt).toBe(dec16);
    expect(bodyOneOff.todo.recurrenceAnchorAt).toBe(dec1);

    // Complete -> schedules Jan 1 from Dec 1 anchor, while keeping immutable Dec 1 anchor
    const completed = await manager.setCompleted(created.id, true, {
      userId,
      timeZone: LA,
    });
    expect(wall(completed.todo.reminderAt!)).toBe('Jan 1, 2027, 09:00');
    expect(completed.todo.recurrenceAnchorAt).toBe(dec1);

    // Undo repeat completion -> restores Dec 16 reminderAt AND Dec 1 recurrenceAnchorAt
    const undoRes = await handleApiRequest(
      new Request(`https://synx.test/api/v1/todos/${created.id}/undo-repeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
        body: JSON.stringify({ completionId: completed.completion!.id }),
      }),
      createProvider(),
    );
    expect(undoRes?.status).toBe(200);
    const undoBody = (await undoRes!.json()) as {
      todo: { reminderAt: number; recurrenceAnchorAt: number };
    };
    expect(undoBody.todo.reminderAt).toBe(dec16);
    expect(undoBody.todo.recurrenceAnchorAt).toBe(dec1);

    // Update recurring schedule (updateRecurrenceAnchor: true) -> anchor moves to Dec 20
    const resSchedule = await handleApiRequest(
      new Request(`https://synx.test/api/v1/todos/${created.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
        body: JSON.stringify({ reminderAt: dec20, updateRecurrenceAnchor: true }),
      }),
      createProvider(),
    );
    expect(resSchedule?.status).toBe(200);
    const bodySchedule = (await resSchedule!.json()) as {
      todo: { reminderAt: number; recurrenceAnchorAt: number };
    };
    expect(bodySchedule.todo.reminderAt).toBe(dec20);
    expect(bodySchedule.todo.recurrenceAnchorAt).toBe(dec20);
  });

  it('clears recurrence_anchor_at when recurrence becomes none or reminder is cleared, and initializes when becoming recurring', async () => {
    const dec1 = Date.parse('2026-12-01T09:00:00-08:00');
    const manager = new TodoManager(db, listId);
    const oneOff = await manager.create(
      'One-off',
      'none',
      dec1,
      undefined,
      'none',
      null,
      userId,
      userId,
    );
    expect(oneOff.recurrenceAnchorAt).toBeUndefined();

    // Becoming recurring initializes anchor = reminderAt
    const becameRecurring = await manager.updateFields(oneOff.id, { recurrence: 'weekly' });
    expect(becameRecurring.recurrenceAnchorAt).toBe(dec1);

    // Clearing reminder clears anchor
    const clearedReminder = await manager.updateFields(oneOff.id, { reminderAt: null });
    expect(clearedReminder.recurrenceAnchorAt).toBeUndefined();

    // Setting reminder on recurring task initializes anchor
    const resetReminder = await manager.updateFields(oneOff.id, { reminderAt: dec1 });
    expect(resetReminder.recurrenceAnchorAt).toBe(dec1);

    // Setting recurrence to none clears anchor
    const becameNone = await manager.updateFields(oneOff.id, { recurrence: 'none' });
    expect(becameNone.recurrenceAnchorAt).toBeUndefined();
  });

  it('undoRepeatCompletion falls back to restored reminder_at when pre-migration previous_recurrence_anchor_at is NULL', async () => {
    const dec1 = Date.parse('2026-12-01T09:00:00-08:00');
    const jan1 = Date.parse('2027-01-01T09:00:00-08:00');
    const manager = new TodoManager(db, listId);
    const created = await manager.create(
      'Legacy repeat',
      'none',
      jan1,
      undefined,
      'monthly',
      null,
      userId,
      userId,
    );

    const completionId = 'legacy-comp-1';
    await db
      .prepare(
        `INSERT INTO task_completions (
          id, todo_id, list_id, task_text, user_id, completed_at, reminder_at,
          previous_reminder_sent, previous_recurrence_anchor_at, source
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 'app')`,
      )
      .bind(completionId, created.id, listId, created.text, userId, dec1, dec1, 0)
      .run();

    const undone = await manager.undoRepeatCompletion(created.id, { completionId, userId });
    expect(undone.todo.reminderAt).toBe(dec1);
    expect(undone.todo.recurrenceAnchorAt).toBe(dec1);
  });
});
