import {
  SIGN_OUT_CANCEL_LABEL,
  SIGN_OUT_CONFIRM_LABEL,
  SIGN_OUT_UNSAVED_TITLE,
  formatSignOutDraftWarning,
} from "../shared";
import { showAppAlert } from "../utils/appAlert";
import { countNonExpiredRecoveredDrafts } from "./recoveredDraftStorage";

export interface ConfirmSignOutWithDraftWarningOptions {
  userId?: string;
  all?: boolean;
  onConfirm: () => void | Promise<void>;
  onNoDrafts: () => void | Promise<void>;
}

/**
 * Checks whether the signing-out account(s) have non-expired recovered task
 * drafts; if so, asks the user before signing out (which would discard them).
 * Otherwise proceeds with the standard sign-out flow.
 */
export async function confirmSignOutWithDraftWarning({
  userId,
  all = false,
  onConfirm,
  onNoDrafts,
}: ConfirmSignOutWithDraftWarningOptions): Promise<void> {
  const count = await countNonExpiredRecoveredDrafts({ userId, all });
  if (count <= 0) {
    await onNoDrafts();
    return;
  }

  showAppAlert(
    SIGN_OUT_UNSAVED_TITLE,
    formatSignOutDraftWarning(count),
    [
      { text: SIGN_OUT_CANCEL_LABEL, style: "cancel" },
      {
        text: SIGN_OUT_CONFIRM_LABEL,
        style: "destructive",
        onPress: () => {
          void onConfirm();
        },
      },
    ],
  );
}
