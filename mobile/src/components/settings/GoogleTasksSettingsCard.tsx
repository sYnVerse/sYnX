import React, { useCallback, useEffect, useState } from "react";
import { View, Text, Switch, TouchableOpacity, Linking, ActivityIndicator } from "react-native";
import { RefreshCw, ExternalLink, Info, Check } from "lucide-react-native";
import { useTheme } from "../../context/ThemeContext";
import { useToast } from "../../context/ToastContext";
import { showAppAlert } from "../../utils/appAlert";
import { callMobileApi } from "../../api/callMobileApi";
import { API_BASE_URL } from "../../api/client";
import { API_ENDPOINTS, type GoogleTasksStatus } from "../../shared";
import { settingsStyles as styles } from "./settingsStyles";

function formatSyncTime(epochMs: number | null): string {
  if (!epochMs) return "Never";
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(epochMs));
  } catch {
    return "Recently";
  }
}

export interface GoogleTasksSettingsCardProps {
  triggerImpact: () => void;
}

export const GoogleTasksSettingsCard: React.FC<GoogleTasksSettingsCardProps> = ({
  triggerImpact,
}) => {
  const { theme } = useTheme();
  const { showToast } = useToast();
  const [status, setStatus] = useState<GoogleTasksStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const loadStatus = useCallback(async () => {
    try {
      const res = await callMobileApi<GoogleTasksStatus>(API_ENDPOINTS.googleTasks.status());
      setStatus(res.data);
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    callMobileApi<GoogleTasksStatus>(API_ENDPOINTS.googleTasks.status())
      .then((res) => {
        if (active) setStatus(res.data);
      })
      .catch(() => {
        if (active) setStatus(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleOpenConnect = useCallback(() => {
    triggerImpact();
    const connectPath = API_ENDPOINTS.googleTasks.connect("source=mobile").path;
    const url = `${API_BASE_URL.replace(/\/$/, "")}${connectPath}`;
    void Linking.openURL(url).catch(() => {
      showToast("Couldn't open browser to connect Google Tasks", "error");
    });
  }, [showToast, triggerImpact]);

  const handleOpenPrivacy = useCallback(() => {
    const url = `${API_BASE_URL.replace(/\/$/, "")}/privacy#google-tasks`;
    void Linking.openURL(url).catch(() => {});
  }, []);

  const handleToggleGlobal = useCallback(
    async (enabled: boolean) => {
      triggerImpact();
      setBusy(true);
      try {
        const res = await callMobileApi<GoogleTasksStatus>(
          API_ENDPOINTS.googleTasks.settings(),
          { syncEnabled: enabled }
        );
        setStatus(res.data);
        showToast(enabled ? "Google Tasks sync enabled" : "Google Tasks sync paused", "info");
      } catch {
        showToast("Couldn't update Google Tasks sync", "error");
      } finally {
        setBusy(false);
      }
    },
    [showToast, triggerImpact]
  );

  const handleToggleList = useCallback(
    async (listId: string, enabled: boolean) => {
      triggerImpact();
      setBusy(true);
      try {
        const res = await callMobileApi<GoogleTasksStatus>(
          API_ENDPOINTS.googleTasks.settings(),
          { listSync: { listId, enabled } }
        );
        setStatus(res.data);
      } catch {
        showToast("Couldn't update list sync setting", "error");
      } finally {
        setBusy(false);
      }
    },
    [showToast, triggerImpact]
  );

  const handleSyncNow = useCallback(async () => {
    triggerImpact();
    setBusy(true);
    try {
      await callMobileApi(API_ENDPOINTS.googleTasks.sync(), { force: true });
      showToast("Google Tasks sync started in background", "info");
      setTimeout(() => {
        void loadStatus();
      }, 1500);
    } catch {
      showToast("Couldn't start Google Tasks sync", "error");
    } finally {
      setBusy(false);
    }
  }, [loadStatus, showToast, triggerImpact]);

  const handleDisconnect = useCallback(() => {
    showAppAlert(
      "Disconnect Google Tasks?",
      "This revokes access and removes stored link records from sYnX. Your Google task lists stay in Google Tasks.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Disconnect",
          style: "destructive",
          onPress: () => {
            void (async () => {
              setBusy(true);
              try {
                await callMobileApi(API_ENDPOINTS.googleTasks.disconnect());
                showToast("Disconnected Google Tasks", "info");
                await loadStatus();
              } catch {
                showToast("Couldn't disconnect Google Tasks", "error");
              } finally {
                setBusy(false);
              }
            })();
          },
        },
      ]
    );
  }, [loadStatus, showToast]);

  return (
    <>
      <View style={[styles.sectionHeader, { marginTop: 20 }]}>
        <RefreshCw size={16} color={theme.accent} />
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>Google Tasks Sync</Text>
      </View>

      <View style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
        {loading ? (
          <View style={{ paddingVertical: 12, alignItems: "center" }}>
            <ActivityIndicator size="small" color={theme.accent} />
          </View>
        ) : !status ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            Sign in to connect Google Tasks alongside device calendar sync.
          </Text>
        ) : !status.configured ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            Google Tasks sync is not yet configured on this server.
          </Text>
        ) : !status.connected ? (
          <>
            <Text style={[styles.hint, { color: theme.textMuted, marginBottom: 12 }]}>
              Sync each sYnX list to its own Google task list in the background. Opens in your browser to connect securely.
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <TouchableOpacity
                style={[styles.openCalendarBtn, { backgroundColor: theme.accent }]}
                onPress={handleOpenConnect}
                accessibilityRole="button"
                accessibilityLabel="Connect Google Tasks"
              >
                <ExternalLink size={14} color="#FFFFFF" />
                <Text style={styles.openCalendarBtnText}>Connect Google Tasks</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.linkBtn,
                  { borderColor: theme.inputBorder, backgroundColor: theme.inputBg },
                ]}
                onPress={handleOpenPrivacy}
                accessibilityRole="button"
                accessibilityLabel="Google Tasks Privacy Policy"
              >
                <Text style={[styles.linkBtnText, { color: theme.textSecondary }]}>Privacy</Text>
              </TouchableOpacity>
            </View>
          </>
        ) : (
          <>
            <View style={styles.switchRow}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text style={[styles.label, { color: theme.textPrimary }]} numberOfLines={1}>
                  {status.needsReconnect
                    ? "Reconnect Google Tasks"
                    : status.googleEmail || "Google Tasks connected"}
                </Text>
                <Text style={[styles.hint, { color: theme.textMuted }]}>
                  Last sync: {formatSyncTime(status.lastSyncAt)} · {status.quotaUsed}/{status.quotaLimit} today
                </Text>
              </View>
              {!status.needsReconnect && (
                <Switch
                  value={status.syncEnabled}
                  disabled={busy}
                  onValueChange={(val) => void handleToggleGlobal(val)}
                  trackColor={{ false: theme.inputBg, true: theme.accentLight }}
                  thumbColor={status.syncEnabled ? theme.accent : theme.textMuted}
                  accessibilityLabel="Enable Google Tasks sync"
                />
              )}
            </View>

            {status.lastError ? (
              <View
                style={[
                  styles.calendarWarningCard,
                  { backgroundColor: theme.inputBg, borderColor: theme.inputBorder, marginTop: 8 },
                ]}
              >
                <View style={styles.guidanceHeader}>
                  <Info size={16} color="#D97706" />
                  <Text style={[styles.guidanceTitle, { color: "#D97706" }]}>Sync warning</Text>
                </View>
                <Text style={[styles.hint, { color: theme.textMuted }]}>{status.lastError}</Text>
              </View>
            ) : null}

            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
              {status.needsReconnect ? (
                <TouchableOpacity
                  style={[styles.openCalendarBtn, { backgroundColor: theme.accent }]}
                  onPress={handleOpenConnect}
                  accessibilityRole="button"
                  accessibilityLabel="Reconnect Google Tasks"
                >
                  <ExternalLink size={14} color="#FFFFFF" />
                  <Text style={styles.openCalendarBtnText}>Reconnect</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={[
                    styles.linkBtn,
                    { borderColor: theme.inputBorder, backgroundColor: theme.inputBg },
                  ]}
                  disabled={busy || !status.syncEnabled}
                  onPress={() => void handleSyncNow()}
                  accessibilityRole="button"
                  accessibilityLabel="Sync Google Tasks now"
                >
                  <RefreshCw size={14} color={theme.accent} />
                  <Text style={[styles.linkBtnText, { color: theme.accent }]}>Sync now</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={[
                  styles.linkBtn,
                  { borderColor: theme.inputBorder, backgroundColor: theme.inputBg },
                ]}
                onPress={handleOpenConnect}
                accessibilityRole="button"
                accessibilityLabel="Manage Google Tasks import on web"
              >
                <ExternalLink size={14} color={theme.textSecondary} />
                <Text style={[styles.linkBtnText, { color: theme.textSecondary }]}>Web Settings</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.linkBtn,
                  { borderColor: theme.inputBorder, backgroundColor: theme.inputBg },
                ]}
                disabled={busy}
                onPress={handleDisconnect}
                accessibilityRole="button"
                accessibilityLabel="Disconnect Google Tasks"
              >
                <Text style={[styles.linkBtnText, { color: "#EF4444" }]}>Disconnect</Text>
              </TouchableOpacity>
            </View>

            {status.lists.length > 0 ? (
              <View style={{ marginTop: 14, borderTopWidth: 1, borderTopColor: theme.cardBorder, paddingTop: 10 }}>
                <Text style={[styles.subLabel, { color: theme.textMuted, marginBottom: 6 }]}>
                  SYNCED LISTS (TAP TO PAUSE/RESUME)
                </Text>
                {status.lists.map((list) => (
                  <TouchableOpacity
                    key={list.listId}
                    disabled={busy}
                    onPress={() => void handleToggleList(list.listId, !list.syncEnabled)}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      paddingVertical: 8,
                    }}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: list.syncEnabled }}
                    accessibilityLabel={`Sync list ${list.listName} to Google Tasks`}
                  >
                    <Text style={[styles.hint, { color: theme.textPrimary, flex: 1 }]} numberOfLines={1}>
                      {list.listName}
                    </Text>
                    {list.syncEnabled ? (
                      <Check size={16} color={theme.accent} />
                    ) : (
                      <Text style={[styles.hint, { color: theme.textMuted }]}>Paused</Text>
                    )}
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}

            <TouchableOpacity onPress={handleOpenPrivacy} style={{ marginTop: 10 }}>
              <Text style={[styles.hint, { color: theme.textMuted, textDecorationLine: "underline" }]}>
                Google Tasks Privacy &amp; Limited Use
              </Text>
            </TouchableOpacity>
          </>
        )}
      </View>
    </>
  );
};
