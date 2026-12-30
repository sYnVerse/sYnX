import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Check, Clock, Search, Sparkles, X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { TodoList } from '../shared';
import type { SelectableWidgetName } from '../shared/widget-snapshot';
import type { WidgetSelectionConfig } from '../services/widgetPreferences';
import { useTheme } from '../context/ThemeContext';
import { formatListRowMeta, formatListRowTitleAndEmoji } from '../utils/format';
import { getSheetBottomPadding, MIN_TOUCH_TARGET, spacing, typography } from '../theme/theme';
import { MobileModal } from './MobileModal';

export interface WidgetListPickerSheetProps {
  visible: boolean;
  widgetName: SelectableWidgetName;
  lists: TodoList[];
  selection: WidgetSelectionConfig;
  onSelect: (config: WidgetSelectionConfig) => void;
  onClose: () => void;
}

const WIDGET_LABELS: Record<SelectableWidgetName, string> = {
  CurrentListWidget: 'Task List 1 Widget',
  PinnedListWidget: 'Task List 2 Widget',
  ListProgressWidget: 'Progress Widget',
};

export const WidgetListPickerSheet: React.FC<WidgetListPickerSheetProps> = ({
  visible,
  widgetName,
  lists,
  selection,
  onSelect,
  onClose,
}) => {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');

  const { owned, shared } = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const active = lists.filter((item) => {
      if (item.isArchived || item.archivedAt) return false;
      if (!needle) return true;
      return item.name.toLowerCase().includes(needle);
    });
    return {
      owned: active.filter((item) => item.isOwner !== false),
      shared: active.filter((item) => item.isOwner === false),
    };
  }, [lists, query]);

  if (!visible) return null;

  const isAutoSelected = selection.selectedMode === 'auto';
  const isUpNextSelected = selection.selectedMode === 'up-next';
  const showUpNext = widgetName !== 'ListProgressWidget';

  const pick = (mode: WidgetSelectionConfig['selectedMode'], listId?: string) => {
    setQuery('');
    onSelect({
      selectedMode: mode,
      ...(listId ? { selectedListId: listId } : {}),
      selectedChangedAt: Date.now(),
    });
  };

  const renderListRow = (item: TodoList) => {
    const selected = selection.selectedMode === 'list' && selection.selectedListId === item.id;
    const { emoji, title } = formatListRowTitleAndEmoji({
      name: item.name,
      category: item.category,
    });
    const metaText = formatListRowMeta({
      openTaskCount: item.openTaskCount,
      category: item.category,
      shareMode: item.shareMode,
      isOwner: item.isOwner,
    });
    return (
      <TouchableOpacity
        key={item.id}
        testID={`widget-picker-list-${item.id}`}
        style={[
          styles.row,
          {
            backgroundColor: selected ? theme.cardActiveBg : theme.inputBg,
            borderColor: selected ? theme.accent : theme.inputBorder,
          },
        ]}
        onPress={() => pick('list', item.id)}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityLabel={`${title}${selected ? ', selected' : ''}. ${metaText}`}
      >
        {emoji ? <Text style={styles.emoji}>{emoji}</Text> : null}
        <View style={styles.rowText}>
          <Text
            style={[styles.rowTitle, { color: theme.textPrimary }]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {title}
          </Text>
          <Text
            style={[styles.rowMeta, { color: theme.textMuted }]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {metaText}
          </Text>
        </View>
        {selected ? <Check size={16} color={theme.accent} strokeWidth={2.5} /> : null}
      </TouchableOpacity>
    );
  };

  const handleClose = () => {
    setQuery('');
    onClose();
  };

  return (
    <MobileModal
      visible={visible}
      onRequestClose={handleClose}
      dismissAccessibilityLabel="Dismiss widget list picker"
      contentStyle={[
        styles.modalCard,
        {
          backgroundColor: theme.surface,
          borderColor: theme.cardBorder,
          paddingBottom: getSheetBottomPadding(insets.bottom, spacing.lg),
        },
      ]}
    >
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text
            style={[styles.title, { color: theme.textPrimary }]}
            numberOfLines={1}
            maxFontSizeMultiplier={1.3}
          >
            {WIDGET_LABELS[widgetName]}
          </Text>
          <Text style={[styles.subtitle, { color: theme.textMuted }]} numberOfLines={1}>
            Choose what this widget displays
          </Text>
        </View>
        <TouchableOpacity
          onPress={handleClose}
          style={styles.closeBtn}
          accessibilityRole="button"
          accessibilityLabel="Close widget list picker"
        >
          <X size={20} color={theme.textMuted} />
        </TouchableOpacity>
      </View>

      <View
        style={[
          styles.searchBox,
          { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
        ]}
      >
        <Search size={16} color={theme.textMuted} />
        <TextInput
          style={[styles.searchInput, { color: theme.textPrimary }]}
          value={query}
          onChangeText={setQuery}
          placeholder="Search lists..."
          placeholderTextColor={theme.textMuted}
          accessibilityLabel="Search lists for widget"
        />
        {query.length > 0 ? (
          <TouchableOpacity
            onPress={() => setQuery('')}
            accessibilityRole="button"
            accessibilityLabel="Clear search"
          >
            <X size={16} color={theme.textMuted} />
          </TouchableOpacity>
        ) : null}
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <TouchableOpacity
          testID="widget-picker-mode-auto"
          style={[
            styles.row,
            {
              backgroundColor: isAutoSelected ? theme.cardActiveBg : theme.inputBg,
              borderColor: isAutoSelected ? theme.accent : theme.inputBorder,
            },
          ]}
          onPress={() => pick('auto')}
          accessibilityRole="button"
          accessibilityState={{ selected: isAutoSelected }}
          accessibilityLabel="Active List (Auto)"
        >
          <Sparkles size={18} color={theme.accent} />
          <View style={styles.rowText}>
            <Text style={[styles.rowTitle, { color: theme.textPrimary }]} numberOfLines={1}>
              Active List (Auto)
            </Text>
            <Text style={[styles.rowMeta, { color: theme.textMuted }]} numberOfLines={1}>
              Follows the list you open in sYnX
            </Text>
          </View>
          {isAutoSelected ? <Check size={16} color={theme.accent} strokeWidth={2.5} /> : null}
        </TouchableOpacity>

        {showUpNext ? (
          <TouchableOpacity
            testID="widget-picker-mode-up-next"
            style={[
              styles.row,
              {
                backgroundColor: isUpNextSelected ? theme.cardActiveBg : theme.inputBg,
                borderColor: isUpNextSelected ? theme.accent : theme.inputBorder,
              },
            ]}
            onPress={() => pick('up-next')}
            accessibilityRole="button"
            accessibilityState={{ selected: isUpNextSelected }}
            accessibilityLabel="Up Next reminders"
          >
            <Clock size={18} color={theme.accent} />
            <View style={styles.rowText}>
              <Text style={[styles.rowTitle, { color: theme.textPrimary }]} numberOfLines={1}>
                Up Next
              </Text>
              <Text style={[styles.rowMeta, { color: theme.textMuted }]} numberOfLines={1}>
                Upcoming reminders across your lists
              </Text>
            </View>
            {isUpNextSelected ? <Check size={16} color={theme.accent} strokeWidth={2.5} /> : null}
          </TouchableOpacity>
        ) : null}

        {owned.length > 0 ? (
          <View style={styles.group}>
            <Text style={[styles.groupLabel, { color: theme.textMuted }]}>MY LISTS</Text>
            {owned.map(renderListRow)}
          </View>
        ) : null}

        {shared.length > 0 ? (
          <View style={styles.group}>
            <Text style={[styles.groupLabel, { color: theme.textMuted }]}>SHARED WITH ME</Text>
            {shared.map(renderListRow)}
          </View>
        ) : null}
      </ScrollView>
    </MobileModal>
  );
};

const styles = StyleSheet.create({
  modalCard: {
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    maxHeight: '80%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  headerText: {
    flex: 1,
    marginRight: spacing.sm,
  },
  title: {
    fontSize: typography.lg,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: typography.xs,
    marginTop: 2,
  },
  closeBtn: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: spacing.md,
    minHeight: 42,
    marginBottom: spacing.md,
  },
  searchInput: {
    flex: 1,
    fontSize: typography.sm,
    paddingVertical: 8,
  },
  scroll: {
    flexGrow: 0,
  },
  scrollContent: {
    gap: 8,
    paddingBottom: spacing.xs,
  },
  group: {
    marginTop: spacing.sm,
    gap: 8,
  },
  groupLabel: {
    fontSize: typography.xs - 1,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginBottom: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    minHeight: MIN_TOUCH_TARGET,
  },
  emoji: {
    fontSize: 18,
  },
  rowText: {
    flex: 1,
  },
  rowTitle: {
    fontSize: typography.md,
    fontWeight: '600',
  },
  rowMeta: {
    fontSize: typography.xs,
    marginTop: 1,
  },
});
