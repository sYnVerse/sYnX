import { useContext, useEffect, useRef, useState } from "react";
import { useFetcher } from "react-router";
import { GUEST_REMINDER_HINT, GuestContext } from "~/guest-context";
import { canEditReminderText } from "@synx/shared/reminder-ownership";
import { MAX_TASK_TEXT_LENGTH } from "@synx/shared/write-limits";
import type { Todo } from "@synx/backend/services/to-do-manager";
import { formatActivityWhen, priorityConfig } from "~/features/list/format";
import {
  QUICK_REMINDER_PRESETS,
  getTaskDeleteConfirmMessage,
  getTaskDeleteLabel,
} from "~/features/list/task-row-badges";
import { TASK_DURATION_PRESETS } from "~/features/list/components/pickers";
import { useOptimisticField } from "~/features/list/hooks/useOptimisticField";
import { EDIT_TASK_FETCHER_KEYS } from "~/features/list/hooks/useFetcherToast";
import {
  CUSTOM_RECURRENCE_LIMITS,
  CUSTOM_RECURRENCE_UNITS,
  RECURRENCE_PRESETS,
  extractCustomRecurrenceParts,
  formatCompletionDurationLabel,
  formatElapsedTimerLabel,
  formatRecurrenceLabel,
  formatTaskCompletionStatsLine,
  isCustomRecurrence,
  normalizeCustomRecurrence,
  type CustomRecurrenceUnit,
  type RecurrencePattern,
  type TaskCompletionEntry,
  type TaskCompletionStats,
} from "@synx/shared";
import { WebModal } from "~/components/WebModal";
import { UnsavedChangesModal } from "~/components/UnsavedChangesModal";

export interface EditTaskModalProps {
  todo: Todo;
  onClose: () => void;
  canEdit?: boolean;
  /** Child tasks when editing a parent; omitted for subtasks and calendar chips. */
  subtasks?: Todo[];
  completionStats?: TaskCompletionStats | null;
  timerNow?: number;
  onTimerTick?: (now: number) => void;
  onNotify?: (message: string) => void;
  /** Opens another task/subtask in this same modal shell (list page). */
  onOpenTodo?: (todoId: string) => void;
}

const RECURRENCE_OPTIONS = RECURRENCE_PRESETS;

/**
 * Signed-in completion history for one task. Mounted only when signed in so
 * guests never hit the completions API, and so loading state starts as true
 * without a synchronous setState inside an effect.
 */
function TaskCompletionHistoryPanel({
  todoId,
  refreshKey,
}: {
  todoId: string;
  /** Bumps when stats or completion state change so history reloads. */
  refreshKey: string;
}) {
  const [entries, setEntries] = useState<TaskCompletionEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadedKey, setLoadedKey] = useState(`${todoId}:${refreshKey}`);
  const requestKey = `${todoId}:${refreshKey}`;

  // Reset while rendering when the modal switches task or stats refresh.
  if (requestKey !== loadedKey) {
    setLoadedKey(requestKey);
    setEntries(null);
    setError(null);
    setLoading(true);
  }

  useEffect(() => {
    let cancelled = false;

    void fetch(`/api/v1/todos/${encodeURIComponent(todoId)}/completions?limit=20`, {
      credentials: "same-origin",
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error("Couldn't load completion history");
        }
        const data = (await res.json()) as {
          success?: boolean;
          stats?: TaskCompletionStats;
          error?: string;
        };
        if (cancelled) return;
        setEntries(data.stats?.entries ?? []);
        setError(null);
      })
      .catch(() => {
        if (cancelled) return;
        setError("Couldn't load completion history");
        setEntries(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [todoId, refreshKey]);

  return (
    <div className="flex flex-col gap-2" data-testid="edit-modal-completion-history">
      <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
        Completion History
      </span>
      {loading ? (
        <p className="text-[11px] text-slate-500 px-1">Loading history…</p>
      ) : error ? (
        <p className="text-[11px] text-rose-400/90 px-1">{error}</p>
      ) : !entries || entries.length === 0 ? (
        <p className="text-[11px] text-slate-500 rounded-xl bg-white/[0.02] border border-white/[0.06] px-3.5 py-2">
          No completions logged yet for this task.
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5 max-h-40 overflow-y-auto pr-1 scrollbar-thin">
          {entries.map((entry) => (
            <li
              key={entry.id}
              className="flex items-center justify-between gap-3 text-[11px] rounded-lg bg-white/[0.02] border border-white/[0.05] px-3 py-2"
            >
              <span className="text-slate-400 shrink-0">
                {formatActivityWhen(entry.completedAt)}
              </span>
              <span className="text-slate-200 font-medium text-right">
                {formatCompletionDurationLabel(entry.durationSeconds)}
                {entry.estimatedMinutes != null && entry.estimatedMinutes > 0
                  ? ` • est ${entry.estimatedMinutes}m`
                  : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function EditTaskModal({
  todo,
  onClose,
  canEdit = true,
  subtasks = [],
  completionStats,
  timerNow = 0,
  onTimerTick,
  onNotify,
  onOpenTodo,
}: EditTaskModalProps) {
  const textFetcher = useFetcher({ key: EDIT_TASK_FETCHER_KEYS.text });
  const priorityFetcher = useFetcher({ key: EDIT_TASK_FETCHER_KEYS.priority });
  const reminderFetcher = useFetcher({ key: EDIT_TASK_FETCHER_KEYS.reminder });
  const recurrenceFetcher = useFetcher({ key: EDIT_TASK_FETCHER_KEYS.recurrence });
  const durationFetcher = useFetcher({ key: EDIT_TASK_FETCHER_KEYS.duration });
  const deleteFetcher = useFetcher({ key: EDIT_TASK_FETCHER_KEYS.delete });
  const { isLoggedIn, canSetReminders, currentUserId, listOwnerId, onGuestAction } =
    useContext(GuestContext);
  const deleteNeedsApproval =
    isLoggedIn && Boolean(listOwnerId) && listOwnerId !== currentUserId && !todo.canDeleteDirectly;
  const startField = useOptimisticField<
    number | null,
    { success?: boolean; todo?: Todo; error?: string }
  >({
    serverValue: todo.startedAt ?? null,
    fetcherKey: `todo-start-${todo.id}`,
    onError: onNotify,
  });
  const { value: optimisticStartedAt, submit: submitStartField } = startField;
  const isSubtask = Boolean(todo.parentId);
  const isRecurring = Boolean(todo.recurrence && todo.recurrence !== "none");
  const statsLine = formatTaskCompletionStatsLine(completionStats, {
    isRecurring,
    estimatedMinutes: todo.durationMinutes ?? null,
  });

  const handleToggleTimer = (nowMs: number) => {
    if (!canEdit || todo.completed) return;
    onTimerTick?.(nowMs);
    if (optimisticStartedAt != null) {
      if (!isLoggedIn) {
        onGuestAction("cancelStart", { id: todo.id });
      }
      void submitStartField(null, {
        intent: "cancelStart",
        id: todo.id,
        ...(todo.startedAt != null ? { baseStartedAt: String(todo.startedAt) } : {}),
      });
    } else {
      if (!isLoggedIn) {
        onGuestAction("start", { id: todo.id, startedAt: nowMs });
      }
      void submitStartField(nowMs, {
        intent: "start",
        id: todo.id,
        startedAt: String(nowMs),
      });
    }
  };

  // Reminder text goes to the user who set the reminder, so guests or other
  // users on a shared list can't reword tasks with someone else's reminder.
  const canEditText =
    canEdit &&
    (!todo.reminderAt ||
      (canSetReminders && canEditReminderText(todo.reminderUserId, listOwnerId, currentUserId)));
  const inputRef = useRef<HTMLInputElement>(null);

  const [text, setText] = useState(todo.text);
  const [priority, setPriority] = useState<"low" | "medium" | "high" | "none">(
    todo.priority || "none"
  );
  const [recurrence, setRecurrence] = useState<RecurrencePattern>(
    todo.recurrence || "none"
  );
  const [showCustomRecurrence, setShowCustomRecurrence] = useState(() =>
    isCustomRecurrence(todo.recurrence)
  );
  const [customRecurrenceInterval, setCustomRecurrenceInterval] = useState(() =>
    String(extractCustomRecurrenceParts(todo.recurrence).interval)
  );
  const [customRecurrenceUnit, setCustomRecurrenceUnit] = useState<CustomRecurrenceUnit>(
    () => extractCustomRecurrenceParts(todo.recurrence).unit
  );
  const [durationMinutes, setDurationMinutes] = useState<number | null>(
    todo.durationMinutes ?? null
  );

  // Format local string for input datetime-local
  const getDatetimeInputValue = (timestamp?: number) => {
    if (!timestamp) return "";
    const date = new Date(timestamp);
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    return `${y}-${m}-${d}T${hh}:${mm}`;
  };

  const [dateTime, setDateTime] = useState(() => getDatetimeInputValue(todo.reminderAt));
  const [showDiscardPrompt, setShowDiscardPrompt] = useState(false);
  // Set when the prompt was opened by switching to another task, so Discard
  // opens that task instead of closing the modal.
  const [pendingTodoId, setPendingTodoId] = useState<string | null>(null);

  // Reset local form state when switching to another task in the same shell.
  const [prevTodoId, setPrevTodoId] = useState(todo.id);
  if (todo.id !== prevTodoId) {
    setPrevTodoId(todo.id);
    setText(todo.text);
    setPriority(todo.priority || "none");
    setRecurrence(todo.recurrence || "none");
    setShowCustomRecurrence(isCustomRecurrence(todo.recurrence));
    const parts = extractCustomRecurrenceParts(todo.recurrence);
    setCustomRecurrenceInterval(String(parts.interval));
    setCustomRecurrenceUnit(parts.unit);
    setDurationMinutes(todo.durationMinutes ?? null);
    setDateTime(getDatetimeInputValue(todo.reminderAt));
  }

  useEffect(() => {
    inputRef.current?.focus();
  }, [todo.id]);

  const currentReminderVal = todo.reminderAt ? getDatetimeInputValue(todo.reminderAt) : "";
  const currentRecurrence = todo.recurrence || "none";
  const currentDuration = todo.durationMinutes ?? null;
  const parsedCustomRecurrenceNum = /^\d+$/.test(customRecurrenceInterval.trim())
    ? Number(customRecurrenceInterval.trim())
    : NaN;
  const customRecurrenceInvalid =
    !isSubtask &&
    canSetReminders &&
    (showCustomRecurrence || isCustomRecurrence(recurrence)) &&
    !normalizeCustomRecurrence(parsedCustomRecurrenceNum, customRecurrenceUnit);
  const isDirty =
    text.trim() !== todo.text ||
    priority !== (todo.priority || "none") ||
    durationMinutes !== currentDuration ||
    (!isSubtask && dateTime !== currentReminderVal) ||
    (!isSubtask && recurrence !== currentRecurrence);

  const historyRefreshKey = [
    todo.completed ? "1" : "0",
    String(completionStats?.timedCount ?? 0),
    String(completionStats?.lastDurationSeconds ?? ""),
    String(completionStats?.count ?? 0),
  ].join(":");

  // Outside click, Escape, the close buttons and switching to another task all
  // ask first when there are unsaved edits (repeat and duration included).
  const requestClose = () => {
    if (isDirty) {
      setPendingTodoId(null);
      setShowDiscardPrompt(true);
      return;
    }
    onClose();
  };

  const requestOpenTodo = (nextId: string) => {
    if (!onOpenTodo) return;
    if (isDirty) {
      setPendingTodoId(nextId);
      setShowDiscardPrompt(true);
      return;
    }
    onOpenTodo(nextId);
  };

  const handleDiscard = () => {
    setShowDiscardPrompt(false);
    if (pendingTodoId) {
      const nextId = pendingTodoId;
      setPendingTodoId(null);
      onOpenTodo?.(nextId);
      return;
    }
    onClose();
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !text.trim() || customRecurrenceInvalid) return;

    if (canEditText && text.trim() !== todo.text) {
      if (!isLoggedIn) onGuestAction("updateText", { id: todo.id, text: text.trim() });
      textFetcher.submit(
        { intent: "updateText", id: todo.id, text: text.trim() },
        { method: "post" }
      );
    }

    if (priority !== (todo.priority || "none")) {
      if (!isLoggedIn) onGuestAction("updatePriority", { id: todo.id, priority });
      priorityFetcher.submit(
        { intent: "updatePriority", id: todo.id, priority },
        { method: "post" }
      );
    }

    if (!isSubtask) {
      if (canSetReminders && dateTime !== currentReminderVal) {
        const targetTime = dateTime ? new Date(dateTime).getTime().toString() : "";
        if (!isLoggedIn) {
          onGuestAction("updateReminder", {
            id: todo.id,
            reminderAt: dateTime ? Number(targetTime) : undefined,
          });
        }
        reminderFetcher.submit(
          { intent: "updateReminder", id: todo.id, reminderAt: targetTime },
          { method: "post" }
        );
      }

      if (canSetReminders && recurrence !== currentRecurrence) {
        if (!isLoggedIn) onGuestAction("updateRecurrence", { id: todo.id, recurrence });
        recurrenceFetcher.submit(
          { intent: "updateRecurrence", id: todo.id, recurrence },
          { method: "post" }
        );
      }
    }

    if (durationMinutes !== currentDuration) {
      if (!isLoggedIn) {
        onGuestAction("updateDuration", { id: todo.id, durationMinutes });
      }
      durationFetcher.submit(
        {
          intent: "updateDuration",
          id: todo.id,
          durationMinutes: durationMinutes != null ? String(durationMinutes) : "",
        },
        { method: "post" }
      );
    }

    onClose();
  };

  const handleDelete = () => {
    if (!canEdit || todo.pendingDelete) return;
    const message = getTaskDeleteConfirmMessage({
      isSubtask,
      hasSubtasks: subtasks.length > 0,
      deleteNeedsApproval,
    });
    if (confirm(message)) {
      if (!isLoggedIn) onGuestAction("delete", { id: todo.id });
      deleteFetcher.submit({ intent: "delete", id: todo.id }, { method: "post" });
      if (deleteNeedsApproval) {
        onNotify?.("Delete request sent to list owner for approval");
      }
      onClose();
    }
  };

  const title = canEdit
    ? isSubtask
      ? "Edit Subtask Details"
      : "Edit Task Details"
    : isSubtask
      ? "Subtask Details"
      : "Task Details";

  const activeSubtasks = subtasks.filter((s) => !s.completed);
  const completedSubtasks = subtasks.filter((s) => s.completed);

  return (
    <>
      <WebModal
        open
        onRequestClose={requestClose}
        variant="calendar"
        layout="scroll"
        closeOnEscape={!showDiscardPrompt}
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-task-modal-title"
        panelClassName="relative w-full max-w-md p-5 z-10 flex flex-col gap-4 animate-fade-in animate-scale-up"
      >
        <div className="flex items-center justify-between pb-2 border-b border-white/[0.06]">
          <h3
            id="edit-task-modal-title"
            className="font-display font-extrabold text-sm text-slate-50"
          >
            {title}
          </h3>
          <button
            type="button"
            onClick={requestClose}
            aria-label="Dismiss details"
            className="text-slate-500 hover:text-white p-1 hover:bg-white/[0.04] rounded-lg transition cursor-pointer flex items-center justify-center"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSave} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="edit-task-text"
              className="text-[10px] font-bold text-slate-500 uppercase tracking-wider"
            >
              {isSubtask ? "Subtask" : "Task"} Description
            </label>
            <input
              id="edit-task-text"
              ref={inputRef}
              type="text"
              required
              value={text}
              maxLength={MAX_TASK_TEXT_LENGTH}
              disabled={!canEditText}
              title={
                canEditText
                  ? undefined
                  : canEdit
                    ? "Sign in to edit tasks that have reminders"
                    : "View only — you can't edit this list"
              }
              onChange={(e) => setText(e.target.value)}
              className="w-full rounded-xl bg-white/[0.04] border border-white/[0.06] text-slate-200 px-4 py-2.5 text-xs disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50 transition duration-200"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              Priority Level
            </span>
            <div className="grid grid-cols-4 gap-2">
              {(["none", "low", "medium", "high"] as const).map((p) => {
                const isSelected = priority === p;
                const cfg = priorityConfig[p];
                return (
                  <button
                    key={p}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setPriority(p)}
                    className={`text-[10px] font-semibold py-2 rounded-lg border transition duration-200 flex items-center justify-center gap-1.5
                      ${canEdit ? "cursor-pointer" : "cursor-not-allowed opacity-70"}
                      ${
                        isSelected
                          ? `bg-themeAccentBg border-themeAccentRing text-themeAccentText font-bold`
                          : "bg-white/[0.02] border-white/[0.04] text-slate-400 hover:bg-white/[0.04] hover:text-slate-300"
                      }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${cfg.dot}`} />
                    {cfg.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              Estimated Duration
            </span>
            <div className="flex flex-wrap gap-1.5">
              {TASK_DURATION_PRESETS.map((mins) => {
                const isSelected = durationMinutes === mins;
                return (
                  <button
                    key={mins}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => setDurationMinutes(mins)}
                    className={`text-xs px-2.5 py-1.5 rounded-lg border font-medium transition
                      ${canEdit ? "cursor-pointer" : "cursor-not-allowed opacity-70"}
                      ${
                        isSelected
                          ? "bg-themeAccentBg border-themeAccentRing text-themeAccentText font-semibold"
                          : "bg-white/[0.02] border-white/[0.06] text-slate-300 hover:bg-white/[0.04]"
                      }`}
                  >
                    {mins}m
                  </button>
                );
              })}
              {durationMinutes != null && canEdit && (
                <button
                  type="button"
                  onClick={() => setDurationMinutes(null)}
                  className="text-xs px-2.5 py-1.5 rounded-lg border border-transparent text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {!isSubtask && (
            <>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="edit-task-reminder"
                  className="text-[10px] font-bold text-slate-500 uppercase tracking-wider"
                >
                  Due / Reminder Date & Time
                </label>
                <div className="flex gap-2">
                  <input
                    id="edit-task-reminder"
                    type="datetime-local"
                    value={dateTime}
                    disabled={!canEdit || !canSetReminders}
                    onChange={(e) => setDateTime(e.target.value)}
                    className="flex-1 rounded-xl bg-white/[0.04] border border-white/[0.06] text-slate-200 px-4 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50 transition duration-200 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                  {dateTime && canEdit && canSetReminders && (
                    <button
                      type="button"
                      onClick={() => setDateTime("")}
                      className="px-3 py-2 rounded-xl border border-white/[0.06] bg-rose-500/10 hover:bg-rose-500/20 text-rose-450 hover:text-rose-400 text-xs font-semibold transition cursor-pointer"
                      title="Clear date (make unscheduled)"
                    >
                      Clear Date
                    </button>
                  )}
                </div>
                {canEdit && canSetReminders && (
                  <div className="flex flex-wrap gap-1.5 pt-1" role="group" aria-label="Quick reminder presets">
                    {QUICK_REMINDER_PRESETS.map((preset) => (
                      <button
                        key={preset.minutes}
                        type="button"
                        onClick={() => setDateTime(getDatetimeInputValue(Date.now() + preset.minutes * 60_000))}
                        aria-label={preset.ariaLabel}
                        className="text-[11px] font-semibold px-2.5 py-1 rounded-lg border border-white/[0.08] bg-white/[0.03] text-slate-300 hover:bg-themeAccentBg hover:border-themeAccentRing hover:text-themeAccentText transition cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                )}
                {canEdit && !canSetReminders && (
                  <p className="text-[10px] text-slate-500">
                    {GUEST_REMINDER_HINT} on shared lists.
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                  Repeat
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {RECURRENCE_OPTIONS.map((r) => {
                    const isSelected = !showCustomRecurrence && recurrence === r;
                    return (
                      <button
                        key={r}
                        type="button"
                        disabled={!canEdit || !canSetReminders}
                        onClick={() => {
                          setShowCustomRecurrence(false);
                          setRecurrence(r);
                        }}
                        className={`text-[10px] font-semibold py-2 rounded-lg border transition
                          ${canEdit && canSetReminders ? "cursor-pointer" : "cursor-not-allowed opacity-70"}
                          ${
                            isSelected
                              ? "bg-themeAccentBg border-themeAccentRing text-themeAccentText font-bold"
                              : "bg-white/[0.02] border-white/[0.04] text-slate-400 hover:bg-white/[0.04]"
                          }`}
                      >
                        {formatRecurrenceLabel(r)}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    disabled={!canEdit || !canSetReminders}
                    onClick={() => {
                      const parts = extractCustomRecurrenceParts(recurrence);
                      setCustomRecurrenceInterval(String(parts.interval));
                      setCustomRecurrenceUnit(parts.unit);
                      setShowCustomRecurrence(true);
                      const next = normalizeCustomRecurrence(parts.interval, parts.unit);
                      if (next) setRecurrence(next);
                    }}
                    className={`text-[10px] font-semibold py-2 rounded-lg border transition
                      ${canEdit && canSetReminders ? "cursor-pointer" : "cursor-not-allowed opacity-70"}
                      ${
                        showCustomRecurrence || isCustomRecurrence(recurrence)
                          ? "bg-themeAccentBg border-themeAccentRing text-themeAccentText font-bold"
                          : "bg-white/[0.02] border-white/[0.04] text-slate-400 hover:bg-white/[0.04]"
                      }`}
                  >
                    Custom
                  </button>
                </div>
                {(showCustomRecurrence || isCustomRecurrence(recurrence)) && (() => {
                  const limits = CUSTOM_RECURRENCE_LIMITS[customRecurrenceUnit];
                  const parsedNum = /^\d+$/.test(customRecurrenceInterval.trim())
                    ? Number(customRecurrenceInterval.trim())
                    : NaN;
                  const customInvalid = !normalizeCustomRecurrence(parsedNum, customRecurrenceUnit);
                  return (
                    <div className="flex flex-col gap-1 pt-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-slate-400">Every</span>
                        <input
                          type="number"
                          min={limits.min}
                          max={limits.max}
                          aria-label="Custom recurrence interval"
                          disabled={!canEdit || !canSetReminders}
                          value={customRecurrenceInterval}
                          onChange={(e) => {
                            const nextText = e.target.value;
                            setCustomRecurrenceInterval(nextText);
                            const n = /^\d+$/.test(nextText.trim()) ? Number(nextText.trim()) : NaN;
                            const nextPattern = normalizeCustomRecurrence(n, customRecurrenceUnit);
                            if (nextPattern) setRecurrence(nextPattern);
                          }}
                          className="w-16 rounded-lg bg-white/[0.04] border border-white/[0.08] px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50"
                        />
                        <select
                          aria-label="Custom recurrence unit"
                          disabled={!canEdit || !canSetReminders}
                          value={customRecurrenceUnit}
                          onChange={(e) => {
                            const nextUnit = e.target.value as CustomRecurrenceUnit;
                            setCustomRecurrenceUnit(nextUnit);
                            const n = /^\d+$/.test(customRecurrenceInterval.trim())
                              ? Number(customRecurrenceInterval.trim())
                              : NaN;
                            const nextPattern = normalizeCustomRecurrence(n, nextUnit);
                            if (nextPattern) setRecurrence(nextPattern);
                          }}
                          className="rounded-lg bg-slate-900 border border-white/[0.08] px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50"
                        >
                          {CUSTOM_RECURRENCE_UNITS.map((u) => (
                            <option key={u} value={u}>
                              {u}
                            </option>
                          ))}
                        </select>
                      </div>
                      {customInvalid && (
                        <span className="text-[10px] text-rose-400">
                          Enter {limits.min}–{limits.max} {limits.label}.
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>
            </>
          )}

          {((canEdit && !todo.completed) || statsLine) && (
            <div className="flex flex-col gap-2">
              {canEdit && !todo.completed && (
                <div className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.02] border border-white/[0.06] px-3.5 py-2.5">
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    Task Timer
                  </span>
                  {optimisticStartedAt != null ? (
                    <button
                      type="button"
                      data-testid="edit-modal-timer-running"
                      onClick={() => handleToggleTimer(Date.now())}
                      className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 hover:bg-rose-500/15 hover:text-rose-300 hover:border-rose-400/30 transition cursor-pointer flex items-center gap-1.5"
                    >
                      <span>
                        {formatElapsedTimerLabel(
                          optimisticStartedAt,
                          timerNow || optimisticStartedAt
                        )}
                      </span>
                      <span className="text-[10px] opacity-80">• Stop</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="edit-modal-timer-start"
                      onClick={() => handleToggleTimer(Date.now())}
                      className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-emerald-500/15 text-slate-200 hover:text-emerald-300 border border-white/[0.08] hover:border-emerald-400/30 transition cursor-pointer flex items-center gap-1.5"
                    >
                      <span>▶ Start Timer</span>
                    </button>
                  )}
                </div>
              )}

              {statsLine && (
                <div
                  data-testid="edit-modal-completion-stats"
                  className="text-xs text-slate-300 rounded-xl bg-white/[0.02] border border-white/[0.06] px-3.5 py-2"
                >
                  📊 {statsLine}
                </div>
              )}
            </div>
          )}

          {isLoggedIn ? (
            <TaskCompletionHistoryPanel todoId={todo.id} refreshKey={historyRefreshKey} />
          ) : (
            <div className="flex flex-col gap-2" data-testid="edit-modal-completion-history">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                Completion History
              </span>
              <p className="text-[11px] text-slate-500 rounded-xl bg-white/[0.02] border border-white/[0.06] px-3.5 py-2">
                Sign in to see this task&apos;s completion history and timing log in the app.
              </p>
            </div>
          )}

          {isSubtask && todo.parentId && onOpenTodo && (
            <button
              type="button"
              onClick={() => requestOpenTodo(todo.parentId as string)}
              className="self-start text-[11px] font-semibold text-themeAccentText hover:underline cursor-pointer"
            >
              ← Back to parent task
            </button>
          )}

          {!isSubtask && subtasks.length > 0 && (
            <div className="flex flex-col gap-2" data-testid="edit-modal-subtasks">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                Subtasks ({activeSubtasks.length} open
                {completedSubtasks.length > 0 ? `, ${completedSubtasks.length} done` : ""})
              </span>
              <ul className="flex flex-col gap-1 max-h-36 overflow-y-auto pr-1 scrollbar-thin">
                {subtasks.map((sub) => (
                  <li key={sub.id}>
                    <button
                      type="button"
                      onClick={() => requestOpenTodo(sub.id)}
                      disabled={!onOpenTodo}
                      className={`w-full text-left text-xs px-3 py-2 rounded-lg border border-white/[0.05] bg-white/[0.02] flex items-center gap-2 transition
                        ${onOpenTodo ? "hover:bg-white/[0.04] cursor-pointer" : "cursor-default"}
                        ${sub.completed ? "text-slate-500 line-through italic" : "text-slate-200"}`}
                    >
                      <span
                        className={`w-3.5 h-3.5 rounded border flex-shrink-0 flex items-center justify-center ${
                          sub.completed
                            ? "bg-themeAccentBg border-themeAccentRing text-themeAccentText"
                            : "border-slate-600"
                        }`}
                        aria-hidden="true"
                      >
                        {sub.completed && (
                          <svg
                            className="w-2.5 h-2.5"
                            fill="none"
                            viewBox="0 0 24 24"
                            stroke="currentColor"
                            strokeWidth="4"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M5 13l4 4L19 7"
                            />
                          </svg>
                        )}
                      </span>
                      <span className="min-w-0 truncate">{sub.text}</span>
                      {sub.durationMinutes ? (
                        <span className="ml-auto shrink-0 text-[10px] text-slate-500">
                          {sub.durationMinutes}m
                        </span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 mt-2 pt-3 border-t border-white/[0.06]">
            {canEdit ? (
              todo.pendingDelete ? (
                <span
                  className="text-[10px] bg-amber-500/15 text-amber-300 px-2.5 py-1.5 rounded-lg font-bold uppercase tracking-wider border border-amber-400/25"
                  title="Waiting for the list owner to approve deletion"
                >
                  Delete requested
                </span>
              ) : (
                <button
                  type="button"
                  onClick={handleDelete}
                  aria-label={getTaskDeleteLabel(deleteNeedsApproval)}
                  className="text-xs font-semibold text-rose-500 hover:text-rose-400 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/20 px-3.5 py-2.5 rounded-xl transition cursor-pointer flex items-center gap-1"
                >
                  <svg
                    className="w-3.5 h-3.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                    />
                  </svg>
                  {deleteNeedsApproval ? getTaskDeleteLabel(true) : "Delete"}
                </button>
              )
            ) : (
              <span className="text-[10px] text-slate-500 font-medium px-1">View only</span>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={requestClose}
                className="text-xs font-semibold text-slate-500 hover:text-slate-350 px-4 py-2.5 rounded-xl transition cursor-pointer"
              >
                Close
              </button>
              {canEdit && (
                <button
                  type="submit"
                  disabled={!text.trim() || customRecurrenceInvalid}
                  className="text-xs font-semibold bg-gradient-to-r from-themeAccentFrom to-themeAccentTo hover:from-themeAccentFrom hover:to-themeAccentTo text-white px-5 py-2.5 rounded-xl shadow-lg shadow-themeAccentFrom/10 hover:shadow-themeAccentFrom/25 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Save Changes
                </button>
              )}
            </div>
          </div>
        </form>
      </WebModal>
      <UnsavedChangesModal
        open={showDiscardPrompt}
        title="Unsaved changes"
        message="You have unsaved task edits. Discard them?"
        onCancel={() => {
          setShowDiscardPrompt(false);
          setPendingTodoId(null);
        }}
        onDiscard={handleDiscard}
      />
    </>
  );
}
