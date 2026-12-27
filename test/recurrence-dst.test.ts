import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { env } from 'cloudflare:test';
import { TodoManager } from '../backend/services/to-do-manager';
import { getUserTimeZone, setUserTimeZone } from '../backend/services/user-profile.server';
import {
  formatRecurrenceLabel,
  nextReminderAt,
  normalizeCustomRecurrence,
  parseRecurrence,
} from '../shared';

const LA = 'America/Los_Angeles';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** Local wall-clock string in a zone, independent of the runner's TZ. */
function wall(ms: number, timeZone = LA): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));
}

describe('recurring reminders keep their local clock time across DST', () => {
  it('daily and weekly keep 9:00 AM across the Nov 1, 2026 fall-back; no zone keeps fixed 24h/7d', () => {
    const sat9am = Date.parse('2026-10-31T09:00:00-07:00'); // PDT
    const mon9am = Date.parse('2026-10-26T09:00:00-07:00'); // PDT

    const daily = nextReminderAt(sat9am, 'daily', LA, undefined, sat9am);
    expect(wall(daily)).toBe('Sun, Nov 1, 09:00');
    expect(daily - sat9am).toBe(25 * HOUR);

    const weekly = nextReminderAt(mon9am, 'weekly', LA, undefined, mon9am);
    expect(wall(weekly)).toBe('Mon, Nov 2, 09:00');
    expect(weekly - mon9am).toBe(7 * DAY + HOUR);

    // Older clients / unknown zone: unchanged fixed-interval behavior.
    expect(nextReminderAt(sat9am, 'daily', undefined, undefined, sat9am)).toBe(sat9am + DAY);
    expect(nextReminderAt(mon9am, 'weekly', 'Not/AZone', undefined, mon9am)).toBe(mon9am + 7 * DAY);
  });

  it('weekly keeps 9:00 AM across the March 2027 spring-forward, and monthly clamps to month end', () => {
    const mon9am = Date.parse('2027-03-08T09:00:00-08:00'); // PST; clocks spring forward Mar 14
    const weekly = nextReminderAt(mon9am, 'weekly', LA);
    expect(wall(weekly)).toBe('Mon, Mar 15, 09:00');
    expect(weekly - mon9am).toBe(7 * DAY - HOUR);

    const jan31 = Date.parse('2027-01-31T09:00:00-08:00');
    expect(wall(nextReminderAt(jan31, 'monthly', LA, undefined, jan31))).toBe('Sun, Feb 28, 09:00');
  });

  it('biweekly and custom day/week/month/year intervals preserve local time and clamp month ends', () => {
    // Biweekly across Nov 1, 2026 fall-back advances 14 calendar days and keeps 9:00 AM (+1h).
    const monOct26 = Date.parse('2026-10-26T09:00:00-07:00');
    const biweekly = nextReminderAt(monOct26, 'biweekly', LA, undefined, monOct26);
    expect(wall(biweekly)).toBe('Mon, Nov 9, 09:00');
    expect(biweekly - monOct26).toBe(14 * DAY + HOUR);
    expect(nextReminderAt(monOct26, 'biweekly', undefined, undefined, monOct26)).toBe(
      monOct26 + 14 * DAY,
    );

    // Custom days & weeks
    expect(wall(nextReminderAt(monOct26, 'every:3:days', LA, undefined, monOct26))).toBe(
      'Thu, Oct 29, 09:00',
    );
    expect(wall(nextReminderAt(monOct26, 'every:3:weeks', LA, undefined, monOct26))).toBe(
      'Mon, Nov 16, 09:00',
    );

    // Multi-month clamping (Dec 31 + 2 months -> Feb 28 non-leap, Feb 29 leap)
    const dec31 = Date.parse('2026-12-31T09:00:00-08:00');
    expect(wall(nextReminderAt(dec31, 'every:2:months', LA, undefined, dec31))).toBe(
      'Sun, Feb 28, 09:00',
    );
    const dec31Leap = Date.parse('2027-12-31T09:00:00-08:00');
    expect(wall(nextReminderAt(dec31Leap, 'every:2:months', LA, undefined, dec31Leap))).toBe(
      'Tue, Feb 29, 09:00',
    );

    // Yearly leap-day clamping (Feb 29, 2028 -> Feb 28, 2029)
    const feb29 = Date.parse('2028-02-29T09:00:00-08:00');
    expect(wall(nextReminderAt(feb29, 'every:1:years', LA, undefined, feb29))).toBe(
      'Wed, Feb 28, 09:00',
    );
  });

  it('normalizes canonical custom intervals, enforces bounds, and formats labels cleanly', () => {
    expect(normalizeCustomRecurrence(1, 'days')).toBe('daily');
    expect(normalizeCustomRecurrence(1, 'weeks')).toBe('weekly');
    expect(normalizeCustomRecurrence(2, 'weeks')).toBe('biweekly');
    expect(normalizeCustomRecurrence(1, 'months')).toBe('monthly');
    expect(normalizeCustomRecurrence(1, 'years')).toBe('every:1:years');
    expect(normalizeCustomRecurrence(3, 'months')).toBe('every:3:months');
    expect(normalizeCustomRecurrence(0, 'days')).toBeNull();
    expect(normalizeCustomRecurrence(366, 'days')).toBeNull();
    expect(normalizeCustomRecurrence(53, 'weeks')).toBeNull();
    expect(normalizeCustomRecurrence(37, 'months')).toBeNull();
    expect(normalizeCustomRecurrence(11, 'years')).toBeNull();

    expect(parseRecurrence('every:2:weeks')).toEqual({
      kind: 'interval',
      interval: 2,
      unit: 'weeks',
      canonical: 'biweekly',
    });
    expect(formatRecurrenceLabel('biweekly')).toBe('Bi-weekly');
    expect(formatRecurrenceLabel('every:1:years')).toBe('Yearly');
    expect(formatRecurrenceLabel('every:3:days')).toBe('Every 3 days');
    expect(formatRecurrenceLabel('every:2:months')).toBe('Every 2 months');
  });
});

describe("server rescheduling uses the user's stored time zone", () => {
  const listId = 'dst-list';
  const userId = 'dst-user';
  let db: D1Database;

  beforeEach(async () => {
    db = env.DB;
    await db
      .prepare('INSERT OR IGNORE INTO lists (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)')
      .bind(listId, 'DST', userId, Date.now())
      .run();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await db.exec('DELETE FROM todos');
    await db.exec('DELETE FROM lists');
    await db.exec('DELETE FROM user_settings');
  });

  it('sets the home zone once, never replaces it silently, and reschedules in it', async () => {
    const mon9am = Date.parse('2026-10-26T09:00:00-07:00');
    vi.useFakeTimers();
    vi.setSystemTime(mon9am);

    expect(await getUserTimeZone(db, userId)).toBeUndefined();
    expect(
      await setUserTimeZone(db, userId, 'a@example.com', "'; DROP TABLE todos; --"),
    ).toBeNull();
    expect(await setUserTimeZone(db, userId, 'a@example.com', LA, { onlyIfUnset: true })).toBe(LA);
    // A device in another zone can't overwrite it without the user choosing to.
    expect(
      await setUserTimeZone(db, userId, 'a@example.com', 'Asia/Tokyo', { onlyIfUnset: true }),
    ).toBe(LA);
    const timeZone = await getUserTimeZone(db, userId);
    expect(timeZone).toBe(LA);

    const manager = new TodoManager(db, listId);
    const todo = await manager.create('Weekly sync', 'none', mon9am, undefined, 'weekly');
    const { todo: next, rescheduled } = await manager.setCompleted(todo.id, true, { timeZone });
    expect(rescheduled).toBe(true);
    expect(wall(next.reminderAt!)).toBe('Mon, Nov 2, 09:00');

    // An explicit change (Settings or the travel prompt) does replace it.
    expect(await setUserTimeZone(db, userId, 'a@example.com', 'Asia/Tokyo')).toBe('Asia/Tokyo');
  });
});
