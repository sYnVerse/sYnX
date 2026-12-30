import { createNavigationContainerRef } from '@react-navigation/native';
import type { SettingsSectionId } from '../screens/SettingsScreen';
import type { DeepLinkSettingsSection, ParsedDeepLink } from '../shared';

export type RootTabParamList = {
  tasks: undefined;
  calendar: undefined;
  lists: undefined;
  settings: undefined;
};

export type TabRouteName = keyof RootTabParamList;

export const TAB_ROUTES: readonly TabRouteName[] = ['tasks', 'calendar', 'lists', 'settings'];

const TAB_ROUTE_SET = new Set<string>(TAB_ROUTES);

export const navigationRef = createNavigationContainerRef<RootTabParamList>();

export function isTabRouteName(value: unknown): value is TabRouteName {
  return typeof value === 'string' && TAB_ROUTE_SET.has(value);
}

export function mapDeepLinkSettingsSection(section: DeepLinkSettingsSection): SettingsSectionId {
  const map: Record<DeepLinkSettingsSection, SettingsSectionId> = {
    account: 'account',
    appearance: 'appearance',
    themes: 'appearance',
    tasks: 'tasks',
    notifications: 'notifications',
    integrations: 'integrations',
    calendar: 'integrations',
    widgets: 'integrations',
    sync: 'integrations',
    backup: 'integrations',
    about: 'about',
    changelog: 'about',
    privacy: 'about',
    terms: 'about',
    support: 'about',
  };
  return map[section];
}

export interface DeepLinkTabTarget {
  tab: TabRouteName;
  settingsSection?: SettingsSectionId;
}

function isListsDeepLink(parsed: ParsedDeepLink): boolean {
  if (parsed.feature === 'search') return true;
  return parsed.action === 'pickPinnedList' || parsed.action === 'pickWidgetList';
}

export function resolveDeepLinkTabTarget(parsed: ParsedDeepLink): DeepLinkTabTarget | null {
  if (isListsDeepLink(parsed)) {
    return { tab: 'lists' };
  }
  if (parsed.action === 'openCalendar' || parsed.tab === 'calendar') {
    return { tab: 'calendar' };
  }
  if (parsed.tab === 'settings') {
    return {
      tab: 'settings',
      ...(parsed.settingsSection
        ? { settingsSection: mapDeepLinkSettingsSection(parsed.settingsSection) }
        : {}),
    };
  }
  if (parsed.feature === 'notifications' || parsed.feature === 'reminders') {
    return { tab: 'settings', settingsSection: 'notifications' };
  }
  if (parsed.tab === 'lists') {
    return { tab: 'lists' };
  }
  if (parsed.tab === 'tasks') {
    return { tab: 'tasks' };
  }
  return null;
}

export function buildTabResetState(tab: TabRouteName): {
  index: 0;
  routes: [{ name: TabRouteName }];
} {
  return { index: 0, routes: [{ name: tab }] };
}

export interface NavigateToTabOptions {
  tab: TabRouteName;
  resetHistory?: boolean;
  onBeforeNavigate?: (tab: TabRouteName) => void;
}

export function navigateToTab(options: NavigateToTabOptions): boolean {
  options.onBeforeNavigate?.(options.tab);
  if (!navigationRef.isReady()) {
    return false;
  }
  if (options.resetHistory) {
    navigationRef.resetRoot(buildTabResetState(options.tab));
    return true;
  }
  navigationRef.navigate(options.tab);
  return true;
}
