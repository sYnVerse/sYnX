import { useEffect, useSyncExternalStore } from "react";
import { resolveUse24HourClock, type TimeFormatPreference } from "../shared/reminder-time";
import {
  getSystemUses24HourClock,
  getTimeFormatPreference,
  loadTimeFormatPreference,
  setTimeFormatPreference,
  subscribeTimeFormatPreference,
} from "../services/timeFormatPreferences";

export interface UseTimeFormatPreferenceResult {
  timeFormat: TimeFormatPreference;
  use24Hour: boolean;
  systemUses24Hour: boolean | null;
  setTimeFormat: (pref: TimeFormatPreference) => Promise<void>;
}

/** Reactive device-local time format preference ("auto" | "24h" | "12h"). */
export function useTimeFormatPreference(): UseTimeFormatPreferenceResult {
  useEffect(() => {
    void loadTimeFormatPreference();
  }, []);
  const timeFormat = useSyncExternalStore(
    subscribeTimeFormatPreference,
    getTimeFormatPreference
  );
  const systemUses24Hour = useSyncExternalStore(
    subscribeTimeFormatPreference,
    getSystemUses24HourClock
  );
  const use24Hour = resolveUse24HourClock(timeFormat, undefined, systemUses24Hour);
  return {
    timeFormat,
    use24Hour,
    systemUses24Hour,
    setTimeFormat: setTimeFormatPreference,
  };
}
