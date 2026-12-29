import { describe, expect, it, vi, beforeEach } from 'vitest';
import { findFirst, collectText } from './helpers/jsxTree';
import { NO_PHONE_CARRIER_LABEL, PHONE_CARRIERS } from '../shared/phone-carriers';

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
    useRef: <T>(initial: T) => ({ current: initial }),
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useEffect: () => {},
  };
  react.default = react;

  const makePrimitive = (name: string) => {
    const fn = function Primitive() {
      return null;
    };
    Object.defineProperty(fn, 'name', { value: name });
    return fn;
  };

  const View = makePrimitive('View');
  const Text = makePrimitive('Text');
  const TouchableOpacity = makePrimitive('TouchableOpacity');
  const ScrollView = makePrimitive('ScrollView');
  const Switch = makePrimitive('Switch');
  const TextInput = makePrimitive('TextInput');
  const ActivityIndicator = makePrimitive('ActivityIndicator');
  const SafeAreaView = makePrimitive('SafeAreaView');

  const reactNative = {
    View,
    Text,
    TouchableOpacity,
    ScrollView,
    Switch,
    TextInput,
    ActivityIndicator,
    StyleSheet: {
      create: <T>(styles: T) => styles,
    },
  };

  const theme = {
    bg: '#0F172A',
    surface: '#1E293B',
    cardBg: '#1E293B',
    cardActiveBg: '#1E2540',
    cardBorder: '#334155',
    inputBg: '#0F172A',
    inputBorder: '#334155',
    inputPlaceholder: '#64748B',
    textPrimary: '#F8FAFC',
    textSecondary: '#CBD5E1',
    textMuted: '#94A3B8',
    accent: '#6366F1',
    accentLight: 'rgba(99, 102, 241, 0.15)',
    onAccent: '#FFFFFF',
    danger: '#EF4444',
    success: '#22C55E',
  };

  const setShowCarrierPicker = vi.fn();
  const setPhoneCarrier = vi.fn();

  return {
    react,
    jsxRuntime,
    reactNative,
    SafeAreaView,
    theme,
    View,
    Text,
    TouchableOpacity,
    setShowCarrierPicker,
    setPhoneCarrier,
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

vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: mocks.SafeAreaView,
}));

vi.mock('lucide-react-native', () => ({
  X: mocks.View,
  Smartphone: mocks.View,
  Check: mocks.View,
  Bell: mocks.View,
  ChevronRight: mocks.View,
  ExternalLink: mocks.View,
}));

vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({ theme: mocks.theme }),
}));

vi.mock('../mobile/src/components/MobileModal', () => ({
  MobileModal: ({ visible, children }: { visible: boolean; children?: unknown }) =>
    visible ? children : null,
}));

vi.mock('../mobile/src/services/notifications', () => ({
  openAppSystemSettings: vi.fn(),
}));

vi.mock('../mobile/src/hooks/settings/useNotificationsSettings', () => ({
  useNotificationsSettings: () => ({
    pushEnabled: true,
    pushStatus: 'granted',
    pushStatusLabel: 'Enabled',
    pushBusy: false,
    handlePushToggle: vi.fn(),
    snoozeMinutes: 10,
    customSnoozeInput: '10',
    handleChangeCustomSnoozeInput: vi.fn(),
    customSnoozeError: null,
    snoozeBusy: false,
    handleSelectSnoozePreset: vi.fn(),
    handleApplyCustomSnooze: vi.fn(),
    emailEnabled: false,
    setEmailEnabled: vi.fn(),
    smsEnabled: true,
    setSmsEnabled: vi.fn(),
    phoneNumber: '+15551234567',
    setPhoneNumber: vi.fn(),
    phoneCarrier: 'verizon',
    setPhoneCarrier: mocks.setPhoneCarrier,
    carrierLabel: 'Verizon',
    showCarrierPicker: false,
    setShowCarrierPicker: mocks.setShowCarrierPicker,
    discordWebhookUrl: '',
    setDiscordWebhookUrl: vi.fn(),
    savingRemote: false,
  }),
}));

import { PhoneCarrierPickerModal } from '../mobile/src/components/PhoneCarrierPickerModal';
import { NotificationsSettingsSection } from '../mobile/src/components/settings/NotificationsSettingsSection';

describe('mobile phone carrier UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('PhoneCarrierPickerModal renders all 8 PHONE_CARRIERS plus None (Twilio) and invokes onSelectCarrier on press', () => {
    const onSelectCarrier = vi.fn();
    const onClose = vi.fn();

    const tree = PhoneCarrierPickerModal({
      visible: true,
      onClose,
      selectedCarrier: 'verizon',
      onSelectCarrier,
    });

    const text = collectText(tree);
    expect(text).toContain(NO_PHONE_CARRIER_LABEL);
    for (const carrier of PHONE_CARRIERS) {
      expect(text).toContain(carrier.label);
    }

    const scrollView = findFirst(tree, (el) => el.type === mocks.reactNative.ScrollView);
    expect(scrollView).not.toBeNull();
    expect(scrollView!.props.horizontal).toBeFalsy();

    const tmobileBtn = findFirst(
      scrollView,
      (el) =>
        el.type === mocks.TouchableOpacity &&
        el.props.accessibilityRole === 'radio' &&
        el.props.accessibilityLabel === 'T-Mobile',
    );
    expect(tmobileBtn).not.toBeNull();
    const onSelectPress = tmobileBtn?.props.onPress;
    expect(typeof onSelectPress).toBe('function');
    if (typeof onSelectPress === 'function') {
      onSelectPress();
    }
    expect(onSelectCarrier).toHaveBeenCalledWith('tmobile');
  });

  it('NotificationsSettingsSection renders carrier picker trigger and PhoneCarrierPickerModal', () => {
    const triggerImpact = vi.fn();
    const tree = NotificationsSettingsSection({
      initialChannels: {
        emailEnabled: false,
        smsEnabled: true,
        phoneNumber: '+15551234567',
        phoneCarrier: 'verizon',
        discordWebhookUrl: '',
      },
      channelsLoaded: true,
      onSaveChannels: vi.fn(async () => true),
      triggerImpact,
    });

    const triggerBtn = findFirst(
      tree,
      (el) =>
        el.type === mocks.TouchableOpacity &&
        el.props.accessibilityLabel === 'Phone carrier: Verizon. Change',
    );
    expect(triggerBtn).not.toBeNull();
    expect(collectText(triggerBtn)).toContain('Verizon');
    const onTriggerPress = triggerBtn?.props.onPress;
    expect(typeof onTriggerPress).toBe('function');
    if (typeof onTriggerPress === 'function') {
      onTriggerPress();
    }
    expect(triggerImpact).toHaveBeenCalledTimes(1);
    expect(mocks.setShowCarrierPicker).toHaveBeenCalledWith(true);

    const picker = findFirst(tree, (el) => el.type === PhoneCarrierPickerModal);
    expect(picker).not.toBeNull();
    expect(picker!.props.selectedCarrier).toBe('verizon');
  });
});
