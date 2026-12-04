import { useState } from "react";
import { WebModal } from "~/components/WebModal";
import type { GuestList } from "../guest-lists";

export interface GuestImportModalProps {
  open: boolean;
  lists: GuestList[];
  isImporting: boolean;
  onImportSelected: (selectedIds: string[]) => void;
  onSkip: () => void;
}

export function GuestImportModal({
  open,
  lists,
  isImporting,
  onImportSelected,
  onSkip,
}: GuestImportModalProps) {
  const listKey = lists.map((l) => l.id).join("|");
  const [prevKey, setPrevKey] = useState(listKey);
  const [selectedIds, setSelectedIds] = useState<string[]>(() => lists.map((l) => l.id));

  if (prevKey !== listKey) {
    setPrevKey(listKey);
    setSelectedIds(lists.map((l) => l.id));
  }

  const toggleId = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  return (
    <WebModal
      open={open}
      onRequestClose={() => {
        if (!isImporting) onSkip();
      }}
      dismissible={false}
      role="dialog"
      aria-modal="true"
      aria-labelledby="guest-import-modal-title"
      panelClassName="max-w-md w-full shadow-2xl p-6"
    >
      <div className="mb-4">
        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-themeAccentBg text-themeAccentText border border-themeAccentRing/30 mb-2">
          Guest Lists Found
        </span>
        <h3
          id="guest-import-modal-title"
          className="text-base font-bold text-slate-100 font-display"
        >
          Import browser guest lists?
        </h3>
        <p className="text-xs text-slate-400 mt-1 leading-relaxed">
          You have guest lists saved in this browser. Choose which lists to move into your signed-in account. Any unchecked or skipped lists stay in your browser.
        </p>
      </div>

      <ul className="space-y-2 max-h-60 overflow-y-auto pr-1 mb-5">
        {lists.map((gList) => {
          const checked = selectedIds.includes(gList.id);
          const taskCount = Array.isArray(gList.todos) ? gList.todos.length : 0;
          const displayName = (gList.name || "My Tasks").trim() || "My Tasks";
          return (
            <li key={gList.id}>
              <label className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.05] px-3.5 py-2.5 cursor-pointer transition">
                <span className="flex items-center gap-2.5 min-w-0">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={isImporting}
                    onChange={() => toggleId(gList.id)}
                    className="h-4 w-4 rounded border-slate-600 accent-themeAccentFrom cursor-pointer"
                  />
                  <span className="text-sm font-medium text-slate-100 truncate">
                    {displayName}
                  </span>
                </span>
                <span className="text-[11px] text-slate-400 shrink-0">
                  {taskCount} {taskCount === 1 ? "task" : "tasks"}
                </span>
              </label>
            </li>
          );
        })}
      </ul>

      <div className="flex items-center justify-end gap-2.5">
        <button
          type="button"
          onClick={onSkip}
          disabled={isImporting}
          className="text-xs font-semibold text-slate-400 hover:text-slate-200 border border-white/10 hover:bg-white/[0.04] rounded-xl px-4 py-2.5 transition cursor-pointer disabled:opacity-50"
        >
          Skip for now
        </button>
        <button
          type="button"
          onClick={() => onImportSelected(selectedIds)}
          disabled={selectedIds.length === 0 || isImporting}
          className="text-xs font-semibold text-white bg-gradient-to-r from-themeAccentFrom to-themeAccentTo hover:opacity-95 rounded-xl px-4 py-2.5 shadow-lg shadow-themeAccentFrom/15 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {isImporting ? "Importing..." : `Import selected (${selectedIds.length})`}
        </button>
      </div>
    </WebModal>
  );
}
