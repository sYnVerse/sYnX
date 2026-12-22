import React, { useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Image,
  ActivityIndicator,
  StyleSheet,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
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
} from "../shared";
import {
  MAX_TASK_TEXT_LENGTH,
  MAX_WISHLIST_NOTES_LENGTH,
  MAX_WISHLIST_PRICE_LENGTH,
  MAX_WISHLIST_URL_LENGTH,
} from "../shared/write-limits";
import { callMobileApi } from "../api/callMobileApi";
import { useTheme } from "../context/ThemeContext";
import { typography, spacing, MIN_TOUCH_TARGET, getSheetBottomPadding } from "../theme/theme";
import { MobileModal } from "./MobileModal";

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

const WishlistItemModalContent: React.FC<Omit<WishlistItemModalProps, "visible">> = ({
  editingItem,
  onClose,
  onSave,
}) => {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  const [title, setTitle] = useState(editingItem?.text ?? "");
  const [itemUrl, setItemUrl] = useState(editingItem?.itemUrl ?? "");
  const [itemPrice, setItemPrice] = useState(editingItem?.itemPrice ?? "");
  const [itemImageUrl, setItemImageUrl] = useState(editingItem?.itemImageUrl ?? "");
  const [itemNotes, setItemNotes] = useState(editingItem?.itemNotes ?? "");
  const [isUnfurling, setIsUnfurling] = useState(false);
  const [unfurlHint, setUnfurlHint] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);

  const runUnfurl = async (rawInput: string) => {
    const split = splitWishlistShareText(rawInput);
    if (!split.url) {
      setUnfurlHint("Paste a valid http:// or https:// link to auto-fill details.");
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
    try {
      const res = await callMobileApi<UnfurlWishlistResult>(API_ENDPOINTS.wishlist.unfurl(), {
        url: cleanedUrl,
      });
      const data = res.data;
      if (data.url) {
        setItemUrl(data.url);
      }
      if (data.ok) {
        if (data.title && !title.trim() && !split.title) {
          setTitle(data.title);
        }
        if (data.price && !itemPrice.trim()) {
          setItemPrice(data.price);
        }
        if (data.imageUrl && !itemImageUrl.trim()) {
          setPreviewFailed(false);
          setItemImageUrl(data.imageUrl);
        }
        if (data.notes && !itemNotes.trim()) {
          setItemNotes(data.notes);
        }
        if (data.partial) {
          setUnfurlHint(
            `Couldn't auto-fetch full details from ${data.domain || domain || "this site"} — fill in manually.`
          );
        }
      } else {
        if (!title.trim() && !split.title && slugFallback) {
          setTitle(slugFallback);
        }
        setUnfurlHint(
          `Couldn't auto-fetch full details from ${data.domain || domain || "this site"} — fill in manually.`
        );
      }
    } catch {
      if (!title.trim() && !split.title && slugFallback) {
        setTitle(slugFallback);
      }
      setUnfurlHint(
        `Couldn't auto-fetch full details from ${domain || "this site"} — fill in manually.`
      );
    } finally {
      setIsUnfurling(false);
    }
  };

  const handleSave = () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setValidationError("Gift title is required.");
      return;
    }
    const trimmedUrl = itemUrl.trim();
    if (trimmedUrl && !parseSafeHttpUrl(trimmedUrl)) {
      setValidationError("Product URL must start with http:// or https://.");
      return;
    }
    const trimmedImage = itemImageUrl.trim();
    if (trimmedImage && !parseSafeHttpsUrl(trimmedImage)) {
      setValidationError("Image URL must start with https://.");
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

  const previewUrl =
    !previewFailed && parseSafeHttpsUrl(itemImageUrl) ? itemImageUrl.trim() : null;

  return (
    <MobileModal
      visible
      onRequestClose={onClose}
      contentStyle={[
        styles.sheetContent,
        {
          backgroundColor: theme.surface,
          borderColor: theme.cardBorder,
          paddingBottom: getSheetBottomPadding(insets.bottom, spacing.lg),
        },
      ]}
    >
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>
          {editingItem ? "Edit Gift" : "Add Gift"}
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
            style={[
              styles.autofillBtn,
              {
                backgroundColor: theme.inputBg,
                borderColor: theme.inputBorder,
                opacity: isUnfurling || !itemUrl.trim() ? 0.5 : 1,
              },
            ]}
            disabled={isUnfurling || !itemUrl.trim()}
            onPress={() => {
              void runUnfurl(itemUrl);
            }}
          >
            {isUnfurling ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <Text style={[styles.autofillText, { color: theme.textPrimary }]}>Autofill</Text>
            )}
          </TouchableOpacity>
        </View>
        {unfurlHint ? (
          <Text style={[styles.hintText, { color: "#d97706" }]}>{unfurlHint}</Text>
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

        <Text style={[styles.label, { color: theme.textMuted }]}>Image URL (https://, optional)</Text>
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
            <Text style={[styles.previewLabel, { color: theme.textMuted }]}>
              Thumbnail preview
            </Text>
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
            <Text style={styles.saveText}>{editingItem ? "Save Gift" : "Add Gift"}</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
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
      key={editingItem?.id ?? "new"}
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
    maxHeight: "90%",
    elevation: 10,
  },
  modalTitle: {
    fontSize: typography.lg,
    fontWeight: "700",
    marginBottom: 14,
  },
  label: {
    fontSize: typography.xs,
    fontWeight: "700",
    textTransform: "uppercase",
    marginBottom: 6,
  },
  urlRow: {
    flexDirection: "row",
    alignItems: "center",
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
    alignItems: "center",
    justifyContent: "center",
  },
  autofillText: {
    fontSize: typography.xs,
    fontWeight: "700",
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
    textAlignVertical: "top",
  },
  previewRow: {
    flexDirection: "row",
    alignItems: "center",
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
    fontWeight: "600",
    marginBottom: 10,
  },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: 10,
    marginTop: 6,
  },
  cancelBtn: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: "center",
  },
  cancelText: {
    fontWeight: "600",
  },
  saveBtn: {
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: 12,
    minHeight: MIN_TOUCH_TARGET,
    minWidth: 120,
    alignItems: "center",
    justifyContent: "center",
  },
  saveText: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
});
