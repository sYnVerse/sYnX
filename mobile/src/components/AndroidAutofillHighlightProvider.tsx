import React, { createContext, useContext, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { useTheme } from '../context/ThemeContext';
import {
  loadAndroidComposeUi,
  resolveAutofillHighlightColor,
  type ComposeCompositionLocalProviderComponent,
} from '../utils/androidVisualPolish';

const AutofillHighlightColorContext = createContext<string | null>(null);

export interface AndroidAutofillHighlightProviderProps {
  children: ReactNode;
  /**
   * Optional override for tests or custom Compose surfaces. When omitted,
   * the color is derived from `useTheme()` via `resolveAutofillHighlightColor`.
   */
  colorOverride?: string;
  /**
   * Optional injected Compose `CompositionLocalProvider` for unit tests.
   */
  composeProvider?: ComposeCompositionLocalProviderComponent | null;
}

/**
 * Provides a theme-aware Android Compose `autofillHighlightColor` via `@expo/ui`'s
 * `CompositionLocalProvider` so text fields inside Compose `<Host>` trees do not
 * flash Android's harsh yellow autofill highlight. Falls back cleanly to a passthrough
 * on non-Android platforms or when the Compose API is unavailable.
 */
export const AndroidAutofillHighlightProvider: React.FC<AndroidAutofillHighlightProviderProps> = ({
  children,
  colorOverride,
  composeProvider,
}) => {
  const {
    theme,
    resolvedMode,
    isChristmasTheme,
    autofillHighlightColor: themeAutofillHighlightColor,
  } = useTheme();
  const autofillHighlightColor =
    colorOverride ??
    themeAutofillHighlightColor ??
    resolveAutofillHighlightColor(theme, resolvedMode, isChristmasTheme);

  const ProviderComponent =
    composeProvider !== undefined
      ? composeProvider
      : Platform.OS === 'android'
        ? (loadAndroidComposeUi()?.CompositionLocalProvider ?? null)
        : null;

  const content = (
    <AutofillHighlightColorContext.Provider value={autofillHighlightColor}>
      {children}
    </AutofillHighlightColorContext.Provider>
  );

  if (!ProviderComponent) {
    return content;
  }

  return <ProviderComponent values={{ autofillHighlightColor }}>{content}</ProviderComponent>;
};

export function useAutofillHighlightColor(): string | null {
  return useContext(AutofillHighlightColorContext);
}
