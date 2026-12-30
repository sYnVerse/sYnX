import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { UpdateState, NativeUpdateState } from '../mobile/src/services/updates';
import { type El, findFirst, findAll, collectText } from './helpers/jsxTree';

const mocks = vi.hoisted(() => {
  let hookStates: unknown[] = [];
  let hookIndex = 0;

  const resetHookState = () => {
    hookStates = [];
    hookIndex = 0;
  };
  const beginRender = () => {
    hookIndex = 0;
  };

  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };

  const isZeroArgFn = (value: unknown): value is () => unknown => typeof value === 'function';
  const isUnaryFn = (value: unknown): value is (prev: unknown) => unknown =>
    typeof value === 'function';
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: (initial: unknown) => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = isZeroArgFn(initial) ? initial() : initial;
      }
      const setState = (next: unknown) => {
        hookStates[idx] = isUnaryFn(next) ? next(hookStates[idx]) : next;
      };
      return [hookStates[idx], setState] as const;
    },
    useId: () => {
      const idx = hookIndex++;
      if (!(idx in hookStates)) {
        hookStates[idx] = `modal-id-${idx}`;
      }
      const val = hookStates[idx];
      return typeof val === 'string' ? val : `modal-id-${idx}`;
    },
    useSyncExternalStore: <T>(
      _subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => T,
    ): T => getSnapshot(),
    useEffect: () => {},
  };
  react.default = react;

  const View = function View() {
    return null;
  };
  const Text = function Text() {
    return null;
  };
  const TouchableOpacity = function TouchableOpacity() {
    return null;
  };
  const Modal = function Modal() {
    return null;
  };
  const ActivityIndicator = function ActivityIndicator() {
    return null;
  };
  const IconMock = function IconMock() {
    return null;
  };

  const linkingOpenURL = vi.fn().mockResolvedValue(true);
  const alertSpy = vi.fn();
  const showSuccess = vi.fn();
  const showError = vi.fn();

  const reactNative = {
    View,
    Text,
    TouchableOpacity,
    Modal,
    ActivityIndicator,
    Platform: { OS: 'android' as 'android' | 'ios' | 'web' },
    Linking: { openURL: linkingOpenURL },
    Alert: { alert: alertSpy },
    StyleSheet: {
      create: <T>(styles: T) => styles,
    },
  };

  const expoHaptics = {
    ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
    impactAsync: vi.fn().mockResolvedValue(undefined),
  };

  const lucideIcons = {
    AlertTriangle: IconMock,
    Copy: IconMock,
    ExternalLink: IconMock,
    RefreshCw: IconMock,
    RotateCcw: IconMock,
    Sparkles: IconMock,
    X: IconMock,
    Download: IconMock,
  };

  const dismissNativeUpdatePrompt = vi.fn().mockResolvedValue(undefined);
  const checkForUpdate = vi.fn().mockResolvedValue({ hasUpdate: false });
  const formatShortId = vi.fn((val: string | null | undefined, fallback = '') => val || fallback);
  const getNativeUpdateOpenAction = vi.fn((native: NativeUpdateState) => ({
    type: 'open_urls' as const,
    urls: [native.downloadUrl],
  }));
  const subscribeUpdateState = vi.fn(() => () => {});
  const defaultUpdateState: UpdateState = {
    isEnabled: true,
    isChecking: false,
    isDownloading: false,
    isUpdateAvailable: false,
    isUpdatePending: false,
    isRollBackToEmbedded: false,
    isEmergencyLaunch: false,
    isEmbeddedLaunch: false,
    lastCheckedAt: null,
    updateError: null,
    runtimeVersion: '5.2.0',
    updateId: null,
    pendingUpdateId: null,
    skippedOtaUpdateId: null,
    skippedOtaUpdateLoaded: true,
    channel: 'production',
    nativeAppVersion: '5.2.0',
    nativeBuildVersion: '30',
    nativeUpdate: {
      isUpdateRequired: false,
      isBlocking: false,
      reason: null,
      message: null,
      downloadUrl: 'https://example.com/download',
      latestVersion: null,
      latestBuildVersion: null,
      latestRuntimeVersion: null,
      playStoreUrl: null,
      appStoreId: null,
      iosDownloadUrl: null,
      androidPackageId: null,
      isDismissed: false,
      fromServer: true,
    },
  };

  const updatesService = {
    getUpdateState: vi.fn(() => defaultUpdateState),
    subscribeUpdateState,
    dismissNativeUpdatePrompt,
    getNativeUpdateOpenAction,
    checkForUpdate,
    formatShortId,
  };

  const theme = {
    bg: '#0F172A',
    surface: '#1E293B',
    cardBg: '#1E293B',
    cardActiveBg: '#1E2540',
    cardBorder: 'rgba(255, 255, 255, 0.08)',
    textPrimary: '#F8FAFC',
    textSecondary: '#CBD5E1',
    textMuted: '#94A3B8',
    accent: '#6366F1',
    accentLight: 'rgba(99, 102, 241, 0.15)',
    onAccent: '#FFFFFF',
    tabBarBg: 'rgba(30, 41, 59, 0.9)',
    tabBarBorder: 'rgba(255, 255, 255, 0.1)',
    inputBg: '#0F172A',
    inputBorder: '#334155',
    inputPlaceholder: '#64748B',
    danger: '#EF4444',
    success: '#22C55E',
    shadowColor: '#000000',
    badgeSuccessBg: '#064E3B',
    badgeSuccessFg: '#6EE7B7',
    badgeSuccessBorder: '#047857',
  };

  const copyToClipboard = vi.fn().mockResolvedValue(true);
  const refreshWidgetsWithDiagnostics = vi.fn();

  return {
    resetHookState,
    beginRender,
    jsxRuntime,
    react,
    reactNative,
    expoHaptics,
    lucideIcons,
    updatesService,
    defaultUpdateState,
    dismissNativeUpdatePrompt,
    getNativeUpdateOpenAction,
    checkForUpdate,
    showSuccess,
    showError,
    linkingOpenURL,
    alertSpy,
    theme,
    Modal,
    Text,
    TouchableOpacity,
    copyToClipboard,
    refreshWidgetsWithDiagnostics,
  };
});

vi.mock('react', () => mocks.react);
vi.mock('../node_modules/react', () => mocks.react);
vi.mock('../node_modules/react/index.js', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-runtime.js', () => mocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-dev-runtime.js', () => mocks.jsxRuntime);
vi.mock('react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native', () => mocks.reactNative);
vi.mock('../node_modules/react-native/index.js', () => mocks.reactNative);
vi.mock('expo-haptics', () => mocks.expoHaptics);
vi.mock('lucide-react-native', () => mocks.lucideIcons);
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    theme: mocks.theme,
    hapticsEnabled: false,
  }),
}));
vi.mock('../mobile/src/services/updates', () => mocks.updatesService);
vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({
    showSuccess: mocks.showSuccess,
    showError: mocks.showError,
  }),
}));
vi.mock('../mobile/src/components/ChangelogModal', () => ({
  ChangelogModal: () => null,
}));
vi.mock('../mobile/src/components/WelcomeTutorialModal', () => ({
  WelcomeTutorialModal: () => null,
}));
vi.mock('../mobile/src/constants/changelog', () => ({
  MOBILE_APP_VERSION: '5.1.0',
  MOBILE_VERSION: 'v5.1.0',
}));
vi.mock('../mobile/src/utils/feedback', () => ({
  getErrorMessage: (_e: unknown, fallback: string) => fallback,
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({}),
}));
vi.mock('../mobile/src/services/widgetSync', () => ({
  refreshWidgetsWithDiagnostics: mocks.refreshWidgetsWithDiagnostics,
}));
vi.mock('../mobile/src/utils/clipboard', () => ({
  copyToClipboard: mocks.copyToClipboard,
  formatAppDiagnostics: vi.fn(() => ''),
  getDeviceDiagnostics: vi.fn(() => ({})),
}));
vi.mock('../mobile/src/components/settings/settingsStyles', () => ({
  settingsStyles: new Proxy({}, { get: () => ({}) }),
}));

import { NativeUpdateBanner } from '../mobile/src/components/NativeUpdateBanner';
import { NativeUpdateGate } from '../mobile/src/components/NativeUpdateGate';
import { getCurrentAppAlert, resetAppAlertsForTest } from '../mobile/src/utils/appAlert';
import { AboutSettingsSection } from '../mobile/src/components/settings/AboutSettingsSection';

function makeUpdateState(overrides: Partial<NativeUpdateState> = {}): UpdateState {
  return {
    ...mocks.defaultUpdateState,
    nativeUpdate: {
      ...mocks.defaultUpdateState.nativeUpdate,
      ...overrides,
    },
  };
}

describe('native update prompt UI integration (Issue #256)', () => {
  beforeEach(() => {
    mocks.resetHookState();
    resetAppAlertsForTest();
    vi.clearAllMocks();
    mocks.linkingOpenURL.mockResolvedValue(true);
  });

  describe('full-screen NativeUpdateGate', () => {
    it('renders null when no update is required or update is optional (non-blocking)', () => {
      mocks.beginRender();
      expect(
        NativeUpdateGate({ testUpdateState: makeUpdateState({ isUpdateRequired: false }) }),
      ).toBeNull();

      mocks.resetHookState();
      mocks.beginRender();
      expect(
        NativeUpdateGate({
          testUpdateState: makeUpdateState({ isUpdateRequired: true, isBlocking: false }),
        }),
      ).toBeNull();
    });

    it('renders a non-dismissable full-screen gate with install action only when blocking', async () => {
      const asEl = (node: unknown): El => {
        if (!node || typeof node !== 'object' || !('type' in node) || !('props' in node)) {
          throw new Error('Expected rendered element');
        }
        return {
          type: node.type,
          props:
            node.props && typeof node.props === 'object'
              ? Object.fromEntries(Object.entries(node.props))
              : {},
        };
      };
      mocks.beginRender();
      const tree = asEl(
        NativeUpdateGate({
          testUpdateState: makeUpdateState({
            isUpdateRequired: true,
            isBlocking: true,
            message: 'Please install v5.3.0 to continue.',
            downloadUrl: 'https://synx.app/apk/latest.apk',
          }),
        }),
      );

      expect(tree).not.toBeNull();
      expect(tree.type).toBe(mocks.Modal);
      expect(tree.props.visible).toBe(true);
      expect(tree.props.presentationStyle).toBe('fullScreen');
      const onRequestClose = tree.props.onRequestClose;
      expect(typeof onRequestClose).toBe('function');
      // Calling onRequestClose should be a no-op (non-dismissable)
      expect(() => {
        if (typeof onRequestClose === 'function') Reflect.apply(onRequestClose, undefined, []);
      }).not.toThrow();

      const gateView = findFirst(tree, (el) => el.props.testID === 'native-update-gate');
      expect(gateView).not.toBeNull();
      expect(gateView!.props.accessibilityRole).toBe('alert');
      expect(gateView!.props.accessibilityLabel).toBe('Native update required');

      const text = collectText(gateView);
      expect(text).toContain('Update required');
      expect(text).toContain('Please install v5.3.0 to continue.');
      expect(text).toContain('Install update');
      expect(text).not.toContain('Later');

      const buttons = findAll(gateView, (el) => el.type === mocks.TouchableOpacity);
      expect(buttons).toHaveLength(1);
      expect(buttons[0].props.testID).toBe('native-update-gate-install');

      const onInstallPress = buttons[0].props.onPress;
      expect(typeof onInstallPress).toBe('function');
      if (typeof onInstallPress === 'function') Reflect.apply(onInstallPress, undefined, []);
      expect(mocks.getNativeUpdateOpenAction).toHaveBeenCalledTimes(1);
      expect(mocks.linkingOpenURL).toHaveBeenCalledWith('https://synx.app/apk/latest.apk');
    });

    it('shows fallback copy when message is null and alerts if openURL fails', async () => {
      mocks.linkingOpenURL.mockRejectedValueOnce(new Error('Cannot open'));
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      try {
        mocks.beginRender();
        const rawTree = NativeUpdateGate({
          testUpdateState: makeUpdateState({
            isUpdateRequired: true,
            isBlocking: true,
            message: null,
          }),
        });
        expect(rawTree).not.toBeNull();

        expect(collectText(rawTree)).toContain(
          'A newer native build of sYnX is required. Please install the latest app update to continue.',
        );

        const installBtn = findFirst(
          rawTree,
          (el) => el.props.testID === 'native-update-gate-install',
        );
        expect(installBtn).not.toBeNull();
        const onInstall = installBtn?.props.onPress;
        expect(typeof onInstall).toBe('function');
        if (typeof onInstall === 'function') {
          await Reflect.apply(onInstall, undefined, []);
        }
        await new Promise((r) => setTimeout(r, 0));

        const alert = getCurrentAppAlert();
        expect(alert?.title).toBe('Update required');
        expect(alert?.message).toBe(
          'Could not open the update link. Please install the latest sYnX build from your maintainer.',
        );
      } finally {
        warnSpy.mockRestore();
      }
    });
  });

  describe('NativeUpdateBanner optional dismissible contract', () => {
    it('renders null when not required, when blocking, or when dismissed', () => {
      mocks.beginRender();
      expect(
        NativeUpdateBanner({ testUpdateState: makeUpdateState({ isUpdateRequired: false }) }),
      ).toBeNull();

      mocks.resetHookState();
      mocks.beginRender();
      expect(
        NativeUpdateBanner({
          testUpdateState: makeUpdateState({ isUpdateRequired: true, isBlocking: true }),
        }),
      ).toBeNull();

      mocks.resetHookState();
      mocks.beginRender();
      expect(
        NativeUpdateBanner({
          testUpdateState: makeUpdateState({
            isUpdateRequired: true,
            isBlocking: false,
            isDismissed: true,
          }),
        }),
      ).toBeNull();
    });

    it('renders alert role with title, message, Update and Dismiss buttons for optional updates', async () => {
      const toEl = (node: unknown): El => {
        if (!node || typeof node !== 'object' || !('type' in node) || !('props' in node)) {
          throw new Error('Expected rendered element');
        }
        return {
          type: node.type,
          props:
            node.props && typeof node.props === 'object'
              ? Object.fromEntries(Object.entries(node.props))
              : {},
        };
      };
      mocks.beginRender();
      const tree = toEl(
        NativeUpdateBanner({
          testUpdateState: makeUpdateState({
            isUpdateRequired: true,
            isBlocking: false,
            isDismissed: false,
            message: 'Version 5.2.1 is ready.',
            downloadUrl: 'https://synx.app/apk/5.2.1.apk',
          }),
        }),
      );

      expect(tree).not.toBeNull();
      expect(tree.props.testID).toBe('native-update-banner');
      expect(tree.props.accessibilityRole).toBe('alert');

      const text = collectText(tree);
      expect(text).toContain('Update Available');
      expect(text).toContain('Version 5.2.1 is ready.');
      expect(text).toContain('Update');

      const updateBtn = findFirst(tree, (el) => el.props.testID === 'native-update-banner-update');
      const dismissBtn = findFirst(
        tree,
        (el) => el.props.testID === 'native-update-banner-dismiss',
      );
      expect(updateBtn).not.toBeNull();
      expect(dismissBtn).not.toBeNull();

      const onUpdate = updateBtn?.props.onPress;
      expect(typeof onUpdate).toBe('function');
      if (typeof onUpdate === 'function') Reflect.apply(onUpdate, undefined, []);
      expect(mocks.getNativeUpdateOpenAction).toHaveBeenCalledTimes(1);
      expect(mocks.linkingOpenURL).toHaveBeenCalledWith('https://synx.app/apk/5.2.1.apk');

      const onDismiss = dismissBtn?.props.onPress;
      expect(typeof onDismiss).toBe('function');
      if (typeof onDismiss === 'function') Reflect.apply(onDismiss, undefined, []);
      expect(mocks.dismissNativeUpdatePrompt).toHaveBeenCalledTimes(1);
    });
  });

  describe('AboutSettingsSection Check for Updates feedback', () => {
    it('shows a non-error toast pointing to Download when an optional native update is found', async () => {
      mocks.checkForUpdate.mockResolvedValueOnce({
        hasUpdate: false,
        isNativeUpdateRequired: true,
        isNativeUpdateBlocking: false,
        nativeLatestVersion: '5.2.0',
        nativeUpdateMessage: 'A newer native build of sYnX is available.',
      });

      mocks.beginRender();
      const tree = AboutSettingsSection({
        updateState: makeUpdateState({ isUpdateRequired: true, isBlocking: false }),
        reloadingUpdate: false,
        onApplyUpdate: vi.fn(),
        triggerImpact: vi.fn(),
      });

      const checkBtn = findFirst(tree, (el) => el.props.accessibilityLabel === 'Check for updates');
      expect(checkBtn).not.toBeNull();
      const onCheck = checkBtn?.props.onPress;
      expect(typeof onCheck).toBe('function');
      if (typeof onCheck === 'function') await Reflect.apply(onCheck, undefined, []);

      expect(mocks.showSuccess).toHaveBeenCalledWith(
        'sYnX v5.2.0 is available — tap Install Native Update.',
      );
      expect(mocks.showError).not.toHaveBeenCalled();
    });

    it('shows fallback non-error toast when optional native update has no nativeLatestVersion', async () => {
      mocks.checkForUpdate.mockResolvedValueOnce({
        hasUpdate: false,
        isNativeUpdateRequired: true,
        isNativeUpdateBlocking: false,
        nativeUpdateMessage: 'A newer native build of sYnX is available.',
      });

      mocks.beginRender();
      const tree = AboutSettingsSection({
        updateState: makeUpdateState({ isUpdateRequired: true, isBlocking: false }),
        reloadingUpdate: false,
        onApplyUpdate: vi.fn(),
        triggerImpact: vi.fn(),
      });

      const checkBtn = findFirst(tree, (el) => el.props.accessibilityLabel === 'Check for updates');
      expect(checkBtn).not.toBeNull();
      const onCheck = checkBtn?.props.onPress;
      expect(typeof onCheck).toBe('function');
      if (typeof onCheck === 'function') await Reflect.apply(onCheck, undefined, []);

      expect(mocks.showSuccess).toHaveBeenCalledWith(
        'A newer native build of sYnX is available — tap Install Native Update.',
      );
      expect(mocks.showError).not.toHaveBeenCalled();
    });

    it('shows an error toast when a blocking native update is required', async () => {
      mocks.checkForUpdate.mockResolvedValueOnce({
        hasUpdate: false,
        isNativeUpdateRequired: true,
        isNativeUpdateBlocking: true,
        nativeLatestVersion: '5.3.0',
        nativeUpdateMessage: 'Please install v5.3.0 to continue.',
      });

      mocks.beginRender();
      const tree = AboutSettingsSection({
        updateState: makeUpdateState({ isUpdateRequired: true, isBlocking: true }),
        reloadingUpdate: false,
        onApplyUpdate: vi.fn(),
        triggerImpact: vi.fn(),
      });

      const checkBtn = findFirst(tree, (el) => el.props.accessibilityLabel === 'Check for updates');
      expect(checkBtn).not.toBeNull();
      const onCheck = checkBtn?.props.onPress;
      expect(typeof onCheck).toBe('function');
      if (typeof onCheck === 'function') await Reflect.apply(onCheck, undefined, []);

      expect(mocks.showError).toHaveBeenCalledWith('Please install v5.3.0 to continue.');
      expect(mocks.showSuccess).not.toHaveBeenCalled();
    });

    it('refreshes home screen widgets on Android, renders summary, and copies diagnostics with label', async () => {
      const sampleSummary = 'sYnX Widget Diagnostics (v5.5.1)\nCurrentListWidget: readable';
      mocks.reactNative.Platform.OS = 'android';
      mocks.refreshWidgetsWithDiagnostics.mockResolvedValueOnce({
        timestamp: '2026-12-19T04:30:00.000Z',
        appVersion: 'v5.5.1',
        widgets: {
          currentListWidget: {
            widgetName: 'CurrentListWidget',
            snapshotReadable: true,
            pendingOpsCount: 0,
            lastUpdated: 1_700_000_000_000,
          },
          pinnedListWidget: {
            widgetName: 'PinnedListWidget',
            snapshotReadable: true,
            pendingOpsCount: 0,
            lastUpdated: 1_700_000_000_000,
          },
          listProgressWidget: {
            widgetName: 'ListProgressWidget',
            snapshotReadable: true,
            pendingOpsCount: 0,
            lastUpdated: 1_700_000_000_000,
          },
          agendaWidget: {
            widgetName: 'AgendaWidget',
            snapshotReadable: true,
            pendingOpsCount: 0,
            lastUpdated: 1_700_000_000_000,
          },
        },
        summary: sampleSummary,
      });

      mocks.resetHookState();
      mocks.beginRender();
      const initialTree = AboutSettingsSection({
        updateState: makeUpdateState(),
        reloadingUpdate: false,
        onApplyUpdate: vi.fn(),
        triggerImpact: vi.fn(),
      });

      const refreshBtn = findFirst(
        initialTree,
        (el) => el.props.accessibilityLabel === 'Refresh Home Screen Widgets',
      );
      expect(refreshBtn).not.toBeNull();

      const onRefresh = refreshBtn?.props.onPress;
      expect(typeof onRefresh).toBe('function');
      if (typeof onRefresh === 'function') await Reflect.apply(onRefresh, undefined, []);
      expect(mocks.refreshWidgetsWithDiagnostics).toHaveBeenCalledTimes(1);
      expect(mocks.showSuccess).toHaveBeenCalledWith('Home screen widgets refreshed.');

      mocks.beginRender();
      const updatedTree = AboutSettingsSection({
        updateState: makeUpdateState(),
        reloadingUpdate: false,
        onApplyUpdate: vi.fn(),
        triggerImpact: vi.fn(),
      });

      expect(collectText(updatedTree)).toContain(sampleSummary);

      const copyBtn = findFirst(
        updatedTree,
        (el) => el.props.accessibilityLabel === 'Copy widget diagnostics',
      );
      expect(copyBtn).not.toBeNull();
      const onCopy = copyBtn?.props.onPress;
      expect(typeof onCopy).toBe('function');
      if (typeof onCopy === 'function') Reflect.apply(onCopy, undefined, []);

      expect(mocks.copyToClipboard).toHaveBeenCalledWith(
        sampleSummary,
        expect.objectContaining({
          label: 'Widget diagnostics',
        }),
      );
    });
  });
});
