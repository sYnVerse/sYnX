import { WebModal } from "./WebModal";

export interface UnsavedChangesModalProps {
  open: boolean;
  title?: string;
  message?: string;
  onCancel: () => void;
  onDiscard: () => void;
  /** Optional save path (Profile-style). When omitted, only Cancel / Discard are shown. */
  onSave?: () => void;
  saveLabel?: string;
}

/**
 * Explicit-choice confirmation used when an ordinary modal with unsaved input
 * is dismissed. Mirrors Profile’s unsaved-settings prompt.
 */
export function UnsavedChangesModal({
  open,
  title = "Unsaved changes",
  message = "You have unsaved changes. Would you like to discard them before closing?",
  onCancel,
  onDiscard,
  onSave,
  saveLabel = "Save Changes",
}: UnsavedChangesModalProps) {
  return (
    <WebModal
      open={open}
      onRequestClose={onCancel}
      dismissible={false}
      blur="md"
      zIndexClassName="z-[60]"
      panelClassName="max-w-md w-full p-6"
      role="dialog"
      aria-modal="true"
    >
      <h3 className="text-base font-bold text-slate-100 font-display mb-2">{title}</h3>
      <p className="text-xs text-slate-400 mb-6">{message}</p>
      <div className="flex flex-col sm:flex-row gap-2 justify-end">
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 bg-white/[0.05] hover:bg-white/[0.1] transition-colors cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onDiscard}
          className="px-4 py-2 rounded-xl text-xs font-semibold text-rose-300 bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/30 transition-colors cursor-pointer"
        >
          Discard
        </button>
        {onSave ? (
          <button
            type="button"
            onClick={onSave}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-white bg-themeAccentFrom hover:bg-themeAccentTo shadow-md transition-colors cursor-pointer"
          >
            {saveLabel}
          </button>
        ) : null}
      </div>
    </WebModal>
  );
}
