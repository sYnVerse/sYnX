import { describe, expect, it } from 'vitest';
import {
  QUICK_REMINDER_HOURS,
  combineDateAndTime,
  defaultPickerValue,
  formatReminderPillLabel,
  formatReminderPreview,
  initialReminderSelection,
  nextFullHour,
  nextOccurrenceForHour,
  prefers24HourClock,
  resolveReminderAt,
  resolveUse24HourClock,
} from '../shared/reminder-time';
import { formatReminderTime, formatWidgetReminderLabel } from '../shared/mobile-ux';

const MIN = 60 * 1000;
// Local-time fixtures so the tests hold in any time zone.
const now = new Date(2026, 9, 26, 14, 10).getTime(); // Mon, Oct 26 2:10 PM
const calendarDay9am = new Date(2026, 10, 8, 9, 0).getTime(); // Sun, Nov 8 9:00 AM

describe('resolveReminderAt', () => {
  it('counts quick pills from now when creating, even from a Calendar day', () => {
    expect(
      resolveReminderAt({ selection: { kind: 'offset', minutes: 15 }, isEditing: false, now }),
    ).toBe(now + 15 * MIN);
    // The Calendar screen's 9 AM default is replaced, not added to.
    expect(
      resolveReminderAt({
        selection: { kind: 'offset', minutes: 15 },
        isEditing: false,
        existingReminderAt: calendarDay9am,
        now,
      }),
    ).toBe(now + 15 * MIN);
  });

  it('pushes the existing reminder back when editing, and handles none and specific times', () => {
    const existing = new Date(2026, 9, 27, 8, 0).getTime();
    expect(
      resolveReminderAt({
        selection: { kind: 'offset', minutes: 30 },
        isEditing: true,
        existingReminderAt: existing,
        now,
      }),
    ).toBe(existing + 30 * MIN);
    expect(
      resolveReminderAt({ selection: { kind: 'offset', minutes: 5 }, isEditing: true, now }),
    ).toBe(now + 5 * MIN);
    expect(resolveReminderAt({ selection: { kind: 'none' }, isEditing: true, now })).toBeNull();
    expect(
      resolveReminderAt({ selection: { kind: 'none' }, isEditing: false, now }),
    ).toBeUndefined();
    expect(
      resolveReminderAt({
        selection: initialReminderSelection(calendarDay9am),
        isEditing: false,
        now,
      }),
    ).toBe(calendarDay9am);
  });
});

describe('date & time picker helpers', () => {
  it("opens on the current reminder if it's ahead, else the next full hour", () => {
    expect(nextFullHour(now)).toBe(new Date(2026, 9, 26, 15, 0).getTime());
    expect(defaultPickerValue(calendarDay9am, now)).toBe(calendarDay9am);
    expect(defaultPickerValue(now - MIN, now)).toBe(nextFullHour(now));
    expect(defaultPickerValue(undefined, now)).toBe(nextFullHour(now));
  });

  it('combines the picked day and time and labels it compactly', () => {
    const picked = combineDateAndTime(
      new Date(2026, 10, 8, 14, 10, 33),
      new Date(2026, 9, 26, 8, 0, 45),
    );
    expect(picked).toBe(new Date(2026, 10, 8, 8, 0, 0).getTime());
    expect(formatReminderPillLabel(picked, 'en-US')).toBe('Sun, Nov 8 · 8:00 AM');
  });

  it('distinguishes reminders at the same time on different days (#111)', () => {
    const day1 = new Date(2026, 10, 8, 9, 0, 0).getTime();
    const day2 = new Date(2026, 10, 9, 9, 0, 0).getTime();
    expect(formatReminderPillLabel(day1, 'en-US')).toBe('Sun, Nov 8 · 9:00 AM');
    expect(formatReminderPillLabel(day2, 'en-US')).toBe('Mon, Nov 9 · 9:00 AM');
    expect(formatReminderPillLabel(day1, 'en-US')).not.toBe(formatReminderPillLabel(day2, 'en-US'));
  });

  it('previews the reminder with today/tomorrow, a near-term hint, and a past warning', () => {
    const at = (d: number, h: number, m: number) => new Date(2026, 9, d, h, m).getTime();
    expect(formatReminderPreview(undefined, now)).toBeNull();
    expect(formatReminderPreview(now + 15 * MIN, now, 'en-US')).toEqual({
      text: '🔔 Reminds you today at 2:25 PM (in 15 min)',
      isPast: false,
    });
    expect(formatReminderPreview(at(26, 16, 10), now, 'en-US')?.text).toBe(
      '🔔 Reminds you today at 4:10 PM (in 2 hr)',
    );
    expect(formatReminderPreview(at(27, 9, 0), now, 'en-US')?.text).toBe(
      '🔔 Reminds you tomorrow at 9:00 AM',
    );
    expect(formatReminderPreview(new Date(2026, 10, 8, 8, 0).getTime(), now, 'en-US')?.text).toBe(
      '🔔 Reminds you Sun, Nov 8 at 8:00 AM',
    );
    expect(formatReminderPreview(at(26, 9, 0), now, 'en-US')).toEqual({
      text: '⚠️ Reminder time has passed: today at 9:00 AM',
      isPast: true,
    });
  });

  it('formats times in 12h or 24h mode including midnight as 00:00', () => {
    const midnight = new Date(2026, 9, 27, 0, 0).getTime();
    const afternoon = new Date(2026, 9, 26, 17, 5).getTime();
    const morning = new Date(2026, 9, 27, 9, 0).getTime();

    expect(formatReminderTime(midnight, 'en-US', true)).toBe('00:00');
    expect(formatReminderTime(midnight, 'en-US', false)).toBe('12:00 AM');
    expect(formatReminderTime(afternoon, 'en-US', true)).toBe('17:05');
    expect(formatReminderTime(afternoon, 'en-US', false)).toBe('5:05 PM');
    expect(formatReminderTime(morning, 'en-US', true)).toBe('09:00');
    expect(formatReminderTime(morning, 'en-US', false)).toBe('9:00 AM');
    // Omitting use24Hour keeps the locale default.
    expect(formatReminderTime(afternoon, 'en-US')).toBe('5:05 PM');

    expect(formatWidgetReminderLabel(afternoon, now, 'en-US', true)).toBe('Today, 17:05');
    expect(formatWidgetReminderLabel(afternoon, now, 'en-US', false)).toBe('Today, 5:05 PM');
    expect(formatReminderPillLabel(morning, 'en-US', true)).toBe('Tue, Oct 27 · 09:00');
    expect(formatReminderPillLabel(morning, 'en-US', false)).toBe('Tue, Oct 27 · 9:00 AM');
    expect(formatReminderPreview(now + 15 * MIN, now, 'en-US', true)).toEqual({
      text: '🔔 Reminds you today at 14:25 (in 15 min)',
      isPast: false,
    });
    expect(formatReminderPreview(now + 15 * MIN, now, 'en-US', false)).toEqual({
      text: '🔔 Reminds you today at 2:25 PM (in 15 min)',
      isPast: false,
    });
  });

  it('resolves use24Hour clock preference for explicit and auto modes', () => {
    expect(resolveUse24HourClock('24h', 'en-US')).toBe(true);
    expect(resolveUse24HourClock('24h', 'en-US', false)).toBe(true);
    expect(resolveUse24HourClock('12h', 'de-DE')).toBe(false);
    expect(resolveUse24HourClock('12h', 'de-DE', true)).toBe(false);
    expect(resolveUse24HourClock('auto', 'en-US', true)).toBe(true);
    expect(resolveUse24HourClock('auto', 'de-DE', false)).toBe(false);
    expect(resolveUse24HourClock('auto', 'en-US', null)).toBe(prefers24HourClock('en-US'));
    expect(resolveUse24HourClock('auto', 'en-US')).toBe(prefers24HourClock('en-US'));
    expect(resolveUse24HourClock('auto', 'de-DE')).toBe(prefers24HourClock('de-DE'));
  });

  it('computes nextOccurrenceForHour with today/tomorrow rollover and zeroed sub-hours', () => {
    expect(QUICK_REMINDER_HOURS).toEqual([9, 12, 17, 20]);

    // now is Mon, Oct 26, 2026 14:10 local time
    expect(nextOccurrenceForHour(9, now)).toBe(new Date(2026, 9, 27, 9, 0, 0, 0).getTime());
    expect(nextOccurrenceForHour(12, now)).toBe(new Date(2026, 9, 27, 12, 0, 0, 0).getTime());
    expect(nextOccurrenceForHour(17, now)).toBe(new Date(2026, 9, 26, 17, 0, 0, 0).getTime());
    expect(nextOccurrenceForHour(20, now)).toBe(new Date(2026, 9, 26, 20, 0, 0, 0).getTime());

    // Exact boundary rolls over to tomorrow (strictly greater than now).
    const exact17 = new Date(2026, 9, 26, 17, 0, 0, 0).getTime();
    expect(nextOccurrenceForHour(17, exact17)).toBe(new Date(2026, 9, 27, 17, 0, 0, 0).getTime());

    // Midnight rollover across month end uses local calendar day arithmetic.
    const lateMonth = new Date(2026, 9, 31, 22, 30, 15, 500).getTime();
    expect(nextOccurrenceForHour(9, lateMonth)).toBe(new Date(2026, 10, 1, 9, 0, 0, 0).getTime());
  });
});
