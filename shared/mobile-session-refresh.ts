export type TokenSet = {
  accessToken: string;
  refreshToken: string | null;
};

export type SessionTokenStore = {
  getAccessToken(): Promise<string | null>;
  getRefreshToken(): Promise<string | null>;
  setAccessToken(token: string): Promise<void>;
  setRefreshToken(token: string): Promise<void>;
  clearSessionTokens(): Promise<void>;
};

export type RefreshFailureReason =
  | 'no_refresh_token'
  | 'invalid_grant'
  | 'http_error'
  | 'network'
  | 'malformed_response'
  | 'stale_account';

export type RefreshResult =
  | { ok: true; tokens: TokenSet; rotatedRefreshToken: boolean; accountId?: string | null }
  | { ok: false; reason: RefreshFailureReason; status?: number; accountId?: string | null };

export type SessionRefreshController = {
  refresh: (expectedAccountId?: string | null) => Promise<RefreshResult>;
  isRefreshing: () => boolean;
};

export type AccountRefreshTokenLookup = {
  active: boolean;
  refreshToken: string | null;
};

export interface SessionRefreshControllerOptions {
  store: SessionTokenStore;
  tokenEndpoint: string;
  clientId: string;
  fetchImpl?: typeof fetch;
  getAccountId?: () => Promise<string | null>;
  getRefreshTokenForAccount?: (accountId: string | null) => Promise<AccountRefreshTokenLookup>;
  commitTokens?: (
    tokens: TokenSet,
    rotatedRefreshToken: boolean,
    accountId: string | null,
  ) => Promise<boolean>;
}

const INVALID_GRANT_ERRORS = new Set(['invalid_grant', 'invalid_token', 'expired_token']);

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function parseTokenError(data: unknown, status: number): RefreshFailureReason {
  const err = isObjectRecord(data) && typeof data.error === 'string' ? data.error : '';
  if (status === 400 || status === 401 || INVALID_GRANT_ERRORS.has(err)) {
    return 'invalid_grant';
  }
  return 'http_error';
}

function readTokenField(data: unknown, field: 'access_token' | 'refresh_token'): string | null {
  if (!isObjectRecord(data) || !(field in data)) return null;
  const value = data[field];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export async function refreshTokenPair(options: {
  refreshToken: string | null | undefined;
  tokenEndpoint: string;
  clientId: string;
  fetchImpl?: typeof fetch;
}): Promise<RefreshResult> {
  if (!options.refreshToken) {
    return { ok: false, reason: 'no_refresh_token' };
  }

  let res: Response;
  try {
    res = await (options.fetchImpl ?? fetch)(options.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: options.clientId,
        refresh_token: options.refreshToken,
      }).toString(),
    });
  } catch {
    return { ok: false, reason: 'network' };
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    return { ok: false, reason: 'malformed_response', status: res.status };
  }

  if (!res.ok) {
    return { ok: false, reason: parseTokenError(data, res.status), status: res.status };
  }

  const accessToken = readTokenField(data, 'access_token');
  if (!accessToken) {
    return { ok: false, reason: 'malformed_response', status: res.status };
  }

  const nextRefresh = readTokenField(data, 'refresh_token');
  return {
    ok: true,
    tokens: { accessToken, refreshToken: nextRefresh ?? options.refreshToken },
    rotatedRefreshToken: Boolean(nextRefresh),
  };
}

function attachAccountId<T extends RefreshResult>(
  result: T,
  taggedAccountId: string | null | undefined,
): T {
  return taggedAccountId !== undefined ? { ...result, accountId: taggedAccountId } : result;
}

async function isAccountStale(
  options: SessionRefreshControllerOptions,
  taggedAccountId: string | null | undefined,
): Promise<boolean> {
  if (!options.getAccountId || taggedAccountId === undefined) return false;
  return (await options.getAccountId()) !== taggedAccountId;
}

async function resolveRefreshTokenForRun(
  options: SessionRefreshControllerOptions,
  taggedAccountId: string | null | undefined,
): Promise<{ stale: true } | { stale: false; refreshToken: string | null }> {
  if (options.getRefreshTokenForAccount && taggedAccountId !== undefined) {
    const lookup = await options.getRefreshTokenForAccount(taggedAccountId);
    return lookup.active ? { stale: false, refreshToken: lookup.refreshToken } : { stale: true };
  }
  if (await isAccountStale(options, taggedAccountId)) return { stale: true };
  return { stale: false, refreshToken: await options.store.getRefreshToken() };
}

async function persistRefreshedTokens(
  options: SessionRefreshControllerOptions,
  result: Extract<RefreshResult, { ok: true }>,
  taggedAccountId: string | null | undefined,
): Promise<RefreshResult> {
  if (options.commitTokens) {
    const committed = await options.commitTokens(
      result.tokens,
      result.rotatedRefreshToken,
      taggedAccountId ?? null,
    );
    return committed
      ? attachAccountId(result, taggedAccountId)
      : { ok: false, reason: 'stale_account', accountId: taggedAccountId ?? null };
  }
  if (await isAccountStale(options, taggedAccountId)) {
    return { ok: false, reason: 'stale_account', accountId: taggedAccountId };
  }

  await options.store.setAccessToken(result.tokens.accessToken);
  if (result.rotatedRefreshToken && result.tokens.refreshToken) {
    await options.store.setRefreshToken(result.tokens.refreshToken);
  }
  const storedRefresh = result.rotatedRefreshToken
    ? result.tokens.refreshToken
    : await options.store.getRefreshToken();

  return attachAccountId(
    {
      ok: true,
      tokens: { accessToken: result.tokens.accessToken, refreshToken: storedRefresh },
      rotatedRefreshToken: result.rotatedRefreshToken,
    },
    taggedAccountId,
  );
}

async function performAccountRefresh(
  options: SessionRefreshControllerOptions,
  taggedAccountId: string | null | undefined,
): Promise<RefreshResult> {
  const tokenLookup = await resolveRefreshTokenForRun(options, taggedAccountId);
  if (tokenLookup.stale) {
    return { ok: false, reason: 'stale_account', accountId: taggedAccountId };
  }

  const result = await refreshTokenPair({
    refreshToken: tokenLookup.refreshToken,
    tokenEndpoint: options.tokenEndpoint,
    clientId: options.clientId,
    fetchImpl: options.fetchImpl,
  });

  if (!result.ok) {
    if (await isAccountStale(options, taggedAccountId)) {
      return { ok: false, reason: 'stale_account', accountId: taggedAccountId };
    }
    return attachAccountId(result, taggedAccountId);
  }
  return persistRefreshedTokens(options, result, taggedAccountId);
}

export function createSessionRefreshController(
  options: SessionRefreshControllerOptions,
): SessionRefreshController {
  let inflight: { accountId: string | null | undefined; promise: Promise<RefreshResult> } | null =
    null;

  function launchRefresh(accountId: string | null | undefined): Promise<RefreshResult> {
    const promise = performAccountRefresh(options, accountId).finally(() => {
      if (inflight?.promise === promise) inflight = null;
    });
    inflight = { accountId, promise };
    return promise;
  }

  function refresh(expectedAccountId?: string | null): Promise<RefreshResult> {
    if (expectedAccountId === undefined && !options.getAccountId) {
      return inflight?.accountId === undefined && inflight
        ? inflight.promise
        : launchRefresh(undefined);
    }
    return (async () => {
      const resolvedAccountId =
        expectedAccountId !== undefined
          ? expectedAccountId
          : options.getAccountId
            ? await options.getAccountId()
            : undefined;
      if (inflight && inflight.accountId === resolvedAccountId) return inflight.promise;
      return launchRefresh(resolvedAccountId);
    })();
  }

  return {
    refresh,
    isRefreshing: () => inflight != null,
  };
}
