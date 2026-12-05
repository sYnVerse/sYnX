import { useEffect, useRef } from "react";
import { useFetcher, type FetcherWithComponents } from "react-router";

export interface FetcherToastPayload {
  pendingApproval?: boolean;
  message?: string;
  error?: string;
}

export const EDIT_TASK_FETCHER_KEYS = {
  text: "edit-task-modal-text",
  priority: "edit-task-modal-priority",
  reminder: "edit-task-modal-reminder",
  recurrence: "edit-task-modal-recurrence",
  duration: "edit-task-modal-duration",
  delete: "edit-task-modal-delete",
} as const;

/**
 * Surfaces fetcher errors (and optionally collaborator pending-approval notices)
 * once per settled response without triggering synchronous setState warnings in components.
 */
export function useFetcherToast<T extends FetcherToastPayload | undefined>(
  fetcher: FetcherWithComponents<T>,
  onToast: (message: string) => void,
  options?: { surfacePendingApproval?: boolean }
) {
  const surfacePendingApproval = options?.surfacePendingApproval ?? false;
  const onToastRef = useRef(onToast);
  const lastHandledDataRef = useRef<T | undefined>(undefined);

  useEffect(() => {
    onToastRef.current = onToast;
  });

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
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
 * Keeps EditTaskModal's keyed field and delete fetchers subscribed at the page level
 * so fire-and-close saves still surface server errors via toast after the modal unmounts.
 */
export function useEditTaskFetcherToasts(onToast: (message: string) => void) {
  const textFetcher = useFetcher<FetcherToastPayload>({ key: EDIT_TASK_FETCHER_KEYS.text });
  const priorityFetcher = useFetcher<FetcherToastPayload>({ key: EDIT_TASK_FETCHER_KEYS.priority });
  const reminderFetcher = useFetcher<FetcherToastPayload>({ key: EDIT_TASK_FETCHER_KEYS.reminder });
  const recurrenceFetcher = useFetcher<FetcherToastPayload>({ key: EDIT_TASK_FETCHER_KEYS.recurrence });
  const durationFetcher = useFetcher<FetcherToastPayload>({ key: EDIT_TASK_FETCHER_KEYS.duration });
  const deleteFetcher = useFetcher<FetcherToastPayload>({ key: EDIT_TASK_FETCHER_KEYS.delete });

  useFetcherToast(textFetcher, onToast);
  useFetcherToast(priorityFetcher, onToast);
  useFetcherToast(reminderFetcher, onToast);
  useFetcherToast(recurrenceFetcher, onToast);
  useFetcherToast(durationFetcher, onToast);
  useFetcherToast(deleteFetcher, onToast);
}
