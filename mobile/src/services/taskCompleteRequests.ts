/**
 * Hands "check off this task, asking about its open subtasks first" requests
 * from reminder notifications to the app's navigation, which opens the task's
 * list and shows the Yes / No / Cancel question.
 *
 * Each request is a `completeTask` deep link (see `buildCompleteTaskDeepLink`).
 * A request that arrives before the navigation is listening (for example when
 * a notification tap launches the app) is kept and delivered to the first
 * listener. This module has no dependencies so screens can import it cheaply.
 */
type TaskCompleteRequestListener = (url: string) => void;

const listeners = new Set<TaskCompleteRequestListener>();
let pendingUrl: string | null = null;

/** Asks the app to open `url` (a `completeTask` deep link). */
export function requestTaskCompletePrompt(url: string): void {
  if (listeners.size === 0) {
    pendingUrl = url;
    return;
  }
  pendingUrl = null;
  for (const listener of listeners) listener(url);
}

/** Listens for requests; a request that arrived earlier is delivered right away. */
export function subscribeToTaskCompleteRequests(
  listener: TaskCompleteRequestListener
): () => void {
  listeners.add(listener);
  if (pendingUrl) {
    const url = pendingUrl;
    pendingUrl = null;
    listener(url);
  }
  return () => {
    listeners.delete(listener);
  };
}

/** Testing helper to clear listeners and any held request between runs. */
export function resetTaskCompleteRequestsForTests(): void {
  listeners.clear();
  pendingUrl = null;
}
