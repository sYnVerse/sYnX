import type { ApiEndpoint } from "@synx/shared";

export interface CallWebApiOptions {
  body?: unknown;
  signal?: AbortSignal;
  headers?: HeadersInit;
  credentials?: RequestCredentials;
  keepalive?: boolean;
}

/**
 * Centralized typed wrapper around `fetch` for Web `/api/v1/*` requests.
 * Ensures the HTTP method and path always come from `API_ENDPOINTS`.
 */
export function callWebApi(
  endpoint: ApiEndpoint,
  options?: CallWebApiOptions
): Promise<Response> {
  const init: RequestInit = { method: endpoint.method };

  if (options?.headers !== undefined || options?.body !== undefined) {
    const headers = new Headers(options?.headers);
    if (options?.body !== undefined && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    init.headers = headers;
  }

  if (options?.body !== undefined) {
    init.body = JSON.stringify(options.body);
  }

  if (options?.signal !== undefined) {
    init.signal = options.signal;
  }

  if (options?.credentials !== undefined) {
    init.credentials = options.credentials;
  }

  if (options?.keepalive !== undefined) {
    init.keepalive = options.keepalive;
  }

  return fetch(endpoint.path, init);
}
