import { useSyncExternalStore } from 'react';

export const CHRISTMAS_THEME_ID = 'christmas';
export const SYSTEM_THEME_ID = 'system';
export const DEFAULT_WEB_THEME = SYSTEM_THEME_ID;
export const FESTIVE_ANIMATIONS_STORAGE_KEY = 'synx_festive_animations';

export function resolveWebTheme(storedTheme: string | null | undefined): string {
  return storedTheme || DEFAULT_WEB_THEME;
}

export function resolveEffectiveWebTheme(theme: string, prefersDark: boolean): string {
  if (theme === SYSTEM_THEME_ID) {
    return prefersDark ? 'midnight' : 'pastel';
  }
  return theme;
}

export const WINTER_NIGHT_PALETTE = {
  background: '#09141C',
  card: '#122533',
  icyBorder: 'rgba(186, 230, 253, 0.16)',
  accentPrimary: '#E11D48',
  accentSecondary: '#DC2626',
  success: '#16A34A',
  gold: '#F59E0B',
} as const;

export interface SnowflakeSpec {
  id: number;
  leftPercent: number;
  sizePx: number;
  durationSec: number;
  delaySec: number;
  opacity: number;
  swayPx: number;
}

export const CHRISTMAS_SNOWFLAKES: readonly SnowflakeSpec[] = Array.from(
  { length: 28 },
  (_, i) => ({
    id: i,
    leftPercent: Number((((i * 37 + 11) % 97) + 1.5).toFixed(1)),
    sizePx: 3 + (i % 4) * 1.5,
    durationSec: 8.5 + (i % 6) * 1.7,
    delaySec: -((i * 1.9) % 12),
    opacity: Number((0.28 + (i % 5) * 0.11).toFixed(2)),
    swayPx: (i % 2 === 0 ? 1 : -1) * (8 + (i % 4) * 4),
  }),
);

export interface SparkleSpec {
  id: number;
  xPx: number;
  yPx: number;
  color: string;
  sizePx: number;
  delayMs: number;
}

export const CHECKOFF_SPARKLES: readonly SparkleSpec[] = [
  { id: 0, xPx: -13, yPx: -12, color: '#F59E0B', sizePx: 7, delayMs: 0 },
  { id: 1, xPx: 14, yPx: -11, color: '#BAE6FD', sizePx: 6, delayMs: 30 },
  { id: 2, xPx: -12, yPx: 13, color: '#E0F2FE', sizePx: 6, delayMs: 45 },
  { id: 3, xPx: 13, yPx: 12, color: '#FBBF24', sizePx: 7, delayMs: 20 },
];

export function resolveFestiveAnimationsEnabled(storedValue: string | null): boolean {
  return storedValue !== 'false';
}

export function shouldRunFestiveAnimations({
  theme,
  festiveAnimationsEnabled,
  prefersReducedMotion,
  isDocumentHidden = false,
}: {
  theme: string;
  festiveAnimationsEnabled: boolean;
  prefersReducedMotion: boolean;
  isDocumentHidden?: boolean;
}): boolean {
  return (
    theme === CHRISTMAS_THEME_ID &&
    festiveAnimationsEnabled &&
    !prefersReducedMotion &&
    !isDocumentHidden
  );
}

const subscribeReducedMotion = (onStoreChange: () => void) => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', onStoreChange);
    return () => mq.removeEventListener('change', onStoreChange);
  }
  mq.addListener(onStoreChange);
  return () => mq.removeListener(onStoreChange);
};

const getReducedMotionSnapshot = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;

const getFalseServerSnapshot = () => false;

export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    getFalseServerSnapshot,
  );
}

const subscribeDocumentHidden = (onStoreChange: () => void) => {
  if (typeof document === 'undefined') {
    return () => {};
  }
  document.addEventListener('visibilitychange', onStoreChange);
  return () => document.removeEventListener('visibilitychange', onStoreChange);
};

const subscribeDarkMode = (onStoreChange: () => void) => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mq = window.matchMedia('(prefers-color-scheme: light)');
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', onStoreChange);
    return () => mq.removeEventListener('change', onStoreChange);
  }
  mq.addListener(onStoreChange);
  return () => mq.removeListener(onStoreChange);
};

const getDarkModeSnapshot = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? !window.matchMedia('(prefers-color-scheme: light)').matches
    : true;

const getTrueServerSnapshot = () => true;

export function usePrefersDarkMode(): boolean {
  return useSyncExternalStore(subscribeDarkMode, getDarkModeSnapshot, getTrueServerSnapshot);
}

const getDocumentHiddenSnapshot = () => (typeof document !== 'undefined' ? document.hidden : false);

export function useDocumentHidden(): boolean {
  return useSyncExternalStore(
    subscribeDocumentHidden,
    getDocumentHiddenSnapshot,
    getFalseServerSnapshot,
  );
}
