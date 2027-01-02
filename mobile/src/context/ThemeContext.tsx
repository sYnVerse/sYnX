import React, {
  createContext,
  useCallback,
  useContext,
  useState,
  useEffect,
  ReactNode,
  useMemo,
} from 'react';
import {
  AccessibilityInfo,
  AppState,
  Appearance,
  ColorSchemeName,
  useColorScheme,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { StatusBar } from 'expo-status-bar';
import { ThemeMode, ThemeColors, darkTheme, lightTheme, christmasTheme } from '../theme/theme';
import { resolveThemeMode } from '../shared';
import { resolveAutofillHighlightColor } from '../utils/androidVisualPolish';

interface ThemeContextType {
  /** Stored preference: dark | light | system | christmas */
  themeMode: ThemeMode;
  /** Resolved light/dark used for status bar & blur tint */
  resolvedMode: 'dark' | 'light';
  theme: ThemeColors;
  /** Theme-aware Android Compose `autofillHighlightColor` derived from `theme`. */
  autofillHighlightColor: string;
  setThemeMode: (mode: ThemeMode) => void;
  hapticsEnabled: boolean;
  setHapticsEnabled: (enabled: boolean) => void;
  isChristmasTheme: boolean;
  festiveAnimationsEnabled: boolean;
  setFestiveAnimationsEnabled: (enabled: boolean) => void;
  reduceMotionEnabled: boolean;
  reduceTransparencyEnabled: boolean;
  festiveAnimationsActive: boolean;
  isAppActive: boolean;
  taskCompletedSeq: number;
  notifyTaskCompleted: () => void;
}

export const DEFAULT_THEME_MODE: ThemeMode = 'system';

const STORAGE_KEY_THEME = 'SYNX_THEME_MODE';
const STORAGE_KEY_HAPTICS = 'SYNX_HAPTICS_ENABLED';
const STORAGE_KEY_FESTIVE_ANIMATIONS = 'SYNX_FESTIVE_ANIMATIONS';

const ThemeContext = createContext<ThemeContextType>({
  themeMode: DEFAULT_THEME_MODE,
  resolvedMode: 'dark',
  theme: darkTheme,
  autofillHighlightColor: resolveAutofillHighlightColor(darkTheme, 'dark', false),
  setThemeMode: () => {},
  hapticsEnabled: true,
  setHapticsEnabled: () => {},
  isChristmasTheme: false,
  festiveAnimationsEnabled: true,
  setFestiveAnimationsEnabled: () => {},
  reduceMotionEnabled: false,
  reduceTransparencyEnabled: false,
  festiveAnimationsActive: false,
  isAppActive: true,
  taskCompletedSeq: 0,
  notifyTaskCompleted: () => {},
});

function subscribeAccessibilityFlag(
  readInitial: (() => Promise<boolean>) | undefined,
  eventName: 'reduceMotionChanged' | 'reduceTransparencyChanged',
  onChange: (enabled: boolean) => void,
): () => void {
  let mounted = true;
  if (typeof readInitial === 'function') {
    readInitial()
      .then((enabled) => {
        if (mounted) onChange(enabled);
      })
      .catch(() => {});
  }
  const sub =
    typeof AccessibilityInfo?.addEventListener === 'function'
      ? AccessibilityInfo.addEventListener(eventName, onChange)
      : null;
  return () => {
    mounted = false;
    sub?.remove?.();
  };
}

export const ThemeProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const hookScheme = useColorScheme();
  const [appearanceScheme, setAppearanceScheme] = useState<ColorSchemeName | null | undefined>(() =>
    Appearance.getColorScheme(),
  );
  const [themeMode, setThemeModeState] = useState<ThemeMode>(DEFAULT_THEME_MODE);
  const [hapticsEnabled, setHapticsEnabledState] = useState<boolean>(true);
  const [festiveAnimationsEnabled, setFestiveAnimationsEnabledState] = useState<boolean>(true);
  const [reduceMotionEnabled, setReduceMotionEnabled] = useState<boolean>(false);
  const [reduceTransparencyEnabled, setReduceTransparencyEnabled] = useState<boolean>(false);
  const [isAppActive, setIsAppActive] = useState<boolean>(() => AppState.currentState === 'active');
  const [taskCompletedSeq, setTaskCompletedSeq] = useState<number>(0);

  // Re-check system appearance on foreground resume (#176) and appearance broadcasts
  useEffect(() => {
    const appearanceSub = Appearance.addChangeListener(({ colorScheme }) => {
      if (colorScheme) {
        setAppearanceScheme(colorScheme);
      }
    });

    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      setIsAppActive(nextState === 'active');
      if (nextState === 'active') {
        const current = Appearance.getColorScheme();
        if (current) {
          setAppearanceScheme(current);
        }
        // Delayed check to catch any asynchronous Android configuration updates after onResume
        timeoutId = setTimeout(() => {
          const delayed = Appearance.getColorScheme();
          if (delayed) {
            setAppearanceScheme(delayed);
          }
        }, 150);
      }
    });

    return () => {
      appearanceSub.remove();
      appStateSub.remove();
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, []);

  useEffect(() => {
    const unsubMotion = subscribeAccessibilityFlag(
      typeof AccessibilityInfo?.isReduceMotionEnabled === 'function'
        ? () => AccessibilityInfo.isReduceMotionEnabled()
        : undefined,
      'reduceMotionChanged',
      setReduceMotionEnabled,
    );
    const unsubTransparency = subscribeAccessibilityFlag(
      typeof AccessibilityInfo?.isReduceTransparencyEnabled === 'function'
        ? () => AccessibilityInfo.isReduceTransparencyEnabled()
        : undefined,
      'reduceTransparencyChanged',
      setReduceTransparencyEnabled,
    );
    return () => {
      unsubMotion();
      unsubTransparency();
    };
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const savedTheme = await AsyncStorage.getItem(STORAGE_KEY_THEME);
        if (
          savedTheme === 'light' ||
          savedTheme === 'dark' ||
          savedTheme === 'system' ||
          savedTheme === 'christmas'
        ) {
          setThemeModeState(savedTheme);
        }
        const savedHaptics = await AsyncStorage.getItem(STORAGE_KEY_HAPTICS);
        if (savedHaptics !== null) {
          setHapticsEnabledState(savedHaptics === 'true');
        }
        const savedFestive = await AsyncStorage.getItem(STORAGE_KEY_FESTIVE_ANIMATIONS);
        if (savedFestive !== null) {
          setFestiveAnimationsEnabledState(savedFestive !== 'false');
        }
      } catch (e) {
        console.error('Failed to load theme context', e);
      }
    })();
  }, []);

  const setThemeMode = useCallback(async (mode: ThemeMode) => {
    setThemeModeState(mode);
    try {
      await AsyncStorage.setItem(STORAGE_KEY_THEME, mode);
    } catch (e) {
      console.error('Failed to save theme mode', e);
    }
  }, []);

  const setHapticsEnabled = useCallback(async (enabled: boolean) => {
    setHapticsEnabledState(enabled);
    try {
      await AsyncStorage.setItem(STORAGE_KEY_HAPTICS, String(enabled));
    } catch (e) {
      console.error('Failed to save haptics preference', e);
    }
  }, []);

  const setFestiveAnimationsEnabled = useCallback(async (enabled: boolean) => {
    setFestiveAnimationsEnabledState(enabled);
    try {
      await AsyncStorage.setItem(STORAGE_KEY_FESTIVE_ANIMATIONS, String(enabled));
    } catch (e) {
      console.error('Failed to save festive animations preference', e);
    }
  }, []);

  const isChristmasTheme = themeMode === 'christmas';
  const festiveAnimationsActive =
    isChristmasTheme && festiveAnimationsEnabled && !reduceMotionEnabled;

  const notifyTaskCompleted = useCallback(() => {
    if (festiveAnimationsActive) {
      setTaskCompletedSeq((seq) => seq + 1);
    }
  }, [festiveAnimationsActive]);

  const resolvedMode = useMemo(
    () =>
      resolveThemeMode(themeMode, appearanceScheme ?? hookScheme ?? Appearance.getColorScheme()),
    [themeMode, appearanceScheme, hookScheme],
  );

  const theme = isChristmasTheme
    ? christmasTheme
    : resolvedMode === 'light'
      ? lightTheme
      : darkTheme;

  const autofillHighlightColor = useMemo(
    () => resolveAutofillHighlightColor(theme, resolvedMode, isChristmasTheme),
    [theme, resolvedMode, isChristmasTheme],
  );

  return (
    <ThemeContext.Provider
      value={{
        themeMode,
        resolvedMode,
        theme,
        autofillHighlightColor,
        setThemeMode,
        hapticsEnabled,
        setHapticsEnabled,
        isChristmasTheme,
        festiveAnimationsEnabled,
        setFestiveAnimationsEnabled,
        reduceMotionEnabled,
        reduceTransparencyEnabled,
        festiveAnimationsActive,
        isAppActive,
        taskCompletedSeq,
        notifyTaskCompleted,
      }}
    >
      <StatusBar style={resolvedMode === 'light' ? 'dark' : 'light'} animated />
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => useContext(ThemeContext);
