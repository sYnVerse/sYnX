import { useCallback, useState, type FormEvent } from "react";
import {
  SIGN_OUT_CANCEL_LABEL,
  SIGN_OUT_CONFIRM_LABEL,
  SIGN_OUT_UNSAVED_TITLE,
  formatSignOutDraftWarning,
} from "@synx/shared";
import { WebModal } from "~/components/WebModal";
import {
  countWebRecoveredDraftsForSignOut,
  purgeWebRecoveredDraftsOnSignOut,
} from "~/features/list/hooks/useEditTaskBatchSave";

export interface PendingWebSignOut {
  all: boolean;
  draftCount: number;
  form: HTMLFormElement | null;
}

export function useSignOutConfirm(userId?: string) {
  const [pendingSignOut, setPendingSignOut] = useState<PendingWebSignOut | null>(null);

  const handleSignOutSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>, options?: { all?: boolean }) => {
      const all = Boolean(options?.all);
      const draftCount = countWebRecoveredDraftsForSignOut({ userId, all });
      if (draftCount > 0) {
        event.preventDefault();
        setPendingSignOut({
          all,
          draftCount,
          form: event.currentTarget,
        });
        return;
      }
      purgeWebRecoveredDraftsOnSignOut({ userId, all });
    },
    [userId]
  );

  const cancelSignOut = useCallback(() => {
    setPendingSignOut(null);
  }, []);

  const confirmSignOut = useCallback(() => {
    if (!pendingSignOut) return;
    const { all, form } = pendingSignOut;
    purgeWebRecoveredDraftsOnSignOut({ userId, all });
    setPendingSignOut(null);
    if (form && typeof form.submit === "function") {
      form.submit();
    }
  }, [pendingSignOut, userId]);

  return {
    pendingSignOut,
    handleSignOutSubmit,
    cancelSignOut,
    confirmSignOut,
  };
}

export function SignOutConfirmModal({
  pendingSignOut,
  onCancel,
  onConfirm,
}: {
  pendingSignOut: PendingWebSignOut | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <WebModal
      open={Boolean(pendingSignOut)}
      onRequestClose={onCancel}
      dismissible={false}
      role="dialog"
      aria-modal={true}
      aria-labelledby="sign-out-unsaved-title"
      zIndexClassName="z-[60]"
      panelClassName="max-w-sm w-full p-6"
    >
      <h3
        id="sign-out-unsaved-title"
        className="text-base font-bold text-slate-100 font-display"
      >
        {SIGN_OUT_UNSAVED_TITLE}
      </h3>
      <p className="mt-2 text-xs text-slate-300 leading-relaxed">
        {pendingSignOut ? formatSignOutDraftWarning(pendingSignOut.draftCount) : ""}
      </p>
      <div className="mt-5 flex items-center justify-end gap-2">
        <button
          type="button"
          data-testid="sign-out-cancel-btn"
          onClick={onCancel}
          className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] transition-colors cursor-pointer"
        >
          {SIGN_OUT_CANCEL_LABEL}
        </button>
        <button
          type="button"
          data-testid="sign-out-confirm-btn"
          onClick={onConfirm}
          className="px-3.5 py-2 rounded-xl text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 transition-colors cursor-pointer"
        >
          {SIGN_OUT_CONFIRM_LABEL}
        </button>
      </div>
    </WebModal>
  );
}
