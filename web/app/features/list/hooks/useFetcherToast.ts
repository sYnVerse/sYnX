import { useEffect, useRef } from 'react';
import { useFetcher, type FetcherWithComponents } from 'react-router';

export interface FetcherToastPayload {
  success?: boolean;
  deletedId?: string;
  pendingApproval?: boolean;
  message?: string;
  error?: string;
}

export const EDIT_TASK_BATCH_FETCHER_KEY = 'edit-task-modal-batch';

export const EDIT_TASK_FETCHER_KEYS = {
  batch: EDIT_TASK_BATCH_FETCHER_KEY,
  delete: 'edit-task-modal-delete',
} as const;

/**
 * Surfaces fetcher errors (and optionally collaborator pending-approval notices)
 * once per settled response without triggering synchronous setState warnings in components.
 */
export function useFetcherToast<T extends FetcherToastPayload | undefined>(
  fetcher: FetcherWithComponents<T>,
  onToast: (message: string) => void,
  options?: { surfacePendingApproval?: boolean },
) {
  const surfacePendingApproval = options?.surfacePendingApproval ?? false;
  const onToastRef = useRef(onToast);
  const lastHandledDataRef = useRef<T | undefined>(undefined);

  useEffect(() => {
    onToastRef.current = onToast;
  });

  useEffect(() => {
    if (fetcher.state !== 'idle' || !fetcher.data) return;
    if (lastHandledDataRef.current === fetcher.data) return;
    lastHandledDataRef.current = fetcher.data;

    if (surfacePendingApproval && fetcher.data.pendingApproval && fetcher.data.message) {
      onToastRef.current(fetcher.data.message);
    } else if (fetcher.data.error) {
      onToastRef.current(fetcher.data.error);
    }
  }, [fetcher.state, fetcher.data, surfacePendingApproval]);
}

/**
 * Keeps EditTaskModal's keyed delete fetcher subscribed at the page level
 * so fire-and-close deletes still surface server errors via toast after the modal unmounts.
 */
export function useEditTaskFetcherToasts(
  onToast: (message: string) => void,
  onTaskDeleted?: (deletedId: string) => void,
) {
  const deleteFetcher = useFetcher<FetcherToastPayload>({ key: EDIT_TASK_FETCHER_KEYS.delete });
  const lastDeletedDataRef = useRef<FetcherToastPayload | undefined>(undefined);
  const onTaskDeletedRef = useRef(onTaskDeleted);

  useEffect(() => {
    onTaskDeletedRef.current = onTaskDeleted;
  });

  useEffect(() => {
    if (deleteFetcher.state !== 'idle' || !deleteFetcher.data) return;
    if (lastDeletedDataRef.current === deleteFetcher.data) return;
    lastDeletedDataRef.current = deleteFetcher.data;
    if (
      deleteFetcher.data.success === true &&
      !deleteFetcher.data.pendingApproval &&
      deleteFetcher.data.deletedId
    ) {
      onTaskDeletedRef.current?.(deleteFetcher.data.deletedId);
    }
  }, [deleteFetcher.state, deleteFetcher.data]);

  useFetcherToast(deleteFetcher, onToast);
}
