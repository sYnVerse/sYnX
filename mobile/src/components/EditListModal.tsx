import React, { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  ScrollView,
  Switch,
  Platform,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  TodoList,
  PRESET_CATEGORIES,
  TASK_SORT_OPTIONS,
  type CategoryOption,
  type TaskSortOverride,
} from '../shared';
import { buildCategorizedListName } from '../shared/mobile-ux';
import { useTheme } from '../context/ThemeContext';
import { useListMutations } from '../hooks/useListMutations';
import { useTaskSortPreferences } from '../hooks/useTaskSortPreferences';
import { setListTaskSortOverride } from '../services/taskSortPreferences';
import { typography, spacing, MIN_TOUCH_TARGET, getSheetBottomPadding } from '../theme/theme';
import { stripLeadingCategoryEmoji } from '../utils/format';
import { triggerImpactHaptic } from '../utils/feedback';
import { confirmDiscardIfNeeded } from '../utils/confirmDiscard';
import { MobileModal } from './MobileModal';

export interface EditListModalProps {
  visible: boolean;
  list: TodoList | null;
  onClose: () => void;
  onSuccess?: (updatedList: TodoList) => void;
}

interface EditListContentProps {
  list: TodoList;
  onClose: () => void;
  onSuccess?: (updatedList: TodoList) => void;
}

const EditListContent: React.FC<EditListContentProps> = ({ list, onClose, onSuccess }) => {
  const { theme, hapticsEnabled } = useTheme();
  const insets = useSafeAreaInsets();
  const taskSortPrefs = useTaskSortPreferences();
  const { updateListMutation } = useListMutations({ onUpdateSuccess: onSuccess });

  const matchingCat = list.category
    ? PRESET_CATEGORIES.find((c) => c.name === list.category)
    : null;
  const initialCategory =
    matchingCat || (list.category ? PRESET_CATEGORIES.find((c) => c.name === 'Custom') : null);

  const initialName = stripLeadingCategoryEmoji(list.name, matchingCat?.emoji || '');
  const initialCustomCategoryText = matchingCat || !list.category ? '' : list.category;
  const initialSortOverride: TaskSortOverride = taskSortPrefs.overrides[list.id] ?? 'app_default';
  const initialIsWishlist = Boolean(list.isWishlist);
  const initialHideClaims =
    list.hideClaimsFromOwner === undefined ? true : list.hideClaimsFromOwner;

  const [editName, setEditName] = useState(initialName);
  const [editCategory, setEditCategory] = useState<CategoryOption | null>(initialCategory ?? null);
  const [editCustomCategoryText, setEditCustomCategoryText] = useState(initialCustomCategoryText);
  const [editSortOverride, setEditSortOverride] = useState<TaskSortOverride>(initialSortOverride);
  const [editIsWishlist, setEditIsWishlist] = useState(initialIsWishlist);
  const [editHideClaims, setEditHideClaims] = useState(initialHideClaims);
  const [initialSnapshot] = useState(() => ({
    name: initialName,
    categoryName: initialCategory?.name ?? null,
    customCategoryText: initialCustomCategoryText,
    sortOverride: initialSortOverride,
    isWishlist: initialIsWishlist,
    hideClaimsFromOwner: initialHideClaims,
  }));

  const isDirty =
    editName !== initialSnapshot.name ||
    (editCategory?.name ?? null) !== initialSnapshot.categoryName ||
    editCustomCategoryText !== initialSnapshot.customCategoryText ||
    editSortOverride !== initialSnapshot.sortOverride ||
    editIsWishlist !== initialSnapshot.isWishlist ||
    editHideClaims !== initialSnapshot.hideClaimsFromOwner;

  const appSortLabel =
    TASK_SORT_OPTIONS.find((o) => o.value === taskSortPrefs.appDefault)?.label ?? 'Reminder Time';
  const listSortOptions: { value: TaskSortOverride; label: string }[] = [
    { value: 'app_default', label: `App default (${appSortLabel})` },
    ...TASK_SORT_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
  ];

  const handleUpdateList = () => {
    if (!editName.trim()) return;
    const categoryName = editCategory
      ? editCategory.name === 'Custom'
        ? editCustomCategoryText.trim() || 'Custom'
        : editCategory.name
      : null;
    const fullName = editCategory
      ? buildCategorizedListName(editCategory.emoji, editCategory.name, editName)
      : editName.trim();

    void setListTaskSortOverride(list.id, editSortOverride);
    const wishlistChanged =
      editIsWishlist !== initialSnapshot.isWishlist ||
      editHideClaims !== initialSnapshot.hideClaimsFromOwner;
    updateListMutation.mutate({
      id: list.id,
      name: fullName,
      category: categoryName,
      ...(wishlistChanged
        ? { isWishlist: editIsWishlist, hideClaimsFromOwner: editHideClaims }
        : {}),
    });
    onClose();
  };

  const requestClose = () => {
    confirmDiscardIfNeeded(isDirty, onClose);
  };

  return (
    <MobileModal
      visible
      onRequestClose={requestClose}
      contentStyle={[
        styles.sheetContent,
        Platform.OS === 'android' ? styles.androidNoElevation : styles.sheetElevation,
        {
          backgroundColor: theme.surface,
          borderColor: theme.cardBorder,
          paddingBottom: getSheetBottomPadding(insets.bottom, spacing.lg),
        },
      ]}
    >
      <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>Edit List Details</Text>

      <ScrollView
        style={styles.scrollBody}
        overScrollMode="never"
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={[styles.label, { color: theme.textMuted }]}>Category Tag</Text>
        <ScrollView
          horizontal
          overScrollMode="never"
          showsHorizontalScrollIndicator={false}
          style={styles.catRow}
        >
          <TouchableOpacity
            accessibilityRole="radio"
            accessibilityState={{ selected: editCategory === null }}
            style={[
              styles.catBtn,
              { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
              editCategory === null && {
                backgroundColor: theme.accent + '22',
                borderColor: theme.accent,
              },
            ]}
            onPress={() => {
              triggerImpactHaptic(hapticsEnabled);
              setEditCategory(null);
            }}
          >
            <Text
              style={[
                styles.catName,
                { color: editCategory === null ? theme.accent : theme.textMuted },
              ]}
            >
              None
            </Text>
          </TouchableOpacity>
          {PRESET_CATEGORIES.map((cat) => {
            const isSel = editCategory?.name === cat.name;
            return (
              <TouchableOpacity
                key={cat.name}
                accessibilityRole="radio"
                accessibilityState={{ selected: isSel }}
                style={[
                  styles.catBtn,
                  { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                  isSel && {
                    backgroundColor: theme.accent + '22',
                    borderColor: theme.accent,
                  },
                ]}
                onPress={() => {
                  triggerImpactHaptic(hapticsEnabled);
                  setEditCategory(cat);
                  if (cat.name === 'Wishlist' && !editIsWishlist) {
                    setEditIsWishlist(true);
                    setEditHideClaims(true);
                  }
                }}
              >
                {cat.emoji ? <Text style={styles.catEmoji}>{cat.emoji}</Text> : null}
                <Text
                  style={[styles.catName, { color: isSel ? theme.accent : theme.textSecondary }]}
                >
                  {cat.name}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {editCategory?.name === 'Custom' && (
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: theme.inputBg,
                borderColor: theme.inputBorder,
                color: theme.textPrimary,
              },
            ]}
            placeholder="Category name (e.g., Finance, Gym)"
            placeholderTextColor={theme.textMuted}
            value={editCustomCategoryText}
            onChangeText={setEditCustomCategoryText}
            maxLength={30}
            returnKeyType="next"
          />
        )}

        <Text style={[styles.label, { color: theme.textMuted }]}>List Name</Text>
        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: theme.inputBg,
              borderColor: theme.inputBorder,
              color: theme.textPrimary,
            },
          ]}
          value={editName}
          onChangeText={setEditName}
          placeholder="List Name"
          placeholderTextColor={theme.textMuted}
          autoFocus
          onSubmitEditing={handleUpdateList}
          returnKeyType="done"
        />

        <Text style={[styles.label, { color: theme.textMuted }]}>Sort Tasks By (This List)</Text>
        <ScrollView
          horizontal
          overScrollMode="never"
          showsHorizontalScrollIndicator={false}
          style={styles.catRow}
        >
          {listSortOptions.map((opt) => {
            const isSel = editSortOverride === opt.value;
            return (
              <TouchableOpacity
                key={opt.value}
                accessibilityRole="radio"
                accessibilityState={{ selected: isSel }}
                style={[
                  styles.catBtn,
                  { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                  isSel && {
                    backgroundColor: theme.accent + '22',
                    borderColor: theme.accent,
                  },
                ]}
                onPress={() => {
                  triggerImpactHaptic(hapticsEnabled);
                  setEditSortOverride(opt.value);
                }}
              >
                <Text
                  style={[styles.catName, { color: isSel ? theme.accent : theme.textSecondary }]}
                >
                  {opt.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <View
          style={[
            styles.wishlistBox,
            { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
          ]}
        >
          <View style={styles.switchRow}>
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text style={[styles.switchTitle, { color: theme.textPrimary }]}>
                🎁 Wishlist Mode
              </Text>
              <Text style={[styles.switchSub, { color: theme.textMuted }]}>
                Independent of category tag.
              </Text>
            </View>
            <Switch
              value={editIsWishlist}
              onValueChange={(val) => {
                setEditIsWishlist(val);
                if (val) {
                  setEditHideClaims(true);
                  const hasCategory =
                    (editCategory !== null && editCategory.name !== 'Custom') ||
                    editCustomCategoryText.trim().length > 0;
                  if (!hasCategory) {
                    const wishlistCat = PRESET_CATEGORIES.find((c) => c.name === 'Wishlist');
                    if (wishlistCat) {
                      setEditCategory(wishlistCat);
                      setEditCustomCategoryText('');
                    }
                  }
                }
              }}
              trackColor={{ true: theme.accent }}
            />
          </View>
          {editIsWishlist ? (
            <View
              style={[
                styles.switchRow,
                {
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: theme.cardBorder,
                  paddingTop: 10,
                  marginTop: 10,
                },
              ]}
            >
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={[styles.switchTitle, { color: theme.textPrimary }]}>
                  Surprise Mode
                </Text>
                <Text style={[styles.switchSub, { color: theme.textMuted }]}>
                  Hide claimed gifts from me.
                </Text>
              </View>
              <Switch
                value={editHideClaims}
                onValueChange={setEditHideClaims}
                trackColor={{ true: theme.accent }}
              />
            </View>
          ) : null}
        </View>
      </ScrollView>

      <View style={[styles.footer, { backgroundColor: theme.surface }]}>
        <View style={styles.modalActions}>
          <TouchableOpacity style={styles.cancelBtn} onPress={requestClose}>
            <Text style={[styles.cancelBtnText, { color: theme.textMuted }]}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.createBtn,
              { backgroundColor: theme.accent },
              !editName.trim() && { opacity: 0.5 },
            ]}
            onPress={handleUpdateList}
            disabled={!editName.trim()}
          >
            <Text style={styles.createBtnText}>Save</Text>
          </TouchableOpacity>
        </View>
      </View>
    </MobileModal>
  );
};

export const EditListModal: React.FC<EditListModalProps> = ({
  visible,
  list,
  onClose,
  onSuccess,
}) => {
  if (!visible || !list) return null;

  return <EditListContent key={list.id} list={list} onClose={onClose} onSuccess={onSuccess} />;
};

const styles = StyleSheet.create({
  sheetContent: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: spacing.lg,
    borderWidth: 1,
    maxHeight: '88%',
    overflow: 'hidden',
  },
  sheetElevation: {
    elevation: 10,
  },
  androidNoElevation: {
    elevation: 0,
  },
  scrollBody: {
    flexShrink: 1,
    overflow: 'hidden',
  },
  footer: {
    flexShrink: 0,
  },
  modalTitle: {
    fontSize: typography.lg,
    fontWeight: '700',
    marginBottom: 14,
  },
  label: {
    fontSize: typography.xs,
    fontWeight: '700',
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  catRow: {
    flexDirection: 'row',
    marginBottom: 14,
  },
  catBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    marginRight: 8,
    gap: 6,
    minHeight: MIN_TOUCH_TARGET - 4,
  },
  catEmoji: {
    fontSize: 16,
  },
  catName: {
    fontSize: typography.xs,
    fontWeight: '600',
  },
  input: {
    padding: 12,
    borderRadius: 12,
    fontSize: typography.sm,
    borderWidth: 1,
    marginBottom: 16,
    minHeight: MIN_TOUCH_TARGET,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 10,
  },
  cancelBtn: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: 'center',
  },
  cancelBtnText: {
    fontWeight: '600',
  },
  createBtn: {
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: 12,
    minHeight: MIN_TOUCH_TARGET,
    minWidth: 120,
    alignItems: 'center',
    justifyContent: 'center',
  },
  createBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  wishlistBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  switchTitle: {
    fontSize: typography.xs,
    fontWeight: '700',
  },
  switchSub: {
    fontSize: 11,
    marginTop: 2,
  },
});
