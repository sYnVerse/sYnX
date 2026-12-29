import type { WebAccountSummary } from '@synx/backend/services/account-vault.server';

export type SettingsCategoryId =
  | 'account'
  | 'appearance'
  | 'tasks'
  | 'notifications'
  | 'integrations'
  | 'about';

export interface SettingsCategoryMeta {
  id: SettingsCategoryId;
  label: string;
  description: string;
}

export const SETTINGS_CATEGORIES: readonly SettingsCategoryMeta[] = [
  { id: 'account', label: 'Account', description: 'Profile, time zone, accounts & sign out' },
  { id: 'appearance', label: 'Appearance', description: 'Color themes & visual effects' },
  { id: 'tasks', label: 'Tasks', description: 'Quick Add, archives, exports & shortcuts' },
  { id: 'notifications', label: 'Notifications', description: 'Email, SMS & Discord alerts' },
  { id: 'integrations', label: 'Integrations', description: 'AI Assistant (MCP) & Google Tasks' },
  { id: 'about', label: 'About', description: 'Version log & privacy policy' },
];

export function parseSettingsCategoryParam(
  raw: string | null | undefined,
): SettingsCategoryId | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'google-tasks' || normalized === 'mcp') return 'integrations';
  if (normalized === 'privacy') return 'about';
  const match = SETTINGS_CATEGORIES.find((cat) => cat.id === normalized);
  return match ? match.id : null;
}

export interface SettingsData {
  avatarUrl?: string | null;
  displayName?: string;
  displayNameSet?: boolean;
  timeZone?: string | null;
  emailEnabled?: boolean;
  smsEnabled?: boolean;
  phoneNumber?: string;
  phoneCarrier?: string;
  discordWebhookUrl?: string;
  suggestedDisplayName?: string | null;
  [key: string]: unknown;
}

export interface ProfileModalProps {
  isProfileOpen: boolean;
  requestCloseProfile: () => void;
  initialCategory?: SettingsCategoryId;
  onInitialCategoryApplied?: () => void;
  profileLabel: {
    primary: string;
    secondary: string;
    initials: string;
  };
  settings?: SettingsData;
  providerProfile?: Promise<{
    avatarUrl: string | null;
    suggestedDisplayName: string | null;
  } | null>;
  displayNameInput: string;
  setDisplayNameInput: (name: string) => void;
  email: string;
  userId: string;
  showToast: (msg: string) => void;
  pendingNameSuggestion: string | null;
  acceptNameSuggestion: (name: string) => void;
  dismissNameSuggestion: () => void;
  isLoggedIn: boolean;
  signedInAccounts?: WebAccountSummary[];
  homeTimeZoneInput: string;
  setHomeTimeZoneInput: (zone: string) => void;
  timeZoneOptions: string[];
  browserTimeZone: string;
  stats: {
    totalLists: number;
    totalTasks: number;
    completedTasks: number;
  };
  theme: string;
  changeTheme: (themeId: string) => void;
  festiveAnimationsEnabled?: boolean;
  setFestiveAnimationsEnabled?: (enabled: boolean) => void;
  prefersReducedMotion?: boolean;
  emailEnabled: boolean;
  setEmailEnabled: (enabled: boolean) => void;
  smsEnabled: boolean;
  setSmsEnabled: (enabled: boolean) => void;
  phoneInput: string;
  setPhoneInput: (phone: string) => void;
  phoneCarrier: string;
  setPhoneCarrier: (carrier: string) => void;
  discordEnabled: boolean;
  setDiscordEnabled: (enabled: boolean) => void;
  discordInput: string;
  setDiscordInput: (url: string) => void;
  handleSaveSettings: () => boolean;
  setIsProfileOpen: (open: boolean) => void;
  setIsChangelogOpenedManually: (open: boolean) => void;
  handleExportData: () => void;
  handleExportCompletionsCsv: () => void;
  smartQuickAddEnabled: boolean;
  setSmartQuickAddEnabled: (enabled: boolean) => void;
  archiveSuggestionsEnabled?: boolean;
  setArchiveSuggestionsEnabled?: (enabled: boolean) => void;
  onOpenKeyboardShortcuts?: () => void;
  onOpenTimeInsights?: () => void;
}
