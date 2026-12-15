import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import {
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
      const response = await apiClient.get<TimeStatsResponse & { success?: boolean }>(
        "/api/v1/stats/time",
        { params }
      );
      return response.data;
    },
  });
}
