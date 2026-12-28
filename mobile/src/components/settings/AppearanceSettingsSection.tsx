import React from 'react';
import { View, Text, Switch, TouchableOpacity } from 'react-native';
import { Check, Palette, Snowflake, Vibrate } from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import { useTimeFormatPreference } from '../../hooks/useTimeFormatPreference';
import type { TimeFormatPreference } from '../../shared/reminder-time';
import type { ThemeMode } from '../../theme/theme';
import { settingsStyles as styles } from './settingsStyles';

export interface AppearanceSettingsSectionProps {
  triggerImpact: () => void;
}

const THEME_OPTIONS: {
  mode: ThemeMode;
  label: string;
  preview: string;
  previewBorder?: boolean;
}[] = [
  { mode: 'system', label: 'System', preview: 'auto' },
  { mode: 'dark', label: 'Modern Glass Dark', preview: '#0F172A' },
  { mode: 'light', label: 'Light Pastel', preview: '#FAF7F2', previewBorder: true },
  { mode: 'christmas', label: 'Christmas (Winter Night)', preview: '#09141C', previewBorder: true },
];

const TIME_FORMAT_OPTIONS: { value: TimeFormatPreference; label: string; example?: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: '24h', label: '24-hour', example: '14:30' },
  { value: '12h', label: '12-hour', example: '2:30 PM' },
];

export const AppearanceSettingsSection: React.FC<AppearanceSettingsSectionProps> = ({
  triggerImpact,
}) => {
  const {
    theme,
    themeMode,
    setThemeMode,
    hapticsEnabled,
    setHapticsEnabled,
    isChristmasTheme,
    festiveAnimationsEnabled,
    setFestiveAnimationsEnabled,
    reduceMotionEnabled,
  } = useTheme();
  const {
    timeFormat,
    use24Hour,
    use24HourPicker,
    systemUses24Hour,
    setTimeFormat,
    setUse24HourPicker,
  } = useTimeFormatPreference();

  return (
    <>
      <View style={styles.sectionHeader}>
        <Palette size={16} color={theme.accent} />
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
          Appearance & Haptics
        </Text>
      </View>

      <View style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
        <Text style={[styles.subLabel, { color: theme.textMuted }]}>THEME PREFERENCE</Text>
        <View style={styles.themeRow}>
          {THEME_OPTIONS.map((opt) => {
            const selected = themeMode === opt.mode;
            return (
              <TouchableOpacity
                key={opt.mode}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={`Theme ${opt.label}`}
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
                  setThemeMode(opt.mode);
                }}
              >
                {opt.preview === 'auto' ? (
                  <View style={styles.systemPreview}>
                    <View style={[styles.systemHalf, { backgroundColor: '#0F172A' }]} />
                    <View style={[styles.systemHalf, { backgroundColor: '#FAF7F2' }]} />
                  </View>
                ) : (
                  <View
                    style={[
                      styles.colorPreviewCircle,
                      {
                        backgroundColor: opt.preview,
                        borderColor: opt.previewBorder ? '#CBD5E1' : 'transparent',
                        borderWidth: opt.previewBorder ? 1 : 0,
                      },
                    ]}
                  />
                )}
                <Text style={[styles.themeOptionText, { color: theme.textPrimary }]}>
                  {opt.label}
                </Text>
                {selected && <Check size={14} color={theme.accent} />}
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={[styles.subLabel, { color: theme.textMuted }]}>TIME FORMAT</Text>
        <View
          style={[styles.themeRow, { flexDirection: 'row', flexWrap: 'wrap' }]}
          accessibilityRole="radiogroup"
          accessibilityLabel="Time format"
        >
          {TIME_FORMAT_OPTIONS.map((opt) => {
            const selected = timeFormat === opt.value;
            const autoExample =
              opt.value === 'auto' && typeof systemUses24Hour === 'boolean'
                ? systemUses24Hour
                  ? '24h'
                  : '12h'
                : undefined;
            const displayExample = opt.example ?? autoExample;
            return (
              <TouchableOpacity
                key={opt.value}
                testID={`settings-time-format-${opt.value}`}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={
                  displayExample
                    ? `Time format ${opt.label}, ${displayExample}`
                    : `Time format ${opt.label}`
                }
                style={[
                  styles.themeOption,
                  {
                    flexGrow: 1,
                    backgroundColor: theme.inputBg,
                    borderColor: theme.inputBorder,
                    justifyContent: 'center',
                  },
                  selected && {
                    backgroundColor: theme.accentLight,
                    borderColor: theme.accent,
                    borderWidth: 2,
                  },
                ]}
                onPress={() => {
                  triggerImpact();
                  void setTimeFormat(opt.value);
                }}
              >
                <Text style={[styles.themeOptionText, { flex: 0, color: theme.textPrimary }]}>
                  {displayExample ? `${opt.label} (${displayExample})` : opt.label}
                </Text>
                {selected && <Check size={14} color={theme.accent} />}
              </TouchableOpacity>
            );
          })}
        </View>

        {!use24Hour ? (
          <View style={[styles.switchRow, { marginTop: -4, marginBottom: 8 }]}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={[styles.label, { color: theme.textPrimary }]}>
                Use 24-hour time picker
              </Text>
              <Text style={{ fontSize: 12, color: theme.textMuted, marginTop: 2 }}>
                Skip the AM/PM toggle when picking times while keeping reminder labels in 12-hour
                format.
              </Text>
            </View>
            <Switch
              testID="settings-use-24h-picker-switch"
              value={use24HourPicker}
              onValueChange={(val) => {
                triggerImpact();
                void setUse24HourPicker(val);
              }}
              trackColor={{ false: theme.inputBg, true: theme.accentLight }}
              thumbColor={use24HourPicker ? theme.accent : theme.textMuted}
              accessibilityLabel="Use 24-hour time picker"
            />
          </View>
        ) : null}

        <View style={styles.switchRow}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
            <Vibrate size={18} color={theme.textSecondary} />
            <Text style={[styles.label, { color: theme.textPrimary }]}>
              Tactile Haptic Feedback
            </Text>
          </View>
          <Switch
            value={hapticsEnabled}
            onValueChange={(val) => {
              triggerImpact();
              setHapticsEnabled(val);
            }}
            trackColor={{ false: theme.inputBg, true: theme.accentLight }}
            thumbColor={hapticsEnabled ? theme.accent : theme.textMuted}
            accessibilityLabel="Tactile haptic feedback"
          />
        </View>

        {isChristmasTheme ? (
          <View
            style={[
              styles.switchRow,
              { borderTopWidth: 1, borderTopColor: theme.cardBorder, marginTop: 4, paddingTop: 12 },
            ]}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                flex: 1,
                paddingRight: 8,
              }}
            >
              <Snowflake size={18} color={theme.textSecondary} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.label, { color: theme.textPrimary }]}>Festive animations</Text>
                <Text style={{ fontSize: 12, color: theme.textMuted, marginTop: 2 }}>
                  {reduceMotionEnabled
                    ? 'Paused because OS Reduce Motion is enabled'
                    : 'Falling snow, sleigh glide, snowman & sparkles'}
                </Text>
              </View>
            </View>
            <Switch
              testID="festive-animations-switch"
              value={festiveAnimationsEnabled}
              onValueChange={(val) => {
                triggerImpact();
                setFestiveAnimationsEnabled(val);
              }}
              trackColor={{ false: theme.inputBg, true: theme.accentLight }}
              thumbColor={festiveAnimationsEnabled ? theme.accent : theme.textMuted}
              accessibilityLabel="Festive animations"
            />
          </View>
        ) : null}
      </View>
    </>
  );
};
