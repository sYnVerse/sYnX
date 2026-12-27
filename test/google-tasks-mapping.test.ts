import { describe, expect, it } from 'vitest';
import {
  applyGoogleDueDateToReminder,
  buildGoogleTaskNotesMetadata,
  computeGoogleSyncRetryDelayMs,
  extractGoogleTaskUserNotes,
  formatDueRfc3339,
  formatGoogleListTitle,
  formatReminderDateInZone,
  mergeGoogleTaskNotes,
  parseGoogleDueDate,
  resolveGoogleTaskConflict,
  stripGoogleListPrefix,
} from '@synx/shared';
import { fromWallClock, toWallClock } from '@synx/shared/time-zone';

describe('Google Tasks field mapping', () => {
  it('formats and strips the sYnX list prefix', () => {
    expect(formatGoogleListTitle('Work')).toBe('sYnX · Work');
    expect(formatGoogleListTitle('sYnX · Work')).toBe('sYnX · Work');
    expect(formatGoogleListTitle('   ')).toBe('sYnX · Untitled');
    expect(stripGoogleListPrefix('sYnX · Groceries')).toBe('Groceries');
    expect(stripGoogleListPrefix('Personal')).toBe('Personal');
  });

  it("formats and parses RFC3339 date-only due fields in the user's home time zone", () => {
    // 2026-07-04 22:30 America/Los_Angeles is already 2026-07-05 UTC
    const laInstant = fromWallClock(
      { year: 2026, month: 7, day: 4, hour: 22, minute: 30, second: 0, millisecond: 0 },
      'America/Los_Angeles',
    );
    expect(formatReminderDateInZone({ epochMs: laInstant, timeZone: 'America/Los_Angeles' })).toBe(
      '2026-07-04',
    );
    expect(formatDueRfc3339('2026-07-04')).toBe('2026-07-04T00:00:00.000Z');
    expect(parseGoogleDueDate('2026-07-04T00:00:00.000Z')).toBe('2026-07-04');
    expect(parseGoogleDueDate(null)).toBeNull();
  });

  it('preserves existing local clock time when Google changes the due date', () => {
    const existing = fromWallClock(
      { year: 2026, month: 7, day: 4, hour: 8, minute: 15, second: 0, millisecond: 0 },
      'America/Los_Angeles',
    );
    const updated = applyGoogleDueDateToReminder({
      newDateStr: '2026-07-10',
      existingReminderAt: existing,
      timeZone: 'America/Los_Angeles',
    });
    expect(updated).not.toBeNull();
    const wall = toWallClock(updated!, 'America/Los_Angeles');
    expect(wall.year).toBe(2026);
    expect(wall.month).toBe(7);
    expect(wall.day).toBe(10);
    expect(wall.hour).toBe(8);
    expect(wall.minute).toBe(15);

    // Defaults to 9:00 AM when task had no reminder yet
    const brandNew = applyGoogleDueDateToReminder({
      newDateStr: '2026-07-12',
      existingReminderAt: null,
      timeZone: 'America/Los_Angeles',
    });
    const newWall = toWallClock(brandNew!, 'America/Los_Angeles');
    expect(newWall.hour).toBe(9);
    expect(newWall.minute).toBe(0);

    // Clearing due date clears reminder
    expect(
      applyGoogleDueDateToReminder({
        newDateStr: null,
        existingReminderAt: existing,
        timeZone: 'America/Los_Angeles',
      }),
    ).toBeNull();
  });

  it('builds and merges metadata line in notes without erasing user notes', () => {
    const reminderAt = fromWallClock(
      { year: 2026, month: 7, day: 4, hour: 8, minute: 0, second: 0, millisecond: 0 },
      'America/Los_Angeles',
    );
    const meta = buildGoogleTaskNotesMetadata({
      reminderAt,
      durationMinutes: 30,
      priority: 'high',
      recurrence: 'daily',
      timeZone: 'America/Los_Angeles',
    });
    expect(meta).toContain('⏰');
    expect(meta).toContain('8:00 AM');
    expect(meta).toContain('30m');
    expect(meta).toContain('High');
    expect(meta.toLowerCase()).toContain('daily');

    const merged = mergeGoogleTaskNotes({
      existingNotes: '⏰ 7:00 AM · Low\nBring receipt\nAsk Alex',
      metaLine: meta,
    });
    expect(merged).toBe(`${meta}\nBring receipt\nAsk Alex`);
    expect(extractGoogleTaskUserNotes(merged)).toBe('Bring receipt\nAsk Alex');

    const emptyMeta = mergeGoogleTaskNotes({
      existingNotes: `${meta}\nKeep this note`,
      metaLine: '',
    });
    expect(emptyMeta).toBe('Keep this note');
  });

  it('resolves per-field conflicts with check-off winning over edits', () => {
    // Google checked off while sYnX edited text -> both apply (completed + new text pushed back)
    const res1 = resolveGoogleTaskConflict({
      base: { text: 'Draft', dueDate: '2026-07-01', completed: false, parentId: null },
      local: {
        text: 'Draft v2',
        dueDate: '2026-07-01',
        completed: false,
        parentId: null,
        updatedAt: 200,
      },
      remote: {
        text: 'Draft',
        dueDate: '2026-07-01',
        completed: true,
        parentId: null,
        updatedAt: 150,
      },
    });
    expect(res1.resolved.text).toBe('Draft v2');
    expect(res1.resolved.completed).toBe(true);
    expect(res1.applyToSynx.completed).toBe(true);
    expect(res1.googleCheckedOff).toBe(true);
    expect(res1.pushToGoogle).toBe(true);

    // Both sides changed text -> newer timestamp wins
    const res2 = resolveGoogleTaskConflict({
      base: { text: 'Original', dueDate: null, completed: false, parentId: null },
      local: {
        text: 'Local edit',
        dueDate: null,
        completed: false,
        parentId: null,
        updatedAt: 100,
      },
      remote: {
        text: 'Google edit',
        dueDate: null,
        completed: false,
        parentId: null,
        updatedAt: 250,
      },
    });
    expect(res2.resolved.text).toBe('Google edit');
    expect(res2.applyToSynx.text).toBe('Google edit');
    expect(res2.pushToGoogle).toBe(false);

    // Concurrent completion divergence -> check-off wins even if uncheck is newer
    const res3 = resolveGoogleTaskConflict({
      base: { text: 'Task', dueDate: null, completed: false, parentId: null },
      local: { text: 'Task', dueDate: null, completed: true, parentId: null, updatedAt: 100 },
      remote: { text: 'Task', dueDate: null, completed: false, parentId: null, updatedAt: 999 },
    });
    expect(res3.resolved.completed).toBe(true);
    expect(res3.applyToSynx.completed).toBeUndefined();
    expect(res3.pushToGoogle).toBe(true);
  });

  it('computes bounded exponential retry backoff', () => {
    expect(computeGoogleSyncRetryDelayMs(0)).toBe(30_000);
    expect(computeGoogleSyncRetryDelayMs(1)).toBe(60_000);
    expect(computeGoogleSyncRetryDelayMs(20)).toBe(60 * 60 * 1000);
  });
});
