import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { TodoItem, TodoList } from '../shared';
import {
  WEAR_COMPLETE_PATH,
  WEAR_MAX_PAYLOAD_BYTES,
  WEAR_REFRESH_PATH,
  WEAR_SCHEMA_VERSION,
  WEAR_TODAY_PATH,
  applyWearCompletionLocally,
  buildWearTodaySnapshot,
  fromWearCompleteMessage,
  parseWearCompleteMessage,
  serializeWearTodaySnapshot,
  utf8ByteLength,
} from '../shared/wear-snapshot';
import { WEAR_APP_VERSION, WEAR_VERSION } from '../shared/wear-version';
import wearPlugin from '../mobile/plugins/withWearOsCompanion.js';
import rootEasJson from '../eas.json';
import mobileEasJson from '../mobile/eas.json';
import appJson from '../mobile/app.json';
import wearManifest from '../mobile/wear/src/main/AndroidManifest.xml?raw';
import wearGradle from '../mobile/wear/build.gradle.kts?raw';
import wearModels from '../mobile/wear/src/main/java/io/christran/synx/wearapp/WearTaskModels.kt?raw';
import wearRepo from '../mobile/wear/src/main/java/io/christran/synx/wearapp/WearTaskRepository.kt?raw';
import wearStrings from '../mobile/wear/src/main/res/values/strings.xml?raw';
import wearProguard from '../mobile/wear/proguard-rules.pro?raw';
import wearAdaptiveIcon from '../mobile/wear/src/main/res/mipmap-anydpi-v26/ic_launcher_wear.xml?raw';
import wearAdaptiveRoundIcon from '../mobile/wear/src/main/res/mipmap-anydpi-v26/ic_launcher_wear_round.xml?raw';
import wearColors from '../mobile/wear/src/main/res/values/colors.xml?raw';
import phoneModule from '../mobile/modules/synx-wear/android/src/main/java/io/christran/synx/wear/SynxWearModule.kt?raw';
import phoneListenerService from '../mobile/modules/synx-wear/android/src/main/java/io/christran/synx/wear/SynxWearListenerService.kt?raw';
import phoneBgScheduler from '../mobile/modules/synx-wear/android/src/main/java/io/christran/synx/wear/WearSyncBackgroundScheduler.kt?raw';
import phoneSyncWorker from '../mobile/modules/synx-wear/android/src/main/java/io/christran/synx/wear/SynxWearSyncWorker.kt?raw';
import phoneWearBuildGradle from '../mobile/modules/synx-wear/android/build.gradle?raw';
import mobileAppEntry from '../mobile/App.tsx?raw';
import { MOBILE_APP_VERSION } from '../shared/mobile-version';

const mocks = vi.hoisted(() => ({
  platform: { OS: 'android' },
  appStateListeners: [] as Array<(state: string) => void>,
  headlessTasks: new Map<string, () => () => Promise<void>>(),
  isWearBridgeAvailable: vi.fn(() => true),
  pushTodayTasksToWatch: vi.fn<(payloadJson: string) => Promise<boolean>>(async () => true),
  clearTodayTasksOnWatch: vi.fn<(payloadJson?: string | null) => Promise<boolean>>(
    async () => true,
  ),
  drainPendingWatchCompletionsNative: vi.fn(async () => [] as string[]),
  consumeWatchRefreshRequestedNative: vi.fn(async () => false),
  watchCompleteListener: null as ((e: { payload: string }) => void) | null,
  watchRefreshListener: null as ((e: { at: number }) => void) | null,
  getAccessToken: vi.fn<() => Promise<string | null>>(async () => 'token-123'),
  getActiveAccountId: vi.fn<() => Promise<string | null>>(async () => 'user-1'),
  getAgendaIncludeSharedLists: vi.fn(async () => true),
  callMobileApi: vi.fn(async () => ({
    data: { lists: [] as TodoList[], todos: [] as TodoItem[] },
  })),
  replayOutboxOp: vi.fn(),
  enqueueOfflineOutboxOp: vi.fn(async () => {}),
  reconcileOutboxOutcomes: vi.fn(async () => {}),
  resolveListTodos: vi.fn(async () => [] as TodoItem[]),
  syncAllWidgets: vi.fn(async () => {}),
}));

vi.mock('react-native', () => ({
  Platform: mocks.platform,
  AppRegistry: {
    registerHeadlessTask: vi.fn((name: string, provider: () => () => Promise<void>) => {
      mocks.headlessTasks.set(name, provider);
    }),
  },
  AppState: {
    currentState: 'active',
    addEventListener: vi.fn((_event: string, cb: (state: string) => void) => {
      mocks.appStateListeners.push(cb);
      return {
        remove: () => {
          mocks.appStateListeners = mocks.appStateListeners.filter((fn) => fn !== cb);
        },
      };
    }),
  },
}));

vi.mock('../mobile/modules/synx-wear/src', () => ({
  isWearBridgeAvailable: mocks.isWearBridgeAvailable,
  pushTodayTasksToWatch: mocks.pushTodayTasksToWatch,
  clearTodayTasksOnWatch: mocks.clearTodayTasksOnWatch,
  drainPendingWatchCompletionsNative: mocks.drainPendingWatchCompletionsNative,
  consumeWatchRefreshRequestedNative: mocks.consumeWatchRefreshRequestedNative,
  addWatchCompleteListener: vi.fn((cb: (e: { payload: string }) => void) => {
    mocks.watchCompleteListener = cb;
    return {
      remove: () => {
        mocks.watchCompleteListener = null;
      },
    };
  }),
  addWatchRefreshListener: vi.fn((cb: (e: { at: number }) => void) => {
    mocks.watchRefreshListener = cb;
    return {
      remove: () => {
        mocks.watchRefreshListener = null;
      },
    };
  }),
}));

vi.mock('../mobile/src/api/client', () => ({
  getActiveAccountId: mocks.getActiveAccountId,
  secureSessionStore: {
    getAccessToken: mocks.getAccessToken,
  },
}));

vi.mock('../mobile/src/api/callMobileApi', () => ({
  callMobileApi: mocks.callMobileApi,
}));

vi.mock('../mobile/src/services/widgetPreferences', () => ({
  getAgendaIncludeSharedLists: mocks.getAgendaIncludeSharedLists,
}));

vi.mock('../mobile/src/services/offlineOutbox', () => ({
  replayOutboxOp: mocks.replayOutboxOp,
  enqueueOfflineOutboxOp: mocks.enqueueOfflineOutboxOp,
  reconcileOutboxOutcomes: mocks.reconcileOutboxOutcomes,
}));

vi.mock('../mobile/src/services/widgetSync', () => ({
  resolveListTodos: mocks.resolveListTodos,
  syncAllWidgets: mocks.syncAllWidgets,
}));

import {
  clearWearTasksLoggedOut,
  drainPendingWatchCompletions,
  handleWatchCompleteMessage,
  resetWearSyncCache,
  startWearSyncService,
  syncWearTodayTasks,
} from '../mobile/src/services/wearSync';
import {
  WEAR_BACKGROUND_SYNC_TASK,
  runWearBackgroundSync,
} from '../mobile/src/services/wearBackgroundTask';

function makeList(overrides: Partial<TodoList> = {}): TodoList {
  return {
    id: 'list-1',
    name: 'Work',
    ownerId: 'user-1',
    createdAt: 1_700_000_000_000,
    shareMode: 'private',
    category: 'work',
    isOwner: true,
    canEdit: true,
    isArchived: false,
    ...overrides,
  };
}

function makeTodo(overrides: Partial<TodoItem> = {}): TodoItem {
  return {
    id: 'todo-1',
    listId: 'list-1',
    text: 'Ship Wear OS companion',
    completed: false,
    createdAt: 1_700_000_000_000,
    priority: 'medium',
    reminderSent: false,
    recurrence: 'none',
    ...overrides,
  };
}

// Local noon on 2026-12-26 so overdue/today/tomorrow boundaries never drift across timezones.
const NOW = new Date(2026, 11, 26, 12, 0, 0, 0).getTime();
const HOUR = 60 * 60 * 1000;

describe('shared wear-snapshot contract', () => {
  it('builds overdue and due-today tasks sorted by urgency and excludes ineligible items', () => {
    const owned = makeList({ id: 'l-owned', name: 'Work', isOwner: true });
    const shared = makeList({ id: 'l-shared', name: 'Shared', isOwner: false, canEdit: false });
    const archived = makeList({ id: 'l-archived', name: 'Old', isArchived: true });

    const entries = [
      {
        list: owned,
        todos: [
          makeTodo({
            id: 't-today-high',
            listId: 'l-owned',
            text: 'Today high',
            reminderAt: NOW + HOUR,
            priority: 'high',
          }),
          makeTodo({
            id: 't-today-low',
            listId: 'l-owned',
            text: 'Today low',
            reminderAt: NOW + HOUR,
            priority: 'low',
          }),
          makeTodo({
            id: 't-overdue',
            listId: 'l-owned',
            text: 'Overdue task',
            reminderAt: NOW - 2 * HOUR,
          }),
          makeTodo({
            id: 't-done',
            listId: 'l-owned',
            text: 'Done',
            completed: true,
            reminderAt: NOW - HOUR,
          }),
          makeTodo({
            id: 't-future',
            listId: 'l-owned',
            text: 'Tomorrow',
            reminderAt: NOW + 24 * HOUR,
          }),
          makeTodo({ id: 't-no-rem', listId: 'l-owned', text: 'No reminder' }),
          makeTodo({
            id: 't-parent',
            listId: 'l-owned',
            text: 'Parent',
            reminderAt: NOW + 2 * HOUR,
          }),
          makeTodo({
            id: 't-sub',
            listId: 'l-owned',
            parentId: 't-parent',
            text: 'Child',
            reminderAt: NOW - HOUR,
          }),
        ],
      },
      {
        list: shared,
        todos: [
          makeTodo({
            id: 't-shared',
            listId: 'l-shared',
            text: 'Shared task',
            reminderAt: NOW + 30 * 60 * 1000,
          }),
        ],
      },
      {
        list: archived,
        todos: [
          makeTodo({
            id: 't-archived',
            listId: 'l-archived',
            text: 'Archived task',
            reminderAt: NOW - HOUR,
          }),
        ],
      },
    ];

    const snap = buildWearTodaySnapshot(entries, { now: NOW, includeSharedLists: true });
    expect(snap.v).toBe(WEAR_SCHEMA_VERSION);
    expect(snap.isLoggedIn).toBe(true);
    expect(snap.overdueCount).toBe(1);
    expect(snap.todayCount).toBe(4);
    expect(snap.totalCount).toBe(5);
    expect(snap.tasks.map((t) => t.id)).toEqual([
      't-overdue',
      't-shared',
      't-today-high',
      't-today-low',
      't-parent',
    ]);
    expect(snap.tasks.find((t) => t.id === 't-parent')?.hasOpenSubtasks).toBe(true);
    expect(snap.tasks.find((t) => t.id === 't-shared')?.canEdit).toBe(false);

    const withoutShared = buildWearTodaySnapshot(entries, { now: NOW, includeSharedLists: false });
    expect(withoutShared.tasks.some((t) => t.id === 't-shared')).toBe(false);
    expect(withoutShared.totalCount).toBe(4);
  });

  it('returns an empty signed-out snapshot when isLoggedIn is false', () => {
    const snap = buildWearTodaySnapshot(
      [{ list: makeList(), todos: [makeTodo({ reminderAt: NOW })] }],
      {
        now: NOW,
        isLoggedIn: false,
      },
    );
    expect(snap).toEqual({
      v: WEAR_SCHEMA_VERSION,
      isLoggedIn: false,
      updatedAt: NOW,
      overdueCount: 0,
      todayCount: 0,
      totalCount: 0,
      tasks: [],
      upNextTasks: [],
      upNextCount: 0,
    });
  });

  function makeUpNextEntries() {
    const owned = makeList({ id: 'l-owned', name: 'Work', isOwner: true });
    const shared = makeList({ id: 'l-shared', name: 'Shared', isOwner: false });
    const archived = makeList({ id: 'l-archived', name: 'Archived', isArchived: true });
    const ownedTodos: TodoItem[] = [
      makeTodo({ id: 'u-overdue', listId: 'l-owned', text: 'Overdue', reminderAt: NOW - HOUR }),
      makeTodo({ id: 'u-now', listId: 'l-owned', text: 'Due now', reminderAt: NOW }),
      makeTodo({ id: 'u-done', listId: 'l-owned', completed: true, reminderAt: NOW + 2 * HOUR }),
      makeTodo({
        id: 'u-week',
        listId: 'l-owned',
        text: 'Next week',
        reminderAt: NOW + 120 * HOUR,
      }),
      makeTodo({
        id: 'u-tomorrow-low',
        listId: 'l-owned',
        priority: 'low',
        reminderAt: NOW + 24 * HOUR,
      }),
      makeTodo({
        id: 'u-tomorrow-high',
        listId: 'l-owned',
        priority: 'high',
        reminderAt: NOW + 24 * HOUR,
      }),
      makeTodo({
        id: 'u-later-today',
        listId: 'l-owned',
        text: 'Later',
        reminderAt: NOW + 2 * HOUR,
      }),
      makeTodo({ id: 'u-no-rem', listId: 'l-owned', text: 'No reminder' }),
      makeTodo({
        id: 'u-sub',
        listId: 'l-owned',
        parentId: 'u-later-today',
        reminderAt: NOW + HOUR,
      }),
    ];
    return [
      { list: owned, todos: ownedTodos },
      {
        list: shared,
        todos: [makeTodo({ id: 'u-shared', listId: 'l-shared', reminderAt: NOW + 36 * HOUR })],
      },
      {
        list: archived,
        todos: [makeTodo({ id: 'u-archived', listId: 'l-archived', reminderAt: NOW + 3 * HOUR })],
      },
    ];
  }

  it('builds upNextTasks strictly after now, sorted chronologically with labels', () => {
    const snap = buildWearTodaySnapshot(makeUpNextEntries(), {
      now: NOW,
      locale: 'en-US',
      includeSharedLists: true,
    });
    expect(snap.upNextCount).toBe(5);
    expect(snap.upNextTasks?.map((t) => t.id)).toEqual([
      'u-later-today',
      'u-tomorrow-high',
      'u-tomorrow-low',
      'u-shared',
      'u-week',
    ]);
    expect(snap.upNextTasks?.every((t) => !t.isOverdue)).toBe(true);
    expect(snap.upNextTasks?.[0].reminderLabel).toContain('Today');
    expect(snap.upNextTasks?.[1].reminderLabel).toContain('Tomorrow');
    expect(snap.upNextTasks?.[4].reminderLabel).toBeTruthy();
    expect(snap.tasks.some((t) => t.id === 'u-now' && !t.isOverdue)).toBe(true);
    expect(snap.upNextTasks?.some((t) => t.id === 'u-now')).toBe(false);
  });

  it('applies includeSharedLists and maxTasks cap to upNextTasks', () => {
    const entries = makeUpNextEntries();
    const withoutShared = buildWearTodaySnapshot(entries, {
      now: NOW,
      locale: 'en-US',
      includeSharedLists: false,
    });
    expect(withoutShared.upNextCount).toBe(4);
    expect(withoutShared.upNextTasks?.some((t) => t.id === 'u-shared')).toBe(false);

    const capped = buildWearTodaySnapshot(entries, { now: NOW, maxTasks: 2 });
    expect(capped.truncated).toBe(true);
    expect(capped.upNextCount).toBe(5);
    expect(capped.upNextTasks).toHaveLength(2);
  });

  it('caps serialized UTF-8 payload when upNextTasks alone or with tasks exceed 90 KB', () => {
    const makeBig = (prefix: string) =>
      Array.from({ length: 80 }, (_, i) => ({
        id: `${prefix}-${i}`,
        listId: 'list-1',
        text: `🚀 ${prefix} ${i} ${'x'.repeat(1200)}`,
        priority: 'medium' as const,
        recurrence: 'none',
        reminderAt: NOW + (i + 1) * 1000,
        isOverdue: false,
        listTitle: 'Work',
        canEdit: true,
      }));

    const upNextOnly = serializeWearTodaySnapshot({
      v: WEAR_SCHEMA_VERSION,
      isLoggedIn: true,
      updatedAt: NOW,
      overdueCount: 0,
      todayCount: 0,
      totalCount: 0,
      tasks: [],
      upNextTasks: makeBig('up'),
      upNextCount: 80,
    });
    expect(utf8ByteLength(upNextOnly)).toBeLessThanOrEqual(WEAR_MAX_PAYLOAD_BYTES);
    const parsedUpOnly = JSON.parse(upNextOnly);
    expect(parsedUpOnly.truncated).toBe(true);
    expect(parsedUpOnly.upNextCount).toBe(80);
    expect(parsedUpOnly.upNextTasks.length).toBeGreaterThan(0);
    expect(parsedUpOnly.upNextTasks.length).toBeLessThan(80);

    const both = serializeWearTodaySnapshot({
      v: WEAR_SCHEMA_VERSION,
      isLoggedIn: true,
      updatedAt: NOW,
      overdueCount: 0,
      todayCount: 80,
      totalCount: 80,
      tasks: makeBig('today'),
      upNextTasks: makeBig('up'),
      upNextCount: 80,
    });
    expect(utf8ByteLength(both)).toBeLessThanOrEqual(WEAR_MAX_PAYLOAD_BYTES);
    const parsedBoth = JSON.parse(both);
    expect(parsedBoth.truncated).toBe(true);
    expect(parsedBoth.tasks.length).toBeGreaterThan(0);
    expect(parsedBoth.upNextTasks.length).toBeGreaterThan(0);
    expect(parsedBoth.tasks.length).toBeLessThan(80);
    expect(parsedBoth.upNextTasks.length).toBeLessThan(80);
  });

  it('caps serialized UTF-8 payload under 100 KB and sets truncated accurately', () => {
    const bigTasks = Array.from({ length: 120 }, (_, i) => ({
      id: `task-${i}`,
      listId: 'list-1',
      // Multibyte emoji + text ensures UTF-8 byte counting (not .length) is enforced.
      text: `🚀 Task ${i} ${'x'.repeat(1200)}`,
      priority: 'medium' as const,
      recurrence: 'none',
      reminderAt: NOW + i * 1000,
      isOverdue: false,
      listTitle: 'Work',
      canEdit: true,
    }));

    const serialized = serializeWearTodaySnapshot({
      v: WEAR_SCHEMA_VERSION,
      isLoggedIn: true,
      updatedAt: NOW,
      overdueCount: 0,
      todayCount: bigTasks.length,
      totalCount: bigTasks.length,
      tasks: bigTasks,
    });

    expect(utf8ByteLength(serialized)).toBeLessThanOrEqual(WEAR_MAX_PAYLOAD_BYTES);
    const parsed = JSON.parse(serialized);
    expect(parsed.truncated).toBe(true);
    expect(parsed.totalCount).toBe(bigTasks.length);
    expect(parsed.tasks.length).toBeGreaterThan(0);
    expect(parsed.tasks.length).toBeLessThan(bigTasks.length);
  });

  it('parses valid /tasks/complete messages and rejects malformed payloads', () => {
    expect(parseWearCompleteMessage('')).toBeNull();
    expect(parseWearCompleteMessage('{bad json')).toBeNull();
    expect(parseWearCompleteMessage(JSON.stringify({ todoId: 't1' }))).toBeNull();

    const parsed = parseWearCompleteMessage(
      JSON.stringify({
        todoId: 't1',
        listId: 'l1',
        completed: true,
        at: NOW,
        opId: 'wear:l1:t1:1',
        expectedReminderAt: NOW + HOUR,
      }),
    );
    expect(parsed).toEqual({
      todoId: 't1',
      listId: 'l1',
      completed: true,
      at: NOW,
      opId: 'wear:l1:t1:1',
      expectedReminderAt: NOW + HOUR,
    });

    const outboxOp = fromWearCompleteMessage(parsed!, 'user-1');
    expect(outboxOp).toEqual({
      opId: 'wear:l1:t1:1',
      listId: 'l1',
      todoId: 't1',
      accountUserId: 'user-1',
      expectedReminderAt: NOW + HOUR,
      kind: 'complete',
      at: NOW,
      payload: {
        completed: true,
        source: 'app',
      },
    });
  });

  it('optimistically updates regular and recurring tasks locally', () => {
    const regular = makeTodo({ id: 't1', completed: false });
    const recurring = makeTodo({
      id: 't2',
      completed: false,
      recurrence: 'daily',
      reminderAt: NOW,
    });

    const afterRegular = applyWearCompletionLocally([regular, recurring], {
      todoId: 't1',
      listId: 'list-1',
      completed: true,
      at: NOW,
    });
    expect(afterRegular?.[0].completed).toBe(true);
    expect(afterRegular?.[1].completed).toBe(false);

    const afterRecurring = applyWearCompletionLocally([regular, recurring], {
      todoId: 't2',
      listId: 'list-1',
      completed: true,
      at: NOW,
    });
    expect(afterRecurring?.[1].completed).toBe(false);
    expect((afterRecurring?.[1].reminderAt ?? 0) > NOW).toBe(true);
  });
});

describe('withWearOsCompanion Expo config plugin', () => {
  it('registers :wear in settings.gradle idempotently', () => {
    const base = "rootProject.name = 'sYnX'\ninclude ':app'\n";
    const once = wearPlugin.applySettingsGradle(base);
    expect(once).toContain("include ':wear'");
    expect(once).toContain("project(':wear').projectDir = new File(settingsDir, '../wear')");
    expect(wearPlugin.applySettingsGradle(once)).toBe(once);
  });

  it('adds Kotlin Compose compiler plugin classpath idempotently', () => {
    const base = [
      'buildscript {',
      '  dependencies {',
      "    classpath('com.android.tools.build:gradle')",
      "    classpath('org.jetbrains.kotlin:kotlin-gradle-plugin')",
      '  }',
      '}',
    ].join('\n');
    const once = wearPlugin.applyProjectBuildGradle(base);
    expect(once).toContain(wearPlugin.WEAR_COMPOSE_PLUGIN_ID);
    expect(wearPlugin.applyProjectBuildGradle(once)).toBe(once);
  });

  it('adds play-services-wearable to app/build.gradle idempotently', () => {
    const base = 'dependencies {\n    implementation("androidx.core:core-ktx:1.16.0")\n}\n';
    const once = wearPlugin.applyAppBuildGradle(base);
    expect(once).toContain(wearPlugin.WEAR_PLAY_SERVICES_DEP);
    expect(wearPlugin.applyAppBuildGradle(once)).toBe(once);
  });

  it('ensures WAKE_LOCK permission without duplicating it', () => {
    const manifest = {
      manifest: { 'uses-permission': [{ $: { 'android:name': 'android.permission.VIBRATE' } }] },
    };
    const once = wearPlugin.ensureWakeLockPermission(manifest);
    const twice = wearPlugin.ensureWakeLockPermission(once);
    const wakeLocks = twice.manifest['uses-permission'].filter(
      (entry: { $?: { 'android:name'?: string } }) =>
        entry.$?.['android:name'] === 'android.permission.WAKE_LOCK',
    );
    expect(wakeLocks).toHaveLength(1);
  });

  it('registers the plugin in mobile/app.json and matching EAS Wear profiles', () => {
    expect(appJson.expo.plugins).toContain('./plugins/withWearOsCompanion');
    expect(rootEasJson).toEqual(mobileEasJson);
    expect(mobileEasJson.build['wear-preview'].android.gradleCommand).toBe(':wear:assembleRelease');
    expect(mobileEasJson.build['wear-production'].android.gradleCommand).toBe(
      ':wear:bundleRelease',
    );
  });
});

describe('wearSync mobile service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetWearSyncCache();
    mocks.platform.OS = 'android';
    mocks.isWearBridgeAvailable.mockReturnValue(true);
    mocks.getAccessToken.mockResolvedValue('token-123');
    mocks.getActiveAccountId.mockResolvedValue('user-1');
    mocks.getAgendaIncludeSharedLists.mockResolvedValue(true);
    mocks.pushTodayTasksToWatch.mockResolvedValue(true);
    mocks.clearTodayTasksOnWatch.mockResolvedValue(true);
    mocks.drainPendingWatchCompletionsNative.mockResolvedValue([]);
    mocks.consumeWatchRefreshRequestedNative.mockResolvedValue(false);
    mocks.appStateListeners = [];
    mocks.watchCompleteListener = null;
    mocks.watchRefreshListener = null;
  });

  it('pushes compact snapshot and skips redundant unchanged pushes', async () => {
    const qc = new QueryClient();
    const list = makeList({ id: 'l1', name: 'Work' });
    const todo = makeTodo({ id: 't1', listId: 'l1', text: 'Review PR', reminderAt: NOW + HOUR });
    qc.setQueryData(['lists', 'all'], [list]);
    mocks.resolveListTodos.mockResolvedValue([todo]);

    const first = await syncWearTodayTasks(qc, { now: NOW });
    expect(first).toBe(true);
    expect(mocks.pushTodayTasksToWatch).toHaveBeenCalledTimes(1);
    const pushedPayload = JSON.parse(mocks.pushTodayTasksToWatch.mock.calls[0][0]);
    expect(pushedPayload.tasks[0].id).toBe('t1');

    const second = await syncWearTodayTasks(qc, { now: NOW + 1000 });
    expect(second).toBe(false);
    expect(mocks.pushTodayTasksToWatch).toHaveBeenCalledTimes(1);

    const forced = await syncWearTodayTasks(qc, { now: NOW + 2000, force: true });
    expect(forced).toBe(true);
    expect(mocks.pushTodayTasksToWatch).toHaveBeenCalledTimes(2);
  });

  it('applies watch completion optimistically, replays, deduplicates, and falls back to offline outbox on retry', async () => {
    const qc = new QueryClient();
    const list = makeList({ id: 'l1' });
    const todo = makeTodo({ id: 't1', listId: 'l1', completed: false, reminderAt: NOW + HOUR });
    qc.setQueryData(['lists', 'all'], [list]);
    qc.setQueryData(['todos', 'l1'], [todo]);
    mocks.resolveListTodos.mockResolvedValue([todo]);
    mocks.replayOutboxOp.mockResolvedValueOnce({
      op: fromWearCompleteMessage(
        { todoId: 't1', listId: 'l1', completed: true, at: NOW, opId: 'op-1' },
        'user-1',
      ),
      status: 'applied',
      todo: { ...todo, completed: true },
    });

    const payload = JSON.stringify({
      todoId: 't1',
      listId: 'l1',
      completed: true,
      at: NOW,
      opId: 'op-1',
    });

    expect(await handleWatchCompleteMessage(payload, qc, { now: NOW })).toBe(true);
    expect(qc.getQueryData<TodoItem[]>(['todos', 'l1'])?.[0].completed).toBe(true);
    expect(mocks.reconcileOutboxOutcomes).toHaveBeenCalledTimes(1);
    expect(mocks.enqueueOfflineOutboxOp).not.toHaveBeenCalled();

    // Duplicate delivery with same opId is ignored.
    expect(await handleWatchCompleteMessage(payload, qc, { now: NOW })).toBe(false);
    expect(mocks.replayOutboxOp).toHaveBeenCalledTimes(1);

    // Network failure queues into offline outbox for replay on reconnect.
    mocks.replayOutboxOp.mockResolvedValueOnce({
      op: fromWearCompleteMessage(
        { todoId: 't2', listId: 'l1', completed: true, at: NOW, opId: 'op-2' },
        'user-1',
      ),
      status: 'retry',
    });
    const retryPayload = JSON.stringify({
      todoId: 't2',
      listId: 'l1',
      completed: true,
      at: NOW,
      opId: 'op-2',
    });
    expect(await handleWatchCompleteMessage(retryPayload, qc, { now: NOW })).toBe(true);
    expect(mocks.enqueueOfflineOutboxOp).toHaveBeenCalledTimes(1);
  });

  it('deduplicates concurrent watch completions sharing the same opId before awaiting auth', async () => {
    const qc = new QueryClient();
    const list = makeList({ id: 'l1' });
    const todo = makeTodo({ id: 't1', listId: 'l1', completed: false, reminderAt: NOW + HOUR });
    qc.setQueryData(['lists', 'all'], [list]);
    qc.setQueryData(['todos', 'l1'], [todo]);
    mocks.resolveListTodos.mockResolvedValue([todo]);

    let resolveAuth!: (value: string | null) => void;
    mocks.getActiveAccountId.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAuth = resolve;
        }),
    );
    mocks.replayOutboxOp.mockResolvedValue({
      op: fromWearCompleteMessage(
        { todoId: 't1', listId: 'l1', completed: true, at: NOW, opId: 'op-race' },
        'user-1',
      ),
      status: 'applied',
      todo: { ...todo, completed: true },
    });

    const payload = JSON.stringify({
      todoId: 't1',
      listId: 'l1',
      completed: true,
      at: NOW,
      opId: 'op-race',
    });

    const first = handleWatchCompleteMessage(payload, qc, { now: NOW });
    const second = handleWatchCompleteMessage(payload, qc, { now: NOW });
    resolveAuth('user-1');

    expect(await Promise.all([first, second])).toEqual([true, false]);
    expect(mocks.replayOutboxOp).toHaveBeenCalledTimes(1);
  });

  it('rolls back recentlyHandledOpIds if replay or fallback outbox enqueue throws unexpectedly', async () => {
    const qc = new QueryClient();
    const list = makeList({ id: 'l1' });
    const todo = makeTodo({ id: 't1', listId: 'l1', completed: false, reminderAt: NOW + HOUR });
    qc.setQueryData(['lists', 'all'], [list]);
    qc.setQueryData(['todos', 'l1'], [todo]);
    mocks.resolveListTodos.mockResolvedValue([todo]);

    const payload = JSON.stringify({
      todoId: 't1',
      listId: 'l1',
      completed: true,
      at: NOW,
      opId: 'op-rollback',
    });

    // Replay throws unexpectedly -> opId is removed so a subsequent retry runs.
    mocks.replayOutboxOp.mockRejectedValueOnce(new Error('unexpected replay boom'));
    await expect(handleWatchCompleteMessage(payload, qc, { now: NOW })).rejects.toThrow(
      'unexpected replay boom',
    );

    // Fallback enqueue throws unexpectedly -> opId is also removed for retry.
    mocks.replayOutboxOp.mockResolvedValueOnce({
      op: fromWearCompleteMessage(
        { todoId: 't1', listId: 'l1', completed: true, at: NOW, opId: 'op-rollback' },
        'user-1',
      ),
      status: 'retry',
    });
    mocks.enqueueOfflineOutboxOp.mockRejectedValueOnce(new Error('storage full'));
    await expect(handleWatchCompleteMessage(payload, qc, { now: NOW })).rejects.toThrow(
      'storage full',
    );

    // Next attempt succeeds instead of being silently deduplicated.
    mocks.replayOutboxOp.mockResolvedValueOnce({
      op: fromWearCompleteMessage(
        { todoId: 't1', listId: 'l1', completed: true, at: NOW, opId: 'op-rollback' },
        'user-1',
      ),
      status: 'applied',
      todo: { ...todo, completed: true },
    });
    expect(await handleWatchCompleteMessage(payload, qc, { now: NOW })).toBe(true);
    expect(mocks.replayOutboxOp).toHaveBeenCalledTimes(3);
  });

  it('clears watch tasks on sign-out and no-ops outside Android', async () => {
    expect(await clearWearTasksLoggedOut(NOW)).toBe(true);
    const clearedRaw = mocks.clearTodayTasksOnWatch.mock.calls[0][0];
    if (typeof clearedRaw !== 'string') {
      throw new Error('Expected serialized JSON string passed to clearTodayTasksOnWatch');
    }
    const cleared = JSON.parse(clearedRaw);
    expect(cleared.isLoggedIn).toBe(false);
    expect(cleared.tasks).toEqual([]);

    mocks.platform.OS = 'ios';
    expect(await syncWearTodayTasks(new QueryClient(), { now: NOW })).toBe(false);
    expect(await drainPendingWatchCompletions(new QueryClient(), { now: NOW })).toBe(0);
    const unsub = startWearSyncService(new QueryClient());
    expect(mocks.watchCompleteListener).toBeNull();
    unsub();
  });

  it('keeps native Wear OS manifest, Gradle config, and Data Layer paths aligned', () => {
    expect(wearGradle).toContain('applicationId = "io.christran.synx"');
    expect(wearManifest).toContain('android.permission.WAKE_LOCK');
    expect(wearManifest).toContain('com.google.android.wearable.standalone');
    expect(wearManifest).toContain('com.google.android.wearable.permission.BIND_TILE_PROVIDER');
    expect(wearManifest).toContain('SynxTasksTileService');
    expect(wearManifest).toContain('@drawable/ic_tile_preview_today');
    expect(wearManifest).toContain('SynxUpNextTileService');
    expect(wearManifest).toContain('@drawable/ic_tile_preview_up_next');
    expect(wearManifest).toContain('@string/tile_up_next_label');
    expect(wearManifest).not.toContain('"@drawable/ic_tile_preview"');
    expect(wearStrings).toContain('<string name="tile_up_next_label">sYnX Up Next</string>');
    expect(wearProguard).toContain('io.christran.synx.wearapp.tile.SynxUpNextTileService');
    expect(wearModels).toContain('val upNextTasks: List<WearTaskItem> = emptyList()');
    expect(wearModels).toContain('val upNextCount: Int = 0');
    expect(wearRepo).toContain('SynxUpNextTileService::class.java');
    expect(wearRepo).toContain('snapshot.upNextTasks');
    const tilePreviewAssets = Object.keys(
      import.meta.glob('../mobile/wear/src/main/res/drawable*/ic_tile_preview*'),
    ).sort();
    expect(tilePreviewAssets).toEqual([
      '../mobile/wear/src/main/res/drawable-nodpi/ic_tile_preview_today.png',
      '../mobile/wear/src/main/res/drawable-nodpi/ic_tile_preview_up_next.png',
    ]);
    expect(wearManifest).toContain('android:icon="@mipmap/ic_launcher_wear"');
    expect(wearManifest).toContain('android:roundIcon="@mipmap/ic_launcher_wear_round"');
    expect(wearManifest).not.toContain('@drawable/ic_launcher_wear');
    expect(wearAdaptiveIcon).toContain('@color/ic_launcher_background');
    expect(wearAdaptiveIcon).toContain('@mipmap/ic_launcher_wear_foreground');
    expect(wearAdaptiveRoundIcon).toContain('@mipmap/ic_launcher_wear_foreground');
    expect(wearColors).toContain('#0F172A');

    for (const p of [WEAR_TODAY_PATH, WEAR_COMPLETE_PATH, WEAR_REFRESH_PATH]) {
      expect(wearModels).toContain(`"${p}"`);
      expect(phoneModule).toContain(`"${p}"`);
    }
  });

  it('splits WEAR_APP_VERSION out from MOBILE_APP_VERSION and wires Gradle to read it', () => {
    expect(WEAR_APP_VERSION).toBe('1.1.0');
    expect(WEAR_VERSION).toBe(`v${WEAR_APP_VERSION}`);
    expect(WEAR_APP_VERSION).not.toBe(MOBILE_APP_VERSION);
    expect(wearGradle).toContain('../src/shared/wear-version.ts');
    expect(wearGradle).toContain('../../shared/wear-version.ts');
    expect(wearGradle).toContain('WEAR_APP_VERSION');
    expect(wearGradle).not.toContain('MOBILE_APP_VERSION');
    expect(wearGradle).toContain('return "1.0.0"');
  });

  it('registers the headless Wear background task and drains completions with widget + watch refresh', async () => {
    expect(mocks.headlessTasks.has(WEAR_BACKGROUND_SYNC_TASK)).toBe(true);
    expect(mobileAppEntry).toContain('registerWearBackgroundSyncTask()');

    const todo = makeTodo({ id: 't-bg', listId: 'l-bg', reminderAt: NOW + HOUR });
    const list = makeList({ id: 'l-bg', name: 'Personal' });
    mocks.callMobileApi.mockResolvedValueOnce({ data: { lists: [list], todos: [] } });
    mocks.resolveListTodos.mockResolvedValue([todo]);
    mocks.drainPendingWatchCompletionsNative.mockResolvedValueOnce([
      JSON.stringify({
        todoId: 't-bg',
        listId: 'l-bg',
        completed: true,
        at: NOW,
        opId: 'op-bg-1',
      }),
    ]);
    mocks.replayOutboxOp.mockResolvedValueOnce({
      op: fromWearCompleteMessage(
        { todoId: 't-bg', listId: 'l-bg', completed: true, at: NOW, opId: 'op-bg-1' },
        'user-1',
      ),
      status: 'applied',
      todo: { ...todo, completed: true },
    });

    const taskRunner = mocks.headlessTasks.get(WEAR_BACKGROUND_SYNC_TASK)!();
    await taskRunner();

    expect(mocks.drainPendingWatchCompletionsNative).toHaveBeenCalledTimes(1);
    expect(mocks.replayOutboxOp).toHaveBeenCalledTimes(1);
    expect(mocks.syncAllWidgets).toHaveBeenCalledWith(undefined, undefined, 'user-1');
    // Only the forced push inside handleWatchCompleteMessage fires (no redundant trailing push).
    expect(mocks.pushTodayTasksToWatch).toHaveBeenCalledTimes(1);

    // Refresh-only / manual wake (processed === 0) still pushes a fresh snapshot.
    mocks.drainPendingWatchCompletionsNative.mockResolvedValueOnce([]);
    mocks.pushTodayTasksToWatch.mockClear();
    mocks.syncAllWidgets.mockClear();
    await runWearBackgroundSync();
    expect(mocks.syncAllWidgets).toHaveBeenCalledWith(undefined, undefined, 'user-1');
    expect(mocks.pushTodayTasksToWatch).toHaveBeenCalledTimes(1);

    // Non-Android platforms no-op cleanly.
    mocks.platform.OS = 'ios';
    mocks.drainPendingWatchCompletionsNative.mockClear();
    mocks.syncAllWidgets.mockClear();
    await runWearBackgroundSync();
    expect(mocks.drainPendingWatchCompletionsNative).not.toHaveBeenCalled();
    expect(mocks.syncAllWidgets).not.toHaveBeenCalled();
  });

  it('serializes overlapping runWearBackgroundSync triggers and performs a follow-up drain pass', async () => {
    let releaseFirstDrain!: (payloads: string[]) => void;
    mocks.drainPendingWatchCompletionsNative
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseFirstDrain = resolve;
          }),
      )
      .mockResolvedValueOnce([]);
    mocks.callMobileApi.mockResolvedValue({ data: { lists: [], todos: [] } });

    const first = runWearBackgroundSync();
    const second = runWearBackgroundSync();

    releaseFirstDrain([]);
    await Promise.all([first, second]);

    expect(mocks.drainPendingWatchCompletionsNative).toHaveBeenCalledTimes(2);
    expect(mocks.syncAllWidgets).toHaveBeenCalledTimes(2);
  });

  it('triggers Android 12+ safe WorkManager background sync from SynxWearListenerService', () => {
    expect(phoneListenerService).toContain('WearBridgeStorage.enqueueCompletion');
    expect(phoneListenerService).toContain('WearBridgeStorage.markRefreshRequested');
    expect(phoneListenerService).toContain('SynxWearModule.shouldHandleInBackground');
    expect(phoneListenerService).toContain('WearSyncBackgroundScheduler.enqueueSync');
    expect(phoneModule).toContain('fun shouldHandleInBackground');
    expect(phoneModule).toContain('isAppInForeground');
    expect(phoneBgScheduler).toContain(`HEADLESS_TASK_NAME = "${WEAR_BACKGROUND_SYNC_TASK}"`);
    expect(phoneBgScheduler).toContain('ExistingWorkPolicy.APPEND_OR_REPLACE');
    expect(phoneBgScheduler).toContain('BackgroundServiceStartNotAllowedException');
    expect(phoneSyncWorker).toContain('HeadlessJsTaskContext');
    expect(phoneSyncWorker).toContain('HeadlessJsTaskConfig');
    expect(phoneWearBuildGradle).toContain('androidx.work:work-runtime-ktx:2.10.5');
    expect(phoneWearBuildGradle).toContain('com.facebook.react:react-android');
  });
});
