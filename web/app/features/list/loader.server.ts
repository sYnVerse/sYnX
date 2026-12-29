import { data, href, redirect } from 'react-router';
import { getCloudflareContext } from '@synx/backend/services/context.server';
import {
  getAuthSettings,
  parseAccountVaultCookie,
  serializeGuestSessionCookie,
} from '@synx/backend/services/auth.server';
import {
  mapVaultAccountRows,
  prepareListVaultAccounts,
  type VaultAccountSummaryRow,
  type WebAccountSummary,
} from '@synx/backend/services/account-vault.server';
import { getRequestWebAuth } from '@synx/backend/services/auth-context.server';
import {
  DEFAULT_DISPLAY_NAME,
  buildDisplayNamesMap,
  prepareDisplayNamesForUsers,
  resolveDisplayName,
  syncUserProfileOnSignIn,
  type DisplayNameRow,
} from '@synx/backend/services/user-profile.server';
import {
  providerProfileFields,
  syncProviderProfile,
} from '@synx/backend/services/provider-profile.server';
import { broadcastUserEvent } from '@synx/backend/services/list-sync-broadcast.server';
import {
  prepareListSharedWithMe,
  recordSharedListAccess,
} from '@synx/backend/services/shared-lists.server';
import {
  buildArchivedListMap,
  getArchivedListMap,
  prepareGetArchivedListMapForLists,
  type ArchivedListRow,
} from '@synx/backend/services/list-archives.server';
import {
  listPendingDeletesForOwner,
  mapPendingDeleteRow,
  prepareListPendingDeletesForList,
  type PendingDeleteRow,
} from '@synx/backend/services/pending-deletes.server';
import { listActivityForOwner } from '@synx/backend/services/list-activity.server';
import {
  canDeleteTaskDirectly,
  canEditList,
  normalizeRecurrence,
  type ListActivityEntry,
  type PendingDeleteRequest,
  type ShareMode,
  type TaskCompletionStats,
} from '@synx/shared';
import type { ListRow } from '@synx/backend/services/api-helpers.server';
import type { D1QueryResult } from '@synx/backend/services/d1-batch.server';
import {
  buildListCompletionStats,
  prepareListCompletionStats,
  type ListCompletionStatsRow,
  type Todo,
  type TodoRow,
} from '@synx/backend/services/to-do-manager';
import {
  getWishlistClaimerTokenHash,
  projectTodoClaimState,
} from '@synx/backend/services/wishlist.server';
import type { GuestList } from './guest-lists';

type LoaderListRow = ListRow & { owner_display_name?: string };

type UserSettingsRow = {
  email_enabled?: number | boolean | null;
  sms_enabled?: number | boolean | null;
  phone_number?: string | null;
  phone_carrier?: string | null;
  discord_webhook_url?: string | null;
  display_name?: string | null;
  time_zone?: string | null;
  archive_suggestions_enabled?: number | boolean | null;
  avatar_url?: string | null;
  suggested_display_name?: string | null;
  display_name_suggestion_dismissed?: number | null;
};

type LoaderSettings = {
  emailEnabled: boolean;
  smsEnabled: boolean;
  phoneNumber: string;
  phoneCarrier: string;
  discordWebhookUrl: string;
  displayName: string;
  displayNameSet: boolean;
  timeZone: string | null;
  archiveSuggestionsEnabled: boolean;
  /** Provider profile photo (Google, GitHub or Microsoft work/school via sYnID), or null. */
  avatarUrl: string | null;
  /** Provider name offered as a display name; null once set, accepted or dismissed. */
  suggestedDisplayName: string | null;
};

function createDefaultSettings(): LoaderSettings {
  return {
    emailEnabled: false,
    smsEnabled: false,
    phoneNumber: '',
    phoneCarrier: '',
    discordWebhookUrl: '',
    displayName: DEFAULT_DISPLAY_NAME,
    displayNameSet: false,
    timeZone: null,
    archiveSuggestionsEnabled: true,
    avatarUrl: null,
    suggestedDisplayName: null,
  };
}

function mapSettingsRow(settingsVal: UserSettingsRow | null | undefined): LoaderSettings {
  if (!settingsVal) return createDefaultSettings();
  return {
    emailEnabled: Boolean(settingsVal.email_enabled),
    smsEnabled: Boolean(settingsVal.sms_enabled),
    phoneNumber: settingsVal.phone_number || '',
    phoneCarrier: settingsVal.phone_carrier || '',
    discordWebhookUrl: settingsVal.discord_webhook_url || '',
    displayName: resolveDisplayName(settingsVal.display_name),
    displayNameSet: Boolean(settingsVal.display_name && settingsVal.display_name.trim()),
    timeZone: settingsVal.time_zone || null,
    archiveSuggestionsEnabled:
      settingsVal.archive_suggestions_enabled === undefined ||
      settingsVal.archive_suggestions_enabled === null
        ? true
        : Boolean(settingsVal.archive_suggestions_enabled),
    ...providerProfileFields(settingsVal),
  };
}

interface BatchReadGroup {
  label: string;
  statements: D1PreparedStatement[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isListRow(value: unknown): value is ListRow {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.owner_id === 'string' &&
    typeof value.created_at === 'number'
  );
}

function isUserSettingsRow(value: unknown): value is UserSettingsRow {
  return isRecord(value);
}

function isVaultAccountSummaryRow(value: unknown): value is VaultAccountSummaryRow {
  return isRecord(value) && typeof value.user_id === 'string' && typeof value.email === 'string';
}

function isDisplayNameRow(value: unknown): value is DisplayNameRow {
  return isRecord(value) && typeof value.user_id === 'string';
}

function isTodoRow(value: unknown): value is TodoRow {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.list_id === 'string' &&
    typeof value.text === 'string' &&
    typeof value.created_at === 'number'
  );
}

function isArchivedListRow(value: unknown): value is ArchivedListRow {
  return (
    isRecord(value) && typeof value.list_id === 'string' && typeof value.archived_at === 'number'
  );
}

function isPendingDeleteRow(value: unknown): value is PendingDeleteRow {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.list_id === 'string' &&
    typeof value.list_name === 'string' &&
    typeof value.requester_id === 'string' &&
    (value.target_type === 'task' ||
      value.target_type === 'list' ||
      value.target_type === 'clear_completed') &&
    typeof value.target_id === 'string' &&
    typeof value.created_at === 'number'
  );
}

function isListCompletionStatsRow(value: unknown): value is ListCompletionStatsRow {
  return isRecord(value) && typeof value.todo_id === 'string';
}

function toTodoPriority(value: string | null | undefined): 'low' | 'medium' | 'high' | 'none' {
  if (value === 'low' || value === 'medium' || value === 'high' || value === 'none') {
    return value;
  }
  return 'none';
}

function toShareMode(value: string | null | undefined): ShareMode {
  if (value === 'private' || value === 'public_read' || value === 'public_edit') {
    return value;
  }
  return 'private';
}

function flattenGroupRows<T>(
  groupResults: ReadonlyArray<D1QueryResult> | null,
  guard: (value: unknown) => value is T,
): T[] {
  if (!groupResults) return [];
  const rows: T[] = [];
  for (const res of groupResults) {
    for (const row of res?.results || []) {
      if (guard(row)) {
        rows.push(row);
      }
    }
  }
  return rows;
}

/**
 * Executes multiple independent read groups in a single `db.batch()` round trip.
 * If the batch rejects, falls back to running each group individually in parallel
 * so a single failing query keeps its own fallback instead of failing the page.
 */
async function executeGroupedBatchWithFallback(
  db: D1Database,
  groups: readonly BatchReadGroup[],
): Promise<Array<D1QueryResult[] | null>> {
  const allStatements: D1PreparedStatement[] = [];
  const ranges: Array<{ start: number; count: number }> = [];
  for (const group of groups) {
    ranges.push({ start: allStatements.length, count: group.statements.length });
    allStatements.push(...group.statements);
  }
  if (allStatements.length === 0) {
    return groups.map(() => []);
  }
  try {
    const results: D1QueryResult[] =
      allStatements.length === 1 ? [await allStatements[0].all()] : await db.batch(allStatements);
    return ranges.map(({ start, count }) => results.slice(start, start + count));
  } catch {
    return Promise.all(
      groups.map(async (group) => {
        if (group.statements.length === 0) return [];
        try {
          if (group.statements.length === 1) {
            return [await group.statements[0].all()];
          }
          return await db.batch(group.statements);
        } catch (e) {
          console.error(`Failed to ${group.label}:`, e);
          return null;
        }
      }),
    );
  }
}

function prepareListTodosUnordered(
  db: D1Database,
  listIds: readonly string[],
): D1PreparedStatement[] {
  const stmts: D1PreparedStatement[] = [];
  if (listIds.length === 0) return stmts;
  const CHUNK_SIZE = 90;
  for (let i = 0; i < listIds.length; i += CHUNK_SIZE) {
    const chunk = listIds.slice(i, i + CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    stmts.push(db.prepare(`SELECT * FROM todos WHERE list_id IN (${placeholders})`).bind(...chunk));
  }
  return stmts;
}

async function loadSignedInBootstrap(
  db: D1Database,
  input: {
    userId: string;
    email: string;
    vaultId: string | null;
  },
): Promise<{
  lists: LoaderListRow[];
  settings: LoaderSettings;
  signedInAccounts: WebAccountSummary[];
}> {
  const { userId, email, vaultId } = input;
  const groups: BatchReadGroup[] = [
    {
      label: 'load lists',
      statements: [
        db.prepare('SELECT * FROM lists WHERE owner_id = ? ORDER BY created_at ASC').bind(userId),
      ],
    },
    {
      label: 'load shared-with-me lists',
      statements: [prepareListSharedWithMe(db, userId)],
    },
    {
      label: 'load settings',
      statements: [db.prepare('SELECT * FROM user_settings WHERE user_id = ?').bind(userId)],
    },
    {
      label: 'load signed-in vault accounts',
      statements: vaultId ? [prepareListVaultAccounts(db, vaultId)] : [],
    },
  ];

  const [ownedRes, sharedRes, settingsRes, vaultRes] = await executeGroupedBatchWithFallback(
    db,
    groups,
  );

  const lists: LoaderListRow[] = flattenGroupRows(ownedRes, isListRow);
  const ownedIds = new Set(lists.map((l) => l.id));
  for (const row of flattenGroupRows(sharedRes, isListRow)) {
    if (!ownedIds.has(row.id)) lists.push(row);
  }

  const settings = mapSettingsRow(flattenGroupRows(settingsRes, isUserSettingsRow)[0]);

  const activeSummary: WebAccountSummary = {
    userId,
    email,
    displayName: settings.displayName,
    avatarUrl: settings.avatarUrl ?? null,
  };
  let signedInAccounts: WebAccountSummary[];
  if (vaultId && vaultRes !== null) {
    const vaultAccounts = mapVaultAccountRows(flattenGroupRows(vaultRes, isVaultAccountSummaryRow));
    signedInAccounts = vaultAccounts.some((acc) => acc.userId === userId)
      ? vaultAccounts
      : [activeSummary, ...vaultAccounts];
  } else {
    signedInAccounts = [activeSummary];
  }

  return {
    lists,
    settings,
    signedInAccounts,
  };
}

async function loadListDetailsBatch(
  db: D1Database,
  input: {
    lists: LoaderListRow[];
    isLoggedIn: boolean;
    userId: string;
    activeListId?: string;
  },
): Promise<{
  lists: LoaderListRow[];
  allTodos: TodoRow[];
  archivedByListId: Map<string, number>;
  pendingDeleteRequests: PendingDeleteRequest[];
  completionStatsByTodoId: Record<string, TaskCompletionStats>;
}> {
  const { isLoggedIn, userId, activeListId } = input;
  const listIds = input.lists.map((l) => l.id);
  const displayNamesPrep = prepareDisplayNamesForUsers(
    db,
    input.lists.map((l) => l.owner_id),
  );
  const todoStmts = prepareListTodosUnordered(db, listIds);
  const archiveStmts =
    isLoggedIn && listIds.length > 0
      ? prepareGetArchivedListMapForLists(db, { userId, listIds })
      : [];
  const pendingStmts = activeListId ? [prepareListPendingDeletesForList(db, activeListId)] : [];
  const statsStmts =
    isLoggedIn && activeListId ? [prepareListCompletionStats(db, activeListId, userId)] : [];

  const [namesRes, todosRes, archivesRes, pendingRes, statsRes] =
    await executeGroupedBatchWithFallback(db, [
      { label: 'resolve owner display names', statements: displayNamesPrep.statements },
      { label: 'query todos', statements: todoStmts },
      { label: 'load archived list state', statements: archiveStmts },
      { label: 'load active list pending deletes', statements: pendingStmts },
      { label: 'load task completion stats', statements: statsStmts },
    ]);

  const ownerNames =
    namesRes !== null
      ? buildDisplayNamesMap(displayNamesPrep.unique, flattenGroupRows(namesRes, isDisplayNameRow))
      : null;
  const lists = input.lists.map((l) => ({
    ...l,
    owner_display_name: ownerNames?.get(l.owner_id) || DEFAULT_DISPLAY_NAME,
  }));

  const allTodos = flattenGroupRows(todosRes, isTodoRow);
  const archivedByListId =
    isLoggedIn && listIds.length > 0
      ? buildArchivedListMap(flattenGroupRows(archivesRes, isArchivedListRow))
      : new Map<string, number>();
  const pendingDeleteRequests = activeListId
    ? flattenGroupRows(pendingRes, isPendingDeleteRow).map(mapPendingDeleteRow)
    : [];
  const completionStatsByTodoId =
    isLoggedIn && activeListId
      ? buildListCompletionStats(flattenGroupRows(statsRes, isListCompletionStatsRow))
      : {};

  return {
    lists,
    allTodos,
    archivedByListId,
    pendingDeleteRequests,
    completionStatsByTodoId,
  };
}

function buildListsWithTodos(input: {
  lists: LoaderListRow[];
  allTodos: TodoRow[];
  archivedByListId: Map<string, number>;
  pendingTaskIds: Set<string>;
  userId: string;
  isLoggedIn: boolean;
  claimerTokenHash: string | null;
}): GuestList[] {
  const {
    lists,
    allTodos,
    archivedByListId,
    pendingTaskIds,
    userId,
    isLoggedIn,
    claimerTokenHash,
  } = input;
  return lists.map((list) => {
    const listRows = allTodos.filter((t) => t.list_id === list.id);
    const listCreators = listRows.map((t) => ({
      id: t.id,
      parentId: t.parent_id,
      createdBy: t.created_by,
    }));
    const listTodos: Todo[] = listRows
      .map((t) => ({
        id: t.id,
        listId: t.list_id,
        text: t.text,
        completed: Boolean(t.completed),
        createdAt: t.created_at,
        priority: toTodoPriority(t.priority),
        reminderAt: t.reminder_at ? t.reminder_at : undefined,
        reminderSent: t.reminder_sent !== null ? Boolean(t.reminder_sent) : undefined,
        reminderUserId: t.reminder_user_id || undefined,
        parentId: t.parent_id || undefined,
        recurrence: normalizeRecurrence(t.recurrence || 'none') ?? 'none',
        durationMinutes:
          t.duration_minutes !== null && t.duration_minutes !== undefined
            ? t.duration_minutes
            : undefined,
        startedAt: t.started_at !== null && t.started_at !== undefined ? t.started_at : undefined,
        startedBy: t.started_by || undefined,
        sortOrder: t.sort_order !== null && t.sort_order !== undefined ? t.sort_order : undefined,
        pendingDelete: pendingTaskIds.has(t.id),
        createdBy: t.created_by || undefined,
        version: t.version ?? 1,
        itemUrl: t.item_url ?? null,
        itemPrice: t.item_price ?? null,
        itemImageUrl: t.item_image_url ?? null,
        itemNotes: t.item_notes ?? null,
        ...projectTodoClaimState(t, list, {
          userId: isLoggedIn ? userId : null,
          isLoggedIn,
          claimerTokenHash,
        }),
        canDeleteDirectly: canDeleteTaskDirectly({
          tasks: listCreators,
          taskId: t.id,
          userId: isLoggedIn ? userId : null,
          isOwner: isLoggedIn && list.owner_id === userId,
          canEdit: canEditList(
            toShareMode(list.share_mode),
            isLoggedIn && list.owner_id === userId,
            isLoggedIn,
          ),
        }),
      }))
      .sort((a, b) => {
        if (a.sortOrder !== undefined && b.sortOrder !== undefined) {
          return a.sortOrder - b.sortOrder || b.createdAt - a.createdAt;
        }
        if (a.sortOrder !== undefined) return -1;
        if (b.sortOrder !== undefined) return 1;
        return b.createdAt - a.createdAt;
      });
    return {
      ...list,
      is_wishlist: Boolean(list.is_wishlist),
      hide_claims_from_owner:
        list.hide_claims_from_owner === undefined || list.hide_claims_from_owner === null
          ? true
          : Boolean(list.hide_claims_from_owner),
      revision: list.revision ?? 0,
      archived_at: archivedByListId.get(list.id) ?? null,
      todos: listTodos,
    };
  });
}

export const loader = async ({
  request,
  params,
  context,
}: {
  request: Request;
  params: Record<string, string | undefined>;
  context: unknown;
}) => {
  const { env, ctx: execCtx } = getCloudflareContext(context);
  const { userId, email, isLoggedIn, guestId, isNewGuest, accessToken } = await getRequestWebAuth(
    request,
    context,
  );
  const db = env.DB;

  const headers = new Headers();
  if (isNewGuest && guestId) {
    headers.append('Set-Cookie', serializeGuestSessionCookie(request.url, guestId));
  }

  // Keep profile (email) in sync off the critical path when waitUntil exists;
  // otherwise await it so it is never left unhandled or silently dropped.
  if (isLoggedIn) {
    if (execCtx && typeof execCtx.waitUntil === 'function') {
      execCtx.waitUntil(
        syncUserProfileOnSignIn(db, userId, email).catch((e) => {
          console.error('Failed to sync user profile:', e);
        }),
      );
    } else {
      try {
        await syncUserProfileOnSignIn(db, userId, email);
      } catch (e) {
        console.error('Failed to sync user profile:', e);
      }
    }
  }

  // Provider photo / suggested name from sYnID (throttled, best-effort, off the
  // response path so a slow or missing /userinfo never delays the page).
  const providerProfile: Promise<{
    avatarUrl: string | null;
    suggestedDisplayName: string | null;
  }> =
    isLoggedIn && userId
      ? (async () => {
          try {
            await syncProviderProfile(db, {
              userId,
              email,
              accessToken,
              issuer: getAuthSettings(request, env).issuer,
              onProfileChanged: () => {
                broadcastUserEvent(execCtx, env, userId, {
                  type: 'user_settings_changed',
                  scope: 'account',
                });
              },
            });
            const row = await db
              .prepare(
                'SELECT display_name, avatar_url, suggested_display_name, display_name_suggestion_dismissed FROM user_settings WHERE user_id = ?',
              )
              .bind(userId)
              .first<{
                display_name?: string | null;
                avatar_url?: string | null;
                suggested_display_name?: string | null;
                display_name_suggestion_dismissed?: number | null;
              }>();
            return providerProfileFields(row);
          } catch (e) {
            console.error('Failed to sync/load provider profile:', e);
            return {
              avatarUrl: null,
              suggestedDisplayName: null,
            };
          }
        })()
      : Promise.resolve({ avatarUrl: null, suggestedDisplayName: null });

  if (isLoggedIn && execCtx && typeof execCtx.waitUntil === 'function') {
    execCtx.waitUntil(providerProfile.catch(() => {}));
  }

  let lists: LoaderListRow[] = [];
  const activeListId = params.id;
  let activeListExists = false;
  let pendingDeleteRequests: PendingDeleteRequest[] = [];
  let settings = createDefaultSettings();
  let completionStatsByTodoId: Record<string, TaskCompletionStats> = {};
  let signedInAccounts: WebAccountSummary[] = [];

  if (isLoggedIn) {
    const vaultId = parseAccountVaultCookie(request);
    const bootstrap = await loadSignedInBootstrap(db, {
      userId,
      email,
      vaultId,
    });
    lists = bootstrap.lists;
    settings = bootstrap.settings;
    signedInAccounts = bootstrap.signedInAccounts;

    activeListExists = lists.some((l) => l.id === activeListId);

    if (!activeListExists && activeListId) {
      try {
        const sharedList = await db
          .prepare('SELECT * FROM lists WHERE id = ?')
          .bind(activeListId)
          .first<ListRow>();
        if (sharedList && sharedList.share_mode && sharedList.share_mode !== 'private') {
          lists.push(sharedList);
          activeListExists = true;
          await recordSharedListAccess(db, userId, activeListId, sharedList.owner_id === userId);
        }
      } catch (e) {
        console.error('Failed to query shared list:', e);
      }
    } else if (activeListExists && activeListId) {
      const active = lists.find((l) => l.id === activeListId);
      if (active && active.owner_id !== userId) {
        await recordSharedListAccess(db, userId, activeListId, false);
      }
    }

    // Default setup if no lists exist for logged-in user
    if (lists.length === 0) {
      const defaultListId = crypto.randomUUID();
      try {
        await db
          .prepare(
            'INSERT INTO lists (id, name, owner_id, created_at, expiration_ttl) VALUES (?, ?, ?, ?, ?)',
          )
          .bind(defaultListId, 'My Tasks', userId, Date.now(), null)
          .run();
      } catch (e) {
        console.error('Failed to create default list:', e);
      }
      return redirect(href('/:id', { id: defaultListId }));
    }

    if (!activeListExists && lists.length > 0) {
      const archivedForRedirect = await getArchivedListMap(
        db,
        userId,
        lists.map((l) => l.id),
      ).catch(() => new Map<string, number>());
      const firstActive = lists.find((l) => !archivedForRedirect.has(l.id));
      if (firstActive) {
        return redirect(href('/:id', { id: firstActive.id }));
      }
      return redirect(href('/:id', { id: lists[0].id }));
    }
  } else {
    // Guest user (isLoggedIn === false): DO NOT touch D1 for personal guest lists!
    // Check if params.id matches a shared list from D1
    if (activeListId) {
      try {
        const sharedList = await db
          .prepare('SELECT * FROM lists WHERE id = ?')
          .bind(activeListId)
          .first<ListRow>();
        if (sharedList && sharedList.share_mode && sharedList.share_mode !== 'private') {
          lists.push(sharedList);
          activeListExists = true;
        }
      } catch (e) {
        console.error('Failed to query shared list for guest:', e);
      }
    }
  }

  // Batch 2: resolve owner display names, todos, archives, active-list pending
  // deletes, and completion stats (skipped completely on missing/no-list redirects).
  const details = await loadListDetailsBatch(db, {
    lists,
    isLoggedIn,
    userId,
    activeListId,
  });
  lists = details.lists;
  pendingDeleteRequests = details.pendingDeleteRequests;
  completionStatsByTodoId = details.completionStatsByTodoId;

  const pendingTaskIds = new Set(
    pendingDeleteRequests
      .filter((r) => r.targetType === 'task' && r.targetId)
      .map((r) => r.targetId),
  );

  // Owners see every pending request across their lists in the review panel and sidebar badge.
  // Deferred so the active list and task list paint immediately.
  const ownedPendingDeleteRequests: Promise<PendingDeleteRequest[]> =
    isLoggedIn && userId
      ? listPendingDeletesForOwner(db, userId).catch((e) => {
          console.error('Failed to load pending deletes for owner:', e);
          return [];
        })
      : Promise.resolve([]);

  // Owner-only activity for the active list (deferred so secondary log lookups
  // do not block the task list paint).
  const listActivity: Promise<ListActivityEntry[]> = (async () => {
    try {
      if (isLoggedIn && activeListId) {
        const activeMeta = lists.find((l) => l.id === activeListId);
        if (activeMeta && activeMeta.owner_id === userId) {
          const activity = await listActivityForOwner(db, activeListId, userId, { limit: 50 });
          if (activity.kind === 'ok') return activity.entries;
        }
      }
    } catch (e) {
      console.error('Failed to load list activity:', e);
    }
    return [];
  })();

  const claimerTokenHash = await getWishlistClaimerTokenHash(request);

  const listsWithTodos = buildListsWithTodos({
    lists,
    allTodos: details.allTodos,
    archivedByListId: details.archivedByListId,
    pendingTaskIds,
    userId,
    isLoggedIn,
    claimerTokenHash,
  });

  const activeList = listsWithTodos.find((l) => l.id === activeListId);
  const todos = activeList ? activeList.todos : [];

  const totalLists = listsWithTodos.length;
  let totalTasks = 0;
  let completedTasks = 0;
  for (const item of listsWithTodos) {
    totalTasks += item.todos.length;
    completedTasks += item.todos.filter((t) => t.completed).length;
  }

  const responsePayload = {
    userId,
    email,
    isLoggedIn,
    settings,
    signedInAccounts,
    lists: listsWithTodos,
    activeListId: activeListId || userId,
    todos,
    completionStatsByTodoId,
    pendingDeleteRequests,
    ownedPendingDeleteRequests,
    listActivity,
    providerProfile,
    stats: {
      totalLists,
      totalTasks,
      completedTasks,
    },
  };

  if (isNewGuest && guestId) {
    return data(responsePayload, { headers });
  }

  return responsePayload;
};
