import { useEffect, useMemo, useState } from "react";
import { Platform, useWindowDimensions } from "react-native";
import { useSafeAreaInsets, type EdgeInsets } from "react-native-safe-area-context";

export type HingeStatus = "closed" | "partiallyOpen" | "fullyOpen" | "unknown";

export interface HingeState {
  angle: number;
  status: HingeStatus;
}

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

interface ExpoHingeModule {
  getHinge?: () => HingeState | null;
  addHingeListener?: (listener: (event: { hinge: HingeState | null }) => void) => {
    remove: () => void;
  };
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

function readInitialHinge(): HingeState | null {
  try {
    const mod = loadExpoHinge();
    return mod?.getHinge?.() ?? null;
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
export function useResponsiveLayout(): UseResponsiveLayoutResult {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [hinge, setHinge] = useState<HingeState | null>(readInitialHinge);

  useEffect(() => {
    const mod = loadExpoHinge();
    if (!mod?.addHingeListener) {
      return;
    }

    let subscription: { remove: () => void } | undefined;
    try {
      subscription = mod.addHingeListener((event) => {
        setHinge(event?.hinge ?? null);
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
  }, []);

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
