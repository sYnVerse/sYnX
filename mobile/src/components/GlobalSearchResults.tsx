import React from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { FolderKanban } from "lucide-react-native";
import { useTheme } from "../context/ThemeContext";
import {
  splitHighlightSegments,
  type GlobalSearchList,
  type GlobalSearchResults as GlobalSearchResultsData,
  type GlobalSearchTodo,
  type TextMatchRange,
} from "../shared";
import { MIN_TOUCH_TARGET, spacing, typography } from "../theme/theme";

export interface GlobalSearchResultsProps {
  query: string;
  results: GlobalSearchResultsData;
  isLoading?: boolean;
  onSelectList: (list: GlobalSearchList) => void;
  onSelectTask: (todo: GlobalSearchTodo) => void;
}

function HighlightedText({
  text,
  ranges,
  baseColor,
  highlightBg,
  highlightColor,
  completed = false,
}: {
  text: string;
  ranges: ReadonlyArray<TextMatchRange>;
  baseColor: string;
  highlightBg: string;
  highlightColor: string;
  completed?: boolean;
}) {
  const segments = splitHighlightSegments(text, ranges);
  return (
    <Text
      style={[
        styles.rowText,
        { color: baseColor },
        completed && styles.completedText,
      ]}
      numberOfLines={2}
      maxFontSizeMultiplier={1.3}
    >
      {segments.map((seg, idx) =>
        seg.matched ? (
          <Text
            key={idx}
            style={{
              backgroundColor: highlightBg,
              color: highlightColor,
              fontWeight: "700",
            }}
          >
            {seg.text}
          </Text>
        ) : (
          seg.text
        )
      )}
    </Text>
  );
}

export const GlobalSearchResults: React.FC<GlobalSearchResultsProps> = ({
  query,
  results,
  isLoading = false,
  onSelectList,
  onSelectTask,
}) => {
  const { theme } = useTheme();
  const trimmed = query.trim();
  const hasMatches =
    results.lists.length > 0 || results.taskGroups.length > 0;

  if (isLoading && !hasMatches) {
    return (
      <View style={styles.centerState} testID="global-search-loading">
        <ActivityIndicator size="small" color={theme.accent} />
        <Text style={[styles.emptyText, { color: theme.textMuted }]}>
          Searching tasks...
        </Text>
      </View>
    );
  }

  if (!hasMatches) {
    return (
      <View style={styles.centerState} testID="global-search-empty">
        <Text style={[styles.emptyText, { color: theme.textMuted }]}>
          No matching lists or tasks for &ldquo;{trimmed}&rdquo;.
        </Text>
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.scrollContent}
      keyboardShouldPersistTaps="handled"
      testID="global-search-results"
    >
      {results.lists.length > 0 ? (
        <View style={styles.section}>
          <Text style={[styles.sectionHeader, { color: theme.textMuted }]}>
            LISTS
          </Text>
          {results.lists.map((entry) => (
            <TouchableOpacity
              key={entry.list.id}
              testID={`mobile-global-search-list-${entry.list.id}`}
              style={[
                styles.rowCard,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
              onPress={() => onSelectList(entry.list)}
              accessibilityRole="button"
              accessibilityLabel={`Open list ${entry.list.name}`}
            >
              <FolderKanban size={16} color={theme.accent} />
              <View style={styles.rowBody}>
                <HighlightedText
                  text={entry.list.name}
                  ranges={entry.matchRanges}
                  baseColor={theme.textPrimary}
                  highlightBg={theme.accentLight}
                  highlightColor={theme.accent}
                />
              </View>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}

      {results.taskGroups.map((group) => (
        <View key={group.listId} style={styles.section}>
          <View style={styles.groupHeaderRow}>
            <Text
              style={[styles.sectionHeader, { color: theme.textMuted }]}
              numberOfLines={1}
            >
              {group.listName}
            </Text>
            <View
              style={[
                styles.listBadge,
                { backgroundColor: theme.accentLight, borderColor: theme.accent },
              ]}
            >
              <Text style={[styles.listBadgeText, { color: theme.accent }]}>
                {group.tasks.length}
              </Text>
            </View>
          </View>

          {group.tasks.map((taskMatch) => (
            <TouchableOpacity
              key={taskMatch.item.id}
              testID={`mobile-global-search-task-${taskMatch.item.id}`}
              style={[
                styles.rowCard,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
              onPress={() => onSelectTask(taskMatch.item)}
              accessibilityRole="button"
              accessibilityLabel={`Open task ${taskMatch.item.text} in ${group.listName}`}
            >
              <View style={styles.rowBody}>
                <HighlightedText
                  text={
                    taskMatch.isSubtask
                      ? `↳ ${taskMatch.item.text}`
                      : taskMatch.item.text
                  }
                  ranges={
                    taskMatch.isSubtask
                      ? taskMatch.matchRanges.map((r) => ({
                          start: r.start + 2,
                          end: r.end + 2,
                        }))
                      : taskMatch.matchRanges
                  }
                  baseColor={
                    taskMatch.item.completed
                      ? theme.textMuted
                      : theme.textPrimary
                  }
                  highlightBg={theme.accentLight}
                  highlightColor={theme.accent}
                  completed={taskMatch.item.completed}
                />
              </View>
            </TouchableOpacity>
          ))}
        </View>
      ))}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.xxl,
    gap: spacing.md,
  },
  section: {
    gap: 8,
  },
  groupHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  sectionHeader: {
    fontSize: typography.xs,
    fontWeight: "700",
    letterSpacing: 0.6,
    textTransform: "uppercase",
    flex: 1,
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
  rowCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: spacing.sm,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET,
  },
  rowBody: {
    flex: 1,
    minWidth: 0,
  },
  rowText: {
    fontSize: typography.sm,
    fontWeight: "500",
  },
  completedText: {
    textDecorationLine: "line-through",
  },
  centerState: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xl,
    alignItems: "center",
    gap: 8,
  },
  emptyText: {
    fontSize: typography.sm,
    textAlign: "center",
  },
});
