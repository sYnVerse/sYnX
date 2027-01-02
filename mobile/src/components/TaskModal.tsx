import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Platform,
  ActivityIndicator,
  Keyboard,
} from 'react-native';
import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { DateTimePicker } from '@expo/ui/community/datetime-picker';
import {
  CalendarClock,
  Check,
  ChevronDown,
  Copy,
  Mic,
  MicOff,
  Play,
  Plus,
  Trash2,
  X,
} from 'lucide-react-native';
import { callMobileApi } from '../api/callMobileApi';
import {
  API_ENDPOINTS,
  CUSTOM_RECURRENCE_LIMITS,
  CUSTOM_RECURRENCE_UNITS,
  EDITABLE_TODO_FIELDS,
  KEEP_MINE_LABEL,
  PriorityLevel,
  QUICK_REMINDER_HOURS,
  RecurrencePattern,
  ReminderSelection,
  SUBTASK_EDITABLE_TODO_FIELDS,
  TaskCompletionStats,
  USE_LATEST_LABEL,
  areAllConflictsResolved,
  combineDateAndTime,
  computeDirtyTodoFields,
  defaultPickerValue,
  extractCustomRecurrenceParts,
  formatRecurrenceLabel,
  formatReminderPillLabel,
  formatReminderPreview,
  formatReminderTime,
  formatTaskCompletionStatsLine,
  getEstimateCalibrationSuggestion,
  getFieldDisplayLabel,
  initialReminderSelection,
  isCustomRecurrence,
  nextFullHour,
  nextOccurrenceForHour,
  normalizeCustomRecurrence,
  resolveModalSaveBaseValues,
  resolveReminderAt,
  type ConflictResolutionChoice,
  type CustomRecurrenceUnit,
  type EditableTodoField,
  type RecoveredTaskDraft,
  type TaskDraftValues,
  type TodoBaseFields,
  type UpdateTodoInput,
} from '../shared';
import { useTheme } from '../context/ThemeContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { typography, spacing, MIN_TOUCH_TARGET, getSheetBottomPadding } from '../theme/theme';
import { getErrorMessage } from '../utils/feedback';
import { copyToClipboard } from '../utils/clipboard';
import { useToast } from '../context/ToastContext';
import { usePushPrompt } from '../context/PushPromptContext';
import { useQuickAddPreferences } from '../hooks/useQuickAddPreferences';
import { useTimeFormatPreference } from '../hooks/useTimeFormatPreference';
import { useVoiceQuickAdd } from '../hooks/useVoiceQuickAdd';
import { getTaskInputPlaceholder } from '../shared/quick-add';
import { computeQuickAddFormState } from '../utils/quickAddForm';
import { confirmDiscardIfNeeded } from '../utils/confirmDiscard';
import { isTempTodoId } from '../utils/optimisticIds';
import { MobileModal } from './MobileModal';
import { OnDeviceAiTaskAssist } from './ai/OnDeviceAiTaskAssist';

export interface TaskEditMeta {
  dirtyFields: EditableTodoField[];
  payload: UpdateTodoInput;
  draftValues: TaskDraftValues;
  baseFields: TodoBaseFields;
  fromDraftSavedAt?: number;
}

interface TaskModalProps {
  visible: boolean;
  onClose: () => void;
  /** May return a Promise — sheet stays open until it resolves; closes only on success. */
  onSave: (
    task: {
      text: string;
      priority: PriorityLevel;
      reminderAt?: number | null;
      recurrence: RecurrencePattern;
      durationMinutes?: number | null;
      listId?: string;
    },
    editMeta?: TaskEditMeta,
    options?: { waitForSave?: boolean },
  ) => void | Promise<void>;
  onDelete?: () => void | Promise<void>;
  initialText?: string;
  initialPriority?: PriorityLevel;
  initialReminderAt?: number;
  initialRecurrence?: RecurrencePattern;
  initialDurationMinutes?: number | null;
  baseDay?: string | null;
  isEditing?: boolean;
  taskId?: string;
  smartEnabled?: boolean;
  recoveredDraft?: RecoveredTaskDraft | null;
  onDiscardDraft?: () => void;
  currentListId?: string;
  availableLists?: { id: string; name: string }[];
  isSubtask?: boolean;
  parentTaskTitle?: string;
  isCompleted?: boolean;
  isTimerRunning?: boolean;
  onStartTimer?: () => void;
  onAddSubtask?: () => void;
  onAddSubtasksBatch?: (titles: string[]) => void;
}

const MOBILE_RECURRENCE_CHIPS: readonly RecurrencePattern[] = ['none', 'daily', 'weekly'];

function usesCustomRecurrenceUI(recurrence: RecurrencePattern): boolean {
  return isCustomRecurrence(recurrence) || recurrence === 'biweekly' || recurrence === 'monthly';
}

function normalizeSingleLineTitle(value: string): string {
  return value.replace(/\s*[\r\n]+\s*/g, (match, offset: number, str: string) => {
    const atEdge = offset === 0 || offset + match.length === str.length;
    return atEdge ? '' : ' ';
  });
}

export const TaskModal: React.FC<TaskModalProps> = ({
  visible,
  onClose,
  onSave,
  onDelete,
  initialText = '',
  initialPriority = 'none',
  initialReminderAt,
  initialRecurrence = 'none',
  initialDurationMinutes,
  baseDay = null,
  isEditing = false,
  taskId,
  smartEnabled,
  recoveredDraft,
  onDiscardDraft,
  currentListId,
  availableLists,
  isSubtask = false,
  parentTaskTitle,
  isCompleted = false,
  isTimerRunning = false,
  onStartTimer,
  onAddSubtask,
  onAddSubtasksBatch,
}) => {
  const { theme, hapticsEnabled } = useTheme();
  const { showError, showSuccess } = useToast();
  const { maybeAskOnReminder } = usePushPrompt();
  const prefSmartQuickAdd = useQuickAddPreferences();
  const { use24Hour, pickerUse24Hour } = useTimeFormatPreference();
  const effectiveSmartEnabled = smartEnabled ?? prefSmartQuickAdd;
  const voiceBaseTextRef = useRef('');
  const voiceEnabled = Platform.OS === 'android' && !isEditing;
  const insets = useSafeAreaInsets();
  const [copiedTask, setCopiedTask] = useState(false);
  const [targetListId, setTargetListId] = useState<string | undefined>(currentListId);
  const [manualTargetListSet, setManualTargetListSet] = useState(false);
  const [moveListPickerVisible, setMoveListPickerVisible] = useState(false);
  const [quickRemindersVisible, setQuickRemindersVisible] = useState(false);
  const listResetKey = `${visible}:${taskId ?? ''}:${currentListId ?? ''}`;
  const [prevListResetKey, setPrevListResetKey] = useState(listResetKey);
  if (listResetKey !== prevListResetKey) {
    setPrevListResetKey(listResetKey);
    setTargetListId(currentListId);
    setManualTargetListSet(false);
    setMoveListPickerVisible(false);
  }
  const copiedTaskTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const visibleRef = useRef(visible);

  if (!visible && copiedTask) {
    setCopiedTask(false);
  }

  useEffect(() => {
    visibleRef.current = visible;
    if (!visible && copiedTaskTimerRef.current) {
      clearTimeout(copiedTaskTimerRef.current);
      copiedTaskTimerRef.current = null;
    }
  }, [visible]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTaskTimerRef.current) {
        clearTimeout(copiedTaskTimerRef.current);
        copiedTaskTimerRef.current = null;
      }
    };
  }, []);

  const activeDraft =
    isEditing &&
    recoveredDraft &&
    (recoveredDraft.kind === 'modal' || recoveredDraft.kind === 'subtaskModal') &&
    taskId &&
    recoveredDraft.todoId === taskId
      ? recoveredDraft
      : null;

  const conflictFields: EditableTodoField[] = activeDraft?.isConflict
    ? isSubtask
      ? activeDraft.conflictingFields.filter(
          (f) => f === 'text' || f === 'priority' || f === 'durationMinutes',
        )
      : activeDraft.conflictingFields
    : [];

  const buildInitialFormState = () => {
    const serverBase: {
      text: string;
      priority: PriorityLevel;
      recurrence: RecurrencePattern;
      durationMinutes: number | null;
      reminderAt: number | null;
    } = {
      text: initialText,
      priority: initialPriority || 'none',
      recurrence: initialRecurrence || 'none',
      durationMinutes: initialDurationMinutes ?? null,
      reminderAt: initialReminderAt ?? null,
    };
    const saveBase = resolveModalSaveBaseValues(serverBase, activeDraft, conflictFields);
    const nextText =
      activeDraft && activeDraft.dirtyFields.includes('text')
        ? (activeDraft.draftValues.text ?? serverBase.text)
        : serverBase.text;
    const nextManualPriority =
      activeDraft && activeDraft.dirtyFields.includes('priority')
        ? (activeDraft.draftValues.priority ?? 'none')
        : null;
    const nextManualRecurrence =
      activeDraft && activeDraft.dirtyFields.includes('recurrence')
        ? (activeDraft.draftValues.recurrence ?? 'none')
        : null;
    const effectiveInitRec = nextManualRecurrence ?? serverBase.recurrence;
    const customParts = extractCustomRecurrenceParts(effectiveInitRec);
    const nextManualDuration =
      activeDraft && activeDraft.dirtyFields.includes('durationMinutes')
        ? activeDraft.draftValues.durationMinutes != null
          ? String(activeDraft.draftValues.durationMinutes)
          : ''
        : null;
    const nextManualReminder: ReminderSelection | null =
      activeDraft && activeDraft.dirtyFields.includes('reminderAt')
        ? activeDraft.draftValues.reminderAt != null
          ? { kind: 'at', timestamp: activeDraft.draftValues.reminderAt }
          : { kind: 'none' }
        : null;

    return {
      serverBase,
      saveBase,
      fromDraftSavedAt: activeDraft?.savedAt,
      nextText,
      nextManualPriority,
      nextManualRecurrence,
      nextShowCustom: usesCustomRecurrenceUI(effectiveInitRec),
      nextCustomInterval: String(customParts.interval),
      nextCustomUnit: customParts.unit,
      nextManualDuration,
      nextManualReminder,
      nextUpdateRecurrenceAnchor: activeDraft?.draftValues.updateRecurrenceAnchor ?? true,
    };
  };

  const [initialSetup] = useState(buildInitialFormState);
  const [openBaseValues, setOpenBaseValues] = useState(initialSetup.serverBase);
  const [openSaveBaseValues, setOpenSaveBaseValues] = useState(initialSetup.saveBase);
  const [openDraftSavedAt, setOpenDraftSavedAt] = useState<number | undefined>(
    initialSetup.fromDraftSavedAt,
  );
  const [text, setText] = useState(initialSetup.nextText);
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [dismissedTokens, setDismissedTokens] = useState<string[]>([]);
  const [manualPriority, setManualPriority] = useState<PriorityLevel | null>(
    initialSetup.nextManualPriority,
  );
  const [manualRecurrence, setManualRecurrence] = useState<RecurrencePattern | null>(
    initialSetup.nextManualRecurrence,
  );
  const [showCustomRecurrence, setShowCustomRecurrence] = useState(initialSetup.nextShowCustom);
  const [customIntervalText, setCustomIntervalText] = useState(initialSetup.nextCustomInterval);
  const [customUnit, setCustomUnit] = useState<CustomRecurrenceUnit>(initialSetup.nextCustomUnit);
  const [manualDurationText, setManualDurationText] = useState<string | null>(
    initialSetup.nextManualDuration,
  );
  const [manualReminder, setManualReminder] = useState<ReminderSelection | null>(
    initialSetup.nextManualReminder,
  );
  const [updateRecurrenceAnchor, setUpdateRecurrenceAnchor] = useState(
    initialSetup.nextUpdateRecurrenceAnchor,
  );
  const [conflictChoices, setConflictChoices] = useState<
    Partial<Record<EditableTodoField, ConflictResolutionChoice>>
  >({});
  /** Clock for smart quick-add & reminder preview; ticks on each minute boundary while open. */
  const [now, setNow] = useState(() => Date.now());
  const handleVoiceTranscript = useCallback((transcript: string) => {
    setNow(Date.now());
    const prefix = voiceBaseTextRef.current.trim();
    const combined = prefix ? `${prefix} ${transcript}` : transcript;
    setText(normalizeSingleLineTitle(combined));
    setConflictChoices((prev) => (prev.text === 'latest' ? { ...prev, text: 'mine' } : prev));
  }, []);
  const {
    isListening: isVoiceListening,
    errorMessage: voiceError,
    clearError: clearVoiceError,
    toggleListening: toggleVoiceListening,
    stopListening: stopVoiceListening,
  } = useVoiceQuickAdd({
    enabled: voiceEnabled,
    onTranscript: handleVoiceTranscript,
  });
  useEffect(() => {
    if (!visible) {
      stopVoiceListening();
      clearVoiceError();
    }
  }, [visible, stopVoiceListening, clearVoiceError]);
  /** Which native picker dialog is open: the date first, then the time. */
  const [pickerStep, setPickerStep] = useState<'date' | 'time' | null>(null);
  const [pickerDraft, setPickerDraft] = useState<Date>(() => new Date(nextFullHour()));
  /** Bumped to remount (re-open) the time dialog after a past time is rejected. */
  const [timePickerKey, setTimePickerKey] = useState(0);
  const [saving, setSaving] = useState(false);

  // Reset the form only when the sheet opens or switches task. Background cache
  // or draft updates while already open never wipe the user's live edits.
  const openState = {
    visible,
    taskId: taskId ?? null,
    isEditing,
    baseDay,
  };
  const [prevOpenState, setPrevOpenState] = useState(openState);
  if (
    !Object.is(openState.visible, prevOpenState.visible) ||
    !Object.is(openState.taskId, prevOpenState.taskId) ||
    !Object.is(openState.isEditing, prevOpenState.isEditing) ||
    !Object.is(openState.baseDay, prevOpenState.baseDay)
  ) {
    setPrevOpenState(openState);
    if (visible) {
      const next = buildInitialFormState();
      setOpenBaseValues(next.serverBase);
      setOpenSaveBaseValues(next.saveBase);
      setOpenDraftSavedAt(next.fromDraftSavedAt);
      setText(next.nextText);
      setIsEditingTitle(false);
      setDismissedTokens([]);
      setManualPriority(next.nextManualPriority);
      setManualRecurrence(next.nextManualRecurrence);
      setShowCustomRecurrence(next.nextShowCustom);
      setCustomIntervalText(next.nextCustomInterval);
      setCustomUnit(next.nextCustomUnit);
      setManualDurationText(next.nextManualDuration);
      setManualReminder(next.nextManualReminder);
      setUpdateRecurrenceAnchor(next.nextUpdateRecurrenceAnchor);
      setConflictChoices({});
      setPickerStep(null);
      setQuickRemindersVisible(false);
      setSaving(false);
    }
  }

  useEffect(() => {
    if (!visible) return undefined;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(Date.now());
      // Wake just after the next minute starts, so quick-pill previews ("+15m")
      // roll over at the same moment the saved value would.
      timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    };
    tick();
    return () => {
      clearTimeout(timer);
    };
  }, [visible]);

  const quickState = computeQuickAddFormState({
    text,
    isEditing,
    smartEnabled: effectiveSmartEnabled,
    now,
    baseDay,
    dismissed: dismissedTokens,
    manualPriority,
    manualRecurrence,
    manualDurationText,
    manualReminder,
    initialPriority: isEditing ? openBaseValues.priority : initialPriority,
    initialRecurrence: isEditing ? openBaseValues.recurrence : initialRecurrence,
    initialDurationMinutes: isEditing ? openBaseValues.durationMinutes : initialDurationMinutes,
    initialReminderAt: isEditing ? (openBaseValues.reminderAt ?? undefined) : initialReminderAt,
    use24Hour,
    availableLists: !isEditing && !isSubtask ? availableLists : undefined,
    isSubtask,
  });

  const hasConflictUI = conflictFields.length > 0;
  const allConflictsResolved =
    !hasConflictUI || areAllConflictsResolved(conflictFields, conflictChoices);

  const priority = quickState.effectivePriority;
  const recurrence: RecurrencePattern = isSubtask ? 'none' : quickState.effectiveRecurrence;
  const durationMinutes = quickState.effectiveDurationText;
  const reminder: ReminderSelection = isSubtask
    ? { kind: 'none' }
    : quickState.effectiveReminderSelection;
  const effectiveReminderAt = isSubtask ? null : quickState.resolveEffectiveReminderAt(now);
  const reminderPreview = formatReminderPreview(effectiveReminderAt, now, undefined, use24Hour);
  const showAnchorScope =
    isEditing &&
    !isSubtask &&
    openBaseValues.recurrence !== 'none' &&
    recurrence !== 'none' &&
    effectiveReminderAt != null &&
    effectiveReminderAt !== openBaseValues.reminderAt;

  const statsQuery = useQuery<TaskCompletionStats | null>({
    queryKey: ['todo-completions', taskId],
    queryFn: async () => {
      const res = await callMobileApi<{ stats?: TaskCompletionStats }>(
        API_ENDPOINTS.todos.completions(taskId!, 20),
      );
      return res.data?.stats ?? null;
    },
    enabled: Boolean(visible && isEditing && taskId && !isTempTodoId(taskId)),
  });
  const parsedEst = parseInt(durationMinutes.trim().replace(/\D/g, ''), 10);
  const currentEstimatedMinutes = !isNaN(parsedEst) && parsedEst > 0 ? parsedEst : null;
  const statsLine = isEditing
    ? formatTaskCompletionStatsLine(statsQuery.data, {
        isRecurring: recurrence !== 'none',
        estimatedMinutes: currentEstimatedMinutes ?? initialDurationMinutes ?? null,
      })
    : null;
  const calibrationSuggestion =
    isEditing && recurrence !== 'none'
      ? getEstimateCalibrationSuggestion({
          timedCount: statsQuery.data?.timedCount ?? 0,
          avgSeconds: statsQuery.data?.averageSeconds ?? null,
          estimatedMinutes: currentEstimatedMinutes,
        })
      : null;

  const triggerHaptic = () => {
    if (hapticsEnabled && Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  };

  const triggerErrorHaptic = () => {
    if (hapticsEnabled && Platform.OS !== 'web') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    }
  };

  const chooseReminder = (next: ReminderSelection) => {
    setNow(Date.now());
    setManualReminder(next);
    if (conflictChoices.reminderAt === 'latest') {
      setConflictChoices((prev) => ({ ...prev, reminderAt: 'mine' }));
    }
  };

  const openDateTimePicker = () => {
    if (saving) return;
    Keyboard.dismiss();
    triggerHaptic();
    const current = resolveReminderAt({
      selection: reminder,
      isEditing,
      existingReminderAt: initialReminderAt,
    });
    setPickerDraft(new Date(defaultPickerValue(current)));
    setPickerStep('date');
  };

  const handlePickedDate = (picked: Date) => {
    // Keep the draft's time of day; if that is already past on the picked day
    // (e.g. today), start the time dialog on the next full hour instead.
    let draft = combineDateAndTime(picked, pickerDraft);
    if (draft <= Date.now()) {
      draft = combineDateAndTime(picked, nextFullHour());
    }
    setPickerDraft(new Date(draft));
    setPickerStep('time');
  };

  const handlePickedTime = (picked: Date) => {
    const timestamp = combineDateAndTime(pickerDraft, picked);
    if (timestamp <= Date.now()) {
      triggerErrorHaptic();
      showError('Pick a time in the future');
      setTimePickerKey((k) => k + 1);
      return;
    }
    triggerHaptic();
    chooseReminder({ kind: 'at', timestamp });
    setPickerStep(null);
    setQuickRemindersVisible(false);
  };

  const parsedCustomRecurrenceInterval = /^\d+$/.test(customIntervalText.trim())
    ? Number(customIntervalText.trim())
    : NaN;
  const customRecurrenceInvalid =
    !isSubtask &&
    (showCustomRecurrence || usesCustomRecurrenceUI(recurrence)) &&
    !normalizeCustomRecurrence(parsedCustomRecurrenceInterval, customUnit);
  const saveDisabled = !text.trim() || saving || customRecurrenceInvalid || !allConflictsResolved;

  const formatConflictFieldValue = (field: EditableTodoField, values: TaskDraftValues): string => {
    if (field === 'text') {
      return values.text ? `"${values.text}"` : '(empty)';
    }
    if (field === 'priority') {
      const p = values.priority || 'none';
      return p.charAt(0).toUpperCase() + p.slice(1);
    }
    if (field === 'durationMinutes') {
      return values.durationMinutes != null ? `${values.durationMinutes}m` : 'None';
    }
    if (field === 'reminderAt') {
      if (values.reminderAt == null) return 'None';
      return (
        formatReminderPreview(values.reminderAt, now, undefined, use24Hour)?.text ??
        new Date(values.reminderAt).toLocaleString()
      );
    }
    return formatRecurrenceLabel(values.recurrence || 'none');
  };

  const chooseConflictResolution = (field: EditableTodoField, choice: ConflictResolutionChoice) => {
    triggerHaptic();
    setConflictChoices((prev) => ({ ...prev, [field]: choice }));
    if (choice === 'mine' && activeDraft) {
      if (field === 'text' && activeDraft.draftValues.text !== undefined) {
        setText(activeDraft.draftValues.text);
      } else if (field === 'priority' && activeDraft.draftValues.priority !== undefined) {
        setManualPriority(activeDraft.draftValues.priority);
      } else if (field === 'durationMinutes') {
        setManualDurationText(
          activeDraft.draftValues.durationMinutes != null
            ? String(activeDraft.draftValues.durationMinutes)
            : '',
        );
      } else if (field === 'reminderAt') {
        setManualReminder(
          activeDraft.draftValues.reminderAt != null
            ? { kind: 'at', timestamp: activeDraft.draftValues.reminderAt }
            : { kind: 'none' },
        );
      } else if (field === 'recurrence' && activeDraft.draftValues.recurrence !== undefined) {
        const nextRec = activeDraft.draftValues.recurrence;
        setManualRecurrence(nextRec);
        const parts = extractCustomRecurrenceParts(nextRec);
        setShowCustomRecurrence(usesCustomRecurrenceUI(nextRec));
        setCustomIntervalText(String(parts.interval));
        setCustomUnit(parts.unit);
      }
    } else if (choice === 'latest') {
      if (field === 'text') {
        setText(openBaseValues.text);
      } else if (field === 'priority') {
        setManualPriority(null);
      } else if (field === 'durationMinutes') {
        setManualDurationText(null);
      } else if (field === 'reminderAt') {
        setManualReminder(null);
      } else if (field === 'recurrence') {
        setManualRecurrence(null);
        const parts = extractCustomRecurrenceParts(openBaseValues.recurrence);
        setShowCustomRecurrence(usesCustomRecurrenceUI(openBaseValues.recurrence));
        setCustomIntervalText(String(parts.interval));
        setCustomUnit(parts.unit);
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
      <View
        style={[
          styles.conflictBox,
          {
            backgroundColor: 'rgba(245, 158, 11, 0.1)',
            borderColor: 'rgba(245, 158, 11, 0.45)',
          },
        ]}
      >
        <View style={styles.conflictValuesCol}>
          <Text style={[styles.conflictValueText, { color: theme.textPrimary }]}>
            Mine: {draftLabel}
          </Text>
          <Text style={[styles.conflictValueText, { color: theme.textSecondary }]}>
            Latest: {latestLabel}
          </Text>
        </View>
        <View style={styles.conflictBtnsRow}>
          <TouchableOpacity
            testID={`conflict-keep-mine-${field}`}
            accessibilityRole="button"
            accessibilityLabel={`${KEEP_MINE_LABEL} for ${fieldLabel}`}
            accessibilityState={{ selected: choice === 'mine' }}
            style={[
              styles.conflictChoiceBtn,
              { borderColor: 'rgba(245, 158, 11, 0.6)', backgroundColor: theme.inputBg },
              choice === 'mine' && { backgroundColor: '#F59E0B', borderColor: '#F59E0B' },
            ]}
            onPress={() => chooseConflictResolution(field, 'mine')}
          >
            <Text
              style={[
                styles.conflictChoiceBtnText,
                { color: choice === 'mine' ? '#111827' : theme.textPrimary },
              ]}
            >
              {KEEP_MINE_LABEL}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            testID={`conflict-use-latest-${field}`}
            accessibilityRole="button"
            accessibilityLabel={`${USE_LATEST_LABEL} for ${fieldLabel}`}
            accessibilityState={{ selected: choice === 'latest' }}
            style={[
              styles.conflictChoiceBtn,
              { borderColor: theme.inputBorder, backgroundColor: theme.inputBg },
              choice === 'latest' && { backgroundColor: theme.accent, borderColor: theme.accent },
            ]}
            onPress={() => chooseConflictResolution(field, 'latest')}
          >
            <Text
              style={[
                styles.conflictChoiceBtnText,
                { color: choice === 'latest' ? '#FFFFFF' : theme.textPrimary },
              ]}
            >
              {USE_LATEST_LABEL}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const handleSave = (
    saveNow: number,
    afterSuccess?: () => void,
    saveOptions?: { waitForSave?: boolean },
  ) => {
    if (saveDisabled) return;
    Keyboard.dismiss();
    const reminderAt = isSubtask ? undefined : quickState.resolveEffectiveReminderAt(saveNow);
    const cleanDur = durationMinutes.trim();
    const parsedDur = cleanDur ? parseInt(cleanDur.replace(/\D/g, ''), 10) : NaN;

    const resolvedDurationMinutes = isNaN(parsedDur) ? null : parsedDur;
    const shouldAskReminder =
      !isSubtask && reminderAt != null && quickState.reminderTouchedEffective;

    const resolvedText = normalizeSingleLineTitle(quickState.effectiveTitle || text).trim();
    let editMeta: TaskEditMeta | undefined;
    if (isEditing) {
      const currentValues: TaskDraftValues = isSubtask
        ? {
            text: resolvedText,
            priority,
            durationMinutes: resolvedDurationMinutes,
          }
        : {
            text: resolvedText,
            priority,
            reminderAt: reminderAt ?? null,
            recurrence,
            durationMinutes: resolvedDurationMinutes,
          };
      const { dirtyFields, changes, baseFields } = computeDirtyTodoFields(
        currentValues,
        openSaveBaseValues,
        isSubtask ? SUBTASK_EDITABLE_TODO_FIELDS : EDITABLE_TODO_FIELDS,
      );
      const listChanged = Boolean(
        isEditing && !isSubtask && currentListId && targetListId && targetListId !== currentListId,
      );
      const showSaveAnchorScope =
        !isSubtask &&
        openBaseValues.recurrence !== 'none' &&
        recurrence !== 'none' &&
        reminderAt != null &&
        reminderAt !== openBaseValues.reminderAt;
      editMeta = {
        dirtyFields,
        payload: {
          ...changes,
          ...(showSaveAnchorScope && !updateRecurrenceAnchor
            ? { updateRecurrenceAnchor: false }
            : {}),
          ...(listChanged && targetListId ? { listId: targetListId } : {}),
          ...(dirtyFields.length > 0 ? { baseFields } : {}),
        },
        draftValues: {
          ...changes,
          ...(showSaveAnchorScope ? { updateRecurrenceAnchor } : {}),
        },
        baseFields,
        fromDraftSavedAt: openDraftSavedAt,
      };
    }

    const finishSuccess = () => {
      onClose();
      // Contextual soft-ask when user first sets a reminder after declining
      if (shouldAskReminder) {
        maybeAskOnReminder().catch(() => {});
      }
      afterSuccess?.();
    };

    const resolvedCreateListId =
      !isEditing && !isSubtask
        ? manualTargetListSet
          ? targetListId
          : (quickState.matchedListId ?? targetListId)
        : undefined;

    try {
      const savePayload = {
        text: resolvedText,
        priority,
        reminderAt,
        recurrence,
        durationMinutes: resolvedDurationMinutes,
        ...(resolvedCreateListId ? { listId: resolvedCreateListId } : {}),
      };
      const result = saveOptions
        ? onSave(savePayload, editMeta, saveOptions)
        : onSave(savePayload, editMeta);
      if (result && typeof result.then === 'function') {
        triggerHaptic();
        setSaving(true);
        result
          .then(() => {
            finishSuccess();
          })
          .catch((e) => {
            triggerErrorHaptic();
            showError(getErrorMessage(e, "Couldn't save task"));
          })
          .finally(() => {
            setSaving(false);
          });
        return;
      }
      finishSuccess();
    } catch (e) {
      triggerErrorHaptic();
      showError(getErrorMessage(e, "Couldn't save task"));
    }
  };

  const listChanged = Boolean(
    isEditing && !isSubtask && currentListId && targetListId && targetListId !== currentListId,
  );
  const canShowStartTimer = Boolean(isEditing && !isCompleted && !isTimerRunning && onStartTimer);
  const canShowAddSubtask = Boolean(isEditing && !isSubtask && !isCompleted && onAddSubtask);
  const isDirty = isEditing
    ? listChanged ||
      text.trim() !== openSaveBaseValues.text.trim() ||
      manualPriority != null ||
      (!isSubtask && manualRecurrence != null) ||
      manualDurationText != null ||
      (!isSubtask && manualReminder != null)
    : text.trim() !== initialText.trim() ||
      manualPriority != null ||
      (!isSubtask && manualRecurrence != null) ||
      manualDurationText != null ||
      (!isSubtask && manualReminder != null) ||
      dismissedTokens.length > 0;

  const requestClose = () => {
    if (saving) return;
    if (moveListPickerVisible) {
      setMoveListPickerVisible(false);
      return;
    }
    if (quickRemindersVisible) {
      setQuickRemindersVisible(false);
      return;
    }
    confirmDiscardIfNeeded(isDirty || hasConflictUI, () => {
      if (activeDraft) {
        onDiscardDraft?.();
      }
      onClose();
    });
  };

  const showMoveToList = Boolean(
    isEditing && !isSubtask && availableLists && availableLists.length > 1,
  );
  const selectedMoveListId = targetListId ?? currentListId;
  const selectedMoveListName =
    availableLists?.find((list) => list.id === selectedMoveListId)?.name ??
    availableLists?.[0]?.name ??
    'Select list';

  const deadlineButtonLabel =
    effectiveReminderAt != null
      ? formatReminderPillLabel(effectiveReminderAt, undefined, use24Hour)
      : 'None';

  const renderQuickRemindersModal = () => {
    if (isSubtask || !quickRemindersVisible) return null;
    return (
      <View style={styles.subModalBackdrop} testID="task-quick-reminders-modal">
        <TouchableOpacity
          style={styles.subModalDismiss}
          activeOpacity={1}
          onPress={() => setQuickRemindersVisible(false)}
          accessibilityRole="button"
          accessibilityLabel="Close deadline options"
        />
        <View
          style={[
            styles.subModalSheet,
            {
              backgroundColor: theme.surface,
              borderColor: theme.cardBorder,
              paddingBottom: getSheetBottomPadding(insets.bottom, spacing.md),
            },
          ]}
        >
          <View style={styles.subModalHeader}>
            <Text style={[styles.subModalTitle, { color: theme.textPrimary }]}>Deadline</Text>
            <TouchableOpacity
              onPress={() => setQuickRemindersVisible(false)}
              accessibilityRole="button"
              accessibilityLabel="Close deadline options"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <X size={18} color={theme.textMuted} />
            </TouchableOpacity>
          </View>
          <ScrollView
            style={styles.subModalScroll}
            overScrollMode="never"
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.row}>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityState={{ selected: reminder.kind === 'none' }}
                style={[
                  styles.pill,
                  { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                  reminder.kind === 'none' && {
                    backgroundColor: theme.accent,
                    borderColor: theme.accent,
                  },
                ]}
                onPress={() => {
                  Keyboard.dismiss();
                  triggerHaptic();
                  chooseReminder({ kind: 'none' });
                }}
                disabled={saving}
              >
                <Text
                  style={[
                    styles.pillText,
                    { color: theme.textSecondary },
                    reminder.kind === 'none' && {
                      color: '#FFFFFF',
                      fontWeight: '700',
                    },
                  ]}
                >
                  None
                </Text>
              </TouchableOpacity>
              {[5, 15, 30, 60].map((mins) => {
                const selected = reminder.kind === 'offset' && reminder.minutes === mins;
                return (
                  <TouchableOpacity
                    key={mins}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={
                      isEditing
                        ? `Push reminder back ${mins} minutes`
                        : `Remind me in ${mins} minutes`
                    }
                    style={[
                      styles.pill,
                      { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                      selected && { backgroundColor: theme.accent, borderColor: theme.accent },
                    ]}
                    onPress={() => {
                      Keyboard.dismiss();
                      triggerHaptic();
                      // Tapping the selected pill again goes back to what the sheet opened with.
                      chooseReminder(
                        selected
                          ? initialReminderSelection(initialReminderAt)
                          : { kind: 'offset', minutes: mins },
                      );
                    }}
                    disabled={saving}
                  >
                    <Text
                      style={[
                        styles.pillText,
                        { color: theme.textSecondary },
                        selected && { color: '#FFFFFF', fontWeight: '700' },
                      ]}
                    >
                      +{mins}m
                    </Text>
                  </TouchableOpacity>
                );
              })}
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityState={{
                  selected: reminder.kind === 'at',
                  expanded: pickerStep !== null,
                }}
                accessibilityLabel={
                  reminder.kind === 'at'
                    ? `Reminder ${formatReminderPillLabel(reminder.timestamp, undefined, use24Hour)}. Change date and time`
                    : 'Pick reminder date and time'
                }
                style={[
                  styles.pill,
                  styles.pillWithIcon,
                  { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                  reminder.kind === 'at' && {
                    backgroundColor: theme.accent,
                    borderColor: theme.accent,
                  },
                ]}
                onPress={openDateTimePicker}
                disabled={saving}
              >
                <CalendarClock
                  size={14}
                  color={reminder.kind === 'at' ? '#FFFFFF' : theme.textSecondary}
                />
                <Text
                  style={[
                    styles.pillText,
                    { color: theme.textSecondary },
                    reminder.kind === 'at' && { color: '#FFFFFF', fontWeight: '700' },
                  ]}
                  maxFontSizeMultiplier={1.3}
                >
                  {reminder.kind === 'at'
                    ? formatReminderPillLabel(reminder.timestamp, undefined, use24Hour)
                    : 'Pick date & time'}
                </Text>
              </TouchableOpacity>
            </View>
            <View style={[styles.row, { marginTop: 8 }]}>
              {QUICK_REMINDER_HOURS.map((hour) => {
                const targetTs = nextOccurrenceForHour(hour, now);
                const nowDate = new Date(now);
                const targetDate = new Date(targetTs);
                const isToday =
                  targetDate.getFullYear() === nowDate.getFullYear() &&
                  targetDate.getMonth() === nowDate.getMonth() &&
                  targetDate.getDate() === nowDate.getDate();
                const dayLabel = isToday ? 'today' : 'tomorrow';
                const label = formatReminderTime(targetTs, undefined, use24Hour);
                const selected = reminder.kind === 'at' && reminder.timestamp === targetTs;
                return (
                  <TouchableOpacity
                    key={hour}
                    testID={`quick-reminder-hour-${hour}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`Remind me ${dayLabel} at ${label}`}
                    style={[
                      styles.pill,
                      { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                      selected && { backgroundColor: theme.accent, borderColor: theme.accent },
                    ]}
                    onPress={() => {
                      Keyboard.dismiss();
                      triggerHaptic();
                      chooseReminder(
                        selected
                          ? initialReminderSelection(initialReminderAt)
                          : { kind: 'at', timestamp: targetTs },
                      );
                    }}
                    disabled={saving}
                  >
                    <Text
                      style={[
                        styles.pillText,
                        { color: theme.textSecondary },
                        selected && { color: '#FFFFFF', fontWeight: '700' },
                      ]}
                      maxFontSizeMultiplier={1.3}
                    >
                      {label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            {reminderPreview && (
              <Text
                style={[
                  styles.reminderPreview,
                  { color: reminderPreview.isPast ? theme.danger : theme.textMuted },
                ]}
                accessibilityLiveRegion="polite"
                maxFontSizeMultiplier={1.3}
              >
                {reminderPreview.text}
              </Text>
            )}
          </ScrollView>
          <TouchableOpacity
            testID="quick-reminders-done-btn"
            style={[styles.subModalDoneBtn, { backgroundColor: theme.accent }]}
            onPress={() => setQuickRemindersVisible(false)}
            accessibilityRole="button"
            accessibilityLabel="Done choosing deadline"
          >
            <Text style={styles.saveText}>Done</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const renderMoveListSheet = () => {
    if (!showMoveToList || !moveListPickerVisible || !availableLists) return null;
    return (
      <View style={styles.subModalBackdrop} testID="task-move-list-sheet">
        <TouchableOpacity
          style={styles.subModalDismiss}
          activeOpacity={1}
          onPress={() => setMoveListPickerVisible(false)}
          accessibilityRole="button"
          accessibilityLabel="Close list selector"
        />
        <View
          style={[
            styles.subModalSheet,
            {
              backgroundColor: theme.surface,
              borderColor: theme.cardBorder,
              paddingBottom: getSheetBottomPadding(insets.bottom, spacing.md),
            },
          ]}
        >
          <View style={styles.subModalHeader}>
            <Text style={[styles.subModalTitle, { color: theme.textPrimary }]}>Move to list</Text>
            <TouchableOpacity
              onPress={() => setMoveListPickerVisible(false)}
              accessibilityRole="button"
              accessibilityLabel="Close list selector"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <X size={18} color={theme.textMuted} />
            </TouchableOpacity>
          </View>
          <ScrollView
            style={styles.subModalScroll}
            contentContainerStyle={styles.subModalOptionsList}
            overScrollMode="never"
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            accessibilityRole="radiogroup"
            accessibilityLabel="Move to list"
          >
            {availableLists.map((list) => {
              const selected = selectedMoveListId === list.id;
              return (
                <TouchableOpacity
                  key={list.id}
                  testID={`task-move-list-${list.id}`}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  accessibilityLabel={list.name}
                  style={[
                    styles.selectorOptionRow,
                    {
                      backgroundColor: selected ? theme.accentLight : theme.inputBg,
                      borderColor: selected ? theme.accent : theme.inputBorder,
                    },
                  ]}
                  onPress={() => {
                    Keyboard.dismiss();
                    triggerHaptic();
                    setTargetListId(list.id);
                    setManualTargetListSet(true);
                    setMoveListPickerVisible(false);
                  }}
                  disabled={saving}
                >
                  <Text
                    style={[
                      styles.selectorOptionText,
                      { color: selected ? theme.accent : theme.textPrimary },
                      selected && { fontWeight: '700' },
                    ]}
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.3}
                  >
                    {list.name}
                  </Text>
                  {selected ? <Check size={16} color={theme.accent} /> : null}
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      </View>
    );
  };

  return (
    <MobileModal
      visible={visible}
      onRequestClose={requestClose}
      overlayColor="rgba(0, 0, 0, 0.6)"
      dismissAccessibilityLabel="Dismiss task editor"
      contentStyle={[
        styles.modalContainer,
        Platform.OS === 'android' ? styles.androidNoElevation : styles.modalElevation,
        {
          backgroundColor: theme.surface,
          borderColor: theme.cardBorder,
          paddingBottom: getSheetBottomPadding(insets.bottom, spacing.lg),
        },
      ]}
    >
      <View style={styles.modalHeaderRow}>
        <View style={{ flex: 1 }}>
          <Text
            style={[styles.modalTitle, { color: theme.textPrimary }]}
            maxFontSizeMultiplier={1.35}
          >
            {isSubtask
              ? isEditing
                ? 'Edit Subtask'
                : 'New Subtask'
              : isEditing
                ? 'Edit Task'
                : 'New Task'}
          </Text>
          {isSubtask && parentTaskTitle ? (
            <Text
              style={[styles.modalSubtitle, { color: theme.textMuted }]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.25}
            >
              {`Subtask of ${parentTaskTitle}`}
            </Text>
          ) : null}
        </View>
        {isEditing && text.trim().length > 0 ? (
          <TouchableOpacity
            style={[
              styles.copyTaskBtn,
              {
                backgroundColor: theme.inputBg,
                borderColor: theme.inputBorder,
              },
            ]}
            onPress={async () => {
              const ok = await copyToClipboard(text.trim(), {
                label: 'Task',
                hapticsEnabled,
                showSuccess,
                showError,
              });
              if (ok && mountedRef.current && visibleRef.current) {
                setCopiedTask(true);
                if (copiedTaskTimerRef.current) {
                  clearTimeout(copiedTaskTimerRef.current);
                }
                copiedTaskTimerRef.current = setTimeout(() => {
                  setCopiedTask(false);
                  copiedTaskTimerRef.current = null;
                }, 2000);
              }
            }}
            accessibilityRole="button"
            accessibilityLabel="Copy task text"
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          >
            {copiedTask ? (
              <>
                <Check size={16} color={theme.success} />
                <Text style={[styles.copyTaskBtnText, { color: theme.success }]}>Copied!</Text>
              </>
            ) : (
              <Copy size={16} color={theme.textSecondary} />
            )}
          </TouchableOpacity>
        ) : null}
      </View>
      <ScrollView
        style={styles.scrollBody}
        overScrollMode="never"
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {hasConflictUI && (
          <View
            testID="task-modal-conflict-banner"
            accessibilityLiveRegion="polite"
            style={[
              styles.conflictBanner,
              {
                backgroundColor: 'rgba(245, 158, 11, 0.12)',
                borderColor: 'rgba(245, 158, 11, 0.45)',
              },
            ]}
          >
            <Text style={[styles.conflictBannerText, { color: theme.textPrimary }]}>
              Changed on another device. Pick Keep mine or Use latest for each highlighted field.
            </Text>
          </View>
        )}

        <View
          style={
            conflictFields.includes('text')
              ? [styles.conflictFieldHighlight, { borderColor: '#F59E0B' }]
              : undefined
          }
        >
          <Text style={[styles.label, { color: theme.textMuted }]}>Task Description</Text>
          <View style={styles.inputRow}>
            {isEditing && !isEditingTitle && text.length > 0 ? (
              <TouchableOpacity
                testID="task-modal-title-display"
                style={[
                  styles.input,
                  styles.inputRowField,
                  styles.titleDisplayBox,
                  {
                    backgroundColor: theme.inputBg,
                    borderColor: conflictFields.includes('text') ? '#F59E0B' : theme.inputBorder,
                  },
                ]}
                onPress={() => {
                  if (saving) return;
                  triggerHaptic();
                  setIsEditingTitle(true);
                }}
                disabled={saving}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel={`Task description: ${text}. Tap to edit`}
              >
                <Text
                  testID="task-modal-title-text"
                  style={[styles.titleDisplayText, { color: theme.textPrimary }]}
                  numberOfLines={2}
                  ellipsizeMode="tail"
                  maxFontSizeMultiplier={1.35}
                >
                  {text}
                </Text>
              </TouchableOpacity>
            ) : (
              <TextInput
                style={[
                  styles.input,
                  styles.inputRowField,
                  styles.titleInputMultiline,
                  {
                    color: theme.textPrimary,
                    backgroundColor: theme.inputBg,
                    borderColor: conflictFields.includes('text') ? '#F59E0B' : theme.inputBorder,
                  },
                ]}
                placeholder={getTaskInputPlaceholder(!isEditing && effectiveSmartEnabled)}
                placeholderTextColor={theme.inputPlaceholder}
                value={text}
                onChangeText={(next) => {
                  const normalized = normalizeSingleLineTitle(next);
                  setNow(Date.now());
                  setText(normalized);
                  if (voiceError) clearVoiceError();
                  if (conflictChoices.text === 'latest') {
                    setConflictChoices((prev) => ({ ...prev, text: 'mine' }));
                  }
                }}
                onBlur={() => {
                  if (isEditing && text.trim().length > 0) {
                    setIsEditingTitle(false);
                  }
                }}
                multiline
                scrollEnabled
                returnKeyType="done"
                submitBehavior="blurAndSubmit"
                autoFocus={!isEditing || isEditingTitle}
                editable={!saving}
                accessibilityLabel="Task description"
              />
            )}
            {voiceEnabled && (
              <TouchableOpacity
                testID="quick-add-voice-btn"
                style={[
                  styles.voiceButton,
                  {
                    backgroundColor: isVoiceListening ? theme.accent : theme.inputBg,
                    borderColor: isVoiceListening ? theme.accent : theme.inputBorder,
                  },
                ]}
                onPress={() => {
                  triggerHaptic();
                  if (!isVoiceListening) {
                    voiceBaseTextRef.current = text;
                  }
                  void toggleVoiceListening();
                }}
                disabled={saving}
                accessibilityRole="button"
                accessibilityLabel={isVoiceListening ? 'Stop voice input' : 'Start voice input'}
                accessibilityState={{ busy: isVoiceListening }}
              >
                {isVoiceListening ? (
                  <MicOff size={18} color="#ffffff" />
                ) : (
                  <Mic size={18} color={theme.textSecondary} />
                )}
              </TouchableOpacity>
            )}
          </View>
          {voiceEnabled && isVoiceListening && (
            <Text
              testID="quick-add-voice-listening"
              style={[styles.voiceStatusText, { color: theme.accent }]}
              accessibilityLiveRegion="polite"
              maxFontSizeMultiplier={1.25}
            >
              Listening... speak your task, then tap mic to stop.
            </Text>
          )}
          {voiceEnabled && !isVoiceListening && voiceError && (
            <Text
              testID="quick-add-voice-error"
              style={[styles.voiceStatusText, { color: '#F59E0B' }]}
              accessibilityLiveRegion="polite"
              maxFontSizeMultiplier={1.25}
            >
              {voiceError}
            </Text>
          )}
          <OnDeviceAiTaskAssist
            text={text}
            lists={availableLists ?? []}
            selectedListId={targetListId ?? currentListId}
            isEditing={isEditing}
            onApplyParsedCapture={(parsed) => {
              setText(normalizeSingleLineTitle(parsed.title));
              if (parsed.priority !== 'none') {
                setManualPriority(parsed.priority);
              }
              if (parsed.reminderAt != null) {
                setManualReminder({ kind: 'at', timestamp: parsed.reminderAt });
              }
              if (parsed.durationMinutes != null) {
                setManualDurationText(String(parsed.durationMinutes));
              }
              if (parsed.suggestedListId && !manualTargetListSet) {
                setTargetListId(parsed.suggestedListId);
              }
            }}
            onApplySubtasks={
              !isSubtask && onAddSubtasksBatch
                ? (titles) => {
                    onAddSubtasksBatch(titles);
                  }
                : undefined
            }
            onSelectList={
              availableLists && availableLists.length > 1
                ? (nextListId) => {
                    setTargetListId(nextListId);
                    setManualTargetListSet(true);
                  }
                : undefined
            }
            triggerImpact={triggerHaptic}
          />
          {renderConflictControls('text')}
        </View>
        {!isEditing && effectiveSmartEnabled && text.trim().length === 0 && (
          <Text
            style={[styles.quickAddHint, { color: theme.textMuted }]}
            maxFontSizeMultiplier={1.25}
          >
            {isSubtask
              ? 'Tip: type a duration (e.g. 15m) or priority (!high)'
              : 'Tip: type a date, repeat (e.g. every 15th), #list, or priority (!high)'}
          </Text>
        )}
        {quickState.chips.length > 0 && (
          <View style={styles.chipsRow}>
            {quickState.chips.map((chip) => (
              <TouchableOpacity
                key={chip.key}
                style={[
                  styles.chip,
                  {
                    backgroundColor: theme.accentLight,
                    borderColor: theme.accent + '55',
                  },
                ]}
                onPress={() => {
                  triggerHaptic();
                  setDismissedTokens((prev) =>
                    prev.includes(chip.dismissToken) ? prev : [...prev, chip.dismissToken],
                  );
                }}
                disabled={saving}
                accessibilityRole="button"
                accessibilityLabel={`Dismiss detected detail ${chip.label}`}
              >
                <Text
                  style={[styles.chipText, { color: theme.accent }]}
                  maxFontSizeMultiplier={1.2}
                >
                  {chip.label}
                </Text>
                <X size={12} color={theme.accent} />
              </TouchableOpacity>
            ))}
          </View>
        )}

        {canShowStartTimer || canShowAddSubtask ? (
          <View style={styles.editorQuickActionsRow}>
            {canShowStartTimer ? (
              <TouchableOpacity
                testID="task-modal-start-timer-btn"
                style={[
                  styles.editorQuickActionBtn,
                  {
                    backgroundColor: theme.accentLight,
                    borderColor: `${theme.accent}55`,
                  },
                ]}
                onPress={() => {
                  if (saving || !onStartTimer) return;
                  triggerHaptic();
                  onStartTimer();
                }}
                disabled={saving}
                accessibilityRole="button"
                accessibilityLabel="Start timer"
              >
                <Play size={15} color={theme.accent} />
                <Text style={[styles.editorQuickActionText, { color: theme.accent }]}>
                  Start timer
                </Text>
              </TouchableOpacity>
            ) : null}
            {canShowAddSubtask ? (
              <TouchableOpacity
                testID="task-modal-add-subtask-btn"
                style={[
                  styles.editorQuickActionBtn,
                  {
                    backgroundColor: theme.inputBg,
                    borderColor: theme.inputBorder,
                  },
                ]}
                onPress={() => {
                  if (saving || !onAddSubtask) return;
                  triggerHaptic();
                  if (!isDirty && !hasConflictUI) {
                    onClose();
                    onAddSubtask();
                    return;
                  }
                  if (listChanged) {
                    showError('Save the list move before adding a subtask');
                    return;
                  }
                  if (saveDisabled) {
                    showError(
                      hasConflictUI && !allConflictsResolved
                        ? 'Resolve changes before adding a subtask'
                        : 'Finish editing the task before adding a subtask',
                    );
                    return;
                  }
                  handleSave(
                    Date.now(),
                    () => {
                      onAddSubtask();
                    },
                    { waitForSave: true },
                  );
                }}
                disabled={saving}
                accessibilityRole="button"
                accessibilityLabel="Add subtask"
              >
                <Plus size={16} color={theme.textPrimary} />
                <Text style={[styles.editorQuickActionText, { color: theme.textPrimary }]}>
                  Add subtask
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}

        <View
          style={
            conflictFields.includes('durationMinutes')
              ? [styles.conflictFieldHighlight, { borderColor: '#F59E0B' }]
              : undefined
          }
        >
          <Text style={[styles.label, { color: theme.textMuted }]}>Est. Duration (Minutes)</Text>
          <TextInput
            style={[
              styles.input,
              {
                color: theme.textPrimary,
                backgroundColor: theme.inputBg,
                borderColor: conflictFields.includes('durationMinutes')
                  ? '#F59E0B'
                  : theme.inputBorder,
              },
            ]}
            keyboardType="number-pad"
            placeholder="Optional (e.g. 15)"
            placeholderTextColor={theme.inputPlaceholder}
            value={durationMinutes}
            onChangeText={(val) => {
              setManualDurationText(val);
              if (conflictChoices.durationMinutes === 'latest') {
                setConflictChoices((prev) => ({ ...prev, durationMinutes: 'mine' }));
              }
            }}
            editable={!saving}
            accessibilityLabel="Estimated duration in minutes"
          />
          {renderConflictControls('durationMinutes')}
        </View>
        {statsLine ? (
          <Text
            style={[styles.statsLine, { color: theme.textSecondary }]}
            maxFontSizeMultiplier={1.3}
          >
            📊 {statsLine}
          </Text>
        ) : null}
        {calibrationSuggestion !== null ? (
          <TouchableOpacity
            onPress={() => setManualDurationText(String(calibrationSuggestion))}
            style={[
              styles.calibrationChip,
              {
                backgroundColor: `${theme.accent}1A`,
                borderColor: `${theme.accent}55`,
              },
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Usually takes about ${calibrationSuggestion} minutes, tap to update estimate`}
          >
            <Text style={[styles.calibrationChipText, { color: theme.accent }]}>
              Usually takes ~{calibrationSuggestion}m — update estimate?
            </Text>
          </TouchableOpacity>
        ) : null}

        {showMoveToList ? (
          <View style={{ marginBottom: spacing.sm }}>
            <Text style={[styles.label, { color: theme.textMuted }]}>Move to list</Text>
            <TouchableOpacity
              testID="task-move-list-selector"
              accessibilityRole="button"
              accessibilityState={{ expanded: moveListPickerVisible }}
              accessibilityLabel={`Move to list: ${selectedMoveListName}`}
              style={[
                styles.selectorButton,
                { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
              ]}
              onPress={() => {
                Keyboard.dismiss();
                triggerHaptic();
                setMoveListPickerVisible(true);
              }}
              disabled={saving}
            >
              <Text
                style={[styles.selectorButtonText, { color: theme.textPrimary }]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.3}
              >
                {selectedMoveListName}
              </Text>
              <ChevronDown size={18} color={theme.textMuted} />
            </TouchableOpacity>
          </View>
        ) : null}

        <View
          style={
            conflictFields.includes('priority')
              ? [styles.conflictFieldHighlight, { borderColor: '#F59E0B' }]
              : undefined
          }
        >
          <Text style={[styles.label, { color: theme.textMuted }]}>Priority Level</Text>
          <View style={styles.row} accessibilityRole="radiogroup">
            {(['none', 'low', 'medium', 'high'] as PriorityLevel[]).map((p) => (
              <TouchableOpacity
                key={p}
                accessibilityRole="radio"
                accessibilityState={{ selected: priority === p }}
                accessibilityLabel={`Priority ${p}`}
                style={[
                  styles.pill,
                  { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                  priority === p && { backgroundColor: theme.accent, borderColor: theme.accent },
                ]}
                onPress={() => {
                  Keyboard.dismiss();
                  triggerHaptic();
                  setManualPriority(p);
                  if (conflictChoices.priority === 'latest') {
                    setConflictChoices((prev) => ({ ...prev, priority: 'mine' }));
                  }
                }}
                disabled={saving}
              >
                <Text
                  style={[
                    styles.pillText,
                    { color: theme.textSecondary },
                    priority === p && { color: '#FFFFFF', fontWeight: '700' },
                  ]}
                  maxFontSizeMultiplier={1.3}
                >
                  {p.toUpperCase()}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          {renderConflictControls('priority')}
        </View>

        {!isSubtask && (
          <>
            <View
              style={
                conflictFields.includes('recurrence')
                  ? [styles.conflictFieldHighlight, { borderColor: '#F59E0B' }]
                  : undefined
              }
            >
              <Text style={[styles.label, { color: theme.textMuted }]}>Recurrence Pattern</Text>
              <View style={styles.row} accessibilityRole="radiogroup">
                {MOBILE_RECURRENCE_CHIPS.map((r) => {
                  const selected = !showCustomRecurrence && recurrence === r;
                  const label = formatRecurrenceLabel(r);
                  return (
                    <TouchableOpacity
                      key={r}
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                      accessibilityLabel={`Recurrence ${label}`}
                      style={[
                        styles.pill,
                        { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                        selected && { backgroundColor: theme.accent, borderColor: theme.accent },
                      ]}
                      onPress={() => {
                        Keyboard.dismiss();
                        triggerHaptic();
                        setShowCustomRecurrence(false);
                        setManualRecurrence(r);
                      }}
                      disabled={saving}
                    >
                      <Text
                        style={[
                          styles.pillText,
                          { color: theme.textSecondary },
                          selected && { color: '#FFFFFF', fontWeight: '700' },
                        ]}
                        maxFontSizeMultiplier={1.3}
                      >
                        {label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
                <TouchableOpacity
                  accessibilityRole="radio"
                  accessibilityState={{
                    selected: showCustomRecurrence || usesCustomRecurrenceUI(recurrence),
                  }}
                  accessibilityLabel="Custom recurrence interval"
                  style={[
                    styles.pill,
                    { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                    (showCustomRecurrence || usesCustomRecurrenceUI(recurrence)) && {
                      backgroundColor: theme.accent,
                      borderColor: theme.accent,
                    },
                  ]}
                  onPress={() => {
                    Keyboard.dismiss();
                    triggerHaptic();
                    const parts = extractCustomRecurrenceParts(recurrence);
                    setCustomIntervalText(String(parts.interval));
                    setCustomUnit(parts.unit);
                    setShowCustomRecurrence(true);
                    const next = normalizeCustomRecurrence(parts.interval, parts.unit);
                    if (next && next !== recurrence) setManualRecurrence(next);
                  }}
                  disabled={saving}
                >
                  <Text
                    style={[
                      styles.pillText,
                      { color: theme.textSecondary },
                      (showCustomRecurrence || usesCustomRecurrenceUI(recurrence)) && {
                        color: '#FFFFFF',
                        fontWeight: '700',
                      },
                    ]}
                    maxFontSizeMultiplier={1.3}
                  >
                    Custom
                  </Text>
                </TouchableOpacity>
              </View>
              {(showCustomRecurrence || usesCustomRecurrenceUI(recurrence)) &&
                (() => {
                  const limits = CUSTOM_RECURRENCE_LIMITS[customUnit];
                  const parsedInterval = /^\d+$/.test(customIntervalText.trim())
                    ? Number(customIntervalText.trim())
                    : NaN;
                  const customInvalid = !normalizeCustomRecurrence(parsedInterval, customUnit);
                  const unitWord = parsedInterval === 1 ? limits.singularLabel : limits.label;
                  return (
                    <View style={styles.customRecurrenceBox}>
                      <View style={styles.customRecurrenceRow}>
                        <Text
                          style={[styles.customRecurrenceLabel, { color: theme.textSecondary }]}
                        >
                          Every
                        </Text>
                        <TextInput
                          style={[
                            styles.customIntervalInput,
                            {
                              backgroundColor: theme.inputBg,
                              color: theme.textPrimary,
                              borderColor: customInvalid ? theme.danger : theme.inputBorder,
                            },
                          ]}
                          value={customIntervalText}
                          onChangeText={(nextText) => {
                            setCustomIntervalText(nextText);
                            const digits = nextText.replace(/\D/g, '');
                            const n = digits ? Number(digits) : NaN;
                            const nextPattern = normalizeCustomRecurrence(n, customUnit);
                            if (nextPattern) setManualRecurrence(nextPattern);
                          }}
                          keyboardType="number-pad"
                          accessibilityLabel="Custom repeat interval"
                          editable={!saving}
                        />
                        {CUSTOM_RECURRENCE_UNITS.map((unit) => {
                          const unitSelected = customUnit === unit;
                          return (
                            <TouchableOpacity
                              key={unit}
                              accessibilityRole="radio"
                              accessibilityState={{ selected: unitSelected }}
                              accessibilityLabel={`Repeat unit ${unit}`}
                              style={[
                                styles.pill,
                                { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                                unitSelected && {
                                  backgroundColor: theme.accent,
                                  borderColor: theme.accent,
                                },
                              ]}
                              onPress={() => {
                                Keyboard.dismiss();
                                triggerHaptic();
                                setCustomUnit(unit);
                                const n = /^\d+$/.test(customIntervalText.trim())
                                  ? Number(customIntervalText.trim())
                                  : NaN;
                                const nextPattern = normalizeCustomRecurrence(n, unit);
                                if (nextPattern) setManualRecurrence(nextPattern);
                              }}
                              disabled={saving}
                            >
                              <Text
                                style={[
                                  styles.pillText,
                                  { color: theme.textSecondary },
                                  unitSelected && { color: '#FFFFFF', fontWeight: '700' },
                                ]}
                                maxFontSizeMultiplier={1.3}
                              >
                                {unit.charAt(0).toUpperCase() + unit.slice(1)}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                      {customInvalid ? (
                        <Text style={[styles.customRecurrenceError, { color: theme.danger }]}>
                          Enter {limits.min}–{limits.max} {limits.label}.
                        </Text>
                      ) : (
                        <Text style={[styles.customRecurrenceHint, { color: theme.textMuted }]}>
                          {`Repeats every ${parsedInterval} ${unitWord}`}
                        </Text>
                      )}
                    </View>
                  );
                })()}
              {renderConflictControls('recurrence')}
            </View>

            <View
              style={
                conflictFields.includes('reminderAt')
                  ? [styles.conflictFieldHighlight, { borderColor: '#F59E0B' }]
                  : undefined
              }
            >
              <Text style={[styles.label, { color: theme.textMuted }]}>Deadline</Text>
              <TouchableOpacity
                testID="task-deadline-btn"
                accessibilityRole="button"
                accessibilityState={{ expanded: quickRemindersVisible }}
                accessibilityLabel={`Deadline: ${deadlineButtonLabel}`}
                style={[
                  styles.selectorButton,
                  {
                    backgroundColor: theme.inputBg,
                    borderColor: conflictFields.includes('reminderAt')
                      ? '#F59E0B'
                      : theme.inputBorder,
                  },
                ]}
                onPress={() => {
                  Keyboard.dismiss();
                  triggerHaptic();
                  setQuickRemindersVisible(true);
                }}
                disabled={saving}
              >
                <View style={styles.deadlineButtonContent}>
                  <CalendarClock
                    size={16}
                    color={
                      reminderPreview?.isPast
                        ? theme.danger
                        : effectiveReminderAt != null
                          ? theme.accent
                          : theme.textMuted
                    }
                  />
                  <Text
                    style={[
                      styles.selectorButtonText,
                      {
                        color: reminderPreview?.isPast
                          ? theme.danger
                          : effectiveReminderAt != null
                            ? theme.textPrimary
                            : theme.textMuted,
                      },
                    ]}
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.3}
                  >
                    {deadlineButtonLabel}
                  </Text>
                </View>
                <ChevronDown size={18} color={theme.textMuted} />
              </TouchableOpacity>
              {/* Android opens these as native dialogs; each one shows when mounted. */}
              {renderConflictControls('reminderAt')}
            </View>
            {showAnchorScope && (
              <View style={styles.anchorScopeContainer} testID="recurrence-anchor-scope">
                <Text style={[styles.label, { color: theme.textMuted }]}>Reschedule Scope</Text>
                <View
                  style={styles.anchorScopeRow}
                  accessibilityRole="radiogroup"
                  accessibilityLabel="Reschedule scope"
                >
                  <TouchableOpacity
                    onPress={() => setUpdateRecurrenceAnchor(true)}
                    accessibilityRole="radio"
                    accessibilityLabel="Update recurring schedule"
                    accessibilityState={{ checked: updateRecurrenceAnchor }}
                    style={[
                      styles.anchorScopeButton,
                      {
                        backgroundColor: updateRecurrenceAnchor ? theme.accent : theme.inputBg,
                        borderColor: updateRecurrenceAnchor ? theme.accent : theme.inputBorder,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.anchorScopeText,
                        { color: updateRecurrenceAnchor ? '#FFFFFF' : theme.textSecondary },
                      ]}
                      numberOfLines={2}
                      maxFontSizeMultiplier={1.25}
                    >
                      Update recurring schedule
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setUpdateRecurrenceAnchor(false)}
                    accessibilityRole="radio"
                    accessibilityLabel="This occurrence only"
                    accessibilityState={{ checked: !updateRecurrenceAnchor }}
                    style={[
                      styles.anchorScopeButton,
                      {
                        backgroundColor: !updateRecurrenceAnchor ? theme.accent : theme.inputBg,
                        borderColor: !updateRecurrenceAnchor ? theme.accent : theme.inputBorder,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.anchorScopeText,
                        { color: !updateRecurrenceAnchor ? '#FFFFFF' : theme.textSecondary },
                      ]}
                      numberOfLines={2}
                      maxFontSizeMultiplier={1.25}
                    >
                      This occurrence only
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
            {pickerStep === 'date' && (
              <DateTimePicker
                value={pickerDraft}
                mode="date"
                minimumDate={startOfToday()}
                accentColor={theme.accent}
                onValueChange={(_event, date) => handlePickedDate(date)}
                onDismiss={() => setPickerStep(null)}
              />
            )}
            {pickerStep === 'time' && (
              <DateTimePicker
                key={timePickerKey}
                value={pickerDraft}
                mode="time"
                is24Hour={pickerUse24Hour}
                accentColor={theme.accent}
                onValueChange={(_event, date) => handlePickedTime(date)}
                onDismiss={() => setPickerStep(null)}
              />
            )}
          </>
        )}
      </ScrollView>

      <View style={[styles.footer, { backgroundColor: theme.surface }]}>
        <View style={styles.actions}>
          <TouchableOpacity
            style={styles.cancelButton}
            onPress={requestClose}
            disabled={saving}
            accessibilityRole="button"
            accessibilityLabel="Cancel"
          >
            <Text style={[styles.cancelText, { color: theme.textMuted }]}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.saveButton,
              { backgroundColor: theme.accent, opacity: saveDisabled ? 0.6 : 1 },
            ]}
            onPress={() => {
              handleSave(Date.now());
            }}
            disabled={saveDisabled}
            accessibilityRole="button"
            accessibilityLabel={
              isSubtask
                ? isEditing
                  ? 'Save subtask'
                  : 'Create subtask'
                : isEditing
                  ? 'Save task'
                  : 'Create task'
            }
            accessibilityState={{ disabled: saveDisabled, busy: saving }}
          >
            {saving ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.saveText}>{isSubtask ? 'Save Subtask' : 'Save Task'}</Text>
            )}
          </TouchableOpacity>
        </View>

        {isEditing && onDelete ? (
          <TouchableOpacity
            style={[
              styles.deleteButton,
              { borderColor: theme.danger + '44', backgroundColor: theme.danger + '11' },
            ]}
            onPress={async () => {
              triggerHaptic();
              onClose();
              await onDelete();
            }}
            disabled={saving}
            accessibilityRole="button"
            accessibilityLabel={isSubtask ? 'Delete subtask' : 'Delete task'}
          >
            <Trash2 size={16} color={theme.danger} />
            <Text style={[styles.deleteButtonText, { color: theme.danger }]}>
              {isSubtask ? 'Delete Subtask' : 'Delete Task'}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {renderMoveListSheet()}
      {renderQuickRemindersModal()}
    </MobileModal>
  );
};

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

const styles = StyleSheet.create({
  modalContainer: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: spacing.lg,
    maxHeight: '85%',
    borderWidth: 1,
    overflow: 'hidden',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.2,
    shadowRadius: 16,
  },
  modalElevation: {
    elevation: 10,
  },
  androidNoElevation: {
    elevation: 0,
  },
  scrollBody: {
    flexShrink: 1,
    overflow: 'hidden',
  },
  footer: {
    flexShrink: 0,
  },
  modalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  modalTitle: {
    fontSize: typography.xl,
    fontWeight: '700',
  },
  modalSubtitle: {
    fontSize: typography.xs,
    fontWeight: '500',
    marginTop: 2,
  },
  copyTaskBtn: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copyTaskBtnText: {
    fontSize: typography.xs,
    fontWeight: '700',
  },
  label: {
    fontSize: typography.xs,
    fontWeight: '700',
    marginTop: spacing.sm,
    marginBottom: 6,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  inputRowField: {
    flex: 1,
    minWidth: 0,
  },
  titleDisplayBox: {
    justifyContent: 'center',
    minWidth: 0,
  },
  titleDisplayText: {
    fontSize: typography.md,
    lineHeight: 22,
  },
  titleInputMultiline: {
    maxHeight: 120,
    textAlignVertical: 'top',
  },
  editorQuickActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: spacing.xs,
    marginBottom: 4,
  },
  editorQuickActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET,
  },
  editorQuickActionText: {
    fontSize: typography.sm,
    fontWeight: '600',
  },
  voiceButton: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  voiceStatusText: {
    fontSize: typography.xs,
    fontWeight: '600',
    marginTop: 2,
    marginBottom: 4,
  },
  input: {
    padding: spacing.sm,
    borderRadius: 12,
    fontSize: typography.md,
    borderWidth: 1,
    marginBottom: 4,
    minHeight: MIN_TOUCH_TARGET,
  },
  quickAddHint: {
    fontSize: typography.xs,
    marginTop: 2,
    marginBottom: 4,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
    marginBottom: 4,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  chipText: {
    fontSize: typography.xs,
    fontWeight: '600',
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pill: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET - 4,
    justifyContent: 'center',
  },
  reminderPreview: {
    fontSize: typography.xs,
    marginTop: 8,
  },
  statsLine: {
    fontSize: typography.xs,
    fontWeight: '600',
    marginTop: 6,
  },
  calibrationChip: {
    alignSelf: 'flex-start',
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  calibrationChipText: {
    fontSize: typography.xs,
    fontWeight: '700',
  },
  pillWithIcon: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pillText: {
    fontSize: typography.xs,
    fontWeight: '600',
  },
  customRecurrenceBox: {
    marginTop: 8,
    gap: 6,
  },
  customRecurrenceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  customRecurrenceLabel: {
    fontSize: typography.xs,
    fontWeight: '600',
  },
  customIntervalInput: {
    width: 56,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    fontSize: typography.sm,
    textAlign: 'center',
    minHeight: MIN_TOUCH_TARGET - 4,
  },
  customRecurrenceError: {
    fontSize: typography.xs,
    fontWeight: '600',
  },
  customRecurrenceHint: {
    fontSize: typography.xs,
    fontWeight: '500',
  },
  anchorScopeContainer: {
    marginTop: 4,
  },
  anchorScopeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  anchorScopeButton: {
    flex: 1,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  anchorScopeText: {
    fontSize: typography.xs,
    fontWeight: '600',
    textAlign: 'center',
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 12,
    marginTop: spacing.lg,
  },
  cancelButton: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: 'center',
  },
  cancelText: {
    fontWeight: '600',
  },
  saveButton: {
    paddingVertical: 12,
    paddingHorizontal: 22,
    borderRadius: 12,
    minHeight: MIN_TOUCH_TARGET,
    minWidth: 110,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveText: {
    color: '#ffffff',
    fontWeight: '700',
  },
  deleteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 14,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET,
  },
  deleteButtonText: {
    fontSize: typography.sm,
    fontWeight: '600',
  },
  conflictBanner: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: spacing.sm,
  },
  conflictBannerText: {
    fontSize: typography.xs,
    fontWeight: '600',
  },
  conflictFieldHighlight: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingBottom: 10,
    marginTop: 6,
    backgroundColor: 'rgba(245, 158, 11, 0.05)',
  },
  conflictBox: {
    marginTop: 8,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
  },
  conflictValuesCol: {
    gap: 2,
  },
  conflictValueText: {
    fontSize: typography.xs,
    fontWeight: '600',
  },
  conflictBtnsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  conflictChoiceBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  conflictChoiceBtnText: {
    fontSize: typography.xs,
    fontWeight: '700',
  },
  selectorButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET,
  },
  selectorButtonText: {
    flex: 1,
    minWidth: 0,
    fontSize: typography.md,
    fontWeight: '500',
  },
  subModalBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    justifyContent: 'flex-end',
    zIndex: 20,
    overflow: 'hidden',
  },
  subModalDismiss: {
    flex: 1,
  },
  subModalSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    maxHeight: '100%',
    flexShrink: 1,
    overflow: 'hidden',
  },
  subModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  subModalTitle: {
    fontSize: typography.lg,
    fontWeight: '700',
  },
  subModalScroll: {
    maxHeight: 320,
    flexShrink: 1,
    overflow: 'hidden',
  },
  subModalOptionsList: {
    gap: 8,
    paddingBottom: spacing.xs,
  },
  selectorOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET,
  },
  selectorOptionText: {
    flex: 1,
    minWidth: 0,
    fontSize: typography.md,
    fontWeight: '500',
  },
  deadlineButtonContent: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  subModalDoneBtn: {
    marginTop: spacing.md,
    paddingVertical: 12,
    borderRadius: 12,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
