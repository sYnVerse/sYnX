/**
 * Decides whether the "What's new" changelog modal should auto-open on load.
 *
 * Brand-new visitors (no prior saved version in localStorage) should land
 * directly on the clean app without a modal inflating initial DOM size or
 * competing with LCP. Returning users who have an older saved version still
 * see the modal once per version bump.
 */
export function shouldAutoOpenChangelog({
  hydrated,
  isIndexRedirecting,
  lastSeenVersion,
  currentVersion,
}: {
  hydrated: boolean;
  isIndexRedirecting: boolean;
  lastSeenVersion: string | null | undefined;
  currentVersion: string;
}): boolean {
  if (!hydrated || isIndexRedirecting) return false;
  if (!lastSeenVersion) return false;
  return lastSeenVersion !== currentVersion;
}
