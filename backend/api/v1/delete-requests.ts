import type { ApiRouteArgs } from '../types';
import { getCloudflareContext } from '../../services/context.server';
import { getRequestApiAuth } from '../../services/auth-context.server';
import {
  computeListAccess,
  prepareListAccess,
  type ListRow,
} from '../../services/api-helpers.server';
import { batchPair } from '../../services/d1-batch.server';
import {
  listPendingDeletesForOwner,
  mapPendingDeleteRow,
  prepareListPendingDeletesForList,
  type PendingDeleteRow,
} from '../../services/pending-deletes.server';

/**
 * GET /api/v1/delete-requests
 *   ?scope=owned          — pending requests on lists the caller owns (default)
 *   ?listId=<id>          — pending requests for one list the caller can access
 */
export async function loader({ request, context }: ApiRouteArgs) {
  const env = getCloudflareContext(context).env;
  const db = env.DB as D1Database;
  const user = await getRequestApiAuth(request, context);

  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const url = new URL(request.url);
  const listId = url.searchParams.get('listId');

  if (listId) {
    const [listRows, requestRows] = await batchPair<ListRow, PendingDeleteRow>(
      db,
      prepareListAccess(db, listId),
      prepareListPendingDeletesForList(db, listId, { authorizeUserId: user.userId }),
    );
    const access = computeListAccess(listRows[0] ?? null, user.userId);
    if (!access.hasAccess) {
      return Response.json({ error: 'Access denied to list' }, { status: 403 });
    }
    return Response.json({ success: true, requests: requestRows.map(mapPendingDeleteRow) });
  }

  const requests = await listPendingDeletesForOwner(db, user.userId);
  return Response.json({ success: true, requests });
}
