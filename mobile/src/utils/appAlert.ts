export interface AppAlertButton {
  text: string;
  style?: "default" | "cancel" | "destructive";
  onPress?: () => void;
}

export interface AppAlertOptions {
  cancelable?: boolean;
  onDismiss?: () => void;
}

export interface AppAlertRequest {
  title: string;
  message?: string;
  buttons: AppAlertButton[];
  cancelable: boolean;
  onDismiss?: () => void;
}

type Listener = (alert: AppAlertRequest | null) => void;

let currentAlert: AppAlertRequest | null = null;
const listeners = new Set<Listener>();

function notify(): void {
  for (const listener of listeners) {
    listener(currentAlert);
  }
}

export function getCurrentAppAlert(): AppAlertRequest | null {
  return currentAlert;
}

export function subscribeAppAlert(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Displays an in-app alert modal matching Android `Alert.alert` ergonomics:
 * `cancelable` defaults to `true`, and opening a new alert replaces any active
 * alert while invoking the replaced alert's `onDismiss`.
 */
export function showAppAlert(
  title: string,
  message?: string,
  buttons?: AppAlertButton[],
  options?: AppAlertOptions
): void {
  const resolvedButtons: AppAlertButton[] =
    buttons && buttons.length > 0
      ? buttons
      : [{ text: "OK", style: "default" }];

  const request: AppAlertRequest = {
    title,
    message,
    buttons: resolvedButtons,
    cancelable: options?.cancelable ?? true,
    onDismiss: options?.onDismiss,
  };

  const replaced = currentAlert;
  currentAlert = request;
  notify();
  if (replaced) {
    replaced.onDismiss?.();
  }
}

/**
 * Dismisses the active alert.
 * Pass `invokeOnDismiss = true` when dismissed via backdrop/back rather than a button.
 */
export function dismissCurrentAppAlert(invokeOnDismiss = false): void {
  if (currentAlert === null) return;
  const dismissed = currentAlert;
  currentAlert = null;
  notify();
  if (invokeOnDismiss) {
    dismissed.onDismiss?.();
  }
}

/**
 * Closes the current alert first, then invokes the selected button's `onPress`
 * so follow-up `showAppAlert` calls inside `onPress` display on top without
 * triggering the previous alert's `onDismiss`.
 */
export function selectAppAlertButton(button: AppAlertButton): void {
  if (currentAlert === null) return;
  currentAlert = null;
  notify();
  button.onPress?.();
}

export function resetAppAlertsForTest(): void {
  currentAlert = null;
  notify();
}
