import React from 'react';
import { Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
  Archive,
  ArchiveRestore,
  ArrowUpDown,
  CheckSquare,
  History,
  Pencil,
  Search,
  Share2,
  Trash2,
} from 'lucide-react-native';
import { TodoList, formatListRowMeta } from '../shared';
import { useTheme } from '../context/ThemeContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { typography, spacing, MIN_TOUCH_TARGET, getSheetBottomPadding } from '../theme/theme';
import { MobileModal } from './MobileModal';

export interface ListOptionsModalProps {
  visible: boolean;
  list: TodoList | null;
  taskCount?: number;
  onClose: () => void;
  onSearchTasks?: () => void;
  onSelectTasks?: () => void;
  onReorderTasks?: () => void;
  onToggleArchive?: () => void;
  onShareAccess?: () => void;
  onEditDetails?: () => void;
  onViewActivity?: () => void;
  onDeleteList?: () => void;
}

interface OptionRowArgs {
  label: string;
  accessibilityLabel: string;
  icon: React.ReactNode;
  textColor: string;
  testID?: string;
  onPress: () => void;
}

export const ListOptionsModal: React.FC<ListOptionsModalProps> = ({
  visible,
  list,
  taskCount,
  onClose,
  onSearchTasks,
  onSelectTasks,
  onReorderTasks,
  onToggleArchive,
  onShareAccess,
  onEditDetails,
  onViewActivity,
  onDeleteList,
}) => {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  if (!visible || !list) return null;

  const isOwner = list.isOwner !== false;
  const hasTaskActions = Boolean(onSearchTasks || onSelectTasks || onReorderTasks);
  const showArchive = Boolean(onToggleArchive);
  const showShare = isOwner && Boolean(onShareAccess);
  const showEdit = isOwner && Boolean(onEditDetails);
  const showActivity = isOwner && Boolean(onViewActivity);
  const showDeleteOrLeave = Boolean(onDeleteList);
  const hasListActions = showArchive || showShare || showEdit || showActivity || showDeleteOrLeave;

  const closeThen = (action?: () => void) => {
    onClose();
    if (action) {
      setTimeout(() => {
        action();
      }, 120);
    }
  };

  const renderOptionRow = ({
    label,
    accessibilityLabel,
    icon,
    textColor,
    testID,
    onPress,
  }: OptionRowArgs) => (
    <TouchableOpacity
      testID={testID}
      style={[
        styles.actionItem,
        { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
      ]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      {icon}
      <Text style={[styles.actionText, { color: textColor }]}>{label}</Text>
    </TouchableOpacity>
  );

  return (
    <MobileModal
      visible={visible}
      onRequestClose={onClose}
      dismissAccessibilityLabel="Dismiss list options"
      contentStyle={[
        styles.modalCard,
        Platform.OS === 'android' ? styles.androidNoElevation : styles.modalElevation,
        {
          backgroundColor: theme.surface,
          borderColor: theme.cardBorder,
          paddingBottom: getSheetBottomPadding(insets.bottom, spacing.lg),
        },
      ]}
    >
      <Text
        style={[styles.modalTitle, { color: theme.textPrimary }]}
        numberOfLines={1}
        maxFontSizeMultiplier={1.3}
      >
        {list.name}
      </Text>

      <Text
        style={[styles.subtitle, { color: theme.textMuted }]}
        numberOfLines={1}
        maxFontSizeMultiplier={1.2}
      >
        {formatListRowMeta({
          openTaskCount: taskCount,
          category: list.category,
          shareMode: list.shareMode,
          isOwner: list.isOwner,
          ownerDisplayName: list.owner?.displayName,
        })}
      </Text>

      <ScrollView
        style={styles.sectionsScroll}
        contentContainerStyle={styles.sectionsContent}
        overScrollMode="never"
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {hasTaskActions ? (
          <View style={styles.section}>
            <Text style={[styles.sectionHeader, { color: theme.textMuted }]}>Tasks</Text>
            {onSearchTasks
              ? renderOptionRow({
                  testID: 'list-options-search-tasks',
                  label: 'Search this list',
                  accessibilityLabel: 'Search this list',
                  icon: <Search size={18} color={theme.textPrimary} />,
                  textColor: theme.textPrimary,
                  onPress: () => closeThen(onSearchTasks),
                })
              : null}

            {onSelectTasks
              ? renderOptionRow({
                  testID: 'list-options-select-tasks',
                  label: 'Select tasks',
                  accessibilityLabel: 'Select tasks',
                  icon: <CheckSquare size={18} color={theme.textPrimary} />,
                  textColor: theme.textPrimary,
                  onPress: () => closeThen(onSelectTasks),
                })
              : null}

            {onReorderTasks
              ? renderOptionRow({
                  testID: 'list-options-reorder-tasks',
                  label: 'Reorder tasks',
                  accessibilityLabel: 'Reorder tasks',
                  icon: <ArrowUpDown size={18} color={theme.textPrimary} />,
                  textColor: theme.textPrimary,
                  onPress: () => closeThen(onReorderTasks),
                })
              : null}
          </View>
        ) : null}

        {hasListActions ? (
          <View style={styles.section}>
            <Text style={[styles.sectionHeader, { color: theme.textMuted }]}>List</Text>
            {showArchive
              ? renderOptionRow({
                  label: list.isArchived ? 'Unarchive list' : 'Archive list',
                  accessibilityLabel: list.isArchived
                    ? `Unarchive ${list.name}`
                    : `Archive ${list.name}`,
                  icon: list.isArchived ? (
                    <ArchiveRestore size={18} color={theme.accent} />
                  ) : (
                    <Archive size={18} color={theme.textPrimary} />
                  ),
                  textColor: list.isArchived ? theme.accent : theme.textPrimary,
                  onPress: () => closeThen(onToggleArchive),
                })
              : null}

            {showShare
              ? renderOptionRow({
                  label: 'Share list access',
                  accessibilityLabel: `Share ${list.name}`,
                  icon: <Share2 size={18} color={theme.accent} />,
                  textColor: theme.textPrimary,
                  onPress: () => closeThen(onShareAccess),
                })
              : null}

            {showEdit
              ? renderOptionRow({
                  label: 'Edit list details',
                  accessibilityLabel: `Edit ${list.name}`,
                  icon: <Pencil size={18} color={theme.textPrimary} />,
                  textColor: theme.textPrimary,
                  onPress: () => closeThen(onEditDetails),
                })
              : null}

            {showActivity
              ? renderOptionRow({
                  label: 'View activity',
                  accessibilityLabel: `Activity for ${list.name}`,
                  icon: <History size={18} color={theme.accent} />,
                  textColor: theme.textPrimary,
                  onPress: () => closeThen(onViewActivity),
                })
              : null}

            {showDeleteOrLeave
              ? renderOptionRow({
                  label: isOwner ? 'Delete list' : 'Leave list',
                  accessibilityLabel: isOwner ? `Delete ${list.name}` : `Leave ${list.name}`,
                  icon: <Trash2 size={18} color={theme.danger} />,
                  textColor: theme.danger,
                  onPress: () => closeThen(onDeleteList),
                })
              : null}
          </View>
        ) : null}
      </ScrollView>

      <View style={[styles.footer, { backgroundColor: theme.surface }]}>
        <TouchableOpacity
          style={styles.cancelBtn}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close list options"
        >
          <Text style={[styles.cancelBtnText, { color: theme.textMuted }]}>Close</Text>
        </TouchableOpacity>
      </View>
    </MobileModal>
  );
};

const styles = StyleSheet.create({
  modalCard: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderWidth: 1,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    overflow: 'hidden',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.15,
    shadowRadius: 14,
  },
  modalElevation: {
    elevation: 8,
  },
  androidNoElevation: {
    elevation: 0,
  },
  modalTitle: {
    fontSize: typography.xl,
    fontWeight: '700',
    marginBottom: 2,
  },
  subtitle: {
    fontSize: typography.sm,
    marginBottom: spacing.md,
  },
  sectionsScroll: {
    maxHeight: 460,
    flexShrink: 1,
    overflow: 'hidden',
    marginBottom: spacing.sm,
  },
  footer: {
    flexShrink: 0,
  },
  sectionsContent: {
    gap: spacing.md,
    paddingBottom: 2,
  },
  section: {
    gap: 8,
  },
  sectionHeader: {
    fontSize: typography.xs,
    fontWeight: '700',
    letterSpacing: 0.4,
    paddingHorizontal: 2,
  },
  actionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderRadius: 14,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET,
  },
  actionText: {
    fontSize: typography.md,
    fontWeight: '600',
  },
  cancelBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    marginTop: 4,
  },
  cancelBtnText: {
    fontSize: typography.md,
    fontWeight: '600',
  },
});
