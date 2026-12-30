import type { PriorityLevel } from './index';
import type { DeepLinkAction, DeepLinkSettingsSection, DeepLinkViewKind } from './deep-link';
import type { SelectableWidgetName } from './widget-snapshot';

export const VALID_PRIORITIES = new Set<PriorityLevel>(['low', 'medium', 'high', 'none']);

export const VALID_VIEWS = new Set<DeepLinkViewKind>([
  'today',
  'upcoming',
  'overdue',
  'unscheduled',
  'completed',
  'priority',
  'insights',
  'inbox',
  'focus',
  'wishlist',
]);

export const VALID_SETTINGS_SECTIONS = new Set<DeepLinkSettingsSection>([
  'account',
  'appearance',
  'themes',
  'tasks',
  'notifications',
  'integrations',
  'calendar',
  'widgets',
  'about',
  'changelog',
  'privacy',
  'terms',
  'support',
  'sync',
  'backup',
]);

export const TOP_LEVEL_SETTINGS_SECTION_ALIASES = new Set<DeepLinkSettingsSection>([
  'themes',
  'changelog',
  'about',
  'account',
  'integrations',
  'widgets',
  'appearance',
  'sync',
  'backup',
]);

const VALID_LIST_TASK_ACTIONS = new Set<DeepLinkAction>([
  'newTask',
  'completeTask',
  'toggleTimer',
  'reschedule',
  'editTask',
  'deleteTask',
]);

export const MAX_QUERY_LENGTH = 200;
export const MAX_TEXT_LENGTH = 500;
export const MAX_TAG_COUNT = 10;
export const MAX_TAG_LENGTH = 64;
const MAX_TOKEN_LENGTH = 256;

export const RESERVED_PATHS = new Set([
  'login',
  'logout',
  'mobile',
  'callback',
  'api',
  'mcp',
  'privacy',
  'terms',
  'support',
  'calendar',
  'today',
  'upcoming',
  'overdue',
  'unscheduled',
  'completed',
  'priority',
  'tasks',
  'task',
  'lists',
  'list',
  'settings',
  'view',
  'views',
  'insights',
  'analytics',
  'inbox',
  'focus',
  'wishlist',
  'wishlists',
  'quick-add',
  'add',
  'search',
  'timer',
  'plan',
  'plan-day',
  'voice',
  'voice-add',
  'notifications',
  'reminders',
  'themes',
  'changelog',
  'about',
  'account',
  'integrations',
  'widgets',
  'appearance',
  'sync',
  'backup',
  'invite',
  'join',
  'pick-pinned-list',
  'pick-widget-list',
]);

interface DateParts {
  year: number;
  month: number;
  day: number;
}

function hasValidMonthAndDayRange(parts: DateParts): boolean {
  if (parts.month < 1 || parts.month > 12) return false;
  return parts.day >= 1 && parts.day <= 31;
}

function isRealCalendarDate(parts: DateParts): boolean {
  if (!hasValidMonthAndDayRange(parts)) return false;
  const dt = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  return (
    dt.getUTCFullYear() === parts.year &&
    dt.getUTCMonth() === parts.month - 1 &&
    dt.getUTCDate() === parts.day
  );
}

/** Validates that a string is a real calendar date formatted as `YYYY-MM-DD`. */
export function isValidDeepLinkDate(value: string | null | undefined): value is string {
  if (!value || typeof value !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return false;
  return isRealCalendarDate({
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  });
}

function toStringMap<T extends string>(values: ReadonlySet<T>): ReadonlyMap<string, T> {
  return new Map(Array.from(values, (value) => [value, value]));
}

const PRIORITY_BY_KEY = toStringMap(VALID_PRIORITIES);
const VIEW_BY_KEY = toStringMap(VALID_VIEWS);
const SETTINGS_SECTION_BY_KEY = toStringMap(VALID_SETTINGS_SECTIONS);
const LIST_TASK_ACTION_BY_KEY = toStringMap(VALID_LIST_TASK_ACTIONS);

export function sanitizePriority(value: string | null | undefined): PriorityLevel | undefined {
  if (!value) return undefined;
  return PRIORITY_BY_KEY.get(value.trim().toLowerCase());
}

export function sanitizeViewKind(value: string | null | undefined): DeepLinkViewKind | undefined {
  if (!value) return undefined;
  const lower = value.trim().toLowerCase();
  if (lower === 'analytics') return 'insights';
  if (lower === 'wishlists') return 'wishlist';
  return VIEW_BY_KEY.get(lower);
}

export function sanitizeSettingsSection(
  value: string | null | undefined,
): DeepLinkSettingsSection | undefined {
  if (!value) return undefined;
  return SETTINGS_SECTION_BY_KEY.get(value.trim().toLowerCase());
}

function appendUniqueTag(state: { seen: Set<string>; tags: string[]; rawPart: string }): void {
  const tag = state.rawPart.trim().slice(0, MAX_TAG_LENGTH);
  if (!tag || state.seen.has(tag)) return;
  state.seen.add(tag);
  state.tags.push(tag);
}

export function sanitizeTags(value: string | null | undefined): string[] | undefined {
  if (!value) return undefined;
  const state = { seen: new Set<string>(), tags: [] as string[] };
  for (const rawPart of value.split(',')) {
    appendUniqueTag({ seen: state.seen, tags: state.tags, rawPart });
    if (state.tags.length >= MAX_TAG_COUNT) break;
  }
  return state.tags.length > 0 ? state.tags : undefined;
}

function isValidTokenValue(trimmed: string): boolean {
  if (!trimmed || trimmed.length > MAX_TOKEN_LENGTH) return false;
  return !/\s/.test(trimmed);
}

export function sanitizeToken(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  return isValidTokenValue(trimmed) ? trimmed : undefined;
}

const TIMER_ACTION_MAP: Readonly<Record<string, DeepLinkAction>> = {
  start: 'startTimer',
  starttimer: 'startTimer',
  stop: 'stopTimer',
  stoptimer: 'stopTimer',
  toggle: 'toggleTimer',
  toggletimer: 'toggleTimer',
};

const VALID_SELECTABLE_WIDGET_NAMES = new Set<SelectableWidgetName>([
  'CurrentListWidget',
  'PinnedListWidget',
  'ListProgressWidget',
]);

const SELECTABLE_WIDGET_BY_KEY = toStringMap(VALID_SELECTABLE_WIDGET_NAMES);

export function sanitizeWidgetName(
  value: string | null | undefined,
): SelectableWidgetName | undefined {
  if (!value) return undefined;
  return SELECTABLE_WIDGET_BY_KEY.get(value.trim());
}

export function sanitizeAction(
  value: string | null | undefined,
  context: 'timer' | 'lists' | 'default',
): DeepLinkAction | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (context === 'timer') return TIMER_ACTION_MAP[trimmed.toLowerCase()] ?? null;
  if (context === 'lists') return trimmed === 'newList' ? 'newList' : null;
  return LIST_TASK_ACTION_BY_KEY.get(trimmed) ?? null;
}
