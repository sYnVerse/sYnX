import type { AxiosInstance, AxiosRequestConfig, AxiosResponse } from 'axios';
import type { ApiEndpoint } from '../shared';

/**
 * Dispatches a typed `/api/v1/*` request against the given Axios instance using
 * `endpoint.method` and `endpoint.path` from `API_ENDPOINTS`.
 */
export function dispatchMobileApi<T = unknown>(
  client: AxiosInstance,
  endpoint: ApiEndpoint,
  body?: unknown,
  config?: AxiosRequestConfig,
): Promise<AxiosResponse<T>> {
  switch (endpoint.method) {
    case 'GET':
      return config !== undefined
        ? client.get<T>(endpoint.path, config)
        : client.get<T>(endpoint.path);
    case 'DELETE':
      return body !== undefined
        ? client.delete<T>(endpoint.path, { ...config, data: body })
        : config !== undefined
          ? client.delete<T>(endpoint.path, config)
          : client.delete<T>(endpoint.path);
    case 'POST':
      return config !== undefined
        ? client.post<T>(endpoint.path, body, config)
        : body !== undefined
          ? client.post<T>(endpoint.path, body)
          : client.post<T>(endpoint.path);
    case 'PUT':
      return config !== undefined
        ? client.put<T>(endpoint.path, body, config)
        : body !== undefined
          ? client.put<T>(endpoint.path, body)
          : client.put<T>(endpoint.path);
    case 'PATCH':
      return config !== undefined
        ? client.patch<T>(endpoint.path, body, config)
        : body !== undefined
          ? client.patch<T>(endpoint.path, body)
          : client.patch<T>(endpoint.path);
    default: {
      const exhaustive: never = endpoint.method;
      throw new Error(`Unsupported HTTP method: ${String(exhaustive)}`);
    }
  }
}
