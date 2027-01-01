import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Image,
  ActivityIndicator,
  Platform,
  StyleSheet,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  API_ENDPOINTS,
  extractTitleFromProductUrl,
  normalizeStoreHostname,
  parseSafeHttpUrl,
  parseSafeHttpsUrl,
  splitWishlistShareText,
  stripWishlistTrackingParams,
  type TodoItem,
  type UnfurlWishlistResult,
} from '../shared';
import {
  MAX_TASK_TEXT_LENGTH,
  MAX_WISHLIST_NOTES_LENGTH,
  MAX_WISHLIST_PRICE_LENGTH,
  MAX_WISHLIST_URL_LENGTH,
} from '../shared/write-limits';
import { callMobileApi } from '../api/callMobileApi';
import { unfurlWishlistUrlClient } from '../services/wishlistClientUnfurl';
import { readFromClipboard } from '../utils/clipboard';
import { useTheme } from '../context/ThemeContext';
import { typography, spacing, MIN_TOUCH_TARGET, getSheetBottomPadding } from '../theme/theme';
import { MobileModal } from './MobileModal';

export interface WishlistItemDraft {
  id?: string;
  text: string;
  itemUrl: string | null;
  itemPrice: string | null;
  itemImageUrl: string | null;
  itemNotes: string | null;
}

export interface WishlistItemModalProps {
  visible: boolean;
  editingItem: TodoItem | null;
  onClose: () => void;
  onSave: (draft: WishlistItemDraft) => void;
}

const WishlistItemModalContent: React.FC<Omit<WishlistItemModalProps, 'visible'>> = ({
  editingItem,
  onClose,
  onSave,
}) => {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  const [title, setTitle] = useState(editingItem?.text ?? '');
  const [itemUrl, setItemUrl] = useState(editingItem?.itemUrl ?? '');
  const [itemPrice, setItemPrice] = useState(editingItem?.itemPrice ?? '');
  const [itemImageUrl, setItemImageUrl] = useState(editingItem?.itemImageUrl ?? '');
  const [itemNotes, setItemNotes] = useState(editingItem?.itemNotes ?? '');
  const [isUnfurling, setIsUnfurling] = useState(false);
  const [unfurlHint, setUnfurlHint] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);

  const runUnfurl = async (rawInput: string) => {
    const split = splitWishlistShareText(rawInput);
    if (!split.url) {
      setUnfurlHint('Paste a valid http:// or https:// link to auto-fill details.');
      return;
    }

    const cleanedUrl = stripWishlistTrackingParams(split.url);
    setItemUrl(cleanedUrl);
    if (split.title && !title.trim()) {
      setTitle(split.title);
    }

    const domain = normalizeStoreHostname(cleanedUrl);
    const slugFallback = extractTitleFromProductUrl(cleanedUrl);

    setIsUnfurling(true);
    setUnfurlHint(null);
    let nextTitle = title.trim() || split.title || '';
    let nextPrice = itemPrice.trim();
    let nextImageUrl = itemImageUrl.trim();
    let nextNotes = itemNotes.trim();
    let hintDomain = domain || 'this site';
    let workerData: UnfurlWishlistResult | null = null;
    let workerThrew = false;

    const applyResult = (result: UnfurlWishlistResult) => {
      if (result.url) {
        setItemUrl(result.url);
      }
      if (result.domain) {
        hintDomain = result.domain;
      }
      if (!result.ok) return;

      if (result.title && !nextTitle) {
        setTitle(result.title);
        nextTitle = result.title;
      }
      if (result.price && !nextPrice) {
        setItemPrice(result.price);
        nextPrice = result.price;
      }
      if (result.imageUrl && !nextImageUrl) {
        setPreviewFailed(false);
        setItemImageUrl(result.imageUrl);
        nextImageUrl = result.imageUrl;
      }
      if (result.notes && !nextNotes) {
        setItemNotes(result.notes);
        nextNotes = result.notes;
      }
    };

    try {
      try {
        const res = await callMobileApi<UnfurlWishlistResult>(API_ENDPOINTS.wishlist.unfurl(), {
          url: cleanedUrl,
        });
        workerData = res.data;
        applyResult(workerData);
      } catch {
        workerThrew = true;
      }

      const needsClientFallback =
        workerThrew ||
        !workerData ||
        !workerData.ok ||
        Boolean(workerData.blocked) ||
        Boolean(workerData.partial);

      let clientData: UnfurlWishlistResult | null = null;
      if (needsClientFallback) {
        clientData = await unfurlWishlistUrlClient(workerData?.url || cleanedUrl);
        applyResult(clientData);
      }

      const hasCompleteMergedData = Boolean(nextTitle) && Boolean(nextImageUrl || nextPrice);
      const stillPartial = needsClientFallback
        ? !clientData?.ok || Boolean(clientData.partial)
        : Boolean(workerData?.partial);

      if (!hasCompleteMergedData && stillPartial) {
        if (!nextTitle && slugFallback) {
          setTitle(slugFallback);
          nextTitle = slugFallback;
        }
        setUnfurlHint(`Couldn't auto-fetch full details from ${hintDomain} — fill in manually.`);
      }
    } finally {
      setIsUnfurling(false);
    }
  };

  const handlePastePress = async () => {
    const text = await readFromClipboard();
    if (!text || !splitWishlistShareText(text).url) {
      setUnfurlHint("Clipboard doesn't contain a valid http:// or https:// link.");
      return;
    }
    void runUnfurl(text);
  };

  const handleSave = () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setValidationError('Gift title is required.');
      return;
    }
    const trimmedUrl = itemUrl.trim();
    if (trimmedUrl && !parseSafeHttpUrl(trimmedUrl)) {
      setValidationError('Product URL must start with http:// or https://.');
      return;
    }
    const trimmedImage = itemImageUrl.trim();
    if (trimmedImage && !parseSafeHttpsUrl(trimmedImage)) {
      setValidationError('Image URL must start with https://.');
      return;
    }
    setValidationError(null);
    onSave({
      id: editingItem?.id,
      text: trimmedTitle,
      itemUrl: trimmedUrl ? stripWishlistTrackingParams(trimmedUrl) : null,
      itemPrice: itemPrice.trim() || null,
      itemImageUrl: trimmedImage || null,
      itemNotes: itemNotes.trim() || null,
    });
    onClose();
  };

  const previewUrl = !previewFailed && parseSafeHttpsUrl(itemImageUrl) ? itemImageUrl.trim() : null;

  return (
    <MobileModal
      visible
      onRequestClose={onClose}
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
      <ScrollView
        style={styles.scrollBody}
        overScrollMode="never"
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>
          {editingItem ? 'Edit Gift' : 'Add Gift'}
        </Text>

        <Text style={[styles.label, { color: theme.textMuted }]}>Product URL</Text>
        <View style={styles.urlRow}>
          <TextInput
            style={[
              styles.input,
              styles.urlInput,
              {
                backgroundColor: theme.inputBg,
                borderColor: theme.inputBorder,
                color: theme.textPrimary,
              },
            ]}
            placeholder="https://... or paste share text"
            placeholderTextColor={theme.textMuted}
            value={itemUrl}
            maxLength={MAX_WISHLIST_URL_LENGTH}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(text) => {
              setItemUrl(text);
              setUnfurlHint(null);
              if (Math.abs(text.length - itemUrl.length) > 12 && /https?:\/\//i.test(text)) {
                void runUnfurl(text);
              }
            }}
          />
          <TouchableOpacity
            accessibilityLabel="Paste product link from clipboard"
            style={[
              styles.autofillBtn,
              {
                backgroundColor: theme.inputBg,
                borderColor: theme.inputBorder,
                opacity: isUnfurling ? 0.5 : 1,
              },
            ]}
            disabled={isUnfurling}
            onPress={() => {
              void handlePastePress();
            }}
          >
            {isUnfurling ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <Text style={[styles.autofillText, { color: theme.textPrimary }]}>Paste</Text>
            )}
          </TouchableOpacity>
        </View>
        {unfurlHint ? (
          <Text style={[styles.hintText, { color: '#d97706' }]}>{unfurlHint}</Text>
        ) : null}

        <Text style={[styles.label, { color: theme.textMuted }]}>Title *</Text>
        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: theme.inputBg,
              borderColor: theme.inputBorder,
              color: theme.textPrimary,
            },
          ]}
          placeholder="e.g., Sony WH-1000XM5 Headphones"
          placeholderTextColor={theme.textMuted}
          value={title}
          onChangeText={setTitle}
          maxLength={MAX_TASK_TEXT_LENGTH}
        />

        <Text style={[styles.label, { color: theme.textMuted }]}>Price (optional)</Text>
        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: theme.inputBg,
              borderColor: theme.inputBorder,
              color: theme.textPrimary,
            },
          ]}
          placeholder="$49.99"
          placeholderTextColor={theme.textMuted}
          value={itemPrice}
          onChangeText={setItemPrice}
          maxLength={MAX_WISHLIST_PRICE_LENGTH}
        />

        <Text style={[styles.label, { color: theme.textMuted }]}>
          Image URL (https://, optional)
        </Text>
        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: theme.inputBg,
              borderColor: theme.inputBorder,
              color: theme.textPrimary,
            },
          ]}
          placeholder="https://..."
          placeholderTextColor={theme.textMuted}
          value={itemImageUrl}
          onChangeText={(text) => {
            setPreviewFailed(false);
            setItemImageUrl(text);
          }}
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={MAX_WISHLIST_URL_LENGTH}
        />

        {previewUrl ? (
          <View
            style={[
              styles.previewRow,
              { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
            ]}
          >
            <Image
              source={{ uri: previewUrl }}
              style={styles.previewImg}
              resizeMode="cover"
              onError={() => setPreviewFailed(true)}
            />
            <Text style={[styles.previewLabel, { color: theme.textMuted }]}>Thumbnail preview</Text>
          </View>
        ) : null}

        <Text style={[styles.label, { color: theme.textMuted }]}>Notes (optional)</Text>
        <TextInput
          style={[
            styles.input,
            styles.notesInput,
            {
              backgroundColor: theme.inputBg,
              borderColor: theme.inputBorder,
              color: theme.textPrimary,
            },
          ]}
          placeholder="Size, color, preferred retailer..."
          placeholderTextColor={theme.textMuted}
          value={itemNotes}
          onChangeText={setItemNotes}
          maxLength={MAX_WISHLIST_NOTES_LENGTH}
          multiline
        />

        {validationError ? (
          <Text style={[styles.errorText, { color: theme.danger }]}>{validationError}</Text>
        ) : null}
      </ScrollView>

      <View style={[styles.footer, { backgroundColor: theme.surface }]}>
        <View style={styles.actions}>
          <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
            <Text style={[styles.cancelText, { color: theme.textMuted }]}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.saveBtn,
              { backgroundColor: theme.accent, opacity: !title.trim() ? 0.5 : 1 },
            ]}
            disabled={!title.trim()}
            onPress={handleSave}
          >
            <Text style={styles.saveText}>{editingItem ? 'Save Gift' : 'Add Gift'}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </MobileModal>
  );
};

export const WishlistItemModal: React.FC<WishlistItemModalProps> = ({
  visible,
  editingItem,
  onClose,
  onSave,
}) => {
  if (!visible) return null;
  return (
    <WishlistItemModalContent
      key={editingItem?.id ?? 'new'}
      editingItem={editingItem}
      onClose={onClose}
      onSave={onSave}
    />
  );
};

const styles = StyleSheet.create({
  sheetContent: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: spacing.lg,
    borderWidth: 1,
    maxHeight: '90%',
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
    marginBottom: 6,
  },
  urlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  urlInput: {
    flex: 1,
    marginBottom: 0,
  },
  autofillBtn: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  autofillText: {
    fontSize: typography.xs,
    fontWeight: '700',
  },
  input: {
    padding: 12,
    borderRadius: 12,
    fontSize: typography.sm,
    borderWidth: 1,
    marginBottom: 12,
    minHeight: MIN_TOUCH_TARGET,
  },
  notesInput: {
    minHeight: 72,
    textAlignVertical: 'top',
  },
  previewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 8,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 12,
  },
  previewImg: {
    width: 48,
    height: 48,
    borderRadius: 8,
  },
  previewLabel: {
    fontSize: typography.xs,
  },
  hintText: {
    fontSize: typography.xs,
    marginTop: -6,
    marginBottom: 12,
  },
  errorText: {
    fontSize: typography.xs,
    fontWeight: '600',
    marginBottom: 10,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 10,
    marginTop: 6,
  },
  cancelBtn: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: 'center',
  },
  cancelText: {
    fontWeight: '600',
  },
  saveBtn: {
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: 12,
    minHeight: MIN_TOUCH_TARGET,
    minWidth: 120,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
});
