import React from 'react';
import { Linking, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Bot, Copy, ExternalLink } from 'lucide-react-native';
import {
  MCP_CLAUDE_CODE_COMMAND,
  MCP_ENDPOINT_URL,
  MCP_SETUP_GUIDES_URL,
  MCP_VSCODE_CONFIG,
  MCP_VSCODE_INSTALL_URL,
} from '../../shared';
import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../../context/ToastContext';
import { copyToClipboard } from '../../utils/clipboard';
import { typography, MIN_TOUCH_TARGET } from '../../theme/theme';
import { settingsStyles as styles } from './settingsStyles';

export interface McpSettingsCardProps {
  triggerImpact: () => void;
}

interface McpEndpointRowProps {
  onCopyUrl: () => void;
}

const McpEndpointRow: React.FC<McpEndpointRowProps> = ({ onCopyUrl }) => {
  const { theme } = useTheme();
  return (
    <View
      style={[
        localStyles.endpointRow,
        { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
      ]}
    >
      <Text
        testID="mobile-mcp-endpoint-url"
        style={[localStyles.endpointText, { color: theme.accent }]}
        numberOfLines={1}
        ellipsizeMode="middle"
        selectable
      >
        {MCP_ENDPOINT_URL}
      </Text>
      <TouchableOpacity
        testID="mobile-mcp-copy-url-btn"
        style={[
          localStyles.copyUrlBtn,
          { backgroundColor: theme.cardBg, borderColor: theme.inputBorder },
        ]}
        onPress={onCopyUrl}
        accessibilityRole="button"
        accessibilityLabel="Copy MCP endpoint URL"
      >
        <Copy size={13} color={theme.textSecondary} />
        <Text style={[localStyles.copyUrlBtnText, { color: theme.textPrimary }]} numberOfLines={1}>
          Copy URL
        </Text>
      </TouchableOpacity>
    </View>
  );
};

interface McpActionButtonsProps {
  onCopy: (value: string, label: string) => void;
  onOpenVsCode: () => void;
  onOpenGuides: () => void;
}

const McpActionButtons: React.FC<McpActionButtonsProps> = ({
  onCopy,
  onOpenVsCode,
  onOpenGuides,
}) => {
  const { theme } = useTheme();
  return (
    <View testID="mobile-mcp-actions-row" style={localStyles.actionsRow}>
      <TouchableOpacity
        testID="mobile-mcp-vscode-btn"
        style={[localStyles.primaryBtn, { backgroundColor: theme.accent }]}
        onPress={onOpenVsCode}
        accessibilityRole="link"
        accessibilityLabel="Install in VS Code"
      >
        <ExternalLink size={14} color="#FFFFFF" />
        <Text style={localStyles.primaryBtnText}>Install in VS Code</Text>
      </TouchableOpacity>

      <TouchableOpacity
        testID="mobile-mcp-copy-claude-btn"
        style={[
          localStyles.secondaryBtn,
          { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
        ]}
        onPress={() => onCopy(MCP_CLAUDE_CODE_COMMAND, 'Claude Code command')}
        accessibilityRole="button"
        accessibilityLabel="Copy Claude Code command"
      >
        <Copy size={14} color={theme.textSecondary} />
        <Text style={[localStyles.secondaryBtnText, { color: theme.textPrimary }]}>
          Copy Claude Code cmd
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        testID="mobile-mcp-guides-btn"
        style={[
          localStyles.secondaryBtn,
          { backgroundColor: theme.cardBg, borderColor: theme.inputBorder },
        ]}
        onPress={onOpenGuides}
        accessibilityRole="link"
        accessibilityLabel="All setup guides"
      >
        <ExternalLink size={14} color={theme.textSecondary} />
        <Text style={[localStyles.secondaryBtnText, { color: theme.textPrimary }]}>
          All setup guides
        </Text>
      </TouchableOpacity>
    </View>
  );
};

export const McpSettingsCard: React.FC<McpSettingsCardProps> = ({ triggerImpact }) => {
  const { theme } = useTheme();
  const { showSuccess, showError } = useToast();

  const handleCopy = (value: string, label: string) => {
    triggerImpact();
    void copyToClipboard(value, {
      label,
      hapticsEnabled: false,
      showSuccess,
      showError,
    });
  };

  const handleOpenVsCode = () => {
    triggerImpact();
    Linking.openURL(MCP_VSCODE_INSTALL_URL).catch(() => {
      void copyToClipboard(MCP_VSCODE_CONFIG, {
        hapticsEnabled: false,
        showSuccess: () => showSuccess('VS Code MCP config copied — paste it on your computer'),
        showError,
      });
    });
  };

  const handleOpenGuides = () => {
    triggerImpact();
    Linking.openURL(MCP_SETUP_GUIDES_URL).catch(() => {
      showError("Couldn't open MCP setup guides");
    });
  };

  return (
    <>
      <View style={styles.sectionHeader}>
        <Bot size={16} color={theme.accent} />
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
          Connect AI Assistant (MCP)
        </Text>
      </View>

      <View
        testID="mobile-mcp-settings-card"
        style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}
      >
        <Text style={[styles.hint, localStyles.description, { color: theme.textMuted }]}>
          Connect Claude Code, VS Code, Cursor, or Gemini CLI over Streamable HTTP with sYnID OAuth
          2.1.
        </Text>

        <McpEndpointRow onCopyUrl={() => handleCopy(MCP_ENDPOINT_URL, 'MCP endpoint URL')} />
        <McpActionButtons
          onCopy={handleCopy}
          onOpenVsCode={handleOpenVsCode}
          onOpenGuides={handleOpenGuides}
        />
      </View>
    </>
  );
};

const localStyles = StyleSheet.create({
  description: {
    lineHeight: 18,
    marginBottom: 12,
  },
  endpointRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 6,
    marginBottom: 12,
  },
  endpointText: {
    flex: 1,
    minWidth: 0,
    fontSize: typography.xs,
    fontWeight: '600',
  },
  copyUrlBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    gap: 4,
    paddingHorizontal: 10,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: 8,
    borderWidth: 1,
  },
  copyUrlBtnText: {
    fontSize: typography.xs,
    fontWeight: '700',
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    maxWidth: '100%',
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: 10,
  },
  primaryBtnText: {
    flexShrink: 1,
    color: '#FFFFFF',
    fontSize: typography.xs,
    fontWeight: '700',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    maxWidth: '100%',
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: 10,
    borderWidth: 1,
  },
  secondaryBtnText: {
    flexShrink: 1,
    fontSize: typography.xs,
    fontWeight: '700',
  },
});
