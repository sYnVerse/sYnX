import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { DateTimePicker } from '@expo/ui/community/datetime-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { Calendar, Check, FolderInput, Trash2, X } from 'lucide-react-native';
import { combineDateAndTime, defaultPickerValue, nextFullHour } from '../shared';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { useTimeFormatPreference } from '../hooks/useTimeFormatPreference';
import {
  FLOATING_TAB_BAR_HEIGHT,
  MIN_TOUCH_TARGET,
  getSheetBottomPadding,
  spacing,
  typography,
} from '../theme/theme';
import { getBulkReschedulePresets } from '../utils/batchActions';
import { MobileModal } from './MobileModal';

export interface BulkActionBarProps {
  visible: boolean;
  selectedCount: number;
  isBusy?: boolean;
  availableLists: readonly { id: string; name: string }[];
  /** Extra bottom clearance (e.g. when StickyActiveTimerBar is visible). */
  bottomOffset?: number;
  onComplete: () => void;
  onReschedule: (reminderAt: number | null) => void;
  onMoveToList: (targetListId: string) => void;
  onDelete: () => void;
  testID?: string;
}

function formatPresetSublabel(timestamp: number, use24Hour: boolean): string {
  const date = new Date(timestamp);
  return date.toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(use24Hour
      ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
      : { hour: 'numeric', minute: '2-digit', hour12: true }),
  });
}

export const BulkActionBar: React.FC<BulkActionBarProps> = ({
  visible,
  selectedCount,
  isBusy = false,
  availableLists,
  bottomOffset,
  onComplete,
  onReschedule,
  onMoveToList,
  onDelete,
  testID = 'bulk-action-bar',
}) => {
  const { theme, hapticsEnabled } = useTheme();
  const { showError } = useToast();
  const { use24Hour, pickerUse24Hour } = useTimeFormatPreference();
  const insets = useSafeAreaInsets();
  const [rescheduleOpenedAt, setRescheduleOpenedAt] = useState<number | null>(null);
  const [moveVisible, setMoveVisible] = useState(false);
  const [pickerStep, setPickerStep] = useState<'date' | 'time' | null>(null);
  const [pickerDraft, setPickerDraft] = useState<Date>(() => new Date(defaultPickerValue(null)));
  const [minPickerDate, setMinPickerDate] = useState<Date>(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  });
  const [timePickerKey, setTimePickerKey] = useState(0);

  const isActive = visible && selectedCount >= 1;
  const [wasActive, setWasActive] = useState(isActive);
  if (isActive !== wasActive) {
    setWasActive(isActive);
    if (!isActive) {
      setRescheduleOpenedAt(null);
      setMoveVisible(false);
      setPickerStep(null);
    }
  }

  const rescheduleVisible = rescheduleOpenedAt !== null;
  const presets = useMemo(
    () => (rescheduleOpenedAt !== null ? getBulkReschedulePresets(rescheduleOpenedAt) : null),
    [rescheduleOpenedAt],
  );

  if (!isActive) {
    return null;
  }

  const resolvedBottom = bottomOffset ?? FLOATING_TAB_BAR_HEIGHT + Math.max(insets.bottom, 12) + 12;

  const triggerLightHaptic = () => {
    if (hapticsEnabled) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  };

  const handleOpenReschedule = () => {
    if (isBusy) return;
    triggerLightHaptic();
    setRescheduleOpenedAt(Date.now());
  };

  const handleOpenMove = () => {
    if (isBusy || availableLists.length === 0) return;
    triggerLightHaptic();
    setMoveVisible(true);
  };

  const handleOpenCustomPicker = () => {
    triggerLightHaptic();
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    setMinPickerDate(todayStart);
    setPickerDraft(new Date(defaultPickerValue(null)));
    setPickerStep('date');
  };

  const handlePickedDate = (picked: Date) => {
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
      if (hapticsEnabled) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      }
      showError('Pick a time in the future');
      setTimePickerKey((k) => k + 1);
      return;
    }
    triggerLightHaptic();
    setPickerStep(null);
    setRescheduleOpenedAt(null);
    onReschedule(timestamp);
  };

  const hasMoveTargets = availableLists.length > 0;

  return (
    <>
      <View
        testID={testID}
        style={[
          styles.barWrapper,
          {
            bottom: resolvedBottom,
            left: Math.max(insets.left, spacing.md),
            right: Math.max(insets.right, spacing.md),
          },
        ]}
        pointerEvents="box-none"
      >
        <View
          style={[
            styles.bar,
            {
              backgroundColor: theme.surface,
              borderColor: theme.cardBorder,
              shadowColor: theme.shadowColor,
            },
          ]}
        >
          <TouchableOpacity
            testID="bulk-action-complete"
            style={[styles.actionBtn, isBusy && styles.actionBtnDisabled]}
            disabled={isBusy}
            onPress={() => {
              triggerLightHaptic();
              onComplete();
            }}
            accessibilityRole="button"
            accessibilityLabel={`Complete ${selectedCount} selected ${selectedCount === 1 ? 'task' : 'tasks'}`}
          >
            {isBusy ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <Check size={18} color={theme.accent} />
            )}
            <Text
              style={[styles.actionLabel, { color: theme.textPrimary }]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              Complete
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            testID="bulk-action-reschedule"
            style={[styles.actionBtn, isBusy && styles.actionBtnDisabled]}
            disabled={isBusy}
            onPress={handleOpenReschedule}
            accessibilityRole="button"
            accessibilityLabel={`Reschedule ${selectedCount} selected ${selectedCount === 1 ? 'task' : 'tasks'}`}
          >
            <Calendar size={18} color={theme.accent} />
            <Text
              style={[styles.actionLabel, { color: theme.textPrimary }]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              Reschedule
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            testID="bulk-action-move"
            style={[styles.actionBtn, (isBusy || !hasMoveTargets) && styles.actionBtnDisabled]}
            disabled={isBusy || !hasMoveTargets}
            onPress={handleOpenMove}
            accessibilityRole="button"
            accessibilityLabel={`Move ${selectedCount} selected ${selectedCount === 1 ? 'task' : 'tasks'} to another list`}
            accessibilityState={{ disabled: isBusy || !hasMoveTargets }}
          >
            <FolderInput size={18} color={hasMoveTargets ? theme.accent : theme.textMuted} />
            <Text
              style={[
                styles.actionLabel,
                { color: hasMoveTargets ? theme.textPrimary : theme.textMuted },
              ]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              Move
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            testID="bulk-action-delete"
            style={[styles.actionBtn, isBusy && styles.actionBtnDisabled]}
            disabled={isBusy}
            onPress={() => {
              triggerLightHaptic();
              onDelete();
            }}
            accessibilityRole="button"
            accessibilityLabel={`Delete ${selectedCount} selected ${selectedCount === 1 ? 'task' : 'tasks'}`}
          >
            <Trash2 size={18} color={theme.danger} />
            <Text
              style={[styles.actionLabel, { color: theme.danger }]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              Delete
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Reschedule Picker Modal */}
      <MobileModal
        visible={rescheduleVisible}
        onRequestClose={() => {
          setPickerStep(null);
          setRescheduleOpenedAt(null);
        }}
        keyboardAvoiding={false}
        dismissAccessibilityLabel="Close reschedule options"
        contentStyle={[
          styles.sheet,
          {
            backgroundColor: theme.surface,
            borderColor: theme.cardBorder,
            paddingBottom: getSheetBottomPadding(insets.bottom, spacing.lg),
          },
        ]}
      >
        <View style={styles.sheetHeader}>
          <Text style={[styles.sheetTitle, { color: theme.textPrimary }]}>
            Reschedule {selectedCount} {selectedCount === 1 ? 'task' : 'tasks'}
          </Text>
          <TouchableOpacity
            testID="bulk-reschedule-cancel"
            onPress={() => {
              setPickerStep(null);
              setRescheduleOpenedAt(null);
            }}
            style={styles.closeIconBtn}
            accessibilityRole="button"
            accessibilityLabel="Close reschedule modal"
          >
            <X size={20} color={theme.textMuted} />
          </TouchableOpacity>
        </View>
        <Text style={[styles.sheetSubtitle, { color: theme.textMuted }]}>
          Updates this occurrence only; recurring schedules keep their anchor.
        </Text>

        {presets ? (
          <View style={styles.optionList}>
            <TouchableOpacity
              testID="bulk-reschedule-today"
              style={[
                styles.optionRow,
                { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
              ]}
              onPress={() => {
                triggerLightHaptic();
                setRescheduleOpenedAt(null);
                onReschedule(presets.today);
              }}
              accessibilityRole="button"
              accessibilityLabel="Reschedule to Today"
            >
              <Text style={[styles.optionLabel, { color: theme.textPrimary }]}>Today</Text>
              <Text style={[styles.optionMeta, { color: theme.textMuted }]}>
                {formatPresetSublabel(presets.today, use24Hour)}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              testID="bulk-reschedule-tomorrow"
              style={[
                styles.optionRow,
                { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
              ]}
              onPress={() => {
                triggerLightHaptic();
                setRescheduleOpenedAt(null);
                onReschedule(presets.tomorrow);
              }}
              accessibilityRole="button"
              accessibilityLabel="Reschedule to Tomorrow"
            >
              <Text style={[styles.optionLabel, { color: theme.textPrimary }]}>Tomorrow</Text>
              <Text style={[styles.optionMeta, { color: theme.textMuted }]}>
                {formatPresetSublabel(presets.tomorrow, use24Hour)}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              testID="bulk-reschedule-next-week"
              style={[
                styles.optionRow,
                { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
              ]}
              onPress={() => {
                triggerLightHaptic();
                setRescheduleOpenedAt(null);
                onReschedule(presets.nextWeek);
              }}
              accessibilityRole="button"
              accessibilityLabel="Reschedule to Next week"
            >
              <Text style={[styles.optionLabel, { color: theme.textPrimary }]}>Next week</Text>
              <Text style={[styles.optionMeta, { color: theme.textMuted }]}>
                {formatPresetSublabel(presets.nextWeek, use24Hour)}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              testID="bulk-reschedule-custom"
              style={[
                styles.optionRow,
                { backgroundColor: theme.accentLight, borderColor: theme.accent },
              ]}
              onPress={handleOpenCustomPicker}
              accessibilityRole="button"
              accessibilityLabel="Pick custom date and time"
            >
              <Text style={[styles.optionLabel, { color: theme.accent }]}>
                Pick date &amp; time…
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              testID="bulk-reschedule-clear"
              style={[
                styles.optionRow,
                { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
              ]}
              onPress={() => {
                triggerLightHaptic();
                setRescheduleOpenedAt(null);
                onReschedule(null);
              }}
              accessibilityRole="button"
              accessibilityLabel="Clear reminder"
            >
              <Text style={[styles.optionLabel, { color: theme.danger }]}>Clear reminder</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {pickerStep === 'date' && (
          <DateTimePicker
            value={pickerDraft}
            mode="date"
            minimumDate={minPickerDate}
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
      </MobileModal>

      {/* Move To List Modal */}
      <MobileModal
        visible={moveVisible}
        onRequestClose={() => setMoveVisible(false)}
        keyboardAvoiding={false}
        dismissAccessibilityLabel="Close move to list"
        contentStyle={[
          styles.sheet,
          {
            backgroundColor: theme.surface,
            borderColor: theme.cardBorder,
            paddingBottom: getSheetBottomPadding(insets.bottom, spacing.lg),
          },
        ]}
      >
        <View style={styles.sheetHeader}>
          <Text style={[styles.sheetTitle, { color: theme.textPrimary }]}>
            Move {selectedCount} {selectedCount === 1 ? 'task' : 'tasks'} to…
          </Text>
          <TouchableOpacity
            testID="bulk-move-cancel"
            onPress={() => setMoveVisible(false)}
            style={styles.closeIconBtn}
            accessibilityRole="button"
            accessibilityLabel="Close move modal"
          >
            <X size={20} color={theme.textMuted} />
          </TouchableOpacity>
        </View>

        <ScrollView
          style={styles.moveScroll}
          contentContainerStyle={styles.optionList}
          overScrollMode="never"
          nestedScrollEnabled
        >
          {availableLists.map((list) => (
            <TouchableOpacity
              key={list.id}
              testID={`bulk-move-list-${list.id}`}
              style={[
                styles.optionRow,
                { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
              ]}
              onPress={() => {
                triggerLightHaptic();
                setMoveVisible(false);
                onMoveToList(list.id);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Move to ${list.name}`}
            >
              <Text style={[styles.optionLabel, { color: theme.textPrimary }]} numberOfLines={1}>
                {list.name}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </MobileModal>
    </>
  );
};

const styles = StyleSheet.create({
  barWrapper: {
    position: 'absolute',
    zIndex: 25,
    alignItems: 'center',
  },
  bar: {
    width: '100%',
    maxWidth: 560,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 6,
    elevation: 6,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.16,
    shadowRadius: 10,
  },
  actionBtn: {
    flex: 1,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 4,
    paddingVertical: 6,
    borderRadius: 12,
  },
  actionBtnDisabled: {
    opacity: 0.45,
  },
  actionLabel: {
    fontSize: typography.xs,
    fontWeight: '700',
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    maxHeight: '75%',
    overflow: 'hidden',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  sheetTitle: {
    fontSize: typography.lg,
    fontWeight: '800',
    flex: 1,
  },
  sheetSubtitle: {
    fontSize: typography.xs,
    fontWeight: '500',
    marginBottom: spacing.sm,
  },
  closeIconBtn: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionList: {
    gap: 8,
    paddingBottom: spacing.sm,
  },
  moveScroll: {
    maxHeight: 360,
    flexShrink: 1,
    overflow: 'hidden',
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: MIN_TOUCH_TARGET,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
  },
  optionLabel: {
    fontSize: typography.md,
    fontWeight: '600',
    flexShrink: 1,
  },
  optionMeta: {
    fontSize: typography.xs,
    fontWeight: '500',
  },
});
