import React from 'react';
import { View, Text, Switch, TouchableOpacity, Platform, Linking } from 'react-native';
import {
  Calendar as CalendarIcon,
  Check,
  ChevronRight,
  ExternalLink,
  Info,
} from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import { openCalendarApp, type CompletedEventBehavior } from '../../services/calendar';
import { CalendarPickerModal } from '../CalendarPickerModal';
import { GoogleTasksSettingsCard } from './GoogleTasksSettingsCard';
import { useIntegrationsSettings } from '../../hooks/settings/useIntegrationsSettings';
import { settingsStyles as styles } from './settingsStyles';

const COMPLETED_BEHAVIOR_OPTIONS: {
  value: CompletedEventBehavior;
  label: string;
  description: string;
}[] = [
  {
    value: 'mark_done',
    label: 'Mark as done',
    description: 'Keep the event, add ✅ to its title and the completion date to its description',
  },
  {
    value: 'delete',
    label: 'Delete event',
    description: 'Remove the event from your calendar',
  },
];

export interface IntegrationsSettingsSectionProps {
  onSummaryChange?: (summary: string, warningVisible: boolean) => void;
  triggerImpact: () => void;
}

export const IntegrationsSettingsSection: React.FC<IntegrationsSettingsSectionProps> = ({
  onSummaryChange,
  triggerImpact,
}) => {
  const { theme } = useTheme();
  const {
    calendarSync,
    calendarPermission,
    calendarWarningVisible,
    targetCalendar,
    completedBehavior,
    availableCalendars,
    showCalendarPicker,
    handleCloseCalendarPicker,
    handleToggleCalendarSync,
    handleOpenCalendarPicker,
    handleSelectCalendar,
    handleCreateDedicatedCalendar,
    handleSelectCompletedBehavior,
  } = useIntegrationsSettings({
    onSummaryChange,
    triggerImpact,
  });

  return (
    <>
      <View style={styles.sectionHeader}>
        <CalendarIcon size={16} color={theme.accent} />
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
          Device Calendar Integration
        </Text>
      </View>

      <View style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
        <View style={styles.switchRow}>
          <Text style={[styles.label, { color: theme.textPrimary, flex: 1 }]}>
            Sync Tasks to Device Calendar
          </Text>
          <Switch
            value={calendarSync}
            onValueChange={handleToggleCalendarSync}
            trackColor={{ false: theme.inputBg, true: theme.accentLight }}
            thumbColor={calendarSync ? theme.accent : theme.textMuted}
            accessibilityLabel="Sync tasks to device calendar"
          />
        </View>
        {calendarWarningVisible && (
          <View
            style={[
              styles.calendarWarningCard,
              { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
            ]}
          >
            <View style={styles.guidanceHeader}>
              <Info size={16} color={theme.accent} />
              <Text style={[styles.guidanceTitle, { color: theme.textPrimary }]}>
                Calendar access is off in system settings
              </Text>
            </View>
            <Text style={[styles.hint, { color: theme.textMuted, marginBottom: 12 }]}>
              Tasks cannot sync to your calendar while permission is off.
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity
                style={[
                  styles.linkBtn,
                  { flex: 1, borderColor: theme.inputBorder, backgroundColor: theme.cardBg },
                ]}
                onPress={() => Linking.openSettings()}
                accessibilityRole="button"
                accessibilityLabel="Open system settings"
              >
                <ExternalLink size={14} color={theme.accent} />
                <Text style={[styles.linkBtnText, { color: theme.accent }]}>Open settings</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.linkBtn,
                  { flex: 1, borderColor: theme.inputBorder, backgroundColor: theme.cardBg },
                ]}
                onPress={() => handleToggleCalendarSync(false)}
                accessibilityRole="button"
                accessibilityLabel="Turn sync off"
              >
                <Text style={[styles.linkBtnText, { color: theme.textMuted }]}>Turn sync off</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
        {calendarSync ? (
          <>
            <TouchableOpacity
              style={[
                styles.calendarTargetRow,
                {
                  borderTopColor: theme.cardBorder,
                  backgroundColor: theme.inputBg,
                  borderColor: theme.inputBorder,
                },
              ]}
              onPress={handleOpenCalendarPicker}
              accessibilityRole="button"
              accessibilityLabel="Change target calendar"
            >
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text style={[styles.subLabel, { color: theme.textMuted }]}>TARGET CALENDAR</Text>
                <Text
                  style={[styles.calendarTargetName, { color: theme.textPrimary }]}
                  numberOfLines={1}
                >
                  {targetCalendar?.title || 'sYnX Tasks'}
                  {targetCalendar?.sourceName ? ` (${targetCalendar.sourceName})` : ''}
                </Text>
              </View>
              <View
                style={[
                  styles.changeBadge,
                  { backgroundColor: theme.accentLight, borderColor: theme.accent },
                ]}
              >
                <Text style={[styles.changeBadgeText, { color: theme.accent }]}>Change</Text>
                <ChevronRight size={14} color={theme.accent} />
              </View>
            </TouchableOpacity>

            <Text style={[styles.subLabel, { color: theme.textMuted, marginTop: 16 }]}>
              WHEN A TASK IS DONE
            </Text>
            <View
              style={styles.themeRow}
              accessibilityRole="radiogroup"
              accessibilityLabel="When a task is done"
            >
              {COMPLETED_BEHAVIOR_OPTIONS.map((opt) => {
                const selected = completedBehavior === opt.value;
                return (
                  <TouchableOpacity
                    key={opt.value}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`When a task is done: ${opt.label}`}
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
                    onPress={() => handleSelectCompletedBehavior(opt.value)}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.themeOptionText, { color: theme.textPrimary }]}>
                        {opt.label}
                      </Text>
                      <Text style={[styles.hint, { color: theme.textMuted }]}>
                        {opt.description}
                      </Text>
                    </View>
                    {selected && <Check size={14} color={theme.accent} />}
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Guidance banner for Android when syncing to a dedicated local calendar */}
            {Platform.OS === 'android' &&
            (targetCalendar?.isDedicated || targetCalendar?.isLocal) ? (
              <View
                style={[
                  styles.calendarGuidanceCard,
                  {
                    backgroundColor: 'rgba(245, 158, 11, 0.08)',
                    borderColor: 'rgba(245, 158, 11, 0.3)',
                  },
                ]}
              >
                <View style={styles.guidanceHeader}>
                  <Info size={16} color="#D97706" />
                  <Text style={[styles.guidanceTitle, { color: '#D97706' }]}>
                    Google Calendar Setup Required
                  </Text>
                </View>
                <Text style={[styles.guidanceText, { color: theme.textPrimary }]}>
                  Google Calendar hides local calendars by default. To display sYnX tasks:
                </Text>
                <View style={styles.guidanceSteps}>
                  <Text style={[styles.guidanceStep, { color: theme.textMuted }]}>
                    1. Open the Google Calendar app
                  </Text>
                  <Text style={[styles.guidanceStep, { color: theme.textMuted }]}>
                    2. Tap{' '}
                    <Text style={{ fontWeight: '700', color: theme.textPrimary }}>
                      ☰ Menu → Settings → Manage accounts
                    </Text>
                  </Text>
                  <Text style={[styles.guidanceStep, { color: theme.textMuted }]}>
                    3. Under{' '}
                    <Text style={{ fontWeight: '700', color: theme.textPrimary }}>
                      Non-Google accounts
                    </Text>
                    , toggle on{' '}
                    <Text style={{ fontWeight: '700', color: theme.textPrimary }}>sYnX</Text>
                  </Text>
                </View>
                <TouchableOpacity
                  style={[styles.openCalendarBtn, { backgroundColor: theme.accent }]}
                  onPress={() => openCalendarApp()}
                  accessibilityRole="button"
                  accessibilityLabel="Open Calendar App"
                >
                  <ExternalLink size={14} color="#FFFFFF" />
                  <Text style={styles.openCalendarBtnText}>Open Calendar App</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <Text style={[styles.hint, { color: theme.textMuted, marginTop: 8 }]}>
                {targetCalendar?.title
                  ? `Tasks with reminders automatically sync to "${targetCalendar.title}".`
                  : 'Tasks with reminders will automatically sync to your selected calendar.'}
              </Text>
            )}
          </>
        ) : (
          <Text style={[styles.subLabel, { color: theme.textMuted, marginTop: 4 }]}>
            Permission status: {calendarPermission}
          </Text>
        )}
      </View>

      <CalendarPickerModal
        visible={showCalendarPicker}
        onClose={handleCloseCalendarPicker}
        calendars={availableCalendars}
        selectedCalendarId={targetCalendar?.id}
        onSelectCalendar={handleSelectCalendar}
        onCreateDedicatedCalendar={handleCreateDedicatedCalendar}
      />

      <GoogleTasksSettingsCard triggerImpact={triggerImpact} />
    </>
  );
};
