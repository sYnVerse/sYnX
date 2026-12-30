import { describe, expect, it } from 'vitest';
import SettingsScreenSource from '../mobile/src/screens/SettingsScreen.tsx?raw';
import AccountSettingsSectionSource from '../mobile/src/components/settings/AccountSettingsSection.tsx?raw';
import AboutSettingsSectionSource from '../mobile/src/components/settings/AboutSettingsSection.tsx?raw';
import IntegrationsSettingsSectionSource from '../mobile/src/components/settings/IntegrationsSettingsSection.tsx?raw';
import useNotificationsSettingsSource from '../mobile/src/hooks/settings/useNotificationsSettings.ts?raw';
import useIntegrationsSettingsSource from '../mobile/src/hooks/settings/useIntegrationsSettings.ts?raw';
import TaskModalSource from '../mobile/src/components/TaskModal.tsx?raw';
import ListsScreenSource from '../mobile/src/screens/ListsScreen.tsx?raw';
import TasksScreenSource from '../mobile/src/screens/TasksScreen.tsx?raw';
import EditListModalSource from '../mobile/src/components/EditListModal.tsx?raw';
import ShareListModalSource from '../mobile/src/components/ShareListModal.tsx?raw';
import ThemeContextSource from '../mobile/src/context/ThemeContext.tsx?raw';
import CalendarPickerModalSource from '../mobile/src/components/CalendarPickerModal.tsx?raw';
import ChangelogModalSource from '../mobile/src/components/ChangelogModal.tsx?raw';
import PhoneCarrierPickerModalSource from '../mobile/src/components/PhoneCarrierPickerModal.tsx?raw';
import mobilePackageJsonRaw from '../mobile/package.json?raw';
import {
  SOFT_ASK_REASK_MS,
  evaluateSoftAskPolicy,
  evaluateCalendarSoftAskPolicy,
  mapExpoPermissionToStatus,
  shouldWarnBeforeSharingPrivateList,
  listOwnershipLabel,
  parseSubtaskDurationMinutes,
  getErrorMessage,
  formatFriendlyDate,
  formatReminderTime,
  formatWidgetReminderLabel,
  priorityLabel,
  priorityColor,
  stripLeadingCategoryEmoji,
  buildCategorizedListName,
  contrastRatio,
  FLOATING_TAB_BAR_HEIGHT,
  getFabBottomOffset,
  getListBottomPadding,
  getSheetBottomPadding,
  getTabScreenBottomPadding,
  derivePushSettingsState,
  deriveCalendarSettingsState,
  resolveThemeMode,
} from '../shared/mobile-ux';
import { MOBILE_APP_VERSION, MOBILE_VERSION } from '../shared/mobile-version';

describe('evaluateSoftAskPolicy', () => {
  const base = {
    declinedAt: null as number | null,
    contextualReminderNudged: false,
    now: 1_000_000_000_000,
  };

  it('never shows when permission is granted or blocked', () => {
    expect(evaluateSoftAskPolicy({ ...base, permission: 'granted' })).toBe(false);
    expect(evaluateSoftAskPolicy({ ...base, permission: 'blocked' })).toBe(false);
  });

  it('shows on first launch when undetermined and never declined', () => {
    expect(evaluateSoftAskPolicy({ ...base, permission: 'undetermined' })).toBe(true);
  });

  it('hides after Not now until re-ask window elapses', () => {
    expect(
      evaluateSoftAskPolicy({
        ...base,
        permission: 'undetermined',
        declinedAt: base.now - 1000,
      }),
    ).toBe(false);

    expect(
      evaluateSoftAskPolicy({
        ...base,
        permission: 'undetermined',
        declinedAt: base.now - SOFT_ASK_REASK_MS,
      }),
    ).toBe(true);
  });

  it('allows one contextual reminder re-ask before the window elapses', () => {
    expect(
      evaluateSoftAskPolicy({
        ...base,
        permission: 'denied',
        declinedAt: base.now - 1000,
        contextualReminder: true,
        contextualReminderNudged: false,
      }),
    ).toBe(true);

    expect(
      evaluateSoftAskPolicy({
        ...base,
        permission: 'denied',
        declinedAt: base.now - 1000,
        contextualReminder: true,
        contextualReminderNudged: true,
      }),
    ).toBe(false);
  });
});

describe('mapExpoPermissionToStatus', () => {
  it('maps expo statuses including permanently denied → blocked', () => {
    expect(mapExpoPermissionToStatus({ status: 'granted' })).toBe('granted');
    expect(mapExpoPermissionToStatus({ status: 'undetermined' })).toBe('undetermined');
    expect(mapExpoPermissionToStatus({ status: 'denied', canAskAgain: true })).toBe('denied');
    expect(mapExpoPermissionToStatus({ status: 'denied', canAskAgain: false })).toBe('blocked');
  });
});

describe('share private warning + ownership label', () => {
  it('warns only for private lists', () => {
    expect(shouldWarnBeforeSharingPrivateList('private')).toBe(true);
    expect(shouldWarnBeforeSharingPrivateList('public_read')).toBe(false);
    expect(shouldWarnBeforeSharingPrivateList('public_edit')).toBe(false);
  });

  it('labels ownership for list header', () => {
    expect(listOwnershipLabel(true)).toBe('Yours');
    expect(listOwnershipLabel(false)).toBe('Shared with you');
    expect(listOwnershipLabel(false, 'Chris')).toBe('Shared by Chris');
    expect(listOwnershipLabel(false, '  ')).toBe('Shared with you');
  });
});

describe('parseSubtaskDurationMinutes', () => {
  it('allows clearing (empty → null) and parses digits', () => {
    expect(parseSubtaskDurationMinutes('')).toBeNull();
    expect(parseSubtaskDurationMinutes('   ')).toBeNull();
    expect(parseSubtaskDurationMinutes('1')).toBe(1);
    expect(parseSubtaskDurationMinutes('15')).toBe(15);
    expect(parseSubtaskDurationMinutes('15m')).toBe(15);
  });

  it('returns undefined for non-numeric junk so callers skip save', () => {
    expect(parseSubtaskDurationMinutes('abc')).toBeUndefined();
  });
});

describe('getErrorMessage (mutation error feedback)', () => {
  it('prefers API error payloads then Error.message then fallback', () => {
    expect(getErrorMessage({ response: { data: { error: 'Nope' } } }, 'fallback')).toBe('Nope');
    expect(getErrorMessage({ response: { data: { message: 'Msg' } } }, 'fallback')).toBe('Msg');
    expect(getErrorMessage({ message: 'boom' }, 'fallback')).toBe('boom');
    expect(getErrorMessage({}, "Couldn't save")).toBe("Couldn't save");
  });
});

describe('date / priority / list name formatting', () => {
  it('formats YYYY-MM-DD as a friendly weekday date', () => {
    expect(formatFriendlyDate('2026-10-22', 'en-US')).toBe('Thu, Oct 22');
  });

  it('formats reminder time', () => {
    const ts = new Date(2026, 9, 22, 9, 0, 0).getTime();
    expect(formatReminderTime(ts, 'en-US')).toMatch(/9:00/);
  });

  describe('formatWidgetReminderLabel', () => {
    const fixedNow = new Date(2026, 9, 26, 14, 10).getTime(); // Mon Oct 26, 2026, 2:10 PM

    it('returns empty string for missing or invalid timestamps', () => {
      expect(Reflect.apply(formatWidgetReminderLabel, undefined, [undefined])).toBe('');
      expect(Reflect.apply(formatWidgetReminderLabel, undefined, [null])).toBe('');
      expect(formatWidgetReminderLabel(NaN)).toBe('');
    });

    it('formats reminders due today with Today and time', () => {
      const todayAt = new Date(2026, 9, 26, 16, 30).getTime();
      expect(formatWidgetReminderLabel(todayAt, fixedNow, 'en-US')).toBe('Today, 4:30 PM');
    });

    it('formats reminders due tomorrow with Tomorrow and time', () => {
      const tomorrowAt = new Date(2026, 9, 27, 9, 0).getTime();
      expect(formatWidgetReminderLabel(tomorrowAt, fixedNow, 'en-US')).toBe('Tomorrow, 9:00 AM');
    });

    it('formats overdue reminders from yesterday with Yesterday and time', () => {
      const yesterdayAt = new Date(2026, 9, 25, 18, 15).getTime();
      expect(formatWidgetReminderLabel(yesterdayAt, fixedNow, 'en-US')).toBe('Yesterday, 6:15 PM');
    });

    it('formats dates beyond tomorrow within the same year compactly as Month Day, Time', () => {
      const nextWeek = new Date(2026, 10, 5, 11, 45).getTime();
      expect(formatWidgetReminderLabel(nextWeek, fixedNow, 'en-US')).toBe('Nov 5, 11:45 AM');
    });

    it('formats dates in a different year with the year included', () => {
      const nextYear = new Date(2027, 9, 26, 10, 0).getTime();
      expect(formatWidgetReminderLabel(nextYear, fixedNow, 'en-US')).toBe('Oct 26, 2027, 10:00 AM');
    });
  });

  it('maps priority labels and colors', () => {
    expect(priorityLabel('none')).toBe('');
    expect(priorityLabel('high')).toBe('High');
    const theme = {
      danger: '#E11D48',
      accent: '#4F46E5',
      success: '#047857',
      textMuted: '#64748B',
    };
    expect(priorityColor('high', theme)).toBe(theme.danger);
    expect(priorityColor('medium', theme)).toBe('#D97706');
    expect(priorityColor('low', theme)).toBe(theme.success);
    expect(priorityColor('none', theme)).toBe(theme.textMuted);
  });

  it('strips and rebuilds category emoji consistently', () => {
    expect(stripLeadingCategoryEmoji('🎓 French HW', '🎓')).toBe('French HW');
    expect(buildCategorizedListName('🎓', 'Study', 'French HW')).toBe('🎓 French HW');
    expect(buildCategorizedListName('✏️', 'Custom', 'Project X')).toBe('Project X');
    expect(buildCategorizedListName('', '', 'Uncategorized List')).toBe('Uncategorized List');
    expect(buildCategorizedListName('🚫', 'None', 'No Category List')).toBe('No Category List');
  });
});

describe('mobile version single source of truth', () => {
  it('exports a valid SemVer and matching display form', () => {
    const mobilePkg: unknown = JSON.parse(mobilePackageJsonRaw);
    const version =
      mobilePkg && typeof mobilePkg === 'object' && 'version' in mobilePkg
        ? mobilePkg.version
        : undefined;
    expect(MOBILE_APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(MOBILE_VERSION).toBe(`v${MOBILE_APP_VERSION}`);
    expect(MOBILE_APP_VERSION).toBe(version);
  });
});

describe('theme contrast tokens (WCAG AA text)', () => {
  // Mirrors mobile/src/theme/theme.ts after the contrast fix in this PR
  const light = { bg: '#FAF7F2', surface: '#FFFFFF', textMuted: '#5B6B7C', badgeFg: '#047857' };
  const dark = { bg: '#0F172A', surface: '#1E293B', textMuted: '#94A3B8', badgeFg: '#6EE7B7' };

  it('light muted text meets ~4.5:1 on cream and white', () => {
    expect(contrastRatio(light.textMuted, light.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(light.textMuted, light.surface)).toBeGreaterThanOrEqual(4.5);
  });

  it('dark muted text meets ~4.5:1 on bg and surface', () => {
    expect(contrastRatio(dark.textMuted, dark.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark.textMuted, dark.surface)).toBeGreaterThanOrEqual(4.5);
  });

  it('version badge foregrounds beat the old #4ADE80-on-light failure (~1.7:1)', () => {
    expect(contrastRatio(light.badgeFg, light.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark.badgeFg, dark.surface)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('floating action button and tab bar layout math', () => {
  it('calculates fab bottom offset safely above floating bar across inset heights', () => {
    expect(getFabBottomOffset(0)).toBe(100);
    expect(getFabBottomOffset(28)).toBe(116);
    expect(getFabBottomOffset(34)).toBe(122);
    expect(getFabBottomOffset(48)).toBe(136);
  });

  it('calculates list bottom padding to clear both tab bar and fab', () => {
    expect(getListBottomPadding(0)).toBe(160);
    expect(getListBottomPadding(28)).toBe(176);
    expect(getListBottomPadding(34)).toBe(182);
    expect(getListBottomPadding(48)).toBe(196);
  });

  it('calculates tab screen bottom padding to clear floating tab bar without FAB', () => {
    // 0 insets: FLOATING_TAB_BAR_HEIGHT (72) + Math.max(0, 12) + extra (24) = 108
    expect(getTabScreenBottomPadding(0)).toBe(108);
    expect(getTabScreenBottomPadding(12)).toBe(108);
    // iPhone with home indicator (34px)
    expect(getTabScreenBottomPadding(34)).toBe(130);
    // Android 3-button navigation (48px) — old fixed 110px padding covered bottom 10px of Log Out button
    expect(getTabScreenBottomPadding(48)).toBe(144);
    expect(getTabScreenBottomPadding(48)).toBeGreaterThan(FLOATING_TAB_BAR_HEIGHT + 48);

    // Custom extra clearance
    expect(getTabScreenBottomPadding(0, 16)).toBe(100);
    expect(getTabScreenBottomPadding(48, 76)).toBe(getListBottomPadding(48));
  });

  it('ensures SettingsScreen uses dynamic safe area tab screen bottom padding instead of hardcoded 110', () => {
    expect(SettingsScreenSource).toContain('useSafeAreaInsets');
    expect(SettingsScreenSource).toContain('getTabScreenBottomPadding(insets.bottom)');
    expect(SettingsScreenSource).not.toContain('paddingBottom: 110');
  });

  it('ensures SettingsScreen uses dynamic MOBILE_APP_VERSION fallback for native binary version instead of hardcoded 3.6.0', () => {
    expect(AboutSettingsSectionSource).toContain(
      'updateState.nativeAppVersion || MOBILE_APP_VERSION',
    );
    expect(AboutSettingsSectionSource).not.toContain('updateState.nativeAppVersion || "3.6.0"');
  });

  it('calculates bottom sheet padding to keep buttons above the system navigation bar', () => {
    // 0 insets: preserves base padding (24)
    expect(getSheetBottomPadding(0)).toBe(24);
    // iPhone with home indicator (34px)
    expect(getSheetBottomPadding(34)).toBe(58);
    // Android 3-button navigation (48px)
    expect(getSheetBottomPadding(48)).toBe(72);
    // Clamps negative insets to 0
    expect(getSheetBottomPadding(-10)).toBe(24);
    // Custom base padding
    expect(getSheetBottomPadding(48, 16)).toBe(64);
  });

  it('ensures all mobile bottom sheets wire getSheetBottomPadding for system nav clearance', () => {
    expect(TaskModalSource).toContain('getSheetBottomPadding(insets.bottom');
    expect(ListsScreenSource).toContain('getSheetBottomPadding(insets.bottom');
    expect(TasksScreenSource).toContain('getSheetBottomPadding(insets.bottom');
  });

  it('ensures centered modals use SafeAreaView from react-native-safe-area-context, not react-native', () => {
    for (const [name, source] of [
      ['CalendarPickerModal', CalendarPickerModalSource],
      ['ChangelogModal', ChangelogModalSource],
      ['PhoneCarrierPickerModal', PhoneCarrierPickerModalSource],
    ]) {
      expect(
        source,
        `${name} must import SafeAreaView from react-native-safe-area-context`,
      ).toMatch(/from ['"]react-native-safe-area-context['"]/);
      expect(source, `${name} must not import SafeAreaView from react-native`).not.toMatch(
        /import\s+[^}]*SafeAreaView[^}]*\s+from\s+["']react-native["']/,
      );
    }
  });
});

describe('derivePushSettingsState (#133)', () => {
  it('keeps push enabled and active when granted and stored', () => {
    expect(
      derivePushSettingsState({
        permission: 'granted',
        hasStoredToken: true,
        userDisabled: false,
      }),
    ).toEqual({
      pushEnabled: true,
      shouldAutoRegister: false,
      shouldUnregisterStaleToken: false,
      statusLabel: 'On',
    });
  });

  it('requests auto-registration when granted but token is missing', () => {
    expect(
      derivePushSettingsState({
        permission: 'granted',
        hasStoredToken: false,
        userDisabled: false,
      }),
    ).toEqual({
      pushEnabled: true,
      shouldAutoRegister: true,
      shouldUnregisterStaleToken: false,
      statusLabel: 'On',
    });
  });

  it('respects user opt-out and does NOT auto-register when user toggled push off', () => {
    expect(
      derivePushSettingsState({
        permission: 'granted',
        hasStoredToken: false,
        userDisabled: true,
      }),
    ).toEqual({
      pushEnabled: false,
      shouldAutoRegister: false,
      shouldUnregisterStaleToken: false,
      statusLabel: 'Off',
    });

    expect(
      derivePushSettingsState({
        permission: 'granted',
        hasStoredToken: true,
        userDisabled: true,
      }),
    ).toEqual({
      pushEnabled: false,
      shouldAutoRegister: false,
      shouldUnregisterStaleToken: false,
      statusLabel: 'Off',
    });
  });

  it('detects permission revoked in system settings and flags stale token for unregistration', () => {
    expect(
      derivePushSettingsState({
        permission: 'blocked',
        hasStoredToken: true,
        userDisabled: false,
      }),
    ).toEqual({
      pushEnabled: false,
      shouldAutoRegister: false,
      shouldUnregisterStaleToken: true,
      statusLabel: 'Blocked in system settings',
    });

    expect(
      derivePushSettingsState({
        permission: 'denied',
        hasStoredToken: true,
        userDisabled: false,
      }),
    ).toEqual({
      pushEnabled: false,
      shouldAutoRegister: false,
      shouldUnregisterStaleToken: true,
      statusLabel: 'Off',
    });
  });

  it('handles undetermined status cleanly', () => {
    expect(
      derivePushSettingsState({
        permission: 'undetermined',
        hasStoredToken: false,
        userDisabled: false,
      }),
    ).toEqual({
      pushEnabled: false,
      shouldAutoRegister: false,
      shouldUnregisterStaleToken: false,
      statusLabel: 'Not set up',
    });
  });
});

describe('deriveCalendarSettingsState (#133)', () => {
  it('flags warning when sync is enabled but permission is revoked in OS settings', () => {
    expect(
      deriveCalendarSettingsState({
        syncEnabled: true,
        permissionGranted: false,
      }),
    ).toEqual({
      isWarningVisible: true,
      canSync: false,
    });
  });

  it('shows healthy sync state when sync is enabled and permission is granted', () => {
    expect(
      deriveCalendarSettingsState({
        syncEnabled: true,
        permissionGranted: true,
      }),
    ).toEqual({
      isWarningVisible: false,
      canSync: true,
    });
  });

  it('shows no warning when sync is turned off, regardless of permission', () => {
    expect(
      deriveCalendarSettingsState({
        syncEnabled: false,
        permissionGranted: false,
      }),
    ).toEqual({
      isWarningVisible: false,
      canSync: false,
    });

    expect(
      deriveCalendarSettingsState({
        syncEnabled: false,
        permissionGranted: true,
      }),
    ).toEqual({
      isWarningVisible: false,
      canSync: false,
    });
  });
});

describe('SettingsScreen permission synchronization source guards (#133)', () => {
  it('guards user push opt-out persistence and permission reconciliation', () => {
    expect(useNotificationsSettingsSource).toContain('setPushDisabledByUser(true)');
    expect(useNotificationsSettingsSource).toContain('setPushDisabledByUser(false)');
    expect(useNotificationsSettingsSource).toContain('isPushDisabledByUser()');
    expect(useNotificationsSettingsSource).toContain('derivePushSettingsState');
    expect(useIntegrationsSettingsSource).toContain('deriveCalendarSettingsState');
  });

  it('re-checks push state in the foreground AppState listener', () => {
    expect(useNotificationsSettingsSource).toMatch(
      /AppState\.addEventListener\(['"]change['"],[^}]*refreshPushState/,
    );
  });

  it('renders a clear warning and action when calendar sync is on without permission', () => {
    expect(IntegrationsSettingsSectionSource).toContain(
      'Calendar access is off in system settings',
    );
    expect(IntegrationsSettingsSectionSource).toContain('Linking.openSettings()');
    expect(useIntegrationsSettingsSource).toContain('handleToggleCalendarSync');
    expect(IntegrationsSettingsSectionSource).toContain('onValueChange={handleToggleCalendarSync}');
  });
});

describe('Settings menu hub source contract', () => {
  it('shows the five section rows, pinned Account card, and Android back handling', () => {
    for (const title of ['Appearance', 'Tasks', 'Notifications', 'Integrations', 'About']) {
      expect(SettingsScreenSource).toMatch(new RegExp(`title:\\s*['"]${title}['"]`));
    }
    expect(SettingsScreenSource).toContain('testID="settings-menu-account"');
    expect(SettingsScreenSource).toMatch(
      /BackHandler\.addEventListener\(['"]hardwareBackPress['"]/,
    );
    expect(SettingsScreenSource).toContain('subscription.remove()');
    expect(AccountSettingsSectionSource).toContain('>Account</Text>');
  });
});

describe('evaluateCalendarSoftAskPolicy (#134)', () => {
  const now = 1_000_000_000_000;

  it('never shows when sync is disabled or permission is already granted', () => {
    expect(
      evaluateCalendarSoftAskPolicy({
        syncEnabled: false,
        permissionGranted: false,
        declinedAt: null,
        now,
      }),
    ).toBe(false);

    expect(
      evaluateCalendarSoftAskPolicy({
        syncEnabled: true,
        permissionGranted: true,
        declinedAt: null,
        now,
      }),
    ).toBe(false);

    expect(
      evaluateCalendarSoftAskPolicy({
        syncEnabled: false,
        permissionGranted: true,
        declinedAt: null,
        now,
      }),
    ).toBe(false);
  });

  it('shows when sync is on, permission is not granted, and never declined', () => {
    expect(
      evaluateCalendarSoftAskPolicy({
        syncEnabled: true,
        permissionGranted: false,
        declinedAt: null,
        now,
      }),
    ).toBe(true);
  });

  it('hides after tapping Not now until 14-day back-off elapses', () => {
    expect(
      evaluateCalendarSoftAskPolicy({
        syncEnabled: true,
        permissionGranted: false,
        declinedAt: now - 1000,
        now,
      }),
    ).toBe(false);

    expect(
      evaluateCalendarSoftAskPolicy({
        syncEnabled: true,
        permissionGranted: false,
        declinedAt: now - SOFT_ASK_REASK_MS + 1,
        now,
      }),
    ).toBe(false);

    expect(
      evaluateCalendarSoftAskPolicy({
        syncEnabled: true,
        permissionGranted: false,
        declinedAt: now - SOFT_ASK_REASK_MS,
        now,
      }),
    ).toBe(true);
  });
});

describe('TasksScreen Header & Default Values (#158)', () => {
  it('renders header ellipsis icon opening ListOptionsModal', () => {
    expect(TasksScreenSource).toContain('ListOptionsModal');
    expect(TasksScreenSource).toContain('setShowListOptionsModal(true)');
    expect(TasksScreenSource).toContain('accessibilityLabel={`List options for ${listMeta.name}`}');
    expect(TasksScreenSource).toContain('<MoreHorizontal');
  });

  it('removes Switch lists button from header while keeping picker manager access', () => {
    expect(TasksScreenSource).not.toContain('<FolderKanban');
    expect(TasksScreenSource).not.toContain('accessibilityLabel="Switch lists"');
    expect(TasksScreenSource).not.toContain('<Text style={[styles.switchListText');
    expect(TasksScreenSource).not.toContain('>Switch<');
    expect(TasksScreenSource).toContain('onOpenListsManager={onSwitchLists}');
  });

  it("hides 'Yours' ownership subtitle when user is the list owner", () => {
    expect(TasksScreenSource).toContain('!isOwner && ownershipLabel ? (');
  });

  it('hides ListPermissionBanner when shareMode is private', () => {
    expect(TasksScreenSource).toMatch(/listMeta && shareMode !== ['"]private['"] \? \(/);
  });

  it('renders expandable search bar with clear and close controls opened from the menu', () => {
    expect(TasksScreenSource).toContain('searchVisible ? (');
    expect(TasksScreenSource).toContain('setSearchVisible(true)');
    expect(TasksScreenSource).toContain('accessibilityLabel="Clear search"');
    expect(TasksScreenSource).toContain('accessibilityLabel="Close search"');
  });
});

describe('Theme Mode Resolution and Background Refresh (#176)', () => {
  it('resolves mode according to user preference and system scheme', () => {
    expect(resolveThemeMode('light', 'dark')).toBe('light');
    expect(resolveThemeMode('dark', 'light')).toBe('dark');
    expect(resolveThemeMode('system', 'light')).toBe('light');
    expect(resolveThemeMode('system', 'dark')).toBe('dark');
    expect(resolveThemeMode('system', null)).toBe('dark');
    expect(resolveThemeMode('system', undefined)).toBe('dark');
  });

  it('ThemeContext subscribes to Appearance and AppState foreground transitions', () => {
    expect(ThemeContextSource).toContain('Appearance.addChangeListener');
    expect(ThemeContextSource).toMatch(/AppState\.addEventListener\(['"]change['"]/);
    expect(ThemeContextSource).toMatch(/nextState === ['"]active['"]/);
    expect(ThemeContextSource).toContain('resolveThemeMode');
  });
});

describe('TasksScreen List Options Direct Actions and Extracted Modals (#182)', () => {
  it('TasksScreen opens EditListModal and ShareListModal in place instead of navigating to Lists tab', () => {
    expect(TasksScreenSource).toContain('EditListModal');
    expect(TasksScreenSource).toContain('ShareListModal');
    expect(TasksScreenSource).toContain('setShowEditListModal(true)');
    expect(TasksScreenSource).toContain('setShowShareListModal(true)');
    expect(TasksScreenSource).not.toContain('onShareAccess={onSwitchLists}');
    expect(TasksScreenSource).not.toContain('onEditDetails={onSwitchLists}');
  });

  it('TasksScreen onDeleteList handles collaborative pending approval and unpinning', () => {
    expect(TasksScreenSource).toContain('pendingApproval');
    expect(TasksScreenSource).toContain('setPinnedWidgetConfig(null, user?.userId)');
  });

  it('EditListModal and ShareListModal are standalone reusable components', () => {
    expect(EditListModalSource).toContain('export const EditListModal');
    expect(ShareListModalSource).toContain('export const ShareListModal');
  });

  it('SettingsScreen resets activeSection to null when resetToHubSignal increments and guards dirty return to hub', () => {
    expect(SettingsScreenSource).toContain('resetToHubSignal?: number;');
    expect(SettingsScreenSource).toMatch(
      /prevResetSignal !== resetToHubSignal[\s\S]*?if \(resetToHubSignal && !isTwoPane\) setActiveSection\(null\);/,
    );
    expect(SettingsScreenSource).toContain('const requestReturnToHub = useCallback(');
    expect(SettingsScreenSource).toContain('requestReturnToHub()');
  });
});
