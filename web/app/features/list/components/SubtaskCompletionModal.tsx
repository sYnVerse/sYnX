import { formatSubtaskCompletionPrompt, type SubtaskCompletionAction } from "@synx/shared";
import { WebModal } from "~/components/WebModal";
import type { SubtaskPromptState } from "../hooks/useSubtaskCompletionPrompt";

interface SubtaskCompletionModalProps {
  prompt: SubtaskPromptState | null;
  titleOverride?: string;
  onConfirm: (action: SubtaskCompletionAction) => void;
  onCancel: () => void;
}

export function SubtaskCompletionModal({
  prompt,
  titleOverride,
  onConfirm,
  onCancel,
}: SubtaskCompletionModalProps) {
  const copy = prompt
    ? formatSubtaskCompletionPrompt(prompt.incompleteCount, prompt.pendingDeleteCount ?? 0)
    : null;

  return (
    <WebModal
      open={!!prompt && !!copy}
      onRequestClose={onCancel}
      dismissible={false}
      blur="md"
      zIndexClassName="z-[60]"
      panelClassName="max-w-md w-full p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="subtask-completion-prompt-title"
    >
      {copy ? (
        <>
          <h3
            id="subtask-completion-prompt-title"
            className="text-base font-bold text-slate-100 font-display mb-2"
          >
            {titleOverride ?? copy.title}
          </h3>
          <p className="text-xs text-slate-400 mb-6 leading-relaxed">{copy.message}</p>
          <div className="flex flex-col sm:flex-row gap-2 justify-end">
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 bg-white/[0.05] hover:bg-white/[0.1] transition-colors cursor-pointer"
            >
              {copy.cancelLabel}
            </button>
            <button
              type="button"
              onClick={() => onConfirm("promote")}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-200 bg-white/[0.08] hover:bg-white/[0.14] border border-white/10 transition-colors cursor-pointer"
            >
              {copy.promoteLabel}
            </button>
            <button
              type="button"
              onClick={() => onConfirm("complete")}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-white bg-themeAccentFrom hover:bg-themeAccentTo shadow-md transition-colors cursor-pointer"
            >
              {copy.completeLabel}
            </button>
          </div>
        </>
      ) : null}
    </WebModal>
  );
}
