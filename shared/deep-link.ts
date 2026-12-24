import type { PriorityLevel } from "./index";

export type DeepLinkScheme = "synx" | "https";

export const DEEP_LINK_WEB_ORIGIN = "https://synx.christran.io";

export type DeepLinkTab = "tasks" | "lists" | "calendar" | "settings";

export type DeepLinkViewKind =
  | "today"
  | "upcoming"
  | "overdue"
  | "unscheduled"
  | "completed"
  | "priority"
  | "insights"
  | "inbox"
  | "focus"
  | "wishlist";

export type DeepLinkSettingsSection =
  | "account"
  | "appearance"
  | "themes"
  | "tasks"
  | "notifications"
  | "integrations"
  | "calendar"
  | "widgets"
  | "about"
  | "changelog"
  | "privacy"
  | "terms"
  | "support"
  | "sync"
  | "backup";

export type DeepLinkAction =
  | "newTask"
  | "pickPinnedList"
  | "openCalendar"
  | "completeTask"
  | "toggleTimer"
  | "reschedule"
  | "editTask"
  | "deleteTask"
  | "newList"
  | "startTimer"
  | "stopTimer";

export type DeepLinkFeature =
  | "search"
  | "plan"
  | "voice"
  | "timer"
  | "notifications"
  | "reminders";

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
  /**
   * - `newTask`: open the new task form.
   * - `pickPinnedList`: open the Lists tab to choose the Pinned List widget's list.
   * - `openCalendar`: open the Calendar / Today tab.
   * - `completeTask`: check off `taskId`, asking first about its open subtasks
   *   (used when a widget or reminder can't show that question itself).
   * - `toggleTimer` / `startTimer` / `stopTimer`: control a task's active timer.
   * - `reschedule`: open reschedule UI for `taskId`.
   * - `editTask`: open edit modal for `taskId`.
   * - `deleteTask`: request deleting `taskId`.
   * - `newList`: open the new list creation modal.
   */
  action: DeepLinkAction | null;
  /** Target top-level tab when specified directly. */
  tab?: DeepLinkTab;
  /** Smart view, Time Insights, Inbox, Focus, or Wishlist view. */
  view?: DeepLinkViewKind;
  /** Validated calendar date in `YYYY-MM-DD` format. */
  date?: string;
  /** Search query from `search?q=...`. */
  query?: string;
  /** Whether to show archived lists (`lists?archived=true`). */
  archived?: boolean;
  /** Target settings sub-section (`settings/<section>` or `settings?section=<section>`). */
  settingsSection?: DeepLinkSettingsSection;
  /** Prefill values for `quick-add` / `add`. */
  quickAdd?: DeepLinkQuickAddPrefill;
  /** Non-list feature routes (`search`, `plan`, `voice`, `timer`, `notifications`, `reminders`). */
  feature?: DeepLinkFeature;
  /** Future-proof invite/join token (`invite/<token>`, `join/<token>`). */
  inviteToken?: string;
  /** Indicates whether the token came from `invite/` or `join/`. */
  inviteKind?: "invite" | "join";
}

/** Opened by the Pinned List widget's switch button to choose which list it shows. */
export const PICK_PINNED_LIST_URL = "synx://pick-pinned-list";

/** Opened by the Today's Agenda widget header to jump to the Calendar / Today tab. */
export const OPEN_CALENDAR_URL = "synx://calendar";

const VALID_PRIORITIES = new Set<PriorityLevel>(["low", "medium", "high", "none"]);

const VALID_VIEWS = new Set<DeepLinkViewKind>([
  "today",
  "upcoming",
  "overdue",
  "unscheduled",
  "completed",
  "priority",
  "insights",
  "inbox",
  "focus",
  "wishlist",
]);

const VALID_SETTINGS_SECTIONS = new Set<DeepLinkSettingsSection>([
  "account",
  "appearance",
  "themes",
  "tasks",
  "notifications",
  "integrations",
  "calendar",
  "widgets",
  "about",
  "changelog",
  "privacy",
  "terms",
  "support",
  "sync",
  "backup",
]);

const TOP_LEVEL_SETTINGS_SECTION_ALIASES = new Set<DeepLinkSettingsSection>([
  "themes",
  "changelog",
  "about",
  "account",
  "integrations",
  "widgets",
  "appearance",
  "sync",
  "backup",
]);

const VALID_LIST_TASK_ACTIONS = new Set<DeepLinkAction>([
  "newTask",
  "completeTask",
  "toggleTimer",
  "reschedule",
  "editTask",
  "deleteTask",
]);

const VALID_ALL_ACTIONS = new Set<DeepLinkAction>([
  "newTask",
  "pickPinnedList",
  "openCalendar",
  "completeTask",
  "toggleTimer",
  "reschedule",
  "editTask",
  "deleteTask",
  "newList",
  "startTimer",
  "stopTimer",
]);

const MAX_QUERY_LENGTH = 200;
const MAX_TEXT_LENGTH = 500;
const MAX_TAG_COUNT = 10;
const MAX_TAG_LENGTH = 64;
const MAX_TOKEN_LENGTH = 256;

export const RESERVED_PATHS = new Set([
  "login",
  "logout",
  "mobile",
  "callback",
  "api",
  "mcp",
  "privacy",
  "terms",
  "support",
  "calendar",
  "today",
  "upcoming",
  "overdue",
  "unscheduled",
  "completed",
  "priority",
  "tasks",
  "task",
  "lists",
  "list",
  "settings",
  "view",
  "views",
  "insights",
  "analytics",
  "inbox",
  "focus",
  "wishlist",
  "wishlists",
  "quick-add",
  "add",
  "search",
  "timer",
  "plan",
  "plan-day",
  "voice",
  "voice-add",
  "notifications",
  "reminders",
  "themes",
  "changelog",
  "about",
  "account",
  "integrations",
  "widgets",
  "appearance",
  "sync",
  "backup",
  "invite",
  "join",
  "pick-pinned-list",
]);

/** Validates that a string is a real calendar date formatted as `YYYY-MM-DD`. */
export function isValidDeepLinkDate(value: string | null | undefined): value is string {
  if (!value || typeof value !== "string") return false;
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function sanitizePriority(value: string | null | undefined): PriorityLevel | undefined {
  if (!value) return undefined;
  const lower = value.trim().toLowerCase() as PriorityLevel;
  return VALID_PRIORITIES.has(lower) ? lower : undefined;
}

function sanitizeViewKind(value: string | null | undefined): DeepLinkViewKind | undefined {
  if (!value) return undefined;
  const lower = value.trim().toLowerCase();
  if (lower === "analytics") return "insights";
  if (lower === "wishlists") return "wishlist";
  return VALID_VIEWS.has(lower as DeepLinkViewKind)
    ? (lower as DeepLinkViewKind)
    : undefined;
}

function sanitizeSettingsSection(
  value: string | null | undefined
): DeepLinkSettingsSection | undefined {
  if (!value) return undefined;
  const lower = value.trim().toLowerCase() as DeepLinkSettingsSection;
  return VALID_SETTINGS_SECTIONS.has(lower) ? lower : undefined;
}

function sanitizeTags(value: string | null | undefined): string[] | undefined {
  if (!value) return undefined;
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const part of value.split(",")) {
    const tag = part.trim().slice(0, MAX_TAG_LENGTH);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
    if (tags.length >= MAX_TAG_COUNT) break;
  }
  return tags.length > 0 ? tags : undefined;
}

function sanitizeToken(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_TOKEN_LENGTH || /\s/.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

function sanitizeAction(
  value: string | null | undefined,
  context: "timer" | "lists" | "default"
): DeepLinkAction | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (context === "timer") {
    const lower = trimmed.toLowerCase();
    if (lower === "start" || lower === "starttimer") return "startTimer";
    if (lower === "stop" || lower === "stoptimer") return "stopTimer";
    if (lower === "toggle" || lower === "toggletimer") return "toggleTimer";
    return null;
  }
  if (context === "lists") {
    return trimmed === "newList" ? "newList" : null;
  }
  return VALID_LIST_TASK_ACTIONS.has(trimmed as DeepLinkAction)
    ? (trimmed as DeepLinkAction)
    : null;
}

/**
 * Opens the app to check off a task, showing the Yes / No / Cancel subtask
 * question when it still has open subtasks. Widgets build the same URL inline.
 */
export function buildCompleteTaskDeepLink(listId: string, taskId: string): string {
  return `synx://list/${encodeURIComponent(listId)}?task=${encodeURIComponent(taskId)}&action=completeTask`;
}

function appendParams(url: string, params: URLSearchParams): string {
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

function formatBaseUrl(path: string, scheme: DeepLinkScheme = "synx"): string {
  const cleanPath = path.replace(/^\/+/, "");
  if (scheme === "https") {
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
  }
): string {
  const scheme = options?.scheme ?? "synx";
  const base = formatBaseUrl(`list/${encodeURIComponent(listId)}`, scheme);
  const params = new URLSearchParams();
  if (options?.view && VALID_VIEWS.has(options.view)) {
    params.set("view", options.view);
  }
  if (options?.taskId?.trim()) {
    params.set("task", options.taskId.trim());
  }
  if (options?.date && isValidDeepLinkDate(options.date)) {
    params.set("date", options.date.trim());
  }
  if (options?.query?.trim()) {
    params.set("q", options.query.trim().slice(0, MAX_QUERY_LENGTH));
  }
  if (options?.action && VALID_ALL_ACTIONS.has(options.action)) {
    params.set("action", options.action);
  }
  return appendParams(base, params);
}

export function buildTaskDeepLink(
  taskId: string,
  options?: {
    listId?: string | null;
    action?: DeepLinkAction | null;
    scheme?: DeepLinkScheme;
  }
): string {
  const scheme = options?.scheme ?? "synx";
  const base = formatBaseUrl(`task/${encodeURIComponent(taskId)}`, scheme);
  const params = new URLSearchParams();
  if (options?.listId?.trim()) {
    params.set("listId", options.listId.trim());
  }
  if (options?.action && VALID_ALL_ACTIONS.has(options.action)) {
    params.set("action", options.action);
  }
  return appendParams(base, params);
}

export function buildViewDeepLink(
  view: DeepLinkViewKind,
  options?: { scheme?: DeepLinkScheme }
): string {
  const scheme = options?.scheme ?? "synx";
  if (view === "insights") {
    return formatBaseUrl("view/insights", scheme);
  }
  return formatBaseUrl(`view/${encodeURIComponent(view)}`, scheme);
}

export function buildTabDeepLink(
  tab: DeepLinkTab,
  options?: {
    archived?: boolean;
    action?: "newList";
    date?: string | null;
    section?: DeepLinkSettingsSection | null;
    scheme?: DeepLinkScheme;
  }
): string {
  const scheme = options?.scheme ?? "synx";
  const params = new URLSearchParams();

  if (tab === "settings" && options?.section && VALID_SETTINGS_SECTIONS.has(options.section)) {
    return formatBaseUrl(`settings/${encodeURIComponent(options.section)}`, scheme);
  }
  const base = formatBaseUrl(tab, scheme);
  if (tab === "lists") {
    if (options?.archived) params.set("archived", "true");
    if (options?.action === "newList") params.set("action", "newList");
  } else if (tab === "calendar" && options?.date && isValidDeepLinkDate(options.date)) {
    params.set("date", options.date.trim());
  }
  return appendParams(base, params);
}

export function buildQuickAddDeepLink(
  prefill?: DeepLinkQuickAddPrefill,
  options?: { scheme?: DeepLinkScheme }
): string {
  const scheme = options?.scheme ?? "synx";
  const base = formatBaseUrl("quick-add", scheme);
  const params = new URLSearchParams();
  if (prefill?.text?.trim()) {
    params.set("text", prefill.text.trim().slice(0, MAX_TEXT_LENGTH));
  }
  if (prefill?.listId?.trim()) {
    params.set("listId", prefill.listId.trim());
  }
  if (prefill?.due && isValidDeepLinkDate(prefill.due)) {
    params.set("due", prefill.due.trim());
  }
  if (prefill?.priority && VALID_PRIORITIES.has(prefill.priority)) {
    params.set("priority", prefill.priority);
  }
  if (prefill?.tags && prefill.tags.length > 0) {
    const clean = prefill.tags
      .map((t) => t.trim().slice(0, MAX_TAG_LENGTH))
      .filter(Boolean)
      .slice(0, MAX_TAG_COUNT);
    if (clean.length > 0) {
      params.set("tags", clean.join(","));
    }
  }
  return appendParams(base, params);
}

export function buildSearchDeepLink(
  query?: string | null,
  options?: { scheme?: DeepLinkScheme }
): string {
  const scheme = options?.scheme ?? "synx";
  const base = formatBaseUrl("search", scheme);
  const params = new URLSearchParams();
  if (query?.trim()) {
    params.set("q", query.trim().slice(0, MAX_QUERY_LENGTH));
  }
  return appendParams(base, params);
}

export function buildTimerDeepLink(options?: {
  taskId?: string | null;
  action?: "start" | "stop" | "toggle";
  scheme?: DeepLinkScheme;
}): string {
  const scheme = options?.scheme ?? "synx";
  const base = formatBaseUrl("timer", scheme);
  const params = new URLSearchParams();
  if (options?.taskId?.trim()) {
    params.set("task", options.taskId.trim());
  }
  if (options?.action) {
    params.set("action", options.action);
  }
  return appendParams(base, params);
}

export function buildInviteDeepLink(
  token: string,
  options?: { kind?: "invite" | "join"; scheme?: DeepLinkScheme }
): string {
  const scheme = options?.scheme ?? "synx";
  const kind = options?.kind ?? "invite";
  return formatBaseUrl(`${kind}/${encodeURIComponent(token.trim())}`, scheme);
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

  let listId: string | null = null;
  let taskId: string | null = null;
  let action: DeepLinkAction | null = null;
  let tab: DeepLinkTab | undefined;
  let view: DeepLinkViewKind | undefined;
  let date: string | undefined;
  let query: string | undefined;
  let archived: boolean | undefined;
  let settingsSection: DeepLinkSettingsSection | undefined;
  let quickAdd: DeepLinkQuickAddPrefill | undefined;
  let feature: DeepLinkFeature | undefined;
  let inviteToken: string | undefined;
  let inviteKind: "invite" | "join" | undefined;

  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    const isCustomScheme = protocol === "synx:";
    const host = parsed.host.toLowerCase();
    const pathname = parsed.pathname.replace(/^\/+|\/+$/g, "");
    const rawSegments = pathname ? pathname.split("/").filter(Boolean) : [];
    const params = parsed.searchParams;

    // Normalize route segments so `synx://view/today` and `https://host/view/today`
    // produce the exact same segment list: ["view", "today"].
    let routeSegments: string[];
    if (isCustomScheme) {
      routeSegments = host ? [host, ...rawSegments] : rawSegments;
    } else {
      routeSegments = rawSegments;
    }

    const primary = routeSegments[0]?.toLowerCase() ?? "";
    const secondary = routeSegments[1];

    // Query params shared across routes
    const taskParam = params.get("task")?.trim() || null;
    if (taskParam) taskId = taskParam;

    const viewParam = sanitizeViewKind(params.get("view"));
    if (viewParam) view = viewParam;

    const dateParam = params.get("date");
    if (isValidDeepLinkDate(dateParam)) {
      date = dateParam.trim();
    }

    const idParam = params.get("id")?.trim() || params.get("listId")?.trim() || null;

    const actionRaw = params.get("action");

    if (primary === "pick-pinned-list") {
      return { listId: null, action: "pickPinnedList" };
    }

    if (primary === "calendar" || primary === "today") {
      action = "openCalendar";
      if (date) {
        tab = "calendar";
      }
    } else if (primary === "tasks") {
      tab = "tasks";
      if (idParam) listId = idParam;
      action = sanitizeAction(actionRaw, "default");
    } else if (primary === "lists") {
      tab = "lists";
      const archivedParam = params.get("archived")?.trim().toLowerCase();
      if (archivedParam === "true" || archivedParam === "1") {
        archived = true;
      }
      action = sanitizeAction(actionRaw, "lists");
    } else if (primary === "settings") {
      tab = "settings";
      const sec =
        sanitizeSettingsSection(secondary) ??
        sanitizeSettingsSection(params.get("section"));
      if (sec) settingsSection = sec;
    } else if (TOP_LEVEL_SETTINGS_SECTION_ALIASES.has(primary as DeepLinkSettingsSection)) {
      tab = "settings";
      settingsSection = primary as DeepLinkSettingsSection;
    } else if (primary === "view" || primary === "views") {
      const targetView = sanitizeViewKind(secondary) ?? viewParam;
      if (targetView) view = targetView;
    } else if (primary === "insights" || primary === "analytics") {
      view = "insights";
    } else if (primary === "inbox") {
      view = "inbox";
    } else if (primary === "focus") {
      view = "focus";
    } else if (primary === "wishlist" || primary === "wishlists") {
      view = "wishlist";
    } else if (
      primary === "upcoming" ||
      primary === "overdue" ||
      primary === "unscheduled" ||
      primary === "completed" ||
      primary === "priority"
    ) {
      view = primary;
    } else if (primary === "quick-add" || primary === "add") {
      action = "newTask";
      listId = idParam ?? (secondary ? decodeURIComponent(secondary) : null);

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

      if (
        prefill.text !== undefined ||
        prefill.due !== undefined ||
        prefill.priority !== undefined ||
        prefill.tags !== undefined
      ) {
        quickAdd = prefill;
      }
    } else if (primary === "search") {
      feature = "search";
      const qParam = params.get("q")?.trim();
      if (qParam) query = qParam.slice(0, MAX_QUERY_LENGTH);
    } else if (primary === "task") {
      if (secondary) {
        try {
          taskId = decodeURIComponent(secondary).trim() || taskId;
        } catch {
          taskId = secondary.trim() || taskId;
        }
      }
      if (idParam) listId = idParam;
      action = sanitizeAction(actionRaw, "default");
    } else if (primary === "list") {
      if (idParam) {
        listId = idParam;
      } else if (secondary) {
        listId = secondary;
      }
      action = sanitizeAction(actionRaw, "default");
    } else if (primary === "plan" || primary === "plan-day") {
      feature = "plan";
    } else if (primary === "voice" || primary === "voice-add") {
      feature = "voice";
    } else if (primary === "timer") {
      feature = "timer";
      if (idParam) listId = idParam;
      action = sanitizeAction(actionRaw, "timer");
    } else if (primary === "notifications") {
      feature = "notifications";
    } else if (primary === "reminders") {
      feature = "reminders";
    } else if (primary === "invite" || primary === "join") {
      const token = sanitizeToken(secondary ?? params.get("token"));
      if (token) {
        inviteToken = token;
        inviteKind = primary;
      }
    } else {
      // List UUID/slug shorthand: `synx://<uuid>` or `https://synx.christran.io/<uuid>`
      if (idParam) {
        listId = idParam;
      } else if (
        isCustomScheme &&
        host &&
        !RESERVED_PATHS.has(host) &&
        host !== "localhost" &&
        !host.includes(".")
      ) {
        listId = parsed.host;
      } else if (rawSegments.length > 0 && !RESERVED_PATHS.has(primary)) {
        listId = rawSegments[0];
      }
      action = sanitizeAction(actionRaw, "default");
      const qParam = params.get("q")?.trim();
      if (qParam) query = qParam.slice(0, MAX_QUERY_LENGTH);
    }
  } catch {
    // Fallback regex matching for malformed URLs
    if (/^synx:\/\/pick-pinned-list(?:[/?#]|$)/i.test(trimmed)) {
      return { listId: null, action: "pickPinnedList" };
    }
    if (/^synx:\/\/(?:calendar|today)(?:[/?#]|$)/i.test(trimmed)) {
      return { listId: null, action: "openCalendar" };
    }
    const uuidMatch = trimmed.match(
      /([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/
    );
    if (uuidMatch?.[1]) {
      listId = uuidMatch[1];
    } else {
      const matchPath = trimmed.match(/\/list\/([a-zA-Z0-9_-]+)/);
      if (matchPath?.[1]) {
        listId = matchPath[1];
      }
    }
    const taskMatch = trimmed.match(/[?&]task=([^&#]+)/);
    if (taskMatch?.[1]) {
      try {
        const decoded = decodeURIComponent(taskMatch[1]).trim();
        if (decoded) taskId = decoded;
      } catch {
        const raw = taskMatch[1].trim();
        if (raw) taskId = raw;
      }
    }
    if (trimmed.includes("action=newTask") || trimmed.includes("quick-add")) {
      action = "newTask";
    } else if (trimmed.includes("action=completeTask")) {
      action = "completeTask";
    } else if (trimmed.includes("action=toggleTimer")) {
      action = "toggleTimer";
    } else if (trimmed.includes("action=reschedule")) {
      action = "reschedule";
    } else if (trimmed.includes("action=editTask")) {
      action = "editTask";
    } else if (trimmed.includes("action=deleteTask")) {
      action = "deleteTask";
    }
  }

  const result: ParsedDeepLink = { listId, action };
  if (taskId) result.taskId = taskId;
  if (tab) result.tab = tab;
  if (view) result.view = view;
  if (date) result.date = date;
  if (query) result.query = query;
  if (archived) result.archived = true;
  if (settingsSection) result.settingsSection = settingsSection;
  if (quickAdd) result.quickAdd = quickAdd;
  if (feature) result.feature = feature;
  if (inviteToken) {
    result.inviteToken = inviteToken;
    result.inviteKind = inviteKind;
  }
  return result;
}
