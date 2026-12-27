import type { AxiosRequestConfig, AxiosResponse } from 'axios';
import type { ApiEndpoint } from '../shared';
import { apiClient } from './client';
import { dispatchMobileApi } from './dispatchMobileApi';

/**
 * Centralized typed wrapper around `apiClient` for Mobile `/api/v1/*` requests.
 * Dispatches to `apiClient.get / post / put / patch / delete` based on `endpoint.method`
 * so the HTTP verb and path always come from `API_ENDPOINTS`.
 */
export function callMobileApi<T = unknown>(
  endpoint: ApiEndpoint,
  body?: unknown,
  config?: AxiosRequestConfig,
): Promise<AxiosResponse<T>> {
  return dispatchMobileApi<T>(apiClient, endpoint, body, config);
}
