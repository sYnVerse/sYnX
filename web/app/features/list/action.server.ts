import type { ActionFunctionArgs } from 'react-router';
import { getRequestWebAuth } from '@synx/backend/services/auth-context.server';
import { CompletionAttributionError, TodoManager } from '@synx/backend/services/to-do-manager';
import { logListActivity } from '@synx/backend/services/list-activity.server';
import type { ListActionContext } from './actions/context';
import { getActiveListAccess, checkListAccessGate } from './actions/access.server';
import { ACCOUNT_INTENTS, LIST_INTENTS } from './actions/index.server';
import { getCloudflareContext } from '@synx/backend/services/context.server';
import {
  getRequestClientId,
  getRequestDeviceId,
} from '@synx/backend/services/list-sync-broadcast.server';

export async function action({ request, context, params }: ActionFunctionArgs) {
  const { env, ctx: execCtx } = getCloudflareContext(context);
  const { userId, email, isLoggedIn } = await getRequestWebAuth(request, context);
  const db = env.DB;
  const activeListId = params.id;
  if (!activeListId) {
    return Response.json({ error: 'Invalid list ID' }, { status: 400 });
  }
  const waitUntil = execCtx?.waitUntil?.bind(execCtx);

  const formData = await request.formData();
  const intent = formData.get('intent');
  if (typeof intent !== 'string' || !intent) {
    return Response.json({ error: 'Invalid intent' }, { status: 400 });
  }
  const actorClientId = getRequestClientId(request, formData);
  const actorDeviceId = getRequestDeviceId(request);

  const scheduleActivityLog = (input: Parameters<typeof logListActivity>[1]) => {
    const promise = logListActivity(db, { ...input, request });
    if (waitUntil) waitUntil(promise);
    else void promise;
  };

  // Own keys only: a plain lookup would match Object.prototype names such as
  // "constructor" (which would return ctx, env included, to the client).
  const accountHandler = Object.hasOwn(ACCOUNT_INTENTS, intent)
    ? ACCOUNT_INTENTS[intent]
    : undefined;
  if (accountHandler) {
    const ctx: ListActionContext = {
      request,
      db,
      env,
      userId,
      email,
      isLoggedIn,
      activeListId,
      formData,
      intent,
      hasOwnership: false,
      isCollaborative: false,
      activeShareMode: null,
      listOwnerId: null,
      todoManager: new TodoManager(db, activeListId),
      scheduleActivityLog,
      waitUntil,
      actorClientId,
      actorDeviceId,
    };
    try {
      return await accountHandler(ctx);
    } catch (error) {
      console.error(`Account action "${intent}" failed:`, error);
      return Response.json({ error: "Couldn't save, change undone" }, { status: 500 });
    }
  }

  const listHandler = Object.hasOwn(LIST_INTENTS, intent) ? LIST_INTENTS[intent] : undefined;
  if (!listHandler) {
    return Response.json({ error: 'Invalid intent' }, { status: 400 });
  }

  const access = await getActiveListAccess(db, activeListId, userId, isLoggedIn);
  const gateResponse = checkListAccessGate(intent, isLoggedIn, access);
  if (gateResponse) {
    return gateResponse;
  }

  const todoManager = new TodoManager(db, activeListId);
  const ctx: ListActionContext = {
    request,
    db,
    env,
    userId,
    email,
    isLoggedIn,
    activeListId,
    formData,
    intent,
    hasOwnership: access.hasOwnership,
    isCollaborative: access.isCollaborative,
    activeShareMode: access.activeShareMode,
    listOwnerId: access.listOwnerId,
    todoManager,
    scheduleActivityLog,
    waitUntil,
    actorClientId,
    actorDeviceId,
  };

  try {
    return await listHandler(ctx);
  } catch (error) {
    console.error(`List action "${intent}" failed:`, error);
    if (error instanceof CompletionAttributionError) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    const isNotFound = error instanceof Error && /not found/i.test(error.message);
    return Response.json(
      { error: isNotFound ? error.message : "Couldn't save, change undone" },
      { status: isNotFound ? 404 : 500 },
    );
  }
}
