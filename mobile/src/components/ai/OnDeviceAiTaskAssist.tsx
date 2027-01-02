import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Cpu, FileText, FolderInput, ListChecks, Sparkles } from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import { useOnDeviceAi } from '../../hooks/useOnDeviceAi';
import {
  useOnDeviceAiTaskAssist,
  type OnDeviceAiAssistAction,
} from '../../hooks/useOnDeviceAiTaskAssist';
import type { AiListOption, ParsedTaskCapture } from '../../services/onDeviceAi';
import { spacing, typography } from '../../theme/theme';
import {
  NotesSummaryBox,
  OnDeviceAiActionChip,
  SubtasksPreviewBox,
  SuggestedListBanner,
} from './OnDeviceAiAssistParts';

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

interface ActionChipConfig {
  id: Exclude<OnDeviceAiAssistAction, null>;
  visible: boolean;
  testID: string;
  label: string;
  accessibilityLabel: string;
  icon: React.ReactNode;
  onPress: () => void;
}

function buildActionChips(
  assist: ReturnType<typeof useOnDeviceAiTaskAssist>,
  isEditing: boolean,
  accentColor: string,
): ActionChipConfig[] {
  return [
    {
      id: 'parse',
      visible: assist.canParse,
      testID: 'ai-parse-task-btn',
      label: isEditing ? 'Smart refine' : 'Parse with AI',
      accessibilityLabel: 'Parse task with On-Device AI',
      icon: <Sparkles size={13} color={accentColor} />,
      onPress: () => void assist.runParse(),
    },
    {
      id: 'breakdown',
      visible: assist.canBreakdown,
      testID: 'ai-breakdown-subtasks-btn',
      label: 'Break down subtasks',
      accessibilityLabel: 'Break down into subtasks with On-Device AI',
      icon: <ListChecks size={13} color={accentColor} />,
      onPress: () => void assist.runBreakdown(),
    },
    {
      id: 'route',
      visible: assist.canRoute,
      testID: 'ai-suggest-list-btn',
      label: 'Suggest list',
      accessibilityLabel: 'Suggest best list with On-Device AI',
      icon: <FolderInput size={13} color={accentColor} />,
      onPress: () => void assist.runRoute(),
    },
    {
      id: 'summary',
      visible: assist.canSummarize,
      testID: 'ai-summarize-notes-btn',
      label: 'Summarize notes',
      accessibilityLabel: 'Summarize notes with On-Device AI',
      icon: <FileText size={13} color={accentColor} />,
      onPress: () => void assist.runSummary(),
    },
  ];
}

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
  const assist = useOnDeviceAiTaskAssist({
    text,
    notes,
    lists,
    onApplyParsedCapture,
    onApplySubtasks,
    onSelectList,
    triggerImpact,
  });

  if (!isUsable || !assist.hasAnyAction) return null;

  const visibleChips = buildActionChips(assist, isEditing, theme.accent).filter((c) => c.visible);
  const canAcceptList = Boolean(
    assist.listSuggestion && assist.listSuggestion.listId !== selectedListId && onSelectList,
  );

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
        {visibleChips.map((chip) => (
          <OnDeviceAiActionChip
            key={chip.id}
            testID={chip.testID}
            label={chip.label}
            accessibilityLabel={chip.accessibilityLabel}
            icon={chip.icon}
            busy={assist.busyAction === chip.id}
            disabled={assist.busyAction !== null}
            onPress={chip.onPress}
          />
        ))}
      </View>

      {assist.errorMsg ? (
        <Text style={[localStyles.hint, { color: '#F59E0B' }]} testID="ai-assist-error">
          {assist.errorMsg}
        </Text>
      ) : null}

      {canAcceptList && assist.listSuggestion ? (
        <SuggestedListBanner
          suggestion={assist.listSuggestion}
          onAccept={assist.applySuggestedList}
        />
      ) : null}

      {assist.notesSummary ? <NotesSummaryBox summary={assist.notesSummary} /> : null}

      {assist.proposedSubtasks.length > 0 ? (
        <SubtasksPreviewBox
          subtasks={assist.proposedSubtasks}
          selectedSubtasks={assist.selectedSubtasks}
          onToggle={assist.toggleSubtask}
          onApply={assist.applySelectedSubtasks}
          onDismiss={assist.dismissSubtasks}
        />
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
  hint: {
    fontSize: typography.xs,
  },
});
