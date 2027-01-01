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

function filterAndSplitLists(lists: TodoList[], query: string) {
  const needle = query.trim().toLowerCase();
  const active = lists.filter((item) => {
    if (item.isArchived || item.archivedAt) return false;
    return !needle || item.name.toLowerCase().includes(needle);
  });
  return {
    owned: active.filter((item) => item.isOwner !== false),
    shared: active.filter((item) => item.isOwner === false),
  };
}

interface PickerRowFrameProps {
  testID: string;
  selected: boolean;
  title: string;
  meta: string;
  accessibilityLabel: string;
  leading: React.ReactNode;
  onPress: () => void;
}

const PickerRowFrame: React.FC<PickerRowFrameProps> = ({
  testID,
  selected,
  title,
  meta,
  accessibilityLabel,
  leading,
  onPress,
}) => {
  const { theme } = useTheme();
  return (
    <TouchableOpacity
      testID={testID}
      style={[
        styles.row,
        {
          backgroundColor: selected ? theme.cardActiveBg : theme.inputBg,
          borderColor: selected ? theme.accent : theme.inputBorder,
        },
      ]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={accessibilityLabel}
    >
      {leading}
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
          {meta}
        </Text>
      </View>
      {selected ? <Check size={16} color={theme.accent} strokeWidth={2.5} /> : null}
    </TouchableOpacity>
  );
};

interface PickerHeaderProps {
  widgetName: SelectableWidgetName;
  onClose: () => void;
}

const PickerHeader: React.FC<PickerHeaderProps> = ({ widgetName, onClose }) => {
  const { theme } = useTheme();
  return (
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
        onPress={onClose}
        style={styles.closeBtn}
        accessibilityRole="button"
        accessibilityLabel="Close widget list picker"
      >
        <X size={20} color={theme.textMuted} />
      </TouchableOpacity>
    </View>
  );
};

interface PickerSearchBarProps {
  query: string;
  onChangeQuery: (value: string) => void;
}

const PickerSearchBar: React.FC<PickerSearchBarProps> = ({ query, onChangeQuery }) => {
  const { theme } = useTheme();
  return (
    <View
      style={[styles.searchBox, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]}
    >
      <Search size={16} color={theme.textMuted} />
      <TextInput
        style={[styles.searchInput, { color: theme.textPrimary }]}
        value={query}
        onChangeText={onChangeQuery}
        placeholder="Search lists..."
        placeholderTextColor={theme.textMuted}
        accessibilityLabel="Search lists for widget"
      />
      {query.length > 0 ? (
        <TouchableOpacity
          onPress={() => onChangeQuery('')}
          accessibilityRole="button"
          accessibilityLabel="Clear search"
        >
          <X size={16} color={theme.textMuted} />
        </TouchableOpacity>
      ) : null}
    </View>
  );
};

interface PickerListGroupProps {
  label: string;
  items: TodoList[];
  selection: WidgetSelectionConfig;
  onPickList: (listId: string) => void;
}

const PickerListGroup: React.FC<PickerListGroupProps> = ({
  label,
  items,
  selection,
  onPickList,
}) => {
  const { theme } = useTheme();
  if (items.length === 0) return null;
  return (
    <View style={styles.group}>
      <Text style={[styles.groupLabel, { color: theme.textMuted }]}>{label}</Text>
      {items.map((item) => {
        const selected = selection.selectedMode === 'list' && selection.selectedListId === item.id;
        const { emoji, title } = formatListRowTitleAndEmoji({
          name: item.name,
          category: item.category,
        });
        const meta = formatListRowMeta({
          openTaskCount: item.openTaskCount,
          category: item.category,
          shareMode: item.shareMode,
          isOwner: item.isOwner,
        });
        return (
          <PickerRowFrame
            key={item.id}
            testID={`widget-picker-list-${item.id}`}
            selected={selected}
            title={title}
            meta={meta}
            accessibilityLabel={`${title}${selected ? ', selected' : ''}. ${meta}`}
            leading={emoji ? <Text style={styles.emoji}>{emoji}</Text> : null}
            onPress={() => onPickList(item.id)}
          />
        );
      })}
    </View>
  );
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

  const { owned, shared } = useMemo(() => filterAndSplitLists(lists, query), [lists, query]);

  if (!visible) return null;

  const isAutoSelected = selection.selectedMode === 'auto';
  const isUpNextSelected = selection.selectedMode === 'up-next';
  const showUpNext = widgetName !== 'ListProgressWidget';

  const pick = (next: { mode: WidgetSelectionConfig['selectedMode']; listId?: string }) => {
    setQuery('');
    onSelect({
      selectedMode: next.mode,
      ...(next.listId ? { selectedListId: next.listId } : {}),
      selectedChangedAt: Date.now(),
    });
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
      <PickerHeader widgetName={widgetName} onClose={handleClose} />
      <PickerSearchBar query={query} onChangeQuery={setQuery} />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        overScrollMode="never"
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <PickerRowFrame
          testID="widget-picker-mode-auto"
          selected={isAutoSelected}
          title="Active List (Auto)"
          meta="Follows the list you open in sYnX"
          accessibilityLabel="Active List (Auto)"
          leading={<Sparkles size={18} color={theme.accent} />}
          onPress={() => pick({ mode: 'auto' })}
        />
        {showUpNext ? (
          <PickerRowFrame
            testID="widget-picker-mode-up-next"
            selected={isUpNextSelected}
            title="Up Next"
            meta="Upcoming reminders across your lists"
            accessibilityLabel="Up Next reminders"
            leading={<Clock size={18} color={theme.accent} />}
            onPress={() => pick({ mode: 'up-next' })}
          />
        ) : null}
        <PickerListGroup
          label="MY LISTS"
          items={owned}
          selection={selection}
          onPickList={(listId) => pick({ mode: 'list', listId })}
        />
        <PickerListGroup
          label="SHARED WITH ME"
          items={shared}
          selection={selection}
          onPickList={(listId) => pick({ mode: 'list', listId })}
        />
      </ScrollView>
    </MobileModal>
  );
};

const styles = StyleSheet.create({
  modalCard: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    maxHeight: '80%',
    overflow: 'hidden',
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
    flexShrink: 1,
    overflow: 'hidden',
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
