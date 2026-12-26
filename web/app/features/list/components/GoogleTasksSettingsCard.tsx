import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import {
  API_ENDPOINTS,
  type GoogleTaskListSummary,
  type GoogleTasksStatus,
} from "@synx/shared";

interface GoogleTasksSettingsCardProps {
  isOpen: boolean;
  isLoggedIn: boolean;
  showToast: (msg: string) => void;
}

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

export function GoogleTasksSettingsCard({
  isOpen,
  isLoggedIn,
  showToast,
}: GoogleTasksSettingsCardProps) {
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
        credentials: "same-origin",
      });
      if (!res.ok) return;
      const data = (await res.json()) as GoogleTasksStatus;
      setStatus(data);
    } catch {
      // Leave previous state untouched on transient network errors
    } finally {
      setLoading(false);
    }
  }, [isLoggedIn]);

  useEffect(() => {
    if (!isOpen || !isLoggedIn) return;
    let active = true;
    fetch(API_ENDPOINTS.googleTasks.status().path, {
      credentials: "same-origin",
    })
      .then(async (res) => {
        if (!res.ok || !active) return;
        const data = (await res.json()) as GoogleTasksStatus;
        if (active) setStatus(data);
      })
      .catch(() => {
        // Leave previous state untouched on transient network errors
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, isLoggedIn]);

  const handleToggleGlobal = async (enabled: boolean) => {
    setBusy(true);
    try {
      const ep = API_ENDPOINTS.googleTasks.settings();
      const res = await fetch(ep.path, {
        method: ep.method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ syncEnabled: enabled }),
      });
      if (res.ok) {
        const next = (await res.json()) as GoogleTasksStatus;
        setStatus(next);
        showToast(enabled ? "Google Tasks sync enabled" : "Google Tasks sync paused");
      } else {
        showToast("Failed to update Google Tasks sync");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleToggleList = async (listId: string, enabled: boolean) => {
    setBusy(true);
    try {
      const ep = API_ENDPOINTS.googleTasks.settings();
      const res = await fetch(ep.path, {
        method: ep.method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listSync: { listId, enabled } }),
      });
      if (res.ok) {
        const next = (await res.json()) as GoogleTasksStatus;
        setStatus(next);
      } else {
        showToast("Failed to update list sync setting");
      }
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
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force: true }),
      });
      if (res.ok) {
        showToast("Google Tasks sync started in background");
        window.setTimeout(() => {
          void loadStatus();
        }, 1500);
      } else {
        showToast("Could not start Google Tasks sync");
      }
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
        credentials: "same-origin",
      });
      if (!res.ok) {
        showToast("Failed to load Google task lists");
        setImportOpen(false);
        return;
      }
      const data = (await res.json()) as { lists: GoogleTaskListSummary[] };
      setImportLists((data.lists ?? []).filter((l) => !l.alreadyLinked));
    } catch {
      showToast("Failed to load Google task lists");
      setImportOpen(false);
    } finally {
      setImportLoading(false);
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

  const handleRunImport = async () => {
    if (selectedImportIds.size === 0) return;
    setBusy(true);
    try {
      const ep = API_ENDPOINTS.googleTasks.runImport();
      const res = await fetch(ep.path, {
        method: ep.method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ googleListIds: [...selectedImportIds] }),
      });
      if (!res.ok) {
        showToast("Failed to import selected Google task lists");
        return;
      }
      const data = (await res.json()) as {
        importedListIds: string[];
        importedTaskCount: number;
      };
      showToast(
        `Imported ${data.importedListIds.length} list(s) and ${data.importedTaskCount} task(s)`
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
      if (res.ok) {
        showToast("Disconnected Google Tasks");
        setImportOpen(false);
        await loadStatus();
      } else {
        showToast("Failed to disconnect Google Tasks");
      }
    } finally {
      setBusy(false);
    }
  };

  if (!isLoggedIn) {
    return null;
  }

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
        {status?.connected && !status.needsReconnect && (
          <label className="relative inline-flex items-center cursor-pointer shrink-0">
            <input
              type="checkbox"
              className="sr-only peer"
              checked={status.syncEnabled}
              disabled={busy}
              onChange={(e) => void handleToggleGlobal(e.target.checked)}
              aria-label="Enable Google Tasks sync"
            />
            <div className="w-9 h-5 bg-white/10 rounded-full peer peer-checked:bg-themeAccentBg peer-checked:border peer-checked:border-themeAccentRing/50 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-slate-300 peer-checked:after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-4" />
          </label>
        )}
      </div>

      {loading && !status ? (
        <p className="text-[11px] text-slate-500">Checking Google Tasks connection…</p>
      ) : !status?.configured ? (
        <p className="text-[11px] text-slate-500">
          Google Tasks sync is not yet configured on this server.
        </p>
      ) : !status.connected ? (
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
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="text-emerald-300 font-semibold">
              {status.needsReconnect
                ? `Reconnect required (${status.googleEmail ?? "Google account"})`
                : `Connected: ${status.googleEmail ?? "Google account"}`}
            </span>
            <span className="text-slate-500">
              Last sync: {formatSyncTime(status.lastSyncAt)}
            </span>
          </div>

          <div className="text-[10px] text-slate-500">
            Daily API usage: {status.quotaUsed} / {status.quotaLimit} calls
          </div>

          {status.lastError && (
            <div className="rounded-lg border border-rose-500/25 bg-rose-500/10 px-2.5 py-2 text-[11px] text-rose-200">
              {status.lastError}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {status.needsReconnect ? (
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
                  disabled={busy || !status.syncEnabled}
                  onClick={() => void handleSyncNow()}
                  className="inline-flex items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] disabled:opacity-50 px-3 py-1.5 text-[11px] font-semibold text-slate-200 transition-colors cursor-pointer"
                >
                  Sync now
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleOpenImport()}
                  className="inline-flex items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] disabled:opacity-50 px-3 py-1.5 text-[11px] font-semibold text-slate-200 transition-colors cursor-pointer"
                >
                  Import Google lists
                </button>
              </>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDisconnect()}
              className="inline-flex items-center justify-center rounded-lg border border-rose-500/25 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-50 px-3 py-1.5 text-[11px] font-semibold text-rose-300 transition-colors cursor-pointer"
            >
              Disconnect
            </button>
          </div>

          {importOpen && (
            <div className="rounded-lg border border-white/10 bg-black/25 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-200">
                  Import existing Google task lists
                </span>
                <button
                  type="button"
                  onClick={() => setImportOpen(false)}
                  className="text-[10px] text-slate-400 hover:text-white cursor-pointer"
                >
                  Close
                </button>
              </div>
              {importLoading ? (
                <p className="text-[11px] text-slate-500">Loading Google lists…</p>
              ) : importLists.length === 0 ? (
                <p className="text-[11px] text-slate-500">
                  No unlinked Google task lists found.
                </p>
              ) : (
                <>
                  <div className="max-h-36 overflow-y-auto space-y-1.5">
                    {importLists.map((item) => (
                      <label
                        key={item.id}
                        className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={selectedImportIds.has(item.id)}
                          onChange={() => toggleImportSelection(item.id)}
                        />
                        <span className="truncate">{item.title}</span>
                      </label>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={busy || selectedImportIds.size === 0}
                    onClick={() => void handleRunImport()}
                    className="inline-flex items-center justify-center rounded-lg bg-indigo-500/25 hover:bg-indigo-500/35 disabled:opacity-50 border border-indigo-400/30 px-3 py-1.5 text-[11px] font-semibold text-indigo-100 cursor-pointer"
                  >
                    Import selected ({selectedImportIds.size})
                  </button>
                </>
              )}
            </div>
          )}

          {status.lists.length > 0 && (
            <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Synced Lists (uncheck to pause)
              </div>
              <div className="max-h-36 overflow-y-auto space-y-1">
                {status.lists.map((list) => (
                  <label
                    key={list.listId}
                    className="flex items-center justify-between gap-2 text-[11px] text-slate-300 cursor-pointer"
                  >
                    <span className="truncate">
                      {list.listName}
                      {list.isImported ? (
                        <span className="ml-1.5 text-[9px] uppercase text-indigo-300">
                          imported
                        </span>
                      ) : null}
                    </span>
                    <input
                      type="checkbox"
                      checked={list.syncEnabled}
                      disabled={busy}
                      onChange={(e) => void handleToggleList(list.listId, e.target.checked)}
                    />
                  </label>
                ))}
              </div>
            </div>
          )}

          <p className="text-[10px] text-slate-500">
            Disconnecting revokes access and removes sYnX link records while keeping your Google lists intact.{" "}
            <Link to="/privacy#google-tasks" className="underline hover:text-slate-300">
              Privacy &amp; Limited Use
            </Link>
          </p>
        </div>
      )}
    </div>
  );
}
