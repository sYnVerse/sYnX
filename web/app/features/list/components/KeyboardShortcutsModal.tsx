import { WebModal } from "~/components/WebModal";

export interface KeyboardShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_ITEMS: ReadonlyArray<{
  keys: readonly string[];
  description: string;
}> = [
  { keys: ["⌘K", "Ctrl+K"], description: "Open quick switcher & cross-list search" },
  { keys: ["/"], description: "Focus task search" },
  { keys: ["n", "c"], description: "Focus quick-add task input" },
  { keys: ["j", "k"], description: "Navigate visible tasks (next / previous)" },
  { keys: ["?"], description: "Toggle keyboard shortcuts cheat sheet" },
  { keys: ["Esc"], description: "Close open dialog" },
];

/**
 * Accessible cheat-sheet modal listing global Web keyboard shortcuts.
 */
export function KeyboardShortcutsModal({
  open,
  onClose,
}: KeyboardShortcutsModalProps) {
  return (
    <WebModal
      open={open}
      onRequestClose={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="keyboard-shortcuts-title"
      panelClassName="max-w-md w-full p-6"
    >
      <div className="flex items-center justify-between gap-3 mb-4">
        <div>
          <h2
            id="keyboard-shortcuts-title"
            className="text-base font-bold text-slate-100"
          >
            Keyboard shortcuts
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Active when not typing in a text field or modal.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close keyboard shortcuts"
          className="text-slate-400 hover:text-slate-200 rounded-lg p-1.5 hover:bg-white/[0.06] transition-colors cursor-pointer"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <ul className="space-y-2.5" data-testid="keyboard-shortcuts-list">
        {SHORTCUT_ITEMS.map((item) => (
          <li
            key={item.description}
            className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.03] border border-white/[0.06] px-3.5 py-2.5"
          >
            <span className="text-xs text-slate-200">{item.description}</span>
            <span className="flex items-center gap-1.5 shrink-0">
              {item.keys.map((keyLabel, idx) => (
                <span key={keyLabel} className="flex items-center gap-1.5">
                  {idx > 0 && (
                    <span className="text-[10px] text-slate-500">or</span>
                  )}
                  <kbd className="inline-flex items-center justify-center min-w-[1.5rem] px-1.5 py-0.5 text-[11px] font-mono font-semibold text-slate-200 bg-slate-900 border border-white/15 rounded-md shadow-sm">
                    {keyLabel}
                  </kbd>
                </span>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </WebModal>
  );
}
