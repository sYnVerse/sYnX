import React from 'react';
import { View, Text, Switch, TextInput, TouchableOpacity, ActivityIndicator } from 'react-native';
import { Bell, ChevronRight, ExternalLink, Smartphone } from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import { openAppSystemSettings } from '../../services/notifications';
import { formatReminderSnoozeLabel, REMINDER_SNOOZE_PRESET_MINUTES } from '../../shared';
import { PhoneCarrierPickerModal } from '../PhoneCarrierPickerModal';
import {
  useNotificationsSettings,
  type NotificationChannelsState,
  type SettingsSectionActions,
} from '../../hooks/settings/useNotificationsSettings';
import { settingsStyles as styles } from './settingsStyles';

export interface NotificationsSettingsSectionProps {
  initialChannels: NotificationChannelsState;
  channelsLoaded: boolean;
  onSaveChannels: (channels: NotificationChannelsState) => Promise<boolean>;
  onDirtyChange?: (isDirty: boolean) => void;
  onRegisterActions?: (actions: SettingsSectionActions | null) => void;
  onSummaryChange?: (summary: string) => void;
  triggerImpact: () => void;
}

export const NotificationsSettingsSection: React.FC<NotificationsSettingsSectionProps> = ({
  initialChannels,
  channelsLoaded,
  onSaveChannels,
  onDirtyChange,
  onRegisterActions,
  onSummaryChange,
  triggerImpact,
}) => {
  const { theme } = useTheme();
  const {
    pushEnabled,
    pushStatus,
    pushStatusLabel,
    pushBusy,
    handlePushToggle,
    snoozeMinutes,
    customSnoozeInput,
    handleChangeCustomSnoozeInput,
    customSnoozeError,
    snoozeBusy,
    handleSelectSnoozePreset,
    handleApplyCustomSnooze,
    emailEnabled,
    setEmailEnabled,
    smsEnabled,
    setSmsEnabled,
    phoneNumber,
    setPhoneNumber,
    phoneCarrier,
    setPhoneCarrier,
    carrierLabel,
    showCarrierPicker,
    setShowCarrierPicker,
    discordWebhookUrl,
    setDiscordWebhookUrl,
    savingRemote,
  } = useNotificationsSettings({
    initialChannels,
    channelsLoaded,
    onSaveChannels,
    onDirtyChange,
    onRegisterActions,
    onSummaryChange,
    triggerImpact,
  });

  return (
    <>
      {/* Subsection 1: Device Notifications */}
      <View style={styles.sectionHeader}>
        <Smartphone size={16} color={theme.accent} />
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
          Device Notifications
        </Text>
      </View>

      <View style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
        <View style={styles.switchRow}>
          <View style={{ flex: 1, paddingRight: 12 }}>
            <Text style={[styles.label, { color: theme.textPrimary }]}>Push notifications</Text>
            <Text style={[styles.hint, { color: theme.textMuted }]}>Status: {pushStatusLabel}</Text>
          </View>
          {pushBusy ? (
            <ActivityIndicator color={theme.accent} />
          ) : (
            <Switch
              value={pushEnabled}
              onValueChange={handlePushToggle}
              trackColor={{ false: theme.inputBg, true: theme.accentLight }}
              thumbColor={pushEnabled ? theme.accent : theme.textMuted}
              accessibilityLabel="Push notifications"
            />
          )}
        </View>

        {(pushStatus === 'blocked' || pushStatus === 'denied') && (
          <View style={{ marginTop: 8 }}>
            <Text style={[styles.hint, { color: theme.textMuted, marginBottom: 8 }]}>
              {pushStatus === 'blocked'
                ? 'Notifications are blocked for sYnX. Enable them in system settings to receive reminders.'
                : 'Notifications are off. You can enable them here or in system settings.'}
            </Text>
            <TouchableOpacity
              style={[
                styles.linkBtn,
                { borderColor: theme.inputBorder, backgroundColor: theme.inputBg },
              ]}
              onPress={() => openAppSystemSettings()}
              accessibilityRole="button"
              accessibilityLabel="Open system settings"
            >
              <ExternalLink size={14} color={theme.accent} />
              <Text style={[styles.linkBtnText, { color: theme.accent }]}>
                Open system settings
              </Text>
            </TouchableOpacity>
          </View>
        )}

        <View style={[styles.aboutDivider, { backgroundColor: theme.cardBorder }]} />

        <View style={styles.snoozeHeaderRow}>
          <Text style={[styles.subLabel, { color: theme.textMuted }]}>DEFAULT SNOOZE DURATION</Text>
          {snoozeBusy ? <ActivityIndicator size="small" color={theme.accent} /> : null}
        </View>
        <Text style={[styles.hint, { color: theme.textMuted, marginBottom: 10 }]}>
          Delay reminder notifications by {formatReminderSnoozeLabel(snoozeMinutes)} when you tap
          Snooze.
        </Text>

        <View
          style={styles.snoozePresetRow}
          accessibilityRole="radiogroup"
          accessibilityLabel="Default snooze duration"
        >
          {REMINDER_SNOOZE_PRESET_MINUTES.map((mins) => {
            const selected = snoozeMinutes === mins;
            return (
              <TouchableOpacity
                key={mins}
                disabled={snoozeBusy}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={`Snooze for ${mins} minutes`}
                testID={`settings-snooze-preset-${mins}`}
                style={[
                  styles.snoozePresetChip,
                  { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                  selected && {
                    backgroundColor: theme.accentLight,
                    borderColor: theme.accent,
                    borderWidth: 2,
                  },
                ]}
                onPress={() => {
                  void handleSelectSnoozePreset(mins);
                }}
              >
                <Text
                  style={[
                    styles.snoozePresetText,
                    { color: selected ? theme.accent : theme.textPrimary },
                  ]}
                >
                  {formatReminderSnoozeLabel(mins)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={[styles.subLabel, { color: theme.textMuted, marginTop: 12 }]}>
          Custom (1–1,440 min)
        </Text>
        <View style={styles.snoozeCustomRow}>
          <TextInput
            style={[
              styles.input,
              styles.snoozeCustomInput,
              {
                color: theme.textPrimary,
                backgroundColor: theme.inputBg,
                borderColor: customSnoozeError ? theme.danger : theme.inputBorder,
              },
            ]}
            placeholder="Minutes (1–1440)"
            placeholderTextColor={theme.inputPlaceholder}
            keyboardType="number-pad"
            maxLength={4}
            value={customSnoozeInput}
            onChangeText={handleChangeCustomSnoozeInput}
            onSubmitEditing={() => {
              void handleApplyCustomSnooze();
            }}
            returnKeyType="done"
            accessibilityLabel="Custom snooze minutes"
            testID="settings-snooze-custom-input"
          />
          <TouchableOpacity
            disabled={snoozeBusy}
            style={[
              styles.snoozeApplyBtn,
              {
                backgroundColor: theme.accent,
                opacity: snoozeBusy ? 0.7 : 1,
              },
            ]}
            onPress={() => {
              void handleApplyCustomSnooze();
            }}
            accessibilityRole="button"
            accessibilityLabel="Apply custom snooze duration"
            testID="settings-snooze-custom-apply"
          >
            <Text style={styles.snoozeApplyBtnText}>Apply</Text>
          </TouchableOpacity>
        </View>
        {customSnoozeError ? (
          <Text
            style={[styles.snoozeErrorText, { color: theme.danger }]}
            testID="settings-snooze-error"
          >
            {customSnoozeError}
          </Text>
        ) : null}
      </View>

      {/* Subsection 2: Reminder Channels */}
      <View style={styles.sectionHeader}>
        <Bell size={16} color={theme.accent} />
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>Reminder Channels</Text>
        {savingRemote ? (
          <ActivityIndicator size="small" color={theme.accent} style={{ marginLeft: 8 }} />
        ) : null}
      </View>

      <View style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
        <View style={styles.switchRow}>
          <Text style={[styles.label, { color: theme.textPrimary }]}>Email notifications</Text>
          <Switch
            value={emailEnabled}
            onValueChange={(val) => {
              triggerImpact();
              setEmailEnabled(val);
            }}
            trackColor={{ false: theme.inputBg, true: theme.accentLight }}
            thumbColor={emailEnabled ? theme.accent : theme.textMuted}
            accessibilityLabel="Email notifications"
          />
        </View>

        <View style={styles.switchRow}>
          <Text style={[styles.label, { color: theme.textPrimary }]}>SMS notifications</Text>
          <Switch
            value={smsEnabled}
            onValueChange={(val) => {
              triggerImpact();
              setSmsEnabled(val);
            }}
            trackColor={{ false: theme.inputBg, true: theme.accentLight }}
            thumbColor={smsEnabled ? theme.accent : theme.textMuted}
            accessibilityLabel="SMS notifications"
          />
        </View>

        {smsEnabled && (
          <>
            <Text style={[styles.subLabel, { color: theme.textMuted }]}>Phone Number</Text>
            <TextInput
              style={[
                styles.input,
                {
                  color: theme.textPrimary,
                  backgroundColor: theme.inputBg,
                  borderColor: theme.inputBorder,
                },
              ]}
              placeholder="e.g. +12345678901"
              placeholderTextColor={theme.inputPlaceholder}
              value={phoneNumber}
              onChangeText={setPhoneNumber}
              keyboardType="phone-pad"
              textContentType="telephoneNumber"
              autoComplete="tel"
              accessibilityLabel="Phone number"
            />

            <Text style={[styles.subLabel, { color: theme.textMuted }]}>Phone Carrier</Text>
            <TouchableOpacity
              style={[
                styles.calendarTargetRow,
                styles.carrierField,
                { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
              ]}
              onPress={() => {
                triggerImpact();
                setShowCarrierPicker(true);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Phone carrier: ${carrierLabel}. Change`}
            >
              <Text
                style={[
                  styles.calendarTargetName,
                  { color: theme.textPrimary, flex: 1, marginTop: 0 },
                ]}
                numberOfLines={1}
              >
                {carrierLabel}
              </Text>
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
          </>
        )}

        <Text style={[styles.subLabel, { color: theme.textMuted }]}>Discord Webhook URL</Text>
        <TextInput
          style={[
            styles.input,
            {
              color: theme.textPrimary,
              backgroundColor: theme.inputBg,
              borderColor: theme.inputBorder,
            },
          ]}
          placeholder="https://discord.com/api/webhooks/..."
          placeholderTextColor={theme.inputPlaceholder}
          value={discordWebhookUrl}
          onChangeText={setDiscordWebhookUrl}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="Discord webhook URL"
        />
        <Text style={[styles.hint, { color: theme.textMuted }]}>Changes save automatically.</Text>
      </View>

      <PhoneCarrierPickerModal
        visible={showCarrierPicker}
        onClose={() => setShowCarrierPicker(false)}
        selectedCarrier={phoneCarrier}
        onSelectCarrier={(carrierId) => {
          setPhoneCarrier(carrierId);
          setShowCarrierPicker(false);
        }}
      />
    </>
  );
};
