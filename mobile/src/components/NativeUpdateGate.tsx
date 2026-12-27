import React from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Linking,
  Platform,
  Modal,
} from "react-native";
import { AlertTriangle, Download } from "lucide-react-native";
import * as Haptics from "expo-haptics";
import { useTheme } from "../context/ThemeContext";
import {
  getUpdateState,
  subscribeUpdateState,
  getNativeUpdateOpenAction,
  type UpdateState,
} from "../services/updates";
import { typography, spacing } from "../theme/theme";
import { showAppAlert } from "../utils/appAlert";
import { useActiveMobileModalHost } from "./MobileModal";

interface NativeUpdateGateProps {
  /** Optional override for update state (primarily for unit testing) */
  testUpdateState?: UpdateState;
}

/**
 * Full-screen, non-dismissable update gate shown before the main app is usable
 * when the installed native build is below the minimum floor.
 */
export const NativeUpdateGate: React.FC<NativeUpdateGateProps> = ({ testUpdateState }) => {
  const { theme, hapticsEnabled } = useTheme();
  const [liveState, setLiveState] = React.useState<UpdateState>(getUpdateState());

  React.useEffect(() => {
    if (testUpdateState) return;
    return subscribeUpdateState(setLiveState);
  }, [testUpdateState]);

  const updateState = testUpdateState || liveState;
  const native = updateState.nativeUpdate;
  const visible = Boolean(native.isUpdateRequired && native.isBlocking);
  const { AlertOverlay, handleRequestClose } = useActiveMobileModalHost(visible, () => {
    // Non-dismissable: ignore Android back
  });

  const handleOpenDownload = async () => {
    if (hapticsEnabled && Platform.OS !== "web") {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    }

    const action = getNativeUpdateOpenAction(native, {
      platform: Platform.OS,
      channel: updateState.channel,
    });

    if (action.type === "message") {
      showAppAlert("Update required", action.message);
      return;
    }

    let opened = false;
    for (const url of action.urls) {
      try {
        await Linking.openURL(url);
        opened = true;
        break;
      } catch (err) {
        console.warn("[updates] Could not open update URL:", url, err);
      }
    }

    if (!opened) {
      showAppAlert(
        "Update required",
        Platform.OS === "ios"
          ? "Could not open the App Store link. Please update sYnX from the App Store."
          : "Could not open the update link. Please install the latest sYnX build from your maintainer."
      );
    }
  };

  if (!visible) {
    return null;
  }

  const warningColor = "#d97706";
  const warningBg = "rgba(217, 119, 6, 0.12)";

  return (
    <Modal
      visible
      animationType="fade"
      presentationStyle="fullScreen"
      statusBarTranslucent
      onRequestClose={handleRequestClose}
    >
      <View
        style={[styles.gate, { backgroundColor: theme.bg }]}
        accessibilityRole="alert"
        accessibilityLabel="Native update required"
        testID="native-update-gate"
      >
        <View style={[styles.iconWrap, { backgroundColor: warningBg }]}>
          <AlertTriangle size={40} color={warningColor} />
        </View>
        <Text style={[styles.title, { color: theme.textPrimary }]}>Update required</Text>
        <Text style={[styles.message, { color: theme.textSecondary }]}>
          {native.message ||
            "A newer native build of sYnX is required. Please install the latest app update to continue."}
        </Text>
        <TouchableOpacity
          style={[styles.button, { backgroundColor: warningColor }]}
          onPress={() => {
            void handleOpenDownload();
          }}
          accessibilityRole="button"
          accessibilityLabel="Install native update"
          testID="native-update-gate-install"
        >
          <Download size={18} color="#FFFFFF" />
          <Text style={styles.buttonText}>Install update</Text>
        </TouchableOpacity>
      </View>
      {AlertOverlay ? <AlertOverlay /> : null}
    </Modal>
  );
};

const styles = StyleSheet.create({
  gate: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: spacing.xl,
  },
  iconWrap: {
    width: 80,
    height: 80,
    borderRadius: 40,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: spacing.lg,
  },
  title: {
    fontSize: typography.xl,
    fontWeight: "700",
    textAlign: "center",
    marginBottom: spacing.sm,
  },
  message: {
    fontSize: typography.sm,
    textAlign: "center",
    lineHeight: 22,
    marginBottom: spacing.xl,
    maxWidth: 360,
  },
  button: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
    borderRadius: 12,
  },
  buttonText: {
    color: "#FFFFFF",
    fontSize: typography.sm,
    fontWeight: "700",
  },
});
