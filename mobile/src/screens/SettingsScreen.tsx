import React, { useState, useEffect, useEffectEvent, useRef, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Platform,
  AppState,
  BackHandler,
  Image,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import {
  Palette,
  Bell,
  Calendar as CalendarIcon,
  Sparkles,
  Info,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react-native';
import {
  getUpdateState,
  reloadToApplyUpdate,
  subscribeUpdateState,
  useUpdatesBridge,
  type UpdateState,
} from '../services/updates';
import { useAuth } from '../context/AuthContext';
import { showAppAlert } from '../utils/appAlert';
import { callMobileApi } from '../api/callMobileApi';
import {
  getPushPermissionStatus,
  hasStoredPushToken,
  isPushDisabledByUser,
} from '../services/notifications';
import { useTheme } from '../context/ThemeContext';
import { useTaskSortPreferences } from '../hooks/useTaskSortPreferences';
import { setArchiveSuggestionsEnabledLocal } from '../services/archivePreferences';
import { setSnoozeMinutesLocal } from '../services/snoozePreferences';
import { useToast } from '../context/ToastContext';
import {
  resolveReminderSnoozeMinutes,
  TASK_SORT_OPTIONS,
  derivePushSettingsState,
  deriveCalendarSettingsState,
  API_ENDPOINTS,
} from '../shared';
import { getKnownHomeTimeZone } from '../services/timeZoneSync';
import { subscribeDisplayNameSuggestion } from '../services/displayNameSuggestion';
import { subscribeUserSettingsChanged } from '../services/userSettingsSync';
import { MOBILE_VERSION } from '../constants/changelog';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import { getTabScreenBottomPadding, type ThemeMode } from '../theme/theme';
import { getErrorMessage } from '../utils/feedback';
import {
  isCalendarSyncEnabled,
  subscribeCalendarSyncEnabled,
  checkCalendarPermissions,
  getTargetCalendar,
} from '../services/calendar';
import { AccountSettingsSection } from '../components/settings/AccountSettingsSection';
import { AppearanceSettingsSection } from '../components/settings/AppearanceSettingsSection';
import { TasksSettingsSection } from '../components/settings/TasksSettingsSection';
import { NotificationsSettingsSection } from '../components/settings/NotificationsSettingsSection';
import { IntegrationsSettingsSection } from '../components/settings/IntegrationsSettingsSection';
import { AboutSettingsSection } from '../components/settings/AboutSettingsSection';
import {
  formatNotificationsSummary,
  type NotificationChannelsState,
  type SettingsSectionActions,
} from '../hooks/settings/useNotificationsSettings';
import {
  computeAccountInitials,
  type InitialAccountSettings,
} from '../hooks/settings/useAccountSettings';
import { settingsStyles as styles } from '../components/settings/settingsStyles';

export type SettingsSectionId =
  | 'account'
  | 'appearance'
  | 'tasks'
  | 'notifications'
  | 'integrations'
  | 'about';

const SECTION_TITLES: Record<SettingsSectionId, string> = {
  account: 'Account',
  appearance: 'Appearance',
  tasks: 'Tasks',
  notifications: 'Notifications',
  integrations: 'Integrations',
  about: 'About',
};

const THEME_SUMMARY_LABELS: Record<ThemeMode, string> = {
  system: 'System',
  dark: 'Dark',
  light: 'Light',
  christmas: 'Christmas',
};

interface RemoteSettingsSnapshot extends NotificationChannelsState {
  displayName: string;
}

const EMPTY_REMOTE_SETTINGS: RemoteSettingsSnapshot = {
  emailEnabled: false,
  smsEnabled: false,
  phoneNumber: '',
  phoneCarrier: '',
  discordWebhookUrl: '',
  displayName: '',
};

interface SettingsScreenProps {
  onDirtyChange?: (isDirty: boolean) => void;
  onRegisterActions?: (actions: SettingsSectionActions | null) => void;
  resetToHubSignal?: number;
  sectionRequest?: { id: number; section: SettingsSectionId } | null;
  onSectionRequestHandled?: () => void;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  onDirtyChange,
  onRegisterActions,
  resetToHubSignal,
  sectionRequest,
  onSectionRequestHandled,
}) => {
  const { user } = useAuth();
  const { theme, themeMode, hapticsEnabled } = useTheme();
  const { appDefault: taskSortMode } = useTaskSortPreferences();
  const { showError } = useToast();
  const insets = useSafeAreaInsets();
  const { width, isTwoPane, paneGap } = useResponsiveLayout();

  const [activeSection, setActiveSection] = useState<SettingsSectionId | null>(null);
  const [activeSectionUserId, setActiveSectionUserId] = useState(user?.userId);
  const [remoteLoaded, setRemoteLoaded] = useState(false);
  if (activeSectionUserId !== user?.userId) {
    setActiveSectionUserId(user?.userId);
    setActiveSection(null);
    setRemoteLoaded(false);
  }

  // Reset to the top-level Settings hub when the user re-taps the Settings tab on phones.
  const [prevResetSignal, setPrevResetSignal] = useState(resetToHubSignal);
  if (prevResetSignal !== resetToHubSignal) {
    setPrevResetSignal(resetToHubSignal);
    if (resetToHubSignal && !isTwoPane) setActiveSection(null);
  }

  const [handledSectionRequestId, setHandledSectionRequestId] = useState<number | null>(null);
  if (sectionRequest && sectionRequest.id !== handledSectionRequestId) {
    setHandledSectionRequestId(sectionRequest.id);
    setActiveSection(sectionRequest.section);
  }
  useEffect(() => {
    if (handledSectionRequestId !== null) {
      onSectionRequestHandled?.();
    }
  }, [handledSectionRequestId, onSectionRequestHandled]);

  const latestRemote = useRef<RemoteSettingsSnapshot>(EMPTY_REMOTE_SETTINGS);
  const [initialChannels, setInitialChannels] =
    useState<NotificationChannelsState>(EMPTY_REMOTE_SETTINGS);
  const [initialAccount, setInitialAccount] = useState<InitialAccountSettings>({
    displayName: '',
    avatarUrl: null,
    suggestedName: null,
    homeTimeZone: getKnownHomeTimeZone(),
  });

  // Hub summary state
  const [hubDisplayName, setHubDisplayName] = useState('');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const [notificationsSummary, setNotificationsSummary] = useState('Push Off');
  const [integrationsSummary, setIntegrationsSummary] = useState('Off');
  const [calendarWarningVisible, setCalendarWarningVisible] = useState(false);

  // Active section dirty & save/reset coordination
  const isDirtyRef = useRef(false);
  const sectionActionsRef = useRef<SettingsSectionActions | null>(null);

  useUpdatesBridge();
  const [updateState, setUpdateState] = useState<UpdateState>(getUpdateState());
  const [reloadingUpdate, setReloadingUpdate] = useState(false);

  useEffect(() => {
    return subscribeUpdateState(setUpdateState);
  }, []);

  const triggerImpact = useCallback(() => {
    if (hapticsEnabled && Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  }, [hapticsEnabled]);

  const handleSectionDirtyChange = useCallback(
    (dirty: boolean) => {
      isDirtyRef.current = dirty;
      onDirtyChange?.(dirty);
    },
    [onDirtyChange],
  );

  const handleRegisterSectionActions = useCallback(
    (actions: SettingsSectionActions | null) => {
      sectionActionsRef.current = actions;
      onRegisterActions?.(actions);
    },
    [onRegisterActions],
  );

  // Tells the parent the form is clean without making the load below depend on
  // the parent's callback, so settings load once when the screen opens.
  const markLoadedClean = useEffectEvent(() => {
    isDirtyRef.current = false;
    onDirtyChange?.(false);
  });

  const refreshHubPermissionSummaries = useCallback(async () => {
    try {
      const status = await getPushPermissionStatus();
      const stored = await hasStoredPushToken();
      const userDisabled = await isPushDisabledByUser();
      const derived = derivePushSettingsState({
        permission: status,
        hasStoredToken: stored,
        userDisabled,
      });
      const channels = latestRemote.current;
      setNotificationsSummary(
        formatNotificationsSummary({
          pushEnabled: derived.pushEnabled,
          pushStatusLabel: derived.statusLabel,
          emailEnabled: channels.emailEnabled,
          smsEnabled: channels.smsEnabled,
          discordWebhookUrl: channels.discordWebhookUrl,
        }),
      );
    } catch (e) {
      console.error('Failed to read push state', e);
    }

    try {
      const syncEnabled = await isCalendarSyncEnabled();
      const permission = await checkCalendarPermissions();
      const { isWarningVisible } = deriveCalendarSettingsState({
        syncEnabled,
        permissionGranted: permission.granted,
      });
      setCalendarWarningVisible(isWarningVisible);
      if (syncEnabled && permission.granted) {
        const target = await getTargetCalendar();
        setIntegrationsSummary(`On · ${target?.title || 'sYnX Tasks'}`);
      } else {
        setIntegrationsSummary(syncEnabled ? 'On · sYnX Tasks' : 'Off');
      }
    } catch (e) {
      console.error('Failed to read calendar settings', e);
    }
  }, []);

  const loadHubSettings = useCallback(
    async (onLoadedClean?: () => void) => {
      try {
        const res = await callMobileApi<{
          settings?: {
            emailEnabled?: boolean;
            smsEnabled?: boolean;
            phoneNumber?: string;
            phoneCarrier?: string;
            discordWebhookUrl?: string;
            displayNameSet?: boolean;
            displayName?: string;
            avatarUrl?: string | null;
            suggestedDisplayName?: string | null;
            timeZone?: string | null;
            archiveSuggestionsEnabled?: boolean;
            snoozeMinutes?: number;
          };
        }>(API_ENDPOINTS.settings.get());
        if (res.data.settings) {
          const loaded: RemoteSettingsSnapshot = {
            emailEnabled: Boolean(res.data.settings.emailEnabled),
            smsEnabled: Boolean(res.data.settings.smsEnabled),
            phoneNumber: res.data.settings.phoneNumber || '',
            phoneCarrier: res.data.settings.phoneCarrier || '',
            discordWebhookUrl: res.data.settings.discordWebhookUrl || '',
            displayName: res.data.settings.displayNameSet
              ? String(res.data.settings.displayName || '')
              : '',
          };
          latestRemote.current = loaded;
          const loadedChannels: NotificationChannelsState = {
            emailEnabled: loaded.emailEnabled,
            smsEnabled: loaded.smsEnabled,
            phoneNumber: loaded.phoneNumber,
            phoneCarrier: loaded.phoneCarrier,
            discordWebhookUrl: loaded.discordWebhookUrl,
          };
          const loadedAvatar =
            typeof res.data.settings.avatarUrl === 'string' ? res.data.settings.avatarUrl : null;
          const loadedSuggestedName =
            typeof res.data.settings.suggestedDisplayName === 'string'
              ? res.data.settings.suggestedDisplayName
              : null;
          const loadedTimeZone = res.data.settings.timeZone ?? null;

          setInitialChannels(loadedChannels);
          setInitialAccount({
            displayName: loaded.displayName,
            avatarUrl: loadedAvatar,
            suggestedName: loadedSuggestedName,
            homeTimeZone: loadedTimeZone,
          });
          setHubDisplayName(loaded.displayName);
          setAvatarUrl(loadedAvatar);
          setRemoteLoaded(true);

          if (typeof res.data.settings.archiveSuggestionsEnabled === 'boolean') {
            void setArchiveSuggestionsEnabledLocal(res.data.settings.archiveSuggestionsEnabled);
          }
          if (typeof res.data.settings.snoozeMinutes === 'number') {
            const resolvedSnooze = resolveReminderSnoozeMinutes(res.data.settings.snoozeMinutes);
            void setSnoozeMinutesLocal(resolvedSnooze);
          }
          if (!isDirtyRef.current) {
            onLoadedClean?.();
          }
        }
      } catch (e) {
        console.error('Failed to load settings', e);
      }

      await refreshHubPermissionSummaries();
    },
    [refreshHubPermissionSummaries],
  );

  useEffect(() => {
    void Promise.resolve().then(() => loadHubSettings(() => markLoadedClean()));
  }, [loadHubSettings, user?.userId]);

  useEffect(
    () =>
      subscribeUserSettingsChanged(() => {
        void loadHubSettings(() => markLoadedClean());
      }),
    [loadHubSettings],
  );

  useEffect(() => {
    if (activeSection !== null) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refreshHubPermissionSummaries();
      }
    });
    return () => subscription.remove();
  }, [activeSection, refreshHubPermissionSummaries]);

  useEffect(() => {
    return subscribeCalendarSyncEnabled((enabled) => {
      if (!enabled) {
        setIntegrationsSummary('Off');
        setCalendarWarningVisible(false);
      }
    });
  }, []);

  useEffect(
    () =>
      subscribeDisplayNameSuggestion((outcome) => {
        if (outcome.kind === 'accepted') {
          latestRemote.current = {
            ...latestRemote.current,
            displayName: outcome.displayName,
          };
          setHubDisplayName(outcome.displayName);
          setInitialAccount((prev) => ({
            ...prev,
            displayName: outcome.displayName,
            suggestedName: null,
          }));
        } else {
          setInitialAccount((prev) => ({ ...prev, suggestedName: null }));
        }
      }),
    [],
  );

  const saveRemotePatch = useCallback(
    async (patch: Partial<RemoteSettingsSnapshot>): Promise<boolean> => {
      try {
        const payload: RemoteSettingsSnapshot = {
          ...latestRemote.current,
          ...patch,
        };
        await callMobileApi(API_ENDPOINTS.settings.update(), payload);
        latestRemote.current = payload;
        setInitialChannels({
          emailEnabled: payload.emailEnabled,
          smsEnabled: payload.smsEnabled,
          phoneNumber: payload.phoneNumber,
          phoneCarrier: payload.phoneCarrier,
          discordWebhookUrl: payload.discordWebhookUrl,
        });
        setInitialAccount((prev) => ({ ...prev, displayName: payload.displayName }));
        return true;
      } catch (e: unknown) {
        showError(getErrorMessage(e, 'Failed to save settings'));
        return false;
      }
    },
    [showError],
  );

  const handleSaveChannels = useCallback(
    (channels: NotificationChannelsState) => saveRemotePatch(channels),
    [saveRemotePatch],
  );

  const handleSaveDisplayName = useCallback(
    (displayName: string) => saveRemotePatch({ displayName }),
    [saveRemotePatch],
  );

  const handleIntegrationsSummaryChange = useCallback(
    (summary: string, warningVisible: boolean) => {
      setIntegrationsSummary(summary);
      setCalendarWarningVisible(warningVisible);
    },
    [],
  );

  const executeReload = async () => {
    setReloadingUpdate(true);
    try {
      const ok = await reloadToApplyUpdate();
      if (!ok) {
        showError('Could not restart app.');
      }
    } catch (e: unknown) {
      showError(getErrorMessage(e, 'Restart failed'));
    } finally {
      setReloadingUpdate(false);
    }
  };

  const handleApplyUpdate = () => {
    triggerImpact();
    if (isDirtyRef.current && sectionActionsRef.current) {
      showAppAlert(
        'Unsaved Settings',
        'You have unsaved changes. Would you like to save or discard your changes before restarting?',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Discard & Restart',
            style: 'destructive',
            onPress: () => {
              sectionActionsRef.current?.reset();
              void executeReload();
            },
          },
          {
            text: 'Save & Restart',
            onPress: async () => {
              const saved = await sectionActionsRef.current?.save();
              if (saved) {
                void executeReload();
              }
            },
          },
        ],
      );
    } else {
      showAppAlert('Restart sYnX', 'The app will restart to apply the latest update.', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Restart Now',
          onPress: () => {
            void executeReload();
          },
        },
      ]);
    }
  };

  const requestReturnToHub = useCallback(() => {
    if (!isDirtyRef.current || !sectionActionsRef.current) {
      setActiveSection(null);
      return;
    }

    showAppAlert(
      'Unsaved Settings',
      'You have unsaved setting changes. Would you like to save or discard your changes?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Discard',
          style: 'destructive',
          onPress: () => {
            sectionActionsRef.current?.reset();
            setActiveSection(null);
          },
        },
        {
          text: 'Save',
          onPress: async () => {
            const saved = await sectionActionsRef.current?.save();
            if (saved) {
              setActiveSection(null);
            }
          },
        },
      ],
    );
  }, []);

  // Android hardware back returns from any section sub-view to the Settings menu hub on phones.
  useEffect(() => {
    if (isTwoPane || activeSection === null) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      requestReturnToHub();
      return true;
    });
    return () => subscription.remove();
  }, [isTwoPane, activeSection, requestReturnToHub]);

  const accountInitials = computeAccountInitials(hubDisplayName, user?.email);
  const activeTaskOrderLabel =
    TASK_SORT_OPTIONS.find((opt) => opt.value === taskSortMode)?.label ?? 'Manual';

  const hasUpdateBadge = updateState.isUpdatePending || updateState.nativeUpdate.isUpdateRequired;
  const updateBadgeText = updateState.nativeUpdate.isUpdateRequired
    ? 'Update required'
    : updateState.isRollBackToEmbedded
      ? 'Rollback ready'
      : 'Update ready';

  const displayedSection: SettingsSectionId = activeSection ?? 'account';

  const openSection = (section: SettingsSectionId) => {
    triggerImpact();
    if (isTwoPane && section === displayedSection) {
      return;
    }
    if (isDirtyRef.current && sectionActionsRef.current) {
      showAppAlert(
        'Unsaved Settings',
        'You have unsaved setting changes. Would you like to save or discard your changes?',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Discard',
            style: 'destructive',
            onPress: () => {
              sectionActionsRef.current?.reset();
              setActiveSection(section);
            },
          },
          {
            text: 'Save',
            onPress: async () => {
              const saved = await sectionActionsRef.current?.save();
              if (saved) {
                setActiveSection(section);
              }
            },
          },
        ],
      );
      return;
    }
    setActiveSection(section);
  };

  const renderSectionContent = (section: SettingsSectionId, showBackButton: boolean) => (
    <>
      <View style={styles.subHeader}>
        {showBackButton ? (
          <TouchableOpacity
            testID="settings-back-btn"
            style={[
              styles.backBtn,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
            onPress={() => {
              triggerImpact();
              requestReturnToHub();
            }}
            accessibilityRole="button"
            accessibilityLabel="Back to Settings"
          >
            <ChevronLeft size={16} color={theme.accent} />
            <Text style={[styles.backBtnText, { color: theme.accent }]}>Settings</Text>
          </TouchableOpacity>
        ) : null}
        <Text style={[styles.subHeaderTitle, { color: theme.textPrimary }]} numberOfLines={1}>
          {SECTION_TITLES[section]}
        </Text>
      </View>

      {section === 'account' && (
        <AccountSettingsSection
          initialAccount={initialAccount}
          accountLoaded={remoteLoaded}
          onSaveDisplayName={handleSaveDisplayName}
          onDirtyChange={handleSectionDirtyChange}
          onRegisterActions={handleRegisterSectionActions}
          onDisplayNameChange={setHubDisplayName}
          triggerImpact={triggerImpact}
        />
      )}

      {section === 'appearance' && <AppearanceSettingsSection triggerImpact={triggerImpact} />}

      {section === 'tasks' && <TasksSettingsSection triggerImpact={triggerImpact} />}

      {section === 'notifications' && (
        <NotificationsSettingsSection
          initialChannels={initialChannels}
          channelsLoaded={remoteLoaded}
          onSaveChannels={handleSaveChannels}
          onDirtyChange={handleSectionDirtyChange}
          onRegisterActions={handleRegisterSectionActions}
          onSummaryChange={setNotificationsSummary}
          triggerImpact={triggerImpact}
        />
      )}

      {section === 'integrations' && (
        <IntegrationsSettingsSection
          onSummaryChange={handleIntegrationsSummaryChange}
          triggerImpact={triggerImpact}
        />
      )}

      {section === 'about' && (
        <AboutSettingsSection
          updateState={updateState}
          reloadingUpdate={reloadingUpdate}
          onApplyUpdate={handleApplyUpdate}
          triggerImpact={triggerImpact}
        />
      )}
    </>
  );

  const menuRows: {
    id: Exclude<SettingsSectionId, 'account'>;
    title: string;
    summary: string;
    icon: React.ReactNode;
    badge?: string;
    badgeWarn?: boolean;
  }[] = [
    {
      id: 'appearance',
      title: 'Appearance',
      summary: THEME_SUMMARY_LABELS[themeMode],
      icon: <Palette size={18} color={theme.accent} />,
    },
    {
      id: 'tasks',
      title: 'Tasks',
      summary: activeTaskOrderLabel,
      icon: <Sparkles size={18} color={theme.accent} />,
    },
    {
      id: 'notifications',
      title: 'Notifications',
      summary: notificationsSummary,
      icon: <Bell size={18} color={theme.accent} />,
    },
    {
      id: 'integrations',
      title: 'Integrations',
      summary: integrationsSummary,
      icon: <CalendarIcon size={18} color={theme.accent} />,
      badge: calendarWarningVisible ? 'Permission off' : undefined,
      badgeWarn: calendarWarningVisible,
    },
    {
      id: 'about',
      title: 'About',
      summary: MOBILE_VERSION,
      icon: <Info size={18} color={theme.accent} />,
      badge: hasUpdateBadge ? updateBadgeText : undefined,
      badgeWarn: updateState.nativeUpdate.isUpdateRequired,
    },
  ];

  const renderHubMenu = () => (
    <>
      {/* Pinned Account profile summary card */}
      <TouchableOpacity
        testID="settings-menu-account"
        style={[
          styles.accountHubCard,
          {
            backgroundColor:
              isTwoPane && displayedSection === 'account' ? theme.accentLight : theme.cardBg,
            borderColor:
              isTwoPane && displayedSection === 'account' ? theme.accent : theme.cardBorder,
          },
        ]}
        onPress={() => openSection('account')}
        accessibilityRole="button"
        accessibilityLabel="Account"
        accessibilityState={isTwoPane ? { selected: displayedSection === 'account' } : undefined}
      >
        <View
          style={[styles.avatar, { backgroundColor: theme.accentLight, borderColor: theme.accent }]}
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
            <Text style={[styles.avatarInitials, { color: theme.accent }]}>{accountInitials}</Text>
          )}
        </View>
        <View style={styles.accountText}>
          <Text style={[styles.accountHubName, { color: theme.textPrimary }]} numberOfLines={1}>
            {hubDisplayName.trim() || user?.email || 'sYnID user'}
          </Text>
          <Text style={[styles.accountHubEmail, { color: theme.textMuted }]} numberOfLines={1}>
            {user?.email || 'sYnID user'}
          </Text>
        </View>
        <ChevronRight
          size={18}
          color={isTwoPane && displayedSection === 'account' ? theme.accent : theme.textMuted}
        />
      </TouchableOpacity>

      {/* Five single-word menu rows */}
      <View
        style={[styles.menuCard, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}
      >
        {menuRows.map((row, idx) => {
          const isSelected = isTwoPane && displayedSection === row.id;
          return (
            <React.Fragment key={row.id}>
              {idx > 0 ? (
                <View style={[styles.menuDivider, { backgroundColor: theme.cardBorder }]} />
              ) : null}
              <TouchableOpacity
                testID={`settings-menu-${row.id}`}
                style={[styles.menuRow, isSelected && { backgroundColor: theme.accentLight }]}
                onPress={() => openSection(row.id)}
                accessibilityRole="button"
                accessibilityLabel={row.title}
                accessibilityState={isTwoPane ? { selected: isSelected } : undefined}
              >
                <View style={[styles.menuIconWrap, { backgroundColor: theme.accentLight }]}>
                  {row.icon}
                </View>
                <View style={styles.menuRowBody}>
                  <Text
                    style={[
                      styles.menuRowTitle,
                      { color: isSelected ? theme.accent : theme.textPrimary },
                    ]}
                  >
                    {row.title}
                  </Text>
                  <Text
                    style={[styles.menuRowSummary, { color: theme.textMuted }]}
                    numberOfLines={1}
                  >
                    {row.summary}
                  </Text>
                </View>
                {row.badge ? (
                  <View
                    style={[
                      styles.menuBadge,
                      row.badgeWarn
                        ? {
                            backgroundColor: 'rgba(217, 119, 6, 0.14)',
                            borderColor: 'rgba(217, 119, 6, 0.4)',
                          }
                        : {
                            backgroundColor: theme.accentLight,
                            borderColor: theme.accent,
                          },
                    ]}
                  >
                    <Text
                      style={[
                        styles.menuBadgeText,
                        { color: row.badgeWarn ? '#d97706' : theme.accent },
                      ]}
                    >
                      {row.badge}
                    </Text>
                  </View>
                ) : null}
                <ChevronRight size={18} color={isSelected ? theme.accent : theme.textMuted} />
              </TouchableOpacity>
            </React.Fragment>
          );
        })}
      </View>
    </>
  );

  if (isTwoPane) {
    const sidebarWidth = Math.min(320, Math.max(280, width * 0.34));
    return (
      <View style={[styles.twoPaneContainer, { backgroundColor: theme.bg }]}>
        <View
          testID="settings-two-pane-sidebar"
          style={[
            styles.twoPaneSidebar,
            {
              width: sidebarWidth,
              marginRight: paneGap / 2,
              borderRightColor: theme.cardBorder,
            },
          ]}
        >
          <ScrollView
            contentContainerStyle={{
              paddingRight: paneGap / 2,
              paddingBottom: getTabScreenBottomPadding(insets.bottom),
            }}
            keyboardShouldPersistTaps="handled"
          >
            {renderHubMenu()}
          </ScrollView>
        </View>
        <ScrollView
          testID="settings-two-pane-detail"
          style={styles.twoPaneDetail}
          contentContainerStyle={{ paddingBottom: getTabScreenBottomPadding(insets.bottom) }}
          keyboardShouldPersistTaps="handled"
        >
          {renderSectionContent(displayedSection, false)}
        </ScrollView>
      </View>
    );
  }

  if (activeSection !== null) {
    return (
      <ScrollView
        style={[styles.container, { backgroundColor: theme.bg }]}
        contentContainerStyle={{ paddingBottom: getTabScreenBottomPadding(insets.bottom) }}
        keyboardShouldPersistTaps="handled"
      >
        {renderSectionContent(activeSection, true)}
      </ScrollView>
    );
  }

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: theme.bg }]}
      contentContainerStyle={{ paddingBottom: getTabScreenBottomPadding(insets.bottom) }}
      keyboardShouldPersistTaps="handled"
    >
      {renderHubMenu()}
    </ScrollView>
  );
};
