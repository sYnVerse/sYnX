import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View, Text, Switch, TouchableOpacity } from 'react-native';
import { Archive, Calendar, Check, Download, Sparkles } from 'lucide-react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../../context/ToastContext';
import { useTaskSortPreferences } from '../../hooks/useTaskSortPreferences';
import { setAppTaskSortMode } from '../../services/taskSortPreferences';
import { useQuickAddPreferences } from '../../hooks/useQuickAddPreferences';
import { setSmartQuickAddEnabled } from '../../services/quickAddPreferences';
import {
  updateArchiveSuggestionsPreference,
  useArchivePreferences,
} from '../../services/archivePreferences';
import {
  getAgendaIncludeSharedLists,
  setAgendaIncludeSharedLists,
} from '../../services/widgetPreferences';
import { syncAgendaWidget } from '../../services/widgetSync';
import { TASK_SORT_OPTIONS } from '../../shared';
import { getErrorMessage } from '../../utils/feedback';
import { exportCompletionsCsv } from '../../utils/exportCompletions';
import { MIN_TOUCH_TARGET } from '../../theme/theme';
import { OnDeviceAiSettingsCard } from './OnDeviceAiSettingsCard';
import { settingsStyles as styles } from './settingsStyles';

export interface TasksSettingsSectionProps {
  triggerImpact: () => void;
}

export const TasksSettingsSection: React.FC<TasksSettingsSectionProps> = ({ triggerImpact }) => {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { theme } = useTheme();
  const { showError, showSuccess, showToast } = useToast();
  const { appDefault: taskSortMode } = useTaskSortPreferences();
  const smartQuickAddEnabled = useQuickAddPreferences();
  const { archiveSuggestionsEnabled } = useArchivePreferences();
  const [agendaIncludeShared, setAgendaIncludeShared] = useState(true);
  const [exportingCsv, setExportingCsv] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleExportCompletions = async () => {
    if (exportingCsv) return;
    triggerImpact();
    setExportingCsv(true);
    try {
      const result = await exportCompletionsCsv();
      if (!mountedRef.current) return;
      if (result.status === 'copied') {
        showSuccess('Completion log CSV copied to clipboard');
      } else if (result.status === 'empty') {
        showToast(result.message, 'info');
      } else if (result.status === 'error') {
        showError(result.message);
      }
    } finally {
      if (mountedRef.current) {
        setExportingCsv(false);
      }
    }
  };

  useEffect(() => {
    let active = true;
    void getAgendaIncludeSharedLists(user?.userId).then((val) => {
      if (active) setAgendaIncludeShared(val);
    });
    return () => {
      active = false;
    };
  }, [user?.userId]);

  return (
    <>
      <View style={styles.sectionHeader}>
        <Sparkles size={16} color={theme.accent} />
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>Tasks</Text>
      </View>

      <View style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
        <View style={styles.switchRow}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
            <Sparkles size={18} color={theme.textSecondary} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.label, { color: theme.textPrimary }]}>Smart Quick Add</Text>
              <Text style={[styles.hint, { color: theme.textMuted }]}>
                Detect dates, times, repeats, priority, and duration as you type
              </Text>
            </View>
          </View>
          <Switch
            value={smartQuickAddEnabled}
            onValueChange={(val) => {
              triggerImpact();
              void setSmartQuickAddEnabled(val);
            }}
            trackColor={{ false: theme.inputBg, true: theme.accentLight }}
            thumbColor={smartQuickAddEnabled ? theme.accent : theme.textMuted}
            accessibilityLabel="Smart quick add"
            testID="settings-smart-quick-add-switch"
          />
        </View>

        <OnDeviceAiSettingsCard triggerImpact={triggerImpact} />

        <View style={styles.switchRow}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
            <Archive size={18} color={theme.textSecondary} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.label, { color: theme.textPrimary }]}>
                Suggest archiving completed lists
              </Text>
              <Text style={[styles.hint, { color: theme.textMuted }]}>
                Prompt to archive when you finish the last task in a list
              </Text>
            </View>
          </View>
          <Switch
            value={archiveSuggestionsEnabled}
            onValueChange={(val) => {
              triggerImpact();
              void updateArchiveSuggestionsPreference(val).catch((e) => {
                showError(getErrorMessage(e, "Couldn't update archive suggestions setting"));
              });
            }}
            trackColor={{ false: theme.inputBg, true: theme.accentLight }}
            thumbColor={archiveSuggestionsEnabled ? theme.accent : theme.textMuted}
            accessibilityLabel="Suggest archiving completed lists"
            testID="settings-archive-suggestions-switch"
          />
        </View>

        <View style={styles.switchRow}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
            <Calendar size={18} color={theme.textSecondary} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.label, { color: theme.textPrimary }]}>
                Include shared lists in Agenda widget
              </Text>
              <Text style={[styles.hint, { color: theme.textMuted }]}>
                Show overdue and due-today tasks from lists shared with you
              </Text>
            </View>
          </View>
          <Switch
            value={agendaIncludeShared}
            onValueChange={(val) => {
              triggerImpact();
              setAgendaIncludeShared(val);
              void setAgendaIncludeSharedLists(val, user?.userId).then(() =>
                syncAgendaWidget(queryClient, undefined, user?.userId),
              );
            }}
            trackColor={{ false: theme.inputBg, true: theme.accentLight }}
            thumbColor={agendaIncludeShared ? theme.accent : theme.textMuted}
            accessibilityLabel="Include shared lists in Agenda widget"
            testID="settings-agenda-include-shared-switch"
          />
        </View>

        <Text style={[styles.subLabel, { color: theme.textMuted, marginTop: 16 }]}>TASK ORDER</Text>
        <View
          style={styles.themeRow}
          accessibilityRole="radiogroup"
          accessibilityLabel="Task order"
        >
          {TASK_SORT_OPTIONS.map((opt) => {
            const selected = taskSortMode === opt.value;
            return (
              <TouchableOpacity
                key={opt.value}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={`Task order: ${opt.label}`}
                accessibilityHint={opt.description}
                style={[
                  styles.themeOption,
                  { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                  selected && {
                    backgroundColor: theme.accentLight,
                    borderColor: theme.accent,
                    borderWidth: 2,
                  },
                ]}
                onPress={() => {
                  triggerImpact();
                  void setAppTaskSortMode(opt.value);
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.themeOptionText, { color: theme.textPrimary }]}>
                    {opt.label}
                  </Text>
                  <Text style={[styles.hint, { color: theme.textMuted }]}>{opt.description}</Text>
                </View>
                {selected && <Check size={14} color={theme.accent} />}
              </TouchableOpacity>
            );
          })}
        </View>
        <Text style={[styles.hint, { color: theme.textMuted, marginTop: -8 }]}>
          Applies to all your lists on this phone. To change one list, edit it on the Lists tab.
        </Text>

        <Text style={[styles.subLabel, { color: theme.textMuted, marginTop: 16 }]}>
          DATA EXPORT
        </Text>
        <TouchableOpacity
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingVertical: 10,
            paddingHorizontal: 12,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: theme.inputBorder,
            backgroundColor: theme.inputBg,
            minHeight: MIN_TOUCH_TARGET,
            opacity: exportingCsv ? 0.7 : 1,
          }}
          onPress={() => void handleExportCompletions()}
          disabled={exportingCsv}
          accessibilityRole="button"
          accessibilityLabel="Export completion log as CSV"
          testID="settings-export-completions-csv-btn"
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
            <Download size={18} color={theme.accent} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.label, { color: theme.textPrimary }]}>
                Export completion log (CSV)
              </Text>
              <Text style={[styles.hint, { color: theme.textMuted }]}>
                Save or share your completed tasks history
              </Text>
            </View>
          </View>
          {exportingCsv ? <ActivityIndicator size="small" color={theme.accent} /> : null}
        </TouchableOpacity>
      </View>
    </>
  );
};
