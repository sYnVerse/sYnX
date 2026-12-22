import React, { useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Image,
  Linking,
  StyleSheet,
} from "react-native";
import { ExternalLink, Pencil, Trash2, Check } from "lucide-react-native";
import {
  getWishlistStorePill,
  getWishlistStorePillColors,
  parseSafeHttpsUrl,
  type TodoItem,
} from "../shared";
import { useTheme } from "../context/ThemeContext";
import { typography, spacing, MIN_TOUCH_TARGET } from "../theme/theme";

export interface WishlistItemCardProps {
  item: TodoItem;
  isOwner: boolean;
  canEdit: boolean;
  isWishlistSurpriseMode: boolean;
  onEdit?: (item: TodoItem) => void;
  onDelete?: (item: TodoItem) => void;
  onClaim?: (todoId: string, name: string | null) => Promise<{ ok: boolean; error?: string }>;
  onUnclaim?: (todoId: string) => Promise<{ ok: boolean; error?: string }>;
}

/**
 * Compact mobile gift card for Wishlist Mode (#489).
 * - Owner view (Surprise Mode ON): zero claim indicators.
 * - Non-owner view: Claim gift button with inline optional name input,
 *   Claimed badge, and Unclaim button only when `item.claimedByMe === true`.
 */
export const WishlistItemCard: React.FC<WishlistItemCardProps> = ({
  item,
  isOwner,
  canEdit,
  isWishlistSurpriseMode,
  onEdit,
  onDelete,
  onClaim,
  onUnclaim,
}) => {
  const { theme, resolvedMode } = useTheme();
  const isDark = resolvedMode === "dark";
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);
  const [claimFormOpen, setClaimFormOpen] = useState(false);
  const [claimerName, setClaimerName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const imgFailed = failedImageUrl !== null && failedImageUrl === (item.itemImageUrl ?? null);
  const safeImageUrl =
    !imgFailed && parseSafeHttpsUrl(item.itemImageUrl) ? item.itemImageUrl! : null;
  const storePill = getWishlistStorePill(item.itemUrl);
  const pillColors = storePill ? getWishlistStorePillColors(storePill.accent, isDark) : null;

  const showClaimState = !isOwner || !isWishlistSurpriseMode;
  const isClaimed = showClaimState && Boolean(item.isClaimed);
  const claimedByMe = showClaimState && Boolean(item.claimedByMe);

  const handleOpenLink = () => {
    if (!item.itemUrl) return;
    Linking.openURL(item.itemUrl).catch(() => {});
  };

  const handleConfirmClaim = async () => {
    if (!onClaim || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    const res = await onClaim(item.id, claimerName.trim() || null);
    setSubmitting(false);
    if (res.ok) {
      setClaimFormOpen(false);
      setClaimerName("");
    } else {
      setErrorMsg(res.error || "Could not claim this gift.");
    }
  };

  const handleUnclaim = async () => {
    if (!onUnclaim || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    const res = await onUnclaim(item.id);
    setSubmitting(false);
    if (!res.ok) {
      setErrorMsg(res.error || "Could not unclaim this gift.");
    }
  };

  return (
    <View
      testID={`wishlist-card-${item.id}`}
      style={[
        styles.card,
        {
          backgroundColor: isClaimed && !isOwner
            ? isDark
              ? "rgba(16,185,129,0.08)"
              : "#ecfdf5"
            : theme.cardBg,
          borderColor: isClaimed && !isOwner
            ? isDark
              ? "rgba(16,185,129,0.3)"
              : "#a7f3d0"
            : theme.cardBorder,
        },
      ]}
    >
      <View style={styles.topRow}>
        {safeImageUrl ? (
          <Image
            source={{ uri: safeImageUrl }}
            style={[styles.thumb, { borderColor: theme.cardBorder }]}
            resizeMode="cover"
            onError={() => setFailedImageUrl(item.itemImageUrl ?? null)}
          />
        ) : (
          <View
            style={[
              styles.thumbPlaceholder,
              { backgroundColor: theme.inputBg, borderColor: theme.cardBorder },
            ]}
          >
            <Text style={styles.thumbEmoji}>🎁</Text>
          </View>
        )}

        <View style={styles.infoCol}>
          <View style={styles.titleRow}>
            <Text
              style={[
                styles.title,
                { color: isClaimed && !isOwner ? theme.textSecondary : theme.textPrimary },
              ]}
              numberOfLines={3}
            >
              {item.text}
            </Text>
            {canEdit && (
              <View style={styles.editActions}>
                {onEdit ? (
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={`Edit ${item.text}`}
                    onPress={() => onEdit(item)}
                    style={styles.iconBtn}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Pencil size={15} color={theme.textMuted} />
                  </TouchableOpacity>
                ) : null}
                {onDelete ? (
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${item.text}`}
                    onPress={() => onDelete(item)}
                    style={styles.iconBtn}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Trash2 size={15} color={theme.danger} />
                  </TouchableOpacity>
                ) : null}
              </View>
            )}
          </View>

          <View style={styles.badgesRow}>
            {storePill && pillColors && item.itemUrl ? (
              <TouchableOpacity
                accessibilityRole="link"
                accessibilityLabel={`Open on ${storePill.label}`}
                onPress={handleOpenLink}
                style={[
                  styles.storePill,
                  {
                    backgroundColor: pillColors.bg,
                    borderColor: pillColors.border,
                  },
                ]}
              >
                <Text style={[styles.storePillText, { color: pillColors.fg }]}>
                  {storePill.label}
                </Text>
                <ExternalLink size={11} color={pillColors.fg} />
              </TouchableOpacity>
            ) : null}

            {item.itemPrice ? (
              <View
                style={[
                  styles.pricePill,
                  { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                ]}
              >
                <Text style={[styles.pricePillText, { color: theme.textPrimary }]}>
                  {item.itemPrice}
                </Text>
              </View>
            ) : null}

            {showClaimState && isClaimed ? (
              <View
                testID={`wishlist-claimed-badge-${item.id}`}
                style={[
                  styles.claimedPill,
                  {
                    backgroundColor: isDark ? "rgba(16,185,129,0.16)" : "#d1fae5",
                    borderColor: isDark ? "rgba(16,185,129,0.35)" : "#6ee7b7",
                  },
                ]}
              >
                <Check size={11} color={isDark ? "#6ee7b7" : "#065f46"} />
                <Text
                  style={[
                    styles.claimedPillText,
                    { color: isDark ? "#6ee7b7" : "#065f46" },
                  ]}
                >
                  {item.claimedByName ? `Claimed by ${item.claimedByName}` : "Claimed"}
                </Text>
              </View>
            ) : null}
          </View>

          {item.itemNotes ? (
            <Text style={[styles.notes, { color: theme.textSecondary }]}>
              {item.itemNotes}
            </Text>
          ) : null}
        </View>
      </View>

      {!isOwner && onClaim && onUnclaim ? (
        <View style={[styles.claimFooter, { borderTopColor: theme.cardBorder }]}>
          {!isClaimed && !claimFormOpen ? (
            <TouchableOpacity
              testID={`wishlist-claim-btn-${item.id}`}
              style={[styles.claimBtn, { backgroundColor: theme.accent }]}
              onPress={() => {
                setErrorMsg(null);
                setClaimFormOpen(true);
              }}
            >
              <Text style={styles.claimBtnText}>Claim gift</Text>
            </TouchableOpacity>
          ) : null}

          {!isClaimed && claimFormOpen ? (
            <View style={styles.claimForm}>
              <TextInput
                style={[
                  styles.claimInput,
                  {
                    backgroundColor: theme.inputBg,
                    borderColor: theme.inputBorder,
                    color: theme.textPrimary,
                  },
                ]}
                placeholder="Your name (optional)"
                placeholderTextColor={theme.textMuted}
                value={claimerName}
                onChangeText={setClaimerName}
                maxLength={60}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={() => {
                  void handleConfirmClaim();
                }}
              />
              <View style={styles.claimFormBtns}>
                <TouchableOpacity
                  style={[
                    styles.secondaryBtn,
                    { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                  ]}
                  onPress={() => {
                    setClaimFormOpen(false);
                    setErrorMsg(null);
                  }}
                >
                  <Text style={[styles.secondaryBtnText, { color: theme.textSecondary }]}>
                    Cancel
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.confirmBtn,
                    { backgroundColor: "#059669", opacity: submitting ? 0.6 : 1 },
                  ]}
                  disabled={submitting}
                  onPress={() => {
                    void handleConfirmClaim();
                  }}
                >
                  <Text style={styles.claimBtnText}>
                    {submitting ? "Claiming…" : "Confirm"}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}

          {isClaimed && claimedByMe ? (
            <View style={styles.unclaimRow}>
              <Text style={[styles.youClaimedText, { color: isDark ? "#6ee7b7" : "#065f46" }]}>
                You claimed this gift
              </Text>
              <TouchableOpacity
                testID={`wishlist-unclaim-btn-${item.id}`}
                style={[
                  styles.secondaryBtn,
                  {
                    backgroundColor: theme.inputBg,
                    borderColor: theme.inputBorder,
                    opacity: submitting ? 0.6 : 1,
                  },
                ]}
                disabled={submitting}
                onPress={() => {
                  void handleUnclaim();
                }}
              >
                <Text style={[styles.secondaryBtnText, { color: theme.textPrimary }]}>
                  {submitting ? "Updating…" : "Unclaim"}
                </Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {errorMsg ? (
            <Text style={[styles.errorText, { color: theme.danger }]}>{errorMsg}</Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    marginHorizontal: spacing.md,
    marginBottom: 10,
    gap: 10,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
  },
  thumb: {
    width: 64,
    height: 64,
    borderRadius: 12,
    borderWidth: 1,
  },
  thumbPlaceholder: {
    width: 56,
    height: 56,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  thumbEmoji: {
    fontSize: 24,
  },
  infoCol: {
    flex: 1,
    gap: 6,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 8,
  },
  title: {
    flex: 1,
    fontSize: typography.sm,
    fontWeight: "600",
    lineHeight: 20,
  },
  editActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  iconBtn: {
    padding: 4,
  },
  badgesRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  storePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  storePillText: {
    fontSize: 11,
    fontWeight: "600",
  },
  pricePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  pricePillText: {
    fontSize: 11,
    fontWeight: "600",
  },
  claimedPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  claimedPillText: {
    fontSize: 11,
    fontWeight: "600",
  },
  notes: {
    fontSize: typography.xs,
    lineHeight: 17,
  },
  claimFooter: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    gap: 8,
  },
  claimBtn: {
    alignSelf: "flex-end",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    minHeight: MIN_TOUCH_TARGET - 8,
    justifyContent: "center",
  },
  confirmBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    minHeight: MIN_TOUCH_TARGET - 8,
    justifyContent: "center",
  },
  claimBtnText: {
    color: "#FFFFFF",
    fontSize: typography.xs,
    fontWeight: "700",
  },
  claimForm: {
    gap: 8,
  },
  claimInput: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: typography.xs,
    minHeight: MIN_TOUCH_TARGET - 6,
  },
  claimFormBtns: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
  },
  secondaryBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET - 8,
    justifyContent: "center",
  },
  secondaryBtnText: {
    fontSize: typography.xs,
    fontWeight: "600",
  },
  unclaimRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  youClaimedText: {
    fontSize: typography.xs,
    fontWeight: "600",
  },
  errorText: {
    fontSize: typography.xs,
    fontWeight: "500",
  },
});
