import { useEffect, useMemo, useState } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets, type EdgeInsets } from 'react-native-safe-area-context';
import type * as ExpoHinge from 'expo-hinge';

export type HingeStatus = ExpoHinge.HingeStatus;
export type HingeState = ExpoHinge.Hinge;

export interface ComputeResponsiveLayoutInput {
  width: number;
  height: number;
  hinge?: HingeState | null;
}

export interface ResponsiveLayout {
  width: number;
  height: number;
  isTwoPane: boolean;
  isWideTablet: boolean;
  isTabletop: boolean;
  paneGap: number;
  hinge: HingeState | null;
}

export interface UseResponsiveLayoutResult extends ResponsiveLayout {
  insets: EdgeInsets;
}

type ExpoHingeModule = {
  getHinge?: () => unknown;
  addHingeListener?: (listener: (event: unknown) => void) => { remove: () => void };
};

const VALID_HINGE_STATUSES = new Set<string>(['closed', 'partiallyOpen', 'fullyOpen', 'unknown']);

function isHingeStatus(status: string): status is HingeStatus {
  return VALID_HINGE_STATUSES.has(status);
}

/**
 * Normalizes both `{ hinge: { angle, status } }` (HingeChangeEvent) and
 * `{ angle, status }` (Hinge) payloads, returning `null` when unavailable or invalid.
 */
export function normalizeHingePayload(payload: unknown): HingeState | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const candidate = 'hinge' in payload ? payload.hinge : payload;
  if (!candidate || typeof candidate !== 'object') {
    return null;
  }
  const angle = 'angle' in candidate ? candidate.angle : undefined;
  const status = 'status' in candidate ? candidate.status : undefined;
  if (typeof angle !== 'number' || !Number.isFinite(angle) || typeof status !== 'string') {
    return null;
  }
  if (!isHingeStatus(status)) {
    return null;
  }
  return { angle, status };
}

function toExpoHingeModule(mod: unknown): ExpoHingeModule | null {
  if (!mod || typeof mod !== 'object') {
    return null;
  }
  const rawGetHinge: unknown = Reflect.get(mod, 'getHinge');
  const rawAddHingeListener: unknown = Reflect.get(mod, 'addHingeListener');
  const getHinge = typeof rawGetHinge === 'function' ? () => rawGetHinge.call(mod) : undefined;
  const addHingeListener =
    typeof rawAddHingeListener === 'function'
      ? (listener: (event: unknown) => void): { remove: () => void } => {
          const sub: unknown = rawAddHingeListener.call(mod, listener);
          if (sub && typeof sub === 'object') {
            const remove: unknown = Reflect.get(sub, 'remove');
            if (typeof remove === 'function') {
              return { remove: () => remove.call(sub) };
            }
          }
          return { remove: () => {} };
        }
      : undefined;
  return { getHinge, addHingeListener };
}

function loadExpoHinge(): ExpoHingeModule | null {
  if (Platform.OS === 'web') {
    return null;
  }
  try {
    const mod: unknown = require('expo-hinge');
    return toExpoHingeModule(mod);
  } catch {
    return null;
  }
}

function readInitialHinge(injected?: ExpoHingeModule | null): HingeState | null {
  try {
    const mod = injected !== undefined ? injected : loadExpoHinge();
    return normalizeHingePayload(mod?.getHinge?.());
  } catch {
    return null;
  }
}

/**
 * Pure responsive layout calculation for phones, tablets, and Android foldables.
 */
export function computeResponsiveLayout({
  width,
  height,
  hinge = null,
}: ComputeResponsiveLayoutInput): ResponsiveLayout {
  const isTwoPane = width >= 600;
  const isWideTablet = width >= 900;
  const isTabletop = hinge?.status === 'partiallyOpen' && width > height;
  const paneGap = isTwoPane ? 24 : 0;

  return {
    width,
    height,
    isTwoPane,
    isWideTablet,
    isTabletop,
    paneGap,
    hinge: hinge ?? null,
  };
}

/**
 * Returns responsive breakpoints, safe-area insets, and live foldable hinge posture
 * (safely falling back to `hinge: null` on non-foldables, web, and older native binaries).
 */
export function useResponsiveLayout(deps?: {
  expoHinge?: ExpoHingeModule | null;
}): UseResponsiveLayoutResult {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const injectedHinge = deps?.expoHinge;
  const [hinge, setHinge] = useState<HingeState | null>(() => readInitialHinge(injectedHinge));

  useEffect(() => {
    const mod = injectedHinge !== undefined ? injectedHinge : loadExpoHinge();
    if (!mod?.addHingeListener) {
      return undefined;
    }

    let subscription: { remove: () => void } | undefined;
    try {
      subscription = mod.addHingeListener((event) => {
        setHinge(normalizeHingePayload(event));
      });
    } catch {
      // Ignore listener errors on non-foldables or older native binaries.
    }

    return () => {
      try {
        subscription?.remove?.();
      } catch {
        // Ignore cleanup errors on older native binaries.
      }
    };
  }, [injectedHinge]);

  const layout = useMemo(
    () => computeResponsiveLayout({ width, height, hinge }),
    [width, height, hinge],
  );

  return useMemo(
    () => ({
      ...layout,
      insets,
    }),
    [layout, insets],
  );
}
