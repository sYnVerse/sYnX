import React from "react";
import { View, Text, TouchableOpacity, StyleSheet, Linking, Platform } from "react-native";
import { AlertTriangle, X } from "lucide-react-native";
import * as Haptics from "expo-haptics";
import { useTheme } from "../context/ThemeContext";
import {
  getUpdateState,
  subscribeUpdateState,
  dismissNativeUpdatePrompt,
  getNativeUpdateOpenAction,
  type UpdateState,
} from "../services/updates";
import { typography, spacing } from "../theme/theme";
import { showAppAlert } from "../utils/appAlert";

interface NativeUpdateBannerProps {
  /** Optional override for update state (primarily for unit testing) */
  testUpdateState?: UpdateState;
}

/**
 * Dismissible banner for optional native updates (at/above the minimum floor but
 * behind the latest build). Hard blocks use NativeUpdateGate instead.
 */
export const NativeUpdateBanner: React.FC<NativeUpdateBannerProps> = ({ testUpdateState }) => {
  const { theme, hapticsEnabled } = useTheme();
  const [liveState, setLiveState] = React.useState<UpdateState>(getUpdateState());

  React.useEffect(() => {
    if (testUpdateState) return;
    return subscribeUpdateState(setLiveState);
  }, [testUpdateState]);

  const updateState = testUpdateState || liveState;
  const native = updateState.nativeUpdate;

  // Blocking updates are handled by the full-screen gate.
  if (!native.isUpdateRequired || native.isBlocking) {
    return null;
  }

  if (native.isDismissed) {
    return null;
  }

  const handleOpenDownload = async () => {
    if (hapticsEnabled && Platform.OS !== "web") {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }

    const action = getNativeUpdateOpenAction(native, {
      platform: Platform.OS,
      channel: updateState.channel,
    });

    if (action.type === "message") {
      showAppAlert("Update available", action.message);
      return;
    }

    let opened = false;
    for (const url of action.urls) {
      try {
        await Linking.openURL(url);
        opened = true;
        break;
      } catch (err) {
        console.warn("[updates] Could not open download URL:", url, err);
      }
    }

    if (!opened) {
      showAppAlert(
        "Update available",
        "Could not open the update link. Please install the latest sYnX build from your maintainer."
      );
    }
  };

  const handleDismiss = () => {
    if (hapticsEnabled && Platform.OS !== "web") {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    dismissNativeUpdatePrompt().catch(() => {});
  };

  const warningColor = "#d97706";
  const warningBg = "rgba(217, 119, 6, 0.12)";
  const warningBorder = "rgba(217, 119, 6, 0.35)";

  return (
    <View
      style={[
        styles.banner,
        {
          backgroundColor: warningBg,
          borderColor: warningBorder,
        },
      ]}
      accessibilityRole="alert"
      accessibilityLabel="Native update available"
      testID="native-update-banner"
    >
      <View style={styles.contentWrap}>
        <AlertTriangle size={18} color={warningColor} style={styles.icon} />
        <View style={styles.textWrap}>
          <Text style={[styles.bannerTitle, { color: warningColor }]}>Update Available</Text>
          <Text style={[styles.bannerMessage, { color: theme.textPrimary }]} numberOfLines={2}>
            {native.message ||
              "A newer native build of sYnX is available. Update when you can to keep receiving the latest fixes."}
          </Text>
        </View>
      </View>
      <View style={styles.actionsWrap}>
        <TouchableOpacity
          style={[styles.actionBtn, { backgroundColor: warningColor }]}
          onPress={() => {
            void handleOpenDownload();
          }}
          accessibilityRole="button"
          accessibilityLabel="Update now"
          testID="native-update-banner-update"
        >
          <Text style={styles.actionBtnText}>Update</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.dismissBtn, { borderColor: warningBorder }]}
          onPress={handleDismiss}
          accessibilityRole="button"
          accessibilityLabel="Dismiss update notification"
          testID="native-update-banner-dismiss"
        >
          <X size={14} color={theme.textMuted} />
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  banner: {
    marginHorizontal: spacing.md,
    marginTop: spacing.xs,
    marginBottom: spacing.xs,
    padding: spacing.sm,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  contentWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
  },
  icon: {
    marginTop: 2,
    flexShrink: 0,
  },
  textWrap: {
    flex: 1,
  },
  bannerTitle: {
    fontSize: typography.sm,
    fontWeight: "700",
    marginBottom: 2,
  },
  bannerMessage: {
    fontSize: typography.xs,
    lineHeight: 16,
  },
  actionsWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    flexShrink: 0,
  },
  actionBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  actionBtnText: {
    color: "#FFFFFF",
    fontSize: typography.xs,
    fontWeight: "700",
  },
  dismissBtn: {
    padding: 6,
    borderRadius: 8,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
  },
});
