import type { ComponentType, ReactElement, ReactNode, Ref } from 'react';
import { Platform, type ColorValue, type StyleProp, type ViewStyle } from 'react-native';
import type {
  BlurRadiusSpec,
  BuiltinShape,
  ModifierConfig,
} from '@expo/ui/jetpack-compose/modifiers';
import type {
  ListDetailPaneScaffoldProps,
  ListDetailPaneScaffoldRef,
} from '@expo/ui/jetpack-compose';
import type { ThemeColors } from '../theme/theme';

/** Structural mirror of `expo-hinge`'s `Hinge` type (keeps this module free of native imports). */
export interface HingePosture {
  angle: number;
  status: 'closed' | 'partiallyOpen' | 'fullyOpen' | 'unknown';
}

/** Minimum window width (dp) for two-pane tablet/foldable layouts (mirrors `useResponsiveLayout`). */
export const TWO_PANE_MIN_WIDTH = 600;

/** Jetpack Compose's default harsh yellow autofill highlight (`LocalAutofillHighlightBrush`). */
export const COMPOSE_DEFAULT_AUTOFILL_HIGHLIGHT = '#4DFFEB3B';

/** Minimum Android API level required for Compose `BlurRadiusSpec` gradient blur. */
export const ANDROID_PROGRESSIVE_BLUR_MIN_API = 33;

/** Minimum window width (dp) where Compose `ListDetailPaneScaffold` shows both panes. */
export const ANDROID_LIST_DETAIL_MIN_WIDTH = 840;

/** Default duration (ms) for RN 0.89 native-driver subtask expand/collapse transitions. */
export const SUBTASK_TRANSITION_DURATION_MS = 180;

export interface BlurGradientStop {
  fraction: number;
  radius: number;
}

export interface ProgressiveBlurDecisionInput {
  platformOS: string;
  platformVersion: number | string | undefined;
  reduceMotionEnabled: boolean;
  lowTransparency?: boolean;
  isChristmasTheme?: boolean;
}

export type ProgressiveBlurStrategy =
  | {
      mode: 'progressive-gradient';
      stops: readonly BlurGradientStop[];
      alpha: number;
    }
  | {
      mode: 'blur-view';
      intensity: number;
    }
  | {
      mode: 'solid-fallback';
    };

export interface SplitLayoutDecisionInput {
  platformOS: string;
  width: number;
  height: number;
  hinge?: HingePosture | null;
  hasComposeScaffold?: boolean;
}

export type SplitLayoutMode = 'single-pane' | 'flex-split' | 'compose-scaffold';

export interface SubtaskAnimationDecisionInput {
  platformOS: string;
  reduceMotionEnabled: boolean;
  expanded: boolean;
}

export interface SubtaskAnimationConfig {
  shouldAnimate: boolean;
  useNativeDriver: boolean;
  animateLayoutProps: boolean;
  duration: number;
  targetProgress: 0 | 1;
}

function parseSixDigitHexRgb(hex: string): { r: number; g: number; b: number } | null {
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!match) return null;
  const digits = match[1];
  return {
    r: Number.parseInt(digits.slice(0, 2), 16),
    g: Number.parseInt(digits.slice(2, 4), 16),
    b: Number.parseInt(digits.slice(4, 6), 16),
  };
}

/**
 * Derives a subtle, theme-aware Android Compose `autofillHighlightColor` from `theme`
 * so dark, light, and Christmas themes do not flash Compose's default harsh yellow.
 */
export function resolveAutofillHighlightColor(
  theme: Pick<ThemeColors, 'accent' | 'accentLight'>,
  resolvedMode: 'dark' | 'light',
  isChristmasTheme: boolean,
): string {
  const rgb = parseSixDigitHexRgb(theme.accent);
  if (rgb) {
    const alpha = isChristmasTheme ? 0.2 : resolvedMode === 'dark' ? 0.22 : 0.12;
    return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
  }
  const fallback = theme.accentLight?.trim();
  if (fallback && fallback.toUpperCase() !== COMPOSE_DEFAULT_AUTOFILL_HIGHLIGHT) {
    return fallback;
  }
  return 'transparent';
}

/** Parses `Platform.Version` safely across Android (number), iOS/web (string), or undefined. */
export function parseAndroidApiLevel(version: number | string | undefined): number {
  if (typeof version === 'number' && Number.isFinite(version)) {
    return Math.trunc(version);
  }
  if (typeof version === 'string') {
    const parsed = Number.parseInt(version, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function isAndroidProgressiveBlurSupported(
  platformOS: string,
  platformVersion: number | string | undefined,
): boolean {
  if (platformOS !== 'android') return false;
  return parseAndroidApiLevel(platformVersion) >= ANDROID_PROGRESSIVE_BLUR_MIN_API;
}

function resolveBlurViewIntensity(platformOS: string, isChristmasTheme?: boolean): number {
  const isIos = platformOS === 'ios';
  if (isChristmasTheme) {
    return isIos ? 80 : 95;
  }
  return isIos ? 75 : 90;
}

function buildProgressiveGradientStops(isChristmasTheme?: boolean): readonly BlurGradientStop[] {
  if (isChristmasTheme) {
    return [
      { fraction: 0, radius: 10 },
      { fraction: 0.55, radius: 18 },
      { fraction: 1, radius: 26 },
    ];
  }
  return [
    { fraction: 0, radius: 8 },
    { fraction: 0.55, radius: 16 },
    { fraction: 1, radius: 22 },
  ];
}

/**
 * Selects the tab bar surface strategy:
 * - `solid-fallback` when reduced motion or low transparency is requested.
 * - `progressive-gradient` on Android API 33+ via `@expo/ui` `BlurRadiusSpec`.
 * - `blur-view` on Android < 13, iOS, and web.
 */
export function resolveFloatingTabBarBlurStrategy(
  input: ProgressiveBlurDecisionInput,
): ProgressiveBlurStrategy {
  if (input.reduceMotionEnabled || input.lowTransparency) {
    return { mode: 'solid-fallback' };
  }
  if (isAndroidProgressiveBlurSupported(input.platformOS, input.platformVersion)) {
    return {
      mode: 'progressive-gradient',
      stops: buildProgressiveGradientStops(input.isChristmasTheme),
      alpha: input.isChristmasTheme ? 0.92 : 0.88,
    };
  }
  return {
    mode: 'blur-view',
    intensity: resolveBlurViewIntensity(input.platformOS, input.isChristmasTheme),
  };
}

function canUseComposeScaffold(input: SplitLayoutDecisionInput): boolean {
  if (input.platformOS !== 'android') return false;
  if (input.hasComposeScaffold === false) return false;
  return input.width >= ANDROID_LIST_DETAIL_MIN_WIDTH;
}

/**
 * Determines whether Lists + Tasks should render as single-pane, flex split,
 * or Android's native Jetpack Compose `ListDetailPaneScaffold` (840dp+ wide).
 */
export function resolveSplitLayoutMode(input: SplitLayoutDecisionInput): SplitLayoutMode {
  if (input.width < TWO_PANE_MIN_WIDTH) {
    return 'single-pane';
  }
  return canUseComposeScaffold(input) ? 'compose-scaffold' : 'flex-split';
}

/**
 * Determines how subtask expand/collapse transitions animate:
 * - When `reduceMotionEnabled` is true, skip animation and snap immediately.
 * - On Android (RN 0.89 shared animation backend), animate layout props + opacity with native driver.
 * - On other platforms, animate opacity only with native driver.
 */
export function resolveSubtaskAnimationConfig(
  input: SubtaskAnimationDecisionInput,
): SubtaskAnimationConfig {
  const targetProgress: 0 | 1 = input.expanded ? 1 : 0;
  if (input.reduceMotionEnabled) {
    return {
      shouldAnimate: false,
      useNativeDriver: false,
      animateLayoutProps: false,
      duration: 0,
      targetProgress,
    };
  }
  return {
    shouldAnimate: true,
    useNativeDriver: true,
    animateLayoutProps: input.platformOS === 'android',
    duration: SUBTASK_TRANSITION_DURATION_MS,
    targetProgress,
  };
}

export type ComposeHostComponent = ComponentType<{
  style?: StyleProp<ViewStyle>;
  colorScheme?: 'light' | 'dark';
  useViewportSizeMeasurement?: boolean;
  ignoreSafeAreaKeyboardInsets?: boolean;
  pointerEvents?: 'box-none' | 'none' | 'box-only' | 'auto';
  children: ReactNode;
}>;

export type ComposeBoxComponent = ComponentType<{
  modifiers?: ModifierConfig[];
  children?: ReactNode;
}>;

export type ComposeRNHostViewComponent = ComponentType<{
  modifiers?: ModifierConfig[];
  children: ReactElement;
}>;

export type ComposeCompositionLocalProviderComponent = ComponentType<{
  values: { autofillHighlightColor?: ColorValue };
  children?: ReactNode;
}>;

export type ComposeListDetailPaneScaffoldComponent = ComponentType<
  ListDetailPaneScaffoldProps & { ref?: Ref<ListDetailPaneScaffoldRef> }
> & {
  ListPane: ComponentType<{ children: ReactNode }>;
  DetailPane: ComponentType<{ children: ReactNode }>;
};

export interface AndroidComposeUiBundle {
  Host: ComposeHostComponent | null;
  Box: ComposeBoxComponent | null;
  RNHostView: ComposeRNHostViewComponent | null;
  CompositionLocalProvider: ComposeCompositionLocalProviderComponent | null;
  ListDetailPaneScaffold: ComposeListDetailPaneScaffoldComponent | null;
}

export interface AndroidComposeLayoutModifiersBundle {
  fillMaxSize: () => ModifierConfig;
}

export interface AndroidComposeModifiersBundle extends AndroidComposeLayoutModifiersBundle {
  fillMaxWidth: (fraction?: number) => ModifierConfig;
  fillMaxHeight: (fraction?: number) => ModifierConfig;
  background: (color: ColorValue) => ModifierConfig;
  clip: (shape: BuiltinShape) => ModifierConfig;
  blur: (
    radius: number | BlurRadiusSpec,
    edgeTreatment?: 'rectangle' | 'unbounded',
    alpha?: number,
  ) => ModifierConfig;
  verticalGradient: (stops: BlurGradientStop[]) => BlurRadiusSpec;
  roundedCorner: (radius: number) => BuiltinShape;
}

export interface ProgressiveSheenColors {
  topHighlight: string;
  accentGlow: string;
}

/**
 * Returns subtle layered sheen colors blurred vertically by Compose's `BlurRadiusSpec`
 * inside `FloatingTabBar` so `Modifier.blur(...)` blurs real non-uniform geometry
 * without double-darkening `theme.tabBarBg`.
 */
export function resolveTabBarProgressiveSheenColors(
  theme: Pick<ThemeColors, 'accentLight'>,
  resolvedMode: 'dark' | 'light',
  isChristmasTheme: boolean,
): ProgressiveSheenColors {
  if (isChristmasTheme) {
    return {
      topHighlight: 'rgba(186, 230, 253, 0.24)',
      accentGlow: theme.accentLight,
    };
  }
  return {
    topHighlight:
      resolvedMode === 'light' ? 'rgba(255, 255, 255, 0.55)' : 'rgba(255, 255, 255, 0.14)',
    accentGlow: theme.accentLight,
  };
}

type ComposeUiNamespace = typeof import('@expo/ui/jetpack-compose');
type ComposeModifiersNamespace = typeof import('@expo/ui/jetpack-compose/modifiers');

export function isReactComponentType(candidate: unknown): boolean {
  if (typeof candidate === 'function') return true;
  return typeof candidate === 'object' && candidate !== null && '$$typeof' in candidate;
}

export function pickComponent<T>(candidate: T | undefined): T | null {
  return candidate !== undefined && isReactComponentType(candidate) ? candidate : null;
}

export function pickScaffoldComponent(
  candidate: ComposeListDetailPaneScaffoldComponent | undefined,
): ComposeListDetailPaneScaffoldComponent | null {
  if (!candidate || !isReactComponentType(candidate)) return null;
  if (!isReactComponentType(candidate.ListPane)) return null;
  if (!isReactComponentType(candidate.DetailPane)) return null;
  return candidate;
}

export function extractAndroidComposeUi(
  raw: ComposeUiNamespace | null | undefined,
): AndroidComposeUiBundle | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  return {
    Host: pickComponent(raw.Host),
    Box: pickComponent(raw.Box),
    RNHostView: pickComponent(raw.RNHostView),
    CompositionLocalProvider: pickComponent(raw.CompositionLocalProvider),
    ListDetailPaneScaffold: pickScaffoldComponent(raw.ListDetailPaneScaffold),
  };
}

/**
 * Lazily loads `@expo/ui/jetpack-compose` strictly on Android, returning `null`
 * on iOS, web, or test environments where native Compose views are absent.
 */
export function loadAndroidComposeUi(): AndroidComposeUiBundle | null {
  if (Platform.OS !== 'android') {
    return null;
  }
  try {
    const raw: ComposeUiNamespace | null | undefined = require('@expo/ui/jetpack-compose');
    return extractAndroidComposeUi(raw);
  } catch {
    return null;
  }
}

function hasRequiredModifierFns(raw: ComposeModifiersNamespace): boolean {
  const fns: unknown[] = [
    raw.fillMaxSize,
    raw.fillMaxWidth,
    raw.fillMaxHeight,
    raw.background,
    raw.clip,
    raw.blur,
  ];
  return fns.every((fn) => typeof fn === 'function');
}

function hasRequiredModifierFactories(raw: ComposeModifiersNamespace): boolean {
  if (!raw.BlurRadiusSpec || !raw.Shapes) return false;
  if (typeof raw.BlurRadiusSpec.verticalGradient !== 'function') return false;
  return typeof raw.Shapes.RoundedCorner === 'function';
}

/**
 * Lazily loads layout-only Compose modifiers (`fillMaxSize`) strictly on Android so
 * `AdaptiveSplitLayout` does not depend on blur-specific modifier APIs.
 */
export function loadAndroidComposeLayoutModifiers(): AndroidComposeLayoutModifiersBundle | null {
  if (Platform.OS !== 'android') {
    return null;
  }
  try {
    const raw:
      | ComposeModifiersNamespace
      | null
      | undefined = require('@expo/ui/jetpack-compose/modifiers');
    if (!raw || typeof raw !== 'object') {
      return null;
    }
    if (typeof raw.fillMaxSize !== 'function') {
      return null;
    }
    const { fillMaxSize } = raw;
    return {
      fillMaxSize: () => fillMaxSize(),
    };
  } catch {
    return null;
  }
}

/**
 * Lazily loads `@expo/ui/jetpack-compose/modifiers` strictly on Android, returning `null`
 * on non-Android platforms or environments missing the `BlurRadiusSpec` / `blur` APIs.
 */
export function loadAndroidComposeModifiers(): AndroidComposeModifiersBundle | null {
  if (Platform.OS !== 'android') {
    return null;
  }
  try {
    const raw:
      | ComposeModifiersNamespace
      | null
      | undefined = require('@expo/ui/jetpack-compose/modifiers');
    if (!raw || typeof raw !== 'object') {
      return null;
    }
    if (!hasRequiredModifierFns(raw) || !hasRequiredModifierFactories(raw)) {
      return null;
    }
    const {
      fillMaxSize,
      fillMaxWidth,
      fillMaxHeight,
      background,
      clip,
      blur,
      BlurRadiusSpec,
      Shapes,
    } = raw;
    return {
      fillMaxSize: () => fillMaxSize(),
      fillMaxWidth: (fraction) => fillMaxWidth(fraction),
      fillMaxHeight: (fraction) => fillMaxHeight(fraction),
      background: (color) => background(color),
      clip: (shape) => clip(shape),
      blur: (radius, edgeTreatment, alpha) => blur(radius, edgeTreatment, alpha),
      verticalGradient: (stops) => BlurRadiusSpec.verticalGradient(stops),
      roundedCorner: (radius) => Shapes.RoundedCorner(radius),
    };
  } catch {
    return null;
  }
}
