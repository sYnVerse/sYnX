import type { GuestList } from './guest-lists';

export const GUEST_IMPORT_DISMISSED_KEY = 'synx_guest_import_dismissed_v1';

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isDefaultEmptyList(gList: { name?: unknown; todos?: unknown }): boolean {
  const listName = (typeof gList.name === 'string' ? gList.name : 'My Tasks').trim() || 'My Tasks';
  const hasTodos = Array.isArray(gList.todos) && gList.todos.length > 0;
  return listName === 'My Tasks' && !hasTodos;
}

/**
 * Parses `localStorage`'s `synx_guest_lists` JSON and returns lists worth
 * prompting the user to import after sign-in (ignoring an untouched empty
 * default "My Tasks" list).
 */
export function parseImportableGuestLists(raw: string | null | undefined): GuestList[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return [];
    return parsed.filter((item): item is GuestList => isRecord(item) && !isDefaultEmptyList(item));
  } catch {
    return [];
  }
}

/**
 * Computes a deterministic snapshot signature for the current importable guest
 * lists so dismissing the prompt suppresses re-prompting until a guest list
 * is added or edited while signed out.
 */
export function computeGuestListsSignature(lists: readonly GuestList[]): string {
  return [...lists]
    .map((l) => {
      const todos = Array.isArray(l.todos) ? l.todos : [];
      const todoSummary = todos.map((t) => `${t.id}:${t.text}:${t.completed ? 1 : 0}`).join(',');
      return `${l.id}|${(l.name || '').trim()}|${todos.length}|${todoSummary}`;
    })
    .sort()
    .join('||');
}

/**
 * Removes ONLY server-confirmed `importedIds` from the raw `synx_guest_lists`
 * JSON string. Returns `null` if no non-empty custom lists remain.
 */
export function removeImportedGuestLists(
  raw: string | null | undefined,
  importedIds: Iterable<string>,
): string | null {
  if (!raw) return null;
  const importedSet = new Set(importedIds);
  if (importedSet.size === 0) return raw;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    const remaining = parsed.filter((item): item is GuestList => {
      if (!isRecord(item)) return false;
      const itemId =
        typeof item.id === 'string' || typeof item.id === 'number' ? String(item.id) : '';
      return !importedSet.has(itemId);
    });
    const stillImportable = remaining.filter((item) => !isDefaultEmptyList(item));
    return stillImportable.length > 0 ? JSON.stringify(remaining) : null;
  } catch {
    return raw;
  }
}

export function parseDismissedImportSignatures(
  raw: string | null | undefined,
): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function getDismissedImportSignature(
  raw: string | null | undefined,
  userId: string,
): string | null {
  if (!userId) return null;
  return parseDismissedImportSignatures(raw)[userId] ?? null;
}

export function withDismissedImportSignature(
  raw: string | null | undefined,
  userId: string,
  signature: string,
): string {
  const map = parseDismissedImportSignatures(raw);
  if (userId) {
    map[userId] = signature;
  }
  return JSON.stringify(map);
}

export function shouldSuppressGuestImportPromptForSearch(search: string): boolean {
  try {
    return new URLSearchParams(search).get('switched') === '1';
  } catch {
    return false;
  }
}
