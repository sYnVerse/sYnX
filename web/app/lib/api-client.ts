import type { ApiEndpoint } from "@synx/shared";

export interface CallWebApiOptions {
  body?: unknown;
  signal?: AbortSignal;
  headers?: HeadersInit;
  credentials?: RequestCredentials;
}

/**
 * Centralized typed wrapper around `fetch` for Web `/api/v1/*` requests.
 * Ensures the HTTP method and path always come from `API_ENDPOINTS`.
 */
export function callWebApi(
  endpoint: ApiEndpoint,
  options?: CallWebApiOptions
): Promise<Response> {
  const headers = new Headers(options?.headers);
  let body: BodyInit | undefined;
  if (options?.body !== undefined) {
    if (!headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    body = JSON.stringify(options.body);
  }

  return fetch(endpoint.path, {
    method: endpoint.method,
    headers,
    body,
    signal: options?.signal,
    ...(options?.credentials ? { credentials: options.credentials } : {}),
  });
}
