import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Platform,
  ActivityIndicator,
} from "react-native";
import { useQuery } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import { CalendarClock, Trash2, X } from "lucide-react-native";
import { apiClient } from "../api/client";
import {
  CUSTOM_RECURRENCE_LIMITS,
  CUSTOM_RECURRENCE_UNITS,
  PriorityLevel,
  RECURRENCE_PRESETS,
  RecurrencePattern,
  ReminderSelection,
  TaskCompletionStats,
  combineDateAndTime,
  defaultPickerValue,
  extractCustomRecurrenceParts,
  formatRecurrenceLabel,
  formatReminderPillLabel,
  formatReminderPreview,
  formatTaskCompletionStatsLine,
  initialReminderSelection,
  isCustomRecurrence,
  nextFullHour,
  normalizeCustomRecurrence,
  prefers24HourClock,
  resolveReminderAt,
  type CustomRecurrenceUnit,
} from "../shared";
import { useTheme } from "../context/ThemeContext";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { typography, spacing, MIN_TOUCH_TARGET, getSheetBottomPadding } from "../theme/theme";
import { getErrorMessage } from "../utils/feedback";
import { useToast } from "../context/ToastContext";
import { usePushPrompt } from "../context/PushPromptContext";
import { useQuickAddPreferences } from "../hooks/useQuickAddPreferences";
import { getTaskInputPlaceholder } from "../shared/quick-add";
import { computeQuickAddFormState } from "../utils/quickAddForm";
import { confirmDiscardIfNeeded } from "../utils/confirmDiscard";
import { isTempTodoId } from "../utils/optimisticIds";
import { MobileModal } from "./MobileModal";

interface TaskModalProps {
  visible: boolean;
  onClose: () => void;
  /** May return a Promise — sheet stays open until it resolves; closes only on success. */
  onSave: (task: {
    text: string;
    priority: PriorityLevel;
    reminderAt?: number;
    recurrence: RecurrencePattern;
    durationMinutes?: number | null;
  }) => void | Promise<void>;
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
}

export const TaskModal: React.FC<TaskModalProps> = ({
  visible,
  onClose,
  onSave,
  onDelete,
  initialText = "",
  initialPriority = "none",
  initialReminderAt,
  initialRecurrence = "none",
  initialDurationMinutes,
  baseDay = null,
  isEditing = false,
  taskId,
  smartEnabled,
}) => {
  const { theme, hapticsEnabled } = useTheme();
  const { showError } = useToast();
  const { maybeAskOnReminder } = usePushPrompt();
  const prefSmartQuickAdd = useQuickAddPreferences();
  const effectiveSmartEnabled = smartEnabled ?? prefSmartQuickAdd;
  const insets = useSafeAreaInsets();
  const [text, setText] = useState(initialText);
  const [dismissedTokens, setDismissedTokens] = useState<string[]>([]);
  const [manualPriority, setManualPriority] = useState<PriorityLevel | null>(null);
  const [manualRecurrence, setManualRecurrence] = useState<RecurrencePattern | null>(null);
  const [showCustomRecurrence, setShowCustomRecurrence] = useState(() =>
    isCustomRecurrence(initialRecurrence)
  );
  const [customIntervalText, setCustomIntervalText] = useState(() =>
    String(extractCustomRecurrenceParts(initialRecurrence).interval)
  );
  const [customUnit, setCustomUnit] = useState<CustomRecurrenceUnit>(
    () => extractCustomRecurrenceParts(initialRecurrence).unit
  );
  const [manualDurationText, setManualDurationText] = useState<string | null>(null);
  const [manualReminder, setManualReminder] = useState<ReminderSelection | null>(null);
  /** Which native picker dialog is open: the date first, then the time. */
  const [pickerStep, setPickerStep] = useState<"date" | "time" | null>(null);
  const [pickerDraft, setPickerDraft] = useState<Date>(() => new Date(nextFullHour()));
  /** Bumped to remount (re-open) the time dialog after a past time is rejected. */
  const [timePickerKey, setTimePickerKey] = useState(0);
  const [saving, setSaving] = useState(false);
  /** Clock for smart quick-add & reminder preview; ticks on each minute boundary while open. */
  const [now, setNow] = useState(() => Date.now());

  // Reset the form when the sheet opens or its initial values change. Done during
  // render (React's "adjust state when a prop changes" pattern) rather than in an
  // effect, so the sheet never paints a frame with the previous task's values.
  const openState = {
    visible,
    initialText,
    initialPriority,
    initialRecurrence,
    initialDurationMinutes,
    initialReminderAt,
    baseDay,
  };
  const [prevOpenState, setPrevOpenState] = useState(openState);
  if (
    (Object.keys(openState) as (keyof typeof openState)[]).some(
      (k) => !Object.is(openState[k], prevOpenState[k])
    )
  ) {
    setPrevOpenState(openState);
    if (visible) {
      setText(initialText);
      setDismissedTokens([]);
      setManualPriority(null);
      setManualRecurrence(null);
      setShowCustomRecurrence(isCustomRecurrence(initialRecurrence));
      const customParts = extractCustomRecurrenceParts(initialRecurrence);
      setCustomIntervalText(String(customParts.interval));
      setCustomUnit(customParts.unit);
      setManualDurationText(null);
      setManualReminder(null);
      setPickerStep(null);
      setSaving(false);
    }
  }

  useEffect(() => {
    if (!visible) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(Date.now());
      // Wake just after the next minute starts, so quick-pill previews ("+15m")
      // roll over at the same moment the saved value would.
      timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    };
    tick();
    return () => clearTimeout(timer);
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
    initialPriority,
    initialRecurrence,
    initialDurationMinutes,
    initialReminderAt,
  });

  const priority = quickState.effectivePriority;
  const recurrence = quickState.effectiveRecurrence;
  const durationMinutes = quickState.effectiveDurationText;
  const reminder = quickState.effectiveReminderSelection;
  const reminderPreview = formatReminderPreview(quickState.resolveEffectiveReminderAt(now), now);

  const statsQuery = useQuery<TaskCompletionStats | null>({
    queryKey: ["todo-completions", taskId],
    queryFn: async () => {
      const res = await apiClient.get(`/api/v1/todos/${taskId}/completions?limit=20`);
      return (res.data?.stats as TaskCompletionStats | undefined) ?? null;
    },
    enabled: Boolean(visible && isEditing && taskId && !isTempTodoId(taskId)),
  });
  const parsedEst = parseInt(durationMinutes.trim().replace(/\D/g, ""), 10);
  const statsLine = isEditing
    ? formatTaskCompletionStatsLine(statsQuery.data, {
        isRecurring: recurrence !== "none",
        estimatedMinutes:
          !isNaN(parsedEst) && parsedEst > 0 ? parsedEst : initialDurationMinutes ?? null,
      })
    : null;

  const triggerHaptic = () => {
    if (hapticsEnabled && Platform.OS !== "web") {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  };

  const triggerErrorHaptic = () => {
    if (hapticsEnabled && Platform.OS !== "web") {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    }
  };

  const chooseReminder = (next: ReminderSelection) => {
    setNow(Date.now());
    setManualReminder(next);
  };

  const openDateTimePicker = () => {
    if (saving) return;
    triggerHaptic();
    const current = resolveReminderAt({
      selection: reminder,
      isEditing,
      existingReminderAt: initialReminderAt,
    });
    setPickerDraft(new Date(defaultPickerValue(current)));
    setPickerStep("date");
  };

  const handlePickedDate = (picked: Date) => {
    // Keep the draft's time of day; if that is already past on the picked day
    // (e.g. today), start the time dialog on the next full hour instead.
    let draft = combineDateAndTime(picked, pickerDraft);
    if (draft <= Date.now()) {
      draft = combineDateAndTime(picked, nextFullHour());
    }
    setPickerDraft(new Date(draft));
    setPickerStep("time");
  };

  const handlePickedTime = (picked: Date) => {
    const timestamp = combineDateAndTime(pickerDraft, picked);
    if (timestamp <= Date.now()) {
      triggerErrorHaptic();
      showError("Pick a time in the future");
      setTimePickerKey((k) => k + 1);
      return;
    }
    triggerHaptic();
    chooseReminder({ kind: "at", timestamp });
    setPickerStep(null);
  };

  const parsedCustomRecurrenceInterval = /^\d+$/.test(customIntervalText.trim())
    ? Number(customIntervalText.trim())
    : NaN;
  const customRecurrenceInvalid =
    (showCustomRecurrence || isCustomRecurrence(recurrence)) &&
    !normalizeCustomRecurrence(parsedCustomRecurrenceInterval, customUnit);
  const saveDisabled = !text.trim() || saving || customRecurrenceInvalid;

  const handleSave = (saveNow: number) => {
    if (saveDisabled) return;
    const reminderAt = quickState.resolveEffectiveReminderAt(saveNow);
    const cleanDur = durationMinutes.trim();
    const parsedDur = cleanDur ? parseInt(cleanDur.replace(/\D/g, ""), 10) : NaN;

    const resolvedDurationMinutes = isNaN(parsedDur) ? null : parsedDur;
    const shouldAskReminder = reminderAt != null && quickState.reminderTouchedEffective;

    const finishSuccess = () => {
      onClose();
      // Contextual soft-ask when user first sets a reminder after declining
      if (shouldAskReminder) {
        maybeAskOnReminder().catch(() => {});
      }
    };

    try {
      const result = onSave({
        text: quickState.effectiveTitle || text.trim(),
        priority,
        reminderAt: reminderAt as any,
        recurrence,
        durationMinutes: resolvedDurationMinutes,
      });
      if (result && typeof (result as Promise<void>).then === "function") {
        triggerHaptic();
        setSaving(true);
        (result as Promise<void>)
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

  const isDirty =
    text.trim() !== initialText.trim() ||
    manualPriority != null ||
    manualRecurrence != null ||
    manualDurationText != null ||
    manualReminder != null ||
    dismissedTokens.length > 0;

  const requestClose = () => {
    if (saving) return;
    confirmDiscardIfNeeded(isDirty, onClose);
  };

  return (
    <MobileModal
      visible={visible}
      onRequestClose={requestClose}
      overlayColor="rgba(0, 0, 0, 0.6)"
      dismissAccessibilityLabel="Dismiss task editor"
      contentStyle={[
        styles.modalContainer,
        {
          backgroundColor: theme.surface,
          borderColor: theme.cardBorder,
          paddingBottom: getSheetBottomPadding(insets.bottom, spacing.lg),
        },
      ]}
    >
          <Text style={[styles.modalTitle, { color: theme.textPrimary }]} maxFontSizeMultiplier={1.35}>
            {isEditing ? "Edit Task" : "New Task"}
          </Text>
          <ScrollView keyboardShouldPersistTaps="handled">
            <Text style={[styles.label, { color: theme.textMuted }]}>Task Description</Text>
            <TextInput
              style={[
                styles.input,
                {
                  color: theme.textPrimary,
                  backgroundColor: theme.inputBg,
                  borderColor: theme.inputBorder,
                },
              ]}
              placeholder={getTaskInputPlaceholder(!isEditing && effectiveSmartEnabled)}
              placeholderTextColor={theme.inputPlaceholder}
              value={text}
              onChangeText={(next) => {
                setNow(Date.now());
                setText(next);
              }}
              autoFocus
              editable={!saving}
              accessibilityLabel="Task description"
            />
            {!isEditing && effectiveSmartEnabled && text.trim().length === 0 && (
              <Text
                style={[styles.quickAddHint, { color: theme.textMuted }]}
                maxFontSizeMultiplier={1.25}
              >
                Tip: type a time, repeat, duration, or priority (e.g. tomorrow 3pm high priority)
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
                        borderColor: theme.accent + "55",
                      },
                    ]}
                    onPress={() => {
                      triggerHaptic();
                      setDismissedTokens((prev) =>
                        prev.includes(chip.dismissToken) ? prev : [...prev, chip.dismissToken]
                      );
                    }}
                    disabled={saving}
                    accessibilityRole="button"
                    accessibilityLabel={`Dismiss detected detail ${chip.label}`}
                  >
                    <Text style={[styles.chipText, { color: theme.accent }]} maxFontSizeMultiplier={1.2}>
                      {chip.label}
                    </Text>
                    <X size={12} color={theme.accent} />
                  </TouchableOpacity>
                ))}
              </View>
            )}

            <Text style={[styles.label, { color: theme.textMuted }]}>Est. Duration (Minutes)</Text>
            <TextInput
              style={[
                styles.input,
                {
                  color: theme.textPrimary,
                  backgroundColor: theme.inputBg,
                  borderColor: theme.inputBorder,
                },
              ]}
              keyboardType="number-pad"
              placeholder="Optional (e.g. 15)"
              placeholderTextColor={theme.inputPlaceholder}
              value={durationMinutes}
              onChangeText={setManualDurationText}
              editable={!saving}
              accessibilityLabel="Estimated duration in minutes"
            />
            {statsLine ? (
              <Text
                style={[styles.statsLine, { color: theme.textSecondary }]}
                maxFontSizeMultiplier={1.3}
              >
                📊 {statsLine}
              </Text>
            ) : null}

            <Text style={[styles.label, { color: theme.textMuted }]}>Priority Level</Text>
            <View style={styles.row} accessibilityRole="radiogroup">
              {(["none", "low", "medium", "high"] as PriorityLevel[]).map((p) => (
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
                    triggerHaptic();
                    setManualPriority(p);
                  }}
                  disabled={saving}
                >
                  <Text
                    style={[
                      styles.pillText,
                      { color: theme.textSecondary },
                      priority === p && { color: "#FFFFFF", fontWeight: "700" },
                    ]}
                    maxFontSizeMultiplier={1.3}
                  >
                    {p.toUpperCase()}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={[styles.label, { color: theme.textMuted }]}>Recurrence Pattern</Text>
            <View style={styles.row} accessibilityRole="radiogroup">
              {RECURRENCE_PRESETS.map((r) => {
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
                        selected && { color: "#FFFFFF", fontWeight: "700" },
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
                  selected: showCustomRecurrence || isCustomRecurrence(recurrence),
                }}
                accessibilityLabel="Custom recurrence interval"
                style={[
                  styles.pill,
                  { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                  (showCustomRecurrence || isCustomRecurrence(recurrence)) && {
                    backgroundColor: theme.accent,
                    borderColor: theme.accent,
                  },
                ]}
                onPress={() => {
                  triggerHaptic();
                  const parts = extractCustomRecurrenceParts(recurrence);
                  setCustomIntervalText(String(parts.interval));
                  setCustomUnit(parts.unit);
                  setShowCustomRecurrence(true);
                  const next = normalizeCustomRecurrence(parts.interval, parts.unit);
                  if (next) setManualRecurrence(next);
                }}
                disabled={saving}
              >
                <Text
                  style={[
                    styles.pillText,
                    { color: theme.textSecondary },
                    (showCustomRecurrence || isCustomRecurrence(recurrence)) && {
                      color: "#FFFFFF",
                      fontWeight: "700",
                    },
                  ]}
                  maxFontSizeMultiplier={1.3}
                >
                  Custom
                </Text>
              </TouchableOpacity>
            </View>
            {(showCustomRecurrence || isCustomRecurrence(recurrence)) && (() => {
              const limits = CUSTOM_RECURRENCE_LIMITS[customUnit];
              const parsedInterval = /^\d+$/.test(customIntervalText.trim())
                ? Number(customIntervalText.trim())
                : NaN;
              const customInvalid = !normalizeCustomRecurrence(parsedInterval, customUnit);
              return (
                <View style={styles.customRecurrenceBox}>
                  <View style={styles.customRecurrenceRow}>
                    <Text style={[styles.customRecurrenceLabel, { color: theme.textSecondary }]}>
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
                        const digits = nextText.replace(/\D/g, "");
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
                              unitSelected && { color: "#FFFFFF", fontWeight: "700" },
                            ]}
                            maxFontSizeMultiplier={1.3}
                          >
                            {unit.charAt(0).toUpperCase() + unit.slice(1)}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  {customInvalid && (
                    <Text style={[styles.customRecurrenceError, { color: theme.danger }]}>
                      Enter {limits.min}–{limits.max} {limits.label}.
                    </Text>
                  )}
                </View>
              );
            })()}

            <Text style={[styles.label, { color: theme.textMuted }]}>Set Quick Reminder</Text>
            <View style={styles.row}>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityState={{ selected: reminder.kind === "none" }}
                style={[
                  styles.pill,
                  { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                  reminder.kind === "none" && {
                    backgroundColor: theme.accent,
                    borderColor: theme.accent,
                  },
                ]}
                onPress={() => {
                  triggerHaptic();
                  chooseReminder({ kind: "none" });
                }}
                disabled={saving}
              >
                <Text
                  style={[
                    styles.pillText,
                    { color: theme.textSecondary },
                    reminder.kind === "none" && {
                      color: "#FFFFFF",
                      fontWeight: "700",
                    },
                  ]}
                >
                  None
                </Text>
              </TouchableOpacity>
              {[5, 15, 30, 60].map((mins) => {
                const selected = reminder.kind === "offset" && reminder.minutes === mins;
                return (
                  <TouchableOpacity
                    key={mins}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={
                      isEditing ? `Push reminder back ${mins} minutes` : `Remind me in ${mins} minutes`
                    }
                    style={[
                      styles.pill,
                      { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                      selected && { backgroundColor: theme.accent, borderColor: theme.accent },
                    ]}
                    onPress={() => {
                      triggerHaptic();
                      // Tapping the selected pill again goes back to what the sheet opened with.
                      chooseReminder(
                        selected ? initialReminderSelection(initialReminderAt) : { kind: "offset", minutes: mins }
                      );
                    }}
                    disabled={saving}
                  >
                    <Text
                      style={[
                        styles.pillText,
                        { color: theme.textSecondary },
                        selected && { color: "#FFFFFF", fontWeight: "700" },
                      ]}
                    >
                      +{mins}m
                    </Text>
                  </TouchableOpacity>
                );
              })}
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityState={{ selected: reminder.kind === "at", expanded: pickerStep !== null }}
                accessibilityLabel={
                  reminder.kind === "at"
                    ? `Reminder ${formatReminderPillLabel(reminder.timestamp)}. Change date and time`
                    : "Pick reminder date and time"
                }
                style={[
                  styles.pill,
                  styles.pillWithIcon,
                  { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                  reminder.kind === "at" && { backgroundColor: theme.accent, borderColor: theme.accent },
                ]}
                onPress={openDateTimePicker}
                disabled={saving}
              >
                <CalendarClock size={14} color={reminder.kind === "at" ? "#FFFFFF" : theme.textSecondary} />
                <Text
                  style={[
                    styles.pillText,
                    { color: theme.textSecondary },
                    reminder.kind === "at" && { color: "#FFFFFF", fontWeight: "700" },
                  ]}
                  maxFontSizeMultiplier={1.3}
                >
                  {reminder.kind === "at" ? formatReminderPillLabel(reminder.timestamp) : "Pick date & time"}
                </Text>
              </TouchableOpacity>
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
            {/* Android opens these as native dialogs; each one shows when mounted. */}
            {pickerStep === "date" && (
              <DateTimePicker
                value={pickerDraft}
                mode="date"
                minimumDate={startOfToday()}
                accentColor={theme.accent}
                onValueChange={(_event, date) => handlePickedDate(date)}
                onDismiss={() => setPickerStep(null)}
              />
            )}
            {pickerStep === "time" && (
              <DateTimePicker
                key={timePickerKey}
                value={pickerDraft}
                mode="time"
                is24Hour={prefers24HourClock()}
                accentColor={theme.accent}
                onValueChange={(_event, date) => handlePickedTime(date)}
                onDismiss={() => setPickerStep(null)}
              />
            )}
          </ScrollView>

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
              accessibilityLabel={isEditing ? "Save task" : "Create task"}
              accessibilityState={{ disabled: saveDisabled, busy: saving }}
            >
              {saving ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.saveText}>Save Task</Text>
              )}
            </TouchableOpacity>
          </View>

          {isEditing && onDelete ? (
            <TouchableOpacity
              style={[
                styles.deleteButton,
                { borderColor: theme.danger + "44", backgroundColor: theme.danger + "11" },
              ]}
              onPress={async () => {
                triggerHaptic();
                onClose();
                await onDelete();
              }}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel="Delete task"
            >
              <Trash2 size={16} color={theme.danger} />
              <Text style={[styles.deleteButtonText, { color: theme.danger }]}>Delete Task</Text>
            </TouchableOpacity>
          ) : null}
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
    maxHeight: "85%",
    borderWidth: 1,
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.2,
    shadowRadius: 16,
    elevation: 10,
  },
  modalTitle: {
    fontSize: typography.xl,
    fontWeight: "700",
    marginBottom: spacing.md,
  },
  label: {
    fontSize: typography.xs,
    fontWeight: "700",
    marginTop: spacing.sm,
    marginBottom: 6,
    textTransform: "uppercase",
    letterSpacing: 0.5,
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
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 4,
    marginBottom: 4,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  chipText: {
    fontSize: typography.xs,
    fontWeight: "600",
  },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  pill: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET - 4,
    justifyContent: "center",
  },
  reminderPreview: {
    fontSize: typography.xs,
    marginTop: 8,
  },
  statsLine: {
    fontSize: typography.xs,
    fontWeight: "600",
    marginTop: 6,
  },
  pillWithIcon: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  pillText: {
    fontSize: typography.xs,
    fontWeight: "600",
  },
  customRecurrenceBox: {
    marginTop: 8,
    gap: 6,
  },
  customRecurrenceRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
  },
  customRecurrenceLabel: {
    fontSize: typography.xs,
    fontWeight: "600",
  },
  customIntervalInput: {
    width: 56,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    fontSize: typography.sm,
    textAlign: "center",
    minHeight: MIN_TOUCH_TARGET - 4,
  },
  customRecurrenceError: {
    fontSize: typography.xs,
    fontWeight: "600",
  },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 12,
    marginTop: spacing.lg,
  },
  cancelButton: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: "center",
  },
  cancelText: {
    fontWeight: "600",
  },
  saveButton: {
    paddingVertical: 12,
    paddingHorizontal: 22,
    borderRadius: 12,
    minHeight: MIN_TOUCH_TARGET,
    minWidth: 110,
    alignItems: "center",
    justifyContent: "center",
  },
  saveText: {
    color: "#ffffff",
    fontWeight: "700",
  },
  deleteButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 14,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET,
  },
  deleteButtonText: {
    fontSize: typography.sm,
    fontWeight: "600",
  },
});
