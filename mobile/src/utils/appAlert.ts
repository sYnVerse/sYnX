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
const alertQueue: AppAlertRequest[] = [];
const listeners = new Set<Listener>();

function notify(): void {
  for (const listener of listeners) {
    listener(currentAlert);
  }
}

function advanceAlert(): void {
  currentAlert = alertQueue.shift() ?? null;
  notify();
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
 * Displays an in-app alert modal matching `Alert.alert` ergonomics.
 * Queues additional alerts FIFO if one is already visible.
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
    cancelable: options?.cancelable ?? false,
    onDismiss: options?.onDismiss,
  };

  if (currentAlert === null) {
    currentAlert = request;
    notify();
    return;
  }

  alertQueue.push(request);
}

/**
 * Dismisses the active alert (and advances the queue).
 * Pass `invokeOnDismiss = true` when dismissed via backdrop/back rather than a button.
 */
export function dismissCurrentAppAlert(invokeOnDismiss = false): void {
  if (currentAlert === null) return;
  const dismissed = currentAlert;
  advanceAlert();
  if (invokeOnDismiss) {
    dismissed.onDismiss?.();
  }
}

/**
 * Closes/advances the current alert first, then invokes the selected button's `onPress`
 * so follow-up `showAppAlert` calls inside `onPress` display immediately.
 */
export function selectAppAlertButton(button: AppAlertButton): void {
  if (currentAlert === null) return;
  advanceAlert();
  button.onPress?.();
}

export function resetAppAlertsForTest(): void {
  currentAlert = null;
  alertQueue.length = 0;
  notify();
}
