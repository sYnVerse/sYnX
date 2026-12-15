import {
  formatLoggedTodayBadge,
  getSmartViewBounds,
  isReminderTimePassedToday,
  type OverdueRescheduleTarget,
  type SmartViewKind,
  type SmartViewTask,
} from "@synx/shared";
import { priorityConfig } from "../format";

export interface SmartViewPanelProps {
  kind: SmartViewKind;
  tasks: SmartViewTask[];
  isLoading?: boolean;
  timerNow?: number;
  nowMs?: number;
  timeZone?: string;
  onBack: () => void;
  onJumpToList: (listId: string) => void;
  onToggleComplete: (task: SmartViewTask) => void;
  onToggleTimer: (task: SmartViewTask, nowMs: number) => void;
  onEditTask: (task: SmartViewTask) => void;
  onRescheduleOverdue?: (target: OverdueRescheduleTarget) => void | Promise<void>;
  isReschedulingOverdue?: boolean;
  loggedTodaySeconds?: number;
}

const VIEW_META: Record<
  SmartViewKind,
  { title: string; subtitle: string; emptyTitle: string; emptyBody: string }
> = {
  today: {
    title: "Today",
    subtitle: "Tasks due today across all your lists",
    emptyTitle: "Nothing due today",
    emptyBody: "Tasks with a reminder scheduled for today will appear here.",
  },
  overdue: {
    title: "Overdue",
    subtitle: "Tasks past their scheduled reminder across all lists",
    emptyTitle: "All caught up",
    emptyBody: "You have no overdue tasks across your lists.",
  },
  upcoming: {
    title: "Upcoming",
    subtitle: "Tasks due over the next 7 days across all lists",
    emptyTitle: "Clear week ahead",
    emptyBody: "Tasks scheduled in the next 7 days will appear here.",
  },
};

function formatReminderShort(reminderAt: number | null | undefined): string {
  if (!reminderAt) return "";
  try {
    return new Date(reminderAt).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function formatElapsedShort(startedAt: number, nowMs: number): string {
  const secs = Math.max(0, Math.floor((nowMs - startedAt) / 1000));
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

export function SmartViewPanel({
  kind,
  tasks,
  isLoading = false,
  timerNow = 0,
  nowMs,
  timeZone,
  onBack,
  onJumpToList,
  onToggleComplete,
  onToggleTimer,
  onEditTask,
  onRescheduleOverdue,
  isReschedulingOverdue = false,
  loggedTodaySeconds = 0,
}: SmartViewPanelProps) {
  const meta = VIEW_META[kind];
  const loggedTodayBadge =
    kind === "today" ? formatLoggedTodayBadge(loggedTodaySeconds) : null;
  const hasEditableOverdue =
    kind === "overdue" && Boolean(onRescheduleOverdue) && tasks.some((t) => t.canEdit !== false);
  const todayBounds =
    kind === "today" && nowMs != null ? getSmartViewBounds(nowMs, timeZone) : undefined;

  return (
    <section
      className="flex-1 flex flex-col min-h-0"
      aria-label={`${meta.title} smart view`}
      data-testid={`smart-view-panel-${kind}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-xl sm:text-2xl font-extrabold text-slate-100 tracking-tight">
              {meta.title}
            </h2>
            <span
              className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                kind === "overdue" && tasks.length > 0
                  ? "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                  : "bg-white/[0.06] text-slate-300"
              }`}
            >
              {tasks.length}
            </span>
            {loggedTodayBadge && (
              <span
                data-testid="smart-view-logged-today"
                className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-themeAccentBg/60 text-themeAccentText border border-themeAccentRing/25 tabular-nums"
              >
                {loggedTodayBadge}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-0.5">{meta.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasEditableOverdue && onRescheduleOverdue && (
            <div
              className="flex items-center gap-1.5"
              data-testid="smart-view-overdue-actions"
            >
              <button
                type="button"
                disabled={isReschedulingOverdue}
                onClick={() => void onRescheduleOverdue("today")}
                data-testid="smart-view-reschedule-today"
                className="text-xs font-semibold px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-500/30 disabled:opacity-50 transition-colors cursor-pointer"
              >
                Move all to Today
              </button>
              <button
                type="button"
                disabled={isReschedulingOverdue}
                onClick={() => void onRescheduleOverdue("tomorrow")}
                data-testid="smart-view-reschedule-tomorrow"
                className="text-xs font-semibold px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-slate-200 border border-white/[0.1] disabled:opacity-50 transition-colors cursor-pointer"
              >
                Tomorrow
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={onBack}
            className="text-xs font-semibold text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] rounded-xl px-3 py-1.5 transition-colors cursor-pointer"
          >
            Back to list
          </button>
        </div>
      </div>

      {isLoading && tasks.length === 0 ? (
        <div className="text-xs text-slate-400 py-8 text-center">
          Loading {meta.title.toLowerCase()} tasks...
        </div>
      ) : tasks.length === 0 ? (
        <div
          className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-8 text-center"
          data-testid={`smart-view-empty-${kind}`}
        >
          <p className="text-sm font-semibold text-slate-200">{meta.emptyTitle}</p>
          <p className="text-xs text-slate-400 mt-1">{meta.emptyBody}</p>
        </div>
      ) : (
        <ul className="space-y-2.5 overflow-y-auto pr-1 pb-6">
          {tasks.map((task) => {
            const canEdit = task.canEdit !== false;
            const prio =
              task.priority && task.priority !== "none"
                ? priorityConfig[task.priority as keyof typeof priorityConfig]
                : null;
            const isRunning = task.startedAt != null;
            return (
              <li
                key={task.id}
                data-testid={`smart-view-task-${task.id}`}
                className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] hover:bg-white/[0.04] p-3.5 transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => onToggleComplete(task)}
                    aria-label={`Mark "${task.text}" complete`}
                    className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                      canEdit
                        ? "border-slate-500 hover:border-themeAccentRing cursor-pointer"
                        : "border-slate-700 opacity-50 cursor-not-allowed"
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => (canEdit ? onEditTask(task) : onJumpToList(task.listId))}
                        className="text-left text-sm font-medium text-slate-100 hover:text-themeAccentText transition-colors cursor-pointer break-words"
                      >
                        {task.text}
                      </button>
                      {prio && (
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${prio.color}`}
                        >
                          {prio.label}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 mt-1">
                      <button
                        type="button"
                        data-testid={`smart-view-list-badge-${task.id}`}
                        onClick={() => onJumpToList(task.listId)}
                        className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-themeAccentBg text-themeAccentText border border-themeAccentRing/25 hover:opacity-90 transition-opacity cursor-pointer"
                      >
                        {task.listName}
                      </button>
                      {task.reminderAt != null && (() => {
                        const passedToday =
                          kind === "today" &&
                          nowMs != null &&
                          isReminderTimePassedToday(task, nowMs, timeZone, todayBounds);
                        return (
                          <span
                            data-testid={
                              passedToday
                                ? `smart-view-reminder-passed-${task.id}`
                                : `smart-view-reminder-${task.id}`
                            }
                            className={`text-[11px] ${
                              kind === "overdue"
                                ? "text-rose-300 font-medium"
                                : passedToday
                                ? "text-amber-400 bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 rounded-md font-medium"
                                : "text-slate-400"
                            }`}
                          >
                            {formatReminderShort(task.reminderAt)}
                          </span>
                        );
                      })()}
                    </div>
                  </div>
                </div>

                {canEdit && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onToggleTimer(task, Date.now())}
                      className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                        isRunning
                          ? "bg-amber-500/20 text-amber-200 border-amber-400/40"
                          : "bg-white/[0.03] text-slate-300 border-white/[0.08] hover:bg-white/[0.06]"
                      }`}
                    >
                      {isRunning
                        ? `Stop (${formatElapsedShort(task.startedAt!, timerNow)})`
                        : "Start"}
                    </button>
                    <button
                      type="button"
                      onClick={() => onEditTask(task)}
                      className="text-[11px] font-semibold px-2.5 py-1 rounded-lg border border-white/[0.08] bg-white/[0.03] text-slate-300 hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      Edit
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
