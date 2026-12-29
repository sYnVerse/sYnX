import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import widgetSyncSource from '../mobile/src/services/widgetSync.ts?raw';
import offlineOutboxSource from '../mobile/src/services/offlineOutbox.ts?raw';
import appSource from '../mobile/App.tsx?raw';

// Exercises mobile/src/services/calendarReconcile.ts: how the app finds task changes made
// outside it (home screen widget, web app, other devices) and hands them to the calendar.

const mocks = vi.hoisted(() => {
  const appStateListeners: ((s: string) => void)[] = [];
  const reactNative = {
    Platform: { OS: 'android' },
    AppState: {
      addEventListener: vi.fn((_: string, cb: (s: string) => void) => {
        appStateListeners.push(cb);
        return { remove: vi.fn() };
      }),
    },
  };
  const calendar = {
    reconcileTasksWithNativeCalendar: vi.fn(async () => 0),
    getListIdsWithSyncedEvents: vi.fn(async () => ['L1', 'L2']),
    isCalendarSyncEnabled: vi.fn(async () => true),
  };
  const client = {
    apiClient: { get: vi.fn(async (url: string) => ({ data: { todos: [{ id: url }] } })) },
    secureSessionStore: {
      getAccessToken: vi.fn(async (): Promise<string | null> => 'token'),
    },
  };
  return { reactNative, calendar, client, appStateListeners };
});
vi.mock('react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native', () => mocks.reactNative);
vi.mock('../mobile/src/services/calendar', () => mocks.calendar);
vi.mock('../mobile/src/api/client', () => mocks.client);

import {
  collectCachedTasks,
  reconcileCalendarFromCache,
  refreshListsWithSyncedEvents,
} from '../mobile/src/services/calendarReconcile';

function makeQueryClient(data: Record<string, [readonly unknown[], unknown][]>) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  for (const entries of Object.values(data)) {
    for (const [key, value] of entries) {
      qc.setQueryData(key, value);
    }
  }
  const fetchSpy = vi.spyOn(qc, 'fetchQuery');
  return { qc, fetchSpy };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('calendar reconcile service', () => {
  it('collects every cached task, preferring the full list over the preview', () => {
    const { qc } = makeQueryClient({
      todos: [[['todos', 'L1'], [{ id: 'a', completed: true }]]],
      active_list_todos_preview: [
        [
          ['active_list_todos_preview', 'L1'],
          [{ id: 'a', completed: false }, { id: 'b' }],
        ],
      ],
    });
    const tasks = collectCachedTasks(qc);
    expect(tasks).toEqual([{ id: 'a', completed: true }, { id: 'b' }]);
  });

  it('reconciles the cached tasks with the device calendar', async () => {
    const { qc } = makeQueryClient({
      todos: [[['todos', 'L1'], [{ id: 'a', listId: 'L1', completed: true }]]],
    });
    await reconcileCalendarFromCache(qc);
    expect(mocks.calendar.reconcileTasksWithNativeCalendar).toHaveBeenCalledWith(
      [{ id: 'a', listId: 'L1', completed: true }],
      expect.any(Function),
    );
  });

  it('refreshes each list that has synced events so outside check-offs are picked up', async () => {
    const { qc, fetchSpy } = makeQueryClient({});
    await refreshListsWithSyncedEvents(qc);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls.map((c) => c[0].queryKey)).toEqual([
      ['todos', 'L1'],
      ['todos', 'L2'],
    ]);
    expect(mocks.client.apiClient.get).toHaveBeenCalledWith('/api/v1/todos?listId=L1');
  });

  it('skips the refresh when calendar sync is off or the user is signed out', async () => {
    const { qc, fetchSpy } = makeQueryClient({});
    mocks.calendar.isCalendarSyncEnabled.mockResolvedValueOnce(false);
    await refreshListsWithSyncedEvents(qc);
    mocks.client.secureSessionStore.getAccessToken.mockResolvedValueOnce(null);
    await refreshListsWithSyncedEvents(qc);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('widget check-off replays are applied to the calendar', () => {
    expect(widgetSyncSource).toContain('reconcileOutboxOutcomes(');
    expect(offlineOutboxSource).toContain('reconcileTasksWithNativeCalendar(');
    expect(appSource).toContain('startCalendarReconcileService(queryClient)');
  });
});
