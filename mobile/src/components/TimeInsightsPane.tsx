import React, { useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import Svg, { G, Rect, Text as SvgText } from "react-native-svg";
import { ArrowLeft, Download } from "lucide-react-native";
import { useTheme } from "../context/ThemeContext";
import { useResponsiveLayout } from "../hooks/useResponsiveLayout";
import { useTimeStats } from "../hooks/useTimeStats";
import { exportCompletionsCsv } from "../utils/exportCompletions";
import { showAppAlert } from "../utils/appAlert";
import {
  formatDurationCompact,
  formatShortDate,
  type TimeStatsRangeKey,
} from "../shared";
import { MIN_TOUCH_TARGET, spacing, typography } from "../theme/theme";

export interface TimeInsightsPaneProps {
  onBack?: () => void;
  onSelectList?: (listId: string) => void;
}

const RANGE_OPTIONS: readonly { key: TimeStatsRangeKey; label: string }[] = [
  { key: "7d", label: "7D" },
  { key: "30d", label: "30D" },
  { key: "90d", label: "90D" },
  { key: "all", label: "All" },
];

export const TimeInsightsPane: React.FC<TimeInsightsPaneProps> = ({
  onBack,
  onSelectList,
}) => {
  const { theme } = useTheme();
  const { isTwoPane, isWideTablet, width } = useResponsiveLayout();
  const isWideGrid = isWideTablet || (!isTwoPane && width >= 600);

  const [range, setRange] = useState<TimeStatsRangeKey>("7d");
  const [selectedListId, setSelectedListId] = useState<string | null>(null);
  const [selectedBarIndex, setSelectedBarIndex] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);

  const { data: stats, isLoading, error } = useTimeStats({
    range,
    listId: selectedListId,
  });

  const handleExportCsv = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const result = await exportCompletionsCsv();
      if (result.status === "copied") {
        showAppAlert("Exported", `Copied ${result.filename} to clipboard.`);
      } else if (result.status === "empty" || result.status === "error") {
        showAppAlert("Export", result.message);
      }
    } finally {
      setExporting(false);
    }
  };

  const handleRangeChange = (nextRange: TimeStatsRangeKey) => {
    setRange(nextRange);
    setSelectedBarIndex(null);
  };

  const renderContent = () => {
    if (isLoading && !stats) {
      return (
        <View style={styles.centerState}>
          <ActivityIndicator size="large" color={theme.accent} />
          <Text style={[styles.mutedText, { color: theme.textSecondary }]}>
            Loading time insights...
          </Text>
        </View>
      );
    }

    if (error) {
      return (
        <View
          style={[
            styles.card,
            { backgroundColor: theme.cardBg, borderColor: theme.danger },
          ]}
        >
          <View style={styles.cardHeaderRow}>
            <Text style={[styles.cardTitle, { color: theme.danger }]}>
              Could not load time insights
            </Text>
            {selectedListId && (
              <TouchableOpacity
                onPress={() => setSelectedListId(null)}
                accessibilityRole="button"
              >
                <Text style={[styles.clearFilter, { color: theme.accent }]}>
                  Clear filter
                </Text>
              </TouchableOpacity>
            )}
          </View>
          <Text style={[styles.mutedText, { color: theme.textSecondary }]}>
            {error instanceof Error ? error.message : "Please try again."}
          </Text>
        </View>
      );
    }

    if (!stats) return null;

    const { summary, dailySeries, byList, estimateAccuracy, topTasks } = stats;
    const hasAnyCompletions = summary.timedCount > 0 || summary.untimedCount > 0;
    const dailyAvgSeconds =
      dailySeries.length > 0 ? Math.round(summary.totalSeconds / dailySeries.length) : 0;

    let periodDeltaLabel: string | null = null;
    let periodDeltaPositive = true;
    if (
      summary.previousPeriodTotalSeconds != null &&
      summary.previousPeriodTotalSeconds > 0
    ) {
      const pct = Math.round(
        ((summary.totalSeconds - summary.previousPeriodTotalSeconds) /
          summary.previousPeriodTotalSeconds) *
          100
      );
      periodDeltaPositive = pct >= 0;
      periodDeltaLabel = `${pct >= 0 ? "+" : ""}${pct}% vs prior`;
    }

    const maxDailySeconds = dailySeries.reduce(
      (max, pt) => (pt.totalSeconds > max ? pt.totalSeconds : max),
      0
    );
    const inspectedPoint =
      selectedBarIndex != null && dailySeries[selectedBarIndex]
        ? dailySeries[selectedBarIndex]
        : null;
    const chartWidth = Math.max(280, dailySeries.length * 22);

    return (
      <View style={styles.sections}>
        {/* KPI Summary Strip */}
        <View style={styles.kpiGrid}>
          <View
            style={[
              styles.kpiCard,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <Text style={[styles.kpiLabel, { color: theme.textSecondary }]}>
              TOTAL FOCUS
            </Text>
            <Text style={[styles.kpiValue, { color: theme.textPrimary }]}>
              {formatDurationCompact(summary.totalSeconds)}
            </Text>
            <Text
              style={[
                styles.kpiSub,
                {
                  color: periodDeltaLabel
                    ? periodDeltaPositive
                      ? theme.success
                      : "#F59E0B"
                    : theme.textSecondary,
                },
              ]}
            >
              {periodDeltaLabel ?? (selectedListId ? "Filtered list" : "All lists")}
            </Text>
          </View>

          <View
            style={[
              styles.kpiCard,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <Text style={[styles.kpiLabel, { color: theme.textSecondary }]}>
              TIMED SESSIONS
            </Text>
            <Text style={[styles.kpiValue, { color: theme.textPrimary }]}>
              {summary.timedCount}
            </Text>
            <Text style={[styles.kpiSub, { color: theme.textSecondary }]}>
              {summary.untimedCount > 0
                ? `+${summary.untimedCount} untimed`
                : `Avg ${formatDurationCompact(summary.avgSessionSeconds)}`}
            </Text>
          </View>

          <View
            style={[
              styles.kpiCard,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <Text style={[styles.kpiLabel, { color: theme.textSecondary }]}>
              DAILY AVG
            </Text>
            <Text style={[styles.kpiValue, { color: theme.textPrimary }]}>
              {formatDurationCompact(dailyAvgSeconds)}
            </Text>
            <Text style={[styles.kpiSub, { color: theme.textSecondary }]}>
              {summary.activeDays} active {summary.activeDays === 1 ? "day" : "days"}
            </Text>
          </View>

          <View
            style={[
              styles.kpiCard,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <Text style={[styles.kpiLabel, { color: theme.textSecondary }]}>
              ACTIVE STREAK
            </Text>
            <Text style={[styles.kpiValue, { color: theme.textPrimary }]}>
              {summary.currentStreakDays}d
            </Text>
            <Text style={[styles.kpiSub, { color: theme.textSecondary }]}>
              Longest: {formatDurationCompact(summary.longestSessionSeconds)}
            </Text>
          </View>
        </View>

        {!hasAnyCompletions ? (
          <View
            style={[
              styles.card,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>
              No completed tasks in this range
            </Text>
            <Text style={[styles.mutedText, { color: theme.textSecondary }]}>
              Start a task timer before completing tasks to build your focus history.
            </Text>
          </View>
        ) : summary.timedCount === 0 ? (
          <View
            style={[
              styles.card,
              { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
            ]}
          >
            <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>
              {summary.untimedCount} untimed{" "}
              {summary.untimedCount === 1 ? "completion" : "completions"}
            </Text>
            <Text style={[styles.mutedText, { color: theme.textSecondary }]}>
              Tap Start on a task to track focus time and unlock charts and estimate coaching.
            </Text>
          </View>
        ) : (
          <>
            {/* Daily Bar Chart */}
            <View
              style={[
                styles.card,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
            >
              <View style={styles.cardHeaderRow}>
                <Text style={[styles.cardSectionTitle, { color: theme.textSecondary }]}>
                  DAILY FOCUS
                </Text>
                <Text style={[styles.inspectText, { color: theme.textPrimary }]}>
                  {inspectedPoint
                    ? `${inspectedPoint.date}: ${formatDurationCompact(
                        inspectedPoint.totalSeconds
                      )} (${inspectedPoint.timedCount} timed)`
                    : "Tap a bar for details"}
                </Text>
              </View>

              {dailySeries.length > 0 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <Svg width={chartWidth} height={116}>
                    {dailySeries.map((pt, idx) => {
                      const slot = chartWidth / dailySeries.length;
                      const barW = Math.max(8, Math.min(20, slot * 0.65));
                      const x = idx * slot + (slot - barW) / 2;
                      const maxH = 80;
                      const barH =
                        maxDailySeconds > 0 && pt.totalSeconds > 0
                          ? Math.max(4, (pt.totalSeconds / maxDailySeconds) * maxH)
                          : 3;
                      const y = 90 - barH;
                      const isSelected = selectedBarIndex === idx;
                      const showLabel =
                        dailySeries.length <= 10 ||
                        idx === 0 ||
                        idx === dailySeries.length - 1 ||
                        idx % Math.ceil(dailySeries.length / 6) === 0;

                      return (
                        <G
                          key={pt.date}
                          onPress={() =>
                            setSelectedBarIndex(isSelected ? null : idx)
                          }
                        >
                          <Rect
                            x={idx * slot}
                            y={0}
                            width={slot}
                            height={96}
                            fill="transparent"
                          />
                          <Rect
                            x={x}
                            y={y}
                            width={barW}
                            height={barH}
                            rx={3}
                            fill={
                              pt.totalSeconds === 0
                                ? theme.cardBorder
                                : theme.accent
                            }
                            opacity={
                              pt.totalSeconds === 0
                                ? 0.5
                                : isSelected
                                  ? 1
                                  : 0.78
                            }
                          />
                          {showLabel && (
                            <SvgText
                              x={x + barW / 2}
                              y={108}
                              fontSize="9"
                              fill={theme.textSecondary}
                              textAnchor="middle"
                            >
                              {formatShortDate(pt.date)}
                            </SvgText>
                          )}
                        </G>
                      );
                    })}
                  </Svg>
                </ScrollView>
              )}
            </View>

            {/* Two-column grid on wide screens */}
            <View style={isWideGrid ? styles.twoColRow : styles.sections}>
              {/* Time by List */}
              <View
                style={[
                  styles.card,
                  isWideGrid && styles.twoColCard,
                  { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                ]}
              >
                <View style={styles.cardHeaderRow}>
                  <Text
                    style={[styles.cardSectionTitle, { color: theme.textSecondary }]}
                  >
                    TIME BY LIST
                  </Text>
                  {selectedListId && (
                    <TouchableOpacity
                      onPress={() => setSelectedListId(null)}
                      accessibilityRole="button"
                    >
                      <Text style={[styles.clearFilter, { color: theme.accent }]}>
                        Clear filter
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>

                {byList.length === 0 ? (
                  <Text style={[styles.mutedText, { color: theme.textSecondary }]}>
                    No list breakdown available.
                  </Text>
                ) : (
                  <View style={styles.listBars}>
                    {byList.map((item) => {
                      const isDeleted = Boolean(item.listDeleted);
                      const isFiltered = !isDeleted && selectedListId === item.listId;
                      return (
                        <TouchableOpacity
                          key={item.listId}
                          disabled={isDeleted}
                          onPress={() => {
                            if (!isDeleted) {
                              setSelectedListId(isFiltered ? null : item.listId);
                            }
                          }}
                          style={[
                            styles.listBarItem,
                            isDeleted && { opacity: 0.7 },
                            isFiltered && {
                              borderColor: theme.accent,
                              borderWidth: 1,
                              borderRadius: 10,
                              padding: 6,
                            },
                          ]}
                          accessibilityRole="button"
                        >
                          <View style={styles.listBarLabelRow}>
                            <Text
                              style={[styles.listBarName, { color: theme.textPrimary }]}
                              numberOfLines={1}
                            >
                              {item.listName}
                            </Text>
                            <Text
                              style={[
                                styles.listBarValue,
                                { color: theme.textSecondary },
                              ]}
                            >
                              {formatDurationCompact(item.totalSeconds)} (
                              {item.sharePercent}%)
                            </Text>
                          </View>
                          <View
                            style={[
                              styles.progressTrack,
                              { backgroundColor: theme.cardBorder },
                            ]}
                          >
                            <View
                              style={[
                                styles.progressFill,
                                {
                                  backgroundColor: theme.accent,
                                  width: `${Math.min(100, Math.max(4, item.sharePercent))}%`,
                                },
                              ]}
                            />
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}
              </View>

              {/* Estimate Accuracy */}
              <View
                style={[
                  styles.card,
                  isWideGrid && styles.twoColCard,
                  { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                ]}
              >
                <Text
                  style={[styles.cardSectionTitle, { color: theme.textSecondary }]}
                >
                  ESTIMATE ACCURACY (±15%)
                </Text>
                {estimateAccuracy.comparedCount === 0 ? (
                  <Text style={[styles.mutedText, { color: theme.textSecondary }]}>
                    Add duration estimates to tasks to track predicted vs. actual time.
                  </Text>
                ) : (
                  <View style={styles.accuracyWrap}>
                    <View style={styles.accuracyRow}>
                      <View
                        style={[
                          styles.accuracyPill,
                          { borderColor: theme.success },
                        ]}
                      >
                        <Text
                          style={[styles.accuracyCount, { color: theme.success }]}
                        >
                          {estimateAccuracy.onTargetCount}
                        </Text>
                        <Text
                          style={[
                            styles.accuracyLabel,
                            { color: theme.textSecondary },
                          ]}
                        >
                          On Target
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.accuracyPill,
                          { borderColor: theme.accent },
                        ]}
                      >
                        <Text
                          style={[styles.accuracyCount, { color: theme.accent }]}
                        >
                          {estimateAccuracy.underCount}
                        </Text>
                        <Text
                          style={[
                            styles.accuracyLabel,
                            { color: theme.textSecondary },
                          ]}
                        >
                          Under
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.accuracyPill,
                          { borderColor: "#F59E0B" },
                        ]}
                      >
                        <Text
                          style={[styles.accuracyCount, { color: "#F59E0B" }]}
                        >
                          {estimateAccuracy.overCount}
                        </Text>
                        <Text
                          style={[
                            styles.accuracyLabel,
                            { color: theme.textSecondary },
                          ]}
                        >
                          Over
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.mutedText, { color: theme.textSecondary }]}>
                      {estimateAccuracy.comparedCount} estimated{" "}
                      {estimateAccuracy.comparedCount === 1 ? "session" : "sessions"}
                      {estimateAccuracy.avgDeltaPercent != null
                        ? ` • Avg variance: ${
                            estimateAccuracy.avgDeltaPercent >= 0 ? "+" : ""
                          }${estimateAccuracy.avgDeltaPercent}%`
                        : ""}
                    </Text>
                  </View>
                )}
              </View>
            </View>

            {/* Top 5 Tasks */}
            {topTasks.length > 0 && (
              <View
                style={[
                  styles.card,
                  { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                ]}
              >
                <Text
                  style={[styles.cardSectionTitle, { color: theme.textSecondary }]}
                >
                  TOP TASKS BY FOCUS TIME
                </Text>
                <View style={styles.topTasksList}>
                  {topTasks.map((task) => (
                    <TouchableOpacity
                      key={`${task.listId}:${task.todoId}`}
                      onPress={() => onSelectList?.(task.listId)}
                      disabled={!onSelectList || Boolean(task.listDeleted)}
                      style={[
                        styles.topTaskRow,
                        { borderBottomColor: theme.cardBorder },
                        task.listDeleted && { opacity: 0.75 },
                      ]}
                      accessibilityRole="button"
                    >
                      <View style={styles.topTaskInfo}>
                        <Text
                          style={[styles.topTaskText, { color: theme.textPrimary }]}
                          numberOfLines={1}
                        >
                          {task.taskText}
                        </Text>
                        <Text
                          style={[
                            styles.topTaskMeta,
                            { color: theme.textSecondary },
                          ]}
                          numberOfLines={1}
                        >
                          {task.listName} • {task.timedCount}{" "}
                          {task.timedCount === 1 ? "session" : "sessions"}
                        </Text>
                      </View>
                      <Text style={[styles.topTaskDuration, { color: theme.accent }]}>
                        {formatDurationCompact(task.totalSeconds)}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            )}
          </>
        )}
      </View>
    );
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: theme.bg }]}
      contentContainerStyle={styles.contentContainer}
    >
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          {onBack && (
            <TouchableOpacity
              onPress={onBack}
              style={[
                styles.iconBtn,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Back to lists"
            >
              <ArrowLeft size={18} color={theme.textPrimary} />
            </TouchableOpacity>
          )}
          <View>
            <Text style={[styles.title, { color: theme.textPrimary }]}>
              Time Insights
            </Text>
            <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
              Focus duration & estimate accuracy
            </Text>
          </View>
        </View>

        <TouchableOpacity
          onPress={() => void handleExportCsv()}
          disabled={exporting}
          style={[
            styles.exportBtn,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
          accessibilityRole="button"
          accessibilityLabel="Export completions CSV"
        >
          <Download size={14} color={theme.accent} />
          <Text style={[styles.exportBtnText, { color: theme.textPrimary }]}>
            {exporting ? "..." : "CSV"}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Range Pills */}
      <View style={styles.rangeRow}>
        {RANGE_OPTIONS.map((opt) => {
          const active = range === opt.key;
          return (
            <TouchableOpacity
              key={opt.key}
              onPress={() => handleRangeChange(opt.key)}
              style={[
                styles.rangePill,
                {
                  backgroundColor: active ? theme.accent : theme.cardBg,
                  borderColor: active ? theme.accent : theme.cardBorder,
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Range ${opt.label}`}
            >
              <Text
                style={[
                  styles.rangePillText,
                  { color: active ? "#FFFFFF" : theme.textSecondary },
                ]}
              >
                {opt.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {renderContent()}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  contentContainer: {
    padding: spacing.md,
    paddingBottom: 120,
    gap: spacing.md,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    flex: 1,
  },
  iconBtn: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    fontSize: typography.xl,
    fontWeight: "700",
  },
  subtitle: {
    fontSize: typography.xs,
  },
  exportBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
  },
  exportBtnText: {
    fontSize: 12,
    fontWeight: "600",
  },
  rangeRow: {
    flexDirection: "row",
    gap: spacing.xs,
  },
  rangePill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  rangePillText: {
    fontSize: 12,
    fontWeight: "700",
  },
  sections: {
    gap: spacing.md,
  },
  twoColRow: {
    flexDirection: "row",
    gap: spacing.md,
    alignItems: "flex-start",
  },
  twoColCard: {
    flex: 1,
  },
  centerState: {
    paddingVertical: spacing.xl,
    alignItems: "center",
    gap: spacing.sm,
  },
  kpiGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  kpiCard: {
    flexGrow: 1,
    flexBasis: "45%",
    borderRadius: 14,
    borderWidth: 1,
    padding: spacing.sm,
    gap: 2,
  },
  kpiLabel: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  kpiValue: {
    fontSize: 20,
    fontWeight: "700",
  },
  kpiSub: {
    fontSize: 11,
  },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
  },
  cardHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: "700",
  },
  cardSectionTitle: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  inspectText: {
    fontSize: 11,
    fontWeight: "600",
  },
  clearFilter: {
    fontSize: 12,
    fontWeight: "600",
  },
  mutedText: {
    fontSize: 13,
    lineHeight: 18,
  },
  listBars: {
    gap: spacing.sm,
  },
  listBarItem: {
    gap: 4,
  },
  listBarLabelRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: spacing.sm,
  },
  listBarName: {
    fontSize: 13,
    fontWeight: "600",
    flex: 1,
  },
  listBarValue: {
    fontSize: 12,
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: 3,
  },
  accuracyWrap: {
    gap: spacing.sm,
  },
  accuracyRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  accuracyPill: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 8,
    alignItems: "center",
  },
  accuracyCount: {
    fontSize: 17,
    fontWeight: "700",
  },
  accuracyLabel: {
    fontSize: 10,
    fontWeight: "600",
  },
  topTasksList: {
    gap: 2,
  },
  topTaskRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: spacing.sm,
  },
  topTaskInfo: {
    flex: 1,
    gap: 2,
  },
  topTaskText: {
    fontSize: 13,
    fontWeight: "600",
  },
  topTaskMeta: {
    fontSize: 11,
  },
  topTaskDuration: {
    fontSize: 13,
    fontWeight: "700",
  },
});
