import { useEffect, useState } from "react";
import type {
  TimeStatsRangeKey,
  TimeStatsResponse,
} from "@synx/shared";

interface TimeInsightsListOption {
  id: string;
  name: string;
}

interface TimeInsightsPanelProps {
  isLoggedIn: boolean;
  lists: ReadonlyArray<TimeInsightsListOption>;
  onBack: () => void;
  onExportCsv: () => void;
  onJumpToList?: (listId: string) => void;
  refreshSignal?: number;
}

const RANGE_OPTIONS: ReadonlyArray<{ key: TimeStatsRangeKey; label: string }> = [
  { key: "7d", label: "7D" },
  { key: "30d", label: "30D" },
  { key: "90d", label: "90D" },
  { key: "all", label: "All" },
];

function formatDurationCompact(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  if (safe === 0) return "0m";
  if (safe < 60) return "<1m";
  const totalMinutes = Math.floor(safe / 60);
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const rem = totalMinutes % 60;
  return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`;
}

function formatShortDate(dateStr: string): string {
  const parts = dateStr.split("-");
  if (parts.length !== 3) return dateStr;
  return `${parts[1]}/${parts[2]}`;
}

export function TimeInsightsPanel({
  isLoggedIn,
  lists,
  onBack,
  onExportCsv,
  onJumpToList,
  refreshSignal = 0,
}: TimeInsightsPanelProps) {
  const [range, setRange] = useState<TimeStatsRangeKey>("7d");
  const [selectedListId, setSelectedListId] = useState<string | null>(null);
  const [stats, setStats] = useState<TimeStatsResponse | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hoveredBarIndex, setHoveredBarIndex] = useState<number | null>(null);

  const requestKey = `${range}:${selectedListId ?? ""}:${refreshSignal}`;
  const isLoading = isLoggedIn && loadedKey !== requestKey;

  useEffect(() => {
    if (!isLoggedIn) return;
    const controller = new AbortController();
    let cancelled = false;

    const params = new URLSearchParams({ range });
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) params.set("tz", tz);
    if (selectedListId) params.set("listId", selectedListId);

    fetch(`/api/v1/stats/time?${params.toString()}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Failed to load insights (${res.status})`);
        }
        return (await res.json()) as TimeStatsResponse & { success?: boolean };
      })
      .then((data) => {
        if (cancelled) return;
        setStats(data);
        setError(null);
        setHoveredBarIndex(null);
        setLoadedKey(requestKey);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Failed to load insights");
        setLoadedKey(requestKey);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [isLoggedIn, range, selectedListId, requestKey]);

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          data-testid="time-insights-back"
          className="text-xs font-semibold text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] rounded-xl px-3 py-1.5 transition-all cursor-pointer"
        >
          ← Back
        </button>
        <div>
          <h2 className="text-lg font-bold text-white tracking-tight flex items-center gap-2">
            <span>⏱</span>
            <span>Time Insights</span>
          </h2>
          <p className="text-xs text-slate-400">
            Focus duration, streaks, and estimate calibration
          </p>
        </div>
      </div>

      {isLoggedIn && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-white/[0.04] border border-white/[0.08] p-0.5">
            {RANGE_OPTIONS.map((opt) => {
              const active = range === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  data-testid={`insights-range-${opt.key}`}
                  onClick={() => setRange(opt.key)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                    active
                      ? "bg-themeAccentBg text-themeAccentText border border-themeAccentRing/30"
                      : "text-slate-400 hover:text-white border border-transparent"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <select
            aria-label="Filter insights by list"
            value={selectedListId ?? ""}
            onChange={(e) => setSelectedListId(e.target.value || null)}
            className="text-xs font-medium bg-white/[0.04] text-slate-200 border border-white/[0.08] rounded-xl px-2.5 py-1.5 outline-none focus:border-themeAccentRing/50"
          >
            <option value="" className="bg-slate-900">
              All lists
            </option>
            {lists.map((list) => (
              <option key={list.id} value={list.id} className="bg-slate-900">
                {list.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onExportCsv}
            data-testid="insights-export-csv"
            className="text-xs font-semibold text-slate-200 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] rounded-xl px-3 py-1.5 transition-all cursor-pointer"
          >
            Export CSV
          </button>
        </div>
      )}
    </div>
  );

  if (!isLoggedIn) {
    return (
      <div className="py-2" data-testid="time-insights-panel">
        {header}
        <div className="rounded-2xl border border-white/[0.08] bg-white/[0.03] p-6 text-center space-y-2">
          <div className="text-2xl">📊</div>
          <h3 className="text-sm font-bold text-white">
            Sign in to unlock Time Insights
          </h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            You are currently in Guest Mode. Sign in to sync completion history, view daily focus charts, track streaks, and calibrate task estimates across devices.
          </p>
        </div>
      </div>
    );
  }

  if (isLoading && !stats) {
    return (
      <div className="py-2" data-testid="time-insights-panel">
        {header}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-20 rounded-2xl bg-white/[0.03] border border-white/[0.06] animate-pulse"
            />
          ))}
        </div>
        <div className="h-44 rounded-2xl bg-white/[0.03] border border-white/[0.06] animate-pulse" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="py-2" data-testid="time-insights-panel">
        {header}
        <div className="rounded-2xl border border-rose-500/20 bg-rose-500/10 p-5 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span>{error}</span>
          {selectedListId && (
            <button
              type="button"
              onClick={() => setSelectedListId(null)}
              className="shrink-0 font-semibold text-themeAccentText hover:underline cursor-pointer"
            >
              Clear filter
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!stats) return null;

  const { summary, dailySeries, byList, estimateAccuracy, topTasks } = stats;
  const hasAnyCompletions = summary.timedCount > 0 || summary.untimedCount > 0;

  let periodDeltaLabel: string | null = null;
  let periodDeltaPositive = true;
  if (
    summary.previousPeriodTotalSeconds != null &&
    summary.previousPeriodTotalSeconds > 0
  ) {
    const pct = Math.round(
      ((summary.totalSeconds - summary.previousPeriodTotalSeconds) /
        summary.previousPeriodTotalSeconds) *
        100
    );
    periodDeltaPositive = pct >= 0;
    periodDeltaLabel = `${pct >= 0 ? "+" : ""}${pct}% vs prior`;
  }

  const dailyAvgSeconds =
    dailySeries.length > 0 ? Math.round(summary.totalSeconds / dailySeries.length) : 0;

  const maxDailySeconds = dailySeries.reduce(
    (max, pt) => (pt.totalSeconds > max ? pt.totalSeconds : max),
    0
  );
  const activePoint =
    hoveredBarIndex != null && dailySeries[hoveredBarIndex]
      ? dailySeries[hoveredBarIndex]
      : null;

  return (
    <div className="py-2 space-y-5" data-testid="time-insights-panel">
      {header}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white/[0.03] border border-white/[0.07] p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Total Focus
          </div>
          <div className="text-xl font-bold text-white mt-1 tabular-nums">
            {formatDurationCompact(summary.totalSeconds)}
          </div>
          {periodDeltaLabel ? (
            <div
              className={`text-[11px] font-medium mt-0.5 ${
                periodDeltaPositive ? "text-emerald-400" : "text-amber-400"
              }`}
            >
              {periodDeltaLabel}
            </div>
          ) : (
            <div className="text-[11px] text-slate-500 mt-0.5">
              {selectedListId ? "Filtered list" : "All lists"}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-white/[0.03] border border-white/[0.07] p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Timed Sessions
          </div>
          <div className="text-xl font-bold text-white mt-1 tabular-nums">
            {summary.timedCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {summary.untimedCount > 0
              ? `+${summary.untimedCount} untimed`
              : `Avg ${formatDurationCompact(summary.avgSessionSeconds)}`}
          </div>
        </div>

        <div className="rounded-2xl bg-white/[0.03] border border-white/[0.07] p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Daily Avg
          </div>
          <div className="text-xl font-bold text-white mt-1 tabular-nums">
            {formatDurationCompact(dailyAvgSeconds)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {summary.activeDays} active {summary.activeDays === 1 ? "day" : "days"}
          </div>
        </div>

        <div className="rounded-2xl bg-white/[0.03] border border-white/[0.07] p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Active Streak
          </div>
          <div className="text-xl font-bold text-white mt-1 tabular-nums">
            {summary.currentStreakDays}d
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Longest: {formatDurationCompact(summary.longestSessionSeconds)}
          </div>
        </div>
      </div>

      {!hasAnyCompletions ? (
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-6 text-center space-y-1.5">
          <div className="text-sm font-semibold text-slate-200">
            No completed tasks in this range yet
          </div>
          <p className="text-xs text-slate-400">
            Start a task timer before completing tasks to build your focus history.
          </p>
        </div>
      ) : summary.timedCount === 0 ? (
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-6 text-center space-y-1.5">
          <div className="text-sm font-semibold text-slate-200">
            {summary.untimedCount} untimed {summary.untimedCount === 1 ? "completion" : "completions"} in this range
          </div>
          <p className="text-xs text-slate-400">
            Tap Start on a task to track focus time and unlock daily charts and estimate coaching.
          </p>
        </div>
      ) : (
        <>
          {/* Daily Bar Chart */}
          <div className="rounded-2xl bg-white/[0.03] border border-white/[0.07] p-4">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Daily Focus
              </h3>
              <div className="text-xs text-slate-300 tabular-nums min-h-[1rem]">
                {activePoint ? (
                  <span>
                    {activePoint.date}:{" "}
                    <strong className="text-white">
                      {formatDurationCompact(activePoint.totalSeconds)}
                    </strong>{" "}
                    ({activePoint.timedCount} timed)
                  </span>
                ) : (
                  <span className="text-slate-500">Hover or focus a bar for details</span>
                )}
              </div>
            </div>

            {dailySeries.length > 0 && (
              <div className="w-full overflow-x-auto">
                <svg
                  viewBox={`0 0 ${Math.max(280, dailySeries.length * 16)} 110`}
                  className="w-full h-32"
                  role="img"
                  aria-label="Daily focus time bar chart"
                >
                  {dailySeries.map((pt, idx) => {
                    const barSlot = Math.max(280, dailySeries.length * 16) / dailySeries.length;
                    const barWidth = Math.max(4, Math.min(20, barSlot * 0.68));
                    const x = idx * barSlot + (barSlot - barWidth) / 2;
                    const maxBarHeight = 78;
                    const barHeight =
                      maxDailySeconds > 0 && pt.totalSeconds > 0
                        ? Math.max(4, (pt.totalSeconds / maxDailySeconds) * maxBarHeight)
                        : 2;
                    const y = 86 - barHeight;
                    const isHovered = hoveredBarIndex === idx;
                    const showLabel =
                      dailySeries.length <= 10 ||
                      idx === 0 ||
                      idx === dailySeries.length - 1 ||
                      idx % Math.ceil(dailySeries.length / 6) === 0;

                    return (
                      <g
                        key={pt.date}
                        tabIndex={0}
                        onMouseEnter={() => setHoveredBarIndex(idx)}
                        onMouseLeave={() => setHoveredBarIndex(null)}
                        onFocus={() => setHoveredBarIndex(idx)}
                        onBlur={() => setHoveredBarIndex(null)}
                        className="cursor-pointer outline-none"
                      >
                        <title>
                          {`${pt.date}: ${formatDurationCompact(pt.totalSeconds)} (${pt.timedCount} timed)`}
                        </title>
                        <rect
                          x={idx * barSlot}
                          y={0}
                          width={barSlot}
                          height={90}
                          fill="transparent"
                        />
                        <rect
                          x={x}
                          y={y}
                          width={barWidth}
                          height={barHeight}
                          rx={3}
                          fill={
                            pt.totalSeconds === 0
                              ? "rgba(255,255,255,0.08)"
                              : isHovered
                                ? "rgb(var(--theme-accent-rgb, 99 102 241))"
                                : "rgba(var(--theme-accent-rgb, 99 102 241), 0.72)"
                          }
                        />
                        {showLabel && (
                          <text
                            x={x + barWidth / 2}
                            y={102}
                            textAnchor="middle"
                            fontSize="8"
                            fill="rgba(148,163,184,0.85)"
                          >
                            {formatShortDate(pt.date)}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Time by List */}
            <div className="rounded-2xl bg-white/[0.03] border border-white/[0.07] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Time by List
                </h3>
                {selectedListId && (
                  <button
                    type="button"
                    onClick={() => setSelectedListId(null)}
                    className="text-[11px] font-semibold text-themeAccentText hover:underline cursor-pointer"
                  >
                    Clear filter
                  </button>
                )}
              </div>
              {byList.length === 0 ? (
                <p className="text-xs text-slate-500">No list breakdown available.</p>
              ) : (
                <div className="space-y-2.5">
                  {byList.map((item) => {
                    const isDeleted = Boolean(item.listDeleted);
                    const isFiltered = !isDeleted && selectedListId === item.listId;
                    return (
                      <button
                        key={item.listId}
                        type="button"
                        disabled={isDeleted}
                        onClick={() => {
                          if (!isDeleted) {
                            setSelectedListId(isFiltered ? null : item.listId);
                          }
                        }}
                        className={`w-full text-left rounded-xl p-2 transition-all border ${
                          isDeleted
                            ? "bg-white/[0.02] border-transparent opacity-70 cursor-default"
                            : isFiltered
                              ? "bg-themeAccentBg/40 border-themeAccentRing/40 cursor-pointer"
                              : "bg-white/[0.02] hover:bg-white/[0.05] border-transparent cursor-pointer"
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="font-semibold text-slate-200 truncate pr-2">
                            {item.listName}
                          </span>
                          <span className="text-slate-400 tabular-nums shrink-0">
                            {formatDurationCompact(item.totalSeconds)} ({item.sharePercent}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-themeAccentRing"
                            style={{ width: `${Math.min(100, Math.max(4, item.sharePercent))}%` }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Estimate Accuracy */}
            <div className="rounded-2xl bg-white/[0.03] border border-white/[0.07] p-4 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Estimate Accuracy (±15%)
              </h3>
              {estimateAccuracy.comparedCount === 0 ? (
                <p className="text-xs text-slate-400">
                  Add duration estimates to tasks to compare predicted vs. actual focus time.
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/20 p-2.5">
                      <div className="text-base font-bold text-emerald-300 tabular-nums">
                        {estimateAccuracy.onTargetCount}
                      </div>
                      <div className="text-[10px] font-semibold text-emerald-200/80">
                        On Target
                      </div>
                    </div>
                    <div className="rounded-xl bg-sky-500/10 border border-sky-500/20 p-2.5">
                      <div className="text-base font-bold text-sky-300 tabular-nums">
                        {estimateAccuracy.underCount}
                      </div>
                      <div className="text-[10px] font-semibold text-sky-200/80">
                        Under
                      </div>
                    </div>
                    <div className="rounded-xl bg-amber-500/10 border border-amber-500/20 p-2.5">
                      <div className="text-base font-bold text-amber-300 tabular-nums">
                        {estimateAccuracy.overCount}
                      </div>
                      <div className="text-[10px] font-semibold text-amber-200/80">
                        Over
                      </div>
                    </div>
                  </div>
                  <div className="text-xs text-slate-400">
                    Across {estimateAccuracy.comparedCount} estimated{" "}
                    {estimateAccuracy.comparedCount === 1 ? "session" : "sessions"}
                    {estimateAccuracy.avgDeltaPercent != null && (
                      <>
                        {" "}• Avg variance:{" "}
                        <strong className="text-slate-200">
                          {estimateAccuracy.avgDeltaPercent >= 0 ? "+" : ""}
                          {estimateAccuracy.avgDeltaPercent}%
                        </strong>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Top 5 Tasks */}
          {topTasks.length > 0 && (
            <div className="rounded-2xl bg-white/[0.03] border border-white/[0.07] p-4 space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Top Tasks by Focus Time
              </h3>
              <div className="divide-y divide-white/[0.06]">
                {topTasks.map((task) => (
                  <div
                    key={`${task.listId}:${task.todoId}`}
                    className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-200 truncate">
                        {task.taskText}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {task.listName} • {task.timedCount}{" "}
                        {task.timedCount === 1 ? "session" : "sessions"}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-bold text-white tabular-nums">
                        {formatDurationCompact(task.totalSeconds)}
                      </span>
                      {onJumpToList && !task.listDeleted && (
                        <button
                          type="button"
                          onClick={() => onJumpToList(task.listId)}
                          className="text-[11px] text-themeAccentText hover:underline cursor-pointer"
                        >
                          Open
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
