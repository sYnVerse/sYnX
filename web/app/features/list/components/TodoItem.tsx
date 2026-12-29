import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useFetcher } from 'react-router';
import { GuestContext } from '~/guest-context';
import { canEditReminderText } from '@synx/shared/reminder-ownership';
import { MAX_TASK_TEXT_LENGTH } from '@synx/shared/write-limits';
import {
  ALREADY_COMPLETED_OCCURRENCE_MESSAGE,
  DEFAULT_TASK_SORT_MODE,
  UNSAVED_EDIT_BADGE_LABEL,
  canMoveTaskInDirection,
  findCaseInsensitiveMatches,
  formatElapsedTimerLabel,
  formatRescheduledToast,
  formatTaskCompletionStatsLine,
  getRecoveredDraftScope,
  getRecoveredDraftStorageKey,
  getSmartViewBounds,
  hasNonExpiredRecoveredDraftForTodo,
  isReminderTimePassedToday,
  splitCompletedTasks,
  splitHighlightSegments,
  type RecoveredTaskDraft,
  type TaskCompletionStats,
  type TaskSortMode,
} from '@synx/shared';
import type { CompletionSummary, Todo } from '@synx/backend/services/to-do-manager';
import { useOptimisticField } from '../hooks/useOptimisticField';
import { CREATE_TASK_FALLBACK_ERROR, isTempTodoId } from '../hooks/useOptimisticCreates';
import type { BatchSaveResponse } from '../hooks/useEditTaskBatchSave';
import { useRegisterUnsavedChanges } from '~/hooks/useUnsavedChangesGuard';
import { useTaskDraftAutoSave } from '../draft-recovery-storage';
import { priorityConfig } from '../format';
import { getTaskDeleteLabel, getTaskRowBadges } from '../task-row-badges';
import { FloatingPopover } from './FloatingPopover';
import { CompletedSectionToggle } from './CompletedSectionToggle';
import { ChristmasSparkleBurst } from './ChristmasDecorations';

export function renderHighlightedText(text: string, query: string) {
  const ranges = findCaseInsensitiveMatches(text, query);
  if (ranges.length === 0) return text;

  return splitHighlightSegments(text, ranges).map((seg, i) =>
    seg.matched ? (
      <mark
        key={i}
        className="bg-themeAccentFrom/20 text-themeAccentText font-semibold rounded px-0.5"
      >
        {seg.text}
      </mark>
    ) : (
      seg.text
    ),
  );
}

export function shouldToastSubtaskCreateFailure(input: {
  isServerSubmit: boolean;
  data?: {
    success?: boolean;
    pendingApproval?: boolean;
    message?: string;
    error?: string;
  };
}): string | null {
  if (!input.isServerSubmit) return null;
  const { data } = input;
  if (data?.pendingApproval && data.message) return data.message;
  if (data?.error) return data.error;
  if (!data || data.success !== true) return CREATE_TASK_FALLBACK_ERROR;
  return null;
}

export interface TodoItemProps {
  todo: Todo;
  subtasks?: Todo[];
  isSubtask?: boolean;
  parentCompleted?: boolean;
  canEdit?: boolean;
  onNotify?: (message: string) => void;
  onBeforeSetCompleted?: (todo: Todo, nextCompleted: boolean) => boolean;
  onOpenSubtasksError?: (todo: Todo, openSubtaskCount: number, pendingDeleteCount?: number) => void;
  onTaskCompleted?: (payload: {
    todo: Todo;
    rescheduled: boolean;
    completion?: CompletionSummary | null;
  }) => void;
  /** Opens the shared task/subtask details modal (list page). */
  onOpenDetails?: (todo: Todo) => void;
  reopenInlineDraft?: { todoId: string; text: string; seq: number } | null;
  onInlineRenameFailure?: (payload: {
    todo: Todo;
    draftText: string;
    baseText: string;
    data?: BatchSaveResponse;
    localWriteFailed?: boolean;
  }) => void;
  onInlineRenameSuccess?: (todoId: string) => void;
  onInlineRenameCancel?: (todoId: string) => void;
  completionStatsByTodoId?: Record<string, TaskCompletionStats>;
  timerNow?: number;
  onTimerTick?: (now: number) => void;
  nowMs?: number;
  timeZone?: string;
  searchQuery?: string;
  sortBy?: TaskSortMode;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onReorderSubtasks?: (parentId: string, orderedIds: string[]) => void;
  onCreateSubtask?: (input: { parentId: string; text: string }) => void;
  onTaskDeleted?: (todoId: string) => void;
  hasUnsavedDraft?: boolean;
  recoveredDrafts?: Record<string, RecoveredTaskDraft>;
  onAutoSaveInlineDraft?: (draft: RecoveredTaskDraft) => void;
  isSelectionMode?: boolean;
  isSelected?: boolean;
  selectedIds?: Set<string>;
  onToggleSelect?: (id: string, opts?: { shiftKey?: boolean }) => void;
  festiveSparklesEnabled?: boolean;
  onFestiveCelebrate?: () => void;
}

export function TodoItem({
  todo,
  subtasks = [],
  isSubtask = false,
  parentCompleted = false,
  canEdit: canEditProp = true,
  onNotify,
  onBeforeSetCompleted,
  onOpenSubtasksError,
  onTaskCompleted,
  onOpenDetails,
  reopenInlineDraft,
  onInlineRenameFailure,
  onInlineRenameSuccess,
  onInlineRenameCancel,
  completionStatsByTodoId,
  timerNow = 0,
  onTimerTick,
  nowMs,
  timeZone,
  searchQuery = '',
  sortBy = DEFAULT_TASK_SORT_MODE,
  canMoveUp = false,
  canMoveDown = false,
  onMoveUp,
  onMoveDown,
  onReorderSubtasks,
  onCreateSubtask,
  onTaskDeleted,
  hasUnsavedDraft = false,
  recoveredDrafts,
  onAutoSaveInlineDraft,
  isSelectionMode = false,
  isSelected = false,
  selectedIds,
  onToggleSelect,
  festiveSparklesEnabled = false,
  onFestiveCelebrate,
}: TodoItemProps) {
  const isOptimisticPending = isTempTodoId(todo.id);
  const canEdit = canEditProp && !isOptimisticPending;
  const { isLoggedIn, canSetReminders, currentUserId, listOwnerId, onGuestAction } =
    useContext(GuestContext);
  // A task's reminder text goes to the user who set the reminder, so guests or
  // other collaborators on a shared list can't reword someone else's reminder.
  const canEditText =
    canEdit &&
    (!todo.reminderAt ||
      (canSetReminders && canEditReminderText(todo.reminderUserId, listOwnerId, currentUserId)));
  // On someone else's Collaborative list, deleting a task you didn't add (or
  // one with subtasks others added) sends a request the owner must approve.
  const deleteNeedsApproval =
    isLoggedIn && Boolean(listOwnerId) && listOwnerId !== currentUserId && !todo.canDeleteDirectly;
  const deleteFetcher = useFetcher<{
    success?: boolean;
    deletedId?: string;
    pendingApproval?: boolean;
    message?: string;
    error?: string;
  }>();
  const subtaskFetcher = useFetcher<{
    success?: boolean;
    pendingApproval?: boolean;
    message?: string;
    error?: string;
  }>();
  const prevSubtaskStateRef = useRef(subtaskFetcher.state);
  const pendingServerSubtaskSubmitRef = useRef(false);

  useEffect(() => {
    const wasActive = prevSubtaskStateRef.current !== 'idle';
    prevSubtaskStateRef.current = subtaskFetcher.state;
    if (!wasActive || subtaskFetcher.state !== 'idle') return;
    const isServerSubmit = pendingServerSubtaskSubmitRef.current;
    pendingServerSubtaskSubmitRef.current = false;
    const message = shouldToastSubtaskCreateFailure({
      isServerSubmit,
      data: subtaskFetcher.data,
    });
    if (message) {
      onNotify?.(message);
    }
  }, [subtaskFetcher.state, subtaskFetcher.data, onNotify]);

  useEffect(() => {
    if (deleteFetcher.state !== 'idle' || !deleteFetcher.data) return;
    const data = deleteFetcher.data;
    if (data.success === true && !data.pendingApproval && data.deletedId) {
      onTaskDeleted?.(data.deletedId);
    }
    if (data.pendingApproval && data.message) {
      onNotify?.(data.message);
    } else if (data.error) {
      onNotify?.(data.error);
    }
  }, [deleteFetcher.state, deleteFetcher.data, onNotify, onTaskDeleted]);

  const [showAddSubtask, setShowAddSubtask] = useState(false);
  // Completed subtasks sit in a section that starts collapsed and isn't remembered.
  const [showCompletedSubtasks, setShowCompletedSubtasks] = useState(false);
  const [subtaskText, setSubtaskText] = useState('');
  const subtaskInputRef = useRef<HTMLInputElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const [sparkleSeq, setSparkleSeq] = useState(0);

  const [isEditing, setIsEditing] = useState(false);
  const [prevIsSelectionMode, setPrevIsSelectionMode] = useState(isSelectionMode);
  if (isSelectionMode !== prevIsSelectionMode) {
    setPrevIsSelectionMode(isSelectionMode);
    if (isSelectionMode && isEditing) {
      setIsEditing(false);
    }
  }
  const [editText, setEditText] = useState(todo.text);
  const hasActiveInlineReopen = Boolean(reopenInlineDraft && reopenInlineDraft.todoId === todo.id);
  const [syncedReopenSeq, setSyncedReopenSeq] = useState<number | null>(null);
  if (hasActiveInlineReopen && reopenInlineDraft && reopenInlineDraft.seq !== syncedReopenSeq) {
    setSyncedReopenSeq(reopenInlineDraft.seq);
    setEditText(reopenInlineDraft.text);
    setIsEditing(true);
  }
  // Reset the edit field when the saved text changes (e.g. after a save or a
  // revalidation), unless the user is actively editing or reopening a draft.
  const [syncedText, setSyncedText] = useState(todo.text);
  if (syncedText !== todo.text) {
    setSyncedText(todo.text);
    if (!isEditing && !hasActiveInlineReopen) {
      setEditText(todo.text);
    }
  }
  const editInputRef = useRef<HTMLInputElement>(null);
  const lastSubmittedEditRef = useRef<{ draftText: string; baseText: string } | null>(null);
  const [flashComplete, setFlashComplete] = useState(false);
  const lastRescheduleToastKey = useRef<string | null>(null);

  const isInlineEditDirty = isEditing && canEditText && editText.trim() !== todo.text.trim();
  useRegisterUnsavedChanges(`inline-edit:${todo.id}`, isInlineEditDirty);

  const existingInlineDraft = recoveredDrafts?.[todo.id];
  const { markSavedOrDiscarded: markInlineSavedOrDiscarded } = useTaskDraftAutoSave({
    enabled: isEditing && canEditText,
    isDirty: isInlineEditDirty,
    todoId: todo.id,
    changeKey: editText,
    buildDraft: () => {
      const trimmed = editText.trim();
      if (!trimmed || trimmed === todo.text.trim()) return null;
      return {
        version: 1,
        kind: 'inlineText',
        todoId: todo.id,
        listId: todo.listId,
        userId: isLoggedIn ? currentUserId : undefined,
        isGuest: !isLoggedIn,
        isSubtask,
        dirtyFields: ['text'],
        draftValues: { text: editText },
        baseFields: { text: todo.text },
        isConflict: Boolean(existingInlineDraft?.isConflict),
        conflictingFields: existingInlineDraft?.isConflict
          ? existingInlineDraft.conflictingFields
          : [],
        serverTodo: existingInlineDraft?.isConflict ? existingInlineDraft.serverTodo : undefined,
        savedAt: Date.now(),
      };
    },
    onSaveDraft: onAutoSaveInlineDraft,
    onClearDraft: onInlineRenameCancel,
    fallbackStorageKey: getRecoveredDraftStorageKey(
      getRecoveredDraftScope({ isGuest: !isLoggedIn, userId: currentUserId }),
    ),
    preserveExistingDraft: Boolean(existingInlineDraft?.isConflict),
  });

  const handleToggleSuccess = useCallback(
    (data: {
      success?: boolean;
      todo?: Todo;
      rescheduled?: boolean;
      alreadyCompleted?: boolean;
      completion?: CompletionSummary | null;
      error?: string;
    }) => {
      const eventKey = data.completion?.id
        ? `c:${data.completion.id}`
        : data.todo
          ? `${data.todo.id}:${data.todo.reminderAt ?? ''}:${data.todo.completed}:${Boolean(data.rescheduled)}:${Boolean(data.alreadyCompleted)}`
          : null;
      if (eventKey && lastRescheduleToastKey.current === eventKey) return;
      if (eventKey) lastRescheduleToastKey.current = eventKey;

      if (data.alreadyCompleted) {
        onNotify?.(ALREADY_COMPLETED_OCCURRENCE_MESSAGE);
        return;
      }

      if (data.rescheduled && data.todo?.reminderAt) {
        setFlashComplete(true);
        setTimeout(() => setFlashComplete(false), 450);
      }

      if (data.todo && (data.rescheduled || data.todo.completed)) {
        if (onTaskCompleted) {
          onTaskCompleted({
            todo: data.todo,
            rescheduled: Boolean(data.rescheduled),
            completion: data.completion ?? null,
          });
        } else if (data.rescheduled && data.todo.reminderAt) {
          onNotify?.(formatRescheduledToast(data.todo.reminderAt));
        }
      }
    },
    [onNotify, onTaskCompleted],
  );

  const toggleField = useOptimisticField<
    boolean,
    {
      success?: boolean;
      todo?: Todo;
      rescheduled?: boolean;
      completion?: CompletionSummary | null;
      error?: string;
      code?: string;
      openSubtaskCount?: number;
      pendingDeleteCount?: number;
    }
  >({
    serverValue: todo.completed,
    fetcherKey: `todo-toggle-${todo.id}`,
    onError: onNotify,
    onErrorData: (data) => {
      if (data.code === 'open_subtasks' && onOpenSubtasksError) {
        onOpenSubtasksError(todo, data.openSubtaskCount ?? 1, data.pendingDeleteCount);
        return true;
      }
      return false;
    },
    onSuccess: handleToggleSuccess,
  });

  const editField = useOptimisticField<string, BatchSaveResponse>({
    serverValue: todo.text,
    fetcherKey: `todo-edit-${todo.id}`,
    onError: onNotify,
    onFailure: (data) => {
      const submitted = lastSubmittedEditRef.current;
      lastSubmittedEditRef.current = null;
      if (!submitted || !onInlineRenameFailure) return false;
      onInlineRenameFailure({
        todo,
        draftText: submitted.draftText,
        baseText: submitted.baseText,
        data,
      });
      return true;
    },
    onSuccess: () => {
      lastSubmittedEditRef.current = null;
      onInlineRenameSuccess?.(todo.id);
    },
  });

  const startField = useOptimisticField<
    number | null,
    { success?: boolean; todo?: Todo; error?: string }
  >({
    serverValue: todo.startedAt ?? null,
    fetcherKey: `todo-start-${todo.id}`,
    onError: onNotify,
  });
  const {
    value: optimisticStartedAt,
    submit: submitStartField,
    isSlowPending: isStartSlowPending,
  } = startField;

  const isRecurring = Boolean(todo.recurrence && todo.recurrence !== 'none');
  const optimisticCompleted = toggleField.value;
  const optimisticText = editField.value;
  const isToggling = toggleField.isPending;
  const isSlowPending = toggleField.isSlowPending || editField.isSlowPending || isStartSlowPending;
  const isDeleting = deleteFetcher.formData?.get('intent') === 'delete';
  const completionStats = completionStatsByTodoId?.[todo.id];
  const statsLine = formatTaskCompletionStatsLine(completionStats, {
    isRecurring,
    estimatedMinutes: todo.durationMinutes ?? null,
  });
  const openDetailsClickTimerRef = useRef<number | null>(null);

  const { active: activeSubtasks, completed: completedSubtasks } = splitCompletedTasks(subtasks);

  useEffect(() => {
    return () => {
      if (openDetailsClickTimerRef.current != null) {
        window.clearTimeout(openDetailsClickTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (showAddSubtask && subtaskInputRef.current) {
      subtaskInputRef.current.focus();
    }
  }, [showAddSubtask]);

  useEffect(() => {
    if (isEditing && editInputRef.current) {
      editInputRef.current.focus();
      editInputRef.current.select();
    }
  }, [isEditing]);

  if (isDeleting) return null;

  const handleAddSubtask = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = subtaskText.trim();
    if (!trimmed || !canEdit || optimisticCompleted) return;
    if (isLoggedIn && onCreateSubtask) {
      onCreateSubtask({ parentId: todo.id, text: trimmed });
      setSubtaskText('');
      setShowAddSubtask(false);
      return;
    }
    if (!isLoggedIn) {
      pendingServerSubtaskSubmitRef.current = false;
      onGuestAction('create', { text: trimmed, parentId: todo.id, priority: 'none' });
    } else {
      pendingServerSubtaskSubmitRef.current = true;
    }
    void subtaskFetcher.submit(
      {
        intent: 'create',
        text: trimmed,
        parentId: todo.id,
        priority: 'none',
      },
      { method: 'post' },
    );
    setSubtaskText('');
    setShowAddSubtask(false);
  };

  const cannotReopenUnderCompletedParent = isSubtask && parentCompleted && optimisticCompleted;

  const handleToggleAction = () => {
    if (!canEdit || (isRecurring && isToggling)) return;
    if (cannotReopenUnderCompletedParent) {
      onNotify?.('Reopen the parent task first.');
      return;
    }
    const nextCompleted = !optimisticCompleted;
    if (onBeforeSetCompleted?.(todo, nextCompleted)) {
      return;
    }
    if (nextCompleted) {
      if (festiveSparklesEnabled) {
        setSparkleSeq((s) => s + 1);
      }
      if (!isLoggedIn) {
        onFestiveCelebrate?.();
      }
    }
    if (nextCompleted && !isRecurring) {
      setShowAddSubtask(false);
    }
    if (!isLoggedIn) {
      onGuestAction('setCompleted', { id: todo.id, completed: nextCompleted });
    }
    void toggleField.submit(nextCompleted, {
      intent: 'setCompleted',
      id: todo.id,
      completed: String(nextCompleted),
      ...(nextCompleted && isRecurring
        ? { expectedReminderAt: todo.reminderAt != null ? String(todo.reminderAt) : '' }
        : {}),
    });
  };

  const handleEditAction = () => {
    const trimmed = editText.trim();
    if (!trimmed || !canEditText) return;
    markInlineSavedOrDiscarded();
    if (trimmed === todo.text) {
      setIsEditing(false);
      onInlineRenameSuccess?.(todo.id);
      return;
    }
    if (!isLoggedIn) {
      const guestOk = onGuestAction('updateText', { id: todo.id, text: trimmed });
      if (guestOk === false) {
        setIsEditing(false);
        onInlineRenameFailure?.({
          todo,
          draftText: trimmed,
          baseText: todo.text,
          localWriteFailed: true,
        });
        return;
      }
    }
    lastSubmittedEditRef.current = { draftText: trimmed, baseText: todo.text };
    setIsEditing(false);
    void editField.submit(trimmed, {
      intent: 'updateText',
      id: todo.id,
      text: trimmed,
      baseFields: JSON.stringify({ text: todo.text }),
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      markInlineSavedOrDiscarded();
      setEditText(optimisticText);
      setIsEditing(false);
      onInlineRenameCancel?.(todo.id);
    }
  };

  const handleToggleTimer = (tickNowMs: number) => {
    if (!canEdit || optimisticCompleted) return;
    onTimerTick?.(tickNowMs);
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
        onGuestAction('start', { id: todo.id, startedAt: tickNowMs });
      }
      void submitStartField(tickNowMs, {
        intent: 'start',
        id: todo.id,
        startedAt: String(tickNowMs),
      });
    }
  };

  const checkboxDisabled =
    !canEdit || (isRecurring && isToggling) || cannotReopenUnderCompletedParent;
  const rowBadges = getTaskRowBadges(todo, { isSubtask });
  const reminderTimingState = (() => {
    if (optimisticCompleted || todo.reminderAt == null || nowMs == null) {
      return 'default' as const;
    }
    const bounds = getSmartViewBounds(nowMs, timeZone);
    if (todo.reminderAt < bounds.startOfToday) {
      return 'overdue' as const;
    }
    if (
      isReminderTimePassedToday(
        { completed: optimisticCompleted, reminderAt: todo.reminderAt },
        nowMs,
        timeZone,
        bounds,
      )
    ) {
      return 'passed_today' as const;
    }
    return 'default' as const;
  })();
  const canShowMoreMenu =
    !isOptimisticPending &&
    Boolean(
      onOpenDetails ||
      (canEditText && !optimisticCompleted && !isEditing) ||
      (canEdit && !todo.pendingDelete),
    );

  const handleRowClick = (e: React.MouseEvent<HTMLLIElement>) => {
    if (!canEdit || !onToggleSelect || isEditing) return;
    if (isSelectionMode) {
      e.stopPropagation();
      if (e.shiftKey) e.preventDefault();
      onToggleSelect(todo.id, { shiftKey: e.shiftKey });
      return;
    }
    if (e.metaKey || e.ctrlKey || e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      onToggleSelect(todo.id, { shiftKey: e.shiftKey });
    }
  };

  return (
    <div className="flex flex-col w-full relative">
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/click-events-have-key-events */}
      <li
        data-task-nav-item="true"
        data-testid={`todo-row-${todo.id}`}
        data-optimistic-pending={isOptimisticPending ? 'true' : undefined}
        aria-busy={isOptimisticPending || undefined}
        tabIndex={-1}
        onClick={handleRowClick}
        className={`group flex flex-wrap lg:flex-nowrap items-center gap-x-2 gap-y-2 sm:gap-x-3 border transition-all duration-300 min-w-0 relative focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50 focus-within:z-40 hover:z-20
          ${
            isSubtask
              ? 'bg-transparent border-transparent py-1.5 px-2 hover:bg-white/[0.02] rounded-lg'
              : 'bg-white/[0.02] hover:bg-white/[0.05] border-white/[0.04] p-3.5 rounded-xl shadow-sm'
          }
          ${isSelectionMode && canEdit ? 'cursor-pointer select-none' : ''}
          ${isSelectionMode && isSelected ? '!border-themeAccentRing/60 !bg-themeAccentBg/20' : ''}
          ${optimisticCompleted || flashComplete ? 'opacity-60' : isOptimisticPending ? 'opacity-75' : 'opacity-100'}`}
      >
        {isSelectionMode ? (
          <label
            className={`relative flex-shrink-0 rounded border-2 flex items-center justify-center transition-all duration-150 focus-within:ring-2 focus-within:ring-themeAccentRing/50 ${
              isSubtask ? 'w-4 h-4' : 'w-5 h-5'
            } ${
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
              aria-label={`Select "${optimisticText}"`}
              data-testid={`select-checkbox-${todo.id}`}
              disabled={!canEdit}
              onChange={() => {}}
              onClick={(e) => {
                e.stopPropagation();
                if (!canEdit || !onToggleSelect) return;
                if (e.shiftKey) e.preventDefault();
                onToggleSelect(todo.id, { shiftKey: e.shiftKey });
              }}
              className="appearance-none absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
            />
            {isSelected && (
              <svg
                className={`text-white pointer-events-none ${isSubtask ? 'w-2.5 h-2.5' : 'w-3 h-3'}`}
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
          <div className="relative flex-shrink-0">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleToggleAction();
              }}
            >
              <button
                type="submit"
                disabled={checkboxDisabled}
                aria-busy={isToggling}
                title={
                  cannotReopenUnderCompletedParent ? 'Reopen the parent task first' : undefined
                }
                className={`rounded-md border-2 flex items-center justify-center transition-all duration-200 ${!checkboxDisabled ? 'cursor-pointer' : 'cursor-default opacity-80'}
                ${isSubtask ? 'w-4 h-4 border-slate-700' : 'w-5 h-5 border-slate-700'}
                ${!checkboxDisabled ? 'hover:border-themeAccentFrom' : ''}
                data-[checked=true]:bg-themeAccentFrom data-[checked=true]:border-themeAccentFrom`}
                data-checked={optimisticCompleted || flashComplete}
              >
                {(optimisticCompleted || flashComplete) && (
                  <svg
                    className={`text-white animate-scale-up ${isSubtask ? 'w-2.5 h-2.5' : 'w-3 h-3'}`}
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth="3.5"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                  </svg>
                )}
              </button>
            </form>
            {festiveSparklesEnabled && sparkleSeq > 0 && <ChristmasSparkleBurst key={sparkleSeq} />}
          </div>
        )}

        {isEditing && canEditText ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleEditAction();
            }}
            className="flex-1 flex items-center gap-2"
          >
            <input
              ref={editInputRef}
              type="text"
              value={editText}
              maxLength={MAX_TASK_TEXT_LENGTH}
              onChange={(e) => setEditText(e.target.value)}
              onKeyDown={handleKeyDown}
              className={`w-full rounded-md bg-white/[0.04] border border-white/[0.1] text-slate-200 px-2 py-1 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50 ${
                isSubtask ? 'text-xs' : 'text-sm'
              }`}
            />
            <button
              type="submit"
              className="text-[10px] bg-themeAccentFrom hover:bg-themeAccentTo text-white px-2 py-1 rounded font-semibold cursor-pointer"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => {
                setEditText(optimisticText);
                setIsEditing(false);
                onInlineRenameCancel?.(todo.id);
              }}
              className="text-[10px] text-slate-500 hover:text-slate-350 px-1 py-1 cursor-pointer"
            >
              Cancel
            </button>
          </form>
        ) : (
          <div className="flex-1 min-w-0 flex flex-col">
            <button
              type="button"
              data-testid="task-title"
              aria-label={onOpenDetails ? `Open details for ${optimisticText}` : undefined}
              disabled={isOptimisticPending || (!onOpenDetails && !canEditText)}
              className={`min-w-0 max-w-full text-left bg-transparent border-0 p-0 break-words lg:truncate transition-all duration-200 ${
                !isOptimisticPending && (onOpenDetails || canEditText)
                  ? 'cursor-pointer hover:text-white'
                  : 'cursor-default'
              } ${isSubtask ? 'text-xs text-slate-350' : 'text-sm text-slate-200'} ${
                optimisticCompleted ? 'line-through text-slate-500 italic opacity-50' : ''
              }`}
              title={
                onOpenDetails
                  ? canEditText
                    ? 'Click for details · double-click to rename'
                    : 'Open details'
                  : canEditText
                    ? 'Double-click to rename'
                    : optimisticText
              }
              onClick={(e) => {
                if (isOptimisticPending) return;
                if (isSelectionMode) return;
                if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                if (!onOpenDetails) return;
                // Open immediately for keyboard activation or when double-click rename is unavailable.
                if (e.detail === 0 || optimisticCompleted || !canEditText) {
                  if (openDetailsClickTimerRef.current != null) {
                    window.clearTimeout(openDetailsClickTimerRef.current);
                    openDetailsClickTimerRef.current = null;
                  }
                  onOpenDetails(todo);
                  return;
                }
                // Delay so a double-click rename can cancel opening the modal.
                if (openDetailsClickTimerRef.current != null) {
                  window.clearTimeout(openDetailsClickTimerRef.current);
                }
                openDetailsClickTimerRef.current = window.setTimeout(() => {
                  openDetailsClickTimerRef.current = null;
                  onOpenDetails(todo);
                }, 250);
              }}
              onDoubleClick={() => {
                if (isSelectionMode) return;
                if (openDetailsClickTimerRef.current != null) {
                  window.clearTimeout(openDetailsClickTimerRef.current);
                  openDetailsClickTimerRef.current = null;
                }
                if (!optimisticCompleted && canEditText) {
                  setEditText(optimisticText);
                  setIsEditing(true);
                }
              }}
            >
              {renderHighlightedText(optimisticText, searchQuery)}
            </button>
            {statsLine && (
              <span
                data-testid="task-completion-stats"
                className="text-[11px] text-slate-400 truncate mt-0.5"
              >
                📊 {statsLine}
              </span>
            )}
          </div>
        )}

        {/* Badges and actions: compact clickable details badges, timer, subtask/order controls, and ••• menu */}
        <div
          className={`flex flex-wrap items-center gap-2 basis-full empty:hidden lg:basis-auto lg:flex-nowrap lg:shrink-0 lg:gap-2.5 lg:pl-0 ${
            isSubtask ? 'pl-6 sm:pl-7' : 'pl-7 sm:pl-8'
          }`}
        >
          {hasUnsavedDraft &&
            (onOpenDetails ? (
              <button
                type="button"
                data-testid={`unsaved-draft-badge-${todo.id}`}
                onClick={() => onOpenDetails(todo)}
                className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/35 text-amber-800 dark:text-amber-300 shrink-0 cursor-pointer hover:bg-amber-500/30 transition-colors"
                title={UNSAVED_EDIT_BADGE_LABEL}
              >
                {UNSAVED_EDIT_BADGE_LABEL}
              </button>
            ) : (
              <span
                data-testid={`unsaved-draft-badge-${todo.id}`}
                className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/35 text-amber-800 dark:text-amber-300 shrink-0"
                title={UNSAVED_EDIT_BADGE_LABEL}
              >
                {UNSAVED_EDIT_BADGE_LABEL}
              </span>
            ))}
          {rowBadges.map((badge) => {
            const badgeClassName =
              badge.kind === 'priority' && badge.priority
                ? `text-[10px] font-semibold flex items-center gap-1.5 px-2 py-0.5 rounded-md border transition-colors ${priorityConfig[badge.priority].bg} ${priorityConfig[badge.priority].border} ${priorityConfig[badge.priority].color}`
                : badge.kind === 'reminder'
                  ? `text-[10px] font-semibold flex items-center gap-1 px-2 py-0.5 rounded-md border transition-colors ${
                      reminderTimingState === 'overdue'
                        ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                        : reminderTimingState === 'passed_today'
                          ? 'bg-amber-500/15 border-amber-500/30 text-amber-400'
                          : badge.reminderSent
                            ? 'bg-slate-800/80 border-slate-700/60 text-slate-400'
                            : 'bg-indigo-500/15 border-indigo-500/30 text-indigo-300'
                    }`
                  : badge.kind === 'recurrence'
                    ? 'text-[9px] bg-themeAccentBg text-themeAccentText px-1.5 py-0.5 rounded font-bold uppercase tracking-wider flex items-center gap-1 border border-themeAccentText/20'
                    : 'text-[10px] bg-themeAccentBg text-themeAccentText px-2 py-0.5 rounded-md font-semibold flex items-center gap-1 border border-themeAccentRing/30';

            const content = (
              <>
                {badge.kind === 'priority' && badge.priority && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${priorityConfig[badge.priority].dot}`}
                  />
                )}
                {badge.kind === 'reminder' && (
                  <svg
                    className="w-3 h-3 shrink-0"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"
                    />
                  </svg>
                )}
                <span className={badge.kind === 'reminder' ? 'max-w-[5.5rem] truncate' : undefined}>
                  {badge.label}
                </span>
              </>
            );

            if (onOpenDetails && !isSelectionMode) {
              return (
                <button
                  key={badge.kind}
                  type="button"
                  data-testid={badge.testId}
                  onClick={() => onOpenDetails(todo)}
                  title={badge.title}
                  aria-label={badge.ariaLabel}
                  className={`${badgeClassName} hover:brightness-110 cursor-pointer`}
                >
                  {content}
                </button>
              );
            }

            return (
              <span
                key={badge.kind}
                data-testid={badge.testId}
                title={badge.title}
                className={badgeClassName}
              >
                {content}
              </span>
            );
          })}

          {/* Task Timer Start / Running Pill */}
          {!isSelectionMode &&
            canEdit &&
            !optimisticCompleted &&
            (optimisticStartedAt != null ? (
              <button
                type="button"
                data-testid="task-timer-running"
                onClick={() => handleToggleTimer(Date.now())}
                aria-label="Stop task timer"
                title="Timer running — click to stop"
                className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 hover:bg-rose-500/15 hover:text-rose-300 hover:border-rose-400/30 transition-all cursor-pointer flex items-center gap-1 whitespace-nowrap"
              >
                {formatElapsedTimerLabel(optimisticStartedAt, timerNow || optimisticStartedAt)}
              </button>
            ) : (
              <button
                type="button"
                data-testid="task-timer-start"
                onClick={() => handleToggleTimer(Date.now())}
                aria-label="Start task timer"
                title="Start task timer"
                className="text-[11px] font-semibold px-1.5 py-0.5 rounded-md text-slate-400 hover:text-emerald-300 hover:bg-emerald-500/10 border border-transparent hover:border-emerald-400/25 transition-all duration-200 cursor-pointer flex items-center gap-1"
              >
                ▶
              </button>
            ))}

          {todo.pendingDelete && (
            <span
              className="text-[9px] bg-amber-500/15 text-amber-300 px-1.5 py-0.5 rounded font-bold uppercase tracking-wider border border-amber-400/25"
              title="Waiting for the list owner to approve deletion"
            >
              Delete requested
            </span>
          )}

          {isSlowPending && (
            <output
              data-slow-pending="true"
              className="inline-block text-[10px] text-amber-300/90 bg-amber-500/10 border border-amber-400/20 px-1.5 py-0.5 rounded font-medium animate-pulse"
            >
              Saving…
            </output>
          )}

          {/* Add Subtask Button (only for parent tasks) */}
          {!isSelectionMode && canEdit && !isSubtask && !optimisticCompleted && (
            <button
              type="button"
              onClick={() => setShowAddSubtask(!showAddSubtask)}
              className="text-slate-500 hover:text-themeAccentText p-1 rounded-lg hover:bg-white/[0.04] transition-all cursor-pointer"
              title="Add Subtask"
              aria-label="Add Subtask"
            >
              <svg
                className="w-4 h-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 9v3m0 0v3m0-3h3m-3 0H9m12 0a9 9 0 11-18 0 9 9 0 0118 0z"
                />
              </svg>
            </button>
          )}

          {!isSelectionMode &&
            canEdit &&
            !optimisticCompleted &&
            !todo.pendingDelete &&
            onMoveUp &&
            onMoveDown && (
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  data-testid={`move-up-${todo.id}`}
                  disabled={!canMoveUp}
                  onClick={onMoveUp}
                  aria-label="Move task up"
                  title={
                    canMoveUp
                      ? 'Move up'
                      : sortBy === 'manual'
                        ? 'Already at top'
                        : 'Switch to Manual sort to move freely'
                  }
                  className="p-1 rounded-lg text-slate-400 hover:text-themeAccentText hover:bg-white/[0.04] disabled:opacity-25 disabled:pointer-events-none transition-all cursor-pointer"
                >
                  <svg
                    className="w-3.5 h-3.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth="2.5"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
                  </svg>
                </button>
                <button
                  type="button"
                  data-testid={`move-down-${todo.id}`}
                  disabled={!canMoveDown}
                  onClick={onMoveDown}
                  aria-label="Move task down"
                  title={
                    canMoveDown
                      ? 'Move down'
                      : sortBy === 'manual'
                        ? 'Already at bottom'
                        : 'Switch to Manual sort to move freely'
                  }
                  className="p-1 rounded-lg text-slate-400 hover:text-themeAccentText hover:bg-white/[0.04] disabled:opacity-25 disabled:pointer-events-none transition-all cursor-pointer"
                >
                  <svg
                    className="w-3.5 h-3.5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth="2.5"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
              </div>
            )}

          {!isSelectionMode && canShowMoreMenu && (
            <>
              <button
                ref={moreButtonRef}
                type="button"
                data-testid="task-more-actions"
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-label="More actions"
                title="More actions"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                className="text-slate-400 hover:text-slate-100 p-1 rounded-lg hover:bg-white/[0.06] transition-all cursor-pointer"
              >
                <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
                  <path d="M6 10a2 2 0 11-4 0 2 2 0 014 0zM12 10a2 2 0 11-4 0 2 2 0 014 0zM18 10a2 2 0 11-4 0 2 2 0 014 0z" />
                </svg>
              </button>

              <FloatingPopover
                open={menuOpen}
                onClose={() => setMenuOpen(false)}
                triggerRef={moreButtonRef}
                className="bg-themeSidebar backdrop-blur-xl border border-themeBorder rounded-lg shadow-2xl py-1 min-w-[190px] flex flex-col animate-fade-in"
              >
                <div
                  role="menu"
                  aria-label={`Actions for ${optimisticText}`}
                  className="flex flex-col"
                >
                  {onOpenDetails && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenDetails(todo);
                      }}
                      className="w-full text-left px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-themeCardHover transition-colors cursor-pointer"
                    >
                      Edit details
                    </button>
                  )}
                  {canEditText && !optimisticCompleted && !isEditing && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setEditText(optimisticText);
                        setIsEditing(true);
                      }}
                      className="w-full text-left px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-themeCardHover transition-colors cursor-pointer"
                    >
                      Rename
                    </button>
                  )}
                  {canEdit && !todo.pendingDelete && (
                    <deleteFetcher.Form
                      method="post"
                      onSubmit={() => {
                        setMenuOpen(false);
                        if (!isLoggedIn) {
                          onGuestAction('delete', { id: todo.id });
                        }
                      }}
                    >
                      <input type="hidden" name="id" value={todo.id} />
                      <input type="hidden" name="intent" value="delete" />
                      <button
                        type="submit"
                        role="menuitem"
                        className="w-full text-left px-3 py-1.5 text-xs font-medium text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      >
                        {getTaskDeleteLabel(deleteNeedsApproval)}
                      </button>
                    </deleteFetcher.Form>
                  )}
                </div>
              </FloatingPopover>
            </>
          )}
        </div>
      </li>

      {/* Render subtasks underneath the parent */}
      {!isSubtask && (subtasks.length > 0 || (showAddSubtask && !optimisticCompleted)) && (
        <div className="pl-6 mt-1 flex flex-col gap-1 border-l border-white/[0.04] ml-5">
          {activeSubtasks.map((sub) => {
            const subUp = canMoveTaskInDirection(activeSubtasks, sub.id, 'up', sortBy);
            const subDown = canMoveTaskInDirection(activeSubtasks, sub.id, 'down', sortBy);
            return (
              <TodoItem
                key={sub.id}
                todo={sub}
                isSubtask={true}
                parentCompleted={optimisticCompleted}
                canEdit={canEdit}
                hasUnsavedDraft={
                  recoveredDrafts
                    ? hasNonExpiredRecoveredDraftForTodo(recoveredDrafts, sub.id)
                    : false
                }
                onNotify={onNotify}
                onTaskDeleted={onTaskDeleted}
                onOpenSubtasksError={onOpenSubtasksError}
                onTaskCompleted={onTaskCompleted}
                onOpenDetails={onOpenDetails}
                reopenInlineDraft={reopenInlineDraft}
                onAutoSaveInlineDraft={onAutoSaveInlineDraft}
                onInlineRenameFailure={onInlineRenameFailure}
                onInlineRenameSuccess={onInlineRenameSuccess}
                onInlineRenameCancel={onInlineRenameCancel}
                completionStatsByTodoId={completionStatsByTodoId}
                timerNow={timerNow}
                onTimerTick={onTimerTick}
                nowMs={nowMs}
                timeZone={timeZone}
                searchQuery={searchQuery}
                sortBy={sortBy}
                canMoveUp={subUp.canMove}
                canMoveDown={subDown.canMove}
                onMoveUp={
                  onReorderSubtasks
                    ? () => subUp.orderedIds && onReorderSubtasks(todo.id, subUp.orderedIds)
                    : undefined
                }
                onMoveDown={
                  onReorderSubtasks
                    ? () => subDown.orderedIds && onReorderSubtasks(todo.id, subDown.orderedIds)
                    : undefined
                }
                isSelectionMode={isSelectionMode}
                isSelected={Boolean(selectedIds?.has(sub.id))}
                selectedIds={selectedIds}
                onToggleSelect={onToggleSelect}
                festiveSparklesEnabled={festiveSparklesEnabled}
                onFestiveCelebrate={onFestiveCelebrate}
              />
            );
          })}

          {/* Completed subtasks, collapsed by default */}
          {completedSubtasks.length > 0 && (
            <CompletedSectionToggle
              count={completedSubtasks.length}
              expanded={showCompletedSubtasks}
              onToggle={() => setShowCompletedSubtasks((open) => !open)}
              itemLabel="subtasks"
              isSubtask
            />
          )}
          {showCompletedSubtasks &&
            completedSubtasks.map((sub) => (
              <TodoItem
                key={sub.id}
                todo={sub}
                isSubtask={true}
                parentCompleted={optimisticCompleted}
                canEdit={canEdit}
                hasUnsavedDraft={
                  recoveredDrafts
                    ? hasNonExpiredRecoveredDraftForTodo(recoveredDrafts, sub.id)
                    : false
                }
                onNotify={onNotify}
                onTaskDeleted={onTaskDeleted}
                onOpenSubtasksError={onOpenSubtasksError}
                onTaskCompleted={onTaskCompleted}
                onOpenDetails={onOpenDetails}
                reopenInlineDraft={reopenInlineDraft}
                onAutoSaveInlineDraft={onAutoSaveInlineDraft}
                onInlineRenameFailure={onInlineRenameFailure}
                onInlineRenameSuccess={onInlineRenameSuccess}
                onInlineRenameCancel={onInlineRenameCancel}
                completionStatsByTodoId={completionStatsByTodoId}
                timerNow={timerNow}
                onTimerTick={onTimerTick}
                nowMs={nowMs}
                timeZone={timeZone}
                searchQuery={searchQuery}
                isSelectionMode={isSelectionMode}
                isSelected={Boolean(selectedIds?.has(sub.id))}
                selectedIds={selectedIds}
                onToggleSelect={onToggleSelect}
                festiveSparklesEnabled={festiveSparklesEnabled}
                onFestiveCelebrate={onFestiveCelebrate}
              />
            ))}

          {/* Inline Add Subtask Input Form */}
          {showAddSubtask && !optimisticCompleted && (
            <form onSubmit={handleAddSubtask} className="flex items-center gap-2 py-1 px-2">
              <input
                ref={subtaskInputRef}
                type="text"
                value={subtaskText}
                maxLength={MAX_TASK_TEXT_LENGTH}
                onChange={(e) => setSubtaskText(e.target.value)}
                placeholder="New subtask name..."
                required
                className="flex-1 text-xs rounded-lg bg-white/[0.03] border border-white/[0.08] text-slate-200 px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-themeAccentRing/50"
              />
              <button
                type="submit"
                className="bg-themeAccentFrom hover:bg-themeAccentTo text-white rounded-lg px-3 py-1.5 text-xs font-semibold"
              >
                Add
              </button>
              <button
                type="button"
                onClick={() => setShowAddSubtask(false)}
                className="text-slate-500 hover:text-slate-350 text-xs px-2"
              >
                Cancel
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
