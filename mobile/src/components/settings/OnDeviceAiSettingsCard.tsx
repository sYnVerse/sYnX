import React from 'react';
import { View, Text, Switch, TouchableOpacity } from 'react-native';
import { Cpu, RefreshCw } from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import { useOnDeviceAi } from '../../hooks/useOnDeviceAi';
import { typography, MIN_TOUCH_TARGET } from '../../theme/theme';
import { settingsStyles as styles } from './settingsStyles';

export interface OnDeviceAiSettingsCardProps {
  triggerImpact: () => void;
}

function getStatusBadge(
  status: string,
  ready: boolean,
): { label: string; color: string; bg: string } {
  if (ready) {
    return { label: 'Ready', color: '#10B981', bg: 'rgba(16, 185, 129, 0.14)' };
  }
  if (status === 'downloading') {
    return { label: 'Downloading', color: '#6366F1', bg: 'rgba(99, 102, 241, 0.14)' };
  }
  if (status === 'downloadable' || status === 'not-ready') {
    return { label: 'Not Ready', color: '#F59E0B', bg: 'rgba(245, 158, 11, 0.14)' };
  }
  return { label: 'Unavailable', color: '#64748B', bg: 'rgba(100, 116, 139, 0.14)' };
}

export const OnDeviceAiSettingsCard: React.FC<OnDeviceAiSettingsCardProps> = ({
  triggerImpact,
}) => {
  const { theme } = useTheme();
  const { enabled, availability, checkingAvailability, setEnabled, refreshAvailability } =
    useOnDeviceAi();
  const badge = getStatusBadge(availability.status, availability.ready);

  return (
    <View
      style={[
        styles.switchRow,
        { flexDirection: 'column', alignItems: 'stretch', gap: 8, marginTop: 4 },
      ]}
      testID="settings-on-device-ai-card"
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Cpu size={18} color={availability.ready ? theme.accent : theme.textSecondary} />
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
            <Text style={[styles.label, { color: theme.textPrimary }]}>On-Device AI</Text>
            <View
              style={{
                backgroundColor: badge.bg,
                paddingHorizontal: 7,
                paddingVertical: 2,
                borderRadius: 6,
              }}
            >
              <Text style={{ color: badge.color, fontSize: typography.xs, fontWeight: '700' }}>
                {checkingAvailability ? 'Checking…' : badge.label}
              </Text>
            </View>
          </View>
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            Runs 100% locally via Gemini Nano or Apple Foundation Models. No prompts, photos, or
            tasks leave your device.
          </Text>
        </View>
        <Switch
          value={enabled}
          onValueChange={(val) => {
            triggerImpact();
            void setEnabled(val);
          }}
          disabled={!availability.supported && !enabled}
          trackColor={{ false: theme.inputBg, true: theme.accentLight }}
          thumbColor={enabled ? theme.accent : theme.textMuted}
          accessibilityLabel="On-Device AI"
          testID="settings-on-device-ai-switch"
        />
      </View>

      {!availability.ready && availability.reason ? (
        <Text
          style={[styles.hint, { color: theme.textMuted }]}
          testID="settings-on-device-ai-reason"
        >
          {availability.reason}
        </Text>
      ) : null}

      <TouchableOpacity
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          alignSelf: 'flex-start',
          gap: 6,
          paddingHorizontal: 10,
          paddingVertical: 6,
          minHeight: MIN_TOUCH_TARGET - 8,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: theme.inputBorder,
          backgroundColor: theme.inputBg,
        }}
        onPress={() => {
          triggerImpact();
          void refreshAvailability();
        }}
        disabled={checkingAvailability}
        accessibilityRole="button"
        accessibilityLabel="Recheck On-Device AI availability"
        testID="settings-on-device-ai-refresh-btn"
      >
        <RefreshCw size={13} color={theme.textSecondary} />
        <Text style={{ fontSize: typography.xs, fontWeight: '600', color: theme.textPrimary }}>
          Recheck device support
        </Text>
      </TouchableOpacity>
    </View>
  );
};
