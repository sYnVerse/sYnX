import React, { useEffect, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Check, Square } from "lucide-react-native";
import { useTheme } from "../context/ThemeContext";
import { spacing } from "../theme/theme";

export interface MobileStickyTimerItem {
  id: string;
  listId: string;
  listName?: string | null;
  text: string;
  startedAt: number;
  durationMinutes?: number | null;
  completed: boolean;
}

export interface StickyActiveTimerBarProps<T extends MobileStickyTimerItem> {
  runningTimers: readonly T[];
  onComplete: (task: T) => void;
  onStop: (task: T) => void;
  onOpenTask: (task: T) => void;
  bottomOffset?: number;
}

export function formatMobileStickyElapsed(startedAt: number, nowMs: number): string {
  const totalSeconds = Math.max(0, Math.floor((nowMs - startedAt) / 1000));
  if (totalSeconds < 3600) {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${mins}:${String(secs).padStart(2, "0")}`;
  }
  const hours = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

export function StickyActiveTimerBar<T extends MobileStickyTimerItem>({
  runningTimers,
  onComplete,
  onStop,
  onOpenTask,
  bottomOffset,
}: StickyActiveTimerBarProps<T>) {
  const { theme } = useTheme();
  const { hapticsEnabled } = useTheme();
  const insets = useSafeAreaInsets();
  const [expanded, setExpanded] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasTimers = runningTimers.length > 0;
  useEffect(() => {
    if (!hasTimers) return;
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => clearInterval(id);
  }, [hasTimers]);

  const primary = runningTimers[0] ?? null;
  if (!primary) return null;

  const extraCount = Math.max(0, runningTimers.length - 1);
  const isDrawerOpen = expanded && extraCount > 0;
  const resolvedBottom = bottomOffset ?? insets.bottom + 84;

  const handleComplete = (task: T) => {
    if (hapticsEnabled) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
    onComplete(task);
  };

  return (
    <View
      style={[styles.wrapper, { bottom: resolvedBottom }]}
      pointerEvents="box-none"
      testID="sticky-active-timer-bar"
    >
      {isDrawerOpen && (
        <View
          style={[
            styles.drawer,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
        >
          {runningTimers.slice(1).map((task) => (
            <View key={task.id} style={styles.drawerRow}>
              <TouchableOpacity
                style={styles.drawerTitleBtn}
                onPress={() => {
                  setExpanded(false);
                  onOpenTask(task);
                }}
                accessibilityRole="button"
              >
                <Text
                  style={[styles.drawerTitle, { color: theme.textPrimary }]}
                  numberOfLines={1}
                >
                  {task.text}
                </Text>
              </TouchableOpacity>
              <Text style={[styles.elapsedText, { color: theme.accent }]}>
                {formatMobileStickyElapsed(task.startedAt, nowMs)}
              </Text>
              <TouchableOpacity
                style={[styles.smallActionBtn, { borderColor: theme.cardBorder }]}
                onPress={() => onStop(task)}
                accessibilityRole="button"
                accessibilityLabel={`Stop ${task.text}`}
              >
                <Square size={12} color={theme.textSecondary} />
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.smallActionBtn,
                  { borderColor: theme.success, backgroundColor: `${theme.success}22` },
                ]}
                onPress={() => handleComplete(task)}
                accessibilityRole="button"
                accessibilityLabel={`Complete ${task.text}`}
              >
                <Check size={12} color={theme.success} />
              </TouchableOpacity>
            </View>
          ))}
        </View>
      )}

      <View
        style={[
          styles.bar,
          { backgroundColor: theme.cardBg, borderColor: theme.accent },
        ]}
      >
        <TouchableOpacity
          style={styles.taskButton}
          onPress={() => onOpenTask(primary)}
          accessibilityRole="button"
          accessibilityLabel={`Open active timer task ${primary.text}`}
        >
          <View style={[styles.pulseDot, { backgroundColor: theme.success }]} />
          <Text style={[styles.elapsedText, { color: theme.accent }]}>
            {formatMobileStickyElapsed(primary.startedAt, nowMs)}
          </Text>
          <Text
            style={[styles.taskTitle, { color: theme.textPrimary }]}
            numberOfLines={1}
          >
            {primary.text}
          </Text>
        </TouchableOpacity>

        <View style={styles.actions}>
          {extraCount > 0 && (
            <TouchableOpacity
              style={[styles.morePill, { borderColor: theme.cardBorder }]}
              onPress={() => setExpanded((v) => !v)}
              accessibilityRole="button"
              accessibilityLabel={`Show ${extraCount} more active timers`}
            >
              <Text style={[styles.morePillText, { color: theme.textSecondary }]}>
                +{extraCount} more
              </Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[styles.actionBtn, { borderColor: theme.cardBorder }]}
            onPress={() => onStop(primary)}
            accessibilityRole="button"
            accessibilityLabel="Stop timer"
          >
            <Text style={[styles.actionText, { color: theme.textSecondary }]}>
              Stop
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.actionBtn,
              { borderColor: theme.success, backgroundColor: `${theme.success}22` },
            ]}
            onPress={() => handleComplete(primary)}
            accessibilityRole="button"
            accessibilityLabel="Complete task"
          >
            <Text style={[styles.actionText, { color: theme.success }]}>
              Complete
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: "absolute",
    left: spacing.md,
    right: spacing.md,
    zIndex: 30,
    gap: 6,
  },
  drawer: {
    borderRadius: 14,
    borderWidth: 1,
    padding: spacing.xs,
    gap: 6,
  },
  drawerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  drawerTitleBtn: {
    flex: 1,
  },
  drawerTitle: {
    fontSize: 12,
    fontWeight: "600",
  },
  smallActionBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  taskButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  pulseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  elapsedText: {
    fontSize: 12,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  taskTitle: {
    flex: 1,
    fontSize: 13,
    fontWeight: "600",
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  morePill: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  morePillText: {
    fontSize: 11,
    fontWeight: "600",
  },
  actionBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: 1,
  },
  actionText: {
    fontSize: 11,
    fontWeight: "700",
  },
});
