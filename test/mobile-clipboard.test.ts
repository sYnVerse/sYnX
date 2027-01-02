import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findFirst, collectText } from './helpers/jsxTree';
import type { UpdateState } from '../mobile/src/services/updates';

const mocks = vi.hoisted(() => {
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };

  const isInitializer = <T>(value: T | (() => T)): value is () => T => typeof value === 'function';
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: <T>(initial: T | (() => T)) => [
      isInitializer(initial) ? initial() : initial,
      vi.fn(),
    ],
    useEffect: () => {},
    useSyncExternalStore: <T>(
      _subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => T,
    ) => getSnapshot(),
    useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
    useMemo: <T>(fn: () => T) => fn(),
    useRef: <T>(initial: T) => ({ current: initial }),
  };
  react.default = react;

  const setStringAsync = vi.fn<(text: string) => Promise<boolean>>().mockResolvedValue(true);
  const impactAsync = vi.fn().mockResolvedValue(undefined);
  const notificationAsync = vi.fn().mockResolvedValue(undefined);
  const showSuccess = vi.fn();
  const showError = vi.fn();

  const deviceMock = {
    manufacturer: 'Google' as string | null,
    modelName: 'Pixel 8' as string | null,
    osName: 'Android' as string | null,
    osVersion: '14' as string | null,
  };

  let hapticsEnabled = true;
  const setHapticsEnabled = (val: boolean) => {
    hapticsEnabled = val;
  };
  const getHapticsEnabled = () => hapticsEnabled;

  const View = function View() {
    return null;
  };
  const Text = function Text() {
    return null;
  };
  const TextInput = function TextInput() {
    return null;
  };
  const TouchableOpacity = function TouchableOpacity() {
    return null;
  };
  const ScrollView = function ScrollView() {
    return null;
  };
  const ActivityIndicator = function ActivityIndicator() {
    return null;
  };
  const IconMock = function IconMock() {
    return null;
  };

  const reactNative = {
    View,
    Text,
    TextInput,
    TouchableOpacity,
    ScrollView,
    ActivityIndicator,
    Platform: { OS: 'android' as 'android' | 'ios' | 'web' },
    Share: { share: vi.fn().mockResolvedValue({ action: 'sharedAction' }) },
    Alert: { alert: vi.fn() },
    Linking: { openURL: vi.fn().mockResolvedValue(true) },
    Keyboard: { dismiss: vi.fn() },
    StyleSheet: {
      create: <T>(styles: T) => styles,
    },
  };

  return {
    jsx,
    jsxRuntime,
    react,
    setStringAsync,
    impactAsync,
    notificationAsync,
    showSuccess,
    showError,
    deviceMock,
    setHapticsEnabled,
    getHapticsEnabled,
    reactNative,
    IconMock,
  };
});

vi.mock('react', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('react-native', () => mocks.reactNative);

vi.mock('expo-localization', () => ({
  getCalendars: () => [{ uses24hourClock: null }],
}));
vi.mock('expo-speech-recognition', () => ({
  ExpoSpeechRecognitionModule: {
    isRecognitionAvailable: vi.fn(() => false),
    requestPermissionsAsync: vi.fn(async () => ({ granted: false })),
    start: vi.fn(),
    stop: vi.fn(),
    abort: vi.fn(),
  },
  useSpeechRecognitionEvent: vi.fn(),
}));
vi.mock('expo-clipboard', () => ({
  setStringAsync: mocks.setStringAsync,
}));

vi.mock('expo-device', () => mocks.deviceMock);

vi.mock('expo-haptics', () => ({
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
  impactAsync: mocks.impactAsync,
  notificationAsync: mocks.notificationAsync,
}));

vi.mock('lucide-react-native', () => ({
  AlertTriangle: mocks.IconMock,
  CalendarClock: mocks.IconMock,
  Check: mocks.IconMock,
  ChevronDown: mocks.IconMock,
  Copy: mocks.IconMock,
  ExternalLink: mocks.IconMock,
  Eye: mocks.IconMock,
  Mic: mocks.IconMock,
  MicOff: mocks.IconMock,
  Lock: mocks.IconMock,
  Play: mocks.IconMock,
  Plus: mocks.IconMock,
  RefreshCw: mocks.IconMock,
  RotateCcw: mocks.IconMock,
  Sparkles: mocks.IconMock,
  Trash2: mocks.IconMock,
  Users: mocks.IconMock,
  X: mocks.IconMock,
}));

vi.mock('@tanstack/react-query', () => ({
  skipToken: Symbol('skipToken'),
  useQuery: () => ({ data: undefined }),
  useQueryClient: () => ({}),
}));

vi.mock('../mobile/src/services/widgetSync', () => ({
  refreshWidgetsWithDiagnostics: vi.fn(),
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

vi.mock('@expo/ui/community/datetime-picker', () => ({
  DateTimePicker: () => null,
}));

vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    hapticsEnabled: mocks.getHapticsEnabled(),
    theme: {
      surface: '#ffffff',
      cardBg: '#ffffff',
      cardBorder: '#e2e8f0',
      inputBg: '#f8fafc',
      inputBorder: '#cbd5e1',
      textPrimary: '#0f172a',
      textSecondary: '#475569',
      textMuted: '#64748b',
      accent: '#6366f1',
      accentLight: '#eef2ff',
      danger: '#ef4444',
      badgeSuccessBg: '#dcfce7',
      badgeSuccessBorder: '#86efac',
      badgeSuccessFg: '#166534',
    },
  }),
}));

vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({
    showSuccess: mocks.showSuccess,
    showError: mocks.showError,
  }),
}));

vi.mock('../mobile/src/context/PushPromptContext', () => ({
  usePushPrompt: () => ({
    maybeAskOnReminder: vi.fn(),
  }),
}));

vi.mock('../mobile/src/hooks/useQuickAddPreferences', () => ({
  useQuickAddPreferences: () => false,
}));

vi.mock('../mobile/src/hooks/useListMutations', () => ({
  useListMutations: () => ({
    shareModeMutation: { mutate: vi.fn() },
  }),
}));

vi.mock('../mobile/src/api/client', () => ({
  apiClient: {
    get: vi.fn().mockResolvedValue({ data: null }),
  },
}));

vi.mock('../mobile/src/services/updates', () => ({
  checkForUpdate: vi.fn().mockResolvedValue({ hasUpdate: false }),
  readUpdateLogDiagnostics: vi.fn().mockResolvedValue([]),
  formatShortId: (val: string | null | undefined, fallback = 'None') =>
    val ? val.slice(0, 8) : fallback,
}));

vi.mock('../mobile/src/components/MobileModal', () => ({
  MobileModal: ({ visible, children }: { visible: boolean; children: unknown }) =>
    visible ? mocks.jsx('MobileModal', { children }) : null,
}));

vi.mock('../mobile/src/components/ChangelogModal', () => ({
  ChangelogModal: () => null,
}));

vi.mock('../mobile/src/components/WelcomeTutorialModal', () => ({
  WelcomeTutorialModal: () => null,
}));

import {
  copyToClipboard,
  formatAppDiagnostics,
  getDeviceDiagnostics,
} from '../mobile/src/utils/clipboard';
import { ShareListModal } from '../mobile/src/components/ShareListModal';
import { TaskModal } from '../mobile/src/components/TaskModal';
import { AboutSettingsSection } from '../mobile/src/components/settings/AboutSettingsSection';

const baseUpdateState: UpdateState = {
  isEnabled: true,
  isChecking: false,
  isDownloading: false,
  isUpdateAvailable: false,
  isUpdatePending: false,
  isRollBackToEmbedded: false,
  isEmergencyLaunch: false,
  isEmbeddedLaunch: true,
  lastCheckedAt: null,
  updateError: null,
  runtimeVersion: '5.2.0-rt1',
  updateId: null,
  pendingUpdateId: null,
  skippedOtaUpdateId: null,
  skippedOtaUpdateLoaded: true,
  channel: 'production',
  nativeAppVersion: '5.2.0',
  nativeBuildVersion: '42',
  nativeUpdate: {
    isUpdateRequired: false,
    isBlocking: false,
    reason: null,
    message: null,
    downloadUrl: 'https://synx.christran.io/download/android',
    latestVersion: null,
    latestBuildVersion: null,
    latestRuntimeVersion: null,
    playStoreUrl: null,
    appStoreId: null,
    iosDownloadUrl: null,
    androidPackageId: null,
    isDismissed: false,
    fromServer: false,
  },
};

describe('Issue #373 mobile clipboard copy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.setHapticsEnabled(true);
    mocks.setStringAsync.mockResolvedValue(true);
    mocks.deviceMock.manufacturer = 'Google';
    mocks.deviceMock.modelName = 'Pixel 8';
    mocks.deviceMock.osName = 'Android';
    mocks.deviceMock.osVersion = '14';
  });

  describe('copyToClipboard', () => {
    it('copies text, triggers light haptic, and shows labeled success toast', async () => {
      const result = await copyToClipboard('https://synx.christran.io/list/123', {
        label: 'Link',
        hapticsEnabled: true,
        showSuccess: mocks.showSuccess,
        showError: mocks.showError,
      });

      expect(result).toBe(true);
      expect(mocks.setStringAsync).toHaveBeenCalledWith('https://synx.christran.io/list/123');
      expect(mocks.impactAsync).toHaveBeenCalledWith('light');
      expect(mocks.showSuccess).toHaveBeenCalledWith('Link copied');
      expect(mocks.showError).not.toHaveBeenCalled();
    });

    it('uses default message when label is omitted and skips haptic when hapticsEnabled is false', async () => {
      const result = await copyToClipboard('Buy milk', {
        hapticsEnabled: false,
        showSuccess: mocks.showSuccess,
      });

      expect(result).toBe(true);
      expect(mocks.setStringAsync).toHaveBeenCalledWith('Buy milk');
      expect(mocks.impactAsync).not.toHaveBeenCalled();
      expect(mocks.showSuccess).toHaveBeenCalledWith('Copied to clipboard');
    });

    it('returns false and does not call Clipboard for empty or whitespace text', async () => {
      expect(await copyToClipboard('')).toBe(false);
      expect(await copyToClipboard('   \n\t  ')).toBe(false);
      expect(mocks.setStringAsync).not.toHaveBeenCalled();
      expect(mocks.impactAsync).not.toHaveBeenCalled();
    });

    it('catches setStringAsync errors, triggers error haptic, and calls showError', async () => {
      mocks.setStringAsync.mockRejectedValueOnce(new Error('Clipboard unavailable'));

      const result = await copyToClipboard('Secret task', {
        hapticsEnabled: true,
        showSuccess: mocks.showSuccess,
        showError: mocks.showError,
      });

      expect(result).toBe(false);
      expect(mocks.notificationAsync).toHaveBeenCalledWith('error');
      expect(mocks.showError).toHaveBeenCalledWith("Couldn't copy to clipboard");
      expect(mocks.showSuccess).not.toHaveBeenCalled();
    });

    it('returns false, triggers error haptic, and calls showError when setStringAsync resolves to false', async () => {
      mocks.setStringAsync.mockResolvedValueOnce(false);

      const result = await copyToClipboard('Secret task', {
        hapticsEnabled: true,
        showSuccess: mocks.showSuccess,
        showError: mocks.showError,
      });

      expect(result).toBe(false);
      expect(mocks.notificationAsync).toHaveBeenCalledWith('error');
      expect(mocks.impactAsync).not.toHaveBeenCalled();
      expect(mocks.showError).toHaveBeenCalledWith("Couldn't copy to clipboard");
      expect(mocks.showSuccess).not.toHaveBeenCalled();
    });
  });

  describe('formatAppDiagnostics & getDeviceDiagnostics', () => {
    it('formats embedded bundle diagnostics with device and OS info', () => {
      const text = formatAppDiagnostics({
        appVersion: '5.2.0',
        nativeAppVersion: '5.2.0',
        nativeBuildVersion: '42',
        channel: 'production',
        runtimeVersion: '5.2.0-rt1',
        isEmbeddedLaunch: true,
        updateId: null,
        isEmergencyLaunch: false,
        device: {
          manufacturer: 'Google',
          modelName: 'Pixel 8',
          osName: 'Android',
          osVersion: '14',
        },
      });

      expect(text).toContain('App Version: 5.2.0');
      expect(text).toContain('Native Binary: 5.2.0 (42)');
      expect(text).toContain('Release Channel: production');
      expect(text).toContain('Runtime Version: 5.2.0-rt1');
      expect(text).toContain('Active Update: Embedded Bundle');
      expect(text).toContain('Device: Google Pixel 8 (Android 14)');
      expect(text).not.toContain('Safe Mode');
    });

    it('formats OTA update and Safe Mode when isEmergencyLaunch is true', () => {
      const text = formatAppDiagnostics({
        appVersion: '5.2.0',
        isEmbeddedLaunch: false,
        updateId: 'update-abc12345',
        isEmergencyLaunch: true,
        device: {
          manufacturer: 'Apple',
          modelName: 'iPhone 15',
          osName: 'iOS',
          osVersion: '17.5',
        },
      });

      expect(text).toContain('Active Update: OTA (update-abc12345)');
      expect(text).toContain('Safe Mode:');
      expect(text).toContain('Device: Apple iPhone 15 (iOS 17.5)');
    });

    it('gracefully omits missing or unknown device fields', () => {
      const text = formatAppDiagnostics({
        appVersion: '5.2.0',
        isEmbeddedLaunch: true,
        device: {
          manufacturer: null,
          modelName: 'unknown',
          osName: null,
          osVersion: null,
        },
      });

      expect(text).not.toContain('Device:');
      expect(text).not.toContain('unknown');
    });

    it('reads device diagnostics safely', () => {
      const diag = getDeviceDiagnostics();
      expect(diag).toEqual({
        manufacturer: 'Google',
        modelName: 'Pixel 8',
        osName: 'Android',
        osVersion: '14',
      });
    });

    it('returns {} when accessing a Device property throws', () => {
      const originalDescriptor = Object.getOwnPropertyDescriptor(mocks.deviceMock, 'manufacturer');
      Object.defineProperty(mocks.deviceMock, 'manufacturer', {
        configurable: true,
        get() {
          throw new Error('Native Device module unavailable');
        },
      });
      try {
        expect(getDeviceDiagnostics()).toEqual({});
      } finally {
        if (originalDescriptor) {
          Object.defineProperty(mocks.deviceMock, 'manufacturer', originalDescriptor);
        }
      }
    });
  });

  describe('Component wiring', () => {
    const callProp = (
      el: { props: Record<string, unknown> } | null,
      propName: string,
      ...args: unknown[]
    ): unknown => {
      const fn = el?.props[propName];
      expect(typeof fn, propName).toBe('function');
      return typeof fn === 'function' ? Reflect.apply(fn, undefined, args) : undefined;
    };

    it('ShareListModal copies public list link and shows Link copied toast', async () => {
      const tree = ShareListModal({
        visible: true,
        list: {
          id: 'list-99',
          name: 'Groceries',
          ownerId: 'u-1',
          createdAt: 1000,
          shareMode: 'public_read',
          isOwner: true,
          canEdit: true,
        },
        onClose: vi.fn(),
      });

      const copyBtn = findFirst(tree, (el) => el.props?.accessibilityLabel === 'Copy link');
      expect(copyBtn).not.toBeNull();
      expect(collectText(copyBtn)).toContain('Copy Link');

      await callProp(copyBtn, 'onPress');

      expect(mocks.setStringAsync).toHaveBeenCalledWith('https://synx.christran.io/list/list-99');
      expect(mocks.showSuccess).toHaveBeenCalledWith('Link copied');
      await expect(
        copyToClipboard('https://synx.christran.io/list/list-99', {
          label: 'Link',
          hapticsEnabled: false,
          showSuccess: mocks.showSuccess,
          showError: mocks.showError,
        }),
      ).resolves.toBe(true);
    });

    it('TaskModal shows Copy task text button when editing with text and copies on press', async () => {
      const editTree = TaskModal({
        visible: true,
        onClose: vi.fn(),
        onSave: vi.fn(),
        isEditing: true,
        taskId: 'todo-1',
        initialText: '  Submit expense report  ',
      });

      const copyBtn = findFirst(
        editTree,
        (el) => el.props?.accessibilityLabel === 'Copy task text',
      );
      expect(copyBtn).not.toBeNull();

      callProp(copyBtn, 'onPress');
      await Promise.resolve();
      await Promise.resolve();

      expect(mocks.setStringAsync).toHaveBeenCalledWith('Submit expense report');
      expect(mocks.showSuccess).toHaveBeenCalledWith('Task copied');
      await expect(
        copyToClipboard('Submit expense report', {
          label: 'Task',
          hapticsEnabled: false,
          showSuccess: mocks.showSuccess,
          showError: mocks.showError,
        }),
      ).resolves.toBe(true);

      const newTree = TaskModal({
        visible: true,
        onClose: vi.fn(),
        onSave: vi.fn(),
        isEditing: false,
        initialText: 'Draft text',
      });
      const hiddenCopyBtn = findFirst(
        newTree,
        (el) => el.props?.accessibilityLabel === 'Copy task text',
      );
      expect(hiddenCopyBtn).toBeNull();

      const whitespaceTree = TaskModal({
        visible: true,
        onClose: vi.fn(),
        onSave: vi.fn(),
        isEditing: true,
        taskId: 'todo-2',
        initialText: '   ',
      });
      const hiddenWhitespaceBtn = findFirst(
        whitespaceTree,
        (el) => el.props?.accessibilityLabel === 'Copy task text',
      );
      expect(hiddenWhitespaceBtn).toBeNull();
    });

    it('AboutSettingsSection copies formatted diagnostics on Copy Diagnostics press', async () => {
      const tree = AboutSettingsSection({
        updateState: baseUpdateState,
        reloadingUpdate: false,
        onApplyUpdate: vi.fn(),
        triggerImpact: vi.fn(),
      });

      const copyBtn = findFirst(tree, (el) => el.props?.accessibilityLabel === 'Copy diagnostics');
      expect(copyBtn).not.toBeNull();
      expect(collectText(copyBtn)).toContain('Copy Diagnostics');

      callProp(copyBtn, 'onPress');
      await vi.waitFor(() => {
        expect(mocks.setStringAsync).toHaveBeenCalledTimes(1);
      });
      const copiedText = mocks.setStringAsync.mock.calls[0][0];
      expect(copiedText).toContain('5.2.0');
      expect(copiedText).toContain('production');
      expect(copiedText).toContain('Google Pixel 8 (Android 14)');
      expect(mocks.showSuccess).toHaveBeenCalledWith('Diagnostics copied');
    });

    it('does not set Copied! state or schedule timer if ShareListModal closes or unmounts before copy resolves', async () => {
      const origUseState = mocks.react.useState;
      const origUseEffect = mocks.react.useEffect;
      const origUseRef = mocks.react.useRef;
      const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
      const setCopiedMock = vi.fn();
      const refs: Array<{ current: unknown }> = [];
      const cleanups: Array<() => void> = [];

      try {
        const isInitializer = <T>(value: T | (() => T)): value is () => T =>
          typeof value === 'function';
        mocks.react.useState = <T>(initial: T | (() => T)) => [
          isInitializer(initial) ? initial() : initial,
          setCopiedMock,
        ];
        mocks.react.useEffect = (fn: () => void | (() => void)) => {
          const cleanup = fn();
          if (typeof cleanup === 'function') cleanups.push(cleanup);
        };
        let refIdx = 0;
        mocks.react.useRef = (initial: unknown) => {
          if (!refs[refIdx]) refs[refIdx] = { current: initial };
          return refs[refIdx++];
        };

        let resolveCopy!: (value: boolean) => void;
        mocks.setStringAsync.mockImplementationOnce(
          () =>
            new Promise<boolean>((resolve) => {
              resolveCopy = resolve;
            }),
        );

        const closeGuardList = {
          id: 'list-close-guard',
          name: 'Groceries',
          ownerId: 'u-1',
          createdAt: 1000,
          shareMode: 'public_read' as const,
          isOwner: true,
          canEdit: true,
        };

        const tree = ShareListModal({
          visible: true,
          list: closeGuardList,
          onClose: vi.fn(),
        });

        const copyBtn = findFirst(tree, (el) => el.props?.accessibilityLabel === 'Copy link');
        expect(copyBtn).not.toBeNull();

        const pendingPress = Promise.resolve(callProp(copyBtn, 'onPress'));

        // Simulate modal closing and unmounting before Clipboard.setStringAsync resolves.
        refIdx = 0;
        void ShareListModal({
          visible: false,
          list: closeGuardList,
          onClose: vi.fn(),
        });
        for (const cleanup of cleanups) cleanup();

        resolveCopy(true);
        await pendingPress;

        expect(setCopiedMock).not.toHaveBeenCalledWith(true);
        expect(setTimeoutSpy).not.toHaveBeenCalled();
      } finally {
        setTimeoutSpy.mockRestore();
        mocks.react.useState = origUseState;
        mocks.react.useEffect = origUseEffect;
        mocks.react.useRef = origUseRef;
      }
    });
  });
});
