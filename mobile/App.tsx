import React, { useCallback, useEffect } from 'react';
import * as Sentry from '@sentry/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { queryClient, asyncStoragePersister } from './src/services/storage';
import { AuthProvider } from './src/context/AuthContext';
import { ThemeProvider } from './src/context/ThemeContext';
import { ToastProvider } from './src/context/ToastContext';
import { BottomTabNavigator, navigationRef } from './src/navigation/BottomTabNavigator';
import { AppAlertModal } from './src/components/AppAlertModal';
import { NativeUpdateGate } from './src/components/NativeUpdateGate';
import { AppLockGate } from './src/components/AppLockGate';
import { startWidgetSyncService } from './src/services/widgetSync';
import { startWearSyncService } from './src/services/wearSync';
import { registerWearBackgroundSyncTask } from './src/services/wearBackgroundTask';
import { startCalendarReconcileService } from './src/services/calendarReconcile';
import { startNotificationResponseService } from './src/services/notifications';
import {
  registerWidgetBackgroundSync,
  registerWidgetHeadlessSyncTask,
} from './src/services/widgetBackgroundTask';
import { subscribeAppOrientation } from './src/services/screenOrientation';
import {
  loadTimeFormatPreference,
  startSystemTimeFormatListener,
} from './src/services/timeFormatPreferences';
import { scrubBreadcrumb, scrubEvent } from './src/shared/sentry-scrub';
import {
  startPeriodicUpdateService,
  useUpdatesBridge,
  checkNativeAppUpdate,
} from './src/services/updates';

const sentryDsn = process.env.EXPO_PUBLIC_SENTRY_DSN;

registerWearBackgroundSyncTask();
registerWidgetHeadlessSyncTask();

export const navigationIntegration = Sentry.reactNavigationIntegration({
  enableTimeToInitialDisplay: true,
});

if (sentryDsn) {
  Sentry.init({
    dsn: sentryDsn,
    enabled: Boolean(sentryDsn),
    // @sentry/react-native@8.41.0 omits `dataCollection` and uses `sendDefaultPii`.
    sendDefaultPii: false,
    tracesSampleRate: __DEV__ ? 1.0 : 0.1,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    integrations: [navigationIntegration],
    beforeBreadcrumb: scrubBreadcrumb,
    beforeSend: scrubEvent,
  });
}

function UpdatesBridge() {
  useUpdatesBridge();
  return null;
}

function App() {
  useEffect(() => {
    const unsubWidgets = startWidgetSyncService(queryClient);
    const unsubWear = startWearSyncService(queryClient);
    const unsubCalendar = startCalendarReconcileService(queryClient);
    const unsubNotifications = startNotificationResponseService(queryClient);
    const unsubUpdates = startPeriodicUpdateService();
    registerWidgetBackgroundSync().catch(() => {});
    const unsubOrientation = subscribeAppOrientation();
    // Evaluate the native floor promptly so the full-screen gate can appear before the shell.
    checkNativeAppUpdate().catch(() => {});
    loadTimeFormatPreference().catch(() => {});
    const unsubTimeFormat = startSystemTimeFormatListener();
    return () => {
      unsubWidgets();
      unsubWear();
      unsubCalendar();
      unsubNotifications();
      unsubUpdates();
      unsubOrientation();
      unsubTimeFormat();
    };
  }, []);

  const handleNavigationReady = useCallback(() => {
    if (sentryDsn) {
      navigationIntegration.registerNavigationContainer(navigationRef);
    }
  }, []);

  return (
    <SafeAreaProvider>
      <UpdatesBridge />
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{ persister: asyncStoragePersister }}
      >
        <ThemeProvider>
          <ToastProvider>
            <AuthProvider>
              <NativeUpdateGate />
              <AppLockGate />
              <BottomTabNavigator onNavigationReady={handleNavigationReady} />
              <AppAlertModal />
            </AuthProvider>
          </ToastProvider>
        </ThemeProvider>
      </PersistQueryClientProvider>
    </SafeAreaProvider>
  );
}

export default Sentry.wrap(App);
