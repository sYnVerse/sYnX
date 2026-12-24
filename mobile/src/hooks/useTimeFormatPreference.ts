import { useEffect, useSyncExternalStore } from "react";
import { resolveUse24HourClock, type TimeFormatPreference } from "../shared/reminder-time";
import {
  getSystemUses24HourClock,
  getTimeFormatPreference,
  getUse24HourPickerPreference,
  loadTimeFormatPreference,
  setTimeFormatPreference,
  setUse24HourPickerPreference,
  subscribeTimeFormatPreference,
  subscribeUse24HourPickerPreference,
} from "../services/timeFormatPreferences";

export interface UseTimeFormatPreferenceResult {
  timeFormat: TimeFormatPreference;
  use24Hour: boolean;
  use24HourPicker: boolean;
  pickerUse24Hour: boolean;
  systemUses24Hour: boolean | null;
  setTimeFormat: (pref: TimeFormatPreference) => Promise<void>;
  setUse24HourPicker: (enabled: boolean) => Promise<void>;
}

/** Reactive device-local time format preference ("auto" | "24h" | "12h") and picker override. */
export function useTimeFormatPreference(): UseTimeFormatPreferenceResult {
  useEffect(() => {
    void loadTimeFormatPreference();
  }, []);
  const timeFormat = useSyncExternalStore(
    subscribeTimeFormatPreference,
    getTimeFormatPreference
  );
  const use24HourPicker = useSyncExternalStore(
    subscribeUse24HourPickerPreference,
    getUse24HourPickerPreference
  );
  const systemUses24Hour = useSyncExternalStore(
    subscribeTimeFormatPreference,
    getSystemUses24HourClock
  );
  const use24Hour = resolveUse24HourClock(timeFormat, undefined, systemUses24Hour);
  const pickerUse24Hour = use24Hour || use24HourPicker;
  return {
    timeFormat,
    use24Hour,
    use24HourPicker,
    pickerUse24Hour,
    systemUses24Hour,
    setTimeFormat: setTimeFormatPreference,
    setUse24HourPicker: setUse24HourPickerPreference,
  };
}
