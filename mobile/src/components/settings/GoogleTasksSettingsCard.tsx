import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, Switch, TouchableOpacity, Linking, ActivityIndicator } from 'react-native';
import { RefreshCw, ExternalLink, Info, Check } from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../../context/ToastContext';
import { showAppAlert } from '../../utils/appAlert';
import { callMobileApi } from '../../api/callMobileApi';
import { API_BASE_URL } from '../../api/client';
import {
  API_ENDPOINTS,
  type GoogleTasksListSetting,
  type GoogleTasksStatus,
  type UpdateGoogleTasksSettingsInput,
} from '../../shared';
import { settingsStyles as styles } from './settingsStyles';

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

function GoogleTasksListToggles(props: {
  lists: GoogleTasksListSetting[];
  busy: boolean;
  onToggleList: (listId: string, enabled: boolean) => void;
}) {
  const { theme } = useTheme();
  if (props.lists.length === 0) return null;
  return (
    <View
      style={{ marginTop: 14, borderTopWidth: 1, borderTopColor: theme.cardBorder, paddingTop: 10 }}
    >
      <Text style={[styles.subLabel, { color: theme.textMuted, marginBottom: 6 }]}>
        SYNCED LISTS (TAP TO PAUSE/RESUME)
      </Text>
      {props.lists.map((list) => (
        <TouchableOpacity
          key={list.listId}
          disabled={props.busy}
          onPress={() => props.onToggleList(list.listId, !list.syncEnabled)}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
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
  );
}

function GoogleTasksActionButtons(props: {
  status: GoogleTasksStatus;
  busy: boolean;
  onSyncNow: () => void;
  onOpenConnect: () => void;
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
      )}
      <TouchableOpacity
        style={[styles.linkBtn, { borderColor: theme.inputBorder, backgroundColor: theme.inputBg }]}
        onPress={props.onOpenConnect}
        accessibilityRole="button"
        accessibilityLabel="Manage Google Tasks import on web"
      >
        <ExternalLink size={14} color={theme.textSecondary} />
        <Text style={[styles.linkBtnText, { color: theme.textSecondary }]}>Web Settings</Text>
      </TouchableOpacity>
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
  onToggleGlobal: (enabled: boolean) => void;
  onToggleList: (listId: string, enabled: boolean) => void;
  onSyncNow: () => void;
  onOpenConnect: () => void;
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
        onDisconnect={props.onDisconnect}
      />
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
        Sync each sYnX list to its own Google task list in the background. Opens in your browser to
        connect securely.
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

function useGoogleTasksMobileState(triggerImpact: () => void) {
  const { showToast } = useToast();
  const [status, setStatus] = useState<GoogleTasksStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const loadStatus = useCallback(async () => {
    try {
      setStatus((await callMobileApi<GoogleTasksStatus>(API_ENDPOINTS.googleTasks.status())).data);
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

  const patchSettings = useCallback(
    async (payload: UpdateGoogleTasksSettingsInput, successToast?: string) => {
      triggerImpact();
      setBusy(true);
      try {
        const res = await callMobileApi<GoogleTasksStatus>(
          API_ENDPOINTS.googleTasks.settings(),
          payload,
        );
        setStatus(res.data);
        if (successToast) showToast(successToast, 'info');
      } catch {
        showToast("Couldn't update Google Tasks sync", 'error');
      } finally {
        setBusy(false);
      }
    },
    [showToast, triggerImpact],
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

  const handleOpenConnect = useCallback(() => {
    triggerImpact();
    openWebUrl(
      API_ENDPOINTS.googleTasks.connect('source=mobile').path,
      "Couldn't open browser to connect Google Tasks",
    );
  }, [openWebUrl, triggerImpact]);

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
  }, [loadStatus, showToast, triggerImpact]);

  const runDisconnect = useCallback(async () => {
    setBusy(true);
    try {
      await callMobileApi(API_ENDPOINTS.googleTasks.disconnect());
      showToast('Disconnected Google Tasks', 'info');
      await loadStatus();
    } catch {
      showToast("Couldn't disconnect Google Tasks", 'error');
    } finally {
      setBusy(false);
    }
  }, [loadStatus, showToast]);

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

  return {
    status,
    loading,
    busy,
    patchSettings,
    openWebUrl,
    handleOpenConnect,
    handleSyncNow,
    handleDisconnect,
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
        onOpenConnect={state.handleOpenConnect}
        onOpenPrivacy={() => state.openWebUrl('/privacy#google-tasks')}
      />
    );
  }
  return (
    <GoogleTasksConnectedSection
      status={status}
      busy={busy}
      onToggleGlobal={(val) =>
        void state.patchSettings(
          { syncEnabled: val },
          val ? 'Google Tasks sync enabled' : 'Google Tasks sync paused',
        )
      }
      onToggleList={(listId, enabled) =>
        void state.patchSettings({ listSync: { listId, enabled } })
      }
      onSyncNow={() => void state.handleSyncNow()}
      onOpenConnect={state.handleOpenConnect}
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
