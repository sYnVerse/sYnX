import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Check, FolderKanban, Plus, Search, X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { TodoList } from '../shared';
import { useTheme } from '../context/ThemeContext';
import { formatListRowMeta, formatListRowTitleAndEmoji } from '../utils/format';
import { getSheetBottomPadding, MIN_TOUCH_TARGET, spacing, typography } from '../theme/theme';
import { MobileModal } from './MobileModal';

export interface ListPickerSheetProps {
  visible: boolean;
  onClose: () => void;
  lists: TodoList[];
  activeListId: string;
  onSelectList: (listId: string) => void;
  onOpenListsManager?: () => void;
  onCreateList?: () => void;
}

export function filterPickerLists(
  lists: readonly TodoList[],
  query: string,
): { owned: TodoList[]; shared: TodoList[] } {
  const needle = query.trim().toLowerCase();
  const visible = lists.filter((item) => {
    if (item.isArchived || item.archivedAt) return false;
    if (!needle) return true;
    return item.name.toLowerCase().includes(needle);
  });
  return {
    owned: visible.filter((item) => item.isOwner !== false),
    shared: visible.filter((item) => item.isOwner === false),
  };
}

interface PickerListRowProps {
  item: TodoList;
  isActive: boolean;
  onSelect: (id: string) => void;
}

const PickerListRow: React.FC<PickerListRowProps> = ({ item, isActive, onSelect }) => {
  const { theme } = useTheme();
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
      testID={`list-picker-item-${item.id}`}
      style={[
        styles.listRow,
        {
          backgroundColor: isActive ? theme.cardActiveBg : theme.inputBg,
          borderColor: isActive ? theme.accent : theme.inputBorder,
        },
      ]}
      onPress={() => onSelect(item.id)}
      accessibilityRole="button"
      accessibilityState={{ selected: isActive }}
      accessibilityLabel={`${title}${isActive ? ', active list' : ''}. ${metaText}`}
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
      {isActive ? <Check size={16} color={theme.accent} strokeWidth={2.5} /> : null}
    </TouchableOpacity>
  );
};

interface PickerGroupProps {
  label: string;
  items: TodoList[];
  activeListId: string;
  onSelect: (id: string) => void;
}

const PickerGroup: React.FC<PickerGroupProps> = ({ label, items, activeListId, onSelect }) => {
  const { theme } = useTheme();
  if (items.length === 0) return null;
  return (
    <View style={styles.group}>
      <Text style={[styles.groupLabel, { color: theme.textMuted }]}>{label}</Text>
      {items.map((item) => (
        <PickerListRow
          key={item.id}
          item={item}
          isActive={item.id === activeListId}
          onSelect={onSelect}
        />
      ))}
    </View>
  );
};

interface PickerSearchBoxProps {
  value: string;
  onChange: (value: string) => void;
}

const PickerSearchBox: React.FC<PickerSearchBoxProps> = ({ value, onChange }) => {
  const { theme } = useTheme();
  return (
    <View
      style={[styles.searchBox, { backgroundColor: theme.inputBg, borderColor: theme.inputBorder }]}
    >
      <Search size={16} color={theme.inputPlaceholder} />
      <TextInput
        testID="list-picker-search"
        style={[styles.searchInput, { color: theme.textPrimary }]}
        placeholder="Filter lists..."
        placeholderTextColor={theme.inputPlaceholder}
        value={value}
        onChangeText={onChange}
        accessibilityLabel="Filter lists"
      />
      {value.length > 0 ? (
        <TouchableOpacity
          onPress={() => onChange('')}
          accessibilityRole="button"
          accessibilityLabel="Clear list filter"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <X size={15} color={theme.textMuted} />
        </TouchableOpacity>
      ) : null}
    </View>
  );
};

interface PickerFooterProps {
  onCreateList?: () => void;
  onOpenListsManager?: () => void;
  onAction: (action?: () => void) => void;
}

const PickerFooter: React.FC<PickerFooterProps> = ({
  onCreateList,
  onOpenListsManager,
  onAction,
}) => {
  const { theme } = useTheme();
  if (!onCreateList && !onOpenListsManager) return null;
  return (
    <View
      style={[styles.footer, { borderTopColor: theme.cardBorder, backgroundColor: theme.cardBg }]}
    >
      {onCreateList ? (
        <TouchableOpacity
          testID="list-picker-new-list-btn"
          style={[styles.footerBtn, { backgroundColor: theme.accent }]}
          onPress={() => onAction(onCreateList)}
          accessibilityRole="button"
          accessibilityLabel="Create new list"
        >
          <Plus size={16} color="#FFFFFF" />
          <Text style={styles.footerPrimaryText}>New list</Text>
        </TouchableOpacity>
      ) : null}
      {onOpenListsManager ? (
        <TouchableOpacity
          testID="list-picker-manage-btn"
          style={[
            styles.footerBtn,
            { backgroundColor: theme.inputBg, borderColor: theme.inputBorder, borderWidth: 1 },
          ]}
          onPress={() => onAction(onOpenListsManager)}
          accessibilityRole="button"
          accessibilityLabel="All lists and smart views"
        >
          <FolderKanban size={15} color={theme.accent} />
          <Text style={[styles.footerSecondaryText, { color: theme.textPrimary }]}>
            All lists &amp; views
          </Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
};

interface PickerHeaderProps {
  onClose: () => void;
}

const PickerHeader: React.FC<PickerHeaderProps> = ({ onClose }) => {
  const { theme } = useTheme();
  return (
    <View style={styles.header}>
      <Text style={[styles.title, { color: theme.textPrimary }]}>Switch list</Text>
      <TouchableOpacity
        style={styles.closeBtn}
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="Close list picker"
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      >
        <X size={18} color={theme.textMuted} />
      </TouchableOpacity>
    </View>
  );
};

interface PickerListBodyProps {
  owned: TodoList[];
  shared: TodoList[];
  activeListId: string;
  onSelect: (id: string) => void;
}

const PickerListBody: React.FC<PickerListBodyProps> = ({
  owned,
  shared,
  activeListId,
  onSelect,
}) => {
  const { theme } = useTheme();
  const hasResults = owned.length > 0 || shared.length > 0;
  return (
    <ScrollView
      style={styles.listScroll}
      contentContainerStyle={styles.listContent}
      overScrollMode="never"
      nestedScrollEnabled
      keyboardShouldPersistTaps="handled"
    >
      {hasResults ? (
        <>
          <PickerGroup
            label="MY LISTS"
            items={owned}
            activeListId={activeListId}
            onSelect={onSelect}
          />
          <PickerGroup
            label="SHARED WITH ME"
            items={shared}
            activeListId={activeListId}
            onSelect={onSelect}
          />
        </>
      ) : (
        <Text style={[styles.emptyText, { color: theme.textMuted }]}>No matching lists found.</Text>
      )}
    </ScrollView>
  );
};

const ANDROID_DISMISS_DELAY_MS = 200;
const IOS_DISMISS_FALLBACK_MS = 600;

function useDeferredFooterAction(visible: boolean, onClose: () => void) {
  const pendingActionRef = useRef<(() => void) | null>(null);
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isClosingRef = useRef(false);

  const clearPendingTimer = useCallback(() => {
    if (pendingTimerRef.current !== null) {
      clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }
  }, []);

  const flushPendingAction = useCallback(() => {
    clearPendingTimer();
    const action = pendingActionRef.current;
    pendingActionRef.current = null;
    action?.();
  }, [clearPendingTimer]);

  useEffect(() => {
    if (visible) {
      isClosingRef.current = false;
      pendingActionRef.current = null;
      clearPendingTimer();
      return;
    }
    if (!pendingActionRef.current || pendingTimerRef.current !== null) return;
    const delayMs = Platform.OS === 'ios' ? IOS_DISMISS_FALLBACK_MS : ANDROID_DISMISS_DELAY_MS;
    pendingTimerRef.current = setTimeout(flushPendingAction, delayMs);
  }, [visible, clearPendingTimer, flushPendingAction]);

  useEffect(() => {
    return () => {
      clearPendingTimer();
      pendingActionRef.current = null;
    };
  }, [clearPendingTimer]);

  const beginClose = (action?: () => void): boolean => {
    if (isClosingRef.current || !visible) return false;
    isClosingRef.current = true;
    pendingActionRef.current = action ?? null;
    onClose();
    return true;
  };

  const handleModalDismiss = () => {
    if (Platform.OS === 'ios') flushPendingAction();
  };

  return { beginClose, handleModalDismiss };
}

export const ListPickerSheet: React.FC<ListPickerSheetProps> = ({
  visible,
  onClose,
  lists,
  activeListId,
  onSelectList,
  onOpenListsManager,
  onCreateList,
}) => {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const { beginClose, handleModalDismiss } = useDeferredFooterAction(visible, onClose);

  const { owned, shared } = useMemo(() => filterPickerLists(lists, query), [lists, query]);

  const handleClose = () => {
    if (beginClose()) setQuery('');
  };

  const handleSelect = (listId: string) => {
    if (!beginClose()) return;
    setQuery('');
    onSelectList(listId);
  };

  const handleFooterAction = (action?: () => void) => {
    if (beginClose(action)) setQuery('');
  };

  return (
    <MobileModal
      visible={visible}
      onRequestClose={handleClose}
      onDismiss={handleModalDismiss}
      dismissAccessibilityLabel="Dismiss list picker"
      contentStyle={[
        styles.sheet,
        {
          backgroundColor: theme.cardBg,
          borderColor: theme.cardBorder,
          paddingBottom: getSheetBottomPadding(insets.bottom),
        },
      ]}
    >
      <PickerHeader onClose={handleClose} />
      <PickerSearchBox value={query} onChange={setQuery} />
      <PickerListBody
        owned={owned}
        shared={shared}
        activeListId={activeListId}
        onSelect={handleSelect}
      />
      <PickerFooter
        onCreateList={onCreateList}
        onOpenListsManager={onOpenListsManager}
        onAction={handleFooterAction}
      />
    </MobileModal>
  );
};

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    maxHeight: '80%',
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  title: {
    fontSize: typography.lg,
    fontWeight: '700',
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
    paddingHorizontal: 12,
    minHeight: MIN_TOUCH_TARGET,
    marginBottom: 10,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: typography.sm,
    paddingVertical: 8,
  },
  listScroll: {
    maxHeight: 340,
    flexShrink: 1,
    overflow: 'hidden',
  },
  listContent: {
    paddingBottom: spacing.sm,
    gap: 8,
  },
  group: {
    gap: 6,
  },
  groupLabel: {
    fontSize: typography.xs,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginTop: 4,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET + 4,
  },
  emoji: {
    fontSize: 18,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  rowTitle: {
    fontSize: typography.md,
    fontWeight: '600',
  },
  rowMeta: {
    fontSize: typography.xs,
    marginTop: 1,
  },
  emptyText: {
    fontSize: typography.sm,
    textAlign: 'center',
    paddingVertical: 24,
  },
  footer: {
    flexShrink: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    borderTopWidth: 1,
    paddingTop: 12,
    marginTop: 8,
  },
  footerBtn: {
    flex: 1,
    minWidth: 130,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 12,
    paddingHorizontal: 12,
    minHeight: MIN_TOUCH_TARGET,
  },
  footerPrimaryText: {
    color: '#FFFFFF',
    fontSize: typography.xs,
    fontWeight: '700',
  },
  footerSecondaryText: {
    fontSize: typography.xs,
    fontWeight: '700',
  },
});
