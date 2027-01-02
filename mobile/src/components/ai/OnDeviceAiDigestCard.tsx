import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Cpu, Sparkles } from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import { useOnDeviceAi } from '../../hooks/useOnDeviceAi';
import {
  getOnDeviceAiErrorMessage,
  summarizeBacklogDigest,
  type BacklogDigestInput,
} from '../../services/onDeviceAi';
import { spacing, typography } from '../../theme/theme';

export interface OnDeviceAiDigestCardProps {
  input: BacklogDigestInput;
  triggerImpact?: () => void;
}

function formatDigestPlaceholder(input: BacklogDigestInput): string {
  return `Local summary of ${input.overdueTasks.length} overdue and ${input.todayTasks.length} due today.`;
}

export const OnDeviceAiDigestCard: React.FC<OnDeviceAiDigestCardProps> = ({
  input,
  triggerImpact,
}) => {
  const { theme } = useTheme();
  const { isUsable } = useOnDeviceAi();
  const [loading, setLoading] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const totalCount = input.todayTasks.length + input.overdueTasks.length;
  if (!isUsable || totalCount === 0) return null;

  const handleSummarize = async () => {
    if (loading) return;
    triggerImpact?.();
    setErrorMsg(null);
    setLoading(true);
    const result = await summarizeBacklogDigest(input);
    setLoading(false);
    if (!result.ok) {
      setErrorMsg(getOnDeviceAiErrorMessage(result.code));
      return;
    }
    setSummary(result.value);
  };

  return (
    <View
      style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}
      testID="on-device-ai-digest-card"
    >
      <View style={styles.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Cpu size={14} color={theme.accent} />
          <Text style={[styles.label, { color: theme.accent }]}>On-Device AI Digest</Text>
        </View>
        <TouchableOpacity
          testID="ai-digest-generate-btn"
          style={[styles.btn, { backgroundColor: theme.accentLight }]}
          onPress={() => void handleSummarize()}
          disabled={loading}
          accessibilityRole="button"
          accessibilityLabel="Summarize today and overdue tasks on-device"
        >
          {loading ? (
            <ActivityIndicator size="small" color={theme.accent} />
          ) : (
            <Sparkles size={13} color={theme.accent} />
          )}
          <Text style={[styles.btnText, { color: theme.accent }]}>
            {summary ? 'Refresh' : 'Summarize'}
          </Text>
        </TouchableOpacity>
      </View>

      {errorMsg ? <Text style={[styles.hint, { color: '#F59E0B' }]}>{errorMsg}</Text> : null}

      <Text
        style={[
          summary ? styles.summary : styles.hint,
          { color: summary ? theme.textPrimary : theme.textMuted },
        ]}
        testID={summary ? 'ai-digest-summary' : undefined}
      >
        {summary ?? formatDigestPlaceholder(input)}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: spacing.sm,
    marginHorizontal: spacing.md,
    marginBottom: spacing.sm,
    gap: 6,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  label: {
    fontSize: typography.xs,
    fontWeight: '700',
  },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  btnText: {
    fontSize: typography.xs,
    fontWeight: '700',
  },
  summary: {
    fontSize: typography.sm,
    lineHeight: 18,
  },
  hint: {
    fontSize: typography.xs,
  },
});
