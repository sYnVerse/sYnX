import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import {
  API_ENDPOINTS,
  type GoogleTaskListSummary,
  type GoogleTasksListSetting,
  type GoogleTasksStatus,
  type UpdateGoogleTasksSettingsInput,
} from '@synx/shared';
import { GOOGLE_TASKS_CHANGED_EVENT } from '../hooks/useRealtimeSync';

interface GoogleTasksSettingsCardProps {
  isOpen: boolean;
  isLoggedIn: boolean;
  showToast: (msg: string) => void;
}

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

function GoogleTasksImportPanel(props: {
  busy: boolean;
  loading: boolean;
  lists: GoogleTaskListSummary[];
  selectedIds: Set<string>;
  onToggle: (id: string) => void;
  onImport: () => void;
  onClose: () => void;
}) {
  return (
    <div className="rounded-lg border border-white/10 bg-black/25 p-3 space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-slate-200">
          Import existing Google task lists
        </span>
        <button
          type="button"
          onClick={props.onClose}
          className="text-[10px] text-slate-400 hover:text-white cursor-pointer"
        >
          Close
        </button>
      </div>
      {props.loading ? (
        <p className="text-[11px] text-slate-500">Loading Google lists…</p>
      ) : props.lists.length === 0 ? (
        <p className="text-[11px] text-slate-500">No unlinked Google task lists found.</p>
      ) : (
        <>
          <div className="max-h-36 overflow-y-auto space-y-1.5">
            {props.lists.map((item) => (
              <label
                key={item.id}
                className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={props.selectedIds.has(item.id)}
                  onChange={() => props.onToggle(item.id)}
                />
                <span className="truncate">{item.title}</span>
              </label>
            ))}
          </div>
          <button
            type="button"
            disabled={props.busy || props.selectedIds.size === 0}
            onClick={props.onImport}
            className="inline-flex items-center justify-center rounded-lg bg-indigo-500/25 hover:bg-indigo-500/35 disabled:opacity-50 border border-indigo-400/30 px-3 py-1.5 text-[11px] font-semibold text-indigo-100 cursor-pointer"
          >
            Import selected ({props.selectedIds.size})
          </button>
        </>
      )}
    </div>
  );
}

function GoogleTasksListToggles(props: {
  lists: GoogleTasksListSetting[];
  busy: boolean;
  onToggleList: (listId: string, enabled: boolean) => void;
}) {
  if (props.lists.length === 0) return null;
  return (
    <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
        Synced Lists (uncheck to pause)
      </div>
      <div className="max-h-36 overflow-y-auto space-y-1">
        {props.lists.map((list) => (
          <label
            key={list.listId}
            className="flex items-center justify-between gap-2 text-[11px] text-slate-300 cursor-pointer"
          >
            <span className="truncate">
              {list.listName}
              {list.isImported ? (
                <span className="ml-1.5 text-[9px] uppercase text-indigo-300">imported</span>
              ) : null}
            </span>
            <input
              type="checkbox"
              checked={list.syncEnabled}
              disabled={props.busy}
              onChange={(e) => props.onToggleList(list.listId, e.target.checked)}
            />
          </label>
        ))}
      </div>
    </div>
  );
}

function GoogleTasksActionRow(props: {
  status: GoogleTasksStatus;
  busy: boolean;
  onSyncNow: () => void;
  onOpenImport: () => void;
  onDisconnect: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {props.status.needsReconnect ? (
        <a
          href={API_ENDPOINTS.googleTasks.connect().path}
          className="inline-flex items-center justify-center rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/30 px-3 py-1.5 text-[11px] font-semibold text-amber-200 transition-colors"
        >
          Reconnect Google Tasks
        </a>
      ) : (
        <>
          <button
            type="button"
            disabled={props.busy || !props.status.syncEnabled}
            onClick={props.onSyncNow}
            className="inline-flex items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] disabled:opacity-50 px-3 py-1.5 text-[11px] font-semibold text-slate-200 transition-colors cursor-pointer"
          >
            Sync now
          </button>
          <button
            type="button"
            disabled={props.busy}
            onClick={props.onOpenImport}
            className="inline-flex items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] disabled:opacity-50 px-3 py-1.5 text-[11px] font-semibold text-slate-200 transition-colors cursor-pointer"
          >
            Import Google lists
          </button>
        </>
      )}
      <button
        type="button"
        disabled={props.busy}
        onClick={props.onDisconnect}
        className="inline-flex items-center justify-center rounded-lg border border-rose-500/25 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-50 px-3 py-1.5 text-[11px] font-semibold text-rose-300 transition-colors cursor-pointer"
      >
        Disconnect
      </button>
    </div>
  );
}

function useGoogleTasksChangeListener(
  isOpen: boolean,
  isLoggedIn: boolean,
  loadStatus: () => Promise<void>,
): void {
  useEffect(() => {
    if (!isOpen) return undefined;
    if (!isLoggedIn) return undefined;
    if (typeof window === 'undefined') return undefined;
    const handleChanged = () => {
      void loadStatus();
    };
    window.addEventListener(GOOGLE_TASKS_CHANGED_EVENT, handleChanged);
    return () => window.removeEventListener(GOOGLE_TASKS_CHANGED_EVENT, handleChanged);
  }, [isOpen, isLoggedIn, loadStatus]);
}

function useGoogleTasksSettingsState(
  isOpen: boolean,
  isLoggedIn: boolean,
  showToast: (msg: string) => void,
) {
  const [status, setStatus] = useState<GoogleTasksStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importLists, setImportLists] = useState<GoogleTaskListSummary[]>([]);
  const [selectedImportIds, setSelectedImportIds] = useState<Set<string>>(new Set());
  const [importLoading, setImportLoading] = useState(false);

  const loadStatus = useCallback(async () => {
    if (!isLoggedIn) return;
    setLoading(true);
    try {
      const res = await fetch(API_ENDPOINTS.googleTasks.status().path, {
        credentials: 'same-origin',
      });
      if (res.ok) setStatus(await res.json<GoogleTasksStatus>());
    } finally {
      setLoading(false);
    }
  }, [isLoggedIn]);

  useEffect(() => {
    if (!isOpen || !isLoggedIn) return undefined;
    let active = true;
    fetch(API_ENDPOINTS.googleTasks.status().path, { credentials: 'same-origin' })
      .then(async (res) => {
        if (res.ok && active) setStatus(await res.json<GoogleTasksStatus>());
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, isLoggedIn]);

  useGoogleTasksChangeListener(isOpen, isLoggedIn, loadStatus);

  const patchSettings = async (payload: UpdateGoogleTasksSettingsInput, successToast?: string) => {
    setBusy(true);
    try {
      const ep = API_ENDPOINTS.googleTasks.settings();
      const res = await fetch(ep.path, {
        method: ep.method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        showToast('Failed to update Google Tasks setting');
        return;
      }
      setStatus(await res.json<GoogleTasksStatus>());
      if (successToast) showToast(successToast);
    } finally {
      setBusy(false);
    }
  };

  const handleSyncNow = async () => {
    setBusy(true);
    try {
      const ep = API_ENDPOINTS.googleTasks.sync();
      const res = await fetch(ep.path, {
        method: ep.method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: true }),
      });
      showToast(
        res.ok ? 'Google Tasks sync started in background' : 'Could not start Google Tasks sync',
      );
      if (res.ok) window.setTimeout(() => void loadStatus(), 1500);
    } finally {
      setBusy(false);
    }
  };

  const handleOpenImport = async () => {
    setImportOpen(true);
    setImportLoading(true);
    setSelectedImportIds(new Set());
    try {
      const res = await fetch(API_ENDPOINTS.googleTasks.importLists().path, {
        credentials: 'same-origin',
      });
      if (!res.ok) {
        showToast('Failed to load Google task lists');
        setImportOpen(false);
        return;
      }
      const data = await res.json<{ lists: GoogleTaskListSummary[] }>();
      setImportLists((data.lists ?? []).filter((l) => !l.alreadyLinked));
    } catch {
      showToast('Failed to load Google task lists');
      setImportOpen(false);
    } finally {
      setImportLoading(false);
    }
  };

  const handleRunImport = async () => {
    if (selectedImportIds.size === 0) return;
    setBusy(true);
    try {
      const ep = API_ENDPOINTS.googleTasks.runImport();
      const res = await fetch(ep.path, {
        method: ep.method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ googleListIds: [...selectedImportIds] }),
      });
      if (!res.ok) {
        showToast('Failed to import selected Google task lists');
        return;
      }
      const data = await res.json<{ importedListIds: string[]; importedTaskCount: number }>();
      showToast(
        `Imported ${data.importedListIds.length} list(s) and ${data.importedTaskCount} task(s)`,
      );
      setImportOpen(false);
      await loadStatus();
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    try {
      const ep = API_ENDPOINTS.googleTasks.disconnect();
      const res = await fetch(ep.path, { method: ep.method });
      showToast(res.ok ? 'Disconnected Google Tasks' : 'Failed to disconnect Google Tasks');
      if (res.ok) {
        setImportOpen(false);
        await loadStatus();
      }
    } finally {
      setBusy(false);
    }
  };

  const toggleImportSelection = (id: string) => {
    setSelectedImportIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return {
    status,
    loading,
    busy,
    importOpen,
    setImportOpen,
    importLists,
    importLoading,
    selectedImportIds,
    toggleImportSelection,
    patchSettings,
    handleSyncNow,
    handleOpenImport,
    handleRunImport,
    handleDisconnect,
  };
}

function GoogleTasksStatusBody(state: ReturnType<typeof useGoogleTasksSettingsState>) {
  const { status, loading, busy } = state;
  if (loading && !status) {
    return <p className="text-[11px] text-slate-500">Checking Google Tasks connection…</p>;
  }
  if (!status?.configured) {
    return (
      <p className="text-[11px] text-slate-500">
        Google Tasks sync is not yet configured on this server.
      </p>
    );
  }
  if (!status.connected) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={API_ENDPOINTS.googleTasks.connect().path}
          data-testid="google-tasks-connect-btn"
          className="inline-flex items-center justify-center rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/30 px-3 py-1.5 text-[11px] font-semibold text-indigo-200 transition-colors"
        >
          Connect Google Tasks
        </a>
        <Link
          to="/privacy#google-tasks"
          className="text-[11px] text-slate-400 hover:text-slate-200 underline"
        >
          Privacy &amp; Limited Use
        </Link>
      </div>
    );
  }
  const accountLabel = status.needsReconnect
    ? `Reconnect required (${status.googleEmail ?? 'Google account'})`
    : `Connected: ${status.googleEmail ?? 'Google account'}`;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="text-emerald-300 font-semibold">{accountLabel}</span>
        <span className="text-slate-500">Last sync: {formatSyncTime(status.lastSyncAt)}</span>
      </div>
      <div className="text-[10px] text-slate-500">
        Daily API usage: {status.quotaUsed} / {status.quotaLimit} calls
      </div>
      {status.lastError && (
        <div className="rounded-lg border border-rose-500/25 bg-rose-500/10 px-2.5 py-2 text-[11px] text-rose-200">
          {status.lastError}
        </div>
      )}
      <GoogleTasksActionRow
        status={status}
        busy={busy}
        onSyncNow={() => void state.handleSyncNow()}
        onOpenImport={() => void state.handleOpenImport()}
        onDisconnect={() => void state.handleDisconnect()}
      />
      {state.importOpen && (
        <GoogleTasksImportPanel
          busy={busy}
          loading={state.importLoading}
          lists={state.importLists}
          selectedIds={state.selectedImportIds}
          onToggle={state.toggleImportSelection}
          onImport={() => void state.handleRunImport()}
          onClose={() => state.setImportOpen(false)}
        />
      )}
      <GoogleTasksListToggles
        lists={status.lists}
        busy={busy}
        onToggleList={(listId, enabled) =>
          void state.patchSettings({ listSync: { listId, enabled } })
        }
      />
      <p className="text-[10px] text-slate-500">
        Disconnecting revokes access and removes sYnX link records while keeping your Google lists
        intact.{' '}
        <Link to="/privacy#google-tasks" className="underline hover:text-slate-300">
          Privacy &amp; Limited Use
        </Link>
      </p>
    </div>
  );
}

export function GoogleTasksSettingsCard({
  isOpen,
  isLoggedIn,
  showToast,
}: GoogleTasksSettingsCardProps) {
  const state = useGoogleTasksSettingsState(isOpen, isLoggedIn, showToast);
  if (!isLoggedIn) return null;

  const showGlobalToggle = Boolean(state.status?.connected && !state.status.needsReconnect);
  return (
    <div
      data-testid="google-tasks-settings-card"
      className="mb-5 p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06] space-y-3"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
            Google Tasks Sync
          </h4>
          <p className="text-[11px] text-slate-400 mt-1">
            Two-way background sync alongside device calendar sync. One Google list per sYnX list.
          </p>
        </div>
        {showGlobalToggle && state.status && (
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input
              type="checkbox"
              className="sr-only peer"
              checked={state.status.syncEnabled}
              disabled={state.busy}
              onChange={(e) =>
                void state.patchSettings(
                  { syncEnabled: e.target.checked },
                  e.target.checked ? 'Google Tasks sync enabled' : 'Google Tasks sync paused',
                )
              }
              aria-label="Enable Google Tasks sync"
            />
            <div className="w-9 h-5 bg-white/10 rounded-full peer peer-checked:bg-themeAccentBg peer-checked:border peer-checked:border-themeAccentRing/50 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-slate-300 peer-checked:after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-4" />
          </label>
        )}
      </div>
      <GoogleTasksStatusBody {...state} />
    </div>
  );
}
