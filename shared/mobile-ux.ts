import { getCategoryEmoji, getCategoryTagEmoji, isPresetCategory } from './categories';
import { getShareModeLabel } from './list-permissions';

export {
  buildListPreviewTasks,
  buildInlineTaskRows,
  type PreviewTaskItem,
  type ListPreviewTasksResult,
  type InlineTaskListRow,
} from './mobile-task-rows';

type ShareMode = 'private' | 'public_read' | 'public_edit';
type PriorityLevel = 'low' | 'medium' | 'high' | 'none';

/** Re-offer soft ask at most once every 14 days after "Not now". */
export const SOFT_ASK_REASK_MS = 14 * 24 * 60 * 60 * 1000;

export type PushPermissionStatus = 'undetermined' | 'granted' | 'denied' | 'blocked';

export interface SoftAskPolicyInput {
  permission: PushPermissionStatus;
  declinedAt: number | null;
  contextualReminderNudged: boolean;
  contextualReminder?: boolean;
  now?: number;
}

export function isSoftAskBackoffElapsed(
  declinedAt: number | null | undefined,
  now: number = Date.now(),
): boolean {
  if (declinedAt == null || Number.isNaN(declinedAt)) return true;
  return now - declinedAt >= SOFT_ASK_REASK_MS;
}

export function evaluateSoftAskPolicy(input: SoftAskPolicyInput): boolean {
  if (input.permission === 'granted' || input.permission === 'blocked') return false;
  if (isSoftAskBackoffElapsed(input.declinedAt, input.now ?? Date.now())) return true;
  return Boolean(input.contextualReminder && !input.contextualReminderNudged);
}

export interface CalendarSoftAskPolicyInput {
  syncEnabled: boolean;
  permissionGranted: boolean;
  declinedAt: number | null | undefined;
  now?: number;
}

export function evaluateCalendarSoftAskPolicy(input: CalendarSoftAskPolicyInput): boolean {
  if (!input.syncEnabled || input.permissionGranted) return false;
  return isSoftAskBackoffElapsed(input.declinedAt, input.now ?? Date.now());
}

export function mapExpoPermissionToStatus(input: {
  status: string;
  canAskAgain?: boolean;
}): PushPermissionStatus {
  if (input.status === 'granted') return 'granted';
  if (input.status === 'undetermined') return 'undetermined';
  return input.canAskAgain === false ? 'blocked' : 'denied';
}

export function shouldWarnBeforeSharingPrivateList(shareMode: ShareMode): boolean {
  return shareMode === 'private';
}

export function listOwnershipLabel(isOwner: boolean, ownerDisplayName?: string | null): string {
  if (isOwner) return 'Yours';
  const name = ownerDisplayName?.trim();
  return name ? `Shared by ${name}` : 'Shared with you';
}

export function parseSubtaskDurationMinutes(durationText: string): number | null | undefined {
  const cleaned = durationText.trim();
  if (!cleaned) return null;
  const parsed = parseInt(cleaned.replace(/\D/g, ''), 10);
  return Number.isNaN(parsed) ? undefined : parsed;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function readNonEmptyString(record: Record<string, unknown> | undefined, key: string): string {
  const value = record?.[key];
  return typeof value === 'string' && value ? value : '';
}

export function getErrorMessage(error: unknown, fallback = 'Something went wrong'): string {
  if (!isObjectRecord(error)) return fallback;
  const response = isObjectRecord(error.response) ? error.response : undefined;
  const data = response && isObjectRecord(response.data) ? response.data : undefined;
  return (
    readNonEmptyString(data, 'error') ||
    readNonEmptyString(data, 'message') ||
    readNonEmptyString(error, 'message') ||
    fallback
  );
}

function toLocalDate(input: string | number | Date): Date {
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input)) {
    const [y, m, day] = input.split('-').map(Number);
    return new Date(y, m - 1, day);
  }
  return input instanceof Date ? input : new Date(input);
}

/** e.g. "Thu, Oct 22" from YYYY-MM-DD or Date/timestamp */
export function formatFriendlyDate(input: string | number | Date, locale?: string): string {
  const d = toLocalDate(input);
  if (Number.isNaN(d.getTime())) return String(input);
  return d.toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric' });
}

export function formatReminderTime(
  reminderAt: number,
  locale?: string,
  use24Hour?: boolean,
): string {
  const options: Intl.DateTimeFormatOptions =
    typeof use24Hour === 'boolean'
      ? use24Hour
        ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
        : { hour: 'numeric', minute: '2-digit', hour12: true }
      : { hour: 'numeric', minute: '2-digit' };
  return new Date(reminderAt).toLocaleTimeString(locale, options);
}

function formatRelativeWidgetDay(remDate: Date, nowDate: Date, locale?: string): string {
  const utcRem = Date.UTC(remDate.getFullYear(), remDate.getMonth(), remDate.getDate());
  const utcNow = Date.UTC(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
  const dayDiff = Math.round((utcRem - utcNow) / (24 * 60 * 60 * 1000));
  if (dayDiff === 0) return 'Today';
  if (dayDiff === 1) return 'Tomorrow';
  if (dayDiff === -1) return 'Yesterday';
  const sameYear = remDate.getFullYear() === nowDate.getFullYear();
  return remDate.toLocaleDateString(locale, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

/** Compact reminder label for mobile widgets, e.g. "Today, 11:34 AM". */
export function formatWidgetReminderLabel(
  reminderAt: number,
  now: number = Date.now(),
  locale?: string,
  use24Hour?: boolean,
): string {
  if (reminderAt == null || !Number.isFinite(reminderAt)) return '';
  const remDate = new Date(reminderAt);
  const nowDate = new Date(now);
  if (Number.isNaN(remDate.getTime()) || Number.isNaN(nowDate.getTime())) return '';
  return `${formatRelativeWidgetDay(remDate, nowDate, locale)}, ${formatReminderTime(reminderAt, locale, use24Hour)}`;
}

export function formatRescheduledToast(reminderAt: number, locale?: string): string {
  return `Rescheduled for ${formatFriendlyDate(reminderAt, locale)}`;
}

export function priorityLabel(priority: PriorityLevel): string {
  return priority === 'none' ? '' : priority.charAt(0).toUpperCase() + priority.slice(1);
}

export function priorityColor(
  priority: PriorityLevel,
  theme: { danger: string; accent: string; success: string; textMuted: string },
): string {
  if (priority === 'high') return theme.danger;
  if (priority === 'medium') return '#D97706';
  if (priority === 'low') return theme.success;
  return theme.textMuted;
}

export function stripLeadingCategoryEmoji(name: string, emoji: string): string {
  const trimmed = name.trim();
  if (emoji && trimmed.startsWith(emoji)) return trimmed.slice(emoji.length).trim();
  return trimmed.replace(/^(?:[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]|\uFE0F)+\s*/u, '').trim();
}

export function buildCategorizedListName(
  emoji: string,
  categoryName: string,
  title: string,
): string {
  const cleaned = title.trim();
  if (
    !cleaned ||
    !categoryName ||
    categoryName === 'Custom' ||
    categoryName === 'None' ||
    !emoji.trim()
  ) {
    return cleaned;
  }
  return `${emoji} ${cleaned}`;
}

export function relativeLuminance(hex: string): number {
  const raw = hex.replace('#', '');
  const full =
    raw.length === 3
      ? raw
          .split('')
          .map((c) => c + c)
          .join('')
      : raw;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function resolveThemeMode(
  preference: 'dark' | 'light' | 'system' | 'christmas',
  systemScheme: 'dark' | 'light' | null | undefined,
): 'dark' | 'light' {
  if (preference === 'christmas') return 'dark';
  if (preference === 'system') return systemScheme === 'light' ? 'light' : 'dark';
  return preference;
}

export function contrastRatio(fgHex: string, bgHex: string): number {
  const L1 = relativeLuminance(fgHex);
  const L2 = relativeLuminance(bgHex);
  return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
}

export const FLOATING_TAB_BAR_HEIGHT = 72;

export function getFabBottomOffset(insetsBottom: number, margin = 16): number {
  return FLOATING_TAB_BAR_HEIGHT + Math.max(insetsBottom, 12) + margin;
}

export function getTabScreenBottomPadding(insetsBottom: number, extraClearance = 24): number {
  return FLOATING_TAB_BAR_HEIGHT + Math.max(insetsBottom, 12) + extraClearance;
}

export function getListBottomPadding(insetsBottom: number): number {
  return getTabScreenBottomPadding(insetsBottom, 76);
}

export function getSheetBottomPadding(insetsBottom: number, basePadding = 24): number {
  return Math.max(insetsBottom, 0) + basePadding;
}

export interface PushSettingsStateInput {
  permission: PushPermissionStatus;
  hasStoredToken: boolean;
  userDisabled: boolean;
}

export interface PushSettingsStateOutput {
  pushEnabled: boolean;
  shouldAutoRegister: boolean;
  shouldUnregisterStaleToken: boolean;
  statusLabel: string;
}

const PUSH_STATUS_LABELS: Readonly<Record<Exclude<PushPermissionStatus, 'granted'>, string>> = {
  blocked: 'Blocked in system settings',
  denied: 'Off',
  undetermined: 'Not set up',
};

export function derivePushSettingsState(input: PushSettingsStateInput): PushSettingsStateOutput {
  if (input.permission !== 'granted') {
    return {
      pushEnabled: false,
      shouldAutoRegister: false,
      shouldUnregisterStaleToken: input.hasStoredToken,
      statusLabel: PUSH_STATUS_LABELS[input.permission],
    };
  }
  if (input.userDisabled) {
    return {
      pushEnabled: false,
      shouldAutoRegister: false,
      shouldUnregisterStaleToken: false,
      statusLabel: 'Off',
    };
  }
  return {
    pushEnabled: true,
    shouldAutoRegister: !input.hasStoredToken,
    shouldUnregisterStaleToken: false,
    statusLabel: 'On',
  };
}

export interface CalendarSettingsStateInput {
  syncEnabled: boolean;
  permissionGranted: boolean;
}

export interface CalendarSettingsStateOutput {
  isWarningVisible: boolean;
  canSync: boolean;
}

export function deriveCalendarSettingsState(
  input: CalendarSettingsStateInput,
): CalendarSettingsStateOutput {
  return {
    isWarningVisible: input.syncEnabled && !input.permissionGranted,
    canSync: input.syncEnabled && input.permissionGranted,
  };
}

export interface ListRowTitleAndEmojiInput {
  name: string;
  category?: string | null;
}

export interface ListRowTitleAndEmojiResult {
  emoji: string | null;
  title: string;
}

export function formatListRowTitleAndEmoji(
  input: ListRowTitleAndEmojiInput,
): ListRowTitleAndEmojiResult {
  const category = input.category?.trim() || null;
  const name = input.name.trim();
  if (!category) return { emoji: null, title: name };
  const presetEmoji = isPresetCategory(category) ? getCategoryEmoji(category) : '';
  return {
    emoji: getCategoryTagEmoji(category),
    title: stripLeadingCategoryEmoji(name, presetEmoji) || name,
  };
}

export interface ListRowMetaInput {
  openTaskCount?: number | null;
  category?: string | null;
  shareMode?: ShareMode;
  isOwner?: boolean;
  ownerDisplayName?: string | null;
}

export function formatListRowMeta(input: ListRowMetaInput): string {
  const parts: string[] = [];
  if (typeof input.openTaskCount === 'number' && input.openTaskCount >= 0) {
    parts.push(`${input.openTaskCount} ${input.openTaskCount === 1 ? 'task' : 'tasks'}`);
  }
  if (input.isOwner === false) {
    parts.push(listOwnershipLabel(false, input.ownerDisplayName));
  }
  const category = input.category?.trim();
  if (category) parts.push(category);
  parts.push(getShareModeLabel(input.shareMode || 'private'));
  return parts.join(' · ');
}
