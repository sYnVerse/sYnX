import type {
  DeepLinkAction,
  DeepLinkFeature,
  DeepLinkQuickAddPrefill,
  DeepLinkViewKind,
  ParsedDeepLink,
} from './deep-link';
import {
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

interface DeepLinkParseContext {
  parsed: URL;
  isCustomScheme: boolean;
  host: string;
  rawSegments: string[];
  primary: string;
  secondary: string | undefined;
  params: URLSearchParams;
  idParam: string | null;
  actionRaw: string | null;
  viewParam: DeepLinkViewKind | undefined;
}

const DIRECT_VIEW_MAP: Readonly<Record<string, DeepLinkViewKind>> = {
  insights: 'insights',
  analytics: 'insights',
  inbox: 'inbox',
  focus: 'focus',
  wishlist: 'wishlist',
  wishlists: 'wishlist',
  upcoming: 'upcoming',
  overdue: 'overdue',
  unscheduled: 'unscheduled',
  completed: 'completed',
  priority: 'priority',
};

const DIRECT_FEATURE_MAP: Readonly<Record<string, DeepLinkFeature>> = {
  plan: 'plan',
  'plan-day': 'plan',
  voice: 'voice',
  'voice-add': 'voice',
  notifications: 'notifications',
  reminders: 'reminders',
};

const FALLBACK_ACTION_ENTRIES: ReadonlyArray<readonly [string, DeepLinkAction]> = [
  ['action=newTask', 'newTask'],
  ['quick-add', 'newTask'],
  ['action=completeTask', 'completeTask'],
  ['action=toggleTimer', 'toggleTimer'],
  ['action=reschedule', 'reschedule'],
  ['action=editTask', 'editTask'],
  ['action=deleteTask', 'deleteTask'],
];

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function hasQuickAddPrefillContent(prefill: DeepLinkQuickAddPrefill): boolean {
  return (
    prefill.text !== undefined ||
    prefill.due !== undefined ||
    prefill.priority !== undefined ||
    prefill.tags !== undefined
  );
}

function buildQuickAddPrefill(
  params: URLSearchParams,
  listId: string | null,
): DeepLinkQuickAddPrefill | undefined {
  const prefill: DeepLinkQuickAddPrefill = {};
  const textParam = params.get('text')?.trim();
  if (textParam) prefill.text = textParam.slice(0, MAX_TEXT_LENGTH);
  if (listId) prefill.listId = listId;
  const dueParam = params.get('due');
  if (isValidDeepLinkDate(dueParam)) prefill.due = dueParam.trim();
  const priorityParam = sanitizePriority(params.get('priority'));
  if (priorityParam) prefill.priority = priorityParam;
  const tagsParam = sanitizeTags(params.get('tags'));
  if (tagsParam) prefill.tags = tagsParam;

  return hasQuickAddPrefillContent(prefill) ? prefill : undefined;
}

function isCustomSchemeListHost(ctx: DeepLinkParseContext): boolean {
  if (!ctx.isCustomScheme || !ctx.host) return false;
  if (RESERVED_PATHS.has(ctx.host) || ctx.host === 'localhost') return false;
  return !ctx.host.includes('.');
}

function applyListShorthand(ctx: DeepLinkParseContext, result: ParsedDeepLink): void {
  if (ctx.idParam) {
    result.listId = ctx.idParam;
  } else if (isCustomSchemeListHost(ctx)) {
    result.listId = ctx.parsed.host;
  } else if (ctx.rawSegments.length > 0 && !RESERVED_PATHS.has(ctx.primary)) {
    result.listId = ctx.rawSegments[0];
  }
  result.action = sanitizeAction(ctx.actionRaw, 'default');
  const qParam = ctx.params.get('q')?.trim();
  if (qParam) result.query = qParam.slice(0, MAX_QUERY_LENGTH);
}

function applyCalendarRoute(result: ParsedDeepLink): void {
  result.action = 'openCalendar';
  if (result.date) result.tab = 'calendar';
}

function applyTasksTabRoute(ctx: DeepLinkParseContext, result: ParsedDeepLink): void {
  result.tab = 'tasks';
  if (ctx.idParam) result.listId = ctx.idParam;
  result.action = sanitizeAction(ctx.actionRaw, 'default');
}

function applyListsRoute(ctx: DeepLinkParseContext, result: ParsedDeepLink): void {
  result.tab = 'lists';
  const archivedParam = ctx.params.get('archived')?.trim().toLowerCase();
  if (archivedParam === 'true' || archivedParam === '1') result.archived = true;
  result.action = sanitizeAction(ctx.actionRaw, 'lists');
}

function applySettingsRoute(ctx: DeepLinkParseContext, result: ParsedDeepLink): void {
  result.tab = 'settings';
  const sec =
    sanitizeSettingsSection(ctx.secondary) ?? sanitizeSettingsSection(ctx.params.get('section'));
  if (sec) result.settingsSection = sec;
}

type RouteHandler = (ctx: DeepLinkParseContext, result: ParsedDeepLink) => void;

const PRIMARY_ROUTE_HANDLERS: ReadonlyMap<string, RouteHandler> = new Map<string, RouteHandler>([
  ['calendar', (_ctx, result) => applyCalendarRoute(result)],
  ['today', (_ctx, result) => applyCalendarRoute(result)],
  ['tasks', (ctx, result) => applyTasksTabRoute(ctx, result)],
  ['lists', (ctx, result) => applyListsRoute(ctx, result)],
  ['settings', (ctx, result) => applySettingsRoute(ctx, result)],
  ['view', (ctx, result) => applyViewParamRoute(ctx, result)],
  ['views', (ctx, result) => applyViewParamRoute(ctx, result)],
  ['quick-add', (ctx, result) => applyQuickAddRoute(ctx, result)],
  ['add', (ctx, result) => applyQuickAddRoute(ctx, result)],
  ['search', (ctx, result) => applySearchRoute(ctx, result)],
  ['task', (ctx, result) => applyTaskRoute(ctx, result)],
  ['list', (ctx, result) => applyListRoute(ctx, result)],
  ['timer', (ctx, result) => applyTimerRoute(ctx, result)],
  ['invite', (ctx, result) => applyInviteRoute(ctx, result, 'invite')],
  ['join', (ctx, result) => applyInviteRoute(ctx, result, 'join')],
]);

function applyQuickAddRoute(ctx: DeepLinkParseContext, result: ParsedDeepLink): void {
  result.action = 'newTask';
  result.listId = ctx.idParam ?? (ctx.secondary ? decodeURIComponent(ctx.secondary) : null);
  const prefill = buildQuickAddPrefill(ctx.params, result.listId);
  if (prefill) result.quickAdd = prefill;
}

function applySearchRoute(ctx: DeepLinkParseContext, result: ParsedDeepLink): void {
  result.feature = 'search';
  const qParam = ctx.params.get('q')?.trim();
  if (qParam) result.query = qParam.slice(0, MAX_QUERY_LENGTH);
}

function applyTaskRoute(ctx: DeepLinkParseContext, result: ParsedDeepLink): void {
  if (ctx.secondary) {
    const decoded = safeDecodeURIComponent(ctx.secondary).trim();
    if (decoded) result.taskId = decoded;
  }
  if (ctx.idParam) result.listId = ctx.idParam;
  result.action = sanitizeAction(ctx.actionRaw, 'default');
}

function applyInviteRoute(
  ctx: DeepLinkParseContext,
  result: ParsedDeepLink,
  kind: 'invite' | 'join',
): void {
  const token = sanitizeToken(ctx.secondary ?? ctx.params.get('token'));
  if (!token) return;
  result.inviteToken = token;
  result.inviteKind = kind;
}

function applyViewParamRoute(ctx: DeepLinkParseContext, result: ParsedDeepLink): void {
  const targetView = sanitizeViewKind(ctx.secondary) ?? ctx.viewParam;
  if (targetView) result.view = targetView;
}

function applyListRoute(ctx: DeepLinkParseContext, result: ParsedDeepLink): void {
  result.listId = ctx.idParam ?? ctx.secondary ?? null;
  result.action = sanitizeAction(ctx.actionRaw, 'default');
}

function applyTimerRoute(ctx: DeepLinkParseContext, result: ParsedDeepLink): void {
  result.feature = 'timer';
  if (ctx.idParam) result.listId = ctx.idParam;
  result.action = sanitizeAction(ctx.actionRaw, 'timer');
}

function applyPrimaryRoute(ctx: DeepLinkParseContext, result: ParsedDeepLink): void {
  const handler = PRIMARY_ROUTE_HANDLERS.get(ctx.primary);
  if (handler) {
    handler(ctx, result);
    return;
  }
  const aliasSection = sanitizeSettingsSection(ctx.primary);
  if (aliasSection && TOP_LEVEL_SETTINGS_SECTION_ALIASES.has(aliasSection)) {
    result.tab = 'settings';
    result.settingsSection = aliasSection;
    return;
  }
  if (ctx.primary in DIRECT_VIEW_MAP) {
    result.view = DIRECT_VIEW_MAP[ctx.primary];
    return;
  }
  if (ctx.primary in DIRECT_FEATURE_MAP) {
    result.feature = DIRECT_FEATURE_MAP[ctx.primary];
    return;
  }
  applyListShorthand(ctx, result);
}

function extractFallbackListId(trimmed: string): string | null {
  const uuidMatch = trimmed.match(
    /([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/,
  );
  if (uuidMatch?.[1]) return uuidMatch[1];
  const matchPath = trimmed.match(/\/list\/([a-zA-Z0-9_-]+)/);
  return matchPath?.[1] ?? null;
}

function extractFallbackAction(trimmed: string): DeepLinkAction | null {
  const entry = FALLBACK_ACTION_ENTRIES.find(([needle]) => trimmed.includes(needle));
  return entry ? entry[1] : null;
}

function parseMalformedPickWidgetList(trimmed: string): ParsedDeepLink {
  const widgetMatch = trimmed.match(/[?&]widget=([^&#]+)/);
  const rawWidget = widgetMatch?.[1] ? safeDecodeURIComponent(widgetMatch[1]) : null;
  return {
    listId: null,
    action: 'pickWidgetList',
    widgetName: sanitizeWidgetName(rawWidget) ?? 'CurrentListWidget',
  };
}

function parseMalformedDeepLink(trimmed: string): ParsedDeepLink {
  if (/^synx:\/\/pick-pinned-list(?:[/?#]|$)/i.test(trimmed)) {
    return { listId: null, action: 'pickPinnedList' };
  }
  if (/^synx:\/\/pick-widget-list(?:[/?#]|$)/i.test(trimmed)) {
    return parseMalformedPickWidgetList(trimmed);
  }
  if (/^synx:\/\/(?:calendar|today)(?:[/?#]|$)/i.test(trimmed)) {
    return { listId: null, action: 'openCalendar' };
  }

  const result: ParsedDeepLink = {
    listId: extractFallbackListId(trimmed),
    action: extractFallbackAction(trimmed),
  };
  const taskMatch = trimmed.match(/[?&]task=([^&#]+)/);
  const decodedTask = taskMatch?.[1] ? safeDecodeURIComponent(taskMatch[1]).trim() : '';
  if (decodedTask) result.taskId = decodedTask;
  return result;
}

function parseRouteSegments(pathname: string): string[] {
  const clean = pathname.replace(/^\/+|\/+$/g, '');
  return clean ? clean.split('/').filter(Boolean) : [];
}

function readListIdParam(params: URLSearchParams): string | null {
  return params.get('id')?.trim() || params.get('listId')?.trim() || null;
}

function buildDeepLinkContext(parsed: URL): DeepLinkParseContext {
  const isCustomScheme = parsed.protocol.toLowerCase() === 'synx:';
  const host = parsed.host.toLowerCase();
  const rawSegments = parseRouteSegments(parsed.pathname);
  const routeSegments = isCustomScheme && host ? [host, ...rawSegments] : rawSegments;
  const params = parsed.searchParams;
  return {
    parsed,
    isCustomScheme,
    host,
    rawSegments,
    primary: routeSegments[0]?.toLowerCase() ?? '',
    secondary: routeSegments[1],
    params,
    idParam: readListIdParam(params),
    actionRaw: params.get('action'),
    viewParam: sanitizeViewKind(params.get('view')),
  };
}

function shouldIgnoreDeepLink(trimmed: string): boolean {
  return trimmed.includes('/mobile/callback') || trimmed.includes('/callback');
}

function seedDeepLinkResult(ctx: DeepLinkParseContext): ParsedDeepLink {
  const result: ParsedDeepLink = { listId: null, action: null };
  const taskParam = ctx.params.get('task')?.trim() || null;
  if (taskParam) result.taskId = taskParam;
  if (ctx.viewParam) result.view = ctx.viewParam;
  const dateParam = ctx.params.get('date');
  if (isValidDeepLinkDate(dateParam)) result.date = dateParam.trim();
  return result;
}

/**
 * Parses deep links from custom scheme (`synx://...`) and web URLs (`https://synx.christran.io/...`).
 */
export function parseDeepLinkUrl(rawUrl: string | null | undefined): ParsedDeepLink {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { listId: null, action: null };
  }
  const trimmed = rawUrl.trim();
  if (shouldIgnoreDeepLink(trimmed)) {
    return { listId: null, action: null };
  }

  try {
    const ctx = buildDeepLinkContext(new URL(trimmed));
    if (ctx.primary === 'pick-pinned-list') {
      return { listId: null, action: 'pickPinnedList' };
    }
    if (ctx.primary === 'pick-widget-list') {
      return {
        listId: null,
        action: 'pickWidgetList',
        widgetName: sanitizeWidgetName(ctx.params.get('widget')) ?? 'CurrentListWidget',
      };
    }
    const result = seedDeepLinkResult(ctx);
    applyPrimaryRoute(ctx, result);
    return result;
  } catch {
    return parseMalformedDeepLink(trimmed);
  }
}
