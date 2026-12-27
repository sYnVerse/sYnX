import { useRef, useState } from 'react';
import { getBulkReschedulePresets } from '../batch-actions';
import { FloatingPopover } from './FloatingPopover';

export interface BulkMoveListOption {
  id: string;
  name: string;
}

interface BulkActionBarProps {
  selectedCount: number;
  isAllSelected: boolean;
  isSubmitting?: boolean;
  hasRunningTimer?: boolean;
  canSetReminders?: boolean;
  timeZone?: string;
  moveDestinations: BulkMoveListOption[];
  onSelectAll: () => void;
  onDeselectAll: () => void;
  onCancelSelection: () => void;
  onComplete: () => void;
  onReschedule: (reminderAt: number | null) => void;
  onMoveToList: (targetListId: string) => void;
  onRequestDelete: () => void;
}

function toLocalDateTimeInputValue(timestampMs: number): string {
  const d = new Date(timestampMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function BulkActionBar({
  selectedCount,
  isAllSelected,
  isSubmitting = false,
  hasRunningTimer = false,
  canSetReminders = true,
  timeZone,
  moveDestinations,
  onSelectAll,
  onDeselectAll,
  onCancelSelection,
  onComplete,
  onReschedule,
  onMoveToList,
  onRequestDelete,
}: BulkActionBarProps) {
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [customDateTime, setCustomDateTime] = useState(() =>
    toLocalDateTimeInputValue(Date.now() + 60 * 60 * 1000),
  );
  const [customDateTimeError, setCustomDateTimeError] = useState<string | null>(null);

  const rescheduleBtnRef = useRef<HTMLButtonElement | null>(null);
  const moveBtnRef = useRef<HTMLButtonElement | null>(null);

  const [presets, setPresets] = useState(() => getBulkReschedulePresets(Date.now(), timeZone));

  if (selectedCount <= 0) return null;

  const positionClass = hasRunningTimer ? 'bottom-24 sm:bottom-20' : 'bottom-4 sm:bottom-6';

  const handleApplyCustom = () => {
    if (!customDateTime) return;
    const parsed = new Date(customDateTime).getTime();
    if (!Number.isFinite(parsed)) {
      setCustomDateTimeError('Pick a valid date and time');
      return;
    }
    if (parsed <= Date.now()) {
      setCustomDateTimeError('Pick a time in the future');
      return;
    }
    setCustomDateTimeError(null);
    setRescheduleOpen(false);
    onReschedule(parsed);
  };

  return (
    <div
      data-testid="bulk-action-bar"
      role="region"
      aria-label="Bulk actions"
      className={`fixed ${positionClass} left-1/2 -translate-x-1/2 z-30 w-[calc(100%-1.5rem)] max-w-2xl rounded-2xl bg-slate-900/95 backdrop-blur-xl border border-themeAccentRing/35 shadow-2xl px-3.5 py-2.5 transition-all`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            data-testid="bulk-selected-count"
            className="text-xs font-bold text-themeAccentText bg-themeAccentBg px-2.5 py-1 rounded-lg border border-themeAccentRing/25 tabular-nums whitespace-nowrap"
          >
            {selectedCount} selected
          </span>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={isAllSelected ? onDeselectAll : onSelectAll}
            data-testid="bulk-select-all"
            className="text-xs font-semibold text-slate-300 hover:text-white px-2 py-1 rounded-lg hover:bg-white/[0.06] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            {isAllSelected ? 'Deselect all' : 'Select all'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => {
              setRescheduleOpen(false);
              setMoveOpen(false);
              onComplete();
            }}
            data-testid="bulk-action-complete"
            className="text-xs font-semibold px-2.5 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 border border-emerald-500/30 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            Complete
          </button>

          {canSetReminders && (
            <>
              <button
                ref={rescheduleBtnRef}
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  setMoveOpen(false);
                  if (!rescheduleOpen) {
                    const nowMs = Date.now();
                    setPresets(getBulkReschedulePresets(nowMs, timeZone));
                    setCustomDateTime(toLocalDateTimeInputValue(nowMs + 60 * 60 * 1000));
                    setCustomDateTimeError(null);
                  }
                  setRescheduleOpen((prev) => !prev);
                }}
                data-testid="bulk-action-reschedule"
                aria-haspopup="dialog"
                aria-expanded={rescheduleOpen}
                className="text-xs font-semibold px-2.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 border border-white/[0.1] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                Reschedule
              </button>

              <FloatingPopover
                open={rescheduleOpen}
                onClose={() => setRescheduleOpen(false)}
                triggerRef={rescheduleBtnRef}
                align="start"
                className="bg-slate-900/95 backdrop-blur-xl border border-white/[0.12] rounded-xl shadow-2xl p-2.5 w-64 space-y-1.5 z-50"
              >
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-1 pb-0.5">
                  Reschedule selected
                </div>
                <button
                  type="button"
                  data-testid="bulk-reschedule-today"
                  onClick={() => {
                    setRescheduleOpen(false);
                    onReschedule(presets.today);
                  }}
                  className="w-full text-left text-xs font-medium text-slate-200 hover:bg-white/[0.08] px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer flex items-center justify-between"
                >
                  <span>Today</span>
                  <span className="text-[10px] text-slate-400">
                    {new Date(presets.today).toLocaleTimeString(undefined, {
                      hour: 'numeric',
                      minute: '2-digit',
                      ...(timeZone ? { timeZone } : {}),
                    })}
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="bulk-reschedule-tomorrow"
                  onClick={() => {
                    setRescheduleOpen(false);
                    onReschedule(presets.tomorrow);
                  }}
                  className="w-full text-left text-xs font-medium text-slate-200 hover:bg-white/[0.08] px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer flex items-center justify-between"
                >
                  <span>Tomorrow</span>
                  <span className="text-[10px] text-slate-400">9:00 AM</span>
                </button>
                <button
                  type="button"
                  data-testid="bulk-reschedule-next-week"
                  onClick={() => {
                    setRescheduleOpen(false);
                    onReschedule(presets.nextWeek);
                  }}
                  className="w-full text-left text-xs font-medium text-slate-200 hover:bg-white/[0.08] px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer flex items-center justify-between"
                >
                  <span>Next week</span>
                  <span className="text-[10px] text-slate-400">
                    {new Date(presets.nextWeek).toLocaleDateString(undefined, {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                      ...(timeZone ? { timeZone } : {}),
                    })}
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="bulk-reschedule-clear"
                  onClick={() => {
                    setRescheduleOpen(false);
                    onReschedule(null);
                  }}
                  className="w-full text-left text-xs font-medium text-rose-300 hover:bg-rose-500/10 px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer"
                >
                  Clear reminder
                </button>
                <div className="pt-1.5 mt-1 border-t border-white/[0.08] space-y-1.5">
                  <label
                    htmlFor="bulk-reschedule-custom-input"
                    className="block text-[10px] font-semibold text-slate-400 px-0.5"
                  >
                    Custom date &amp; time
                  </label>
                  <input
                    id="bulk-reschedule-custom-input"
                    type="datetime-local"
                    value={customDateTime}
                    onChange={(e) => {
                      setCustomDateTime(e.target.value);
                      if (customDateTimeError) setCustomDateTimeError(null);
                    }}
                    data-testid="bulk-reschedule-custom-input"
                    className="w-full text-xs rounded-lg bg-white/[0.05] border border-white/[0.1] text-slate-200 px-2 py-1 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50"
                  />
                  {customDateTimeError && (
                    <p
                      data-testid="bulk-reschedule-custom-error"
                      className="text-[11px] text-rose-300 px-0.5"
                    >
                      {customDateTimeError}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={handleApplyCustom}
                    data-testid="bulk-reschedule-custom-apply"
                    className="w-full text-xs font-semibold text-white bg-themeAccentFrom hover:bg-themeAccentTo px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer"
                  >
                    Apply custom time
                  </button>
                </div>
              </FloatingPopover>
            </>
          )}

          {moveDestinations.length > 0 && (
            <>
              <button
                ref={moveBtnRef}
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  setRescheduleOpen(false);
                  setMoveOpen((prev) => !prev);
                }}
                data-testid="bulk-action-move"
                aria-haspopup="menu"
                aria-expanded={moveOpen}
                className="text-xs font-semibold px-2.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 border border-white/[0.1] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                Move
              </button>

              <FloatingPopover
                open={moveOpen}
                onClose={() => setMoveOpen(false)}
                triggerRef={moveBtnRef}
                align="end"
                className="bg-slate-900/95 backdrop-blur-xl border border-white/[0.12] rounded-xl shadow-2xl p-1.5 min-w-[180px] max-w-[260px] max-h-60 overflow-y-auto z-50"
              >
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 py-1">
                  Move to list
                </div>
                {moveDestinations.map((dest) => (
                  <button
                    key={dest.id}
                    type="button"
                    data-testid={`bulk-move-list-${dest.id}`}
                    onClick={() => {
                      setMoveOpen(false);
                      onMoveToList(dest.id);
                    }}
                    className="w-full text-left text-xs font-medium text-slate-200 hover:bg-white/[0.08] px-2.5 py-1.5 rounded-lg truncate transition-colors cursor-pointer"
                  >
                    {dest.name}
                  </button>
                ))}
              </FloatingPopover>
            </>
          )}

          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => {
              setRescheduleOpen(false);
              setMoveOpen(false);
              onRequestDelete();
            }}
            data-testid="bulk-action-delete"
            className="text-xs font-semibold px-2.5 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-500/30 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            Delete
          </button>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => {
              setRescheduleOpen(false);
              setMoveOpen(false);
              onCancelSelection();
            }}
            data-testid="bulk-selection-cancel"
            className="text-xs font-semibold px-2.5 py-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-white/[0.06] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
