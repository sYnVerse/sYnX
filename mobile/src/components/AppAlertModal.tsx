import React, { useSyncExternalStore } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useTheme } from "../context/ThemeContext";
import { MIN_TOUCH_TARGET, spacing, typography } from "../theme/theme";
import {
  dismissCurrentAppAlert,
  getCurrentAppAlert,
  selectAppAlertButton,
  subscribeAppAlert,
  type AppAlertButton,
} from "../utils/appAlert";
import { MobileModal } from "./MobileModal";

const LONG_BUTTON_LABEL_THRESHOLD = 14;

export const AppAlertModal: React.FC = () => {
  const { theme } = useTheme();
  const alert = useSyncExternalStore(
    subscribeAppAlert,
    getCurrentAppAlert,
    getCurrentAppAlert
  );

  const handleRequestClose = () => {
    if (!alert || !alert.cancelable) return;
    if (alert.onDismiss) {
      dismissCurrentAppAlert(true);
      return;
    }
    const cancelButton = alert.buttons.find((btn) => btn.style === "cancel");
    if (cancelButton) {
      selectAppAlertButton(cancelButton);
      return;
    }
    dismissCurrentAppAlert(false);
  };

  const useVerticalStack =
    alert !== null &&
    (alert.buttons.length >= 3 ||
      alert.buttons.some(
        (btn) => btn.text.length > LONG_BUTTON_LABEL_THRESHOLD
      ));

  const getButtonStyles = (style: AppAlertButton["style"]) => {
    if (style === "destructive") {
      return {
        container: {
          backgroundColor: `${theme.danger}1A`,
          borderColor: `${theme.danger}44`,
        },
        text: { color: theme.danger },
      };
    }
    if (style === "cancel") {
      return {
        container: {
          backgroundColor: theme.inputBg,
          borderColor: theme.inputBorder,
        },
        text: { color: theme.textSecondary },
      };
    }
    return {
      container: {
        backgroundColor: theme.accent,
        borderColor: theme.accent,
      },
      text: { color: theme.onAccent },
    };
  };

  return (
    <MobileModal
      visible={alert !== null}
      presentation="center"
      dismissible={alert?.cancelable ?? false}
      onRequestClose={handleRequestClose}
    >
      {alert ? (
        <View
          style={[
            styles.card,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
          testID="app-alert-modal"
        >
          <Text
            style={[styles.title, { color: theme.textPrimary }]}
            testID="app-alert-title"
          >
            {alert.title}
          </Text>
          {alert.message ? (
            <Text
              style={[styles.message, { color: theme.textSecondary }]}
              testID="app-alert-message"
            >
              {alert.message}
            </Text>
          ) : null}

          <View
            style={[
              styles.actionsBase,
              useVerticalStack ? styles.actionsVertical : styles.actionsRow,
            ]}
          >
            {alert.buttons.map((button, index) => {
              const btnStyles = getButtonStyles(button.style);
              return (
                <TouchableOpacity
                  key={`${index}-${button.text}`}
                  onPress={() => selectAppAlertButton(button)}
                  style={[
                    styles.button,
                    !useVerticalStack && styles.buttonRowItem,
                    btnStyles.container,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={button.text}
                >
                  <Text style={[styles.buttonText, btnStyles.text]}>
                    {button.text}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      ) : null}
    </MobileModal>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.sm,
    width: "100%",
    maxWidth: 380,
  },
  title: {
    fontSize: typography.lg,
    fontWeight: "700",
  },
  message: {
    fontSize: typography.sm,
    lineHeight: 20,
  },
  actionsBase: {
    marginTop: spacing.xs,
    gap: spacing.xs,
  },
  actionsRow: {
    flexDirection: "row",
  },
  actionsVertical: {
    flexDirection: "column",
  },
  button: {
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonRowItem: {
    flex: 1,
  },
  buttonText: {
    fontSize: typography.sm,
    fontWeight: "700",
    textAlign: "center",
  },
});
