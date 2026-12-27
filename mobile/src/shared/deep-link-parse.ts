import type {
  DeepLinkAction,
  DeepLinkFeature,
  DeepLinkQuickAddPrefill,
  DeepLinkSettingsSection,
  DeepLinkViewKind,
  ParsedDeepLink,
} from "./deep-link";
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
  TOP_LEVEL_SETTINGS_SECTION_ALIASES,
} from "./deep-link";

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
  insights: "insights",
  analytics: "insights",
  inbox: "inbox",
  focus: "focus",
  wishlist: "wishlist",
  wishlists: "wishlist",
  upcoming: "upcoming",
  overdue: "overdue",
  unscheduled: "unscheduled",
  completed: "completed",
  priority: "priority",
};

const DIRECT_FEATURE_MAP: Readonly<Record<string, DeepLinkFeature>> = {
  plan: "plan",
  "plan-day": "plan",
  voice: "voice",
  "voice-add": "voice",
  notifications: "notifications",
  reminders: "reminders",
};

const FALLBACK_ACTION_ENTRIES: ReadonlyArray<readonly [string, DeepLinkAction]> = [
  ["action=newTask", "newTask"],
  ["quick-add", "newTask"],
  ["action=completeTask", "completeTask"],
  ["action=toggleTimer", "toggleTimer"],
  ["action=reschedule", "reschedule"],
  ["action=editTask", "editTask"],
  ["action=deleteTask", "deleteTask"],
];

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function buildQuickAddPrefill(
  params: URLSearchParams,
  listId: string | null
): DeepLinkQuickAddPrefill | undefined {
  const prefill: DeepLinkQuickAddPrefill = {};
  const textParam = params.get("text")?.trim();
  if (textParam) prefill.text = textParam.slice(0, MAX_TEXT_LENGTH);
  if (listId) prefill.listId = listId;
  const dueParam = params.get("due");
  if (isValidDeepLinkDate(dueParam)) prefill.due = dueParam.trim();
  const priorityParam = sanitizePriority(params.get("priority"));
  if (priorityParam) prefill.priority = priorityParam;
  const tagsParam = sanitizeTags(params.get("tags"));
  if (tagsParam) prefill.tags = tagsParam;

  const hasContent =
    prefill.text !== undefined ||
    prefill.due !== undefined ||
    prefill.priority !== undefined ||
    prefill.tags !== undefined;
  return hasContent ? prefill : undefined;
}

function applyListShorthand(ctx: DeepLinkParseContext, result: ParsedDeepLink): void {
  if (ctx.idParam) {
    result.listId = ctx.idParam;
  } else if (
    ctx.isCustomScheme &&
    ctx.host &&
    !RESERVED_PATHS.has(ctx.host) &&
    ctx.host !== "localhost" &&
    !ctx.host.includes(".")
  ) {
    result.listId = ctx.parsed.host;
  } else if (ctx.rawSegments.length > 0 && !RESERVED_PATHS.has(ctx.primary)) {
    result.listId = ctx.rawSegments[0];
  }
  result.action = sanitizeAction(ctx.actionRaw, "default");
  const qParam = ctx.params.get("q")?.trim();
  if (qParam) result.query = qParam.slice(0, MAX_QUERY_LENGTH);
}

function applyPrimaryRoute(ctx: DeepLinkParseContext, result: ParsedDeepLink): void {
  const { primary, secondary, params, idParam, actionRaw } = ctx;

  if (primary === "calendar" || primary === "today") {
    result.action = "openCalendar";
    if (result.date) result.tab = "calendar";
    return;
  }
  if (primary === "tasks") {
    result.tab = "tasks";
    if (idParam) result.listId = idParam;
    result.action = sanitizeAction(actionRaw, "default");
    return;
  }
  if (primary === "lists") {
    result.tab = "lists";
    const archivedParam = params.get("archived")?.trim().toLowerCase();
    if (archivedParam === "true" || archivedParam === "1") result.archived = true;
    result.action = sanitizeAction(actionRaw, "lists");
    return;
  }
  if (primary === "settings") {
    result.tab = "settings";
    const sec =
      sanitizeSettingsSection(secondary) ?? sanitizeSettingsSection(params.get("section"));
    if (sec) result.settingsSection = sec;
    return;
  }
  if (TOP_LEVEL_SETTINGS_SECTION_ALIASES.has(primary as DeepLinkSettingsSection)) {
    result.tab = "settings";
    result.settingsSection = primary as DeepLinkSettingsSection;
    return;
  }
  if (primary === "view" || primary === "views") {
    const targetView = sanitizeViewKind(secondary) ?? ctx.viewParam;
    if (targetView) result.view = targetView;
    return;
  }
  if (primary in DIRECT_VIEW_MAP) {
    result.view = DIRECT_VIEW_MAP[primary];
    return;
  }
  if (primary === "quick-add" || primary === "add") {
    result.action = "newTask";
    result.listId = idParam ?? (secondary ? decodeURIComponent(secondary) : null);
    const prefill = buildQuickAddPrefill(params, result.listId);
    if (prefill) result.quickAdd = prefill;
    return;
  }
  if (primary === "search") {
    result.feature = "search";
    const qParam = params.get("q")?.trim();
    if (qParam) result.query = qParam.slice(0, MAX_QUERY_LENGTH);
    return;
  }
  if (primary === "task") {
    if (secondary) {
      result.taskId = safeDecodeURIComponent(secondary).trim() || result.taskId;
    }
    if (idParam) result.listId = idParam;
    result.action = sanitizeAction(actionRaw, "default");
    return;
  }
  if (primary === "list") {
    result.listId = idParam ?? secondary ?? null;
    result.action = sanitizeAction(actionRaw, "default");
    return;
  }
  if (primary === "timer") {
    result.feature = "timer";
    if (idParam) result.listId = idParam;
    result.action = sanitizeAction(actionRaw, "timer");
    return;
  }
  if (primary in DIRECT_FEATURE_MAP) {
    result.feature = DIRECT_FEATURE_MAP[primary];
    return;
  }
  if (primary === "invite" || primary === "join") {
    const token = sanitizeToken(secondary ?? params.get("token"));
    if (token) {
      result.inviteToken = token;
      result.inviteKind = primary;
    }
    return;
  }
  applyListShorthand(ctx, result);
}

function parseMalformedDeepLink(trimmed: string): ParsedDeepLink {
  if (/^synx:\/\/pick-pinned-list(?:[/?#]|$)/i.test(trimmed)) {
    return { listId: null, action: "pickPinnedList" };
  }
  if (/^synx:\/\/(?:calendar|today)(?:[/?#]|$)/i.test(trimmed)) {
    return { listId: null, action: "openCalendar" };
  }

  let listId: string | null = null;
  const uuidMatch = trimmed.match(
    /([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/
  );
  if (uuidMatch?.[1]) {
    listId = uuidMatch[1];
  } else {
    const matchPath = trimmed.match(/\/list\/([a-zA-Z0-9_-]+)/);
    if (matchPath?.[1]) listId = matchPath[1];
  }

  const result: ParsedDeepLink = { listId, action: null };
  const taskMatch = trimmed.match(/[?&]task=([^&#]+)/);
  if (taskMatch?.[1]) {
    const decoded = safeDecodeURIComponent(taskMatch[1]).trim();
    if (decoded) result.taskId = decoded;
  }
  for (const [needle, fallbackAction] of FALLBACK_ACTION_ENTRIES) {
    if (trimmed.includes(needle)) {
      result.action = fallbackAction;
      break;
    }
  }
  return result;
}

/**
 * Parses deep links from custom scheme (`synx://...`) and web URLs (`https://synx.christran.io/...`).
 */
export function parseDeepLinkUrl(rawUrl: string | null | undefined): ParsedDeepLink {
  if (!rawUrl || typeof rawUrl !== "string") {
    return { listId: null, action: null };
  }
  const trimmed = rawUrl.trim();
  if (trimmed.includes("/mobile/callback") || trimmed.includes("/callback")) {
    return { listId: null, action: null };
  }

  try {
    const parsed = new URL(trimmed);
    const isCustomScheme = parsed.protocol.toLowerCase() === "synx:";
    const host = parsed.host.toLowerCase();
    const pathname = parsed.pathname.replace(/^\/+|\/+$/g, "");
    const rawSegments = pathname ? pathname.split("/").filter(Boolean) : [];
    const routeSegments = isCustomScheme && host ? [host, ...rawSegments] : rawSegments;
    const primary = routeSegments[0]?.toLowerCase() ?? "";
    if (primary === "pick-pinned-list") {
      return { listId: null, action: "pickPinnedList" };
    }

    const params = parsed.searchParams;
    const viewParam = sanitizeViewKind(params.get("view"));
    const result: ParsedDeepLink = { listId: null, action: null };

    const taskParam = params.get("task")?.trim() || null;
    if (taskParam) result.taskId = taskParam;
    if (viewParam) result.view = viewParam;
    const dateParam = params.get("date");
    if (isValidDeepLinkDate(dateParam)) result.date = dateParam.trim();

    applyPrimaryRoute(
      {
        parsed,
        isCustomScheme,
        host,
        rawSegments,
        primary,
        secondary: routeSegments[1],
        params,
        idParam: params.get("id")?.trim() || params.get("listId")?.trim() || null,
        actionRaw: params.get("action"),
        viewParam,
      },
      result
    );
    return result;
  } catch {
    return parseMalformedDeepLink(trimmed);
  }
}
