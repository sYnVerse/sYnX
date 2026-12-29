import { describe, expect, it } from 'vitest';
import sharedIndexRaw from '../shared/index.ts?raw';
import { toWallClock, fromWallClock } from '../shared/time-zone';
import {
  TASK_INPUT_PLACEHOLDER_DEFAULT,
  TASK_INPUT_PLACEHOLDER_SMART_ADD,
  getTaskInputPlaceholder,
  parseQuickAdd,
  resolveQuickAddTargetListId,
} from '../shared/quick-add';

const LA = 'America/Los_Angeles';

/** Build UTC epoch ms for a local wall-clock instant in America/Los_Angeles. */
function la(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): number {
  return fromWallClock({ year, month, day, hour, minute, second, millisecond: 0 }, LA);
}

function wall(ms: number | null, zone = LA) {
  expect(ms).not.toBeNull();
  const w = toWallClock(ms!, zone);
  return {
    year: w.year,
    month: w.month,
    day: w.day,
    hour: w.hour,
    minute: w.minute,
  };
}

describe('shared/quick-add parser (#98)', () => {
  it('is not re-exported from shared/index.ts to keep chrono-node out of API/cron/widgets', () => {
    expect(sharedIndexRaw).not.toContain('quick-add');
    expect(sharedIndexRaw).not.toContain('chrono-node');
  });

  // Base reference: Fri Nov 6, 2026 10:00 AM PST
  const baseNow = la(2026, 11, 6, 10, 0);

  describe('table-driven parsing rules', () => {
    const cases: Array<{
      name: string;
      input: string;
      now?: number;
      baseDay?: string | null;
      expected: {
        title: string;
        reminderWall?: {
          year: number;
          month: number;
          day: number;
          hour: number;
          minute: number;
        } | null;
        recurrence?: string | null;
        priority?: string | null;
        durationMinutes?: number | null;
      };
    }> = [
      {
        name: 'headline exam date + time',
        input: 'Security+ exam Nov 8 8am',
        now: la(2026, 11, 1, 12, 0),
        expected: {
          title: 'Security+ exam',
          reminderWall: { year: 2026, month: 11, day: 8, hour: 8, minute: 0 },
          recurrence: null,
          priority: null,
          durationMinutes: null,
        },
      },
      {
        name: 'date-only input defaults to 9:00 AM',
        input: 'Pay rent tomorrow',
        expected: {
          title: 'Pay rent',
          reminderWall: { year: 2026, month: 11, day: 7, hour: 9, minute: 0 },
        },
      },
      {
        name: 'relative next weekday (Tue from Fri Nov 6)',
        input: 'Dentist next Tue 2:30pm',
        expected: {
          title: 'Dentist',
          reminderWall: { year: 2026, month: 11, day: 10, hour: 14, minute: 30 },
        },
      },
      {
        name: 'priority !high / !med / !low',
        input: 'Submit taxes !high',
        expected: { title: 'Submit taxes', priority: 'high' },
      },
      {
        name: 'priority !med',
        input: 'Review PR !med',
        expected: { title: 'Review PR', priority: 'medium' },
      },
      {
        name: 'priority p1 / p2 / p3',
        input: 'Triage incident p1',
        expected: { title: 'Triage incident', priority: 'high' },
      },
      {
        name: 'priority p2 and duration for 30m',
        input: 'Write specs p2 for 30m',
        expected: { title: 'Write specs', priority: 'medium', durationMinutes: 30 },
      },
      {
        name: 'priority p3 and duration for 1h 30m',
        input: 'Deep work p3 for 1h 30m',
        expected: { title: 'Deep work', priority: 'low', durationMinutes: 90 },
      },
      {
        name: 'token boundary ignores p10',
        input: 'Inspect p10 invoice',
        expected: { title: 'Inspect p10 invoice', priority: null },
      },
      {
        name: 'daily recurrence + time',
        input: 'Take vitamins daily at 8am',
        expected: {
          title: 'Take vitamins',
          recurrence: 'daily',
          reminderWall: { year: 2026, month: 11, day: 7, hour: 8, minute: 0 },
        },
      },
      {
        name: 'every week recurrence',
        input: 'Clean desk every week',
        expected: { title: 'Clean desk', recurrence: 'weekly', reminderWall: null },
      },
      {
        name: 'every Monday recurrence sets next Monday 9am',
        input: 'Team sync every Monday',
        expected: {
          title: 'Team sync',
          recurrence: 'weekly',
          reminderWall: { year: 2026, month: 11, day: 9, hour: 9, minute: 0 },
        },
      },
      {
        name: 'monthly recurrence',
        input: 'Pay mortgage monthly',
        expected: { title: 'Pay mortgage', recurrence: 'monthly', reminderWall: null },
      },
      {
        name: 'out-of-scope every weekday stays literal',
        input: 'Standup every weekday',
        expected: { title: 'Standup every weekday', recurrence: null },
      },
      {
        name: 'every other week sets biweekly recurrence',
        input: '1:1 every other week',
        expected: { title: '1:1', recurrence: 'biweekly', reminderWall: null },
      },
      {
        name: 'biweekly and bi-weekly set biweekly recurrence',
        input: 'Pay bills bi-weekly at 9am',
        expected: {
          title: 'Pay bills',
          recurrence: 'biweekly',
          reminderWall: { year: 2026, month: 11, day: 7, hour: 9, minute: 0 },
        },
      },
      {
        name: 'biweekly word form without hyphen',
        input: 'Team retrospective biweekly',
        expected: { title: 'Team retrospective', recurrence: 'biweekly', reminderWall: null },
      },
      {
        name: 'every other weekday sets biweekly and next matching weekday',
        input: '1:1 every other Monday',
        expected: {
          title: '1:1',
          recurrence: 'biweekly',
          reminderWall: { year: 2026, month: 11, day: 9, hour: 9, minute: 0 },
        },
      },
      {
        name: 'every 2 weeks normalizes to biweekly',
        input: 'Sprint review every 2 weeks',
        expected: { title: 'Sprint review', recurrence: 'biweekly', reminderWall: null },
      },
      {
        name: 'every 3 days custom interval with time',
        input: 'Water plants every 3 days at 5pm',
        expected: {
          title: 'Water plants',
          recurrence: 'every:3:days',
          reminderWall: { year: 2026, month: 11, day: 6, hour: 17, minute: 0 },
        },
      },
      {
        name: 'every 6 months custom interval',
        input: 'Dentist checkup every 6 months',
        expected: { title: 'Dentist checkup', recurrence: 'every:6:months', reminderWall: null },
      },
      {
        name: 'yearly / annually / every year normalize to every:1:years',
        input: 'Renew passport yearly',
        expected: { title: 'Renew passport', recurrence: 'every:1:years', reminderWall: null },
      },
      {
        name: 'every 2 years custom interval',
        input: 'Eye exam every 2 years',
        expected: { title: 'Eye exam', recurrence: 'every:2:years', reminderWall: null },
      },
      {
        name: 'every 1 day normalizes to daily',
        input: 'Stretch every 1 day',
        expected: { title: 'Stretch', recurrence: 'daily', reminderWall: null },
      },
      {
        name: 'out-of-bounds custom interval stays literal',
        input: 'Archive logs every 500 days',
        expected: { title: 'Archive logs every 500 days', recurrence: null },
      },
      {
        name: 'month name with no day or time is ignored',
        input: 'May report due for 45m',
        expected: { title: 'May report due', reminderWall: null, durationMinutes: 45 },
      },
      {
        name: 'quotes keep text literal',
        input: 'Send "tomorrow" memo !low',
        expected: { title: 'Send "tomorrow" memo', reminderWall: null, priority: 'low' },
      },
      {
        name: 'prepositions at/on/by are removed with the date token',
        input: 'Finish slides by Nov 10 at 4pm',
        expected: {
          title: 'Finish slides',
          reminderWall: { year: 2026, month: 11, day: 10, hour: 16, minute: 0 },
        },
      },
      {
        name: 'if removing tokens leaves nothing, full text stays title',
        input: 'tomorrow',
        expected: {
          title: 'tomorrow',
          reminderWall: { year: 2026, month: 11, day: 7, hour: 9, minute: 0 },
        },
      },
      {
        name: 'baseDay used for time-only phrase on CalendarScreen',
        input: '2pm standup',
        baseDay: '2026-11-18',
        expected: {
          title: 'standup',
          reminderWall: { year: 2026, month: 11, day: 18, hour: 14, minute: 0 },
        },
      },
      {
        name: 'explicit date replaces baseDay',
        input: 'Dentist tomorrow 10am',
        baseDay: '2026-11-18',
        expected: {
          title: 'Dentist',
          reminderWall: { year: 2026, month: 11, day: 7, hour: 10, minute: 0 },
        },
      },
    ];

    for (const tc of cases) {
      it(tc.name, () => {
        const res = parseQuickAdd(tc.input, {
          now: tc.now ?? baseNow,
          baseDay: tc.baseDay,
          timeZone: LA,
        });
        const actual: Record<string, unknown> = { title: res.title };
        const expected: Record<string, unknown> = { title: tc.expected.title };
        if (tc.expected.reminderWall !== undefined) {
          expected.reminderWall = tc.expected.reminderWall;
          actual.reminderWall = res.reminderAt === null ? null : wall(res.reminderAt);
        }
        if (tc.expected.recurrence !== undefined) {
          expected.recurrence = tc.expected.recurrence;
          actual.recurrence = res.recurrence;
        }
        if (tc.expected.priority !== undefined) {
          expected.priority = tc.expected.priority;
          actual.priority = res.priority;
        }
        if (tc.expected.durationMinutes !== undefined) {
          expected.durationMinutes = tc.expected.durationMinutes;
          actual.durationMinutes = res.durationMinutes;
        }
        expect(actual).toEqual(expected);
      });
    }
  });

  describe('bare hour and same-day weekday decisions', () => {
    it('bare hour picks next upcoming occurrence on the same day, or rolls to tomorrow', () => {
      // 8:00 AM -> "at 9" => today 9:00 AM
      expect(
        wall(
          parseQuickAdd('Call Bob at 9', { now: la(2026, 11, 6, 8, 0), timeZone: LA }).reminderAt,
        ),
      ).toEqual({
        year: 2026,
        month: 11,
        day: 6,
        hour: 9,
        minute: 0,
      });

      // 8:00 AM -> "at 3" => today 3:00 AM past, picks today 3:00 PM
      expect(
        wall(
          parseQuickAdd('Call Bob at 3', { now: la(2026, 11, 6, 8, 0), timeZone: LA }).reminderAt,
        ),
      ).toEqual({
        year: 2026,
        month: 11,
        day: 6,
        hour: 15,
        minute: 0,
      });

      // 2:00 AM -> "at 3" => today 3:00 AM is upcoming!
      expect(
        wall(
          parseQuickAdd('Call Bob at 3', { now: la(2026, 11, 6, 2, 0), timeZone: LA }).reminderAt,
        ),
      ).toEqual({
        year: 2026,
        month: 11,
        day: 6,
        hour: 3,
        minute: 0,
      });

      // 5:00 PM -> "at 3" => rolls to tomorrow 3:00 PM (1-7 => PM)
      expect(
        wall(
          parseQuickAdd('Call Bob at 3', { now: la(2026, 11, 6, 17, 0), timeZone: LA }).reminderAt,
        ),
      ).toEqual({
        year: 2026,
        month: 11,
        day: 7,
        hour: 15,
        minute: 0,
      });

      // 10:00 PM -> "at 9" => rolls to tomorrow 9:00 AM (8-11 => AM)
      expect(
        wall(
          parseQuickAdd('Call Bob at 9', { now: la(2026, 11, 6, 22, 0), timeZone: LA }).reminderAt,
        ),
      ).toEqual({
        year: 2026,
        month: 11,
        day: 7,
        hour: 9,
        minute: 0,
      });

      // "tomorrow at 3" => always 3:00 PM regardless of current hour
      expect(
        wall(
          parseQuickAdd('Call Bob tomorrow at 3', { now: la(2026, 11, 6, 2, 0), timeZone: LA })
            .reminderAt,
        ),
      ).toEqual({
        year: 2026,
        month: 11,
        day: 7,
        hour: 15,
        minute: 0,
      });
    });

    it('same-day weekday uses today if ahead, otherwise next week', () => {
      // Friday 8:00 AM, typing "Friday" (default 9:00 AM is ahead) => today Friday Nov 6
      expect(
        wall(
          parseQuickAdd('Report Friday', { now: la(2026, 11, 6, 8, 0), timeZone: LA }).reminderAt,
        ),
      ).toEqual({ year: 2026, month: 11, day: 6, hour: 9, minute: 0 });

      // Friday 10:00 AM, typing "Friday" (9:00 AM has passed) => next Friday Nov 13
      expect(
        wall(
          parseQuickAdd('Report Friday', { now: la(2026, 11, 6, 10, 0), timeZone: LA }).reminderAt,
        ),
      ).toEqual({ year: 2026, month: 11, day: 13, hour: 9, minute: 0 });

      // Friday 10:00 AM, typing "Friday 4pm" => today Friday Nov 6 4pm
      expect(
        wall(
          parseQuickAdd('Report Friday 4pm', { now: la(2026, 11, 6, 10, 0), timeZone: LA })
            .reminderAt,
        ),
      ).toEqual({ year: 2026, month: 11, day: 6, hour: 16, minute: 0 });
    });
  });

  describe('DST transitions (America/Los_Angeles)', () => {
    const dstCases: Array<{
      name: string;
      now: number;
      input: string;
      expectedWall: { year: number; month: number; day: number; hour: number; minute: number };
      expectedElapsedHours?: number;
    }> = [
      {
        // Spring forward: Sun Mar 8, 2026 2:00 AM PST -> 3:00 AM PDT
        name: 'tomorrow preserves 9:00 AM wall clock across Spring Forward',
        now: la(2026, 3, 7, 9, 0),
        input: 'Morning walk tomorrow at 9am',
        expectedWall: { year: 2026, month: 3, day: 8, hour: 9, minute: 0 },
      },
      {
        name: 'in 2 weeks preserves 9:00 AM wall clock across Spring Forward',
        now: la(2026, 3, 7, 9, 0),
        input: 'Dentist in 2 weeks',
        expectedWall: { year: 2026, month: 3, day: 21, hour: 9, minute: 0 },
      },
      {
        name: 'in 2 hours advances exact elapsed hours across Spring Forward (01:30 PST -> 04:30 PDT)',
        now: la(2026, 3, 8, 1, 30),
        input: 'Check oven in 2 hours',
        expectedWall: { year: 2026, month: 3, day: 8, hour: 4, minute: 30 },
        expectedElapsedHours: 2,
      },
      {
        // Fall back: Sun Nov 1, 2026 2:00 AM PDT -> 1:00 AM PST
        name: 'tomorrow preserves 9:00 AM wall clock across Fall Back',
        now: la(2026, 10, 31, 9, 0),
        input: 'Call mom tomorrow at 9am',
        expectedWall: { year: 2026, month: 11, day: 1, hour: 9, minute: 0 },
      },
      {
        name: 'in 2 weeks preserves 10:00 AM wall clock across Fall Back',
        now: la(2026, 10, 25, 10, 0),
        input: 'Review in 2 weeks',
        expectedWall: { year: 2026, month: 11, day: 8, hour: 10, minute: 0 },
      },
      {
        name: 'in 2 hours advances exact elapsed hours across Fall Back (01:30 PDT -> 02:30 PST)',
        now: la(2026, 11, 1, 1, 30),
        input: 'Shut off sprinklers in 2 hours',
        expectedWall: { year: 2026, month: 11, day: 1, hour: 2, minute: 30 },
        expectedElapsedHours: 2,
      },
    ];

    for (const tc of dstCases) {
      it(tc.name, () => {
        const res = parseQuickAdd(tc.input, { now: tc.now, timeZone: LA });
        expect({
          wall: wall(res.reminderAt),
          elapsedHours:
            tc.expectedElapsedHours !== undefined
              ? (res.reminderAt! - tc.now) / 3_600_000
              : undefined,
        }).toEqual({
          wall: tc.expectedWall,
          elapsedHours: tc.expectedElapsedHours,
        });
      });
    }
  });

  describe('features switch and dismissed phrases', () => {
    it('returns raw text unchanged when features.enabled is false', () => {
      const res = parseQuickAdd('Pay rent tomorrow !high for 15m daily', {
        now: baseNow,
        timeZone: LA,
        features: { enabled: false },
      });
      expect(res).toEqual({
        title: 'Pay rent tomorrow !high for 15m daily',
        reminderAt: null,
        recurrence: null,
        priority: null,
        durationMinutes: null,
        listHint: null,
        tags: [],
        matches: [],
      });
    });

    it('restores dismissed tokens into title while keeping remaining matches', () => {
      const res = parseQuickAdd('Pay rent tomorrow !high for 30m', {
        now: baseNow,
        timeZone: LA,
        dismissed: ['tomorrow'],
      });
      expect(res.title).toBe('Pay rent tomorrow');
      expect(res.reminderAt).toBeNull();
      expect(res.priority).toBe('high');
      expect(res.durationMinutes).toBe(30);
    });

    it("never converts dismissed 'for <duration>' phrases into relative date reminders", () => {
      const dismissedDuration = parseQuickAdd('Call Mom for 15m', {
        now: baseNow,
        timeZone: LA,
        dismissed: ['duration:for 15m'],
      });
      expect(dismissedDuration).toEqual({
        title: 'Call Mom for 15m',
        reminderAt: null,
        recurrence: null,
        priority: null,
        durationMinutes: null,
        listHint: null,
        tags: [],
        matches: [],
      });

      const dismissedAll = parseQuickAdd('2pm standup weekly for 15m !med', {
        now: baseNow,
        baseDay: '2026-11-16',
        timeZone: LA,
        dismissed: ['priority:!med', 'duration:for 15m', 'recurrence:weekly', 'date:2pm'],
      });
      expect(dismissedAll).toEqual({
        title: '2pm standup weekly for 15m !med',
        reminderAt: null,
        recurrence: null,
        priority: null,
        durationMinutes: null,
        listHint: null,
        tags: [],
        matches: [],
      });

      // Relative "in 15m" and "for tomorrow" still parse reminders as expected.
      const inRes = parseQuickAdd('Call Mom in 15m', { now: baseNow, timeZone: LA });
      expect(inRes.reminderAt).toBe(baseNow + 15 * 60_000);
      const forTomorrow = parseQuickAdd('Call Mom for tomorrow', { now: baseNow, timeZone: LA });
      expect(wall(forTomorrow.reminderAt)).toEqual({
        year: 2026,
        month: 11,
        day: 7,
        hour: 9,
        minute: 0,
      });

      // Explicit relative day/week offsets and ISO dates are never snapped onto the "every <Weekday>" day,
      // and trailing masked recurrence spaces are excluded from date match spans.
      const inThreeWeeks = parseQuickAdd('Task in 3 weeks every Monday', {
        now: Date.parse('2026-10-20T10:00:00Z'),
        timeZone: 'UTC',
      });
      expect(inThreeWeeks.reminderAt).toBe(Date.parse('2026-11-10T10:00:00Z'));
      expect(inThreeWeeks.recurrence).toBe('weekly');

      const inOneDay = parseQuickAdd('Task in 1 day every Monday', {
        now: Date.parse('2026-11-06T10:00:00Z'),
        timeZone: 'UTC',
      });
      expect(inOneDay.reminderAt).toBe(Date.parse('2026-11-07T10:00:00Z'));
      expect(inOneDay.recurrence).toBe('weekly');

      const isoDate = parseQuickAdd('Task 2026-11-21 every Monday', {
        now: Date.parse('2026-11-20T10:00:00Z'),
        timeZone: 'UTC',
      });
      expect(isoDate.reminderAt).toBe(Date.parse('2026-11-21T09:00:00Z'));
      expect(isoDate.recurrence).toBe('weekly');

      const monthDay = parseQuickAdd('Task Nov 25 every Monday', {
        now: Date.parse('2026-11-20T10:00:00Z'),
        timeZone: 'UTC',
      });
      expect(monthDay.reminderAt).toBe(Date.parse('2026-11-25T09:00:00Z'));
      expect(monthDay.matches).toEqual([
        { kind: 'date', text: 'Nov 25', start: 5, end: 11 },
        { kind: 'recurrence', text: 'every Monday', start: 12, end: 24 },
      ]);
    });
  });

  describe('natural priority words & placeholder helpers (#267)', () => {
    it('exports Smart Quick Add and default task input placeholders', () => {
      expect(TASK_INPUT_PLACEHOLDER_DEFAULT).toBe('What needs to be done?');
      expect(TASK_INPUT_PLACEHOLDER_SMART_ADD).toBe(
        'What needs to be done? (e.g. tomorrow 3pm high priority)',
      );
      expect(getTaskInputPlaceholder(true)).toBe(TASK_INPUT_PLACEHOLDER_SMART_ADD);
      expect(getTaskInputPlaceholder(false)).toBe(TASK_INPUT_PLACEHOLDER_DEFAULT);
    });

    const naturalPriorityCases: Array<{
      name: string;
      input: string;
      expectedTitle: string;
      expectedPriority: 'high' | 'medium' | 'low' | null;
    }> = [
      {
        name: 'high priority phrase',
        input: 'Pay rent high priority',
        expectedTitle: 'Pay rent',
        expectedPriority: 'high',
      },
      {
        name: 'medium priority phrase',
        input: 'Clean kitchen medium priority',
        expectedTitle: 'Clean kitchen',
        expectedPriority: 'medium',
      },
      {
        name: 'med priority phrase',
        input: 'Sort mail med priority',
        expectedTitle: 'Sort mail',
        expectedPriority: 'medium',
      },
      {
        name: 'low priority phrase',
        input: 'Water fern low priority',
        expectedTitle: 'Water fern',
        expectedPriority: 'low',
      },
      {
        name: 'urgent priority phrase',
        input: 'Patch server urgent priority',
        expectedTitle: 'Patch server',
        expectedPriority: 'high',
      },
      {
        name: 'priority: high syntax',
        input: 'Call bank priority: high',
        expectedTitle: 'Call bank',
        expectedPriority: 'high',
      },
      {
        name: 'priority med syntax',
        input: 'File receipts priority med',
        expectedTitle: 'File receipts',
        expectedPriority: 'medium',
      },
      {
        name: 'priority = low syntax',
        input: 'Tidy desk priority = low',
        expectedTitle: 'Tidy desk',
        expectedPriority: 'low',
      },
      {
        name: '!1 shorthand',
        input: 'Ship hotfix !1',
        expectedTitle: 'Ship hotfix',
        expectedPriority: 'high',
      },
      {
        name: '!2 shorthand',
        input: 'Review logs !2',
        expectedTitle: 'Review logs',
        expectedPriority: 'medium',
      },
      {
        name: '!3 shorthand',
        input: 'Archive notes !3',
        expectedTitle: 'Archive notes',
        expectedPriority: 'low',
      },
      {
        name: 'bare word high',
        input: 'Submit taxes high',
        expectedTitle: 'Submit taxes',
        expectedPriority: 'high',
      },
      {
        name: 'bare word medium',
        input: 'Buy groceries medium',
        expectedTitle: 'Buy groceries',
        expectedPriority: 'medium',
      },
      {
        name: 'bare word low',
        input: 'Organize photos low',
        expectedTitle: 'Organize photos',
        expectedPriority: 'low',
      },
      {
        name: 'bare word urgent',
        input: 'Reset password urgent',
        expectedTitle: 'Reset password',
        expectedPriority: 'high',
      },
      {
        name: 'bare med is ignored',
        input: 'Pick up med prescription',
        expectedTitle: 'Pick up med prescription',
        expectedPriority: null,
      },
      {
        name: 'space after bang is ignored',
        input: 'Check ! high latency',
        expectedTitle: 'Check ! high latency',
        expectedPriority: null,
      },
      {
        name: '!p1 is ignored',
        input: 'Review !p1 spec',
        expectedTitle: 'Review !p1 spec',
        expectedPriority: null,
      },
      {
        name: '#high tag is ignored as priority',
        input: 'Tag #high issue',
        expectedTitle: 'Tag issue',
        expectedPriority: null,
      },
      {
        name: '!4 out of range is ignored',
        input: 'Check !4 item',
        expectedTitle: 'Check !4 item',
        expectedPriority: null,
      },
      {
        name: 'highway substring is ignored',
        input: 'Drive on highway 101',
        expectedTitle: 'Drive on highway 101',
        expectedPriority: null,
      },
      {
        name: 'highlight substring is ignored',
        input: 'Add highlight reel',
        expectedTitle: 'Add highlight reel',
        expectedPriority: null,
      },
      {
        name: 'lower substring is ignored',
        input: 'Fix lower cabinet',
        expectedTitle: 'Fix lower cabinet',
        expectedPriority: null,
      },
      {
        name: 'quoted priority stays literal',
        input: 'Write "high priority" doc',
        expectedTitle: 'Write "high priority" doc',
        expectedPriority: null,
      },
    ];

    for (const tc of naturalPriorityCases) {
      it(tc.name, () => {
        const res = parseQuickAdd(tc.input, { now: baseNow, timeZone: LA });
        expect(res.title).toBe(tc.expectedTitle);
        expect(res.priority).toBe(tc.expectedPriority);
      });
    }

    it('combines natural priority with date, recurrence, and duration', () => {
      const res = parseQuickAdd('Pay rent tomorrow 3pm weekly for 20m high priority', {
        now: baseNow,
        timeZone: LA,
      });
      expect(res.title).toBe('Pay rent');
      expect(res.priority).toBe('high');
      expect(res.recurrence).toBe('weekly');
      expect(res.durationMinutes).toBe(20);
      expect(wall(res.reminderAt)).toEqual({
        year: 2026,
        month: 11,
        day: 7,
        hour: 15,
        minute: 0,
      });
    });

    it("does not re-match bare high when 'high priority' chip was dismissed", () => {
      const res = parseQuickAdd('Pay rent high priority', {
        now: baseNow,
        timeZone: LA,
        dismissed: ['priority:high priority'],
      });
      expect(res.priority).toBeNull();
      expect(res.title).toBe('Pay rent high priority');
    });
  });

  describe('day-of-month recurrence and #list/#tag hints (#516)', () => {
    it('parses the full #516 example phrase accurately', () => {
      const res = parseQuickAdd('Pay electricity bill every 15th at 9am #finance !high', {
        now: baseNow,
        timeZone: LA,
      });
      expect(res.title).toBe('Pay electricity bill');
      expect(res.recurrence).toBe('monthly');
      expect(res.priority).toBe('high');
      expect(res.listHint).toBe('finance');
      expect(res.tags).toEqual(['finance']);
      expect(wall(res.reminderAt)).toEqual({
        year: 2026,
        month: 11,
        day: 15,
        hour: 9,
        minute: 0,
      });
      expect(res.matches.map((m) => m.kind)).toEqual(['recurrence', 'date', 'list', 'priority']);
    });

    it('handles day-of-month recurrence variants and rolls past days to next month', () => {
      const pastDay = parseQuickAdd('Pay rent every 1st', {
        now: baseNow, // Nov 6, 2026
        timeZone: LA,
      });
      expect(pastDay.title).toBe('Pay rent');
      expect(pastDay.recurrence).toBe('monthly');
      expect(wall(pastDay.reminderAt)).toEqual({
        year: 2026,
        month: 12,
        day: 1,
        hour: 9,
        minute: 0,
      });

      const onThe = parseQuickAdd('Audit budget on the 15th of every month', {
        now: baseNow,
        timeZone: LA,
      });
      expect(onThe.title).toBe('Audit budget');
      expect(onThe.recurrence).toBe('monthly');
      expect(wall(onThe.reminderAt)).toEqual({
        year: 2026,
        month: 11,
        day: 15,
        hour: 9,
        minute: 0,
      });

      const monthlyOn = parseQuickAdd('Back up server monthly on the 22nd', {
        now: baseNow,
        timeZone: LA,
      });
      expect(monthlyOn.title).toBe('Back up server');
      expect(monthlyOn.recurrence).toBe('monthly');
      expect(wall(monthlyOn.reminderAt)).toEqual({
        year: 2026,
        month: 11,
        day: 22,
        hour: 9,
        minute: 0,
      });

      // Clamp 31st to Feb 28 in non-leap year 2027
      const febClamp = parseQuickAdd('Close books every 31st', {
        now: la(2027, 2, 1, 10, 0),
        timeZone: LA,
      });
      expect(febClamp.recurrence).toBe('monthly');
      expect(wall(febClamp.reminderAt)).toEqual({
        year: 2027,
        month: 2,
        day: 28,
        hour: 9,
        minute: 0,
      });
    });

    it('extracts multiple #list/#tag hints and supports individual chip dismissal', () => {
      const res = parseQuickAdd('Buy groceries #errands #weekend-trip !low', {
        now: baseNow,
        timeZone: LA,
      });
      expect(res.title).toBe('Buy groceries');
      expect(res.listHint).toBe('errands');
      expect(res.tags).toEqual(['errands', 'weekend-trip']);
      expect(res.priority).toBe('low');

      const dismissedOne = parseQuickAdd('Buy groceries #errands #weekend-trip !low', {
        now: baseNow,
        timeZone: LA,
        dismissed: ['list:#errands'],
      });
      expect(dismissedOne.title).toBe('Buy groceries #errands');
      expect(dismissedOne.listHint).toBe('weekend-trip');
      expect(dismissedOne.tags).toEqual(['weekend-trip']);
    });

    it('respects features.list=false and avoids false positives on plain titles', () => {
      const listDisabled = parseQuickAdd('Call bank #finance', {
        now: baseNow,
        timeZone: LA,
        features: { list: false },
      });
      expect(listDisabled.listHint).toBeNull();
      expect(listDisabled.tags).toEqual([]);
      expect(listDisabled.title).toBe('Call bank #finance');

      for (const plain of [
        'Buy milk and bread',
        'Fix issue #516 in repo',
        'Read C# handbook',
        'Keep "#finance" literal',
        'Check https://example.com#section',
      ]) {
        const res = parseQuickAdd(plain, { now: baseNow, timeZone: LA });
        expect(res.listHint).toBeNull();
        expect(res.tags).toEqual([]);
        expect(res.recurrence).toBeNull();
        expect(res.priority).toBeNull();
        expect(res.reminderAt).toBeNull();
        expect(res.title).toBe(plain);
      }
    });

    it('resolveQuickAddTargetListId matches exact, case-insensitive, normalized, and ignores archived lists', () => {
      const lists = [
        { id: 'l-fin', name: 'Finance' },
        { id: 'l-trip', name: 'Weekend Trip' },
        { id: 'l-arch', name: 'Bills', archivedAt: 123456 },
        { id: 'l-arch2', name: 'Taxes', archived_at: 123456 },
      ];
      expect(resolveQuickAddTargetListId('Finance', lists)).toBe('l-fin');
      expect(resolveQuickAddTargetListId('finance', lists)).toBe('l-fin');
      expect(resolveQuickAddTargetListId('weekend-trip', lists)).toBe('l-trip');
      expect(resolveQuickAddTargetListId('weekend_trip', lists)).toBe('l-trip');
      expect(resolveQuickAddTargetListId('bills', lists)).toBeNull();
      expect(resolveQuickAddTargetListId('taxes', lists)).toBeNull();
      expect(resolveQuickAddTargetListId('unknown', lists)).toBeNull();
      expect(resolveQuickAddTargetListId(null, lists)).toBeNull();
      expect(resolveQuickAddTargetListId('finance', [])).toBeNull();
    });
  });
});
