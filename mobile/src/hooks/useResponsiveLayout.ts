import { useEffect, useMemo, useState } from "react";
import { Platform, useWindowDimensions } from "react-native";
import { useSafeAreaInsets, type EdgeInsets } from "react-native-safe-area-context";
import type * as ExpoHinge from "expo-hinge";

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

type ExpoHingeModule = Partial<Pick<typeof ExpoHinge, "getHinge" | "addHingeListener">>;

const VALID_HINGE_STATUSES = new Set<string>(["closed", "partiallyOpen", "fullyOpen", "unknown"]);

/**
 * Normalizes both `{ hinge: { angle, status } }` (HingeChangeEvent) and
 * `{ angle, status }` (Hinge) payloads, returning `null` when unavailable or invalid.
 */
export function normalizeHingePayload(payload: unknown): HingeState | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }
  const candidate = "hinge" in payload ? (payload as { hinge?: unknown }).hinge : payload;
  if (!candidate || typeof candidate !== "object") {
    return null;
  }
  const { angle, status } = candidate as { angle?: unknown; status?: unknown };
  if (typeof angle !== "number" || !Number.isFinite(angle) || typeof status !== "string") {
    return null;
  }
  if (!VALID_HINGE_STATUSES.has(status)) {
    return null;
  }
  return { angle, status: status as HingeStatus };
}

function loadExpoHinge(): ExpoHingeModule | null {
  if (Platform.OS === "web") {
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-hinge") as ExpoHingeModule;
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
  const isTabletop = hinge?.status === "partiallyOpen" && width > height;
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
      return;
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
    [width, height, hinge]
  );

  return useMemo(
    () => ({
      ...layout,
      insets,
    }),
    [layout, insets]
  );
}
