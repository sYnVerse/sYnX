import React, { useEffect, useRef, useSyncExternalStore } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../context/ThemeContext";
import { MIN_TOUCH_TARGET, spacing, typography } from "../theme/theme";
import {
  dismissCurrentAppAlert,
  getCurrentAppAlert,
  selectAppAlertButton,
  subscribeAppAlert,
  type AppAlertButton,
} from "../utils/appAlert";
import { getCenteredModalLayout } from "../utils/centeredModalLayout";
import { MobileModal } from "./MobileModal";

const LONG_BUTTON_LABEL_THRESHOLD = 14;
const MIN_ALERT_HEIGHT = 156;

export const AppAlertModal: React.FC = () => {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const alert = useSyncExternalStore(
    subscribeAppAlert,
    getCurrentAppAlert,
    getCurrentAppAlert
  );

  useEffect(() => {
    scrollViewRef.current?.scrollTo?.({ y: 0, animated: false });
  }, [alert]);

  const layout = getCenteredModalLayout({
    windowHeight,
    insetTop: insets.top,
    insetBottom: insets.bottom,
  });

  const handleRequestClose = () => {
    if (!alert || !alert.cancelable) return;
    dismissCurrentAppAlert(true);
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
      dismissible={alert?.cancelable ?? true}
      statusBarTranslucent
      onRequestClose={handleRequestClose}
      contentStyle={[
        styles.centerContent,
        {
          maxHeight: layout.maxHeight,
          marginTop: layout.marginTop,
          marginBottom: layout.marginBottom,
        },
      ]}
    >
      {alert ? (
        <View
          style={[
            styles.card,
            {
              backgroundColor: theme.cardBg,
              borderColor: theme.cardBorder,
              minHeight: Math.min(MIN_ALERT_HEIGHT, layout.maxHeight),
              maxHeight: layout.maxHeight,
            },
          ]}
          testID="app-alert-modal"
        >
          <ScrollView
            ref={scrollViewRef}
            style={styles.bodyScroll}
            contentContainerStyle={styles.bodyScrollContent}
            showsVerticalScrollIndicator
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
          </ScrollView>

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
  centerContent: {
    maxWidth: 440,
  },
  card: {
    width: "100%",
    flexShrink: 1,
    justifyContent: "space-between",
    borderRadius: 18,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.sm,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 20,
    elevation: 8,
  },
  bodyScroll: {
    flexShrink: 1,
    flexGrow: 0,
  },
  bodyScrollContent: {
    gap: spacing.sm,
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
    flexShrink: 0,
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
