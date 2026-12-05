import React from "react";
import {
  Modal,
  View,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  type StyleProp,
  type ViewStyle,
} from "react-native";

export type MobileModalPresentation = "sheet" | "center";

export interface MobileModalProps {
  visible: boolean;
  /**
   * Called for outside tap (when dismissible) and Android back.
   * Soft-asks / confirmations that must stay open until a button is pressed
   * should pass a no-op, or map Android back to an explicit choice (e.g. Not now).
   */
  onRequestClose: () => void;
  /** Called after the native Modal finishes dismissing (iOS). */
  onDismiss?: () => void;
  /**
   * Ordinary modals: true (outside tap dismisses).
   * Confirmations / permission prompts: false.
   * Default true.
   */
  dismissible?: boolean;
  presentation?: MobileModalPresentation;
  overlayColor?: string;
  contentStyle?: StyleProp<ViewStyle>;
  keyboardAvoiding?: boolean;
  statusBarTranslucent?: boolean;
  dismissAccessibilityLabel?: string;
  children: React.ReactNode;
}

const DEFAULT_OVERLAY: Record<MobileModalPresentation, string> = {
  sheet: "rgba(0, 0, 0, 0.55)",
  center: "rgba(0, 0, 0, 0.5)",
};

/**
 * Shared mobile modal/sheet shell. Ordinary modals dismiss on outside tap and
 * Android back via onRequestClose. Pass dismissible={false} for confirmations
 * and permission prompts (no outside dismiss). Callers that need “ask before
 * closing” should pass an onRequestClose that asks when dirty.
 */
export function MobileModal({
  visible,
  onRequestClose,
  onDismiss,
  dismissible = true,
  presentation = "sheet",
  overlayColor,
  contentStyle,
  keyboardAvoiding = presentation === "sheet",
  statusBarTranslucent = presentation === "sheet",
  dismissAccessibilityLabel = "Dismiss",
  children,
}: MobileModalProps) {
  const overlayBg = overlayColor ?? DEFAULT_OVERLAY[presentation];
  const isSheet = presentation === "sheet";

  const dismissControl = dismissible ? (
    <TouchableOpacity
      style={isSheet ? styles.dismiss : StyleSheet.absoluteFill}
      activeOpacity={1}
      onPress={onRequestClose}
      accessibilityRole="button"
      accessibilityLabel={dismissAccessibilityLabel}
    />
  ) : isSheet ? (
    <View style={styles.dismiss} />
  ) : null;

  const body = (
    <>
      {dismissControl}
      {isSheet ? (
        <View style={contentStyle}>{children}</View>
      ) : (
        <View style={[styles.centerContent, contentStyle]}>{children}</View>
      )}
    </>
  );

  return (
    <Modal
      visible={visible}
      animationType={isSheet ? "slide" : "fade"}
      transparent
      statusBarTranslucent={statusBarTranslucent}
      onRequestClose={onRequestClose}
      onDismiss={onDismiss}
    >
      {keyboardAvoiding ? (
        <KeyboardAvoidingView
          style={[
            styles.overlay,
            isSheet ? styles.sheetOverlay : styles.centerOverlay,
            { backgroundColor: overlayBg },
          ]}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          {body}
        </KeyboardAvoidingView>
      ) : (
        <View
          style={[
            styles.overlay,
            isSheet ? styles.sheetOverlay : styles.centerOverlay,
            { backgroundColor: overlayBg },
          ]}
        >
          {body}
        </View>
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
  },
  sheetOverlay: {
    justifyContent: "flex-end",
  },
  centerOverlay: {
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  dismiss: {
    flex: 1,
  },
  centerContent: {
    width: "100%",
    maxWidth: 400,
    zIndex: 1,
  },
});
