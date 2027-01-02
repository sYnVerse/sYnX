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
import { useToast } from '../context/ToastContext';
import {
  authenticateAppLock,
  getAppLockAvailability,
  getAppLockEnabled,
  getAppLockGateSubtitle,
  isAppLockPaused,
  shouldLockOnForeground,
  subscribeAppLockEnabled,
  type AppLockAuthMethod,
  type AppLockAuthResult,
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
  const activeRef = useRef(true);

  const refreshAvailability = useCallback(() => {
    getAppLockAvailability()
      .then((availability) => {
        if (!activeRef.current) return;
        setAppLockAuthMethod(availability.authMethod);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (testState) return undefined;
    activeRef.current = true;

    getAppLockEnabled()
      .then((enabled) => {
        if (!activeRef.current) return;
        setAppLockEnabled(enabled);
        setAppLockLoaded(true);
      })
      .catch(() => {
        if (!activeRef.current) return;
        setAppLockEnabled(false);
        setAppLockLoaded(true);
      });

    refreshAvailability();

    const unsubscribe = subscribeAppLockEnabled((enabled) => {
      setAppLockEnabled(enabled);
      if (!enabled) onDisabled();
    });

    return () => {
      activeRef.current = false;
      unsubscribe();
    };
  }, [onDisabled, refreshAvailability, testState]);

  return { appLockEnabled, appLockLoaded, appLockAuthMethod, refreshAvailability };
}

function applyUnlockOutcome(
  result: AppLockAuthResult,
  handlers: {
    setIsLocked: (v: boolean) => void;
    setAuthError: (v: string | null) => void;
    showToast: (msg: string, tone?: 'error' | 'success' | 'info') => void;
  },
): void {
  if (result.success) {
    handlers.setIsLocked(false);
    handlers.setAuthError(null);
    if (result.recovered && result.error) {
      handlers.showToast(result.error, 'info');
    }
    return;
  }
  handlers.setAuthError(result.error || 'Authentication cancelled');
}

function useAppLockAppStateEffect(params: {
  testState: AppLockTestState | undefined;
  appLockEnabled: boolean;
  isAuthenticated: boolean;
  backgroundedAtRef: React.MutableRefObject<number | null>;
  refreshAvailability: () => void;
  onLockAndPrompt: () => void;
}): void {
  const {
    testState,
    appLockEnabled,
    isAuthenticated,
    backgroundedAtRef,
    refreshAvailability,
    onLockAndPrompt,
  } = params;

  useEffect(() => {
    if (testState) return undefined;

    const handleAppStateChange = (nextState: AppStateStatus) => {
      if (nextState === 'background') {
        backgroundedAtRef.current = !isAppLockPaused() ? Date.now() : null;
        return;
      }
      if (nextState !== 'active') return;

      refreshAvailability();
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
        onLockAndPrompt();
      }
    };

    const subscription = AppState.addEventListener('change', handleAppStateChange);
    return () => {
      subscription.remove();
    };
  }, [
    appLockEnabled,
    backgroundedAtRef,
    isAuthenticated,
    onLockAndPrompt,
    refreshAvailability,
    testState,
  ]);
}

/**
 * Full-screen, non-dismissable biometric/device-credential lock overlay.
 */
export const AppLockGate: React.FC<AppLockGateProps> = ({ testState }) => {
  const { user, token, isLoading } = useAuth();
  const { theme, hapticsEnabled } = useTheme();
  const { showToast } = useToast();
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

  const { appLockEnabled, appLockLoaded, appLockAuthMethod, refreshAvailability } =
    useAppLockPreferenceAndMethod(testState, handleDisabled);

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
      applyUnlockOutcome(result, { setIsLocked, setAuthError, showToast });
    } finally {
      isAuthenticatingRef.current = false;
      setIsAuthenticating(false);
    }
  }, [showToast, testState]);

  const lockAndPrompt = useCallback(() => {
    setIsLocked(true);
    void promptUnlock();
  }, [promptUnlock]);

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

    if (!appLockEnabled || !isAuthenticated || isAppLockPaused()) return undefined;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) lockAndPrompt();
    });
    return () => {
      cancelled = true;
    };
  }, [appLockEnabled, appLockLoaded, isAuthenticated, isLoading, lockAndPrompt, testState]);

  useAppLockAppStateEffect({
    testState,
    appLockEnabled,
    isAuthenticated,
    backgroundedAtRef,
    refreshAvailability,
    onLockAndPrompt: lockAndPrompt,
  });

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
