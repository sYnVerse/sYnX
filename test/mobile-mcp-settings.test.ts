import { beforeEach, describe, expect, it, vi } from 'vitest';
import { collectText, findFirst, flattenStyle } from './helpers/jsxTree';
import {
  MCP_CLAUDE_CODE_COMMAND,
  MCP_ENDPOINT_URL,
  MCP_SETUP_GUIDES_URL,
  MCP_VSCODE_CONFIG,
  MCP_VSCODE_INSTALL_URL,
} from '../shared';

const mocks = vi.hoisted(() => {
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const react: Record<string, unknown> = { ...jsxRuntime };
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
  const Switch = function Switch() {
    return null;
  };
  const Icon = function Icon() {
    return null;
  };

  const openURL = vi.fn().mockResolvedValue(undefined);
  const canOpenURL = vi.fn().mockResolvedValue(false);
  const setStringAsync = vi.fn().mockResolvedValue(true);
  const showSuccess = vi.fn();
  const showError = vi.fn();

  return {
    jsxRuntime,
    react,
    View,
    Text,
    TouchableOpacity,
    Switch,
    Icon,
    openURL,
    canOpenURL,
    setStringAsync,
    showSuccess,
    showError,
    theme: {
      cardBg: '#1E293B',
      cardBorder: 'rgba(255, 255, 255, 0.08)',
      textPrimary: '#F8FAFC',
      textSecondary: '#CBD5E1',
      textMuted: '#94A3B8',
      accent: '#6366F1',
      accentLight: 'rgba(99, 102, 241, 0.15)',
      inputBg: '#0F172A',
      inputBorder: '#334155',
    },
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
vi.mock('react-native', () => ({
  View: mocks.View,
  Text: mocks.Text,
  TouchableOpacity: mocks.TouchableOpacity,
  Switch: mocks.Switch,
  Platform: { OS: 'android' },
  Linking: { openURL: mocks.openURL, canOpenURL: mocks.canOpenURL, openSettings: vi.fn() },
  StyleSheet: {
    create: <T>(styles: T) => styles,
  },
}));
vi.mock('lucide-react-native', () => ({
  Bot: mocks.Icon,
  Calendar: mocks.Icon,
  Check: mocks.Icon,
  ChevronRight: mocks.Icon,
  Copy: mocks.Icon,
  ExternalLink: mocks.Icon,
  Info: mocks.Icon,
}));
vi.mock('expo-clipboard', () => ({
  setStringAsync: mocks.setStringAsync,
}));
vi.mock('expo-device', () => ({}));
vi.mock('../mobile/src/utils/feedback', () => ({
  triggerErrorHaptic: vi.fn(),
  triggerImpactHaptic: vi.fn(),
}));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({ theme: mocks.theme }),
}));
vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({
    showSuccess: mocks.showSuccess,
    showError: mocks.showError,
  }),
}));
vi.mock('../mobile/src/services/calendar', () => ({
  openCalendarApp: vi.fn(),
}));
vi.mock('../mobile/src/components/CalendarPickerModal', () => ({
  CalendarPickerModal: () => null,
}));
vi.mock('../mobile/src/components/settings/GoogleTasksSettingsCard', () => ({
  GoogleTasksSettingsCard: function GoogleTasksSettingsCard() {
    return null;
  },
}));
vi.mock('../mobile/src/hooks/settings/useIntegrationsSettings', () => ({
  useIntegrationsSettings: () => ({
    calendarSync: false,
    calendarPermission: 'granted',
    calendarWarningVisible: false,
    targetCalendar: null,
    completedBehavior: 'mark_done',
    availableCalendars: [],
    showCalendarPicker: false,
    handleCloseCalendarPicker: vi.fn(),
    handleToggleCalendarSync: vi.fn(),
    handleOpenCalendarPicker: vi.fn(),
    handleSelectCalendar: vi.fn(),
    handleCreateDedicatedCalendar: vi.fn(),
    handleSelectCompletedBehavior: vi.fn(),
  }),
}));

import { IntegrationsSettingsSection } from '../mobile/src/components/settings/IntegrationsSettingsSection';
import { McpSettingsCard } from '../mobile/src/components/settings/McpSettingsCard';

const PRIMITIVES = new Set<unknown>([
  mocks.View,
  mocks.Text,
  mocks.TouchableOpacity,
  mocks.Switch,
  mocks.Icon,
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function renderSubcomponents(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(renderSubcomponents);
  if (!isRecord(node)) return node;
  const { type, props } = node;
  const elProps = isRecord(props) ? props : {};
  if (typeof type === 'function' && !PRIMITIVES.has(type)) {
    return renderSubcomponents(type(elProps));
  }
  if ('children' in elProps) {
    return { ...node, props: { ...elProps, children: renderSubcomponents(elProps.children) } };
  }
  return node;
}

function pressByTestId(tree: unknown, testId: string): void {
  const el = findFirst(tree, (node) => node.props.testID === testId);
  expect(el).not.toBeNull();
  const onPress = el?.props.onPress;
  expect(typeof onPress).toBe('function');
  if (typeof onPress === 'function') {
    onPress();
  }
}

async function flushPromises(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('Mobile MCP settings card (#576)', () => {
  beforeEach(() => {
    mocks.openURL.mockReset().mockResolvedValue(undefined);
    mocks.canOpenURL.mockReset().mockResolvedValue(false);
    mocks.setStringAsync.mockReset().mockResolvedValue(true);
    mocks.showSuccess.mockReset();
    mocks.showError.mockReset();
  });

  it('renders endpoint URL, copies URL and Claude Code command, and opens VS Code and setup guides', async () => {
    const triggerImpact = vi.fn();
    const tree = renderSubcomponents(McpSettingsCard({ triggerImpact }));

    expect(collectText(tree)).toContain('Connect AI Assistant (MCP)');
    expect(collectText(tree)).toContain(MCP_ENDPOINT_URL);
    expect(collectText(tree)).toContain('sYnID OAuth 2.1');

    pressByTestId(tree, 'mobile-mcp-copy-url-btn');
    await flushPromises();
    expect(triggerImpact).toHaveBeenCalledTimes(1);
    expect(mocks.setStringAsync).toHaveBeenCalledWith(MCP_ENDPOINT_URL);
    expect(mocks.showSuccess).toHaveBeenCalledWith('MCP endpoint URL copied');
    expect(mocks.showError).not.toHaveBeenCalled();

    pressByTestId(tree, 'mobile-mcp-copy-claude-btn');
    await flushPromises();
    expect(triggerImpact).toHaveBeenCalledTimes(2);
    expect(mocks.setStringAsync).toHaveBeenCalledWith(MCP_CLAUDE_CODE_COMMAND);
    expect(mocks.showSuccess).toHaveBeenCalledWith('Claude Code command copied');
    expect(mocks.showError).not.toHaveBeenCalled();

    mocks.setStringAsync.mockClear();
    mocks.showSuccess.mockClear();

    pressByTestId(tree, 'mobile-mcp-vscode-btn');
    await flushPromises();
    expect(mocks.canOpenURL).not.toHaveBeenCalled();
    expect(mocks.openURL).toHaveBeenCalledWith(MCP_VSCODE_INSTALL_URL);
    expect(mocks.setStringAsync).not.toHaveBeenCalled();
    expect(mocks.showSuccess).not.toHaveBeenCalled();
    expect(mocks.showError).not.toHaveBeenCalled();

    pressByTestId(tree, 'mobile-mcp-guides-btn');
    await flushPromises();
    expect(mocks.openURL).toHaveBeenCalledWith(MCP_SETUP_GUIDES_URL);
  });

  it('copies VS Code MCP config and informs user when vscode link cannot be opened', async () => {
    mocks.openURL.mockRejectedValueOnce(new Error('No handler'));
    const tree = renderSubcomponents(McpSettingsCard({ triggerImpact: vi.fn() }));

    pressByTestId(tree, 'mobile-mcp-vscode-btn');
    await flushPromises();

    expect(mocks.canOpenURL).not.toHaveBeenCalled();
    expect(mocks.openURL).toHaveBeenCalledWith(MCP_VSCODE_INSTALL_URL);
    expect(mocks.setStringAsync).toHaveBeenCalledWith(MCP_VSCODE_CONFIG);
    expect(mocks.showSuccess).toHaveBeenCalledWith(
      'VS Code MCP config copied — paste it on your computer',
    );
    expect(mocks.showError).not.toHaveBeenCalled();
  });

  it('shows clipboard error and no success message when VS Code fallback copy fails', async () => {
    mocks.openURL.mockRejectedValueOnce(new Error('No handler'));
    mocks.setStringAsync.mockRejectedValueOnce(new Error('Clipboard unavailable'));
    const tree = renderSubcomponents(McpSettingsCard({ triggerImpact: vi.fn() }));

    pressByTestId(tree, 'mobile-mcp-vscode-btn');
    await flushPromises();

    expect(mocks.showError).toHaveBeenCalledWith("Couldn't copy to clipboard");
    expect(mocks.showSuccess).not.toHaveBeenCalled();
  });

  it('shows copy error and no success toast when URL or Claude command copy fails', async () => {
    mocks.setStringAsync.mockResolvedValueOnce(false);
    const tree = renderSubcomponents(McpSettingsCard({ triggerImpact: vi.fn() }));

    pressByTestId(tree, 'mobile-mcp-copy-url-btn');
    await flushPromises();
    expect(mocks.showError).toHaveBeenCalledWith("Couldn't copy to clipboard");
    expect(mocks.showSuccess).not.toHaveBeenCalled();

    mocks.showError.mockClear();
    mocks.setStringAsync.mockRejectedValueOnce(new Error('Clipboard unavailable'));

    pressByTestId(tree, 'mobile-mcp-copy-claude-btn');
    await flushPromises();
    expect(mocks.showError).toHaveBeenCalledWith("Couldn't copy to clipboard");
    expect(mocks.showSuccess).not.toHaveBeenCalled();
  });

  it('shows a toast error when opening setup guides fails', async () => {
    mocks.openURL.mockRejectedValueOnce(new Error('No handler'));
    const tree = renderSubcomponents(McpSettingsCard({ triggerImpact: vi.fn() }));

    pressByTestId(tree, 'mobile-mcp-guides-btn');
    await flushPromises();

    expect(mocks.showError).toHaveBeenCalledWith("Couldn't open MCP setup guides");
    expect(mocks.showSuccess).not.toHaveBeenCalled();
  });

  it('keeps single-line middle ellipsis, wrapping actions row, and 44pt touch targets', () => {
    const tree = renderSubcomponents(McpSettingsCard({ triggerImpact: vi.fn() }));

    const endpoint = findFirst(tree, (el) => el.props.testID === 'mobile-mcp-endpoint-url');
    expect(endpoint).not.toBeNull();
    expect(endpoint!.props.numberOfLines).toBe(1);
    expect(endpoint!.props.ellipsizeMode).toBe('middle');
    expect(endpoint!.props.selectable).toBe(true);
    expect(flattenStyle(endpoint!.props.style).flex).toBe(1);
    expect(flattenStyle(endpoint!.props.style).minWidth).toBe(0);

    const copyUrlBtn = findFirst(tree, (el) => el.props.testID === 'mobile-mcp-copy-url-btn');
    expect(copyUrlBtn).not.toBeNull();
    expect(flattenStyle(copyUrlBtn!.props.style).minHeight).toBeGreaterThanOrEqual(44);
    expect(flattenStyle(copyUrlBtn!.props.style).flexShrink).toBe(0);
    const copyUrlText = findFirst(copyUrlBtn, (el) => el.type === mocks.Text);
    expect(copyUrlText?.props.numberOfLines).toBe(1);

    const actionsRow = findFirst(tree, (el) => el.props.testID === 'mobile-mcp-actions-row');
    expect(actionsRow).not.toBeNull();
    expect(flattenStyle(actionsRow!.props.style).flexDirection).toBe('row');
    expect(flattenStyle(actionsRow!.props.style).flexWrap).toBe('wrap');

    for (const testId of [
      'mobile-mcp-vscode-btn',
      'mobile-mcp-copy-claude-btn',
      'mobile-mcp-guides-btn',
    ]) {
      const btn = findFirst(tree, (el) => el.props.testID === testId);
      expect(btn).not.toBeNull();
      expect(flattenStyle(btn!.props.style).minHeight).toBeGreaterThanOrEqual(44);
      expect(flattenStyle(btn!.props.style).maxWidth).toBe('100%');
      const label = findFirst(btn, (el) => el.type === mocks.Text);
      expect(flattenStyle(label?.props.style).flexShrink).toBe(1);
    }
  });

  it('renders MCP section inside IntegrationsSettingsSection alongside Calendar and Google Tasks', () => {
    const triggerImpact = vi.fn();
    const tree = IntegrationsSettingsSection({ triggerImpact });

    expect(collectText(tree)).toContain('Device Calendar Integration');
    const mcpCard = findFirst(tree, (el) => el.type === McpSettingsCard);
    expect(mcpCard).not.toBeNull();
    expect(mcpCard!.props.triggerImpact).toBe(triggerImpact);
  });
});
