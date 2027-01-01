import React, { useEffect, useId, useSyncExternalStore } from 'react';
import {
  Modal,
  View,
  TouchableOpacity,
  StyleSheet,
  KeyboardAvoidingView,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

export type MobileModalPresentation = 'sheet' | 'center';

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
  /**
   * Internal flag used by the root AppAlertModal host so it does not register
   * itself in the active-modal stack or render a nested alert overlay.
   */
  isAlertHost?: boolean;
  children: React.ReactNode;
}

const DEFAULT_OVERLAY: Record<MobileModalPresentation, string> = {
  sheet: 'rgba(0, 0, 0, 0.55)',
  center: 'rgba(0, 0, 0, 0.5)',
};

const activeModalStack: string[] = [];
const activeModalListeners = new Set<() => void>();
let activeModalSnapshot: string | null = null;
let alertOverlayComponent: React.ComponentType | null = null;
let alertBackInterceptor: (() => boolean) | null = null;

function notifyActiveModals(): void {
  const nextTop =
    activeModalStack.length > 0 ? activeModalStack[activeModalStack.length - 1] : null;
  if (nextTop !== activeModalSnapshot) {
    activeModalSnapshot = nextTop;
    for (const listener of activeModalListeners) {
      listener();
    }
  }
}

function registerActiveModal(id: string): void {
  if (!activeModalStack.includes(id)) {
    activeModalStack.push(id);
    notifyActiveModals();
  }
}

function unregisterActiveModal(id: string): void {
  const idx = activeModalStack.indexOf(id);
  if (idx !== -1) {
    activeModalStack.splice(idx, 1);
    notifyActiveModals();
  }
}

function subscribeActiveModals(listener: () => void): () => void {
  activeModalListeners.add(listener);
  return () => {
    activeModalListeners.delete(listener);
  };
}

export function getTopActiveMobileModalId(): string | null {
  return activeModalSnapshot;
}

export function useHasActiveMobileModal(): boolean {
  const topId = useSyncExternalStore(
    subscribeActiveModals,
    getTopActiveMobileModalId,
    getTopActiveMobileModalId,
  );
  return topId !== null;
}

/**
 * Registers the in-app alert overlay renderer (and optional Android back
 * interceptor) so AppAlertModal can avoid a circular import with MobileModal
 * while letting the topmost visible modal host active alerts (preventing iOS
 * native <Modal> stacking).
 */
export function registerMobileModalAlertOverlay(
  component: React.ComponentType | null,
  onRequestCloseInterceptor?: (() => boolean) | null,
): void {
  alertOverlayComponent = component;
  if (onRequestCloseInterceptor !== undefined) {
    alertBackInterceptor = onRequestCloseInterceptor;
  }
}

/**
 * Registers a visible modal in the active-modal stack, intercepts Android back
 * (`onRequestClose`) while an alert overlay is active on top, and returns the
 * overlay component to render inside the modal tree when this modal is topmost.
 */
export function useActiveMobileModalHost(
  visible: boolean,
  onRequestClose: () => void,
  isAlertHost = false,
): {
  AlertOverlay: React.ComponentType | null;
  handleRequestClose: () => void;
} {
  const modalId = useId();
  const topActiveModalId = useSyncExternalStore(
    subscribeActiveModals,
    getTopActiveMobileModalId,
    getTopActiveMobileModalId,
  );

  useEffect(() => {
    if (isAlertHost || !visible) {
      unregisterActiveModal(modalId);
      return undefined;
    }
    registerActiveModal(modalId);
    return () => {
      unregisterActiveModal(modalId);
    };
  }, [isAlertHost, visible, modalId]);

  const isTopActiveModal = !isAlertHost && visible && topActiveModalId === modalId;
  const AlertOverlay = isTopActiveModal ? alertOverlayComponent : null;

  const handleRequestClose =
    isTopActiveModal && alertBackInterceptor
      ? () => {
          if (alertBackInterceptor?.()) {
            return;
          }
          onRequestClose();
        }
      : onRequestClose;

  return { AlertOverlay, handleRequestClose };
}

export function resetActiveMobileModalsForTest(): void {
  activeModalStack.length = 0;
  notifyActiveModals();
}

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
  presentation = 'sheet',
  overlayColor,
  contentStyle,
  keyboardAvoiding = presentation === 'sheet',
  statusBarTranslucent = presentation === 'sheet',
  dismissAccessibilityLabel = 'Dismiss',
  isAlertHost = false,
  children,
}: MobileModalProps) {
  const { AlertOverlay, handleRequestClose } = useActiveMobileModalHost(
    visible,
    onRequestClose,
    isAlertHost,
  );

  const overlayBg = overlayColor ?? DEFAULT_OVERLAY[presentation];
  const isSheet = presentation === 'sheet';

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
        <View style={[styles.sheetContent, contentStyle]}>{children}</View>
      ) : (
        <View style={[styles.centerContent, contentStyle]}>{children}</View>
      )}
      {AlertOverlay ? <AlertOverlay /> : null}
    </>
  );

  return (
    <Modal
      visible={visible}
      animationType={isSheet ? 'slide' : 'fade'}
      transparent
      statusBarTranslucent={statusBarTranslucent}
      navigationBarTranslucent={statusBarTranslucent}
      onRequestClose={handleRequestClose}
      onDismiss={onDismiss}
    >
      {keyboardAvoiding ? (
        <KeyboardAvoidingView
          style={[
            styles.overlay,
            isSheet ? styles.sheetOverlay : styles.centerOverlay,
            { backgroundColor: overlayBg },
          ]}
          behavior="padding"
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
    justifyContent: 'flex-end',
  },
  centerOverlay: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  dismiss: {
    flex: 1,
  },
  sheetContent: {
    overflow: 'hidden',
  },
  centerContent: {
    width: '100%',
    maxWidth: 400,
    zIndex: 1,
  },
});
