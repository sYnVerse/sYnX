import React from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Image,
  Switch,
} from 'react-native';
import { Globe, LogOut, User } from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import { DEV_TEST_AUTH_ENABLED } from '../../api/client';
import { MAX_MOBILE_ACCOUNTS } from '../../shared/mobile-session';
import { describeTimeZone } from '../../shared';
import { suggestionMessage } from '../../services/displayNameSuggestion';
import { getAppLockSubtitle } from '../../services/appLock';
import {
  useAccountSettings,
  type InitialAccountSettings,
} from '../../hooks/settings/useAccountSettings';
import type { AppLockAuthMethod } from '../../services/appLock';
import type { SettingsSectionActions } from '../../hooks/settings/useNotificationsSettings';
import { settingsStyles as styles } from './settingsStyles';

function renderAppLockSecurityBlock(props: {
  theme: ReturnType<typeof useTheme>['theme'];
  appLockEnabled: boolean;
  appLockBusy: boolean;
  appLockAvailable: boolean;
  appLockAuthMethod: AppLockAuthMethod;
  appLockUnavailableReason?: string;
  onToggle: (val: boolean) => void;
}) {
  const {
    theme,
    appLockEnabled,
    appLockBusy,
    appLockAvailable,
    appLockAuthMethod,
    appLockUnavailableReason,
    onToggle,
  } = props;

  return (
    <>
      <Text style={[styles.subLabel, { color: theme.textMuted, marginTop: 16 }]}>SECURITY</Text>
      <View style={styles.switchRow}>
        <View style={{ flex: 1, paddingRight: 12 }}>
          <Text style={[styles.label, { color: theme.textPrimary }]}>App Lock</Text>
          <Text style={[styles.hint, { color: theme.textMuted, marginTop: 2 }]}>
            {getAppLockSubtitle(appLockAuthMethod)}
          </Text>
        </View>
        <Switch
          testID="settings-app-lock-switch"
          accessibilityLabel="App Lock"
          value={appLockEnabled}
          onValueChange={onToggle}
          disabled={appLockBusy || (!appLockEnabled && !appLockAvailable)}
          trackColor={{ false: theme.inputBg, true: theme.accentLight }}
          thumbColor={appLockEnabled ? theme.accent : theme.textMuted}
        />
      </View>
      {!appLockAvailable && appLockUnavailableReason ? (
        <Text
          style={[styles.hint, { color: theme.textMuted }]}
          testID="settings-app-lock-unavailable"
        >
          {appLockUnavailableReason}
        </Text>
      ) : null}
    </>
  );
}

export interface AccountSettingsSectionProps {
  initialAccount: InitialAccountSettings;
  accountLoaded: boolean;
  onSaveDisplayName: (displayName: string) => Promise<boolean>;
  onDirtyChange?: (isDirty: boolean) => void;
  onRegisterActions?: (actions: SettingsSectionActions | null) => void;
  onDisplayNameChange?: (displayName: string) => void;
  triggerImpact: () => void;
}

export const AccountSettingsSection: React.FC<AccountSettingsSectionProps> = ({
  initialAccount,
  accountLoaded,
  onSaveDisplayName,
  onDirtyChange,
  onRegisterActions,
  onDisplayNameChange,
  triggerImpact,
}) => {
  const { theme } = useTheme();
  const {
    user,
    accounts,
    displayName,
    handleChangeDisplayName,
    avatarUrl,
    failedAvatarUrl,
    setFailedAvatarUrl,
    accountInitials,
    suggestedName,
    suggestionBusy,
    handleSuggestion,
    homeTimeZone,
    deviceTimeZone,
    homeTimeZoneBusy,
    handleUseDeviceTimeZone,
    switchingUserId,
    handleSwitchAccount,
    handleAddAccountPress,
    handleAddTestAccountPress,
    confirmLogout,
    confirmLogoutAll,
    appLockEnabled,
    appLockBusy,
    appLockAvailable,
    appLockAuthMethod,
    appLockUnavailableReason,
    handleToggleAppLock,
  } = useAccountSettings({
    initialAccount,
    accountLoaded,
    onSaveDisplayName,
    onDirtyChange,
    onRegisterActions,
    onDisplayNameChange,
    triggerImpact,
  });

  return (
    <>
      <View style={styles.sectionHeader}>
        <User size={16} color={theme.accent} />
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>Account</Text>
      </View>
      <View style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
        <Text style={[styles.subLabel, { color: theme.textMuted }]}>SIGNED IN WITH SYNID</Text>
        <View style={styles.accountRow}>
          <View
            style={[
              styles.avatar,
              { backgroundColor: theme.accentLight, borderColor: theme.accent },
            ]}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {avatarUrl && failedAvatarUrl !== avatarUrl ? (
              <Image
                source={{ uri: avatarUrl }}
                style={styles.avatarImage}
                onError={() => setFailedAvatarUrl(avatarUrl)}
              />
            ) : (
              <Text style={[styles.avatarInitials, { color: theme.accent }]}>
                {accountInitials}
              </Text>
            )}
          </View>
          <View style={styles.accountText}>
            <Text
              style={[styles.accountEmail, { color: theme.textPrimary }]}
              maxFontSizeMultiplier={1.35}
            >
              {user?.email || 'sYnID user'}
            </Text>
            {user?.userId ? (
              <Text style={[styles.accountId, { color: theme.textMuted }]} numberOfLines={1}>
                ID: {user.userId}
              </Text>
            ) : null}
          </View>
        </View>

        <Text style={[styles.subLabel, { color: theme.textMuted, marginTop: 16 }]}>
          DISPLAY NAME
        </Text>
        {suggestedName && !displayName.trim() ? (
          <View
            style={[
              styles.suggestionCard,
              { backgroundColor: theme.accentLight, borderColor: theme.accent },
            ]}
            accessibilityRole="summary"
          >
            <Text style={[styles.suggestionText, { color: theme.textPrimary }]}>
              {suggestionMessage(suggestedName)}
            </Text>
            <View style={styles.suggestionActions}>
              <TouchableOpacity
                style={[
                  styles.suggestionBtn,
                  { backgroundColor: theme.accent, borderColor: theme.accent },
                ]}
                onPress={() => handleSuggestion(true)}
                disabled={suggestionBusy}
                accessibilityRole="button"
              >
                <Text style={[styles.suggestionBtnText, { color: '#fff' }]}>Use this name</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.suggestionBtn, { borderColor: theme.inputBorder }]}
                onPress={() => handleSuggestion(false)}
                disabled={suggestionBusy}
                accessibilityRole="button"
              >
                <Text style={[styles.suggestionBtnText, { color: theme.textMuted }]}>
                  No thanks
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}
        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: theme.inputBg,
              borderColor: theme.inputBorder,
              color: theme.textPrimary,
            },
          ]}
          value={displayName}
          onChangeText={handleChangeDisplayName}
          placeholder="sYnX user"
          placeholderTextColor={theme.inputPlaceholder}
          maxLength={64}
          autoCapitalize="words"
          autoCorrect={false}
          accessibilityLabel="Display name"
        />
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          Shown on lists you share. Your email is never shared with others.
        </Text>

        {/* Signed-in Accounts Switcher (#270) */}
        <Text style={[styles.subLabel, { color: theme.textMuted, marginTop: 16 }]}>
          ACCOUNTS ({Math.max(accounts.length, user ? 1 : 0)}/{MAX_MOBILE_ACCOUNTS})
        </Text>
        <View style={{ gap: 8, marginTop: 6 }}>
          {(accounts.length > 0
            ? accounts
            : user
              ? [
                  {
                    userId: user.userId,
                    email: user.email,
                    displayName: displayName.trim() || null,
                    accessToken: '',
                    refreshToken: null,
                    updatedAt: 0,
                  },
                ]
              : []
          ).map((acc) => {
            const isActive = acc.userId === user?.userId;
            const isSwitching = switchingUserId === acc.userId;
            return (
              <TouchableOpacity
                key={acc.userId}
                testID={
                  isActive ? 'settings-active-account-row' : `settings-switch-account-${acc.userId}`
                }
                disabled={isActive || switchingUserId !== null}
                onPress={() => {
                  void handleSwitchAccount(acc.userId);
                }}
                style={[
                  styles.switcherRow,
                  {
                    backgroundColor: isActive ? theme.accentLight : theme.inputBg,
                    borderColor: isActive ? theme.accent : theme.inputBorder,
                  },
                ]}
                accessibilityRole={isActive ? 'text' : 'button'}
              >
                <View style={{ flex: 1 }}>
                  <Text
                    style={[styles.switcherTitle, { color: theme.textPrimary }]}
                    numberOfLines={1}
                  >
                    {acc.displayName?.trim() || acc.email}
                  </Text>
                  <Text
                    style={[styles.switcherEmail, { color: theme.textMuted }]}
                    numberOfLines={1}
                  >
                    {acc.email}
                  </Text>
                </View>
                {isActive ? (
                  <View style={[styles.activeBadge, { backgroundColor: theme.accent }]}>
                    <Text style={styles.activeBadgeText}>Active</Text>
                  </View>
                ) : isSwitching ? (
                  <ActivityIndicator size="small" color={theme.accent} />
                ) : (
                  <Text style={[styles.switchLabel, { color: theme.accent }]}>Switch</Text>
                )}
              </TouchableOpacity>
            );
          })}

          <TouchableOpacity
            testID="settings-add-account-btn"
            style={[
              styles.linkBtn,
              {
                borderColor: theme.inputBorder,
                backgroundColor: theme.inputBg,
                opacity: accounts.length >= MAX_MOBILE_ACCOUNTS ? 0.5 : 1,
              },
            ]}
            disabled={accounts.length >= MAX_MOBILE_ACCOUNTS}
            onPress={handleAddAccountPress}
            accessibilityRole="button"
            accessibilityLabel="Add Account"
          >
            <Text style={[styles.linkBtnText, { color: theme.accent }]}>
              {accounts.length >= MAX_MOBILE_ACCOUNTS
                ? `Maximum ${MAX_MOBILE_ACCOUNTS} Accounts Reached`
                : '+ Add Account'}
            </Text>
          </TouchableOpacity>

          {DEV_TEST_AUTH_ENABLED ? (
            <TouchableOpacity
              testID="settings-add-test-account-btn"
              style={[
                styles.linkBtn,
                {
                  borderColor: theme.inputBorder,
                  backgroundColor: theme.inputBg,
                  opacity: accounts.length >= MAX_MOBILE_ACCOUNTS ? 0.5 : 1,
                },
              ]}
              disabled={accounts.length >= MAX_MOBILE_ACCOUNTS}
              onPress={handleAddTestAccountPress}
              accessibilityRole="button"
              accessibilityLabel="Add Test Account"
            >
              <Text style={[styles.linkBtnText, { color: theme.accent }]}>Add Test Account</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {renderAppLockSecurityBlock({
          theme,
          appLockEnabled,
          appLockBusy,
          appLockAvailable,
          appLockAuthMethod,
          appLockUnavailableReason,
          onToggle: (val) => {
            void handleToggleAppLock(val);
          },
        })}

        <Text style={[styles.subLabel, { color: theme.textMuted, marginTop: 16 }]}>
          HOME TIME ZONE
        </Text>
        <Text
          style={[styles.label, { color: theme.textPrimary }]}
          accessibilityLabel="Home time zone"
        >
          {homeTimeZone ? `${describeTimeZone(homeTimeZone)} (${homeTimeZone})` : 'Not set yet'}
        </Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          Repeating tasks stay at the same local time in this zone, even when the clocks change.
        </Text>
        {deviceTimeZone && homeTimeZone !== undefined && deviceTimeZone !== homeTimeZone ? (
          <TouchableOpacity
            style={[
              styles.linkBtn,
              { borderColor: theme.inputBorder, backgroundColor: theme.inputBg, marginTop: 8 },
            ]}
            onPress={handleUseDeviceTimeZone}
            disabled={homeTimeZoneBusy}
            accessibilityRole="button"
            accessibilityLabel={`Use this phone's time zone, ${deviceTimeZone}`}
          >
            {homeTimeZoneBusy ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <Globe size={14} color={theme.accent} />
            )}
            <Text style={[styles.linkBtnText, { color: theme.accent }]}>
              Use this phone&apos;s zone ({deviceTimeZone})
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <TouchableOpacity
        style={[styles.logoutBtn, { backgroundColor: theme.danger }]}
        onPress={confirmLogout}
        accessibilityRole="button"
        accessibilityLabel="Log out of sYnID"
      >
        <LogOut size={18} color="#FFFFFF" />
        <Text style={styles.logoutText}>Log Out of sYnID</Text>
      </TouchableOpacity>

      {accounts.length >= 2 ? (
        <TouchableOpacity
          testID="settings-sign-out-all-btn"
          style={[
            styles.logoutAllBtn,
            { borderColor: theme.danger, backgroundColor: 'transparent' },
          ]}
          onPress={confirmLogoutAll}
          accessibilityRole="button"
          accessibilityLabel="Sign out of all accounts"
        >
          <Text style={[styles.logoutAllText, { color: theme.danger }]}>
            Sign Out of All Accounts ({accounts.length})
          </Text>
        </TouchableOpacity>
      ) : null}
    </>
  );
};
