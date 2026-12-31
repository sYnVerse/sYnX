import type { PriorityLevel } from './index';
import type { SelectableWidgetName } from './widget-snapshot';
import {
  isValidDeepLinkDate,
  MAX_QUERY_LENGTH,
  MAX_TAG_COUNT,
  MAX_TAG_LENGTH,
  MAX_TEXT_LENGTH,
  VALID_PRIORITIES,
  VALID_SETTINGS_SECTIONS,
  VALID_VIEWS,
} from './deep-link-sanitize';

export { parseDeepLinkUrl } from './deep-link-parse';
export {
  isValidDeepLinkDate,
  MAX_QUERY_LENGTH,
  MAX_TEXT_LENGTH,
  RESERVED_PATHS,
  sanitizeAction,
  sanitizePriority,
  sanitizeSettingsSection,
  sanitizeTags,
  sanitizeToken,
  sanitizeViewKind,
  sanitizeWidgetName,
  TOP_LEVEL_SETTINGS_SECTION_ALIASES,
} from './deep-link-sanitize';

export type DeepLinkScheme = 'synx' | 'https';

export const DEEP_LINK_WEB_ORIGIN = 'https://synx.christran.io';

export type DeepLinkTab = 'tasks' | 'lists' | 'calendar' | 'settings';

export type DeepLinkViewKind =
  | 'today'
  | 'upcoming'
  | 'overdue'
  | 'unscheduled'
  | 'completed'
  | 'priority'
  | 'insights'
  | 'inbox'
  | 'focus'
  | 'wishlist';

export type DeepLinkSettingsSection =
  | 'account'
  | 'appearance'
  | 'themes'
  | 'tasks'
  | 'notifications'
  | 'integrations'
  | 'calendar'
  | 'widgets'
  | 'about'
  | 'changelog'
  | 'privacy'
  | 'terms'
  | 'support'
  | 'sync'
  | 'backup';

export type DeepLinkAction =
  | 'newTask'
  | 'pickPinnedList'
  | 'pickWidgetList'
  | 'openCalendar'
  | 'completeTask'
  | 'toggleTimer'
  | 'reschedule'
  | 'editTask'
  | 'deleteTask'
  | 'newList'
  | 'startTimer'
  | 'stopTimer';

export type DeepLinkFeature = 'search' | 'plan' | 'voice' | 'timer' | 'notifications' | 'reminders';

export interface DeepLinkQuickAddPrefill {
  text?: string;
  listId?: string;
  due?: string;
  priority?: PriorityLevel;
  tags?: string[];
}

export interface ParsedDeepLink {
  listId: string | null;
  /** Optional task ID to open inside the list (e.g. `synx://list/<listId>?task=<taskId>`). */
  taskId?: string | null;
  action: DeepLinkAction | null;
  tab?: DeepLinkTab;
  view?: DeepLinkViewKind;
  date?: string;
  query?: string;
  archived?: boolean;
  settingsSection?: DeepLinkSettingsSection;
  quickAdd?: DeepLinkQuickAddPrefill;
  feature?: DeepLinkFeature;
  inviteToken?: string;
  inviteKind?: 'invite' | 'join';
  /** Target widget slot for `pickWidgetList` deep links. */
  widgetName?: SelectableWidgetName;
}

/** Legacy alias opened by older Pinned List widgets; targets `PinnedListWidget`. */
export const PICK_PINNED_LIST_URL = 'synx://pick-pinned-list';

/** Base URL for selecting which list a home-screen widget displays. */
export const PICK_WIDGET_LIST_URL = 'synx://pick-widget-list';

/** Builds a deep link that opens the in-app list picker for a specific widget slot. */
export function buildPickWidgetListDeepLink(widgetName: SelectableWidgetName): string {
  return `${PICK_WIDGET_LIST_URL}?widget=${encodeURIComponent(widgetName)}`;
}

/** Opened by the Today's Agenda widget header to jump to the Calendar / Today tab. */
export const OPEN_CALENDAR_URL = 'synx://calendar';

const VALID_ALL_ACTIONS = new Set<DeepLinkAction>([
  'newTask',
  'pickPinnedList',
  'pickWidgetList',
  'openCalendar',
  'completeTask',
  'toggleTimer',
  'reschedule',
  'editTask',
  'deleteTask',
  'newList',
  'startTimer',
  'stopTimer',
]);

/**
 * Opens the app to check off a task, showing the Yes / No / Cancel subtask
 * question when it still has open subtasks.
 */
export function buildCompleteTaskDeepLink(listId: string, taskId: string): string {
  return `synx://list/${encodeURIComponent(listId)}?task=${encodeURIComponent(taskId)}&action=completeTask`;
}

function appendParams(url: string, params: URLSearchParams): string {
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

function formatBaseUrl(path: string, scheme: DeepLinkScheme = 'synx'): string {
  const cleanPath = path.replace(/^\/+/, '');
  if (scheme === 'https') {
    return cleanPath ? `${DEEP_LINK_WEB_ORIGIN}/${cleanPath}` : `${DEEP_LINK_WEB_ORIGIN}/`;
  }
  return `synx://${cleanPath}`;
}

export function buildListDeepLink(
  listId: string,
  options?: {
    taskId?: string | null;
    action?: DeepLinkAction | null;
    view?: DeepLinkViewKind | null;
    date?: string | null;
    query?: string | null;
    scheme?: DeepLinkScheme;
  },
): string {
  const base = formatBaseUrl(`list/${encodeURIComponent(listId)}`, options?.scheme ?? 'synx');
  const params = new URLSearchParams();
  if (options?.view && VALID_VIEWS.has(options.view)) params.set('view', options.view);
  if (options?.taskId?.trim()) params.set('task', options.taskId.trim());
  if (options?.date && isValidDeepLinkDate(options.date)) params.set('date', options.date.trim());
  if (options?.query?.trim()) params.set('q', options.query.trim().slice(0, MAX_QUERY_LENGTH));
  if (options?.action && VALID_ALL_ACTIONS.has(options.action))
    params.set('action', options.action);
  return appendParams(base, params);
}

export function buildTaskDeepLink(
  taskId: string,
  options?: {
    listId?: string | null;
    action?: DeepLinkAction | null;
    scheme?: DeepLinkScheme;
  },
): string {
  const base = formatBaseUrl(`task/${encodeURIComponent(taskId)}`, options?.scheme ?? 'synx');
  const params = new URLSearchParams();
  if (options?.listId?.trim()) params.set('listId', options.listId.trim());
  if (options?.action && VALID_ALL_ACTIONS.has(options.action))
    params.set('action', options.action);
  return appendParams(base, params);
}

export function buildViewDeepLink(
  view: DeepLinkViewKind,
  options?: { scheme?: DeepLinkScheme },
): string {
  const path = view === 'insights' ? 'view/insights' : `view/${encodeURIComponent(view)}`;
  return formatBaseUrl(path, options?.scheme ?? 'synx');
}

export function buildTabDeepLink(
  tab: DeepLinkTab,
  options?: {
    archived?: boolean;
    action?: 'newList';
    date?: string | null;
    section?: DeepLinkSettingsSection | null;
    scheme?: DeepLinkScheme;
  },
): string {
  const scheme = options?.scheme ?? 'synx';
  if (tab === 'settings' && options?.section && VALID_SETTINGS_SECTIONS.has(options.section)) {
    return formatBaseUrl(`settings/${encodeURIComponent(options.section)}`, scheme);
  }
  const params = new URLSearchParams();
  if (tab === 'lists') {
    if (options?.archived) params.set('archived', 'true');
    if (options?.action === 'newList') params.set('action', 'newList');
  } else if (tab === 'calendar' && options?.date && isValidDeepLinkDate(options.date)) {
    params.set('date', options.date.trim());
  }
  return appendParams(formatBaseUrl(tab, scheme), params);
}

export function buildQuickAddDeepLink(
  prefill?: DeepLinkQuickAddPrefill,
  options?: { scheme?: DeepLinkScheme },
): string {
  const params = new URLSearchParams();
  if (prefill?.text?.trim()) params.set('text', prefill.text.trim().slice(0, MAX_TEXT_LENGTH));
  if (prefill?.listId?.trim()) params.set('listId', prefill.listId.trim());
  if (prefill?.due && isValidDeepLinkDate(prefill.due)) params.set('due', prefill.due.trim());
  if (prefill?.priority && VALID_PRIORITIES.has(prefill.priority)) {
    params.set('priority', prefill.priority);
  }
  if (prefill?.tags?.length) {
    const clean = prefill.tags
      .map((t) => t.trim().slice(0, MAX_TAG_LENGTH))
      .filter(Boolean)
      .slice(0, MAX_TAG_COUNT);
    if (clean.length > 0) params.set('tags', clean.join(','));
  }
  return appendParams(formatBaseUrl('quick-add', options?.scheme ?? 'synx'), params);
}

export function buildSearchDeepLink(
  query?: string | null,
  options?: { scheme?: DeepLinkScheme },
): string {
  const params = new URLSearchParams();
  if (query?.trim()) params.set('q', query.trim().slice(0, MAX_QUERY_LENGTH));
  return appendParams(formatBaseUrl('search', options?.scheme ?? 'synx'), params);
}

export function buildTimerDeepLink(options?: {
  taskId?: string | null;
  action?: 'start' | 'stop' | 'toggle';
  scheme?: DeepLinkScheme;
}): string {
  const params = new URLSearchParams();
  if (options?.taskId?.trim()) params.set('task', options.taskId.trim());
  if (options?.action) params.set('action', options.action);
  return appendParams(formatBaseUrl('timer', options?.scheme ?? 'synx'), params);
}

export function buildInviteDeepLink(
  token: string,
  options?: { kind?: 'invite' | 'join'; scheme?: DeepLinkScheme },
): string {
  const kind = options?.kind ?? 'invite';
  return formatBaseUrl(`${kind}/${encodeURIComponent(token.trim())}`, options?.scheme ?? 'synx');
}
