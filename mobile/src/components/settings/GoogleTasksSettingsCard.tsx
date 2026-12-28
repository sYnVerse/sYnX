import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  Switch,
  TouchableOpacity,
  Linking,
  ActivityIndicator,
  AppState,
} from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { useQueryClient } from '@tanstack/react-query';
import { RefreshCw, ExternalLink, Info, Check, Download } from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { showAppAlert } from '../../utils/appAlert';
import { callMobileApi } from '../../api/callMobileApi';
import { API_BASE_URL } from '../../api/client';
import { pauseAppLock, resumeAppLock } from '../../services/appLock';
import {
  googleTasksStatusQueryKey,
  subscribeGoogleTasksChanged,
} from '../../services/googleTasksSync';
import {
  API_ENDPOINTS,
  type GoogleTaskListSummary,
  type GoogleTasksListSetting,
  type GoogleTasksStatus,
  type UpdateGoogleTasksSettingsInput,
} from '../../shared';
import { settingsStyles as styles } from './settingsStyles';

export const GOOGLE_TASKS_MOBILE_RETURN_URI = 'synx://settings/google-tasks';

function formatSyncTime(epochMs: number | null): string {
  if (!epochMs) return 'Never';
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(epochMs));
  } catch {
    return 'Recently';
  }
}

function listSyncBadgeLabel(list: GoogleTasksListSetting): string | null {
  if (list.syncEnabled) return list.linked ? null : 'Linking…';
  return list.linked ? 'Paused' : 'Off';
}

function GoogleTasksImportRow(props: {
  item: GoogleTaskListSummary;
  selected: boolean;
  busy: boolean;
  onToggle: (id: string) => void;
}) {
  const { theme } = useTheme();
  return (
    <TouchableOpacity
      disabled={props.busy}
      onPress={() => props.onToggle(props.item.id)}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 8,
        gap: 8,
      }}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: props.selected }}
      accessibilityLabel={`Select Google list ${props.item.title} to import`}
    >
      <Text style={[styles.hint, { color: theme.textPrimary, flex: 1 }]} numberOfLines={1}>
        {props.item.title}
      </Text>
      {props.selected ? (
        <Check size={16} color={theme.accent} />
      ) : (
        <View
          style={{
            width: 16,
            height: 16,
            borderRadius: 4,
            borderWidth: 1,
            borderColor: theme.inputBorder,
          }}
        />
      )}
    </TouchableOpacity>
  );
}

function GoogleTasksImportPanel(props: {
  busy: boolean;
  loading: boolean;
  lists: GoogleTaskListSummary[];
  selectedIds: Set<string>;
  onToggle: (id: string) => void;
  onImport: () => void;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  return (
    <View
      style={{
        marginTop: 12,
        padding: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: theme.inputBorder,
        backgroundColor: theme.inputBg,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 8,
        }}
      >
        <Text style={[styles.subLabel, { color: theme.textPrimary, marginBottom: 0 }]}>
          IMPORT GOOGLE TASK LISTS
        </Text>
        <TouchableOpacity
          onPress={props.onClose}
          accessibilityRole="button"
          accessibilityLabel="Close Google Tasks import picker"
        >
          <Text style={[styles.hint, { color: theme.textMuted }]}>Close</Text>
        </TouchableOpacity>
      </View>
      {props.loading ? (
        <View style={{ paddingVertical: 10, alignItems: 'center' }}>
          <ActivityIndicator size="small" color={theme.accent} />
        </View>
      ) : props.lists.length === 0 ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          No unlinked Google task lists found.
        </Text>
      ) : (
        <>
          {props.lists.map((item) => (
            <GoogleTasksImportRow
              key={item.id}
              item={item}
              selected={props.selectedIds.has(item.id)}
              busy={props.busy}
              onToggle={props.onToggle}
            />
          ))}
          <TouchableOpacity
            style={[
              styles.openCalendarBtn,
              {
                backgroundColor: theme.accent,
                marginTop: 8,
                opacity: props.busy || props.selectedIds.size === 0 ? 0.5 : 1,
              },
            ]}
            disabled={props.busy || props.selectedIds.size === 0}
            onPress={props.onImport}
            accessibilityRole="button"
            accessibilityLabel={`Import ${props.selectedIds.size} selected Google task lists`}
          >
            <Download size={14} color="#FFFFFF" />
            <Text style={styles.openCalendarBtnText}>
              Import selected ({props.selectedIds.size})
            </Text>
          </TouchableOpacity>
        </>
      )}
    </View>
  );
}

function GoogleTasksListToggles(props: {
  lists: GoogleTasksListSetting[];
  busy: boolean;
  onToggleList: (list: GoogleTasksListSetting, enabled: boolean) => void;
}) {
  const { theme } = useTheme();
  if (props.lists.length === 0) return null;
  return (
    <View
      style={{ marginTop: 14, borderTopWidth: 1, borderTopColor: theme.cardBorder, paddingTop: 10 }}
    >
      <Text style={[styles.subLabel, { color: theme.textMuted, marginBottom: 6 }]}>
        LISTS TO SYNC (TAP TO ENABLE/PAUSE)
      </Text>
      {props.lists.map((list) => {
        const badge = listSyncBadgeLabel(list);
        return (
          <TouchableOpacity
            key={list.listId}
            disabled={props.busy}
            onPress={() => props.onToggleList(list, !list.syncEnabled)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingVertical: 8,
              gap: 8,
            }}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: list.syncEnabled }}
            accessibilityLabel={`Sync list ${list.listName} to Google Tasks`}
          >
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text
                style={[styles.hint, { color: theme.textPrimary, flexShrink: 1 }]}
                numberOfLines={1}
              >
                {list.listName}
              </Text>
              {list.isImported ? (
                <Text style={[styles.hint, { color: theme.accent, fontSize: 10 }]}>imported</Text>
              ) : null}
            </View>
            {list.syncEnabled && !badge ? (
              <Check size={16} color={theme.accent} />
            ) : (
              <Text
                style={[styles.hint, { color: list.syncEnabled ? theme.accent : theme.textMuted }]}
              >
                {badge}
              </Text>
            )}
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

function GoogleTasksActionButtons(props: {
  status: GoogleTasksStatus;
  busy: boolean;
  onSyncNow: () => void;
  onOpenConnect: () => void;
  onOpenImport: () => void;
  onDisconnect: () => void;
}) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
      {props.status.needsReconnect ? (
        <TouchableOpacity
          style={[styles.openCalendarBtn, { backgroundColor: theme.accent }]}
          onPress={props.onOpenConnect}
          accessibilityRole="button"
          accessibilityLabel="Reconnect Google Tasks"
        >
          <ExternalLink size={14} color="#FFFFFF" />
          <Text style={styles.openCalendarBtnText}>Reconnect</Text>
        </TouchableOpacity>
      ) : (
        <>
          <TouchableOpacity
            style={[
              styles.linkBtn,
              { borderColor: theme.inputBorder, backgroundColor: theme.inputBg },
            ]}
            disabled={props.busy || !props.status.syncEnabled}
            onPress={props.onSyncNow}
            accessibilityRole="button"
            accessibilityLabel="Sync Google Tasks now"
          >
            <RefreshCw size={14} color={theme.accent} />
            <Text style={[styles.linkBtnText, { color: theme.accent }]}>Sync now</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.linkBtn,
              { borderColor: theme.inputBorder, backgroundColor: theme.inputBg },
            ]}
            disabled={props.busy}
            onPress={props.onOpenImport}
            accessibilityRole="button"
            accessibilityLabel="Import Google task lists"
          >
            <Download size={14} color={theme.textSecondary} />
            <Text style={[styles.linkBtnText, { color: theme.textSecondary }]}>Import lists</Text>
          </TouchableOpacity>
        </>
      )}
      <TouchableOpacity
        style={[styles.linkBtn, { borderColor: theme.inputBorder, backgroundColor: theme.inputBg }]}
        disabled={props.busy}
        onPress={props.onDisconnect}
        accessibilityRole="button"
        accessibilityLabel="Disconnect Google Tasks"
      >
        <Text style={[styles.linkBtnText, { color: '#EF4444' }]}>Disconnect</Text>
      </TouchableOpacity>
    </View>
  );
}

function GoogleTasksConnectedSection(props: {
  status: GoogleTasksStatus;
  busy: boolean;
  importOpen: boolean;
  importLoading: boolean;
  importLists: GoogleTaskListSummary[];
  selectedImportIds: Set<string>;
  onToggleGlobal: (enabled: boolean) => void;
  onToggleList: (list: GoogleTasksListSetting, enabled: boolean) => void;
  onSyncNow: () => void;
  onOpenConnect: () => void;
  onOpenImport: () => void;
  onToggleImportSelection: (id: string) => void;
  onRunImport: () => void;
  onCloseImport: () => void;
  onOpenPrivacy: () => void;
  onDisconnect: () => void;
}) {
  const { theme } = useTheme();
  const { status, busy } = props;
  const heading = status.needsReconnect
    ? 'Reconnect Google Tasks'
    : status.googleEmail || 'Google Tasks connected';
  return (
    <>
      <View style={styles.switchRow}>
        <View style={{ flex: 1, paddingRight: 8 }}>
          <Text style={[styles.label, { color: theme.textPrimary }]} numberOfLines={1}>
            {heading}
          </Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            Last sync: {formatSyncTime(status.lastSyncAt)} · {status.quotaUsed}/{status.quotaLimit}{' '}
            today
          </Text>
        </View>
        {!status.needsReconnect && (
          <Switch
            value={status.syncEnabled}
            disabled={busy}
            onValueChange={props.onToggleGlobal}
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
            <Text style={[styles.guidanceTitle, { color: '#D97706' }]}>Sync warning</Text>
          </View>
          <Text style={[styles.hint, { color: theme.textMuted }]}>{status.lastError}</Text>
        </View>
      ) : null}
      <GoogleTasksActionButtons
        status={status}
        busy={busy}
        onSyncNow={props.onSyncNow}
        onOpenConnect={props.onOpenConnect}
        onOpenImport={props.onOpenImport}
        onDisconnect={props.onDisconnect}
      />
      {props.importOpen ? (
        <GoogleTasksImportPanel
          busy={busy}
          loading={props.importLoading}
          lists={props.importLists}
          selectedIds={props.selectedImportIds}
          onToggle={props.onToggleImportSelection}
          onImport={props.onRunImport}
          onClose={props.onCloseImport}
        />
      ) : null}
      <GoogleTasksListToggles lists={status.lists} busy={busy} onToggleList={props.onToggleList} />
      <TouchableOpacity onPress={props.onOpenPrivacy} style={{ marginTop: 10 }}>
        <Text style={[styles.hint, { color: theme.textMuted, textDecorationLine: 'underline' }]}>
          Google Tasks Privacy &amp; Limited Use
        </Text>
      </TouchableOpacity>
    </>
  );
}

function GoogleTasksDisconnectedSection(props: {
  onOpenConnect: () => void;
  onOpenPrivacy: () => void;
}) {
  const { theme } = useTheme();
  return (
    <>
      <Text style={[styles.hint, { color: theme.textMuted, marginBottom: 12 }]}>
        Choose which sYnX lists to sync with Google Tasks in the background, or import existing
        Google task lists.
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <TouchableOpacity
          style={[styles.openCalendarBtn, { backgroundColor: theme.accent }]}
          onPress={props.onOpenConnect}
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
          onPress={props.onOpenPrivacy}
          accessibilityRole="button"
          accessibilityLabel="Google Tasks Privacy Policy"
        >
          <Text style={[styles.linkBtnText, { color: theme.textSecondary }]}>Privacy</Text>
        </TouchableOpacity>
      </View>
    </>
  );
}

export interface GoogleTasksSettingsCardProps {
  triggerImpact: () => void;
}

function handleAuthSessionResult(
  result: WebBrowser.WebBrowserAuthSessionResult,
  showToast: (msg: string, variant?: 'success' | 'error' | 'info') => void,
): void {
  if (result.type !== 'success' || !result.url) return;
  try {
    const parsed = new URL(result.url);
    const statusParam = parsed.searchParams.get('google_tasks');
    if (statusParam === 'connected') {
      showToast('Google Tasks connected', 'success');
    } else if (statusParam === 'error') {
      const errCode = parsed.searchParams.get('google_tasks_error') || 'unknown';
      showToast(`Couldn't connect Google Tasks (${errCode})`, 'error');
    }
  } catch {
    // Ignore malformed return URL; status refresh runs in finally.
  }
}

function useGoogleTasksImportState(input: {
  triggerImpact: () => void;
  setBusy: (busy: boolean) => void;
  loadStatus: () => Promise<void>;
  showToast: (msg: string, variant?: 'success' | 'error' | 'info') => void;
  queryClient: ReturnType<typeof useQueryClient>;
}) {
  const { triggerImpact, setBusy, loadStatus, showToast, queryClient } = input;
  const [importOpen, setImportOpen] = useState(false);
  const [importLoading, setImportLoading] = useState(false);
  const [importLists, setImportLists] = useState<GoogleTaskListSummary[]>([]);
  const [selectedImportIds, setSelectedImportIds] = useState<Set<string>>(new Set());

  const handleOpenImport = useCallback(async () => {
    triggerImpact();
    setImportOpen(true);
    setImportLoading(true);
    setSelectedImportIds(new Set());
    try {
      const res = await callMobileApi<{ lists?: GoogleTaskListSummary[] }>(
        API_ENDPOINTS.googleTasks.importLists(),
      );
      setImportLists((res.data.lists ?? []).filter((item) => !item.alreadyLinked));
    } catch {
      showToast("Couldn't load Google task lists", 'error');
      setImportOpen(false);
    } finally {
      setImportLoading(false);
    }
  }, [showToast, triggerImpact]);

  const toggleImportSelection = useCallback((id: string) => {
    setSelectedImportIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleRunImport = useCallback(async () => {
    if (selectedImportIds.size === 0) return;
    triggerImpact();
    setBusy(true);
    try {
      const res = await callMobileApi<{ importedListIds: string[]; importedTaskCount: number }>(
        API_ENDPOINTS.googleTasks.runImport(),
        { googleListIds: [...selectedImportIds] },
      );
      showToast(
        `Imported ${res.data.importedListIds.length} list(s) and ${res.data.importedTaskCount} task(s)`,
        'success',
      );
      setImportOpen(false);
      await Promise.all([
        loadStatus(),
        queryClient.invalidateQueries({ queryKey: ['lists'] }),
        queryClient.invalidateQueries({ queryKey: ['todos'] }),
      ]);
    } catch {
      showToast("Couldn't import selected Google task lists", 'error');
    } finally {
      setBusy(false);
    }
  }, [loadStatus, queryClient, selectedImportIds, setBusy, showToast, triggerImpact]);

  return {
    importOpen,
    setImportOpen,
    importLoading,
    importLists,
    selectedImportIds,
    toggleImportSelection,
    handleOpenImport,
    handleRunImport,
  };
}

function useGoogleTasksStatusRefresh(loadStatus: () => Promise<void>): void {
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') void loadStatus();
    });
    return () => subscription.remove();
  }, [loadStatus]);

  useEffect(() => {
    return subscribeGoogleTasksChanged(() => {
      void loadStatus();
    });
  }, [loadStatus]);
}

function useGoogleTasksStatusLoader(
  queryClient: ReturnType<typeof useQueryClient>,
  userId: string | null,
) {
  const [status, setStatus] = useState<GoogleTasksStatus | null>(null);
  const [loading, setLoading] = useState(true);

  const applyStatus = useCallback(
    (next: GoogleTasksStatus | null) => {
      setStatus(next);
      if (userId && next) {
        queryClient.setQueryData(googleTasksStatusQueryKey(userId), next);
      }
    },
    [queryClient, userId],
  );

  const loadStatus = useCallback(async () => {
    try {
      const next = (await callMobileApi<GoogleTasksStatus>(API_ENDPOINTS.googleTasks.status()))
        .data;
      applyStatus(next);
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, [applyStatus]);

  useEffect(() => {
    let active = true;
    callMobileApi<GoogleTasksStatus>(API_ENDPOINTS.googleTasks.status())
      .then((res) => {
        if (active) applyStatus(res.data);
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
  }, [applyStatus]);

  useGoogleTasksStatusRefresh(loadStatus);

  return { status, loading, applyStatus, loadStatus };
}

function useGoogleTasksActions(input: {
  triggerImpact: () => void;
  setBusy: (busy: boolean) => void;
  applyStatus: (next: GoogleTasksStatus | null) => void;
  loadStatus: () => Promise<void>;
  setImportOpen: (open: boolean) => void;
  showToast: (msg: string, variant?: 'success' | 'error' | 'info') => void;
}) {
  const { triggerImpact, setBusy, applyStatus, loadStatus, setImportOpen, showToast } = input;

  const patchSettings = useCallback(
    async (payload: UpdateGoogleTasksSettingsInput, successToast?: string) => {
      triggerImpact();
      setBusy(true);
      try {
        const res = await callMobileApi<GoogleTasksStatus>(
          API_ENDPOINTS.googleTasks.settings(),
          payload,
        );
        applyStatus(res.data);
        if (successToast) showToast(successToast, 'info');
      } catch {
        showToast("Couldn't update Google Tasks sync", 'error');
      } finally {
        setBusy(false);
      }
    },
    [applyStatus, setBusy, showToast, triggerImpact],
  );

  const openWebUrl = useCallback(
    (path: string, errorText?: string) => {
      const url = `${API_BASE_URL.replace(/\/$/, '')}${path}`;
      void Linking.openURL(url).catch(() => {
        if (errorText) showToast(errorText, 'error');
      });
    },
    [showToast],
  );

  const handleOpenConnect = useCallback(async () => {
    triggerImpact();
    const params = new URLSearchParams({
      source: 'mobile',
      returnTo: GOOGLE_TASKS_MOBILE_RETURN_URI,
    });
    const authUrl = `${API_BASE_URL.replace(/\/$/, '')}${API_ENDPOINTS.googleTasks.connect(params).path}`;
    pauseAppLock();
    try {
      const result = await WebBrowser.openAuthSessionAsync(authUrl, GOOGLE_TASKS_MOBILE_RETURN_URI);
      handleAuthSessionResult(result, showToast);
    } catch {
      showToast("Couldn't open browser to connect Google Tasks", 'error');
    } finally {
      resumeAppLock();
      await loadStatus();
    }
  }, [loadStatus, showToast, triggerImpact]);

  const handleSyncNow = useCallback(async () => {
    triggerImpact();
    setBusy(true);
    try {
      await callMobileApi(API_ENDPOINTS.googleTasks.sync(), { force: true });
      showToast('Google Tasks sync started in background', 'info');
      setTimeout(() => void loadStatus(), 1500);
    } catch {
      showToast("Couldn't start Google Tasks sync", 'error');
    } finally {
      setBusy(false);
    }
  }, [loadStatus, setBusy, showToast, triggerImpact]);

  const runDisconnect = useCallback(async () => {
    setBusy(true);
    try {
      await callMobileApi(API_ENDPOINTS.googleTasks.disconnect());
      showToast('Disconnected Google Tasks', 'info');
      setImportOpen(false);
      await loadStatus();
    } catch {
      showToast("Couldn't disconnect Google Tasks", 'error');
    } finally {
      setBusy(false);
    }
  }, [loadStatus, setBusy, setImportOpen, showToast]);

  const handleDisconnect = useCallback(() => {
    showAppAlert(
      'Disconnect Google Tasks?',
      'This revokes access and removes stored link records from sYnX. Your Google task lists stay in Google Tasks.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Disconnect', style: 'destructive', onPress: () => void runDisconnect() },
      ],
    );
  }, [runDisconnect]);

  return { patchSettings, openWebUrl, handleOpenConnect, handleSyncNow, handleDisconnect };
}

function useGoogleTasksMobileState(triggerImpact: () => void) {
  const { showToast } = useToast();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const statusState = useGoogleTasksStatusLoader(queryClient, user?.userId ?? null);
  const importState = useGoogleTasksImportState({
    triggerImpact,
    setBusy,
    loadStatus: statusState.loadStatus,
    showToast,
    queryClient,
  });
  const actions = useGoogleTasksActions({
    triggerImpact,
    setBusy,
    applyStatus: statusState.applyStatus,
    loadStatus: statusState.loadStatus,
    setImportOpen: importState.setImportOpen,
    showToast,
  });
  return {
    status: statusState.status,
    loading: statusState.loading,
    busy,
    ...importState,
    ...actions,
  };
}

function GoogleTasksCardBody(state: ReturnType<typeof useGoogleTasksMobileState>) {
  const { theme } = useTheme();
  const { status, loading, busy } = state;
  if (loading) {
    return (
      <View style={{ paddingVertical: 12, alignItems: 'center' }}>
        <ActivityIndicator size="small" color={theme.accent} />
      </View>
    );
  }
  if (!status) {
    return (
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        Sign in to connect Google Tasks alongside device calendar sync.
      </Text>
    );
  }
  if (!status.configured) {
    return (
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        Google Tasks sync is not yet configured on this server.
      </Text>
    );
  }
  if (!status.connected) {
    return (
      <GoogleTasksDisconnectedSection
        onOpenConnect={() => void state.handleOpenConnect()}
        onOpenPrivacy={() => state.openWebUrl('/privacy#google-tasks')}
      />
    );
  }
  return (
    <GoogleTasksConnectedSection
      status={status}
      busy={busy}
      importOpen={state.importOpen}
      importLoading={state.importLoading}
      importLists={state.importLists}
      selectedImportIds={state.selectedImportIds}
      onToggleGlobal={(val) =>
        void state.patchSettings(
          { syncEnabled: val },
          val ? 'Google Tasks sync enabled' : 'Google Tasks sync paused',
        )
      }
      onToggleList={(list, enabled) =>
        void state.patchSettings(
          { listSync: { listId: list.listId, enabled } },
          enabled
            ? `Syncing "${list.listName}" to Google Tasks`
            : `Paused sync for "${list.listName}"`,
        )
      }
      onSyncNow={() => void state.handleSyncNow()}
      onOpenConnect={() => void state.handleOpenConnect()}
      onOpenImport={() => void state.handleOpenImport()}
      onToggleImportSelection={state.toggleImportSelection}
      onRunImport={() => void state.handleRunImport()}
      onCloseImport={() => state.setImportOpen(false)}
      onOpenPrivacy={() => state.openWebUrl('/privacy#google-tasks')}
      onDisconnect={state.handleDisconnect}
    />
  );
}

export const GoogleTasksSettingsCard: React.FC<GoogleTasksSettingsCardProps> = ({
  triggerImpact,
}) => {
  const { theme } = useTheme();
  const state = useGoogleTasksMobileState(triggerImpact);
  return (
    <>
      <View style={[styles.sectionHeader, { marginTop: 20 }]}>
        <RefreshCw size={16} color={theme.accent} />
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>Google Tasks Sync</Text>
      </View>
      <View style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
        <GoogleTasksCardBody {...state} />
      </View>
    </>
  );
};
