import React from "react";
import { Text, TouchableOpacity, StyleSheet } from "react-native";
import { ChevronDown, ChevronRight } from "lucide-react-native";
import { useTheme } from "../context/ThemeContext";
import { typography, MIN_TOUCH_TARGET } from "../theme/theme";

export interface CompletedSectionHeaderProps {
  /** How many completed items the section holds. */
  count: number;
  expanded: boolean;
  onToggle: () => void;
  /** "tasks" for a list, "subtasks" for a task's subtask list. Used in the screen reader label. */
  itemLabel?: "tasks" | "subtasks";
  /** Disables toggling (e.g. while auto-expanded during active search). */
  disabled?: boolean;
}

/** Tap target that shows or hides the collapsible "Completed" section. */
export const CompletedSectionHeader: React.FC<CompletedSectionHeaderProps> = ({
  count,
  expanded,
  onToggle,
  itemLabel = "tasks",
  disabled = false,
}) => {
  const { theme } = useTheme();
  const Chevron = expanded ? ChevronDown : ChevronRight;

  return (
    <TouchableOpacity
      style={[styles.header, disabled && styles.headerDisabled]}
      onPress={disabled ? undefined : onToggle}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ expanded, disabled }}
      accessibilityLabel={`Completed ${itemLabel}, ${count}`}
      accessibilityHint={
        disabled
          ? undefined
          : expanded
            ? `Hides completed ${itemLabel}`
            : `Shows completed ${itemLabel}`
      }
      hitSlop={{ top: 4, bottom: 4, left: 8, right: 8 }}
    >
      {disabled ? null : <Chevron size={16} color={theme.textMuted} />}
      <Text style={[styles.title, { color: theme.textMuted }]} maxFontSizeMultiplier={1.3}>
        Completed ({count})
      </Text>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: MIN_TOUCH_TARGET,
    marginBottom: 4,
  },
  headerDisabled: {
    opacity: 0.72,
  },
  title: {
    fontSize: typography.sm,
    fontWeight: "700",
  },
});
