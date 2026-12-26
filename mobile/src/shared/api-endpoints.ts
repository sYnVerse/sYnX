export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ApiEndpoint {
  readonly method: HttpMethod;
  readonly path: string;
}

function formatQuery(query?: string | URLSearchParams): string {
  if (!query) return "";
  const raw = typeof query === "string" ? query : query.toString();
  if (!raw) return "";
  return raw.startsWith("?") ? raw : `?${raw}`;
}

export const API_ENDPOINTS = {
  todos: {
    list: (listId: string): ApiEndpoint => ({
      method: "GET",
      path: `/api/v1/todos?listId=${encodeURIComponent(listId)}`,
    }),
    listAll: (): ApiEndpoint => ({
      method: "GET",
      path: "/api/v1/todos?scope=all",
    }),
    create: (): ApiEndpoint => ({
      method: "POST",
      path: "/api/v1/todos",
    }),
    update: (id: string): ApiEndpoint => ({
      method: "PUT",
      path: `/api/v1/todos/${encodeURIComponent(id)}`,
    }),
    delete: (id: string): ApiEndpoint => ({
      method: "DELETE",
      path: `/api/v1/todos/${encodeURIComponent(id)}`,
    }),
    setCompleted: (id: string): ApiEndpoint => ({
      method: "POST",
      path: `/api/v1/todos/${encodeURIComponent(id)}/completed`,
    }),
    undoRepeat: (id: string): ApiEndpoint => ({
      method: "POST",
      path: `/api/v1/todos/${encodeURIComponent(id)}/undo-repeat`,
    }),
    start: (id: string): ApiEndpoint => ({
      method: "POST",
      path: `/api/v1/todos/${encodeURIComponent(id)}/start`,
    }),
    cancelStart: (id: string): ApiEndpoint => ({
      method: "DELETE",
      path: `/api/v1/todos/${encodeURIComponent(id)}/start`,
    }),
    reorder: (): ApiEndpoint => ({
      method: "POST",
      path: "/api/v1/todos/reorder",
    }),
    clearCompleted: (): ApiEndpoint => ({
      method: "POST",
      path: "/api/v1/todos/clear-completed",
    }),
    rescheduleOverdue: (): ApiEndpoint => ({
      method: "POST",
      path: "/api/v1/todos/reschedule-overdue",
    }),
    batch: (): ApiEndpoint => ({
      method: "POST",
      path: "/api/v1/todos/batch",
    }),
    markReminderSent: (id: string): ApiEndpoint => ({
      method: "POST",
      path: `/api/v1/todos/${encodeURIComponent(id)}/mark-reminder-sent`,
    }),
    completions: (id: string, limit?: number): ApiEndpoint => ({
      method: "GET",
      path: `/api/v1/todos/${encodeURIComponent(id)}/completions${
        limit !== undefined ? `?limit=${encodeURIComponent(String(limit))}` : ""
      }`,
    }),
    toggle: (id: string): ApiEndpoint => ({
      method: "POST",
      path: `/api/v1/todos/${encodeURIComponent(id)}/toggle`,
    }),
    claim: (id: string): ApiEndpoint => ({
      method: "POST",
      path: `/api/v1/todos/${encodeURIComponent(id)}/claim`,
    }),
    unclaim: (id: string): ApiEndpoint => ({
      method: "DELETE",
      path: `/api/v1/todos/${encodeURIComponent(id)}/claim`,
    }),
  },

  wishlist: {
    unfurl: (): ApiEndpoint => ({
      method: "POST",
      path: "/api/v1/wishlist/unfurl",
    }),
  },

  completions: {
    setDuration: (id: string): ApiEndpoint => ({
      method: "POST",
      path: `/api/v1/completions/${encodeURIComponent(id)}/duration`,
    }),
    updateDuration: (id: string): ApiEndpoint => ({
      method: "PATCH",
      path: `/api/v1/completions/${encodeURIComponent(id)}/duration`,
    }),
    export: (): ApiEndpoint => ({
      method: "GET",
      path: "/api/v1/completions/export",
    }),
  },

  stats: {
    time: (query?: string | URLSearchParams): ApiEndpoint => ({
      method: "GET",
      path: `/api/v1/stats/time${formatQuery(query)}`,
    }),
  },

  lists: {
    list: (): ApiEndpoint => ({
      method: "GET",
      path: "/api/v1/lists",
    }),
    listAll: (options?: { archivedOnly?: boolean }): ApiEndpoint => ({
      method: "GET",
      path: `/api/v1/lists?scope=all${options?.archivedOnly ? "&archived=only" : ""}`,
    }),
    get: (id: string): ApiEndpoint => ({
      method: "GET",
      path: `/api/v1/lists/${encodeURIComponent(id)}`,
    }),
    create: (): ApiEndpoint => ({
      method: "POST",
      path: "/api/v1/lists",
    }),
    update: (id: string): ApiEndpoint => ({
      method: "PUT",
      path: `/api/v1/lists/${encodeURIComponent(id)}`,
    }),
    delete: (id: string): ApiEndpoint => ({
      method: "DELETE",
      path: `/api/v1/lists/${encodeURIComponent(id)}`,
    }),
    shareMode: (id: string): ApiEndpoint => ({
      method: "PUT",
      path: `/api/v1/lists/${encodeURIComponent(id)}/share-mode`,
    }),
    archive: (id: string): ApiEndpoint => ({
      method: "POST",
      path: `/api/v1/lists/${encodeURIComponent(id)}/archive`,
    }),
    unarchive: (id: string): ApiEndpoint => ({
      method: "DELETE",
      path: `/api/v1/lists/${encodeURIComponent(id)}/archive`,
    }),
    leaveShared: (id: string): ApiEndpoint => ({
      method: "DELETE",
      path: `/api/v1/lists/${encodeURIComponent(id)}/shared`,
    }),
    updateSharedPreferences: (id: string): ApiEndpoint => ({
      method: "PATCH",
      path: `/api/v1/lists/${encodeURIComponent(id)}/shared`,
    }),
    activity: (id: string, query?: string | URLSearchParams): ApiEndpoint => ({
      method: "GET",
      path: `/api/v1/lists/${encodeURIComponent(id)}/activity${formatQuery(query)}`,
    }),
  },

  deleteRequests: {
    list: (listId: string): ApiEndpoint => ({
      method: "GET",
      path: `/api/v1/delete-requests?listId=${encodeURIComponent(listId)}`,
    }),
    decide: (id: string): ApiEndpoint => ({
      method: "POST",
      path: `/api/v1/delete-requests/${encodeURIComponent(id)}`,
    }),
  },

  settings: {
    get: (): ApiEndpoint => ({
      method: "GET",
      path: "/api/v1/settings",
    }),
    update: (): ApiEndpoint => ({
      method: "PUT",
      path: "/api/v1/settings",
    }),
    updateTimeZone: (): ApiEndpoint => ({
      method: "PUT",
      path: "/api/v1/settings/time-zone",
    }),
    displayNameSuggestion: (): ApiEndpoint => ({
      method: "POST",
      path: "/api/v1/settings/display-name-suggestion",
    }),
  },

  sessions: {
    create: (): ApiEndpoint => ({
      method: "POST",
      path: "/api/v1/sessions",
    }),
    revoke: (): ApiEndpoint => ({
      method: "POST",
      path: "/api/v1/sessions/revoke",
    }),
  },

  auth: {
    devTestLogin: (): ApiEndpoint => ({
      method: "POST",
      path: "/api/v1/dev/test-login",
    }),
  },

  devices: {
    register: (): ApiEndpoint => ({
      method: "POST",
      path: "/api/v1/devices",
    }),
    unregister: (): ApiEndpoint => ({
      method: "DELETE",
      path: "/api/v1/devices",
    }),
  },

  mobile: {
    version: (): ApiEndpoint => ({
      method: "GET",
      path: "/api/v1/mobile/version",
    }),
  },

  googleTasks: {
    status: (): ApiEndpoint => ({
      method: "GET",
      path: "/api/v1/google-tasks/status",
    }),
    connect: (query?: string | URLSearchParams): ApiEndpoint => ({
      method: "GET",
      path: `/api/v1/google-tasks/connect${formatQuery(query)}`,
    }),
    sync: (): ApiEndpoint => ({
      method: "POST",
      path: "/api/v1/google-tasks/sync",
    }),
    settings: (): ApiEndpoint => ({
      method: "PUT",
      path: "/api/v1/google-tasks/settings",
    }),
    importLists: (): ApiEndpoint => ({
      method: "GET",
      path: "/api/v1/google-tasks/import-lists",
    }),
    runImport: (): ApiEndpoint => ({
      method: "POST",
      path: "/api/v1/google-tasks/import-lists",
    }),
    disconnect: (): ApiEndpoint => ({
      method: "DELETE",
      path: "/api/v1/google-tasks/disconnect",
    }),
  },
} as const;
