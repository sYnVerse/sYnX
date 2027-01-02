import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type AppStateStatus,
} from 'react-native';
import { Lock } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import {
  authenticateAppLock,
  getAppLockAvailability,
  getAppLockEnabled,
  getAppLockGateSubtitle,
  isAppLockPaused,
  shouldLockOnForeground,
  subscribeAppLockEnabled,
  type AppLockAuthMethod,
} from '../services/appLock';
import { spacing, typography } from '../theme/theme';

export interface AppLockTestState {
  locked: boolean;
  error?: string | null;
  authMethod?: AppLockAuthMethod;
  onUnlock?: () => void;
}

interface AppLockGateProps {
  /** Optional override for lock state (primarily for unit testing) */
  testState?: AppLockTestState;
}

function useAppLockPreferenceAndMethod(
  testState: AppLockTestState | undefined,
  onDisabled: () => void,
) {
  const [appLockEnabled, setAppLockEnabled] = useState(false);
  const [appLockLoaded, setAppLockLoaded] = useState(false);
  const [appLockAuthMethod, setAppLockAuthMethod] = useState<AppLockAuthMethod | undefined>(
    undefined,
  );

  useEffect(() => {
    if (testState) return undefined;
    let active = true;

    getAppLockEnabled()
      .then((enabled) => {
        if (!active) return;
        setAppLockEnabled(enabled);
        setAppLockLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        setAppLockEnabled(false);
        setAppLockLoaded(true);
      });

    getAppLockAvailability()
      .then((availability) => {
        if (!active) return;
        setAppLockAuthMethod(availability.authMethod);
      })
      .catch(() => {});

    const unsubscribe = subscribeAppLockEnabled((enabled) => {
      setAppLockEnabled(enabled);
      if (!enabled) onDisabled();
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [onDisabled, testState]);

  return { appLockEnabled, appLockLoaded, appLockAuthMethod };
}

/**
 * Full-screen, non-dismissable biometric/device-credential lock overlay.
 */
export const AppLockGate: React.FC<AppLockGateProps> = ({ testState }) => {
  const { user, token, isLoading } = useAuth();
  const { theme, hapticsEnabled } = useTheme();
  const isAuthenticated = Boolean(token || user);

  const [isLocked, setIsLocked] = useState(false);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const backgroundedAtRef = useRef<number | null>(null);
  const isAuthenticatingRef = useRef(false);
  const coldLaunchHandledRef = useRef(false);

  const handleDisabled = useCallback(() => {
    setIsLocked(false);
    setAuthError(null);
  }, []);

  const { appLockEnabled, appLockLoaded, appLockAuthMethod } = useAppLockPreferenceAndMethod(
    testState,
    handleDisabled,
  );

  const promptUnlock = useCallback(async () => {
    if (testState) {
      testState.onUnlock?.();
      return;
    }
    if (isAuthenticatingRef.current) return;

    isAuthenticatingRef.current = true;
    setIsAuthenticating(true);
    setAuthError(null);
    try {
      const result = await authenticateAppLock('Unlock sYnX', { intent: 'unlock' });
      if (result.success) {
        setIsLocked(false);
        setAuthError(null);
      } else {
        setAuthError(result.error || 'Authentication cancelled');
      }
    } finally {
      isAuthenticatingRef.current = false;
      setIsAuthenticating(false);
    }
  }, [testState]);

  useEffect(() => {
    if (testState) return;
    if (!isAuthenticated) {
      backgroundedAtRef.current = null;
    }
  }, [isAuthenticated, testState]);

  useEffect(() => {
    if (testState) return undefined;
    if (!appLockLoaded || isLoading || coldLaunchHandledRef.current) return undefined;
    coldLaunchHandledRef.current = true;

    if (appLockEnabled && isAuthenticated && !isAppLockPaused()) {
      let cancelled = false;
      queueMicrotask(() => {
        if (cancelled) return;
        setIsLocked(true);
        void promptUnlock();
      });
      return () => {
        cancelled = true;
      };
    }
    return undefined;
  }, [appLockEnabled, appLockLoaded, isAuthenticated, isLoading, promptUnlock, testState]);

  useEffect(() => {
    if (testState) return undefined;

    const handleAppStateChange = (nextState: AppStateStatus) => {
      if (nextState === 'background') {
        backgroundedAtRef.current = !isAppLockPaused() ? Date.now() : null;
        return;
      }

      if (nextState === 'active') {
        const backgroundedAt = backgroundedAtRef.current;
        backgroundedAtRef.current = null;

        if (
          shouldLockOnForeground({
            enabled: appLockEnabled,
            isAuthenticated,
            isPaused: isAppLockPaused(),
            backgroundedAt,
            now: Date.now(),
          })
        ) {
          setIsLocked(true);
          void promptUnlock();
        }
      }
    };

    const subscription = AppState.addEventListener('change', handleAppStateChange);
    return () => {
      subscription.remove();
    };
  }, [appLockEnabled, isAuthenticated, promptUnlock, testState]);

  const effectiveLocked = testState
    ? testState.locked
    : isLocked && isAuthenticated && appLockEnabled;
  const effectiveError = testState ? (testState.error ?? null) : authError;
  const effectiveAuthMethod = testState ? testState.authMethod : appLockAuthMethod;

  if (!effectiveLocked) {
    return null;
  }

  const handleUnlockPress = () => {
    if (hapticsEnabled && Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    }
    void promptUnlock();
  };

  return (
    <Modal
      visible={effectiveLocked}
      animationType="fade"
      presentationStyle="fullScreen"
      statusBarTranslucent
      onRequestClose={() => {
        // Non-dismissable: ignore Android back
      }}
    >
      <View
        style={[styles.gate, { backgroundColor: theme.bg }]}
        accessibilityLabel="sYnX is locked"
        testID="app-lock-gate"
      >
        <View style={[styles.iconWrap, { backgroundColor: theme.accentLight }]}>
          <Lock size={40} color={theme.accent} />
        </View>
        <Text style={[styles.title, { color: theme.textPrimary }]}>sYnX is locked</Text>
        <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
          {getAppLockGateSubtitle(effectiveAuthMethod)}
        </Text>
        {effectiveError ? (
          <Text style={[styles.errorText, { color: theme.danger }]} testID="app-lock-error">
            {effectiveError}
          </Text>
        ) : null}
        <TouchableOpacity
          style={[
            styles.button,
            { backgroundColor: theme.accent, opacity: isAuthenticating ? 0.7 : 1 },
          ]}
          onPress={handleUnlockPress}
          disabled={!testState && isAuthenticating}
          accessibilityRole="button"
          accessibilityLabel="Unlock sYnX"
          testID="app-lock-unlock-btn"
        >
          <Text style={styles.buttonText}>Unlock</Text>
        </TouchableOpacity>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  gate: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
  },
  iconWrap: {
    width: 80,
    height: 80,
    borderRadius: 40,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: spacing.lg,
  },
  title: {
    fontSize: typography.xl,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: spacing.sm,
  },
  subtitle: {
    fontSize: typography.sm,
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: spacing.lg,
    maxWidth: 360,
  },
  errorText: {
    fontSize: typography.xs,
    textAlign: 'center',
    marginBottom: spacing.md,
    maxWidth: 320,
  },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: 12,
    minWidth: 160,
  },
  buttonText: {
    color: '#FFFFFF',
    fontSize: typography.sm,
    fontWeight: '700',
  },
});
