import { useEffect, useSyncExternalStore } from "react";
import { resolveUse24HourClock, type TimeFormatPreference } from "../shared/reminder-time";
import {
  getTimeFormatPreference,
  loadTimeFormatPreference,
  setTimeFormatPreference,
  subscribeTimeFormatPreference,
} from "../services/timeFormatPreferences";

export interface UseTimeFormatPreferenceResult {
  timeFormat: TimeFormatPreference;
  use24Hour: boolean;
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
  const use24Hour = resolveUse24HourClock(timeFormat);
  return {
    timeFormat,
    use24Hour,
    setTimeFormat: setTimeFormatPreference,
  };
}
