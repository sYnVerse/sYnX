import { showAppAlert } from "./appAlert";

/**
 * Ask before discarding unsaved modal input (Settings-tab pattern).
 * If not dirty, closes immediately.
 */
export function confirmDiscardIfNeeded(
  isDirty: boolean,
  onClose: () => void,
  options?: {
    title?: string;
    message?: string;
  }
): void {
  if (!isDirty) {
    onClose();
    return;
  }
  showAppAlert(
    options?.title ?? "Unsaved changes",
    options?.message ?? "You have unsaved changes. Discard them?",
    [
      { text: "Cancel", style: "cancel" },
      { text: "Discard", style: "destructive", onPress: onClose },
    ]
  );
}
