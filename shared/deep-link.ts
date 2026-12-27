import type { PriorityLevel } from "./index";

export { parseDeepLinkUrl } from "./deep-link-parse";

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

export const TOP_LEVEL_SETTINGS_SECTION_ALIASES = new Set<DeepLinkSettingsSection>([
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

export const MAX_QUERY_LENGTH = 200;
export const MAX_TEXT_LENGTH = 500;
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
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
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

export function sanitizePriority(value: string | null | undefined): PriorityLevel | undefined {
  if (!value) return undefined;
  const lower = value.trim().toLowerCase() as PriorityLevel;
  return VALID_PRIORITIES.has(lower) ? lower : undefined;
}

export function sanitizeViewKind(value: string | null | undefined): DeepLinkViewKind | undefined {
  if (!value) return undefined;
  const lower = value.trim().toLowerCase();
  if (lower === "analytics") return "insights";
  if (lower === "wishlists") return "wishlist";
  return VALID_VIEWS.has(lower as DeepLinkViewKind)
    ? (lower as DeepLinkViewKind)
    : undefined;
}

export function sanitizeSettingsSection(
  value: string | null | undefined
): DeepLinkSettingsSection | undefined {
  if (!value) return undefined;
  const lower = value.trim().toLowerCase() as DeepLinkSettingsSection;
  return VALID_SETTINGS_SECTIONS.has(lower) ? lower : undefined;
}

export function sanitizeTags(value: string | null | undefined): string[] | undefined {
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

export function sanitizeToken(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_TOKEN_LENGTH || /\s/.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

const TIMER_ACTION_MAP: Readonly<Record<string, DeepLinkAction>> = {
  start: "startTimer",
  starttimer: "startTimer",
  stop: "stopTimer",
  stoptimer: "stopTimer",
  toggle: "toggleTimer",
  toggletimer: "toggleTimer",
};

export function sanitizeAction(
  value: string | null | undefined,
  context: "timer" | "lists" | "default"
): DeepLinkAction | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (context === "timer") {
    return TIMER_ACTION_MAP[trimmed.toLowerCase()] ?? null;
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
 * question when it still has open subtasks.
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
  const base = formatBaseUrl(`list/${encodeURIComponent(listId)}`, options?.scheme ?? "synx");
  const params = new URLSearchParams();
  if (options?.view && VALID_VIEWS.has(options.view)) params.set("view", options.view);
  if (options?.taskId?.trim()) params.set("task", options.taskId.trim());
  if (options?.date && isValidDeepLinkDate(options.date)) params.set("date", options.date.trim());
  if (options?.query?.trim()) params.set("q", options.query.trim().slice(0, MAX_QUERY_LENGTH));
  if (options?.action && VALID_ALL_ACTIONS.has(options.action)) params.set("action", options.action);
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
  const base = formatBaseUrl(`task/${encodeURIComponent(taskId)}`, options?.scheme ?? "synx");
  const params = new URLSearchParams();
  if (options?.listId?.trim()) params.set("listId", options.listId.trim());
  if (options?.action && VALID_ALL_ACTIONS.has(options.action)) params.set("action", options.action);
  return appendParams(base, params);
}

export function buildViewDeepLink(
  view: DeepLinkViewKind,
  options?: { scheme?: DeepLinkScheme }
): string {
  const path = view === "insights" ? "view/insights" : `view/${encodeURIComponent(view)}`;
  return formatBaseUrl(path, options?.scheme ?? "synx");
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
  if (tab === "settings" && options?.section && VALID_SETTINGS_SECTIONS.has(options.section)) {
    return formatBaseUrl(`settings/${encodeURIComponent(options.section)}`, scheme);
  }
  const params = new URLSearchParams();
  if (tab === "lists") {
    if (options?.archived) params.set("archived", "true");
    if (options?.action === "newList") params.set("action", "newList");
  } else if (tab === "calendar" && options?.date && isValidDeepLinkDate(options.date)) {
    params.set("date", options.date.trim());
  }
  return appendParams(formatBaseUrl(tab, scheme), params);
}

export function buildQuickAddDeepLink(
  prefill?: DeepLinkQuickAddPrefill,
  options?: { scheme?: DeepLinkScheme }
): string {
  const params = new URLSearchParams();
  if (prefill?.text?.trim()) params.set("text", prefill.text.trim().slice(0, MAX_TEXT_LENGTH));
  if (prefill?.listId?.trim()) params.set("listId", prefill.listId.trim());
  if (prefill?.due && isValidDeepLinkDate(prefill.due)) params.set("due", prefill.due.trim());
  if (prefill?.priority && VALID_PRIORITIES.has(prefill.priority)) {
    params.set("priority", prefill.priority);
  }
  if (prefill?.tags?.length) {
    const clean = prefill.tags
      .map((t) => t.trim().slice(0, MAX_TAG_LENGTH))
      .filter(Boolean)
      .slice(0, MAX_TAG_COUNT);
    if (clean.length > 0) params.set("tags", clean.join(","));
  }
  return appendParams(formatBaseUrl("quick-add", options?.scheme ?? "synx"), params);
}

export function buildSearchDeepLink(
  query?: string | null,
  options?: { scheme?: DeepLinkScheme }
): string {
  const params = new URLSearchParams();
  if (query?.trim()) params.set("q", query.trim().slice(0, MAX_QUERY_LENGTH));
  return appendParams(formatBaseUrl("search", options?.scheme ?? "synx"), params);
}

export function buildTimerDeepLink(options?: {
  taskId?: string | null;
  action?: "start" | "stop" | "toggle";
  scheme?: DeepLinkScheme;
}): string {
  const params = new URLSearchParams();
  if (options?.taskId?.trim()) params.set("task", options.taskId.trim());
  if (options?.action) params.set("action", options.action);
  return appendParams(formatBaseUrl("timer", options?.scheme ?? "synx"), params);
}

export function buildInviteDeepLink(
  token: string,
  options?: { kind?: "invite" | "join"; scheme?: DeepLinkScheme }
): string {
  const kind = options?.kind ?? "invite";
  return formatBaseUrl(`${kind}/${encodeURIComponent(token.trim())}`, options?.scheme ?? "synx");
}
