import { WebModal } from '~/components/WebModal';

export interface BulkDeleteSummary {
  totalCount: number;
  directDeleteCount: number;
  requestDeleteCount: number;
  parentWithSubtasksCount: number;
}

interface BulkDeleteConfirmModalProps {
  open: boolean;
  summary: BulkDeleteSummary | null;
  isSubmitting?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function BulkDeleteConfirmModal({
  open,
  summary,
  isSubmitting = false,
  onConfirm,
  onCancel,
}: BulkDeleteConfirmModalProps) {
  if (!summary) return null;

  const { totalCount, directDeleteCount, requestDeleteCount, parentWithSubtasksCount } = summary;

  const title =
    directDeleteCount === 0 && requestDeleteCount > 0
      ? `Request deletion of ${totalCount} ${totalCount === 1 ? 'task' : 'tasks'}?`
      : `Delete ${totalCount} ${totalCount === 1 ? 'task' : 'tasks'}?`;

  return (
    <WebModal
      open={open}
      onRequestClose={onCancel}
      dismissible={!isSubmitting}
      blur="md"
      zIndexClassName="z-[60]"
      panelClassName="max-w-md w-full p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-delete-confirm-title"
      data-testid="bulk-delete-confirm-modal"
    >
      <h3
        id="bulk-delete-confirm-title"
        className="text-base font-bold text-slate-100 font-display mb-2"
      >
        {title}
      </h3>
      <div className="space-y-2 text-xs text-slate-300 mb-5 leading-relaxed">
        {directDeleteCount > 0 && requestDeleteCount > 0 ? (
          <p>
            <span className="font-semibold text-rose-300">
              {directDeleteCount} {directDeleteCount === 1 ? 'task' : 'tasks'}
            </span>{' '}
            will be deleted, and{' '}
            <span className="font-semibold text-amber-300">
              {requestDeleteCount} {requestDeleteCount === 1 ? 'task' : 'tasks'}
            </span>{' '}
            will send delete requests to the list owner for approval. You will have 5 seconds to
            undo this action before anything is sent.
          </p>
        ) : requestDeleteCount > 0 ? (
          <p>
            Delete requests for{' '}
            <span className="font-semibold text-amber-300">
              {requestDeleteCount} {requestDeleteCount === 1 ? 'task' : 'tasks'}
            </span>{' '}
            will be sent to the list owner for approval. You will have 5 seconds to undo this action
            before anything is sent.
          </p>
        ) : (
          <p>
            You will have 5 seconds to undo this action before the selected{' '}
            {totalCount === 1 ? 'task is' : 'tasks are'} permanently removed.
          </p>
        )}

        {parentWithSubtasksCount > 0 && (
          <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-200">
            {parentWithSubtasksCount}{' '}
            {parentWithSubtasksCount === 1
              ? 'selected task has subtasks that will also be deleted.'
              : 'selected tasks have subtasks that will also be deleted.'}
          </p>
        )}
      </div>

      <div className="flex flex-col-reverse sm:flex-row gap-2 justify-end">
        <button
          type="button"
          disabled={isSubmitting}
          onClick={onCancel}
          data-testid="bulk-delete-cancel"
          className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-50 transition-colors cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={isSubmitting}
          onClick={onConfirm}
          data-testid="bulk-delete-confirm"
          className="px-4 py-2 rounded-xl text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-50 shadow-md transition-colors cursor-pointer"
        >
          {directDeleteCount === 0 && requestDeleteCount > 0
            ? requestDeleteCount === 1
              ? 'Send delete request'
              : 'Send delete requests'
            : 'Delete'}
        </button>
      </div>
    </WebModal>
  );
}
