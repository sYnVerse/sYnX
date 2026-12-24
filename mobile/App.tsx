import React, { useEffect } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { queryClient, asyncStoragePersister } from "./src/services/storage";
import { AuthProvider } from "./src/context/AuthContext";
import { ThemeProvider } from "./src/context/ThemeContext";
import { ToastProvider } from "./src/context/ToastContext";
import { BottomTabNavigator } from "./src/navigation/BottomTabNavigator";
import { AppAlertModal } from "./src/components/AppAlertModal";
import { NativeUpdateGate } from "./src/components/NativeUpdateGate";
import { AppLockGate } from "./src/components/AppLockGate";
import { startWidgetSyncService } from "./src/services/widgetSync";
import { startCalendarReconcileService } from "./src/services/calendarReconcile";
import { startNotificationResponseService } from "./src/services/notifications";
import { registerWidgetBackgroundSync } from "./src/services/widgetBackgroundTask";
import { subscribeAppOrientation } from "./src/services/screenOrientation";
import {
  loadTimeFormatPreference,
  startSystemTimeFormatListener,
} from "./src/services/timeFormatPreferences";
import {
  startPeriodicUpdateService,
  useUpdatesBridge,
  checkNativeAppUpdate,
} from "./src/services/updates";

function UpdatesBridge() {
  useUpdatesBridge();
  return null;
}

export default function App() {
  useEffect(() => {
    const unsubWidgets = startWidgetSyncService(queryClient);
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
      unsubCalendar();
      unsubNotifications();
      unsubUpdates();
      unsubOrientation();
      unsubTimeFormat();
    };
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
              <BottomTabNavigator />
              <AppAlertModal />
            </AuthProvider>
          </ToastProvider>
        </ThemeProvider>
      </PersistQueryClientProvider>
    </SafeAreaProvider>
  );
}
