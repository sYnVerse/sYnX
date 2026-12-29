import { resolveDisplayName } from './user-profile.server';

export const MAX_WEB_ACCOUNTS = 5;

export interface WebAccountSlot {
  vaultId: string;
  userId: string;
  email: string;
  displayName: string | null;
  accessToken: string;
  refreshToken: string | null;
  sessionId: string | null;
  updatedAt: number;
}

export interface WebAccountSummary {
  userId: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
}

export function generateVaultId(): string {
  return crypto.randomUUID();
}

type RawSlotRow = {
  vault_id: string;
  user_id: string;
  email: string;
  display_name: string | null;
  access_token: string;
  refresh_token: string | null;
  session_id: string | null;
  updated_at: number;
};

function mapSlotRow(row: RawSlotRow): WebAccountSlot {
  return {
    vaultId: row.vault_id,
    userId: row.user_id,
    email: row.email,
    displayName: row.display_name ?? null,
    accessToken: row.access_token,
    refreshToken: row.refresh_token ?? null,
    sessionId: row.session_id ?? null,
    updatedAt: Number(row.updated_at),
  };
}

export type VaultAccountSummaryRow = {
  user_id: string;
  email: string;
  settings_display_name: string | null;
  slot_display_name: string | null;
  avatar_url: string | null;
};

export function prepareListVaultAccounts(db: D1Database, vaultId: string): D1PreparedStatement {
  return db
    .prepare(
      `SELECT
         s.user_id AS user_id,
         COALESCE(NULLIF(u.email, ''), s.email) AS email,
         u.display_name AS settings_display_name,
         s.display_name AS slot_display_name,
         u.avatar_url AS avatar_url
       FROM web_account_slots s
       LEFT JOIN user_settings u ON u.user_id = s.user_id
       WHERE s.vault_id = ?
       ORDER BY s.updated_at DESC, s.user_id ASC`,
    )
    .bind(vaultId);
}

export function mapVaultAccountRows(
  rows: readonly VaultAccountSummaryRow[] | undefined,
): WebAccountSummary[] {
  return (rows || []).map((row) => ({
    userId: row.user_id,
    email: row.email,
    displayName: resolveDisplayName(row.settings_display_name ?? row.slot_display_name),
    avatarUrl: row.avatar_url ?? null,
  }));
}

/**
 * Returns non-sensitive metadata for all signed-in accounts in a browser vault,
 * ordered most-recently-used first. Never includes tokens or session IDs.
 */
export async function listVaultAccounts(
  db: D1Database,
  vaultId: string,
): Promise<WebAccountSummary[]> {
  if (!vaultId) return [];
  const { results } = await prepareListVaultAccounts(db, vaultId).all<VaultAccountSummaryRow>();
  return mapVaultAccountRows(results);
}

export async function listVaultSlots(db: D1Database, vaultId: string): Promise<WebAccountSlot[]> {
  if (!vaultId) return [];
  const { results } = await db
    .prepare(
      `SELECT vault_id, user_id, email, display_name, access_token, refresh_token, session_id, updated_at
       FROM web_account_slots
       WHERE vault_id = ?
       ORDER BY updated_at DESC, user_id ASC`,
    )
    .bind(vaultId)
    .all<RawSlotRow>();
  return (results || []).map(mapSlotRow);
}

export async function getVaultAccount(
  db: D1Database,
  vaultId: string,
  userId: string,
): Promise<WebAccountSlot | null> {
  if (!vaultId || !userId) return null;
  const row = await db
    .prepare(
      `SELECT vault_id, user_id, email, display_name, access_token, refresh_token, session_id, updated_at
       FROM web_account_slots
       WHERE vault_id = ? AND user_id = ?`,
    )
    .bind(vaultId, userId)
    .first<RawSlotRow>();
  return row ? mapSlotRow(row) : null;
}

export async function countVaultAccounts(db: D1Database, vaultId: string): Promise<number> {
  if (!vaultId) return 0;
  const row = await db
    .prepare('SELECT COUNT(*) AS count FROM web_account_slots WHERE vault_id = ?')
    .bind(vaultId)
    .first<{ count: number }>();
  return Number(row?.count ?? 0);
}

/**
 * Inserts or updates an account slot in the vault. Re-signing into an already
 * linked account always succeeds even when 5/5 slots are occupied; adding a 6th
 * distinct account returns `{ ok: false, reason: "limit_reached" }`.
 */
export async function upsertVaultAccount(
  db: D1Database,
  slot: WebAccountSlot,
): Promise<{ ok: true } | { ok: false; reason: 'limit_reached' }> {
  const existing = await db
    .prepare('SELECT user_id FROM web_account_slots WHERE vault_id = ? AND user_id = ?')
    .bind(slot.vaultId, slot.userId)
    .first<{ user_id: string }>();

  if (!existing) {
    const count = await countVaultAccounts(db, slot.vaultId);
    if (count >= MAX_WEB_ACCOUNTS) {
      return { ok: false, reason: 'limit_reached' };
    }
  }

  await db
    .prepare(
      `INSERT INTO web_account_slots (
         vault_id, user_id, email, display_name, access_token, refresh_token, session_id, updated_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(vault_id, user_id) DO UPDATE SET
         email = excluded.email,
         display_name = COALESCE(excluded.display_name, web_account_slots.display_name),
         access_token = excluded.access_token,
         refresh_token = COALESCE(excluded.refresh_token, web_account_slots.refresh_token),
         session_id = COALESCE(excluded.session_id, web_account_slots.session_id),
         updated_at = excluded.updated_at`,
    )
    .bind(
      slot.vaultId,
      slot.userId,
      slot.email,
      slot.displayName,
      slot.accessToken,
      slot.refreshToken,
      slot.sessionId,
      slot.updatedAt,
    )
    .run();

  return { ok: true };
}

export async function updateVaultAccountTokens(
  db: D1Database,
  vaultId: string,
  userId: string,
  patch: {
    accessToken: string;
    refreshToken?: string | null;
    sessionId?: string | null;
    updatedAt?: number;
  },
): Promise<void> {
  if (!vaultId || !userId) return;
  await db
    .prepare(
      `UPDATE web_account_slots
       SET access_token = ?,
           refresh_token = COALESCE(?, refresh_token),
           session_id = COALESCE(?, session_id),
           updated_at = ?
       WHERE vault_id = ? AND user_id = ?`,
    )
    .bind(
      patch.accessToken,
      patch.refreshToken ?? null,
      patch.sessionId ?? null,
      patch.updatedAt ?? Date.now(),
      vaultId,
      userId,
    )
    .run();
}

export async function removeVaultAccount(
  db: D1Database,
  vaultId: string,
  userId: string,
): Promise<WebAccountSlot[]> {
  if (!vaultId) return [];
  await db
    .prepare('DELETE FROM web_account_slots WHERE vault_id = ? AND user_id = ?')
    .bind(vaultId, userId)
    .run();
  return listVaultSlots(db, vaultId);
}

export async function clearVault(db: D1Database, vaultId: string): Promise<void> {
  if (!vaultId) return;
  await db.prepare('DELETE FROM web_account_slots WHERE vault_id = ?').bind(vaultId).run();
}
