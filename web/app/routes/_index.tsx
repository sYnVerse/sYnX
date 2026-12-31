import type { Route } from './+types/_index';
import { useEffect } from 'react';
import { href, useLoaderData, useLocation, useNavigate } from 'react-router';
import { shouldSuppressGuestImportPromptForSearch } from '~/features/list/guest-import-dismissal';
import { parseSafeRedirectTo } from '@synx/backend/services/auth.server';
import { getRequestWebAuth } from '@synx/backend/services/auth-context.server';
import { getCloudflareContext } from '@synx/backend/services/context.server';
import { findFirstActiveOwnedListId } from '@synx/backend/services/list-archives.server';
import { loader as listLoader } from '~/features/list/loader.server';
import { action as listAction } from '~/features/list/action.server';
import { canAccessList, getActiveListAccess } from '~/features/list/actions/access.server';
import TodoPage from '~/features/list/TodoPage';
import { RouteErrorBoundary } from '~/components/RouteErrorBoundary';
import { SITE_URL, buildDefaultMeta } from '~/lib/seo';

export const meta: Route.MetaFunction = () => buildDefaultMeta({ canonicalUrl: `${SITE_URL}/` });

const UUID_PATH_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

function stripPathSegment(path: string, prefix: string): string | undefined {
  const candidate = path.slice(prefix.length).split(/[?#]/)[0];
  return candidate || undefined;
}

function extractListIdFromRedirectTo(redirectTo: string | undefined): string | undefined {
  if (!redirectTo) return undefined;
  if (redirectTo.startsWith('/list/')) {
    return stripPathSegment(redirectTo, '/list/');
  }
  if (redirectTo.startsWith('/')) {
    const candidate = stripPathSegment(redirectTo, '/');
    return candidate && UUID_PATH_PATTERN.test(candidate) ? candidate : undefined;
  }
  return undefined;
}

function normalizeLocationPathname(location: string): string {
  if (!location.startsWith('http://') && !location.startsWith('https://')) {
    return location;
  }
  try {
    return new URL(location).pathname;
  } catch {
    return location;
  }
}

function extractListIdFromLocation(location: string | null | undefined): string | undefined {
  if (!location) return undefined;
  const path = normalizeLocationPathname(location);
  if (path.startsWith('/list/')) {
    return stripPathSegment(path, '/list/');
  }
  if (path.startsWith('/')) {
    return stripPathSegment(path, '/');
  }
  return undefined;
}

function isRedirectResponse(value: unknown): value is Response {
  return value instanceof Response && value.status >= 300 && value.status < 400;
}

function resolveNextRedirectListId(
  location: string | null,
  currentId: string,
  primaryListId: string | undefined,
): string | null {
  const nextId = extractListIdFromLocation(location);
  if (nextId && nextId !== currentId) return nextId;
  if (primaryListId && primaryListId !== currentId) return primaryListId;
  return null;
}

function buildFallbackIndexData(userId: string, isLoggedIn: boolean, activeListId: string) {
  return {
    userId,
    email: null,
    isLoggedIn,
    settings: {
      emailEnabled: false,
      smsEnabled: false,
      phoneNumber: '',
      phoneCarrier: '',
      discordWebhookUrl: '',
      displayName: 'You',
      displayNameSet: false,
      timeZone: null,
      avatarUrl: null,
      suggestedDisplayName: null,
    },
    signedInAccounts: [],
    lists: [],
    activeListId,
    todos: [],
    pendingDeleteRequests: [],
    ownedPendingDeleteRequests: Promise.resolve([]),
    listActivity: Promise.resolve([]),
    providerProfile: Promise.resolve({ avatarUrl: null, suggestedDisplayName: null }),
    stats: { totalLists: 0, totalTasks: 0, completedTasks: 0 },
  };
}

async function findPrimaryListId(
  db: D1Database | undefined,
  userId: string,
): Promise<string | undefined> {
  if (!db) return undefined;
  try {
    return (await findFirstActiveOwnedListId(db, userId)) ?? undefined;
  } catch (e) {
    console.error('Failed to resolve primary list in _index:', e);
    return undefined;
  }
}

async function getPrimaryListId(
  db: D1Database | undefined,
  userId: string,
): Promise<string | undefined> {
  const existing = await findPrimaryListId(db, userId);
  if (existing) return existing;
  if (!db) return undefined;
  try {
    const defaultListId = crypto.randomUUID();
    await db
      .prepare(
        'INSERT INTO lists (id, name, owner_id, created_at, expiration_ttl) VALUES (?, ?, ?, ?, ?)',
      )
      .bind(defaultListId, 'My Tasks', userId, Date.now(), null)
      .run();
    return defaultListId;
  } catch (e) {
    console.error('Failed to resolve primary list in _index:', e);
    return undefined;
  }
}

async function resolveActiveListIdForIndex(request: Request, context: unknown): Promise<string> {
  const { env } = getCloudflareContext(context);
  const { userId, isLoggedIn } = await getRequestWebAuth(request, context);

  // 1. Check redirectTo query param, honoring it only if the user can access it
  const url = new URL(request.url);
  const safeRedirectTo = parseSafeRedirectTo(url.searchParams.get('redirectTo'));
  const requestedListId = extractListIdFromRedirectTo(safeRedirectTo);
  if (requestedListId && env.DB) {
    const access = await getActiveListAccess(env.DB, requestedListId, userId, isLoggedIn);
    if (canAccessList(access)) {
      return requestedListId;
    }
  }

  // 2. Check existing primary list in DB if logged in (never create default lists on POST)
  if (isLoggedIn && env.DB) {
    const primary = await findPrimaryListId(env.DB, userId);
    if (primary) return primary;
  }

  // 3. Fallback to userId
  return userId;
}

async function followListLoaderRedirects(
  args: { request: Request; context: Route.LoaderArgs['context'] },
  initialId: string,
  primaryListId: string | undefined,
): Promise<{ result: unknown; activeListId: string }> {
  let currentId = initialId;
  let result: unknown;

  for (let attempt = 0; attempt < 3; attempt++) {
    result = await listLoader({
      request: args.request,
      params: { id: currentId },
      context: args.context,
    });
    if (!isRedirectResponse(result)) {
      return { result, activeListId: currentId };
    }
    const nextId = resolveNextRedirectListId(
      result.headers.get('Location'),
      currentId,
      primaryListId,
    );
    if (!nextId) break;
    currentId = nextId;
  }

  return { result, activeListId: currentId };
}

function buildIndexForwardSearch(search: string): string {
  const params = new URLSearchParams(search);
  const forward = new URLSearchParams();
  if (shouldSuppressGuestImportPromptForSearch(search)) {
    forward.set('switched', '1');
  }
  if (params.get('accountLimit') === '1') {
    forward.set('accountLimit', '1');
  }
  return forward.toString();
}

export const loader = async ({ request, context }: Route.LoaderArgs) => {
  const { env } = getCloudflareContext(context);
  const { userId, isLoggedIn } = await getRequestWebAuth(request, context);
  const db = env.DB;

  const url = new URL(request.url);
  const safeRedirectTo = parseSafeRedirectTo(url.searchParams.get('redirectTo'));
  const requestedListId = extractListIdFromRedirectTo(safeRedirectTo);
  const primaryListId = isLoggedIn && db ? await getPrimaryListId(db, userId) : undefined;
  const initialId = requestedListId || primaryListId || userId;

  const { result, activeListId } = await followListLoaderRedirects(
    { request, context },
    initialId,
    primaryListId,
  );

  // Never return a 3xx from _index. If still redirecting, return safe 200 list data.
  if (isRedirectResponse(result)) {
    return buildFallbackIndexData(userId, isLoggedIn, activeListId || userId);
  }
  return result;
};

export const action = async (args: Route.ActionArgs) => {
  const resolvedId = await resolveActiveListIdForIndex(args.request, args.context);
  return listAction({
    ...args,
    params: {
      ...args.params,
      id: resolvedId,
    },
  });
};

export default function Index() {
  const navigate = useNavigate();
  const location = useLocation();
  const loaderData = useLoaderData<typeof listLoader>();
  const activeListId = loaderData?.activeListId;
  const shouldRedirectToList = Boolean(loaderData?.isLoggedIn && activeListId);

  useEffect(() => {
    if (!shouldRedirectToList || !activeListId) return;
    // Softly sync client-side route without triggering a document navigation
    const qs = buildIndexForwardSearch(location.search);
    const target = href('/:id', { id: activeListId });
    void navigate(qs ? `${target}?${qs}` : target, { replace: true });
  }, [navigate, shouldRedirectToList, activeListId, location.search]);

  return <TodoPage isIndexRedirecting={shouldRedirectToList} />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <RouteErrorBoundary error={error} routeId="_index" preset="index" />;
}
