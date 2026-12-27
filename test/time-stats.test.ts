import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RouterContextProvider } from 'react-router';
import { env as workerEnv } from 'cloudflare:test';
import { handleApiRequest } from '../backend/api/router';
import { cloudflareContext } from '../backend/services/context.server';
import * as authContext from '../backend/services/auth-context.server';
import {
  computeTimeStats,
  getEstimateCalibrationSuggestion,
  isForgottenTimer,
  type TimeStatsResponse,
} from '../shared/time-stats';
import { fromWallClock } from '../shared/time-zone';

function createProvider(): RouterContextProvider {
  const provider = new RouterContextProvider();
  provider.set(cloudflareContext, {
    env: { DB: workerEnv.DB } as unknown as Env,
    ctx: { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext,
  });
  return provider;
}

describe('Time Tracking & Focus Insights (#393)', () => {
  const userId = 'user-stats-1';
  const otherUserId = 'user-stats-2';

  beforeEach(async () => {
    vi.restoreAllMocks();
    await workerEnv.DB.exec('DELETE FROM task_completions');
    await workerEnv.DB.exec('DELETE FROM todos');
    await workerEnv.DB.exec('DELETE FROM lists');
  });

  afterEach(async () => {
    await workerEnv.DB.exec('DELETE FROM task_completions');
    await workerEnv.DB.exec('DELETE FROM todos');
    await workerEnv.DB.exec('DELETE FROM lists');
  });

  describe('GET /api/v1/stats/time', () => {
    it('returns 401 when unauthenticated', async () => {
      vi.spyOn(authContext, 'getRequestApiAuth').mockResolvedValue(null);
      const res = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/stats/time'),
        createProvider(),
      );
      expect(res?.status).toBe(401);
    });

    it('returns 400 for invalid range parameter', async () => {
      vi.spyOn(authContext, 'getRequestApiAuth').mockResolvedValue({
        userId,
        email: 'u@example.com',
        token: 'test-token',
      });
      const res = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/stats/time?range=14d'),
        createProvider(),
      );
      expect(res?.status).toBe(400);
    });

    it('enforces listId access check (404 missing, 403 private)', async () => {
      vi.spyOn(authContext, 'getRequestApiAuth').mockResolvedValue({
        userId,
        email: 'u@example.com',
        token: 'test-token',
      });

      const missingRes = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/stats/time?listId=nonexistent'),
        createProvider(),
      );
      expect(missingRes?.status).toBe(404);

      await workerEnv.DB.prepare(
        'INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)',
      )
        .bind('private-other', 'Secret', otherUserId, Date.now(), 'private')
        .run();

      const forbiddenRes = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/stats/time?listId=private-other'),
        createProvider(),
      );
      expect(forbiddenRes?.status).toBe(403);
    });

    it('scopes by COALESCE(started_by, user_id), excludes voided_at, and aggregates stats', async () => {
      vi.spyOn(authContext, 'getRequestApiAuth').mockResolvedValue({
        userId,
        email: 'u@example.com',
        token: 'test-token',
      });

      const now = Date.now();
      await workerEnv.DB.prepare(
        'INSERT INTO lists (id, name, owner_id, created_at, share_mode) VALUES (?, ?, ?, ?, ?)',
      )
        .bind('list-work', 'Work', userId, now, 'private')
        .run();

      // 1. Owned by userId, timed 1800s (30m) vs 30m estimate -> on target
      await workerEnv.DB.prepare(
        `INSERT INTO task_completions
         (id, todo_id, list_id, user_id, started_by, task_text, completed_at, duration_seconds, estimated_minutes, source, op_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          'c1',
          't1',
          'list-work',
          userId,
          null,
          'Write spec',
          now - 1000,
          1800,
          30,
          'web',
          'op-1',
        )
        .run();

      // 2. Completed by otherUserId, but started_by = userId -> attributed to userId
      await workerEnv.DB.prepare(
        `INSERT INTO task_completions
         (id, todo_id, list_id, user_id, started_by, task_text, completed_at, duration_seconds, estimated_minutes, source, op_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          'c2',
          't2',
          'deleted-list',
          otherUserId,
          userId,
          'Shared timer',
          now - 2000,
          900,
          10,
          'app',
          'op-2',
        )
        .run();

      // 3. Completed by userId, but started_by = otherUserId -> NOT attributed to userId
      await workerEnv.DB.prepare(
        `INSERT INTO task_completions
         (id, todo_id, list_id, user_id, started_by, task_text, completed_at, duration_seconds, estimated_minutes, source, op_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          'c3',
          't3',
          'list-work',
          userId,
          otherUserId,
          'Other starter',
          now - 3000,
          1200,
          null,
          'web',
          'op-3',
        )
        .run();

      // 4. Voided completion -> excluded
      await workerEnv.DB.prepare(
        `INSERT INTO task_completions
         (id, todo_id, list_id, user_id, started_by, task_text, completed_at, duration_seconds, estimated_minutes, voided_at, source, op_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          'c4',
          't4',
          'list-work',
          userId,
          null,
          'Voided task',
          now - 4000,
          3600,
          null,
          now,
          'web',
          'op-4',
        )
        .run();

      const res = await handleApiRequest(
        new Request('https://synx.christran.io/api/v1/stats/time?range=7d&tz=UTC'),
        createProvider(),
      );
      expect(res?.status).toBe(200);
      const body = (await res!.json()) as TimeStatsResponse & { success: boolean };
      expect(body.success).toBe(true);
      expect(body.summary.totalSeconds).toBe(2700);
      expect(body.summary.timedCount).toBe(2);
      expect(body.summary.longestSessionSeconds).toBe(1800);
      expect(body.byList).toEqual([
        {
          listId: 'list-work',
          listName: 'Work',
          totalSeconds: 1800,
          timedCount: 1,
          sharePercent: 66.7,
        },
        {
          listId: 'deleted-list',
          listName: 'Deleted list',
          listDeleted: true,
          totalSeconds: 900,
          timedCount: 1,
          sharePercent: 33.3,
        },
      ]);
      expect(body.estimateAccuracy.comparedCount).toBe(2);
      expect(body.estimateAccuracy.onTargetCount).toBe(1);
      expect(body.estimateAccuracy.overCount).toBe(1);
    });
  });

  describe('computeTimeStats', () => {
    it('buckets by timezone, computes streak, period delta, estimate accuracy, and top 5 tasks', () => {
      const tz = 'America/Los_Angeles';
      const nowMs = fromWallClock(
        { year: 2026, month: 6, day: 15, hour: 15, minute: 0, second: 0, millisecond: 0 },
        tz,
      );
      const day0 = fromWallClock(
        { year: 2026, month: 6, day: 15, hour: 10, minute: 0, second: 0, millisecond: 0 },
        tz,
      );
      const day1 = fromWallClock(
        { year: 2026, month: 6, day: 14, hour: 10, minute: 0, second: 0, millisecond: 0 },
        tz,
      );
      const prevPeriodDay = fromWallClock(
        { year: 2026, month: 6, day: 5, hour: 10, minute: 0, second: 0, millisecond: 0 },
        tz,
      );

      const rows = [
        {
          todoId: 't1',
          taskText: 'Deep Work',
          listId: 'l1',
          listName: 'Work',
          completedAt: day0,
          durationSeconds: 3600,
          estimatedMinutes: 60,
        },
        {
          todoId: 't2',
          taskText: 'Quick Fix',
          listId: 'l1',
          listName: 'Work',
          completedAt: day1,
          durationSeconds: 600,
          estimatedMinutes: 20,
        },
        {
          todoId: 't3',
          taskText: 'Long Call',
          listId: 'l2',
          listName: 'Calls',
          completedAt: day0,
          durationSeconds: 2400,
          estimatedMinutes: 30,
        },
        {
          todoId: 't4',
          taskText: 'Task 4',
          listId: 'l1',
          listName: 'Work',
          completedAt: day0,
          durationSeconds: 300,
          estimatedMinutes: null,
        },
        {
          todoId: 't5',
          taskText: 'Task 5',
          listId: 'l1',
          listName: 'Work',
          completedAt: day0,
          durationSeconds: 200,
          estimatedMinutes: null,
        },
        {
          todoId: 't6',
          taskText: 'Task 6',
          listId: 'l1',
          listName: 'Work',
          completedAt: day0,
          durationSeconds: 100,
          estimatedMinutes: null,
        },
        {
          todoId: 't7',
          taskText: 'Untimed',
          listId: 'l1',
          listName: 'Work',
          completedAt: day0,
          durationSeconds: null,
          estimatedMinutes: null,
        },
        {
          todoId: 'tp',
          taskText: 'Prior',
          listId: 'l1',
          listName: 'Work',
          completedAt: prevPeriodDay,
          durationSeconds: 1500,
          estimatedMinutes: null,
        },
      ];

      const stats = computeTimeStats(rows, { range: '7d', nowMs, timeZone: tz });
      expect(stats.dailySeries).toHaveLength(7);
      expect(stats.dailySeries[6].date).toBe('2026-06-15');
      expect(stats.summary.totalSeconds).toBe(7200);
      expect(stats.summary.timedCount).toBe(6);
      expect(stats.summary.untimedCount).toBe(1);
      expect(stats.summary.previousPeriodTotalSeconds).toBe(1500);
      expect(stats.summary.currentStreakDays).toBe(2);
      expect(stats.summary.activeDays).toBe(2);
      expect(stats.estimateAccuracy).toEqual({
        comparedCount: 3,
        onTargetCount: 1,
        underCount: 1,
        overCount: 1,
        avgDeltaPercent: -6,
      });
      expect(stats.topTasks).toHaveLength(5);
      expect(stats.topTasks[0].todoId).toBe('t1');
      expect(stats.topTasks[4].todoId).toBe('t5');
    });

    it('combines moved task focus time into a single topTasks entry while preserving historical byList', () => {
      const tz = 'UTC';
      const nowMs = fromWallClock(
        { year: 2026, month: 6, day: 15, hour: 15, minute: 0, second: 0, millisecond: 0 },
        tz,
      );
      const earlier = fromWallClock(
        { year: 2026, month: 6, day: 14, hour: 10, minute: 0, second: 0, millisecond: 0 },
        tz,
      );
      const later = fromWallClock(
        { year: 2026, month: 6, day: 15, hour: 10, minute: 0, second: 0, millisecond: 0 },
        tz,
      );

      const stats = computeTimeStats(
        [
          {
            todoId: 'moved-1',
            taskText: 'Old title',
            listId: 'l1',
            listName: 'List 1',
            completedAt: earlier,
            durationSeconds: 600,
            estimatedMinutes: null,
          },
          {
            todoId: 'moved-1',
            taskText: 'New title',
            listId: 'l2',
            listName: 'List 2',
            completedAt: later,
            durationSeconds: 1200,
            estimatedMinutes: null,
          },
        ],
        { range: '7d', nowMs, timeZone: tz },
      );

      expect(stats.byList).toEqual([
        { listId: 'l2', listName: 'List 2', totalSeconds: 1200, timedCount: 1, sharePercent: 66.7 },
        { listId: 'l1', listName: 'List 1', totalSeconds: 600, timedCount: 1, sharePercent: 33.3 },
      ]);
      expect(stats.topTasks).toEqual([
        {
          todoId: 'moved-1',
          taskText: 'New title',
          listId: 'l2',
          listName: 'List 2',
          totalSeconds: 1800,
          timedCount: 2,
        },
      ]);
    });
  });

  describe('getEstimateCalibrationSuggestion & isForgottenTimer', () => {
    it('suggests calibration only when timedCount >= 3 and missing or >= 25% off', () => {
      expect(
        getEstimateCalibrationSuggestion({
          timedCount: 2,
          avgSeconds: 1800,
          estimatedMinutes: null,
        }),
      ).toBeNull();
      expect(
        getEstimateCalibrationSuggestion({
          timedCount: 3,
          avgSeconds: 1800,
          estimatedMinutes: null,
        }),
      ).toBe(30);
      expect(
        getEstimateCalibrationSuggestion({ timedCount: 4, avgSeconds: 1800, estimatedMinutes: 32 }),
      ).toBeNull();
      expect(
        getEstimateCalibrationSuggestion({ timedCount: 4, avgSeconds: 2700, estimatedMinutes: 30 }),
      ).toBe(45);
    });

    it('detects forgotten timers over 4h or 3x estimate', () => {
      expect(isForgottenTimer(3600)).toBe(false);
      expect(isForgottenTimer(4 * 3600 + 1)).toBe(true);
      expect(isForgottenTimer(30 * 60, 15)).toBe(false);
      expect(isForgottenTimer(46 * 60, 15)).toBe(true);
    });
  });
});
