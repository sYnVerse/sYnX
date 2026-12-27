import { describe, expect, it } from 'vitest';
import { buildOpenInAppHref } from '../web/app/features/list/url-view-state';
import {
  OPEN_CALENDAR_URL,
  PICK_PINNED_LIST_URL,
  RESERVED_PATHS,
  buildCompleteTaskDeepLink,
  buildInviteDeepLink,
  buildListDeepLink,
  buildQuickAddDeepLink,
  buildSearchDeepLink,
  buildTabDeepLink,
  buildTaskDeepLink,
  buildTimerDeepLink,
  buildViewDeepLink,
  isValidDeepLinkDate,
  parseDeepLinkUrl,
} from '../shared/deep-link';

const SETTINGS_SECTIONS = [
  'account',
  'appearance',
  'themes',
  'tasks',
  'notifications',
  'integrations',
  'calendar',
  'widgets',
  'about',
  'changelog',
  'privacy',
  'terms',
  'support',
  'sync',
  'backup',
] as const;

const SMART_VIEWS = [
  'today',
  'upcoming',
  'overdue',
  'unscheduled',
  'completed',
  'priority',
  'insights',
  'inbox',
  'focus',
  'wishlist',
] as const;

const TASK_ACTIONS = [
  'newTask',
  'completeTask',
  'toggleTimer',
  'reschedule',
  'editTask',
  'deleteTask',
] as const;

function expectParsedUrl(url: string, expected: Record<string, unknown>) {
  expect(parseDeepLinkUrl(url)).toEqual(expected);
}

describe('shared/deep-link expanded suite (#475)', () => {
  describe('backward compatibility for legacy widget & app URLs', () => {
    it('preserves exact shapes for legacy list/task/widget URLs', () => {
      const id = '26f59db4-3add-4d77-8778-18629c01938e';
      const cases: Array<[string, Record<string, unknown>]> = [
        [`synx://list/${id}`, { listId: id, action: null }],
        [`synx://list/${id}?action=newTask`, { listId: id, action: 'newTask' }],
        [`synx://list/${id}?task=task-1`, { listId: id, taskId: 'task-1', action: null }],
        [
          buildCompleteTaskDeepLink(id, 'task-1'),
          { listId: id, taskId: 'task-1', action: 'completeTask' },
        ],
        ['synx://quick-add', { listId: null, action: 'newTask' }],
        [`synx://quick-add?listId=${id}`, { listId: id, action: 'newTask' }],
        [OPEN_CALENDAR_URL, { listId: null, action: 'openCalendar' }],
        ['synx://today', { listId: null, action: 'openCalendar' }],
        [PICK_PINNED_LIST_URL, { listId: null, action: 'pickPinnedList' }],
        ['https://synx.christran.io/mobile/callback?code=abc', { listId: null, action: null }],
      ];
      for (const [url, expected] of cases) expectParsedUrl(url, expected);
    });

    it('supports https://synx.christran.io/pick-pinned-list for Android App Links', () => {
      expectParsedUrl('https://synx.christran.io/pick-pinned-list', {
        listId: null,
        action: 'pickPinnedList',
      });
    });
  });

  describe('core tabs', () => {
    it('parses tasks, lists, calendar, and settings tabs on both schemes', () => {
      const cases: Array<[string, Record<string, unknown>]> = [
        ['synx://tasks', { listId: null, action: null, tab: 'tasks' }],
        ['https://synx.christran.io/tasks', { listId: null, action: null, tab: 'tasks' }],
        [
          'synx://lists?archived=true',
          { listId: null, action: null, tab: 'lists', archived: true },
        ],
        ['synx://lists?action=newList', { listId: null, action: 'newList', tab: 'lists' }],
        [
          'synx://calendar?date=2026-12-25',
          { listId: null, action: 'openCalendar', tab: 'calendar', date: '2026-12-25' },
        ],
        [
          'https://synx.christran.io/calendar?date=2026-12-25',
          { listId: null, action: 'openCalendar', tab: 'calendar', date: '2026-12-25' },
        ],
        ['synx://settings', { listId: null, action: null, tab: 'settings' }],
      ];
      for (const [url, expected] of cases) expectParsedUrl(url, expected);
    });

    it('parses settings sub-sections via path or query param and top-level aliases', () => {
      for (const section of SETTINGS_SECTIONS) {
        const expected = { listId: null, action: null, tab: 'settings', settingsSection: section };
        expectParsedUrl(`synx://settings/${section}`, expected);
        expectParsedUrl(`https://synx.christran.io/settings?section=${section}`, expected);
      }

      expectParsedUrl('synx://themes', {
        listId: null,
        action: null,
        tab: 'settings',
        settingsSection: 'themes',
      });
      expectParsedUrl('https://synx.christran.io/changelog', {
        listId: null,
        action: null,
        tab: 'settings',
        settingsSection: 'changelog',
      });
      // Unknown settings section is ignored cleanly
      expectParsedUrl('synx://settings/does-not-exist', {
        listId: null,
        action: null,
        tab: 'settings',
      });
    });
  });

  describe('smart views and insights', () => {
    it('parses all view/<kind> and direct routes', () => {
      for (const view of SMART_VIEWS) {
        const expected = { listId: null, action: null, view };
        expectParsedUrl(`synx://view/${view}`, expected);
        expectParsedUrl(`https://synx.christran.io/view/${view}`, expected);
      }

      const aliasCases: Array<[string, Record<string, unknown>]> = [
        ['synx://insights', { listId: null, action: null, view: 'insights' }],
        ['https://synx.christran.io/analytics', { listId: null, action: null, view: 'insights' }],
        ['synx://inbox', { listId: null, action: null, view: 'inbox' }],
        ['synx://focus', { listId: null, action: null, view: 'focus' }],
        ['synx://wishlist', { listId: null, action: null, view: 'wishlist' }],
        ['https://synx.christran.io/wishlists', { listId: null, action: null, view: 'wishlist' }],
        [
          'https://synx.christran.io/list-1?view=overdue&task=t-9',
          { listId: 'list-1', taskId: 't-9', action: null, view: 'overdue' },
        ],
      ];
      for (const [url, expected] of aliasCases) expectParsedUrl(url, expected);
    });
  });

  describe('task, list, quick-add, search, timer, and future routes', () => {
    it('parses task actions on list/<id> and task/<id>', () => {
      for (const action of TASK_ACTIONS) {
        expectParsedUrl(`synx://list/list-1?task=t-1&action=${action}`, {
          listId: 'list-1',
          taskId: 't-1',
          action,
        });
      }

      expectParsedUrl('synx://task/t-42?listId=list-9&action=editTask', {
        listId: 'list-9',
        taskId: 't-42',
        action: 'editTask',
      });
    });

    it('parses quick-add prefill fields and sanitizes invalid ones', () => {
      expectParsedUrl(
        'synx://quick-add?text=Buy%20milk&listId=list-1&due=2026-12-25&priority=HIGH&tags=errands,%20home,%20errands',
        {
          listId: 'list-1',
          action: 'newTask',
          quickAdd: {
            text: 'Buy milk',
            listId: 'list-1',
            due: '2026-12-25',
            priority: 'high',
            tags: ['errands', 'home'],
          },
        },
      );

      expectParsedUrl('synx://quick-add?due=2026-02-30&priority=urgent', {
        listId: null,
        action: 'newTask',
      });
    });

    it('parses search, timer, plan, voice, notifications, reminders, and invite/join', () => {
      const cases: Array<[string, Record<string, unknown>]> = [
        [
          'synx://search?q=groceries',
          { listId: null, action: null, feature: 'search', query: 'groceries' },
        ],
        [
          'synx://timer?task=t-7&action=start',
          { listId: null, taskId: 't-7', action: 'startTimer', feature: 'timer' },
        ],
        [
          'synx://timer?task=t-7&action=stop',
          { listId: null, taskId: 't-7', action: 'stopTimer', feature: 'timer' },
        ],
        [
          'synx://timer?task=t-7&action=toggle',
          { listId: null, taskId: 't-7', action: 'toggleTimer', feature: 'timer' },
        ],
        ['synx://plan-day', { listId: null, action: null, feature: 'plan' }],
        ['synx://voice-add', { listId: null, action: null, feature: 'voice' }],
        ['synx://notifications', { listId: null, action: null, feature: 'notifications' }],
        ['synx://reminders', { listId: null, action: null, feature: 'reminders' }],
        [
          'synx://invite/tok_123',
          { listId: null, action: null, inviteToken: 'tok_123', inviteKind: 'invite' },
        ],
        [
          'https://synx.christran.io/join/tok_456',
          { listId: null, action: null, inviteToken: 'tok_456', inviteKind: 'join' },
        ],
      ];
      for (const [url, expected] of cases) expectParsedUrl(url, expected);
    });
  });

  describe('RESERVED_PATHS and validation', () => {
    it('never treats reserved route names as list IDs', () => {
      for (const path of RESERVED_PATHS) {
        expect(parseDeepLinkUrl(`synx://${path}`).listId).toBeNull();
        expect(parseDeepLinkUrl(`https://synx.christran.io/${path}`).listId).toBeNull();
      }
    });

    it('rejects invalid dates, actions, and malformed inputs cleanly', () => {
      expect(isValidDeepLinkDate('2026-12-25')).toBe(true);
      expect(isValidDeepLinkDate('2026-02-29')).toBe(false);
      expect(isValidDeepLinkDate('2026-13-01')).toBe(false);
      expect(isValidDeepLinkDate('not-a-date')).toBe(false);

      expectParsedUrl('synx://calendar?date=2026-02-30', { listId: null, action: 'openCalendar' });
      expectParsedUrl('synx://list/abc?action=bogusAction', { listId: 'abc', action: null });
      expect(parseDeepLinkUrl('')).toEqual({ listId: null, action: null });
      expect(parseDeepLinkUrl(null)).toEqual({ listId: null, action: null });
      expect(parseDeepLinkUrl(undefined)).toEqual({ listId: null, action: null });
    });
  });

  describe('typed URL builders', () => {
    it('round-trips built URLs for both synx:// and https://', () => {
      expect(buildListDeepLink('list-1', { view: 'overdue', taskId: 't-1', scheme: 'https' })).toBe(
        'https://synx.christran.io/list/list-1?view=overdue&task=t-1',
      );

      const roundTripCases: Array<[string, Record<string, unknown>]> = [
        [
          buildListDeepLink('list-1', { view: 'insights', taskId: 't-1', scheme: 'synx' }),
          { listId: 'list-1', taskId: 't-1', view: 'insights', action: null },
        ],
        [
          buildTaskDeepLink('t-9', { listId: 'list-2', action: 'reschedule' }),
          { listId: 'list-2', taskId: 't-9', action: 'reschedule' },
        ],
        [buildViewDeepLink('upcoming'), { listId: null, action: null, view: 'upcoming' }],
        [
          buildTabDeepLink('lists', { archived: true, action: 'newList' }),
          { listId: null, action: 'newList', tab: 'lists', archived: true },
        ],
        [
          buildTabDeepLink('calendar', { date: '2026-12-31' }),
          { listId: null, action: 'openCalendar', tab: 'calendar', date: '2026-12-31' },
        ],
        [
          buildTabDeepLink('settings', { section: 'themes' }),
          { listId: null, action: null, tab: 'settings', settingsSection: 'themes' },
        ],
        [
          buildQuickAddDeepLink({
            text: 'Plan trip',
            listId: 'list-3',
            due: '2026-12-28',
            priority: 'medium',
            tags: ['travel', 'fun'],
          }),
          {
            listId: 'list-3',
            action: 'newTask',
            quickAdd: {
              text: 'Plan trip',
              listId: 'list-3',
              due: '2026-12-28',
              priority: 'medium',
              tags: ['travel', 'fun'],
            },
          },
        ],
        [
          buildSearchDeepLink('milk'),
          { listId: null, action: null, feature: 'search', query: 'milk' },
        ],
        [
          buildTimerDeepLink({ taskId: 't-5', action: 'toggle' }),
          { listId: null, taskId: 't-5', action: 'toggleTimer', feature: 'timer' },
        ],
        [
          buildInviteDeepLink('abc-token', { kind: 'invite', scheme: 'https' }),
          { listId: null, action: null, inviteToken: 'abc-token', inviteKind: 'invite' },
        ],
      ];
      for (const [url, expected] of roundTripCases) expectParsedUrl(url, expected);
    });
  });

  describe('Web Open in App handoff (buildOpenInAppHref)', () => {
    it('uses view deep links for Smart Views and Time Insights when no task is open', () => {
      expect(
        buildOpenInAppHref({
          activeListId: 'list-1',
          activeSmartView: 'today',
          activeTimeInsights: false,
          detailsTodoId: null,
        }),
      ).toBe('synx://view/today');
      expect(
        buildOpenInAppHref({
          activeListId: 'list-1',
          activeSmartView: null,
          activeTimeInsights: true,
          detailsTodoId: null,
        }),
      ).toBe('synx://view/insights');
    });

    it('preserves list, view, and task when a task details modal is open', () => {
      expect(
        buildOpenInAppHref({
          activeListId: 'list-1',
          activeSmartView: 'overdue',
          activeTimeInsights: false,
          detailsTodoId: 'task-9',
        }),
      ).toBe('synx://list/list-1?view=overdue&task=task-9');
      expect(
        buildOpenInAppHref({
          activeListId: 'list-1',
          activeSmartView: null,
          activeTimeInsights: false,
          detailsTodoId: 'task-9',
        }),
      ).toBe('synx://list/list-1?task=task-9');
    });

    it('falls back to active list or tasks tab when no view or task is active', () => {
      expect(
        buildOpenInAppHref({
          activeListId: 'list-1',
          activeSmartView: null,
          activeTimeInsights: false,
          detailsTodoId: null,
        }),
      ).toBe('synx://list/list-1');
      expect(
        buildOpenInAppHref({
          activeListId: null,
          activeSmartView: null,
          activeTimeInsights: false,
          detailsTodoId: null,
        }),
      ).toBe('synx://tasks');
    });
  });
});
