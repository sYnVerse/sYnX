import type { AxiosRequestConfig, AxiosResponse } from "axios";
import type { ApiEndpoint } from "../shared";
import { apiClient } from "./client";

/**
 * Centralized typed wrapper around `apiClient` for Mobile `/api/v1/*` requests.
 * Dispatches to `apiClient.get / post / put / patch / delete` based on `endpoint.method`
 * so the HTTP verb and path always come from `API_ENDPOINTS`.
 */
export function callMobileApi<T = any>(
  endpoint: ApiEndpoint,
  body?: unknown,
  config?: AxiosRequestConfig
): Promise<AxiosResponse<T>> {
  switch (endpoint.method) {
    case "GET":
      return config !== undefined
        ? apiClient.get<T>(endpoint.path, config)
        : apiClient.get<T>(endpoint.path);
    case "DELETE":
      return body !== undefined
        ? apiClient.delete<T>(endpoint.path, { ...config, data: body })
        : config !== undefined
        ? apiClient.delete<T>(endpoint.path, config)
        : apiClient.delete<T>(endpoint.path);
    case "POST":
      return config !== undefined
        ? apiClient.post<T>(endpoint.path, body, config)
        : body !== undefined
        ? apiClient.post<T>(endpoint.path, body)
        : apiClient.post<T>(endpoint.path);
    case "PUT":
      return config !== undefined
        ? apiClient.put<T>(endpoint.path, body, config)
        : body !== undefined
        ? apiClient.put<T>(endpoint.path, body)
        : apiClient.put<T>(endpoint.path);
    case "PATCH":
      return config !== undefined
        ? apiClient.patch<T>(endpoint.path, body, config)
        : body !== undefined
        ? apiClient.patch<T>(endpoint.path, body)
        : apiClient.patch<T>(endpoint.path);
  }
}
