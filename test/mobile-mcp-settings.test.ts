import { beforeEach, describe, expect, it, vi } from 'vitest';
import { collectText, findFirst, flattenStyle } from './helpers/jsxTree';
import {
  MCP_CLAUDE_CODE_COMMAND,
  MCP_ENDPOINT_URL,
  MCP_SETUP_GUIDES_URL,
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
  const copyToClipboard = vi.fn().mockResolvedValue(true);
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
    copyToClipboard,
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
  Linking: { openURL: mocks.openURL, openSettings: vi.fn() },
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
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({ theme: mocks.theme }),
}));
vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({
    showSuccess: mocks.showSuccess,
    showError: mocks.showError,
  }),
}));
vi.mock('../mobile/src/utils/clipboard', () => ({
  copyToClipboard: mocks.copyToClipboard,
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

describe('Mobile MCP settings card (#576)', () => {
  beforeEach(() => {
    mocks.openURL.mockReset().mockResolvedValue(undefined);
    mocks.copyToClipboard.mockReset().mockResolvedValue(true);
    mocks.showSuccess.mockReset();
    mocks.showError.mockReset();
  });

  it('renders endpoint URL, copies URL and Claude Code command, and opens VS Code and setup guides', async () => {
    const triggerImpact = vi.fn();
    const tree = renderSubcomponents(McpSettingsCard({ triggerImpact }));

    expect(collectText(tree)).toContain('Connect AI Assistant (MCP)');
    expect(collectText(tree)).toContain(MCP_ENDPOINT_URL);
    expect(collectText(tree)).toContain('sYnID OAuth 2.1');

    const copyUrlBtn = findFirst(tree, (el) => el.props.testID === 'mobile-mcp-copy-url-btn');
    expect(copyUrlBtn).not.toBeNull();
    expect(flattenStyle(copyUrlBtn!.props.style).minHeight).toBeGreaterThanOrEqual(44);
    (copyUrlBtn!.props.onPress as () => void)();
    expect(triggerImpact).toHaveBeenCalledTimes(1);
    expect(mocks.copyToClipboard).toHaveBeenCalledWith(MCP_ENDPOINT_URL, {
      label: 'MCP endpoint URL',
      hapticsEnabled: false,
      showSuccess: mocks.showSuccess,
      showError: mocks.showError,
    });

    const copyClaudeBtn = findFirst(tree, (el) => el.props.testID === 'mobile-mcp-copy-claude-btn');
    expect(copyClaudeBtn).not.toBeNull();
    (copyClaudeBtn!.props.onPress as () => void)();
    expect(triggerImpact).toHaveBeenCalledTimes(2);
    expect(mocks.copyToClipboard).toHaveBeenCalledWith(MCP_CLAUDE_CODE_COMMAND, {
      label: 'Claude Code command',
      hapticsEnabled: false,
      showSuccess: mocks.showSuccess,
      showError: mocks.showError,
    });

    const vscodeBtn = findFirst(tree, (el) => el.props.testID === 'mobile-mcp-vscode-btn');
    expect(vscodeBtn).not.toBeNull();
    (vscodeBtn!.props.onPress as () => void)();
    expect(mocks.openURL).toHaveBeenCalledWith(MCP_VSCODE_INSTALL_URL);

    const guidesBtn = findFirst(tree, (el) => el.props.testID === 'mobile-mcp-guides-btn');
    expect(guidesBtn).not.toBeNull();
    (guidesBtn!.props.onPress as () => void)();
    expect(mocks.openURL).toHaveBeenCalledWith(MCP_SETUP_GUIDES_URL);
  });

  it('shows a toast error when opening an external MCP link fails', async () => {
    mocks.openURL.mockRejectedValueOnce(new Error('No handler'));
    const tree = renderSubcomponents(McpSettingsCard({ triggerImpact: vi.fn() }));

    const vscodeBtn = findFirst(tree, (el) => el.props.testID === 'mobile-mcp-vscode-btn');
    (vscodeBtn!.props.onPress as () => void)();
    await Promise.resolve();
    await Promise.resolve();

    expect(mocks.showError).toHaveBeenCalledWith("Couldn't open VS Code install link");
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
