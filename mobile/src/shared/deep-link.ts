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
   */
  action: "newTask" | "pickPinnedList" | "openCalendar" | "completeTask" | null;
}

/** Opened by the Pinned List widget's switch button to choose which list it shows. */
export const PICK_PINNED_LIST_URL = "synx://pick-pinned-list";

/** Opened by the Today's Agenda widget header to jump to the Calendar / Today tab. */
export const OPEN_CALENDAR_URL = "synx://calendar";

/**
 * Opens the app to check off a task, showing the Yes / No / Cancel subtask
 * question when it still has open subtasks. Widgets build the same URL inline.
 */
export function buildCompleteTaskDeepLink(listId: string, taskId: string): string {
  return `synx://list/${encodeURIComponent(listId)}?task=${encodeURIComponent(taskId)}&action=completeTask`;
}

const RESERVED_PATHS = new Set(["login", "logout", "mobile", "callback", "api", "calendar", "today"]);

/**
 * Parses deep links from custom scheme (`synx://...`) and web URLs (`https://synx.christran.io/...`).
 * Supports:
 * - `synx://list/<listId>`
 * - `synx://list/<listId>?task=<taskId>`
 * - `synx://list/<listId>?action=newTask`
 * - `synx://list/<listId>?task=<taskId>&action=completeTask`
 * - `synx://quick-add?listId=<listId>`
 * - `synx://quick-add`
 * - `synx://<uuid>`
 * - `https://synx.christran.io/<listId>?action=newTask`
 * - `https://synx.christran.io/list/<listId>`
 * - `https://synx.christran.io/list/<listId>?task=<taskId>`
 * - `synx://pick-pinned-list` (choose the Pinned List widget's list)
 */
export function parseDeepLinkUrl(rawUrl: string | null | undefined): ParsedDeepLink {
  if (!rawUrl || typeof rawUrl !== "string") {
    return { listId: null, action: null };
  }

  const trimmed = rawUrl.trim();
  if (trimmed.includes("/mobile/callback") || trimmed.includes("/callback")) {
    return { listId: null, action: null };
  }

  // Checked before URL parsing, so the host isn't mistaken for a list ID.
  if (/^synx:\/\/pick-pinned-list(?:[/?#]|$)/i.test(trimmed)) {
    return { listId: null, action: "pickPinnedList" };
  }
  if (/^synx:\/\/(?:calendar|today)(?:[/?#]|$)/i.test(trimmed)) {
    return { listId: null, action: "openCalendar" };
  }

  let listId: string | null = null;
  let taskId: string | null = null;
  let action: ParsedDeepLink["action"] = null;

  try {
    const parsed = new URL(trimmed);
    const host = parsed.host.toLowerCase();
    const pathname = parsed.pathname.replace(/^\/+|\/+$/g, "");
    const segments = pathname ? pathname.split("/").filter(Boolean) : [];

    const actionParam = parsed.searchParams.get("action");
    if (actionParam === "newTask" || host === "quick-add") {
      action = "newTask";
    } else if (actionParam === "completeTask") {
      action = "completeTask";
    }

    const taskParam = parsed.searchParams.get("task")?.trim() || null;
    if (taskParam) {
      taskId = taskParam;
    }

    const idParam = parsed.searchParams.get("id") || parsed.searchParams.get("listId");
    if (idParam) {
      listId = idParam;
    } else if (host === "list" && segments.length > 0) {
      listId = segments[0];
    } else if (host === "quick-add") {
      listId = segments.length > 0 ? segments[0] : null;
    } else if (!RESERVED_PATHS.has(host) && host !== "localhost" && !host.includes(".")) {
      // e.g. synx://<uuid> or synx://<slug>
      listId = parsed.host;
    } else if (segments.length > 0) {
      if (segments[0] === "list" && segments[1]) {
        listId = segments[1];
      } else if (!RESERVED_PATHS.has(segments[0])) {
        listId = segments[0];
      }
    }
  } catch {
    // Fallback regex matching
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
    }
  }

  return taskId ? { listId, taskId, action } : { listId, action };
}
