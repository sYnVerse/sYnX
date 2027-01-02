import { describe, it, expect, vi, beforeEach } from 'vitest';

// Exercises mobile/src/services/calendar.ts against a mock of the expo-calendar 59 API.
// The service resolves its dependencies from mobile/node_modules (install mobile deps first),
// so each module is mocked by that path as well as by its bare name.

const { storage, platform, linking, asyncStorageModule, reactNativeModule } = vi.hoisted(() => {
  // In-memory AsyncStorage
  const storageMap = new Map<string, string>();
  const platformObj = { OS: 'android' as string };
  const linkingMock = {
    openURL: vi.fn(async () => true),
    canOpenURL: vi.fn(async () => true),
    openSettings: vi.fn(async () => true),
  };
  return {
    storage: storageMap,
    platform: platformObj,
    linking: linkingMock,
    asyncStorageModule: {
      default: {
        getItem: async (k: string) => (storageMap.has(k) ? storageMap.get(k)! : null),
        setItem: async (k: string, v: string) => {
          storageMap.set(k, v);
        },
        removeItem: async (k: string) => {
          storageMap.delete(k);
        },
      },
    },
    reactNativeModule: { Platform: platformObj, Linking: linkingMock, processColor: (c: any) => c },
  };
});
vi.mock('@react-native-async-storage/async-storage', () => asyncStorageModule);
vi.mock('../node_modules/@react-native-async-storage/async-storage', () => asyncStorageModule);
vi.mock('react-native', () => reactNativeModule);
vi.mock('../node_modules/react-native', () => reactNativeModule);

const cal = vi.hoisted(() => {
  type PermissionInfo = {
    status: string;
    granted: boolean;
    canAskAgain: boolean;
    expires: string;
  };
  type MockCalendar = {
    id: string;
    title: string;
    name: string;
    allowsModifications: boolean;
    isPrimary: boolean;
    source: { id?: string; name: string; type: string; isLocalAccount?: boolean };
    createEvent: ReturnType<typeof vi.fn>;
    [key: string]: unknown;
  };
  type MockEvent = {
    id: string;
    update: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
    [key: string]: any;
  };
  const state: {
    permission: PermissionInfo;
    requestResult: PermissionInfo;
    calendars: MockCalendar[];
    events: Map<string, MockEvent>;
    nextId: number;
  } = {
    permission: {
      status: 'undetermined',
      granted: false,
      canAskAgain: true,
      expires: 'never',
    },
    requestResult: { status: 'granted', granted: true, canAskAgain: true, expires: 'never' },
    calendars: [],
    events: new Map(),
    nextId: 1,
  };
  const getCalendarPermissions = vi.fn(async () => state.permission);
  const requestCalendarPermissions = vi.fn(async () => {
    state.permission = state.requestResult;
    return state.requestResult;
  });
  const makeCalendar = (id: string, title: string, extra: any = {}) => ({
    id,
    title,
    name: title,
    allowsModifications: true,
    isPrimary: false,
    source: { id: 'src', name: 'Default', type: 'local' },
    ...extra,
    createEvent: vi.fn(async (details: any) => {
      const eventId = `evt-${state.nextId++}`;
      const event = {
        id: eventId,
        ...details,
        update: vi.fn(async (d: any) => Object.assign(event, d)),
        delete: vi.fn(async () => {
          state.events.delete(eventId);
        }),
      };
      state.events.set(eventId, event);
      return event;
    }),
  });
  const getCalendars = vi.fn(async () => state.calendars);
  const createCalendar = vi.fn(async (details: any) => {
    const c = makeCalendar(`cal-${state.nextId++}`, details.title);
    state.calendars.push(c);
    return c;
  });
  const getSourcesSync = vi.fn(() => [{ id: 'src', name: 'Default', type: 'local' }]);
  const Calendar = {
    getPermissions: getCalendarPermissions,
    requestPermissions: requestCalendarPermissions,
    getAll: getCalendars,
    create: createCalendar,
    getSourcesSync,
    get: vi.fn(async (id: string) => {
      const c = state.calendars.find((x) => x.id === id);
      if (!c) throw new Error('Calendar not found');
      return c;
    }),
  };
  const CalendarEvent = {
    get: vi.fn(async (id: string) => {
      const e = state.events.get(id);
      if (!e) throw new Error('Event not found');
      return e;
    }),
  };
  const legacyAsync = vi.fn(async () => {
    throw new Error('legacy *Async API called');
  });
  return {
    state,
    makeCalendar,
    module: {
      Calendar,
      CalendarEvent,
      EntityTypes: { EVENT: 'event' },
      SourceType: { LOCAL: 'local' },
      CalendarAccessLevel: { OWNER: 'owner' },
      Frequency: { DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly' },
      // Legacy functions deprecated/removed in expo-calendar 59
      getCalendarPermissions: legacyAsync,
      requestCalendarPermissions: legacyAsync,
      getCalendars: legacyAsync,
      createCalendar: legacyAsync,
      getSourcesSync: legacyAsync,
      getCalendarPermissionsAsync: legacyAsync,
      requestCalendarPermissionsAsync: legacyAsync,
      getCalendarsAsync: legacyAsync,
      createCalendarAsync: legacyAsync,
      getSourcesAsync: legacyAsync,
      createEventAsync: legacyAsync,
      updateEventAsync: legacyAsync,
      deleteEventAsync: legacyAsync,
    },
  };
});
vi.mock('expo-calendar', () => cal.module);

function getMockEvent(id: string | undefined) {
  if (!id) throw new Error('Expected calendar event id');
  const ev = cal.state.events.get(id);
  if (!ev) throw new Error(`Expected calendar event ${id}`);
  return ev;
}

vi.mock('../node_modules/expo-calendar', () => cal.module);

import {
  checkCalendarPermissions,
  requestCalendarPermissions,
  describeCalendarPermission,
  getOrCreateSynxCalendar,
  setCalendarSyncEnabled,
  syncTaskToNativeCalendar,
  syncAllTasksToNativeCalendar,
  buildTaskEventNotes,
  removeTaskFromNativeCalendar,
  getAvailableCalendars,
  getSelectedCalendarId,
  setSelectedCalendarId,
  resolveTargetCalendar,
  getTargetCalendar,
  openCalendarApp,
  SYNX_CALENDAR_TITLE,
  setCompletedEventBehavior,
  getCompletedEventBehavior,
  reconcileTasksWithNativeCalendar,
  getListIdsWithSyncedEvents,
  buildCompletedEventTitle,
  stripCompletedLine,
  shouldShowCalendarSoftAsk,
  markCalendarSoftAskDeclined,
  clearCalendarSoftAskDeclined,
  turnOffCalendarSyncFromPrompt,
  enableCalendarAccessFromPrompt,
  subscribeCalendarSyncEnabled,
  CALENDAR_SOFT_ASK_DECLINED_AT_KEY,
} from '../mobile/src/services/calendar';

const MAPPINGS_KEY = '@synx_calendar_event_mappings';
const CAL_ID_KEY = '@synx_calendar_id';

function grant() {
  cal.state.permission = { status: 'granted', granted: true, canAskAgain: true, expires: 'never' };
}

function task(overrides: Record<string, unknown> = {}): any {
  return {
    id: 't1',
    text: 'Write report',
    completed: false,
    reminderAt: Date.UTC(2026, 9, 26, 17, 0),
    durationMinutes: 30,
    priority: 'high',
    recurrence: 'none',
    ...overrides,
  };
}

let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  storage.clear();
  platform.OS = 'android';
  cal.state.permission = {
    status: 'undetermined',
    granted: false,
    canAskAgain: true,
    expires: 'never',
  };
  cal.state.requestResult = {
    status: 'granted',
    granted: true,
    canAskAgain: true,
    expires: 'never',
  };
  cal.state.calendars = [];
  cal.state.events.clear();
  cal.state.nextId = 1;
  vi.clearAllMocks();
  vi.restoreAllMocks();
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('device calendar permissions (expo-calendar 59)', () => {
  it('reports granted access', async () => {
    grant();
    const res = await checkCalendarPermissions();
    expect(res).toEqual({ granted: true, status: 'granted', canAskAgain: true });
    expect(describeCalendarPermission(res)).toBe('Granted');
  });

  it('shows the OS dialog when not granted and the OS can still ask', async () => {
    const res = await requestCalendarPermissions();
    expect(cal.module.Calendar.requestPermissions).toHaveBeenCalledTimes(1);
    expect(res.granted).toBe(true);
  });

  it('returns denied with canAskAgain true when the user dismisses the dialog', async () => {
    cal.state.requestResult = {
      status: 'denied',
      granted: false,
      canAskAgain: true,
      expires: 'never',
    };
    const res = await requestCalendarPermissions();
    expect(res).toEqual({ granted: false, status: 'denied', canAskAgain: true });
    expect(describeCalendarPermission(res)).toBe('Not Granted');
  });

  it('does not ask again when the OS has blocked the dialog (send user to settings)', async () => {
    cal.state.permission = {
      status: 'denied',
      granted: false,
      canAskAgain: false,
      expires: 'never',
    };
    const res = await requestCalendarPermissions();
    expect(cal.module.Calendar.requestPermissions).not.toHaveBeenCalled();
    expect(res).toEqual({ granted: false, status: 'denied', canAskAgain: false });
    expect(describeCalendarPermission(res)).toBe('Denied');
  });

  it('logs and reports unavailable when the permission call throws', async () => {
    cal.module.Calendar.getPermissions.mockRejectedValueOnce(new Error('boom'));
    const res = await checkCalendarPermissions();
    expect(res.status).toBe('unavailable');
    expect(warnSpy).toHaveBeenCalled();
  });

  it('never calls the legacy *Async functions', async () => {
    grant();
    await setCalendarSyncEnabled(true);
    await syncTaskToNativeCalendar(task());
    await syncTaskToNativeCalendar(task({ text: 'Updated' }));
    await removeTaskFromNativeCalendar('t1');
    for (const name of [
      'getCalendarPermissionsAsync',
      'requestCalendarPermissionsAsync',
      'getCalendarsAsync',
      'createCalendarAsync',
      'getSourcesAsync',
      'createEventAsync',
      'updateEventAsync',
      'deleteEventAsync',
    ] as const) {
      expect(cal.module[name]).not.toHaveBeenCalled();
    }
  });
});

describe('sYnX Tasks calendar find/create', () => {
  it('returns null without creating anything when access is denied', async () => {
    cal.state.permission = {
      status: 'denied',
      granted: false,
      canAskAgain: false,
      expires: 'never',
    };
    expect(await getOrCreateSynxCalendar()).toBeNull();
    expect(cal.module.Calendar.create).not.toHaveBeenCalled();
  });

  it('reuses an existing sYnX Tasks calendar and stores its id', async () => {
    grant();
    cal.state.calendars = [
      cal.makeCalendar('other', 'Work'),
      cal.makeCalendar('existing', 'sYnX Tasks'),
    ];
    expect(await getOrCreateSynxCalendar()).toBe('existing');
    expect(storage.get(CAL_ID_KEY)).toBe('existing');
    expect(cal.module.Calendar.create).not.toHaveBeenCalled();
  });

  it('creates a local calendar on Android and stores its id', async () => {
    grant();
    const id = await getOrCreateSynxCalendar();
    expect(id).toBe('cal-1');
    expect(storage.get(CAL_ID_KEY)).toBe('cal-1');
    const details = cal.module.Calendar.create.mock.calls[0][0];
    expect(details.source).toEqual({ isLocalAccount: true, name: 'sYnX', type: 'local' });
    expect(cal.module.Calendar.getSourcesSync).not.toHaveBeenCalled();
  });

  it('creates the calendar on iOS from a device source', async () => {
    platform.OS = 'ios';
    grant();
    await getOrCreateSynxCalendar();
    const details = cal.module.Calendar.create.mock.calls[0][0];
    expect(details.sourceId).toBe('src');
    expect(cal.module.Calendar.getSourcesSync).toHaveBeenCalled();
  });
});

describe('task event create/update/delete', () => {
  beforeEach(async () => {
    grant();
    await setCalendarSyncEnabled(true);
  });

  it('creates an event and stores the task -> event mapping', async () => {
    const id = await syncTaskToNativeCalendar(task({ recurrence: 'weekly' }));
    expect(id).toBe('evt-2');
    expect(JSON.parse(storage.get(MAPPINGS_KEY)!)).toEqual({ t1: 'evt-2' });
    const event = getMockEvent('evt-2');
    expect(event.title).toBe('Write report');
    expect(event.recurrenceRule).toEqual({ frequency: 'weekly' });
    expect(event.endDate.getTime() - event.startDate.getTime()).toBe(30 * 60 * 1000);
  });

  it('maps biweekly and custom intervals to Calendar.RecurrenceRule frequency and interval (#301)', async () => {
    const biId = await syncTaskToNativeCalendar(task({ id: 't-bi', recurrence: 'biweekly' }));
    expect(getMockEvent(biId!).recurrenceRule).toEqual({
      frequency: 'weekly',
      interval: 2,
    });

    const daysId = await syncTaskToNativeCalendar(
      task({ id: 't-days', recurrence: 'every:3:days' }),
    );
    expect(getMockEvent(daysId!).recurrenceRule).toEqual({
      frequency: 'daily',
      interval: 3,
    });

    const monthsId = await syncTaskToNativeCalendar(
      task({ id: 't-mo', recurrence: 'every:2:months' }),
    );
    expect(getMockEvent(monthsId!).recurrenceRule).toEqual({
      frequency: 'monthly',
      interval: 2,
    });

    const yearlyId = await syncTaskToNativeCalendar(
      task({ id: 't-yr', recurrence: 'every:1:years' }),
    );
    expect(getMockEvent(yearlyId!).recurrenceRule).toEqual({
      frequency: 'yearly',
    });

    const twoYearsId = await syncTaskToNativeCalendar(
      task({ id: 't-2yr', recurrence: 'every:2:years' }),
    );
    expect(getMockEvent(twoYearsId!).recurrenceRule).toEqual({
      frequency: 'yearly',
      interval: 2,
    });
  });

  it('creates a zero-length event when the task has no duration', async () => {
    for (const [i, durationMinutes] of [null, undefined, 0].entries()) {
      const id = await syncTaskToNativeCalendar(task({ id: `t-none-${i}`, durationMinutes }));
      const event = getMockEvent(id!);
      expect(event.startDate.getTime()).toBe(task().reminderAt);
      expect(event.endDate.getTime()).toBe(event.startDate.getTime());
    }
  });

  it('shrinks an existing event to zero length when the duration is cleared', async () => {
    const id = await syncTaskToNativeCalendar(task());
    await syncTaskToNativeCalendar(task({ durationMinutes: null }));
    const event = getMockEvent(id!);
    expect(event.endDate.getTime()).toBe(event.startDate.getTime());
  });

  it('puts the list name and a priority marker in the event description', async () => {
    const id = await syncTaskToNativeCalendar(task(), { listName: 'Groceries' });
    expect(getMockEvent(id!).notes).toBe('sYnX Task · Groceries | Priority: 🔴 HIGH');
  });

  it('updates the description when the priority changes', async () => {
    const id = await syncTaskToNativeCalendar(task(), { listName: 'Groceries' });
    await syncTaskToNativeCalendar(task({ priority: 'low' }), { listName: 'Groceries' });
    expect(getMockEvent(id!).notes).toBe('sYnX Task · Groceries | Priority: 🟢 LOW');
  });

  it("bulk sync looks up each task's list name", async () => {
    const names: Record<string, string> = { a: 'Work', b: 'Home' };
    await syncAllTasksToNativeCalendar(
      [task({ id: 'x1', listId: 'a' }), task({ id: 'x2', listId: 'b', priority: 'medium' })],
      (listId) => names[listId] ?? null,
    );
    const notes = [...cal.state.events.values()]
      .map((e: any) => e.notes)
      .sort((a, b) => String(a).localeCompare(String(b)));
    expect(notes).toEqual([
      'sYnX Task · Home | Priority: 🟡 MEDIUM',
      'sYnX Task · Work | Priority: 🔴 HIGH',
    ]);
  });

  it('updates the existing event in place', async () => {
    const id = await syncTaskToNativeCalendar(task());
    const again = await syncTaskToNativeCalendar(task({ text: 'Renamed' }));
    expect(again).toBe(id);
    const event = getMockEvent(id!);
    expect(event.update).toHaveBeenCalledTimes(1);
    expect(event.title).toBe('Renamed');
    expect(event.recurrenceRule).toBeNull();
  });

  it('recreates the event when the mapped one was deleted in the calendar app', async () => {
    storage.set(MAPPINGS_KEY, JSON.stringify({ t1: 'gone' }));
    const id = await syncTaskToNativeCalendar(task());
    expect(id).not.toBe('gone');
    expect(JSON.parse(storage.get(MAPPINGS_KEY)!)).toEqual({ t1: id });
    expect(warnSpy).toHaveBeenCalled();
  });

  it('deletes the event when the task is completed and the setting is Delete event', async () => {
    await setCompletedEventBehavior('delete');
    const id = await syncTaskToNativeCalendar(task());
    await syncTaskToNativeCalendar(task({ completed: true }));
    expect(cal.state.events.has(id!)).toBe(false);
    expect(JSON.parse(storage.get(MAPPINGS_KEY)!)).toEqual({});
  });

  it('drops the mapping even if the event is already gone', async () => {
    storage.set(MAPPINGS_KEY, JSON.stringify({ t1: 'gone', t2: 'keep' }));
    await removeTaskFromNativeCalendar('t1');
    expect(JSON.parse(storage.get(MAPPINGS_KEY)!)).toEqual({ t2: 'keep' });
    expect(warnSpy).toHaveBeenCalled();
  });
});

describe('target calendar selection and availability', () => {
  beforeEach(() => {
    grant();
  });

  it('getAvailableCalendars returns writable calendars and filters read-only ones', async () => {
    cal.state.calendars = [
      cal.makeCalendar('c1', 'Personal Google', {
        isPrimary: true,
        allowsModifications: true,
        source: { name: 'me@gmail.com', type: 'com.google' },
      }),
      cal.makeCalendar('c2', 'Read-Only Holidays', {
        allowsModifications: false,
        accessLevel: 'read',
      }),
      cal.makeCalendar('c3', 'sYnX Tasks', {
        allowsModifications: true,
        source: { name: 'sYnX', type: 'local', isLocalAccount: true },
      }),
    ];

    const available = await getAvailableCalendars();
    expect(available).toHaveLength(2);
    expect(available[0].id).toBe('c1');
    expect(available[0].isPrimary).toBe(true);
    expect(available[0].sourceName).toBe('me@gmail.com');
    expect(available[1].id).toBe('c3');
    expect(available[1].isDedicated).toBe(true);
  });

  it('resolveTargetCalendar defaults to primary writable calendar on Android', async () => {
    platform.OS = 'android';
    cal.state.calendars = [
      cal.makeCalendar('work', 'Work', { isPrimary: false, allowsModifications: true }),
      cal.makeCalendar('primary-google', 'Personal', {
        isPrimary: true,
        allowsModifications: true,
        source: { name: 'user@gmail.com', type: 'com.google' },
      }),
    ];

    const resolved = await resolveTargetCalendar();
    expect(resolved).toBe('primary-google');
    expect(storage.get(CAL_ID_KEY)).toBe('primary-google');
  });

  it('setSelectedCalendarId updates stored id and resets event mappings', async () => {
    storage.set(CAL_ID_KEY, 'old-cal');
    storage.set(MAPPINGS_KEY, JSON.stringify({ t1: 'old-event' }));

    const ok = await setSelectedCalendarId('new-cal');
    expect(ok).toBe(true);
    expect(storage.get(CAL_ID_KEY)).toBe('new-cal');
    expect(storage.get(MAPPINGS_KEY)).toBe('{}');
    expect(await getSelectedCalendarId()).toBe('new-cal');
  });

  it('resolveTargetCalendar reuses valid selected calendar', async () => {
    storage.set(CAL_ID_KEY, 'chosen-cal');
    cal.state.calendars = [
      cal.makeCalendar('other', 'Other'),
      cal.makeCalendar('chosen-cal', 'My Work Calendar'),
    ];

    const resolved = await resolveTargetCalendar();
    expect(resolved).toBe('chosen-cal');
  });

  it('resolveTargetCalendar falls back if stored calendar was deleted', async () => {
    storage.set(CAL_ID_KEY, 'deleted-cal');
    cal.state.calendars = [cal.makeCalendar('primary-cal', 'Primary', { isPrimary: true })];

    const resolved = await resolveTargetCalendar();
    expect(resolved).toBe('primary-cal');
  });

  it('getTargetCalendar returns details of the resolved calendar', async () => {
    cal.state.calendars = [
      cal.makeCalendar('synx-cal', SYNX_CALENDAR_TITLE, {
        source: { name: 'sYnX', type: 'local', isLocalAccount: true },
      }),
    ];

    const target = await getTargetCalendar();
    expect(target).not.toBeNull();
    expect(target?.id).toBe('synx-cal');
    expect(target?.isDedicated).toBe(true);
    expect(target?.isLocal).toBe(true);
  });
});

describe('openCalendarApp', () => {
  it('calls Linking.openURL on Android with content scheme', async () => {
    platform.OS = 'android';
    linking.openURL.mockResolvedValueOnce(true);

    const opened = await openCalendarApp();
    expect(opened).toBe(true);
    expect(linking.openURL).toHaveBeenCalledWith(
      expect.stringContaining('content://com.android.calendar/time/'),
    );
  });

  it('falls back to Google Calendar web URL if content intent fails on Android', async () => {
    platform.OS = 'android';
    linking.openURL
      .mockRejectedValueOnce(new Error('Cannot open content URI'))
      .mockResolvedValueOnce(true);

    const opened = await openCalendarApp();
    expect(opened).toBe(true);
    expect(linking.openURL).toHaveBeenCalledWith('https://calendar.google.com/calendar/r');
  });

  it('calls calshow on iOS', async () => {
    platform.OS = 'ios';
    linking.openURL.mockResolvedValueOnce(true);

    const opened = await openCalendarApp();
    expect(opened).toBe(true);
    expect(linking.openURL).toHaveBeenCalledWith('calshow:');
  });
});

describe('buildTaskEventNotes', () => {
  it('marks each priority with its color', () => {
    expect(buildTaskEventNotes({ priority: 'low' }, 'Home')).toBe(
      'sYnX Task · Home | Priority: 🟢 LOW',
    );
    expect(buildTaskEventNotes({ priority: 'medium' }, 'Home')).toBe(
      'sYnX Task · Home | Priority: 🟡 MEDIUM',
    );
    expect(buildTaskEventNotes({ priority: 'high' }, 'Home')).toBe(
      'sYnX Task · Home | Priority: 🔴 HIGH',
    );
  });

  it('leaves out the marker when there is no priority', () => {
    expect(buildTaskEventNotes({ priority: 'none' }, 'Home')).toBe(
      'sYnX Task · Home | Priority: NONE',
    );
  });

  it('falls back to plain sYnX Task when the list name is unknown or blank', () => {
    expect(buildTaskEventNotes({ priority: 'high' })).toBe('sYnX Task | Priority: 🔴 HIGH');
    expect(buildTaskEventNotes({ priority: 'high' }, '   ')).toBe('sYnX Task | Priority: 🔴 HIGH');
  });
});

describe('when a task is done (completed event behavior)', () => {
  beforeEach(async () => {
    grant();
    await setCalendarSyncEnabled(true);
  });

  it('defaults to Mark as done and persists the setting', async () => {
    expect(await getCompletedEventBehavior()).toBe('mark_done');
    await setCompletedEventBehavior('delete');
    expect(await getCompletedEventBehavior()).toBe('delete');
    expect(storage.get('@synx_calendar_completed_behavior')).toBe('delete');
  });

  it('marks the event done: ✅ title and a Completed line, keeping the notes', async () => {
    const id = await syncTaskToNativeCalendar(task(), { listName: 'Groceries' });
    const completedAt = new Date(2026, 9, 26, 12, 0).getTime();
    const again = await syncTaskToNativeCalendar(task({ completed: true }), {
      listName: 'Groceries',
      completedAt,
    });
    expect(again).toBe(id);
    const event = getMockEvent(id!);
    expect(event.title).toBe('✅ Write report');
    expect(event.notes).toBe('sYnX Task · Groceries | Priority: 🔴 HIGH\nCompleted Oct 26, 2026');
    expect(JSON.parse(storage.get(MAPPINGS_KEY)!)).toEqual({ t1: id });
  });

  it('is idempotent: no double ✅ and the original completion date is kept', async () => {
    const id = await syncTaskToNativeCalendar(task(), { listName: 'Groceries' });
    const first = new Date(2026, 9, 26, 12, 0).getTime();
    await syncTaskToNativeCalendar(task({ completed: true }), {
      listName: 'Groceries',
      completedAt: first,
    });
    await syncTaskToNativeCalendar(task({ completed: true }), {
      listName: 'Groceries',
      completedAt: new Date(2026, 9, 28, 12, 0).getTime(),
    });
    const event = getMockEvent(id!);
    expect(event.title).toBe('✅ Write report');
    expect(event.notes.match(/Completed/g)).toHaveLength(1);
    expect(event.notes).toContain('Completed Oct 26, 2026');
  });

  it('restores the event when the task is un-completed', async () => {
    const id = await syncTaskToNativeCalendar(task(), { listName: 'Groceries' });
    await syncTaskToNativeCalendar(task({ completed: true }), { listName: 'Groceries' });
    const back = await syncTaskToNativeCalendar(task(), { listName: 'Groceries' });
    expect(back).toBe(id);
    const event = getMockEvent(id!);
    expect(event.title).toBe('Write report');
    expect(event.notes).toBe('sYnX Task · Groceries | Priority: 🔴 HIGH');
  });

  it('recreates a deleted event when the task is un-completed (Delete event setting)', async () => {
    await setCompletedEventBehavior('delete');
    const id = await syncTaskToNativeCalendar(task());
    await syncTaskToNativeCalendar(task({ completed: true }));
    expect(cal.state.events.size).toBe(0);
    const recreated = await syncTaskToNativeCalendar(task());
    expect(recreated).not.toBe(id);
    expect(getMockEvent(recreated!).title).toBe('Write report');
  });

  it('does not create an event for a task that is already done', async () => {
    expect(await syncTaskToNativeCalendar(task({ completed: true }))).toBeNull();
    expect(cal.state.events.size).toBe(0);
  });

  it('recurring tasks keep moving to the next date instead of being marked done', async () => {
    const id = await syncTaskToNativeCalendar(task({ recurrence: 'daily' }));
    const next = task().reminderAt + 24 * 60 * 60 * 1000;
    // The server reschedules a checked-off recurring task and leaves it open.
    await syncTaskToNativeCalendar(task({ recurrence: 'daily', reminderAt: next }));
    const event = getMockEvent(id!);
    expect(event.title).toBe('Write report');
    expect(event.startDate.getTime()).toBe(next);
  });

  it('deleting the task clears its stored state', async () => {
    await syncTaskToNativeCalendar(task({ listId: 'L1' }));
    await removeTaskFromNativeCalendar('t1');
    expect(JSON.parse(storage.get('@synx_calendar_event_state')!)).toEqual({});
  });

  it('title and description helpers', () => {
    expect(buildCompletedEventTitle('Pay rent')).toBe('✅ Pay rent');
    expect(buildCompletedEventTitle('✅ Pay rent')).toBe('✅ Pay rent');
    expect(stripCompletedLine('sYnX Task | Priority: NONE\nCompleted Oct 1, 2026')).toBe(
      'sYnX Task | Priority: NONE',
    );
  });
});

describe('reconciling outside check-offs (widget, web, other devices)', () => {
  beforeEach(async () => {
    grant();
    await setCalendarSyncEnabled(true);
  });

  it('marks done a task completed elsewhere whose event still exists', async () => {
    const id = await syncTaskToNativeCalendar(task({ listId: 'L1' }), { listName: 'Work' });
    const changed = await reconcileTasksWithNativeCalendar([
      task({ listId: 'L1', completed: true }),
    ]);
    expect(changed).toBe(1);
    const event = getMockEvent(id!);
    expect(event.title).toBe('✅ Write report');
    // Without a list name it keeps the event's own description.
    expect(event.notes.startsWith('sYnX Task · Work | Priority: 🔴 HIGH\nCompleted ')).toBe(true);
  });

  it('deletes the event instead when the setting is Delete event', async () => {
    await setCompletedEventBehavior('delete');
    const id = await syncTaskToNativeCalendar(task({ listId: 'L1' }));
    await reconcileTasksWithNativeCalendar([task({ listId: 'L1', completed: true })]);
    expect(cal.state.events.has(id!)).toBe(false);
    // Un-checked on the web later: the event comes back.
    await reconcileTasksWithNativeCalendar([task({ listId: 'L1' })]);
    expect(cal.state.events.size).toBe(1);
  });

  it('leaves tasks alone when nothing changed, and never creates events for unsynced tasks', async () => {
    const id = await syncTaskToNativeCalendar(task({ listId: 'L1' }));
    const event = getMockEvent(id!);
    const changed = await reconcileTasksWithNativeCalendar([
      task({ listId: 'L1' }),
      task({ id: 'other', listId: 'L1' }),
      task({ id: 'done-other', listId: 'L1', completed: true }),
    ]);
    expect(changed).toBe(0);
    expect(event.update).not.toHaveBeenCalled();
    expect(cal.state.events.size).toBe(1);
  });

  it('does not touch an event that is already marked done', async () => {
    const id = await syncTaskToNativeCalendar(task({ listId: 'L1' }));
    await syncTaskToNativeCalendar(task({ listId: 'L1', completed: true }));
    const event = getMockEvent(id!);
    event.update.mockClear();
    expect(await reconcileTasksWithNativeCalendar([task({ listId: 'L1', completed: true })])).toBe(
      0,
    );
    expect(event.update).not.toHaveBeenCalled();
  });

  it('restores a task un-completed elsewhere', async () => {
    const id = await syncTaskToNativeCalendar(task({ listId: 'L1' }));
    await syncTaskToNativeCalendar(task({ listId: 'L1', completed: true }));
    await reconcileTasksWithNativeCalendar([task({ listId: 'L1' })]);
    expect(getMockEvent(id!).title).toBe('Write report');
  });

  it('moves the event when the reminder changed elsewhere (recurring widget check-off)', async () => {
    const id = await syncTaskToNativeCalendar(task({ listId: 'L1', recurrence: 'daily' }));
    const next = task().reminderAt + 24 * 60 * 60 * 1000;
    await reconcileTasksWithNativeCalendar([
      task({ listId: 'L1', recurrence: 'daily', reminderAt: next }),
    ]);
    expect(getMockEvent(id!).startDate.getTime()).toBe(next);
  });

  it('checks subtasks too', async () => {
    const id = await syncTaskToNativeCalendar(task({ id: 'sub', listId: 'L1' }));
    await reconcileTasksWithNativeCalendar([
      task({
        id: 'parent',
        listId: 'L1',
        reminderAt: undefined,
        subtasks: [task({ id: 'sub', listId: 'L1', completed: true })],
      }),
    ]);
    expect(getMockEvent(id!).title).toBe('✅ Write report');
  });

  it('does nothing (and never prompts) without calendar access or with sync off', async () => {
    const id = await syncTaskToNativeCalendar(task({ listId: 'L1' }));
    cal.state.permission = {
      status: 'denied',
      granted: false,
      canAskAgain: true,
      expires: 'never',
    };
    expect(await reconcileTasksWithNativeCalendar([task({ listId: 'L1', completed: true })])).toBe(
      0,
    );
    expect(cal.module.Calendar.requestPermissions).not.toHaveBeenCalled();
    grant();
    await setCalendarSyncEnabled(false);
    expect(await reconcileTasksWithNativeCalendar([task({ listId: 'L1', completed: true })])).toBe(
      0,
    );
    expect(getMockEvent(id!).title).toBe('Write report');
  });

  it('lists the lists that have synced events', async () => {
    await syncTaskToNativeCalendar(task({ id: 'a', listId: 'L1' }));
    await syncTaskToNativeCalendar(task({ id: 'b', listId: 'L2' }));
    await syncTaskToNativeCalendar(task({ id: 'c', listId: 'L2' }));
    expect((await getListIdsWithSyncedEvents()).sort()).toEqual(['L1', 'L2']);
  });
});

describe('switching the target calendar', () => {
  beforeEach(async () => {
    grant();
    await setCalendarSyncEnabled(true);
  });

  it('moves existing events to the new calendar instead of orphaning them', async () => {
    cal.state.calendars = [cal.makeCalendar('old', 'Old'), cal.makeCalendar('new', 'New')];
    storage.set(CAL_ID_KEY, 'old');
    const oldId = await syncTaskToNativeCalendar(task(), { listName: 'Work' });
    const oldEvent = getMockEvent(oldId!);
    oldEvent.calendarId = 'old';

    await setSelectedCalendarId('new');
    const mappings = JSON.parse(storage.get(MAPPINGS_KEY)!);
    expect(mappings.t1).not.toBe(oldId);
    expect(cal.state.events.has(oldId!)).toBe(false);
    expect(cal.state.calendars[1].createEvent).toHaveBeenCalledTimes(1);
    const moved = getMockEvent(mappings.t1);
    expect(moved.title).toBe('Write report');
    expect(moved.notes).toBe('sYnX Task · Work | Priority: 🔴 HIGH');
    expect(cal.state.events.size).toBe(1);
  });
});

describe('calendar soft ask prompt (#134)', () => {
  const SOFT_ASK_REASK_MS = 14 * 24 * 60 * 60 * 1000;
  const now = 1_000_000_000_000;

  beforeEach(() => {
    storage.clear();
    linking.openSettings.mockClear();
  });

  it('does not show when calendar sync is turned off in sYnX', async () => {
    cal.state.permission = {
      status: 'denied',
      granted: false,
      canAskAgain: true,
      expires: 'never',
    };
    await setCalendarSyncEnabled(false);
    expect(await shouldShowCalendarSoftAsk(now)).toBe(false);
  });

  it('does not show when calendar permission is already granted', async () => {
    grant();
    await setCalendarSyncEnabled(true);
    expect(await shouldShowCalendarSoftAsk(now)).toBe(false);
  });

  it('shows when calendar sync is on and permission is denied', async () => {
    cal.state.permission = {
      status: 'denied',
      granted: false,
      canAskAgain: true,
      expires: 'never',
    };
    await setCalendarSyncEnabled(true);
    expect(await shouldShowCalendarSoftAsk(now)).toBe(true);
  });

  it('markCalendarSoftAskDeclined records timestamp and respects 14-day back-off', async () => {
    cal.state.permission = {
      status: 'denied',
      granted: false,
      canAskAgain: true,
      expires: 'never',
    };
    await setCalendarSyncEnabled(true);
    expect(await shouldShowCalendarSoftAsk(now)).toBe(true);

    await markCalendarSoftAskDeclined(now);
    expect(storage.get(CALENDAR_SOFT_ASK_DECLINED_AT_KEY)).toBe(String(now));
    expect(await shouldShowCalendarSoftAsk(now + 1000)).toBe(false);
    expect(await shouldShowCalendarSoftAsk(now + SOFT_ASK_REASK_MS - 1000)).toBe(false);
    expect(await shouldShowCalendarSoftAsk(now + SOFT_ASK_REASK_MS)).toBe(true);
  });

  it('clearCalendarSoftAskDeclined clears the declined timestamp', async () => {
    await markCalendarSoftAskDeclined(now);
    expect(storage.get(CALENDAR_SOFT_ASK_DECLINED_AT_KEY)).toBe(String(now));
    await clearCalendarSoftAskDeclined();
    expect(storage.get(CALENDAR_SOFT_ASK_DECLINED_AT_KEY)).toBeUndefined();
  });

  it('turnOffCalendarSyncFromPrompt turns off sync and clears declined state', async () => {
    cal.state.permission = {
      status: 'denied',
      granted: false,
      canAskAgain: true,
      expires: 'never',
    };
    await setCalendarSyncEnabled(true);
    await markCalendarSoftAskDeclined(now);

    await turnOffCalendarSyncFromPrompt();
    expect(storage.get('@synx_calendar_sync_enabled')).toBe('false');
    expect(storage.get(CALENDAR_SOFT_ASK_DECLINED_AT_KEY)).toBeUndefined();
    expect(await shouldShowCalendarSoftAsk(now)).toBe(false);
  });

  it('enableCalendarAccessFromPrompt requests permission when canAskAgain is true', async () => {
    cal.state.permission = {
      status: 'denied',
      granted: false,
      canAskAgain: true,
      expires: 'never',
    };
    cal.state.requestResult = {
      status: 'granted',
      granted: true,
      canAskAgain: true,
      expires: 'never',
    };
    await setCalendarSyncEnabled(true);
    await markCalendarSoftAskDeclined(now);

    const result = await enableCalendarAccessFromPrompt();
    expect(result).toEqual({ granted: true, openedSettings: false });
    expect(cal.module.Calendar.requestPermissions).toHaveBeenCalledTimes(1);
    expect(storage.get(CALENDAR_SOFT_ASK_DECLINED_AT_KEY)).toBeUndefined();
  });

  it('enableCalendarAccessFromPrompt opens system settings when canAskAgain is false', async () => {
    cal.state.permission = {
      status: 'denied',
      granted: false,
      canAskAgain: false,
      expires: 'never',
    };
    await setCalendarSyncEnabled(true);

    const result = await enableCalendarAccessFromPrompt();
    expect(result).toEqual({ granted: false, openedSettings: true });
    expect(cal.module.Calendar.requestPermissions).not.toHaveBeenCalled();
    expect(linking.openSettings).toHaveBeenCalledTimes(1);
  });

  it('subscribeCalendarSyncEnabled notifies subscribers on sync state change', async () => {
    const fn = vi.fn();
    const unsub = subscribeCalendarSyncEnabled(fn);

    await setCalendarSyncEnabled(true);
    expect(fn).toHaveBeenCalledWith(true);

    await setCalendarSyncEnabled(false);
    expect(fn).toHaveBeenCalledWith(false);

    unsub();
    await setCalendarSyncEnabled(true);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
