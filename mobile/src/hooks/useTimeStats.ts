import { useQuery } from "@tanstack/react-query";
import { callMobileApi } from "../api/callMobileApi";
import {
  API_ENDPOINTS,
  getLocalTimeZone,
  type TimeStatsRangeKey,
  type TimeStatsResponse,
} from "../shared";

export interface UseTimeStatsOptions {
  range: TimeStatsRangeKey;
  listId?: string | null;
  enabled?: boolean;
}

export function useTimeStats({
  range,
  listId = null,
  enabled = true,
}: UseTimeStatsOptions) {
  const timeZone = getLocalTimeZone() ?? "UTC";

  return useQuery<TimeStatsResponse>({
    queryKey: ["time-stats", range, listId ?? "all", timeZone],
    enabled,
    staleTime: 30_000,
    queryFn: async () => {
      const params: Record<string, string> = { range, tz: timeZone };
      if (listId) {
        params.listId = listId;
      }
      const response = await callMobileApi<TimeStatsResponse & { success?: boolean }>(
        API_ENDPOINTS.stats.time(),
        undefined,
        { params }
      );
      return response.data;
    },
  });
}
