import React from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { ArrowLeft, Check, Play, Square } from "lucide-react-native";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { useTimeStats } from "../hooks/useTimeStats";
import {
  formatLoggedTodayBadge,
  getSmartViewBounds,
  isReminderTimePassedToday,
  type OverdueRescheduleTarget,
  type SmartViewKind,
  type SmartViewTask,
} from "../shared";
import { MIN_TOUCH_TARGET, spacing, typography } from "../theme/theme";

export interface SmartViewPaneProps {
  kind: SmartViewKind;
  tasks: SmartViewTask[];
  isLoading?: boolean;
  nowMs?: number;
  timeZone?: string;
  onBack?: () => void;
  onSelectList: (listId: string) => void;
  onToggleComplete: (task: SmartViewTask) => void;
  onEditTask: (task: SmartViewTask) => void;
  onToggleTimer: (task: SmartViewTask) => void;
  onRescheduleOverdue?: (target: OverdueRescheduleTarget) => void | Promise<void>;
  isReschedulingOverdue?: boolean;
}

const VIEW_LABELS: Record<
  SmartViewKind,
  { title: string; emptyTitle: string; emptyBody: string }
> = {
  today: {
    title: "Today",
    emptyTitle: "Nothing due today",
    emptyBody: "Tasks with a reminder scheduled for today will appear here.",
  },
  overdue: {
    title: "Overdue",
    emptyTitle: "All caught up",
    emptyBody: "No overdue tasks across your lists.",
  },
  upcoming: {
    title: "Upcoming",
    emptyTitle: "Clear week ahead",
    emptyBody: "Tasks due over the next 7 days will appear here.",
  },
  unscheduled: {
    title: "Unscheduled",
    emptyTitle: "No unscheduled tasks",
    emptyBody: "Tasks without a scheduled reminder across all your lists will appear here.",
  },
};

function formatReminderLabel(reminderAt?: number | null): string {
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

export const SmartViewPane: React.FC<SmartViewPaneProps> = ({
  kind,
  tasks,
  isLoading = false,
  nowMs,
  timeZone,
  onBack,
  onSelectList,
  onToggleComplete,
  onEditTask,
  onToggleTimer,
  onRescheduleOverdue,
  isReschedulingOverdue = false,
}) => {
  const { theme } = useTheme();
  const { user } = useAuth();
  const meta = VIEW_LABELS[kind];
  const { data: timeStats } = useTimeStats({
    range: "7d",
    enabled: kind === "today" && Boolean(user?.userId),
  });
  const todaySeconds =
    kind === "today" && timeStats?.dailySeries?.length
      ? timeStats.dailySeries[timeStats.dailySeries.length - 1]?.totalSeconds ?? 0
      : 0;
  const loggedTodayBadge =
    kind === "today" ? formatLoggedTodayBadge(todaySeconds) : null;
  const hasEditableOverdue =
    kind === "overdue" && Boolean(onRescheduleOverdue) && tasks.some((t) => t.canEdit !== false);
  const todayBounds =
    kind === "today" && nowMs != null ? getSmartViewBounds(nowMs, timeZone) : undefined;
  const warningColor = theme.warning ?? "#F59E0B";

  return (
    <View
      style={[styles.container, { backgroundColor: theme.bg }]}
      testID={`smart-view-pane-${kind}`}
    >
      <View style={styles.header}>
        {onBack ? (
          <TouchableOpacity
            testID="smart-view-back-btn"
            style={[
              styles.backBtn,
              { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
            ]}
            onPress={onBack}
            accessibilityRole="button"
            accessibilityLabel="Back to lists"
          >
            <ArrowLeft size={16} color={theme.textPrimary} />
          </TouchableOpacity>
        ) : null}
        <Text
          style={[styles.title, { color: theme.textPrimary }]}
          maxFontSizeMultiplier={1.35}
        >
          {meta.title}
        </Text>
        <View
          style={[
            styles.countPill,
            {
              backgroundColor:
                kind === "overdue" && tasks.length > 0
                  ? theme.danger + "22"
                  : theme.accentLight,
              borderColor:
                kind === "overdue" && tasks.length > 0
                  ? theme.danger
                  : theme.accent,
            },
          ]}
        >
          <Text
            style={[
              styles.countText,
              {
                color:
                  kind === "overdue" && tasks.length > 0
                    ? theme.danger
                    : theme.accent,
              },
            ]}
          >
            {tasks.length}
          </Text>
        </View>
        {loggedTodayBadge ? (
          <View
            style={[
              styles.loggedTodayPill,
              { backgroundColor: `${theme.accent}22`, borderColor: `${theme.accent}44` },
            ]}
          >
            <Text style={[styles.loggedTodayText, { color: theme.accent }]}>
              {loggedTodayBadge}
            </Text>
          </View>
        ) : null}
      </View>

      {hasEditableOverdue && onRescheduleOverdue ? (
        <View style={styles.triageBar} testID="smart-view-overdue-actions">
          <TouchableOpacity
            testID="smart-view-reschedule-today"
            disabled={isReschedulingOverdue}
            onPress={() => void onRescheduleOverdue("today")}
            accessibilityRole="button"
            accessibilityLabel="Move all overdue tasks to Today"
            hitSlop={6}
            style={[
              styles.triageBtn,
              {
                backgroundColor: `${theme.danger}22`,
                borderColor: theme.danger,
                opacity: isReschedulingOverdue ? 0.55 : 1,
              },
            ]}
          >
            <Text style={[styles.triageBtnText, { color: theme.danger }]}>
              Move all to Today
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            testID="smart-view-reschedule-tomorrow"
            disabled={isReschedulingOverdue}
            onPress={() => void onRescheduleOverdue("tomorrow")}
            accessibilityRole="button"
            accessibilityLabel="Move all overdue tasks to Tomorrow"
            hitSlop={6}
            style={[
              styles.triageBtn,
              {
                backgroundColor: theme.inputBg,
                borderColor: theme.inputBorder,
                opacity: isReschedulingOverdue ? 0.55 : 1,
              },
            ]}
          >
            <Text style={[styles.triageBtnText, { color: theme.textPrimary }]}>
              Tomorrow
            </Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {isLoading && tasks.length === 0 ? (
        <View style={styles.centerState}>
          <ActivityIndicator size="small" color={theme.accent} />
          <Text style={[styles.emptyBody, { color: theme.textMuted }]}>
            Loading {meta.title.toLowerCase()} tasks...
          </Text>
        </View>
      ) : tasks.length === 0 ? (
        <View style={styles.centerState} testID="smart-view-empty">
          <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
            {meta.emptyTitle}
          </Text>
          <Text style={[styles.emptyBody, { color: theme.textMuted }]}>
            {meta.emptyBody}
          </Text>
        </View>
      ) : (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {tasks.map((task) => {
            const canEdit = task.canEdit !== false;
            const isRunning = task.startedAt != null;
            return (
              <View
                key={task.id}
                testID={`smart-view-row-${task.id}`}
                style={[
                  styles.rowCard,
                  { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                ]}
              >
                <TouchableOpacity
                  testID={`smart-view-complete-${task.id}`}
                  disabled={!canEdit}
                  onPress={() => onToggleComplete(task)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: task.completed }}
                  accessibilityLabel={`Complete ${task.text}`}
                  style={[
                    styles.checkbox,
                    {
                      borderColor: canEdit ? theme.accent : theme.cardBorder,
                      backgroundColor: task.completed ? theme.accent : "transparent",
                      opacity: canEdit ? 1 : 0.5,
                    },
                  ]}
                >
                  {task.completed ? <Check size={12} color="#FFFFFF" /> : null}
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.rowBody}
                  onPress={() => (canEdit ? onEditTask(task) : onSelectList(task.listId))}
                  accessibilityRole="button"
                  accessibilityLabel={task.text}
                >
                  <Text
                    style={[styles.taskText, { color: theme.textPrimary }]}
                    numberOfLines={2}
                    maxFontSizeMultiplier={1.3}
                  >
                    {task.text}
                  </Text>
                  <View style={styles.metaRow}>
                    <TouchableOpacity
                      testID={`smart-view-list-badge-${task.id}`}
                      onPress={() => onSelectList(task.listId)}
                      accessibilityRole="button"
                      accessibilityLabel={`Open list ${task.listName}`}
                      style={[
                        styles.listBadge,
                        {
                          backgroundColor: theme.accentLight,
                          borderColor: theme.accent,
                        },
                      ]}
                    >
                      <Text
                        style={[styles.listBadgeText, { color: theme.accent }]}
                        numberOfLines={1}
                      >
                        {task.listName}
                      </Text>
                    </TouchableOpacity>
                    {task.reminderAt != null ? (() => {
                      const passedToday =
                        kind === "today" &&
                        nowMs != null &&
                        isReminderTimePassedToday(task, nowMs, timeZone, todayBounds);
                      return (
                        <Text
                          testID={
                            passedToday
                              ? `smart-view-reminder-passed-${task.id}`
                              : `smart-view-reminder-${task.id}`
                          }
                          style={[
                            styles.reminderText,
                            {
                              color:
                                kind === "overdue"
                                  ? theme.danger
                                  : passedToday
                                  ? warningColor
                                  : theme.textMuted,
                              fontWeight:
                                kind === "overdue" || passedToday ? "600" : "400",
                            },
                          ]}
                        >
                          {formatReminderLabel(task.reminderAt)}
                        </Text>
                      );
                    })() : null}
                  </View>
                </TouchableOpacity>

                {canEdit ? (
                  <TouchableOpacity
                    testID={`smart-view-timer-${task.id}`}
                    onPress={() => onToggleTimer(task)}
                    accessibilityRole="button"
                    accessibilityLabel={isRunning ? "Stop timer" : "Start timer"}
                    style={[
                      styles.timerBtn,
                      {
                        backgroundColor: isRunning
                          ? theme.accentLight
                          : theme.inputBg,
                        borderColor: isRunning
                          ? theme.accent
                          : theme.inputBorder,
                      },
                    ]}
                  >
                    {isRunning ? (
                      <Square size={14} color={theme.accent} />
                    ) : (
                      <Play size={14} color={theme.textSecondary} />
                    )}
                  </TouchableOpacity>
                ) : null}
              </View>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    fontSize: typography.xl,
    fontWeight: "800",
    flex: 1,
  },
  countPill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  countText: {
    fontSize: typography.xs,
    fontWeight: "800",
  },
  loggedTodayPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  loggedTodayText: {
    fontSize: typography.xs,
    fontWeight: "700",
  },
  triageBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  triageBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    minHeight: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  triageBtnText: {
    fontSize: typography.xs,
    fontWeight: "700",
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xxl,
    gap: 10,
  },
  rowCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: spacing.sm,
    borderRadius: 14,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  rowBody: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  taskText: {
    fontSize: typography.sm,
    fontWeight: "600",
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  listBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  listBadgeText: {
    fontSize: 11,
    fontWeight: "700",
  },
  reminderText: {
    fontSize: typography.xs,
  },
  timerBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  centerState: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xxl,
    alignItems: "center",
    gap: 6,
  },
  emptyTitle: {
    fontSize: typography.md,
    fontWeight: "700",
  },
  emptyBody: {
    fontSize: typography.xs,
    textAlign: "center",
  },
});
