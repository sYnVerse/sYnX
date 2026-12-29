import { useEffect, type ReactNode } from 'react';

export type WebModalVariant = 'list' | 'calendar';
export type WebModalLayout = 'center' | 'scroll';

export interface WebModalProps {
  open: boolean;
  /** Called for outside click and Escape when those are enabled. */
  onRequestClose: () => void;
  /**
   * Ordinary modals: true (outside click + Escape dismiss).
   * Confirmations / permission prompts: false (must pick a button).
   * Default true.
   */
  dismissible?: boolean;
  /** When false, Escape does not dismiss even if dismissible. Default true. */
  closeOnEscape?: boolean;
  variant?: WebModalVariant;
  layout?: WebModalLayout;
  blur?: 'sm' | 'md';
  zIndexClassName?: string;
  panelClassName?: string;
  asDialog?: boolean;
  role?: 'presentation' | 'dialog';
  'aria-modal'?: boolean | 'true' | 'false';
  'aria-labelledby'?: string;
  children: ReactNode;
}

const VARIANT_SCRIM: Record<WebModalVariant, string> = {
  list: 'bg-slate-950/80',
  calendar: 'bg-black/70',
};

/**
 * Shared web dialog shell. Ordinary modals dismiss on outside click and Escape;
 * pass dismissible={false} for confirmations and permission prompts.
 * Callers that need “ask before closing” should pass an onRequestClose that asks
 * when dirty (same pattern as Profile’s requestCloseProfile).
 */
export function WebModal({
  open,
  onRequestClose,
  dismissible = true,
  closeOnEscape = true,
  variant = 'list',
  layout = 'center',
  blur = 'sm',
  zIndexClassName = 'z-50',
  panelClassName = 'max-w-md w-full p-6',
  asDialog = false,
  role = 'presentation',
  'aria-modal': ariaModal,
  'aria-labelledby': ariaLabelledBy,
  children,
}: WebModalProps) {
  useEffect(() => {
    if (!open || !dismissible || !closeOnEscape) return undefined;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onRequestClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, dismissible, closeOnEscape, onRequestClose]);

  if (!open) return null;

  const blurClass = blur === 'md' ? 'backdrop-blur-md' : 'backdrop-blur-sm';
  const layoutClass =
    layout === 'scroll'
      ? 'flex justify-center overflow-y-auto'
      : 'flex items-center justify-center';
  const isDialog = asDialog || role === 'dialog';
  const content = (
    <>
      {dismissible ? (
        <button
          type="button"
          aria-label="Dismiss"
          onClick={onRequestClose}
          className="absolute inset-0 cursor-pointer"
        />
      ) : null}
      <div
        className={`relative z-10 bg-slate-900 border border-white/10 rounded-2xl shadow-2xl overflow-hidden ${
          layout === 'scroll' ? 'my-auto' : ''
        } ${panelClassName}`}
      >
        {children}
      </div>
    </>
  );

  if (isDialog) {
    return (
      <dialog
        open
        aria-modal={ariaModal}
        aria-labelledby={ariaLabelledBy}
        className={`fixed inset-0 w-full h-full m-0 border-0 text-inherit max-w-none max-h-none ${VARIANT_SCRIM[variant]} ${blurClass} ${zIndexClassName} ${layoutClass} p-4 transition-all duration-300`}
      >
        {content}
      </dialog>
    );
  }

  return (
    <div
      role={role}
      aria-modal={ariaModal}
      aria-labelledby={ariaLabelledBy}
      className={`fixed inset-0 ${VARIANT_SCRIM[variant]} ${blurClass} ${zIndexClassName} ${layoutClass} p-4 transition-all duration-300`}
    >
      {content}
    </div>
  );
}
