import React, { useEffect } from "react";
import * as Sentry from "@sentry/react-native";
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

const sentryDsn = process.env.EXPO_PUBLIC_SENTRY_DSN;

const SENSITIVE_KEY_PATTERN =
  /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|x-csrf-token|x-synx-client-id|x-guest-id|x-guest-session|access_?token|refresh_?token|id_?token|csrf_?token|session_?token|device_?token|token|client_?secret|secret|password|email|phone|phone_?number|title|text|content|description|note|notes|body|task|tasks|todo|todos|subtask|subtasks|item|items|list|list_?title|list_?name|checklist|comment|comments|payload|search|query)$/i;

const SENSITIVE_BREADCRUMB_DATA_KEYS =
  /^(cookies|headers|request_?headers|response_?headers|body|data|request_?body|response_?body|query|query_?string|search|params|arguments|args|input|output|title|text|content|description|note|notes|task|tasks|todo|todos|list_?title|list_?name)$/i;

const URL_DATA_KEYS = /^(url|from|to|http\.url|url\.full|href)$/i;

const SENSITIVE_VALUE_PATTERNS: RegExp[] = [
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
];

function stripUrlQueryAndHash(raw: string): string {
  const queryIdx = raw.indexOf("?");
  const hashIdx = raw.indexOf("#");
  let end = raw.length;
  if (queryIdx !== -1 && queryIdx < end) end = queryIdx;
  if (hashIdx !== -1 && hashIdx < end) end = hashIdx;
  return raw.slice(0, end);
}

function scrubString(value: string): string {
  let out = value.replace(/https?:\/\/[^\s"'<>?#]+[?#][^\s"'<>]*/gi, (match) =>
    stripUrlQueryAndHash(match),
  );
  for (const pattern of SENSITIVE_VALUE_PATTERNS) {
    out = out.replace(pattern, "[Filtered]");
  }
  return out;
}

function scrubSensitiveValue(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) return value;
  if (typeof value === "string") return scrubString(value);
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => scrubSensitiveValue(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = "[Filtered]";
    } else if (URL_DATA_KEYS.test(key) && typeof entry === "string") {
      out[key] = scrubString(stripUrlQueryAndHash(entry));
    } else {
      out[key] = scrubSensitiveValue(entry, depth + 1);
    }
  }
  return out;
}

function scrubBreadcrumb(breadcrumb: Sentry.Breadcrumb): Sentry.Breadcrumb {
  const next: Sentry.Breadcrumb = { ...breadcrumb };
  if (next.message) {
    next.message = scrubString(next.message);
  }
  if (next.data) {
    const cleanData: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(next.data)) {
      if (SENSITIVE_BREADCRUMB_DATA_KEYS.test(key) || SENSITIVE_KEY_PATTERN.test(key)) {
        cleanData[key] = "[Filtered]";
      } else if (URL_DATA_KEYS.test(key) && typeof entry === "string") {
        cleanData[key] = scrubString(stripUrlQueryAndHash(entry));
      } else {
        cleanData[key] = scrubSensitiveValue(entry);
      }
    }
    next.data = cleanData;
  }
  return next;
}

if (sentryDsn) {
  Sentry.init({
    dsn: sentryDsn,
    enabled: Boolean(sentryDsn),
    // @sentry/react-native@8.41.0 omits `dataCollection` and uses `sendDefaultPii`.
    sendDefaultPii: false,
    enableLogs: true,
    tracesSampleRate: __DEV__ ? 1.0 : 0.1,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    beforeBreadcrumb: scrubBreadcrumb,
    beforeSend(event) {
      delete event.user;
      if (event.message) {
        event.message = scrubString(event.message);
      }
      if (event.exception?.values) {
        event.exception.values = event.exception.values.map((ex) => ({
          ...ex,
          ...(ex.value ? { value: scrubString(ex.value) } : {}),
        }));
      }
      if (event.request) {
        delete event.request.cookies;
        delete event.request.data;
        delete event.request.query_string;
        delete event.request.headers;
        if (event.request.url) {
          event.request.url = scrubString(stripUrlQueryAndHash(event.request.url));
        }
      }
      if (event.extra) {
        event.extra = scrubSensitiveValue(event.extra) as Record<string, unknown>;
      }
      if (event.contexts) {
        event.contexts = scrubSensitiveValue(event.contexts) as typeof event.contexts;
      }
      if (event.tags) {
        event.tags = scrubSensitiveValue(event.tags) as typeof event.tags;
      }
      if (event.breadcrumbs) {
        event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb);
      }
      return event;
    },
  });
}

function UpdatesBridge() {
  useUpdatesBridge();
  return null;
}

function App() {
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

export default Sentry.wrap(App);
