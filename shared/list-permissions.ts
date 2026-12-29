type ShareMode = 'private' | 'public_read' | 'public_edit';

export type ListAccessDenialCode = 'NOT_FOUND' | 'PRIVATE_LIST' | 'ACCESS_DENIED';

export type ListPermissionTone = 'private' | 'view_only' | 'collaborative';

export interface ListPermissionPresentation {
  label: string;
  description: string;
  tone: ListPermissionTone;
  icon: 'lock' | 'eye' | 'users';
}

export interface ListPermissionInput {
  shareMode: ShareMode;
  isOwner: boolean;
  canEdit: boolean;
  ownerDisplayName?: string | null;
}

function describeViewOnlyList(isOwner: boolean, ownerLabel: string | null): string {
  if (isOwner) return 'Anyone with the link can view — they cannot edit.';
  return ownerLabel
    ? `Shared by ${ownerLabel}. Editing is disabled.`
    : 'You are viewing a shared list. Editing is disabled.';
}

function describeCollaborativeList(isOwner: boolean, ownerLabel: string | null): string {
  if (isOwner) return 'Anyone with the link can view; signed-in users can edit.';
  return ownerLabel
    ? `Shared by ${ownerLabel}. You're editing a collaborative list.`
    : "You're editing a shared collaborative list.";
}

/**
 * Pure UI helper: turn share-mode + ownership into a consistent permission banner.
 */
export function getListPermissionPresentation(
  input: ListPermissionInput,
): ListPermissionPresentation {
  const { shareMode, isOwner, canEdit } = input;
  const ownerLabel = input.ownerDisplayName?.trim() || null;

  if (shareMode === 'private') {
    return {
      label: 'Private',
      description: isOwner ? 'Only you can view and edit this list.' : 'This list is private.',
      tone: 'private',
      icon: 'lock',
    };
  }
  if (shareMode === 'public_read' || !canEdit) {
    return {
      label: 'View-Only',
      description: describeViewOnlyList(isOwner, ownerLabel),
      tone: 'view_only',
      icon: 'eye',
    };
  }
  return {
    label: 'Collaborative',
    description: describeCollaborativeList(isOwner, ownerLabel),
    tone: 'collaborative',
    icon: 'users',
  };
}

/**
 * Whether a user can edit a list with the given share mode.
 */
export function canEditList(shareMode: ShareMode, isOwner: boolean, isLoggedIn: boolean): boolean {
  return isOwner || (shareMode === 'public_edit' && isLoggedIn);
}

const SHARE_MODE_LABELS: Readonly<Record<ShareMode, string>> = {
  private: 'Private',
  public_read: 'View-Only',
  public_edit: 'Collaborative',
};

/** Human labels matching web + mobile share-mode pickers. */
export function getShareModeLabel(mode: ShareMode): string {
  return SHARE_MODE_LABELS[mode];
}

/** True when a list goes from Private to View-Only or Collaborative. */
export function isMakingListPublic(from: ShareMode, to: ShareMode): boolean {
  return from === 'private' && to !== 'private';
}

/**
 * Short owner-facing notice describing display name visibility on shared lists.
 */
export function getSharedNameNotice(
  shareMode: ShareMode,
  ownerDisplayName?: string | null,
): string {
  const name = ownerDisplayName?.trim();
  const yourName = name ? `your display name, "${name}",` : 'your display name';
  if (shareMode === 'private') {
    return `Sharing this list shows ${yourName} to anyone with the link.`;
  }
  return name
    ? `Anyone with the link can see your display name, "${name}".`
    : 'Anyone with the link can see your display name.';
}

export interface TaskCreatorInfo {
  id: string;
  parentId?: string | null;
  createdBy?: string | null;
}

function buildChildrenByParent(tasks: readonly TaskCreatorInfo[]): Map<string, TaskCreatorInfo[]> {
  const childrenByParent = new Map<string, TaskCreatorInfo[]>();
  for (const t of tasks) {
    if (!t.parentId) continue;
    const siblings = childrenByParent.get(t.parentId);
    if (siblings) siblings.push(t);
    else childrenByParent.set(t.parentId, [t]);
  }
  return childrenByParent;
}

/**
 * True when `userId` added the task and every subtask under it.
 */
export function isOwnTaskTree(
  tasks: readonly TaskCreatorInfo[],
  taskId: string,
  userId: string | null | undefined,
): boolean {
  if (!userId) return false;
  const root = tasks.find((t) => t.id === taskId);
  if (!root || root.createdBy !== userId) return false;

  const childrenByParent = buildChildrenByParent(tasks);
  const seen = new Set<string>([taskId]);
  const queue = [taskId];

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) continue;
    for (const child of childrenByParent.get(current) ?? []) {
      if (seen.has(child.id)) continue;
      if (child.createdBy !== userId) return false;
      seen.add(child.id);
      queue.push(child.id);
    }
  }
  return true;
}

/** Whether a user can archive or unarchive a list for themselves. */
export function canArchiveList(input: {
  isLoggedIn: boolean;
  isOwner: boolean;
  hasSharedAccess: boolean;
}): boolean {
  return input.isLoggedIn && (input.isOwner || input.hasSharedAccess);
}

export function canDeleteTaskDirectly(input: {
  tasks: readonly TaskCreatorInfo[];
  taskId: string;
  userId: string | null | undefined;
  isOwner: boolean;
  canEdit: boolean;
}): boolean {
  if (input.isOwner) return true;
  if (!input.canEdit) return false;
  return isOwnTaskTree(input.tasks, input.taskId, input.userId);
}
