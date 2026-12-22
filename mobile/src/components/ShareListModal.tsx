import React, { useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  Switch,
  StyleSheet,
  Share,
} from "react-native";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Lock, Eye, Users, Copy, Check } from "lucide-react-native";
import {
  TodoList,
  ShareMode,
  getSharedNameNotice,
  isMakingListPublic,
} from "../shared";
import { shouldWarnBeforeSharingPrivateList } from "../shared/mobile-ux";
import { useTheme } from "../context/ThemeContext";
import { useToast } from "../context/ToastContext";
import { useListMutations } from "../hooks/useListMutations";
import { typography, spacing, MIN_TOUCH_TARGET, getSheetBottomPadding } from "../theme/theme";
import { copyToClipboard } from "../utils/clipboard";
import { showAppAlert } from "../utils/appAlert";
import { MobileModal } from "./MobileModal";

export function buildShareListMessage(
  target: Pick<TodoList, "name" | "isWishlist">,
  url: string
): string {
  if (target.isWishlist) {
    return `🎁 Check out my wishlist "${target.name}" on sYnX! You can claim gifts right from the link (no sign-in required): ${url}`;
  }
  return `Check out my list "${target.name}" on sYnX: ${url}`;
}

export interface ShareListModalProps {
  visible: boolean;
  list: TodoList | null;
  onClose: () => void;
  onSuccess?: (updatedList: TodoList) => void;
}

export const ShareListModal: React.FC<ShareListModalProps> = ({
  visible,
  list,
  onClose,
  onSuccess,
}) => {
  const { theme, hapticsEnabled } = useTheme();
  const { showSuccess, showError } = useToast();
  const insets = useSafeAreaInsets();
  const { shareModeMutation, updateListMutation } = useListMutations({ onShareModeSuccess: onSuccess });

  const { data: liveMeta } = useQuery<TodoList>({
    queryKey: ["list_meta", list?.id],
    queryFn: skipToken,
  });
  const { data: liveAll } = useQuery<TodoList[]>({
    queryKey: ["lists", "all"],
    queryFn: skipToken,
  });
  const resolvedList = list
    ? (liveMeta?.id === list.id ? liveMeta : undefined) ??
      liveAll?.find((l) => l.id === list.id) ??
      list
    : null;

  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const visibleRef = useRef(visible);

  if (!visible && copied) {
    setCopied(false);
  }

  useEffect(() => {
    visibleRef.current = visible;
    if (!visible && copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, [visible]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  const listLink = (target: TodoList) => `https://synx.christran.io/list/${target.id}`;

  const copyText = async (text: string) => {
    const ok = await copyToClipboard(text, {
      label: "Link",
      hapticsEnabled,
      showSuccess,
      showError,
    });
    if (ok && mountedRef.current && visibleRef.current) {
      setCopied(true);
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = setTimeout(() => {
        setCopied(false);
        copiedTimerRef.current = null;
      }, 4000);
    }
    return ok;
  };

  const handleShareLink = async (target: TodoList) => {
    if (shouldWarnBeforeSharingPrivateList(target.shareMode || "private")) {
      showAppAlert(
        "List is private",
        `Others can't open this link while the list is Private. Change sharing to View-Only or Collaborative first? ${getSharedNameNotice("private")}`,
        [
          { text: "Keep Private", style: "cancel" },
          {
            text: "Make View-Only",
            onPress: () => {
              shareModeMutation.mutate(
                { id: target.id, shareMode: "public_read" },
                {
                  onSuccess: (updated) => {
                    const url = listLink(updated);
                    Share.share({
                      message: buildShareListMessage(updated, url),
                      url,
                    }).catch(() => {});
                  },
                }
              );
            },
          },
          {
            text: "Make Collaborative",
            onPress: () => {
              shareModeMutation.mutate(
                { id: target.id, shareMode: "public_edit" },
                {
                  onSuccess: (updated) => {
                    const url = listLink(updated);
                    Share.share({
                      message: buildShareListMessage(updated, url),
                      url,
                    }).catch(() => {});
                  },
                }
              );
            },
          },
        ]
      );
      return;
    }
    try {
      const url = listLink(target);
      await Share.share({
        message: buildShareListMessage(target, url),
        url,
      });
    } catch (e) {
      console.error("Failed to share link", e);
    }
  };

  const handleCopyLink = async (target: TodoList) => {
    const link = listLink(target);
    if (shouldWarnBeforeSharingPrivateList(target.shareMode || "private")) {
      showAppAlert(
        "List is private",
        `Copied links won't work for others while this list is Private. Change sharing so others can open it? ${getSharedNameNotice("private")}`,
        [
          { text: "Copy anyway", onPress: () => { void copyText(link); } },
          {
            text: "Make View-Only",
            onPress: () => {
              shareModeMutation.mutate(
                { id: target.id, shareMode: "public_read" },
                { onSuccess: () => { void copyText(link); } }
              );
            },
          },
          { text: "Cancel", style: "cancel" },
        ]
      );
      return;
    }
    await copyText(link);
  };

  if (!visible || !resolvedList) return null;

  return (
    <MobileModal
      visible={visible}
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
          <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>Share List Access</Text>
          <Text style={[styles.label, { color: theme.textMuted }]}>{resolvedList.name}</Text>

          {resolvedList.shareMode === "private" ? (
            <View
              style={[styles.warnBox, { backgroundColor: theme.accentLight, borderColor: theme.accent }]}
            >
              <Text style={[styles.warnText, { color: theme.accent }]}>
                This list is Private — others can&apos;t open a shared link until you change access below.
              </Text>
              <Text style={[styles.hintText, { color: theme.textSecondary }]}>
                {getSharedNameNotice("private")}
              </Text>
            </View>
          ) : null}

          <Text style={[styles.label, { color: theme.textMuted, marginTop: 12 }]}>Access Permission</Text>
          <View style={{ gap: 8, marginVertical: 8 }}>
            {[
              { mode: "private" as ShareMode, label: "Private", desc: "Only you can view and edit", Icon: Lock },
              {
                mode: "public_read" as ShareMode,
                label: "View-Only",
                desc: "Anyone with link can view, no edits",
                Icon: Eye,
              },
              {
                mode: "public_edit" as ShareMode,
                label: "Collaborative",
                desc: "Anyone with link can view and edit",
                Icon: Users,
              },
            ].map(({ mode, label, desc, Icon }) => {
              const isSelected = (resolvedList.shareMode || "private") === mode;
              return (
                <TouchableOpacity
                  key={mode}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: isSelected }}
                  style={[
                    styles.catBtn,
                    {
                      backgroundColor: theme.inputBg,
                      borderColor: theme.inputBorder,
                      width: "100%",
                      justifyContent: "flex-start",
                      minHeight: MIN_TOUCH_TARGET,
                    },
                    isSelected && {
                      backgroundColor: theme.accentLight,
                      borderColor: theme.accent,
                      borderWidth: 2,
                    },
                  ]}
                  onPress={() => {
                    const makingPublic = isMakingListPublic(resolvedList.shareMode || "private", mode);
                    shareModeMutation.mutate({
                      id: resolvedList.id,
                      shareMode: mode,
                      notifySharedName: makingPublic,
                    });
                  }}
                >
                  <Icon size={16} color={isSelected ? theme.accent : theme.textMuted} />
                  <View style={{ flex: 1, marginLeft: 8 }}>
                    <Text
                      style={[
                        { fontSize: typography.sm, fontWeight: "700", color: theme.textPrimary },
                        isSelected && { color: theme.accent },
                      ]}
                    >
                      {label}
                    </Text>
                    <Text style={{ fontSize: typography.xs, color: theme.textMuted }}>{desc}</Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>

          {resolvedList.shareMode && resolvedList.shareMode !== "private" ? (
            <Text style={[styles.hintText, { color: theme.textMuted, marginTop: 0 }]}>
              {getSharedNameNotice(resolvedList.shareMode)}
              {resolvedList.isWishlist
                ? " Guests can claim gifts without signing in."
                : ""}
            </Text>
          ) : null}

          {resolvedList.isWishlist && resolvedList.isOwner !== false ? (
            <View
              style={[
                styles.surpriseRow,
                { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
              ]}
            >
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={{ fontSize: typography.xs, fontWeight: "700", color: theme.textPrimary }}>
                  🎁 Surprise Mode
                </Text>
                <Text style={{ fontSize: 11, color: theme.textMuted, marginTop: 2 }}>
                  Hide claimed gifts from me
                </Text>
              </View>
              <Switch
                value={
                  resolvedList.hideClaimsFromOwner === undefined
                    ? true
                    : Boolean(resolvedList.hideClaimsFromOwner)
                }
                onValueChange={(val) => {
                  updateListMutation.mutate({
                    id: resolvedList.id,
                    name: resolvedList.name,
                    category: resolvedList.category ?? null,
                    isWishlist: true,
                    hideClaimsFromOwner: val,
                  });
                }}
                trackColor={{ true: theme.accent }}
              />
            </View>
          ) : null}

          <TouchableOpacity
            style={[styles.createBtn, { backgroundColor: theme.accent, marginTop: 8 }]}
            onPress={() => handleShareLink(resolvedList)}
            accessibilityRole="button"
            accessibilityLabel="Share link"
          >
            <Text style={styles.createBtnText}>Share Link via App / System</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.copyBtn,
              { borderColor: theme.inputBorder, backgroundColor: theme.inputBg, marginTop: 8 },
            ]}
            onPress={() => handleCopyLink(resolvedList)}
            accessibilityRole="button"
            accessibilityLabel="Copy link"
          >
            {copied ? (
              <>
                <Check size={16} color={theme.success} />
                <Text style={[styles.copyBtnText, { color: theme.success }]}>Copied!</Text>
              </>
            ) : (
              <>
                <Copy size={16} color={theme.accent} />
                <Text style={[styles.copyBtnText, { color: theme.accent }]}>Copy Link</Text>
              </>
            )}
          </TouchableOpacity>

          <TouchableOpacity style={[styles.cancelBtn, { marginTop: 8, alignSelf: "center" }]} onPress={onClose}>
            <Text style={[styles.cancelBtnText, { color: theme.textMuted }]}>Close</Text>
          </TouchableOpacity>
    </MobileModal>
  );
};

const styles = StyleSheet.create({
  sheetContent: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: spacing.lg,
    borderWidth: 1,
    maxHeight: "88%",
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
    marginBottom: 8,
  },
  catBtn: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    marginRight: 8,
    gap: 6,
    minHeight: MIN_TOUCH_TARGET - 4,
  },
  createBtn: {
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: 12,
    minHeight: MIN_TOUCH_TARGET,
    minWidth: 120,
    alignItems: "center",
    justifyContent: "center",
  },
  createBtnText: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  copyBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET,
  },
  copyBtnText: {
    fontWeight: "700",
  },
  warnBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginTop: 4,
  },
  warnText: {
    fontSize: typography.sm,
    fontWeight: "600",
    lineHeight: 18,
  },
  hintText: {
    fontSize: typography.xs,
    lineHeight: 16,
    marginTop: 6,
  },
  cancelBtn: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: "center",
  },
  cancelBtnText: {
    fontWeight: "600",
  },
  surpriseRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginTop: 8,
  },
});
