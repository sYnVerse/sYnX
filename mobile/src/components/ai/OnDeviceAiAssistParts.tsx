import React from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Check } from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import type { ListRoutingSuggestion } from '../../services/onDeviceAi';
import { typography } from '../../theme/theme';

export interface OnDeviceAiActionChipProps {
  testID: string;
  label: string;
  accessibilityLabel: string;
  icon: React.ReactNode;
  busy: boolean;
  disabled: boolean;
  onPress: () => void;
}

export const OnDeviceAiActionChip: React.FC<OnDeviceAiActionChipProps> = ({
  testID,
  label,
  accessibilityLabel,
  icon,
  busy,
  disabled,
  onPress,
}) => {
  const { theme } = useTheme();
  return (
    <TouchableOpacity
      testID={testID}
      style={[styles.chip, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      {busy ? <ActivityIndicator size="small" color={theme.accent} /> : icon}
      <Text style={[styles.chipText, { color: theme.textPrimary }]} numberOfLines={1}>
        {label}
      </Text>
    </TouchableOpacity>
  );
};

export interface SuggestedListBannerProps {
  suggestion: ListRoutingSuggestion;
  onAccept: () => void;
}

export const SuggestedListBanner: React.FC<SuggestedListBannerProps> = ({
  suggestion,
  onAccept,
}) => {
  const { theme } = useTheme();
  return (
    <TouchableOpacity
      testID="ai-suggested-list-chip"
      style={[
        styles.suggestionBanner,
        { backgroundColor: theme.accentLight, borderColor: theme.accent },
      ]}
      onPress={onAccept}
      accessibilityRole="button"
      accessibilityLabel={`Move to suggested list ${suggestion.listName}`}
    >
      <Text style={[styles.suggestionText, { color: theme.textPrimary }]}>
        Suggested list: {suggestion.listName} — {suggestion.reason}
      </Text>
    </TouchableOpacity>
  );
};

export const NotesSummaryBox: React.FC<{ summary: string }> = ({ summary }) => {
  const { theme } = useTheme();
  return (
    <View
      style={[styles.resultBox, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}
      testID="ai-notes-summary"
    >
      <Text style={[styles.resultLabel, { color: theme.textMuted }]}>On-device summary</Text>
      <Text style={[styles.resultText, { color: theme.textPrimary }]}>{summary}</Text>
    </View>
  );
};

export interface SubtasksPreviewBoxProps {
  subtasks: readonly string[];
  selectedSubtasks: ReadonlySet<string>;
  onToggle: (item: string) => void;
  onApply: () => void;
  onDismiss: () => void;
}

export const SubtasksPreviewBox: React.FC<SubtasksPreviewBoxProps> = ({
  subtasks,
  selectedSubtasks,
  onToggle,
  onApply,
  onDismiss,
}) => {
  const { theme } = useTheme();
  return (
    <View
      style={[styles.resultBox, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}
      testID="ai-subtasks-preview"
    >
      <Text style={[styles.resultLabel, { color: theme.textMuted }]}>
        Review subtasks before adding
      </Text>
      {subtasks.map((item) => {
        const checked = selectedSubtasks.has(item);
        return (
          <TouchableOpacity
            key={item}
            style={styles.subtaskRow}
            onPress={() => onToggle(item)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked }}
          >
            <View
              style={[
                styles.checkbox,
                {
                  borderColor: checked ? theme.accent : theme.inputBorder,
                  backgroundColor: checked ? theme.accent : 'transparent',
                },
              ]}
            >
              {checked ? <Check size={11} color="#FFFFFF" /> : null}
            </View>
            <Text style={[styles.resultText, { color: theme.textPrimary, flex: 1 }]}>{item}</Text>
          </TouchableOpacity>
        );
      })}
      <View style={styles.previewActions}>
        <TouchableOpacity
          style={[styles.actionBtn, { backgroundColor: theme.accent }]}
          onPress={onApply}
          testID="ai-apply-subtasks-btn"
          accessibilityRole="button"
        >
          <Text style={styles.primaryActionText}>Add selected</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.actionBtn, { borderWidth: 1, borderColor: theme.inputBorder }]}
          onPress={onDismiss}
          accessibilityRole="button"
        >
          <Text style={[styles.secondaryActionText, { color: theme.textSecondary }]}>Dismiss</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  chipText: {
    fontSize: typography.xs,
    fontWeight: '600',
  },
  suggestionBanner: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  suggestionText: {
    fontSize: typography.xs,
    fontWeight: '600',
  },
  resultBox: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    gap: 6,
  },
  resultLabel: {
    fontSize: typography.xs,
    fontWeight: '700',
  },
  resultText: {
    fontSize: typography.sm,
    lineHeight: 18,
  },
  subtaskRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 3,
  },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  actionBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  primaryActionText: {
    color: '#FFFFFF',
    fontSize: typography.xs,
    fontWeight: '700',
  },
  secondaryActionText: {
    fontSize: typography.xs,
    fontWeight: '600',
  },
});
