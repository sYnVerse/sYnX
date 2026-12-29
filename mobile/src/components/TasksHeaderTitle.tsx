import React from 'react';
import { StyleSheet, Text, TouchableOpacity, type StyleProp, type TextStyle } from 'react-native';
import { ChevronDown } from 'lucide-react-native';
import { useTheme } from '../context/ThemeContext';
import { MIN_TOUCH_TARGET } from '../theme/theme';

export interface TasksHeaderTitleProps {
  title: string;
  textStyle: StyleProp<TextStyle>;
  onPressPicker?: () => void;
}

/**
 * Renders the current list title in the Tasks header. On phones (when `onPressPicker`
 * is provided), tapping the title opens the list picker sheet so tasks stay full-width.
 * On tablets with a permanent sidebar, it renders as a static heading.
 */
export const TasksHeaderTitle: React.FC<TasksHeaderTitleProps> = ({
  title,
  textStyle,
  onPressPicker,
}) => {
  const { theme } = useTheme();

  if (!onPressPicker) {
    return (
      <Text
        style={[textStyle, { color: theme.textPrimary }]}
        numberOfLines={2}
        maxFontSizeMultiplier={1.4}
      >
        {title}
      </Text>
    );
  }

  return (
    <TouchableOpacity
      testID="tasks-list-picker-trigger"
      style={styles.trigger}
      onPress={onPressPicker}
      accessibilityRole="button"
      accessibilityLabel={`Switch list. Current list: ${title}`}
      accessibilityHint="Opens list picker"
      hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
    >
      <Text
        style={[textStyle, styles.triggerText, { color: theme.textPrimary }]}
        numberOfLines={1}
        ellipsizeMode="tail"
        maxFontSizeMultiplier={1.4}
      >
        {title}
      </Text>
      <ChevronDown size={18} color={theme.textSecondary} />
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: MIN_TOUCH_TARGET,
    maxWidth: '100%',
    alignSelf: 'flex-start',
  },
  triggerText: {
    flexShrink: 1,
  },
});
