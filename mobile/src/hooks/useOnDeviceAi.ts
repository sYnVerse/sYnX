import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { getOnDeviceAiAvailability, type OnDeviceAiAvailability } from '../services/onDeviceAi';
import {
  getOnDeviceAiEnabled,
  loadOnDeviceAiPreferences,
  setOnDeviceAiEnabled,
  subscribeOnDeviceAiPreferences,
} from '../services/onDeviceAiPreferences';

const INITIAL_AVAILABILITY: OnDeviceAiAvailability = {
  status: 'unavailable',
  supported: false,
  ready: false,
  provider: null,
  model: null,
  supportsStructuredOutput: false,
  supportsImages: false,
};

export interface UseOnDeviceAiState {
  enabled: boolean;
  availability: OnDeviceAiAvailability;
  checkingAvailability: boolean;
  isUsable: boolean;
  setEnabled: (next: boolean) => Promise<void>;
  refreshAvailability: () => Promise<OnDeviceAiAvailability>;
}

/**
 * Exposes the per-device On-Device AI toggle and live hardware/model readiness.
 * When unsupported or not ready, `isUsable` is false so callers hide or disable AI actions.
 */
export function useOnDeviceAi(): UseOnDeviceAiState {
  const enabled = useSyncExternalStore(
    subscribeOnDeviceAiPreferences,
    getOnDeviceAiEnabled,
    getOnDeviceAiEnabled,
  );
  const [availability, setAvailability] = useState<OnDeviceAiAvailability>(INITIAL_AVAILABILITY);
  const [checkingAvailability, setCheckingAvailability] = useState(true);

  const refreshAvailability = useCallback(async () => {
    setCheckingAvailability(true);
    const next = await getOnDeviceAiAvailability();
    setAvailability(next);
    setCheckingAvailability(false);
    return next;
  }, []);

  useEffect(() => {
    let active = true;
    void loadOnDeviceAiPreferences();
    void getOnDeviceAiAvailability().then((next) => {
      if (!active) return;
      setAvailability(next);
      setCheckingAvailability(false);
    });
    return () => {
      active = false;
    };
  }, []);

  const setEnabled = useCallback(async (next: boolean) => {
    await setOnDeviceAiEnabled(next);
  }, []);

  return {
    enabled,
    availability,
    checkingAvailability,
    isUsable: enabled && availability.ready,
    setEnabled,
    refreshAvailability,
  };
}
