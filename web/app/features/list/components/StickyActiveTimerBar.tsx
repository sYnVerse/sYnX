import { useEffect, useRef, useState } from "react";
import { formatElapsedTimerLabel } from "@synx/shared";

export interface StickyActiveTimerItem {
  id: string;
  listId: string;
  listName?: string | null;
  text: string;
  startedAt: number;
  durationMinutes?: number | null;
  completed: boolean;
  recurrence?: string;
  reminderAt?: number | null;
}

interface StickyActiveTimerBarProps<T extends StickyActiveTimerItem> {
  runningTimers: ReadonlyArray<T>;
  nowMs: number;
  onComplete: (task: T) => void;
  onStop: (task: T) => void;
  onOpenTask: (task: T) => void;
}

export function formatStickyElapsedCounter(startedAt: number, nowMs: number): string {
  const totalSeconds = Math.max(0, Math.floor((nowMs - startedAt) / 1000));
  if (totalSeconds < 3600) {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${mins}:${String(secs).padStart(2, "0")}`;
  }
  const hours = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

export function StickyActiveTimerBar<T extends StickyActiveTimerItem>({
  runningTimers,
  nowMs,
  onComplete,
  onStop,
  onOpenTask,
}: StickyActiveTimerBarProps<T>) {
  const [expanded, setExpanded] = useState(false);
  const originalTitleRef = useRef<string | null>(null);

  const primary = runningTimers[0] ?? null;
  const extraCount = Math.max(0, runningTimers.length - 1);
  const effectiveNowMs = nowMs > 0 ? nowMs : (primary?.startedAt ?? 0);

  useEffect(() => {
    if (typeof document === "undefined") return;
    if (!primary) {
      if (originalTitleRef.current !== null) {
        document.title = originalTitleRef.current;
        originalTitleRef.current = null;
      }
      return;
    }

    if (originalTitleRef.current === null) {
      originalTitleRef.current = document.title;
    }
    const elapsedBadge = formatElapsedTimerLabel(primary.startedAt, effectiveNowMs);
    const shortText =
      primary.text.length > 36 ? `${primary.text.slice(0, 35)}…` : primary.text;
    document.title = `${elapsedBadge} — ${shortText} · sYnX`;
  }, [primary, effectiveNowMs]);

  useEffect(() => {
    return () => {
      if (typeof document !== "undefined" && originalTitleRef.current !== null) {
        document.title = originalTitleRef.current;
        originalTitleRef.current = null;
      }
    };
  }, []);

  if (!primary) return null;

  const isDrawerOpen = expanded && extraCount > 0;

  return (
    <div
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-20 w-[calc(100%-2rem)] max-w-xl pointer-events-none"
      data-testid="sticky-active-timer-bar"
    >
      {isDrawerOpen && (
        <div className="mb-2 rounded-2xl bg-slate-900/95 backdrop-blur-md border border-white/[0.12] shadow-2xl p-2 space-y-1.5 pointer-events-auto">
          {runningTimers.slice(1).map((task) => (
            <div
              key={task.id}
              className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white/[0.03] hover:bg-white/[0.06]"
            >
              <button
                type="button"
                onClick={() => {
                  setExpanded(false);
                  onOpenTask(task);
                }}
                className="flex-1 min-w-0 text-left cursor-pointer"
              >
                <div className="text-xs font-semibold text-slate-200 truncate">
                  {task.text}
                </div>
                {task.listName && (
                  <div className="text-[10px] text-slate-400 truncate">
                    {task.listName}
                  </div>
                )}
              </button>
              <span className="text-xs font-bold text-themeAccentText tabular-nums shrink-0">
                {formatStickyElapsedCounter(task.startedAt, nowMs > 0 ? nowMs : task.startedAt)}
              </span>
              <button
                type="button"
                onClick={() => onStop(task)}
                className="text-[11px] font-semibold px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 cursor-pointer shrink-0"
              >
                Stop
              </button>
              <button
                type="button"
                onClick={() => onComplete(task)}
                className="text-[11px] font-semibold px-2 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 cursor-pointer shrink-0"
              >
                Complete
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="pointer-events-auto flex items-center justify-between gap-2.5 rounded-2xl bg-slate-900/95 backdrop-blur-md border border-themeAccentRing/35 shadow-2xl px-3.5 py-2.5">
        <button
          type="button"
          onClick={() => onOpenTask(primary)}
          data-testid="sticky-timer-open-task"
          className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer group"
        >
          <span className="inline-flex h-2 w-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
          <span className="text-xs font-bold text-themeAccentText tabular-nums shrink-0">
            {formatStickyElapsedCounter(primary.startedAt, effectiveNowMs)}
          </span>
          <span className="text-xs font-semibold text-white group-hover:text-themeAccentText truncate transition-colors">
            {primary.text}
          </span>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          {extraCount > 0 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              data-testid="sticky-timer-more-pill"
              className="text-[11px] font-semibold px-2 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 cursor-pointer"
            >
              +{extraCount} more
            </button>
          )}
          <button
            type="button"
            onClick={() => onStop(primary)}
            data-testid="sticky-timer-stop"
            className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 cursor-pointer transition-colors"
          >
            Stop
          </button>
          <button
            type="button"
            onClick={() => onComplete(primary)}
            data-testid="sticky-timer-complete"
            className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/30 text-emerald-300 cursor-pointer transition-colors"
          >
            Complete
          </button>
        </div>
      </div>
    </div>
  );
}
