import { beforeEach, describe, expect, it, vi } from 'vitest';
import { collectText, findAll, findFirst } from './helpers/jsxTree';
import type { TimeStatsResponse } from '../shared/time-stats';

const mocks = vi.hoisted(() => {
  Object.defineProperty(globalThis, '__DEV__', {
    value: false,
    configurable: true,
    writable: true,
  });
  const isZeroArgFn = (value: unknown): value is () => unknown => typeof value === 'function';
  const isUnaryFn = (value: unknown): value is (prev: unknown) => unknown =>
    typeof value === 'function';
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };

  let stateIndex = 0;
  const stateValues: unknown[] = [];
  const resetStates = () => {
    stateIndex = 0;
    stateValues.length = 0;
  };
  const useState = (init: unknown) => {
    const idx = stateIndex++;
    if (!(idx in stateValues)) {
      stateValues[idx] = isZeroArgFn(init) ? init() : init;
    }
    const setState = (next: unknown) => {
      stateValues[idx] = isUnaryFn(next) ? next(stateValues[idx]) : next;
    };
    return [stateValues[idx], setState];
  };

  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState,
    useEffect: vi.fn(),
  };
  react.default = react;

  const View = function View() {
    return null;
  };
  const Text = function Text() {
    return null;
  };
  const ScrollView = function ScrollView() {
    return null;
  };
  const TouchableOpacity = function TouchableOpacity() {
    return null;
  };
  const ActivityIndicator = function ActivityIndicator() {
    return null;
  };
  const IconMock = function IconMock() {
    return null;
  };
  const SvgMock = function SvgMock() {
    return null;
  };

  const useTimeStats = vi.fn();
  const getPermissionsAsync = vi.fn();
  const scheduleNotificationAsync = vi.fn();
  const cancelScheduledNotificationAsync = vi.fn();
  const dismissNotificationAsync = vi.fn();

  return {
    jsxRuntime,
    react,
    resetStates,
    View,
    Text,
    ScrollView,
    TouchableOpacity,
    ActivityIndicator,
    IconMock,
    SvgMock,
    useTimeStats,
    getPermissionsAsync,
    scheduleNotificationAsync,
    cancelScheduledNotificationAsync,
    dismissNotificationAsync,
  };
});

vi.mock('react', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('react-native', () => ({
  Alert: { alert: vi.fn() },
  View: mocks.View,
  Text: mocks.Text,
  ScrollView: mocks.ScrollView,
  TouchableOpacity: mocks.TouchableOpacity,
  ActivityIndicator: mocks.ActivityIndicator,
  StyleSheet: {
    create: <T>(styles: T) => styles,
    hairlineWidth: 1,
  },
}));
vi.mock('react-native-svg', () => ({
  default: mocks.SvgMock,
  G: mocks.SvgMock,
  Rect: mocks.SvgMock,
  Text: mocks.SvgMock,
}));
vi.mock('lucide-react-native', () => ({
  ArrowLeft: mocks.IconMock,
  Download: mocks.IconMock,
  Check: mocks.IconMock,
  Square: mocks.IconMock,
}));
vi.mock('expo-haptics', () => ({
  notificationAsync: vi.fn(),
  NotificationFeedbackType: { Success: 'success' },
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('expo-notifications', () => ({
  getPermissionsAsync: mocks.getPermissionsAsync,
  scheduleNotificationAsync: mocks.scheduleNotificationAsync,
  cancelScheduledNotificationAsync: mocks.cancelScheduledNotificationAsync,
  dismissNotificationAsync: mocks.dismissNotificationAsync,
}));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    hapticsEnabled: true,
    theme: {
      accent: '#6366f1',
      background: '#0f172a',
      border: '#334155',
      cardBg: '#1e293b',
      cardBorder: '#334155',
      danger: '#ef4444',
      success: '#10b981',
      surface: '#1e293b',
      text: '#f8fafc',
      textSecondary: '#cbd5e1',
      warning: '#f59e0b',
    },
  }),
}));
vi.mock('../mobile/src/hooks/useResponsiveLayout', () => ({
  useResponsiveLayout: () => ({
    width: 390,
    height: 844,
    isTwoPane: false,
    isWideTablet: false,
    isTabletop: false,
    paneGap: 0,
    hinge: null,
  }),
}));
vi.mock('../mobile/src/hooks/useTimeStats', () => ({
  useTimeStats: mocks.useTimeStats,
}));
vi.mock('../mobile/src/utils/exportCompletions', () => ({
  exportCompletionsCsv: vi.fn(async () => ({ status: 'empty', message: 'No data' })),
}));

import { TimeInsightsPane } from '../mobile/src/components/TimeInsightsPane';
import { StickyActiveTimerBar } from '../mobile/src/components/StickyActiveTimerBar';
import {
  clearAllActiveTimerNotifications,
  syncActiveTimerNotifications,
} from '../mobile/src/services/activeTimerNotification';

function makeStats(overrides: Partial<TimeStatsResponse> = {}): TimeStatsResponse {
  return {
    range: '7d',
    timeZone: 'UTC',
    listId: null,
    summary: {
      totalSeconds: 5400,
      timedCount: 3,
      untimedCount: 1,
      avgSessionSeconds: 1800,
      longestSessionSeconds: 2400,
      activeDays: 2,
      currentStreakDays: 2,
      previousPeriodTotalSeconds: 3600,
    },
    dailySeries: [
      { date: '2026-06-14', totalSeconds: 1800, timedCount: 1, untimedCount: 0 },
      { date: '2026-06-15', totalSeconds: 3600, timedCount: 2, untimedCount: 1 },
    ],
    byList: [
      { listId: 'l1', listName: 'Work', totalSeconds: 5400, timedCount: 3, sharePercent: 100 },
    ],
    estimateAccuracy: {
      comparedCount: 2,
      onTargetCount: 1,
      underCount: 0,
      overCount: 1,
      avgDeltaPercent: 10,
    },
    topTasks: [
      {
        todoId: 't1',
        taskText: 'Ship feature',
        listId: 'l1',
        listName: 'Work',
        totalSeconds: 3600,
        timedCount: 2,
      },
    ],
    ...overrides,
  };
}

describe('mobile Time Insights & Sticky Timer (#393)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mocks.resetStates();
    await clearAllActiveTimerNotifications();
  });

  it('renders TimeInsightsPane KPIs, period delta, and switches range on press', () => {
    mocks.useTimeStats.mockReturnValue({
      data: makeStats(),
      isLoading: false,
      error: null,
    });

    const tree = TimeInsightsPane({ onBack: vi.fn(), onSelectList: vi.fn() });
    const text = collectText(tree);
    expect(text).toContain('Time Insights');
    expect(text).toContain('1h 30m');
    expect(text).toContain('+50% vs prior');
    expect(text).toContain('2 d');
    expect(text).toContain('Ship feature');

    const range30Btn = findFirst(tree, (n) => n.props.accessibilityLabel === 'Range 30D');
    expect(range30Btn).toBeTruthy();
    const range30Press = range30Btn?.props.onPress;
    expect(typeof range30Press).toBe('function');
    if (typeof range30Press === 'function') Reflect.apply(range30Press, undefined, []);
  });

  it('renders empty and untimed states cleanly in TimeInsightsPane', () => {
    mocks.useTimeStats.mockReturnValue({
      data: makeStats({
        summary: {
          totalSeconds: 0,
          timedCount: 0,
          untimedCount: 0,
          avgSessionSeconds: 0,
          longestSessionSeconds: 0,
          activeDays: 0,
          currentStreakDays: 0,
          previousPeriodTotalSeconds: 0,
        },
        dailySeries: [],
        byList: [],
        topTasks: [],
      }),
      isLoading: false,
      error: null,
    });

    const emptyTree = TimeInsightsPane({});
    expect(collectText(emptyTree)).toContain('No completed tasks in this range');

    mocks.resetStates();
    mocks.useTimeStats.mockReturnValue({
      data: makeStats({
        summary: {
          totalSeconds: 0,
          timedCount: 0,
          untimedCount: 4,
          avgSessionSeconds: 0,
          longestSessionSeconds: 0,
          activeDays: 0,
          currentStreakDays: 0,
          previousPeriodTotalSeconds: 0,
        },
        byList: [],
        topTasks: [],
      }),
      isLoading: false,
      error: null,
    });

    const untimedTree = TimeInsightsPane({});
    expect(collectText(untimedTree).replace(/\s+/g, ' ')).toContain('4 untimed completions');
  });

  it('renders StickyActiveTimerBar with Complete, Stop, and +N more pill', () => {
    const onComplete = vi.fn();
    const onStop = vi.fn();
    const onOpenTask = vi.fn();
    const now = Date.now();
    const timers = [
      { id: 't1', listId: 'l1', text: 'Primary task', startedAt: now - 125_000, completed: false },
      { id: 't2', listId: 'l1', text: 'Second task', startedAt: now - 60_000, completed: false },
    ];

    const tree = StickyActiveTimerBar({
      runningTimers: timers,
      onComplete,
      onStop,
      onOpenTask,
    });
    const text = collectText(tree);
    expect(text).toContain('Primary task');
    expect(text.replace(/\s+/g, ' ')).toContain('+ 1 more');

    const stopBtn = findFirst(tree, (n) => n.props.accessibilityLabel === 'Stop timer');
    const completeBtn = findFirst(tree, (n) => n.props.accessibilityLabel === 'Complete task');
    const openBtns = findAll(
      tree,
      (n) => n.props.accessibilityLabel === 'Open active timer task Primary task',
    );
    expect(stopBtn).toBeTruthy();
    expect(completeBtn).toBeTruthy();
    expect(openBtns.length).toBeGreaterThan(0);

    const stopPress = stopBtn?.props.onPress;
    const completePress = completeBtn?.props.onPress;
    const openPress = openBtns[0]?.props.onPress;
    expect(typeof stopPress).toBe('function');
    expect(typeof completePress).toBe('function');
    expect(typeof openPress).toBe('function');
    if (typeof stopPress === 'function') Reflect.apply(stopPress, undefined, []);
    if (typeof completePress === 'function') Reflect.apply(completePress, undefined, []);
    if (typeof openPress === 'function') Reflect.apply(openPress, undefined, []);
    expect(onStop).toHaveBeenCalledWith(timers[0]);
    expect(onComplete).toHaveBeenCalledWith(timers[0]);
    expect(onOpenTask).toHaveBeenCalledWith(timers[0]);
  });

  it('schedules and cancels activeTimerNotification and fails gracefully without permissions', async () => {
    mocks.getPermissionsAsync.mockResolvedValue({ status: 'denied' });
    await syncActiveTimerNotifications([
      { id: 't1', listId: 'l1', text: 'Blocked', startedAt: Date.now() },
    ]);
    expect(mocks.scheduleNotificationAsync).not.toHaveBeenCalled();

    mocks.getPermissionsAsync.mockResolvedValue({ status: 'granted' });
    await syncActiveTimerNotifications([
      { id: 't1', listId: 'l1', text: 'Focus', startedAt: Date.now() },
    ]);
    expect(mocks.scheduleNotificationAsync).toHaveBeenCalledTimes(1);

    await syncActiveTimerNotifications([]);
    expect(mocks.cancelScheduledNotificationAsync).toHaveBeenCalledWith('active-timer:t1');
    expect(mocks.dismissNotificationAsync).toHaveBeenCalledWith('active-timer:t1');
  });
});
