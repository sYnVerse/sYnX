import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Check, Cpu, FileText, FolderInput, ListChecks, Sparkles } from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import { useOnDeviceAi } from '../../hooks/useOnDeviceAi';
import {
  breakdownTaskIntoSubtasks,
  getOnDeviceAiErrorMessage,
  parseTaskCaptureWithOnDeviceAi,
  suggestListForTask,
  summarizeTaskNotes,
  type AiListOption,
  type ListRoutingSuggestion,
  type ParsedTaskCapture,
} from '../../services/onDeviceAi';
import { spacing, typography } from '../../theme/theme';

export interface OnDeviceAiTaskAssistProps {
  text: string;
  notes?: string;
  lists: readonly AiListOption[];
  selectedListId?: string | null;
  isEditing: boolean;
  onApplyParsedCapture: (parsed: ParsedTaskCapture) => void;
  onApplySubtasks?: (subtasks: string[]) => void;
  onSelectList?: (listId: string) => void;
  triggerImpact?: () => void;
}

type ActiveAction = 'parse' | 'breakdown' | 'route' | 'summary' | null;

export const OnDeviceAiTaskAssist: React.FC<OnDeviceAiTaskAssistProps> = ({
  text,
  notes,
  lists,
  selectedListId,
  isEditing,
  onApplyParsedCapture,
  onApplySubtasks,
  onSelectList,
  triggerImpact,
}) => {
  const { theme } = useTheme();
  const { isUsable } = useOnDeviceAi();
  const [busyAction, setBusyAction] = useState<ActiveAction>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [proposedSubtasks, setProposedSubtasks] = useState<string[]>([]);
  const [selectedSubtasks, setSelectedSubtasks] = useState<ReadonlySet<string>>(() => new Set());
  const [listSuggestion, setListSuggestion] = useState<ListRoutingSuggestion | null>(null);
  const [notesSummary, setNotesSummary] = useState<string | null>(null);

  if (!isUsable) return null;

  const trimmedText = text.trim();
  const trimmedNotes = (notes ?? '').trim();
  const canParse = trimmedText.length >= 3;
  const canBreakdown = trimmedText.length >= 3 && Boolean(onApplySubtasks);
  const canRoute = trimmedText.length >= 3 && lists.length > 1 && Boolean(onSelectList);
  const canSummarize = trimmedNotes.length >= 120;

  const hasAnyAction = [canParse, canBreakdown, canRoute, canSummarize].some(Boolean);
  if (!hasAnyAction) return null;

  const runParse = async () => {
    if (busyAction || !canParse) return;
    triggerImpact?.();
    setErrorMsg(null);
    setBusyAction('parse');
    const result = await parseTaskCaptureWithOnDeviceAi(trimmedText, lists);
    setBusyAction(null);
    if (!result.ok) {
      setErrorMsg(getOnDeviceAiErrorMessage(result.code));
      return;
    }
    onApplyParsedCapture(result.value);
    if (result.value.subtasks.length > 0 && onApplySubtasks) {
      setProposedSubtasks(result.value.subtasks);
      setSelectedSubtasks(new Set(result.value.subtasks));
    }
  };

  const runBreakdown = async () => {
    if (busyAction || !canBreakdown) return;
    triggerImpact?.();
    setErrorMsg(null);
    setBusyAction('breakdown');
    const result = await breakdownTaskIntoSubtasks(trimmedText, trimmedNotes);
    setBusyAction(null);
    if (!result.ok) {
      setErrorMsg(getOnDeviceAiErrorMessage(result.code));
      return;
    }
    setProposedSubtasks(result.value);
    setSelectedSubtasks(new Set(result.value));
  };

  const runRoute = async () => {
    if (busyAction || !canRoute) return;
    triggerImpact?.();
    setErrorMsg(null);
    setBusyAction('route');
    const result = await suggestListForTask(trimmedText, lists, trimmedNotes);
    setBusyAction(null);
    if (!result.ok) {
      setErrorMsg(getOnDeviceAiErrorMessage(result.code));
      return;
    }
    if (!result.value) {
      setErrorMsg('No stronger list match found on-device.');
      return;
    }
    setListSuggestion(result.value);
  };

  const runSummary = async () => {
    if (busyAction || !canSummarize) return;
    triggerImpact?.();
    setErrorMsg(null);
    setBusyAction('summary');
    const result = await summarizeTaskNotes(trimmedNotes);
    setBusyAction(null);
    if (!result.ok) {
      setErrorMsg(getOnDeviceAiErrorMessage(result.code));
      return;
    }
    setNotesSummary(result.value);
  };

  const toggleSubtask = (item: string) => {
    setSelectedSubtasks((prev) => {
      const next = new Set(prev);
      if (next.has(item)) next.delete(item);
      else next.add(item);
      return next;
    });
  };

  const applySelectedSubtasks = () => {
    const chosen = proposedSubtasks.filter((item) => selectedSubtasks.has(item));
    if (chosen.length === 0 || !onApplySubtasks) return;
    triggerImpact?.();
    onApplySubtasks(chosen);
    setProposedSubtasks([]);
    setSelectedSubtasks(new Set());
  };

  return (
    <View
      style={[
        localStyles.container,
        { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
      ]}
      testID="on-device-ai-task-assist"
    >
      <View style={localStyles.headerRow}>
        <Cpu size={13} color={theme.accent} />
        <Text style={[localStyles.headerLabel, { color: theme.accent }]}>On-Device AI</Text>
      </View>

      <View style={localStyles.chipRow}>
        {canParse ? (
          <TouchableOpacity
            testID="ai-parse-task-btn"
            style={[
              localStyles.chip,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
            onPress={() => void runParse()}
            disabled={busyAction !== null}
            accessibilityRole="button"
            accessibilityLabel="Parse task with On-Device AI"
          >
            {busyAction === 'parse' ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <Sparkles size={13} color={theme.accent} />
            )}
            <Text style={[localStyles.chipText, { color: theme.textPrimary }]} numberOfLines={1}>
              {isEditing ? 'Smart refine' : 'Parse with AI'}
            </Text>
          </TouchableOpacity>
        ) : null}

        {canBreakdown ? (
          <TouchableOpacity
            testID="ai-breakdown-subtasks-btn"
            style={[
              localStyles.chip,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
            onPress={() => void runBreakdown()}
            disabled={busyAction !== null}
            accessibilityRole="button"
            accessibilityLabel="Break down into subtasks with On-Device AI"
          >
            {busyAction === 'breakdown' ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <ListChecks size={13} color={theme.accent} />
            )}
            <Text style={[localStyles.chipText, { color: theme.textPrimary }]} numberOfLines={1}>
              Break down subtasks
            </Text>
          </TouchableOpacity>
        ) : null}

        {canRoute ? (
          <TouchableOpacity
            testID="ai-suggest-list-btn"
            style={[
              localStyles.chip,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
            onPress={() => void runRoute()}
            disabled={busyAction !== null}
            accessibilityRole="button"
            accessibilityLabel="Suggest best list with On-Device AI"
          >
            {busyAction === 'route' ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <FolderInput size={13} color={theme.accent} />
            )}
            <Text style={[localStyles.chipText, { color: theme.textPrimary }]} numberOfLines={1}>
              Suggest list
            </Text>
          </TouchableOpacity>
        ) : null}

        {canSummarize ? (
          <TouchableOpacity
            testID="ai-summarize-notes-btn"
            style={[
              localStyles.chip,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
            onPress={() => void runSummary()}
            disabled={busyAction !== null}
            accessibilityRole="button"
            accessibilityLabel="Summarize notes with On-Device AI"
          >
            {busyAction === 'summary' ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <FileText size={13} color={theme.accent} />
            )}
            <Text style={[localStyles.chipText, { color: theme.textPrimary }]} numberOfLines={1}>
              Summarize notes
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {errorMsg ? (
        <Text style={[localStyles.hint, { color: '#F59E0B' }]} testID="ai-assist-error">
          {errorMsg}
        </Text>
      ) : null}

      {listSuggestion && listSuggestion.listId !== selectedListId && onSelectList ? (
        <TouchableOpacity
          testID="ai-suggested-list-chip"
          style={[
            localStyles.suggestionBanner,
            { backgroundColor: theme.accentLight, borderColor: theme.accent },
          ]}
          onPress={() => {
            triggerImpact?.();
            onSelectList(listSuggestion.listId);
            setListSuggestion(null);
          }}
          accessibilityRole="button"
          accessibilityLabel={`Move to suggested list ${listSuggestion.listName}`}
        >
          <Text style={[localStyles.suggestionText, { color: theme.textPrimary }]}>
            Suggested list: {listSuggestion.listName} — {listSuggestion.reason}
          </Text>
        </TouchableOpacity>
      ) : null}

      {notesSummary ? (
        <View
          style={[
            localStyles.resultBox,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
          testID="ai-notes-summary"
        >
          <Text style={[localStyles.resultLabel, { color: theme.textMuted }]}>
            On-device summary
          </Text>
          <Text style={[localStyles.resultText, { color: theme.textPrimary }]}>{notesSummary}</Text>
        </View>
      ) : null}

      {proposedSubtasks.length > 0 ? (
        <View
          style={[
            localStyles.resultBox,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
          testID="ai-subtasks-preview"
        >
          <Text style={[localStyles.resultLabel, { color: theme.textMuted }]}>
            Review subtasks before adding
          </Text>
          {proposedSubtasks.map((item) => {
            const checked = selectedSubtasks.has(item);
            return (
              <TouchableOpacity
                key={item}
                style={localStyles.subtaskRow}
                onPress={() => toggleSubtask(item)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked }}
              >
                <View
                  style={[
                    localStyles.checkbox,
                    {
                      borderColor: checked ? theme.accent : theme.inputBorder,
                      backgroundColor: checked ? theme.accent : 'transparent',
                    },
                  ]}
                >
                  {checked ? <Check size={11} color="#FFFFFF" /> : null}
                </View>
                <Text style={[localStyles.resultText, { color: theme.textPrimary, flex: 1 }]}>
                  {item}
                </Text>
              </TouchableOpacity>
            );
          })}
          <View style={localStyles.previewActions}>
            <TouchableOpacity
              style={[localStyles.actionBtn, { backgroundColor: theme.accent }]}
              onPress={applySelectedSubtasks}
              testID="ai-apply-subtasks-btn"
              accessibilityRole="button"
            >
              <Text style={localStyles.primaryActionText}>Add selected</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[localStyles.actionBtn, { borderWidth: 1, borderColor: theme.inputBorder }]}
              onPress={() => setProposedSubtasks([])}
              accessibilityRole="button"
            >
              <Text style={[localStyles.secondaryActionText, { color: theme.textSecondary }]}>
                Dismiss
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
    </View>
  );
};

const localStyles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderRadius: 12,
    padding: spacing.sm,
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
    gap: 8,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  headerLabel: {
    fontSize: typography.xs,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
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
  hint: {
    fontSize: typography.xs,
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
