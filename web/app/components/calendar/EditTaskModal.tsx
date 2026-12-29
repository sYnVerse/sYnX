import { useContext, useEffect, useRef, useState } from 'react';
import { useFetcher } from 'react-router';
import { GUEST_REMINDER_HINT, GuestContext } from '~/guest-context';
import { canEditReminderText } from '@synx/shared/reminder-ownership';
import { MAX_TASK_TEXT_LENGTH } from '@synx/shared/write-limits';
import { API_ENDPOINTS } from '@synx/shared';
import { callWebApi } from '~/lib/api-client';
import type { Todo } from '@synx/backend/services/to-do-manager';
import { formatActivityWhen, priorityConfig } from '~/features/list/format';
import {
  QUICK_REMINDER_PRESETS,
  getTaskDeleteConfirmMessage,
  getTaskDeleteLabel,
} from '~/features/list/task-row-badges';
import { TASK_DURATION_PRESETS } from '~/features/list/components/pickers';
import { useOptimisticField } from '~/features/list/hooks/useOptimisticField';
import { EDIT_TASK_FETCHER_KEYS } from '~/features/list/hooks/useFetcherToast';
import type { EditTaskBatchSaveInput } from '~/features/list/hooks/useEditTaskBatchSave';
import {
  CUSTOM_RECURRENCE_LIMITS,
  CUSTOM_RECURRENCE_UNITS,
  KEEP_MINE_LABEL,
  RECURRENCE_PRESETS,
  USE_LATEST_LABEL,
  applyRecoveredDraftToValues,
  areAllConflictsResolved,
  computeDirtyTodoFields,
  extractCustomRecurrenceParts,
  formatCompletionDurationLabel,
  formatElapsedTimerLabel,
  formatRecurrenceLabel,
  formatTaskCompletionStatsLine,
  getEstimateCalibrationSuggestion,
  getFieldDisplayLabel,
  getRecoveredDraftScope,
  getRecoveredDraftStorageKey,
  isCustomRecurrence,
  normalizeCustomRecurrence,
  resolveModalSaveBaseValues,
  type ConflictResolutionChoice,
  type CustomRecurrenceUnit,
  type EditableTodoField,
  type PriorityLevel,
  type RecurrencePattern,
  type RecoveredTaskDraft,
  type TaskCompletionEntry,
  type TaskCompletionStats,
  type TaskDraftValues,
} from '@synx/shared';
import { WebModal } from '~/components/WebModal';
import { UnsavedChangesModal } from '~/components/UnsavedChangesModal';
import { useRegisterUnsavedChanges } from '~/hooks/useUnsavedChangesGuard';
import { useTaskDraftAutoSave } from '~/features/list/draft-recovery-storage';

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
  onBatchSave?: (input: EditTaskBatchSaveInput) => void;
  recoveredDraft?: RecoveredTaskDraft | null;
  onAutoSaveDraft?: (draft: RecoveredTaskDraft) => void;
  onDiscardDraft?: () => void;
  availableLists?: Array<{ id: string; name: string }>;
}

function isCustomRecurrenceUnit(value: string): value is CustomRecurrenceUnit {
  return CUSTOM_RECURRENCE_UNITS.some((unit) => unit === value);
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

  const lastRefreshKeyRef = useRef(refreshKey);

  useEffect(() => {
    lastRefreshKeyRef.current = refreshKey;
    let cancelled = false;

    void callWebApi(API_ENDPOINTS.todos.completions(todoId, 20), {
      credentials: 'same-origin',
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error("Couldn't load completion history");
        }
        const data = await res.json<{
          success?: boolean;
          stats?: TaskCompletionStats;
          error?: string;
        }>();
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
                  : ''}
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
  onBatchSave,
  recoveredDraft,
  onAutoSaveDraft,
  onDiscardDraft,
  availableLists,
}: EditTaskModalProps) {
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
  const isRecurring = Boolean(todo.recurrence && todo.recurrence !== 'none');
  const statsLine = formatTaskCompletionStatsLine(completionStats, {
    isRecurring,
    estimatedMinutes: todo.durationMinutes ?? null,
  });

  const handleToggleTimer = (nowMs: number) => {
    if (!canEdit || todo.completed) return;
    onTimerTick?.(nowMs);
    if (optimisticStartedAt != null) {
      if (!isLoggedIn) {
        onGuestAction('cancelStart', { id: todo.id });
      }
      void submitStartField(null, {
        intent: 'cancelStart',
        id: todo.id,
        ...(todo.startedAt != null ? { baseStartedAt: String(todo.startedAt) } : {}),
      });
    } else {
      if (!isLoggedIn) {
        onGuestAction('start', { id: todo.id, startedAt: nowMs });
      }
      void submitStartField(nowMs, {
        intent: 'start',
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

  // Format local string for input datetime-local
  const getDatetimeInputValue = (timestamp?: number) => {
    if (!timestamp) return '';
    const date = new Date(timestamp);
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    return `${y}-${m}-${d}T${hh}:${mm}`;
  };

  const activeDraft =
    recoveredDraft && recoveredDraft.kind !== 'inlineText' && recoveredDraft.todoId === todo.id
      ? recoveredDraft
      : null;
  const conflictFields: EditableTodoField[] =
    isLoggedIn && activeDraft?.isConflict
      ? activeDraft.conflictingFields.filter((f) =>
          isSubtask ? f === 'text' || f === 'priority' || f === 'durationMinutes' : true,
        )
      : [];
  const hasConflictUI = conflictFields.length > 0;
  const openKey = todo.id;

  const computeOpenSnapshot = () => {
    const serverBase = {
      text: todo.text,
      priority: todo.priority || 'none',
      reminderAt: todo.reminderAt ?? null,
      reminderInputVal: getDatetimeInputValue(todo.reminderAt),
      recurrence: todo.recurrence || 'none',
      durationMinutes: todo.durationMinutes ?? null,
    };
    const saveBase = resolveModalSaveBaseValues(serverBase, activeDraft, conflictFields);
    const initialValues = activeDraft
      ? applyRecoveredDraftToValues(serverBase, activeDraft)
      : serverBase;
    const effRecurrence = initialValues.recurrence || 'none';
    const effParts = extractCustomRecurrenceParts(effRecurrence);
    const hasDraftReminder = Boolean(activeDraft && activeDraft.dirtyFields.includes('reminderAt'));
    const effDateTime = hasDraftReminder
      ? getDatetimeInputValue(initialValues.reminderAt ?? undefined)
      : serverBase.reminderInputVal;
    const draftReminderSnapshot = hasDraftReminder
      ? {
          inputVal: effDateTime,
          timestamp: initialValues.reminderAt ?? null,
        }
      : null;
    return {
      serverBase,
      saveBase,
      fromDraftSavedAt: activeDraft?.savedAt,
      draftReminderSnapshot,
      text: initialValues.text ?? serverBase.text,
      priority: initialValues.priority || 'none',
      recurrence: effRecurrence,
      showCustomRecurrence: isCustomRecurrence(effRecurrence),
      customRecurrenceInterval: String(effParts.interval),
      customRecurrenceUnit: effParts.unit,
      durationMinutes: initialValues.durationMinutes ?? null,
      dateTime: effDateTime,
      updateRecurrenceAnchor: activeDraft?.draftValues.updateRecurrenceAnchor ?? true,
    };
  };

  const [initialSnapshot] = useState(computeOpenSnapshot);
  const [openBaseValues, setOpenBaseValues] = useState(initialSnapshot.serverBase);
  const [openSaveBaseValues, setOpenSaveBaseValues] = useState(initialSnapshot.saveBase);
  const [openDraftSavedAt, setOpenDraftSavedAt] = useState<number | undefined>(
    initialSnapshot.fromDraftSavedAt,
  );
  const [openDraftReminder, setOpenDraftReminder] = useState(initialSnapshot.draftReminderSnapshot);
  const [text, setText] = useState(initialSnapshot.text);
  const [priority, setPriority] = useState<PriorityLevel>(initialSnapshot.priority);
  const [recurrence, setRecurrence] = useState<RecurrencePattern>(initialSnapshot.recurrence);
  const [showCustomRecurrence, setShowCustomRecurrence] = useState(
    initialSnapshot.showCustomRecurrence,
  );
  const [customRecurrenceInterval, setCustomRecurrenceInterval] = useState(
    initialSnapshot.customRecurrenceInterval,
  );
  const [customRecurrenceUnit, setCustomRecurrenceUnit] = useState<CustomRecurrenceUnit>(
    initialSnapshot.customRecurrenceUnit,
  );
  const [durationMinutes, setDurationMinutes] = useState<number | null>(
    initialSnapshot.durationMinutes,
  );
  const calibrationSuggestion = isRecurring
    ? getEstimateCalibrationSuggestion({
        timedCount: completionStats?.timedCount ?? 0,
        avgSeconds: completionStats?.averageSeconds ?? null,
        estimatedMinutes: durationMinutes,
      })
    : null;
  const [dateTime, setDateTime] = useState(initialSnapshot.dateTime);
  const [updateRecurrenceAnchor, setUpdateRecurrenceAnchor] = useState(
    initialSnapshot.updateRecurrenceAnchor,
  );
  const updateScheduleRadioRef = useRef<HTMLInputElement | null>(null);
  const thisOccurrenceRadioRef = useRef<HTMLInputElement | null>(null);
  const [targetListId, setTargetListId] = useState(todo.listId);
  const [conflictChoices, setConflictChoices] = useState<
    Partial<Record<EditableTodoField, ConflictResolutionChoice>>
  >({});
  const [showDiscardPrompt, setShowDiscardPrompt] = useState(false);
  // Set when the prompt was opened by switching to another task, so Discard
  // opens that task instead of closing the modal.
  const [pendingTodoId, setPendingTodoId] = useState<string | null>(null);

  // Reset local form state only when switching task, so background draft arrivals
  // while the user is actively editing never wipe their inputs.
  const [prevOpenKey, setPrevOpenKey] = useState(openKey);
  if (openKey !== prevOpenKey) {
    setPrevOpenKey(openKey);
    const nextSnap = computeOpenSnapshot();
    setOpenBaseValues(nextSnap.serverBase);
    setOpenSaveBaseValues(nextSnap.saveBase);
    setOpenDraftSavedAt(nextSnap.fromDraftSavedAt);
    setOpenDraftReminder(nextSnap.draftReminderSnapshot);
    setText(nextSnap.text);
    setPriority(nextSnap.priority);
    setRecurrence(nextSnap.recurrence);
    setShowCustomRecurrence(nextSnap.showCustomRecurrence);
    setCustomRecurrenceInterval(nextSnap.customRecurrenceInterval);
    setCustomRecurrenceUnit(nextSnap.customRecurrenceUnit);
    setDurationMinutes(nextSnap.durationMinutes);
    setDateTime(nextSnap.dateTime);
    setUpdateRecurrenceAnchor(nextSnap.updateRecurrenceAnchor);
    setTargetListId(todo.listId);
    setConflictChoices({});
  }

  const parsedCustomRecurrenceNum = /^\d+$/.test(customRecurrenceInterval.trim())
    ? Number(customRecurrenceInterval.trim())
    : NaN;
  const customRecurrenceInvalid =
    !isSubtask &&
    canSetReminders &&
    (showCustomRecurrence || isCustomRecurrence(recurrence)) &&
    !normalizeCustomRecurrence(parsedCustomRecurrenceNum, customRecurrenceUnit);
  const listChanged = !isSubtask && canEdit && targetListId !== todo.listId;
  const resolvedReminderAt =
    dateTime === openBaseValues.reminderInputVal
      ? openBaseValues.reminderAt
      : openDraftReminder && dateTime === openDraftReminder.inputVal
        ? openDraftReminder.timestamp
        : dateTime
          ? new Date(dateTime).getTime()
          : null;
  const showAnchorScope =
    !isSubtask &&
    canEdit &&
    canSetReminders &&
    openBaseValues.recurrence !== 'none' &&
    recurrence !== 'none' &&
    resolvedReminderAt != null &&
    resolvedReminderAt !== openBaseValues.reminderAt;
  const isDirty =
    listChanged ||
    text.trim() !== openSaveBaseValues.text.trim() ||
    priority !== openSaveBaseValues.priority ||
    durationMinutes !== openSaveBaseValues.durationMinutes ||
    (!isSubtask &&
      dateTime !== getDatetimeInputValue(openSaveBaseValues.reminderAt ?? undefined)) ||
    (!isSubtask && recurrence !== openSaveBaseValues.recurrence);

  useRegisterUnsavedChanges(`edit-task-modal:${todo.id}`, isDirty || hasConflictUI);

  const buildActiveDraft = (): RecoveredTaskDraft | null => {
    const allowedFields: EditableTodoField[] = [];
    if (canEditText) allowedFields.push('text');
    allowedFields.push('priority', 'durationMinutes');
    if (!isSubtask && canSetReminders) {
      allowedFields.push('reminderAt', 'recurrence');
    }

    const currentValues: TaskDraftValues = {
      text: text.trim(),
      priority,
      durationMinutes,
      reminderAt: resolvedReminderAt,
      recurrence,
    };

    const { dirtyFields, baseFields } = computeDirtyTodoFields(
      currentValues,
      openSaveBaseValues,
      allowedFields,
    );
    if (dirtyFields.length === 0) return null;

    const draftValues: TaskDraftValues = {};
    for (const field of dirtyFields) {
      if (field === 'text') draftValues.text = text;
      else if (field === 'priority') draftValues.priority = priority;
      else if (field === 'durationMinutes') draftValues.durationMinutes = durationMinutes;
      else if (field === 'reminderAt') {
        draftValues.reminderAt = resolvedReminderAt;
        if (showAnchorScope) {
          draftValues.updateRecurrenceAnchor = updateRecurrenceAnchor;
        }
      } else if (field === 'recurrence') {
        draftValues.recurrence = recurrence;
      }
    }

    return {
      version: 1,
      kind: isSubtask ? 'subtaskModal' : 'modal',
      todoId: todo.id,
      listId: todo.listId,
      userId: isLoggedIn ? currentUserId : undefined,
      isGuest: !isLoggedIn,
      isSubtask,
      dirtyFields,
      draftValues,
      baseFields,
      isConflict: Boolean(activeDraft?.isConflict),
      conflictingFields: activeDraft?.isConflict ? activeDraft.conflictingFields : [],
      serverTodo: activeDraft?.isConflict ? activeDraft.serverTodo : undefined,
      savedAt: Date.now(),
    };
  };

  const hasRestoredDraftOnOpen = openDraftSavedAt != null;
  const draftChangeKey = JSON.stringify([
    text,
    priority,
    durationMinutes,
    dateTime,
    recurrence,
    updateRecurrenceAnchor,
  ]);

  const { markSavedOrDiscarded } = useTaskDraftAutoSave({
    enabled: canEdit && !listChanged,
    isDirty,
    todoId: todo.id,
    changeKey: draftChangeKey,
    buildDraft: buildActiveDraft,
    onSaveDraft: onAutoSaveDraft,
    onClearDraft: onDiscardDraft ? () => onDiscardDraft() : undefined,
    fallbackStorageKey: getRecoveredDraftStorageKey(
      getRecoveredDraftScope({ isGuest: !isLoggedIn, userId: currentUserId }),
    ),
    preserveExistingDraft: hasRestoredDraftOnOpen || Boolean(activeDraft?.isConflict),
  });
  const allConflictsResolved =
    !hasConflictUI || areAllConflictsResolved(conflictFields, conflictChoices);
  const saveDisabled = !text.trim() || customRecurrenceInvalid || !allConflictsResolved;

  const historyRefreshKey = [
    todo.completed ? '1' : '0',
    String(completionStats?.timedCount ?? 0),
    String(completionStats?.lastDurationSeconds ?? ''),
    String(completionStats?.count ?? 0),
  ].join(':');

  // Outside click, Escape, the close buttons and switching to another task all
  // ask first when there are unsaved edits (repeat and duration included).
  const requestClose = () => {
    if (isDirty || hasConflictUI) {
      setPendingTodoId(null);
      setShowDiscardPrompt(true);
      return;
    }
    onClose();
  };

  const requestOpenTodo = (nextId: string) => {
    if (!onOpenTodo) return;
    if (isDirty || hasConflictUI) {
      setPendingTodoId(nextId);
      setShowDiscardPrompt(true);
      return;
    }
    onOpenTodo(nextId);
  };

  const handleDiscard = () => {
    setShowDiscardPrompt(false);
    markSavedOrDiscarded();
    if (activeDraft) {
      onDiscardDraft?.();
    }
    if (pendingTodoId) {
      const nextId = pendingTodoId;
      setPendingTodoId(null);
      onOpenTodo?.(nextId);
      return;
    }
    onClose();
  };

  const handleDiscardRecoveredDraftBanner = () => {
    markSavedOrDiscarded();
    onDiscardDraft?.();
    setOpenSaveBaseValues(openBaseValues);
    setOpenDraftSavedAt(undefined);
    setOpenDraftReminder(null);
    setText(openBaseValues.text);
    setPriority(openBaseValues.priority);
    setDurationMinutes(openBaseValues.durationMinutes);
    setDateTime(openBaseValues.reminderInputVal);
    setRecurrence(openBaseValues.recurrence);
    const parts = extractCustomRecurrenceParts(openBaseValues.recurrence);
    setShowCustomRecurrence(isCustomRecurrence(openBaseValues.recurrence));
    setCustomRecurrenceInterval(String(parts.interval));
    setCustomRecurrenceUnit(parts.unit);
    setTargetListId(todo.listId);
    setConflictChoices({});
  };

  const formatConflictFieldValue = (field: EditableTodoField, values: TaskDraftValues): string => {
    if (field === 'text') {
      return values.text ? `"${values.text}"` : '(empty)';
    }
    if (field === 'priority') {
      return priorityConfig[values.priority || 'none'].label;
    }
    if (field === 'durationMinutes') {
      return values.durationMinutes != null ? `${values.durationMinutes}m` : 'None';
    }
    if (field === 'reminderAt') {
      return values.reminderAt != null ? new Date(values.reminderAt).toLocaleString() : 'None';
    }
    return formatRecurrenceLabel(values.recurrence || 'none');
  };

  const chooseConflictResolution = (field: EditableTodoField, choice: ConflictResolutionChoice) => {
    setConflictChoices((prev) => ({ ...prev, [field]: choice }));
    if (choice === 'mine' && activeDraft) {
      if (field === 'text' && activeDraft.draftValues.text !== undefined) {
        setText(activeDraft.draftValues.text);
      } else if (field === 'priority' && activeDraft.draftValues.priority !== undefined) {
        setPriority(activeDraft.draftValues.priority);
      } else if (field === 'durationMinutes') {
        setDurationMinutes(activeDraft.draftValues.durationMinutes ?? null);
      } else if (field === 'reminderAt') {
        setDateTime(getDatetimeInputValue(activeDraft.draftValues.reminderAt ?? undefined));
      } else if (field === 'recurrence' && activeDraft.draftValues.recurrence !== undefined) {
        const nextRec = activeDraft.draftValues.recurrence;
        setRecurrence(nextRec);
        const parts = extractCustomRecurrenceParts(nextRec);
        setShowCustomRecurrence(isCustomRecurrence(nextRec));
        setCustomRecurrenceInterval(String(parts.interval));
        setCustomRecurrenceUnit(parts.unit);
      }
    } else if (choice === 'latest') {
      if (field === 'text') {
        setText(openBaseValues.text);
      } else if (field === 'priority') {
        setPriority(openBaseValues.priority);
      } else if (field === 'durationMinutes') {
        setDurationMinutes(openBaseValues.durationMinutes);
      } else if (field === 'reminderAt') {
        setDateTime(openBaseValues.reminderInputVal);
      } else if (field === 'recurrence') {
        setRecurrence(openBaseValues.recurrence);
        const parts = extractCustomRecurrenceParts(openBaseValues.recurrence);
        setShowCustomRecurrence(isCustomRecurrence(openBaseValues.recurrence));
        setCustomRecurrenceInterval(String(parts.interval));
        setCustomRecurrenceUnit(parts.unit);
      }
    }
  };

  const renderConflictControls = (field: EditableTodoField) => {
    if (!conflictFields.includes(field) || !activeDraft) return null;
    const choice = conflictChoices[field];
    const fieldLabel = getFieldDisplayLabel(field);
    const draftLabel = formatConflictFieldValue(field, activeDraft.draftValues);
    const latestLabel = formatConflictFieldValue(field, openBaseValues);
    return (
      <div
        data-testid={`conflict-controls-${field}`}
        className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-500/10 border border-amber-400/30 px-2.5 py-2 text-[11px]"
      >
        <div className="flex flex-col gap-0.5 min-w-0">
          <span className="text-amber-200 font-medium truncate">Mine: {draftLabel}</span>
          <span className="text-slate-300 truncate">Latest: {latestLabel}</span>
        </div>
        <fieldset
          aria-label={`${fieldLabel} conflict resolution`}
          className="flex items-center gap-1.5 shrink-0 border-0 p-0 m-0 min-w-0"
        >
          <button
            type="button"
            data-testid={`conflict-keep-mine-${field}`}
            aria-label={`${KEEP_MINE_LABEL} for ${fieldLabel}`}
            aria-pressed={choice === 'mine'}
            onClick={() => chooseConflictResolution(field, 'mine')}
            className={`px-2.5 py-1 rounded-md font-semibold border transition cursor-pointer ${
              choice === 'mine'
                ? 'bg-amber-400 text-slate-950 border-amber-300'
                : 'bg-white/[0.04] text-amber-200 border-amber-400/40 hover:bg-amber-400/20'
            }`}
          >
            {KEEP_MINE_LABEL}
          </button>
          <button
            type="button"
            data-testid={`conflict-use-latest-${field}`}
            aria-label={`${USE_LATEST_LABEL} for ${fieldLabel}`}
            aria-pressed={choice === 'latest'}
            onClick={() => chooseConflictResolution(field, 'latest')}
            className={`px-2.5 py-1 rounded-md font-semibold border transition cursor-pointer ${
              choice === 'latest'
                ? 'bg-themeAccentFrom text-white border-themeAccentRing'
                : 'bg-white/[0.04] text-slate-200 border-white/15 hover:bg-white/[0.08]'
            }`}
          >
            {USE_LATEST_LABEL}
          </button>
        </fieldset>
      </div>
    );
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || saveDisabled) return;

    const allowedFields: EditableTodoField[] = [];
    if (canEditText) allowedFields.push('text');
    allowedFields.push('priority', 'durationMinutes');
    if (!isSubtask && canSetReminders) {
      allowedFields.push('reminderAt', 'recurrence');
    }

    const currentValues: TaskDraftValues = {
      text: text.trim(),
      priority,
      durationMinutes,
      reminderAt: resolvedReminderAt,
      recurrence,
    };

    const { dirtyFields, changes, baseFields } = computeDirtyTodoFields(
      currentValues,
      openSaveBaseValues,
      allowedFields,
    );

    markSavedOrDiscarded();
    if (onBatchSave) {
      onBatchSave({
        todo,
        dirtyFields,
        changes,
        baseFields,
        ...(showAnchorScope ? { updateRecurrenceAnchor } : {}),
        targetListId: listChanged ? targetListId : undefined,
        fromDraftSavedAt: openDraftSavedAt,
      });
    } else if ((dirtyFields.length > 0 || listChanged) && !isLoggedIn) {
      onGuestAction('updateTodo', {
        id: todo.id,
        listId: todo.listId,
        ...(listChanged ? { targetListId } : {}),
        ...(showAnchorScope ? { updateRecurrenceAnchor } : {}),
        ...changes,
      });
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
      if (!isLoggedIn) onGuestAction('delete', { id: todo.id });
      void deleteFetcher.submit({ intent: 'delete', id: todo.id }, { method: 'post' });
      if (deleteNeedsApproval) {
        onNotify?.('Delete request sent to list owner for approval');
      }
      onClose();
    }
  };

  const title = canEdit
    ? isSubtask
      ? 'Edit Subtask Details'
      : 'Edit Task Details'
    : isSubtask
      ? 'Subtask Details'
      : 'Task Details';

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
        asDialog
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
          {hasConflictUI && (
            <output
              data-testid="edit-modal-conflict-banner"
              className="block rounded-xl bg-amber-500/10 border border-amber-400/35 px-3.5 py-2.5 text-[11px] text-amber-200"
            >
              Changed on another device. Pick Keep mine or Use latest for each highlighted field
              before saving.
            </output>
          )}

          {hasRestoredDraftOnOpen && Boolean(activeDraft) && !hasConflictUI && (
            <output
              data-testid="edit-modal-restored-draft-banner"
              className="flex items-center justify-between gap-3 rounded-xl bg-amber-500/10 border border-amber-400/30 px-3.5 py-2 text-[11px] text-amber-200"
            >
              <span>Restored unsaved draft</span>
              <button
                type="button"
                data-testid="edit-modal-discard-draft-btn"
                onClick={handleDiscardRecoveredDraftBanner}
                className="px-2 py-0.5 rounded-md font-semibold text-amber-100 bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 transition-colors cursor-pointer shrink-0"
              >
                Discard
              </button>
            </output>
          )}

          <div
            data-testid={conflictFields.includes('text') ? 'conflict-field-text' : undefined}
            className={`flex flex-col gap-1.5 ${
              conflictFields.includes('text')
                ? 'rounded-xl border border-amber-400/50 bg-amber-500/[0.06] p-2.5'
                : ''
            }`}
          >
            <label
              htmlFor="edit-task-text"
              className="text-[10px] font-bold text-slate-500 uppercase tracking-wider"
            >
              {isSubtask ? 'Subtask' : 'Task'} Description
            </label>
            <input
              id="edit-task-text"
              type="text"
              required
              value={text}
              maxLength={MAX_TASK_TEXT_LENGTH}
              disabled={!canEditText}
              title={
                canEditText
                  ? undefined
                  : canEdit
                    ? 'Sign in to edit tasks that have reminders'
                    : "View only — you can't edit this list"
              }
              onChange={(e) => {
                setText(e.target.value);
                if (conflictChoices.text === 'latest') {
                  setConflictChoices((prev) => ({ ...prev, text: 'mine' }));
                }
              }}
              className="w-full rounded-xl bg-white/[0.04] border border-white/[0.06] text-slate-200 px-4 py-2.5 text-xs disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50 transition duration-200"
            />
            {renderConflictControls('text')}
          </div>

          <div
            data-testid={
              conflictFields.includes('priority') ? 'conflict-field-priority' : undefined
            }
            className={`flex flex-col gap-1.5 ${
              conflictFields.includes('priority')
                ? 'rounded-xl border border-amber-400/50 bg-amber-500/[0.06] p-2.5'
                : ''
            }`}
          >
            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
              Priority Level
            </span>
            <div className="grid grid-cols-4 gap-2">
              {(['none', 'low', 'medium', 'high'] as const).map((p) => {
                const isSelected = priority === p;
                const cfg = priorityConfig[p];
                return (
                  <button
                    key={p}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => {
                      setPriority(p);
                      if (conflictChoices.priority === 'latest') {
                        setConflictChoices((prev) => ({ ...prev, priority: 'mine' }));
                      }
                    }}
                    className={`text-[10px] font-semibold py-2 rounded-lg border transition duration-200 flex items-center justify-center gap-1.5
                      ${canEdit ? 'cursor-pointer' : 'cursor-not-allowed opacity-70'}
                      ${
                        isSelected
                          ? `bg-themeAccentBg border-themeAccentRing text-themeAccentText font-bold`
                          : 'bg-white/[0.02] border-white/[0.04] text-slate-400 hover:bg-white/[0.04] hover:text-slate-300'
                      }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${cfg.dot}`} />
                    {cfg.label}
                  </button>
                );
              })}
            </div>
            {renderConflictControls('priority')}
          </div>

          {!isSubtask && canEdit && availableLists && availableLists.length > 1 && (
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="edit-task-move-list"
                className="text-[10px] font-bold text-slate-500 uppercase tracking-wider"
              >
                Move to list
              </label>
              <select
                id="edit-task-move-list"
                data-testid="edit-task-move-list"
                value={targetListId}
                onChange={(e) => setTargetListId(e.target.value)}
                className="rounded-lg bg-slate-950 border border-white/[0.08] text-slate-200 text-xs px-3 py-2 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50 cursor-pointer"
              >
                {availableLists.map((list) => (
                  <option key={list.id} value={list.id} className="bg-slate-900 text-slate-100">
                    {list.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div
            data-testid={
              conflictFields.includes('durationMinutes')
                ? 'conflict-field-durationMinutes'
                : undefined
            }
            className={`flex flex-col gap-1.5 ${
              conflictFields.includes('durationMinutes')
                ? 'rounded-xl border border-amber-400/50 bg-amber-500/[0.06] p-2.5'
                : ''
            }`}
          >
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
                    onClick={() => {
                      setDurationMinutes(mins);
                      if (conflictChoices.durationMinutes === 'latest') {
                        setConflictChoices((prev) => ({
                          ...prev,
                          durationMinutes: 'mine',
                        }));
                      }
                    }}
                    className={`text-xs px-2.5 py-1.5 rounded-lg border font-medium transition
                      ${canEdit ? 'cursor-pointer' : 'cursor-not-allowed opacity-70'}
                      ${
                        isSelected
                          ? 'bg-themeAccentBg border-themeAccentRing text-themeAccentText font-semibold'
                          : 'bg-white/[0.02] border-white/[0.06] text-slate-300 hover:bg-white/[0.04]'
                      }`}
                  >
                    {mins}m
                  </button>
                );
              })}
              {durationMinutes != null && canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    setDurationMinutes(null);
                    if (conflictChoices.durationMinutes === 'latest') {
                      setConflictChoices((prev) => ({
                        ...prev,
                        durationMinutes: 'mine',
                      }));
                    }
                  }}
                  className="text-xs px-2.5 py-1.5 rounded-lg border border-transparent text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
            {renderConflictControls('durationMinutes')}
          </div>

          {!isSubtask && (
            <>
              <div
                data-testid={
                  conflictFields.includes('reminderAt') ? 'conflict-field-reminderAt' : undefined
                }
                className={`flex flex-col gap-1.5 ${
                  conflictFields.includes('reminderAt')
                    ? 'rounded-xl border border-amber-400/50 bg-amber-500/[0.06] p-2.5'
                    : ''
                }`}
              >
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
                    onChange={(e) => {
                      setDateTime(e.target.value);
                      if (conflictChoices.reminderAt === 'latest') {
                        setConflictChoices((prev) => ({ ...prev, reminderAt: 'mine' }));
                      }
                    }}
                    className="flex-1 rounded-xl bg-white/[0.04] border border-white/[0.06] text-slate-200 px-4 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50 transition duration-200 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                  {dateTime && canEdit && canSetReminders && (
                    <button
                      type="button"
                      onClick={() => {
                        setDateTime('');
                        if (conflictChoices.reminderAt === 'latest') {
                          setConflictChoices((prev) => ({ ...prev, reminderAt: 'mine' }));
                        }
                      }}
                      className="px-3 py-2 rounded-xl border border-white/[0.06] bg-rose-500/10 hover:bg-rose-500/20 text-rose-450 hover:text-rose-400 text-xs font-semibold transition cursor-pointer"
                      title="Clear date (make unscheduled)"
                    >
                      Clear Date
                    </button>
                  )}
                </div>
                {canEdit && canSetReminders && (
                  <fieldset
                    className="flex flex-wrap gap-1.5 pt-1 border-0 p-0 m-0 min-w-0"
                    aria-label="Quick reminder presets"
                  >
                    {QUICK_REMINDER_PRESETS.map((preset) => (
                      <button
                        key={preset.minutes}
                        type="button"
                        onClick={() => {
                          setDateTime(getDatetimeInputValue(Date.now() + preset.minutes * 60_000));
                          if (conflictChoices.reminderAt === 'latest') {
                            setConflictChoices((prev) => ({ ...prev, reminderAt: 'mine' }));
                          }
                        }}
                        aria-label={preset.ariaLabel}
                        className="text-[11px] font-semibold px-2.5 py-1 rounded-lg border border-white/[0.08] bg-white/[0.03] text-slate-300 hover:bg-themeAccentBg hover:border-themeAccentRing hover:text-themeAccentText transition cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </fieldset>
                )}
                {canEdit && !canSetReminders && (
                  <p className="text-[10px] text-slate-500">
                    {GUEST_REMINDER_HINT} on shared lists.
                  </p>
                )}
                {renderConflictControls('reminderAt')}
              </div>

              <div
                data-testid={
                  conflictFields.includes('recurrence') ? 'conflict-field-recurrence' : undefined
                }
                className={`flex flex-col gap-1.5 ${
                  conflictFields.includes('recurrence')
                    ? 'rounded-xl border border-amber-400/50 bg-amber-500/[0.06] p-2.5'
                    : ''
                }`}
              >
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
                          if (conflictChoices.recurrence === 'latest') {
                            setConflictChoices((prev) => ({ ...prev, recurrence: 'mine' }));
                          }
                        }}
                        className={`text-[10px] font-semibold py-2 rounded-lg border transition
                          ${canEdit && canSetReminders ? 'cursor-pointer' : 'cursor-not-allowed opacity-70'}
                          ${
                            isSelected
                              ? 'bg-themeAccentBg border-themeAccentRing text-themeAccentText font-bold'
                              : 'bg-white/[0.02] border-white/[0.04] text-slate-400 hover:bg-white/[0.04]'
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
                      if (conflictChoices.recurrence === 'latest') {
                        setConflictChoices((prev) => ({ ...prev, recurrence: 'mine' }));
                      }
                    }}
                    className={`text-[10px] font-semibold py-2 rounded-lg border transition
                      ${canEdit && canSetReminders ? 'cursor-pointer' : 'cursor-not-allowed opacity-70'}
                      ${
                        showCustomRecurrence || isCustomRecurrence(recurrence)
                          ? 'bg-themeAccentBg border-themeAccentRing text-themeAccentText font-bold'
                          : 'bg-white/[0.02] border-white/[0.04] text-slate-400 hover:bg-white/[0.04]'
                      }`}
                  >
                    Custom
                  </button>
                </div>
                {(showCustomRecurrence || isCustomRecurrence(recurrence)) &&
                  (() => {
                    const limits = CUSTOM_RECURRENCE_LIMITS[customRecurrenceUnit];
                    const parsedNum = /^\d+$/.test(customRecurrenceInterval.trim())
                      ? Number(customRecurrenceInterval.trim())
                      : NaN;
                    const customInvalid = !normalizeCustomRecurrence(
                      parsedNum,
                      customRecurrenceUnit,
                    );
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
                              const n = /^\d+$/.test(nextText.trim())
                                ? Number(nextText.trim())
                                : NaN;
                              const nextPattern = normalizeCustomRecurrence(
                                n,
                                customRecurrenceUnit,
                              );
                              if (nextPattern) setRecurrence(nextPattern);
                              if (conflictChoices.recurrence === 'latest') {
                                setConflictChoices((prev) => ({ ...prev, recurrence: 'mine' }));
                              }
                            }}
                            className="w-16 rounded-lg bg-white/[0.04] border border-white/[0.08] px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50"
                          />
                          <select
                            aria-label="Custom recurrence unit"
                            disabled={!canEdit || !canSetReminders}
                            value={customRecurrenceUnit}
                            onChange={(e) => {
                              if (!isCustomRecurrenceUnit(e.target.value)) return;
                              const nextUnit = e.target.value;
                              setCustomRecurrenceUnit(nextUnit);
                              const n = /^\d+$/.test(customRecurrenceInterval.trim())
                                ? Number(customRecurrenceInterval.trim())
                                : NaN;
                              const nextPattern = normalizeCustomRecurrence(n, nextUnit);
                              if (nextPattern) setRecurrence(nextPattern);
                              if (conflictChoices.recurrence === 'latest') {
                                setConflictChoices((prev) => ({ ...prev, recurrence: 'mine' }));
                              }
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
                {renderConflictControls('recurrence')}
              </div>
              {showAnchorScope && (
                <div className="flex flex-col gap-1.5" data-testid="recurrence-anchor-scope">
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    Reschedule Scope
                  </span>
                  {(() => {
                    const handleAnchorScopeKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
                      if (
                        e.key !== 'ArrowLeft' &&
                        e.key !== 'ArrowRight' &&
                        e.key !== 'ArrowUp' &&
                        e.key !== 'ArrowDown'
                      ) {
                        return;
                      }
                      e.preventDefault();
                      const nextUpdateAnchor = !updateRecurrenceAnchor;
                      setUpdateRecurrenceAnchor(nextUpdateAnchor);
                      const nextTarget = nextUpdateAnchor
                        ? updateScheduleRadioRef.current
                        : thisOccurrenceRadioRef.current;
                      nextTarget?.focus();
                    };
                    return (
                      <div
                        role="radiogroup"
                        aria-label="Reschedule scope"
                        className="grid grid-cols-2 gap-1.5 rounded-xl bg-white/[0.03] border border-white/[0.06] p-1"
                      >
                        <label
                          className={`relative text-center px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer focus-within:ring-2 focus-within:ring-themeAccentRing/50 ${
                            updateRecurrenceAnchor
                              ? 'bg-themeAccent/25 text-themeAccentText border border-themeAccent/40'
                              : 'text-slate-400 hover:text-slate-200 border border-transparent'
                          }`}
                        >
                          <input
                            ref={updateScheduleRadioRef}
                            type="radio"
                            name={`recurrence-anchor-scope-${todo.id}`}
                            checked={updateRecurrenceAnchor}
                            onChange={() => setUpdateRecurrenceAnchor(true)}
                            onKeyDown={handleAnchorScopeKeyDown}
                            className="appearance-none absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                          />
                          Update recurring schedule
                        </label>
                        <label
                          className={`relative text-center px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer focus-within:ring-2 focus-within:ring-themeAccentRing/50 ${
                            !updateRecurrenceAnchor
                              ? 'bg-themeAccent/25 text-themeAccentText border border-themeAccent/40'
                              : 'text-slate-400 hover:text-slate-200 border border-transparent'
                          }`}
                        >
                          <input
                            ref={thisOccurrenceRadioRef}
                            type="radio"
                            name={`recurrence-anchor-scope-${todo.id}`}
                            checked={!updateRecurrenceAnchor}
                            onChange={() => setUpdateRecurrenceAnchor(false)}
                            onKeyDown={handleAnchorScopeKeyDown}
                            className="appearance-none absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                          />
                          This occurrence only
                        </label>
                      </div>
                    );
                  })()}
                </div>
              )}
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
                          timerNow || optimisticStartedAt,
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
                  className="text-xs text-slate-300 rounded-xl bg-white/[0.02] border border-white/[0.06] px-3.5 py-2 space-y-1.5"
                >
                  <div>📊 {statsLine}</div>
                  {canEdit && calibrationSuggestion !== null && (
                    <button
                      type="button"
                      data-testid="estimate-calibration-chip"
                      onClick={() => setDurationMinutes(calibrationSuggestion)}
                      className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-themeAccentText bg-themeAccentBg/60 hover:bg-themeAccentBg border border-themeAccentRing/30 rounded-lg px-2.5 py-1 transition-colors cursor-pointer"
                    >
                      Usually takes ~{calibrationSuggestion}m — update estimate?
                    </button>
                  )}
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

          {isSubtask &&
            todo.parentId &&
            onOpenTodo &&
            (() => {
              const parentId = todo.parentId;
              return (
                <button
                  type="button"
                  onClick={() => requestOpenTodo(parentId)}
                  className="self-start text-[11px] font-semibold text-themeAccentText hover:underline cursor-pointer"
                >
                  ← Back to parent task
                </button>
              );
            })()}

          {!isSubtask && subtasks.length > 0 && (
            <div className="flex flex-col gap-2" data-testid="edit-modal-subtasks">
              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                Subtasks ({activeSubtasks.length} open
                {completedSubtasks.length > 0 ? `, ${completedSubtasks.length} done` : ''})
              </span>
              <ul className="flex flex-col gap-1 max-h-36 overflow-y-auto pr-1 scrollbar-thin">
                {subtasks.map((sub) => (
                  <li key={sub.id}>
                    <button
                      type="button"
                      onClick={() => requestOpenTodo(sub.id)}
                      disabled={!onOpenTodo}
                      className={`w-full text-left text-xs px-3 py-2 rounded-lg border border-white/[0.05] bg-white/[0.02] flex items-center gap-2 transition
                        ${onOpenTodo ? 'hover:bg-white/[0.04] cursor-pointer' : 'cursor-default'}
                        ${sub.completed ? 'text-slate-500 line-through italic' : 'text-slate-200'}`}
                    >
                      <span
                        className={`w-3.5 h-3.5 rounded border flex-shrink-0 flex items-center justify-center ${
                          sub.completed
                            ? 'bg-themeAccentBg border-themeAccentRing text-themeAccentText'
                            : 'border-slate-600'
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
                            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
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
                  {deleteNeedsApproval ? getTaskDeleteLabel(true) : 'Delete'}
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
                  disabled={saveDisabled}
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
