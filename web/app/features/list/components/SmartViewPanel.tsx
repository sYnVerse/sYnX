import { useState } from 'react';
import {
  UNSAVED_EDIT_BADGE_LABEL,
  formatLoggedTodayBadge,
  getSmartViewBounds,
  hasNonExpiredRecoveredDraftForTodo,
  isReminderTimePassedToday,
  type OverdueRescheduleTarget,
  type QuickScheduleTarget,
  type RecoveredTaskDraft,
  type SmartViewKind,
  type SmartViewTask,
} from '@synx/shared';
import { priorityConfig } from '../format';
import { isTempTodoId } from '../optimistic-ids';
import { ChristmasSparkleBurst } from './ChristmasDecorations';

export interface SmartViewPanelProps {
  kind: SmartViewKind;
  tasks: SmartViewTask[];
  subtasksByParentId?: Record<string, SmartViewTask[]>;
  isLoading?: boolean;
  timerNow?: number;
  nowMs?: number;
  timeZone?: string;
  canSetReminders?: boolean;
  onBack: () => void;
  onJumpToList: (listId: string) => void;
  onToggleComplete: (task: SmartViewTask) => void;
  onToggleTimer: (task: SmartViewTask, nowMs: number) => void;
  onEditTask: (task: SmartViewTask) => void;
  onQuickSchedule?: (task: SmartViewTask, target: QuickScheduleTarget) => void | Promise<void>;
  quickSchedulingIds?: Set<string>;
  onRescheduleOverdue?: (target: OverdueRescheduleTarget) => void | Promise<void>;
  isReschedulingOverdue?: boolean;
  loggedTodaySeconds?: number;
  isSelectionMode?: boolean;
  selectedIds?: Set<string>;
  selectedCount?: number;
  isAllSelected?: boolean;
  onEnterSelectionMode?: () => void;
  onExitSelectionMode?: () => void;
  onSelectAll?: () => void;
  onDeselectAll?: () => void;
  onToggleSelect?: (id: string, opts?: { shiftKey?: boolean }) => void;
  recoveredDrafts?: Record<string, RecoveredTaskDraft>;
  festiveSparklesEnabled?: boolean;
}

const VIEW_META: Record<
  SmartViewKind,
  { title: string; subtitle: string; emptyTitle: string; emptyBody: string }
> = {
  today: {
    title: 'Today',
    subtitle: 'Tasks due today across all your lists',
    emptyTitle: 'Nothing due today',
    emptyBody: 'Tasks with a reminder scheduled for today will appear here.',
  },
  overdue: {
    title: 'Overdue',
    subtitle: 'Tasks past their scheduled reminder across all lists',
    emptyTitle: 'All caught up',
    emptyBody: 'You have no overdue tasks across your lists.',
  },
  upcoming: {
    title: 'Upcoming',
    subtitle: 'Tasks due over the next 7 days across all lists',
    emptyTitle: 'Clear week ahead',
    emptyBody: 'Tasks scheduled in the next 7 days will appear here.',
  },
  unscheduled: {
    title: 'Unscheduled',
    subtitle: 'Tasks without a scheduled reminder across all your lists',
    emptyTitle: 'No unscheduled tasks',
    emptyBody: 'Tasks without a scheduled reminder across all your lists will appear here.',
  },
};

function formatReminderShort(reminderAt: number | null | undefined): string {
  if (!reminderAt) return '';
  try {
    return new Date(reminderAt).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatElapsedShort(startedAt: number, nowMs: number): string {
  const secs = Math.max(0, Math.floor((nowMs - startedAt) / 1000));
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function getSmartViewPriorityConfig(priority: string | undefined) {
  if (priority === 'low' || priority === 'medium' || priority === 'high') {
    return priorityConfig[priority];
  }
  return null;
}

export function SmartViewPanel({
  kind,
  tasks,
  subtasksByParentId,
  isLoading = false,
  timerNow = 0,
  nowMs,
  timeZone,
  canSetReminders = true,
  onBack,
  onJumpToList,
  onToggleComplete,
  onToggleTimer,
  onEditTask,
  onQuickSchedule,
  quickSchedulingIds,
  onRescheduleOverdue,
  isReschedulingOverdue = false,
  loggedTodaySeconds = 0,
  isSelectionMode = false,
  selectedIds,
  selectedCount = 0,
  isAllSelected = false,
  onEnterSelectionMode,
  onExitSelectionMode,
  onSelectAll,
  onDeselectAll,
  onToggleSelect,
  recoveredDrafts,
  festiveSparklesEnabled = false,
}: SmartViewPanelProps) {
  const [expandedParentIds, setExpandedParentIds] = useState<Set<string>>(() => new Set());
  const [sparkleState, setSparkleState] = useState<{ taskId: string; seq: number } | null>(null);
  const triggerTaskSparkle = (task: SmartViewTask) => {
    const hasOpenSubtasks = (subtasksByParentId?.[task.id] ?? []).some((s) => !s.completed);
    if (!task.completed && !hasOpenSubtasks && festiveSparklesEnabled) {
      setSparkleState((prev) => ({
        taskId: task.id,
        seq: (prev?.seq ?? 0) + 1,
      }));
    }
    onToggleComplete(task);
  };
  const meta = VIEW_META[kind];
  const loggedTodayBadge = kind === 'today' ? formatLoggedTodayBadge(loggedTodaySeconds) : null;
  const hasSelectableTasks = tasks.some((t) => t.canEdit !== false);
  const hasEditableOverdue =
    kind === 'overdue' && Boolean(onRescheduleOverdue) && hasSelectableTasks;
  const todayBounds =
    kind === 'today' && nowMs != null ? getSmartViewBounds(nowMs, timeZone) : undefined;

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
                kind === 'overdue' && tasks.length > 0
                  ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                  : 'bg-white/[0.06] text-slate-300'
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
            <div className="flex items-center gap-1.5" data-testid="smart-view-overdue-actions">
              <button
                type="button"
                disabled={isReschedulingOverdue}
                onClick={() => void onRescheduleOverdue('today')}
                data-testid="smart-view-reschedule-today"
                className="text-xs font-semibold px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-500/30 disabled:opacity-50 transition-colors cursor-pointer"
              >
                Move all to Today
              </button>
              <button
                type="button"
                disabled={isReschedulingOverdue}
                onClick={() => void onRescheduleOverdue('tomorrow')}
                data-testid="smart-view-reschedule-tomorrow"
                className="text-xs font-semibold px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-slate-200 border border-white/[0.1] disabled:opacity-50 transition-colors cursor-pointer"
              >
                Tomorrow
              </button>
            </div>
          )}
          {(hasSelectableTasks || isSelectionMode) &&
            onEnterSelectionMode &&
            (isSelectionMode ? (
              <div
                className="flex items-center gap-1.5"
                data-testid="smart-view-selection-controls"
              >
                <span className="text-xs font-semibold text-themeAccentText px-2 py-1 rounded-lg bg-themeAccentBg border border-themeAccentRing/25 tabular-nums">
                  {selectedCount} selected
                </span>
                <button
                  type="button"
                  onClick={isAllSelected ? onDeselectAll : onSelectAll}
                  data-testid="smart-view-select-all"
                  className="text-xs font-semibold px-2.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] text-slate-200 border border-white/[0.08] transition-colors cursor-pointer"
                >
                  {isAllSelected ? 'Deselect all' : 'Select all'}
                </button>
                <button
                  type="button"
                  onClick={onExitSelectionMode}
                  data-testid="smart-view-select-mode-cancel"
                  className="text-xs font-semibold px-2.5 py-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  Done
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onEnterSelectionMode}
                data-testid="smart-view-select-mode-toggle"
                className="text-xs font-semibold text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] rounded-xl px-3 py-1.5 transition-colors cursor-pointer"
              >
                Select
              </button>
            ))}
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
            const isOptimisticPending = isTempTodoId(task.id);
            const canEdit = task.canEdit !== false && !isOptimisticPending;
            const isSelected = Boolean(selectedIds?.has(task.id));
            const prio = getSmartViewPriorityConfig(task.priority);
            const isRunning = task.startedAt != null;
            const subtasks = subtasksByParentId?.[task.id] ?? [];
            const hasSubtasks = subtasks.length > 0;
            const completedSubtaskCount = subtasks.filter((s) => s.completed).length;
            const isExpanded = expandedParentIds.has(task.id);
            const isQuickScheduling = Boolean(quickSchedulingIds?.has(task.id));
            return (
              // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/click-events-have-key-events
              <li
                key={task.id}
                data-testid={`smart-view-task-${task.id}`}
                data-optimistic-pending={isOptimisticPending ? 'true' : undefined}
                aria-busy={isOptimisticPending || undefined}
                onClick={(e) => {
                  if (!canEdit || !onToggleSelect) return;
                  if (isSelectionMode) {
                    e.stopPropagation();
                    if (e.shiftKey) e.preventDefault();
                    onToggleSelect(task.id, { shiftKey: e.shiftKey });
                    return;
                  }
                  if (e.metaKey || e.ctrlKey || e.shiftKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    onToggleSelect(task.id, { shiftKey: e.shiftKey });
                  }
                }}
                className={`flex flex-col gap-2.5 rounded-xl border p-3.5 transition-colors ${
                  isSelectionMode && isSelected
                    ? 'border-themeAccentRing/60 bg-themeAccentBg/20'
                    : 'border-white/[0.06] bg-white/[0.02] hover:bg-white/[0.04]'
                } ${isSelectionMode && canEdit ? 'cursor-pointer select-none' : ''} ${
                  isOptimisticPending ? 'opacity-75' : ''
                }`}
              >
                <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    {isSelectionMode ? (
                      <label
                        className={`relative mt-0.5 w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 transition-colors focus-within:ring-2 focus-within:ring-themeAccentRing/50 ${
                          !canEdit
                            ? 'border-slate-700 bg-slate-800/40 opacity-40 cursor-not-allowed'
                            : isSelected
                              ? 'bg-themeAccentFrom border-themeAccentFrom cursor-pointer'
                              : 'border-slate-400 hover:border-themeAccentRing bg-slate-900/60 cursor-pointer'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          aria-label={`Select "${task.text}"`}
                          data-testid={`smart-view-select-checkbox-${task.id}`}
                          disabled={!canEdit}
                          onChange={() => {}}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!canEdit || !onToggleSelect) return;
                            if (e.shiftKey) e.preventDefault();
                            onToggleSelect(task.id, { shiftKey: e.shiftKey });
                          }}
                          className="appearance-none absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
                        />
                        {isSelected && (
                          <svg
                            className="w-3 h-3 text-white pointer-events-none"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            strokeWidth="3.5"
                          >
                            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                          </svg>
                        )}
                      </label>
                    ) : (
                      <div className="relative mt-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={!canEdit}
                          onClick={() => triggerTaskSparkle(task)}
                          aria-label={`Mark "${task.text}" complete`}
                          className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                            canEdit
                              ? 'border-slate-500 hover:border-themeAccentRing cursor-pointer'
                              : 'border-slate-700 opacity-50 cursor-not-allowed'
                          }`}
                        />
                        {festiveSparklesEnabled && sparkleState?.taskId === task.id && (
                          <ChristmasSparkleBurst key={sparkleState.seq} />
                        )}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            if (isSelectionMode || e.metaKey || e.ctrlKey || e.shiftKey) return;
                            if (canEdit) {
                              onEditTask(task);
                            } else {
                              onJumpToList(task.listId);
                            }
                          }}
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
                        {recoveredDrafts &&
                          hasNonExpiredRecoveredDraftForTodo(recoveredDrafts, task.id) && (
                            <span
                              data-testid={`smart-view-unsaved-badge-${task.id}`}
                              title={UNSAVED_EDIT_BADGE_LABEL}
                              className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/35 shrink-0"
                            >
                              {UNSAVED_EDIT_BADGE_LABEL}
                            </span>
                          )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-1">
                        <button
                          type="button"
                          data-testid={`smart-view-list-badge-${task.id}`}
                          onClick={(e) => {
                            if (isSelectionMode || e.metaKey || e.ctrlKey || e.shiftKey) return;
                            onJumpToList(task.listId);
                          }}
                          className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-themeAccentBg text-themeAccentText border border-themeAccentRing/25 hover:opacity-90 transition-opacity cursor-pointer"
                        >
                          {task.listName}
                        </button>
                        {hasSubtasks && (
                          <button
                            type="button"
                            data-testid={`smart-view-subtasks-toggle-${task.id}`}
                            aria-expanded={isExpanded}
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedParentIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(task.id)) {
                                  next.delete(task.id);
                                } else {
                                  next.add(task.id);
                                }
                                return next;
                              });
                            }}
                            className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/[0.05] hover:bg-white/[0.1] text-slate-300 border border-white/[0.1] transition-colors cursor-pointer"
                          >
                            <svg
                              className={`w-2.5 h-2.5 transition-transform duration-150 ${isExpanded ? 'rotate-90' : ''}`}
                              fill="none"
                              viewBox="0 0 24 24"
                              stroke="currentColor"
                              strokeWidth="2.5"
                            >
                              <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                            </svg>
                            <span>
                              {completedSubtaskCount}/{subtasks.length}{' '}
                              {subtasks.length === 1 ? 'subtask' : 'subtasks'}
                            </span>
                          </button>
                        )}
                        {task.reminderAt != null &&
                          (() => {
                            const passedToday =
                              kind === 'today' &&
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
                                  kind === 'overdue'
                                    ? 'text-rose-300 font-medium'
                                    : passedToday
                                      ? 'text-amber-400 bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 rounded-md font-medium'
                                      : 'text-slate-400'
                                }`}
                              >
                                {formatReminderShort(task.reminderAt)}
                              </span>
                            );
                          })()}
                      </div>
                    </div>
                  </div>

                  {!isSelectionMode && canEdit && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {kind === 'unscheduled' && canSetReminders && onQuickSchedule && (
                        <>
                          <button
                            type="button"
                            disabled={isQuickScheduling}
                            data-testid={`smart-view-quick-today-${task.id}`}
                            onClick={() => void onQuickSchedule(task, 'today')}
                            className="text-[11px] font-semibold px-2.5 py-1 rounded-lg border border-themeAccentRing/30 bg-themeAccentBg/60 text-themeAccentText hover:bg-themeAccentBg disabled:opacity-50 transition-colors cursor-pointer"
                          >
                            Today
                          </button>
                          <button
                            type="button"
                            disabled={isQuickScheduling}
                            data-testid={`smart-view-quick-tomorrow-${task.id}`}
                            onClick={() => void onQuickSchedule(task, 'tomorrow')}
                            className="text-[11px] font-semibold px-2.5 py-1 rounded-lg border border-white/[0.08] bg-white/[0.03] text-slate-200 hover:bg-white/[0.06] disabled:opacity-50 transition-colors cursor-pointer"
                          >
                            Tomorrow
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => onToggleTimer(task, Date.now())}
                        className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                          isRunning
                            ? 'bg-amber-500/20 text-amber-200 border-amber-400/40'
                            : 'bg-white/[0.03] text-slate-300 border-white/[0.08] hover:bg-white/[0.06]'
                        }`}
                      >
                        {isRunning
                          ? `Stop (${formatElapsedShort(task.startedAt!, timerNow)})`
                          : 'Start'}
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
                </div>

                {hasSubtasks && isExpanded && (
                  <ul
                    data-testid={`smart-view-subtasks-list-${task.id}`}
                    className="pl-6 ml-2.5 space-y-1.5 border-l border-white/[0.08]"
                  >
                    {subtasks.map((sub) => {
                      const subIsPending = isTempTodoId(sub.id);
                      const subCanEdit = sub.canEdit !== false && !subIsPending;
                      const subCompleteDisabled = !subCanEdit || isSelectionMode;
                      return (
                        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/click-events-have-key-events
                        <li
                          key={sub.id}
                          data-testid={`smart-view-subtask-${sub.id}`}
                          data-optimistic-pending={subIsPending ? 'true' : undefined}
                          aria-busy={subIsPending || undefined}
                          onClick={(e) => e.stopPropagation()}
                          className={`flex items-center justify-between gap-2 rounded-lg bg-white/[0.02] border border-white/[0.05] px-2.5 py-1.5 ${
                            subIsPending ? 'opacity-75' : ''
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <div className="relative shrink-0">
                              <button
                                type="button"
                                disabled={subCompleteDisabled}
                                data-testid={`smart-view-subtask-complete-${sub.id}`}
                                aria-label={
                                  sub.completed
                                    ? `Mark "${sub.text}" incomplete`
                                    : `Mark "${sub.text}" complete`
                                }
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (isSelectionMode || !subCanEdit) return;
                                  triggerTaskSparkle(sub);
                                }}
                                className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                                  sub.completed
                                    ? `bg-themeAccentFrom border-themeAccentFrom text-white christmas-check-done${isSelectionMode ? ' opacity-50' : ''}`
                                    : subCompleteDisabled
                                      ? 'border-slate-700 opacity-50'
                                      : 'border-slate-500 hover:border-themeAccentRing'
                                } ${subCompleteDisabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                              >
                                {sub.completed && (
                                  <svg
                                    className="w-2.5 h-2.5 text-white"
                                    fill="none"
                                    viewBox="0 0 24 24"
                                    stroke="currentColor"
                                    strokeWidth="3.5"
                                  >
                                    <path
                                      strokeLinecap="round"
                                      strokeLinejoin="round"
                                      d="M5 13l4 4L19 7"
                                    />
                                  </svg>
                                )}
                              </button>
                              {festiveSparklesEnabled && sparkleState?.taskId === sub.id && (
                                <ChristmasSparkleBurst key={sparkleState.seq} />
                              )}
                            </div>
                            <button
                              type="button"
                              data-testid={`smart-view-subtask-title-${sub.id}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (isSelectionMode || e.metaKey || e.ctrlKey || e.shiftKey) return;
                                if (subCanEdit) {
                                  onEditTask(sub);
                                } else {
                                  onJumpToList(sub.listId);
                                }
                              }}
                              className={`text-left text-xs truncate transition-colors ${
                                isSelectionMode ? 'cursor-default' : 'cursor-pointer'
                              } ${
                                sub.completed
                                  ? 'line-through text-slate-500'
                                  : isSelectionMode
                                    ? 'text-slate-300'
                                    : 'text-slate-200 hover:text-themeAccentText'
                              }`}
                            >
                              {sub.text}
                            </button>
                            {recoveredDrafts &&
                              hasNonExpiredRecoveredDraftForTodo(recoveredDrafts, sub.id) && (
                                <span
                                  data-testid={`smart-view-unsaved-badge-${sub.id}`}
                                  title={UNSAVED_EDIT_BADGE_LABEL}
                                  className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/35 shrink-0"
                                >
                                  {UNSAVED_EDIT_BADGE_LABEL}
                                </span>
                              )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
