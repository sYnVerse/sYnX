/**
 * Zero-dependency D1 batch execution helpers for collapsing independent
 * sequential reads and update+select pairs into single round trips.
 */

export type D1QueryResult<T = unknown> = { results?: T[] };
export type D1RowGuard<T> = (row: unknown) => row is T;

export function isRecordRow(row: unknown): row is Record<string, unknown> {
  return row !== null && typeof row === 'object' && !Array.isArray(row);
}

/**
 * Executes 0, 1, or many independent SELECT statements in at most one D1
 * round trip (`db.batch` when multiple statements are provided) and flattens
 * all returned rows into a single array.
 */
export async function executeD1Reads<T>(
  db: D1Database,
  statements: readonly D1PreparedStatement[],
): Promise<T[]> {
  if (statements.length === 0) return [];
  const resultSets =
    statements.length === 1 ? [await statements[0].all<T>()] : await db.batch<T>([...statements]);
  const rows: T[] = [];
  for (const res of resultSets) {
    for (const row of res.results || []) {
      rows.push(row);
    }
  }
  return rows;
}

/**
 * Flattens a slice of `db.batch()` result sets into a single typed array
 * using a runtime row guard.
 */
export function flattenBatchSlice<T>(
  resultSets: ReadonlyArray<D1QueryResult>,
  startIndex: number,
  count: number,
  isRow: D1RowGuard<T>,
): T[] {
  const rows: T[] = [];
  for (let i = startIndex; i < startIndex + count; i++) {
    for (const row of resultSets[i]?.results || []) {
      if (isRow(row)) rows.push(row);
    }
  }
  return rows;
}

/**
 * Runs an optional `UPDATE` followed by a `SELECT` in one `db.batch()` round
 * trip when `updateStmt` is provided, or runs `selectStmt.first()` directly.
 */
export async function runUpdateAndSelect<T>(
  db: D1Database,
  updateStmt: D1PreparedStatement | null,
  selectStmt: D1PreparedStatement,
): Promise<T | null> {
  if (!updateStmt) {
    return selectStmt.first<T>();
  }
  const [, selectRes] = await db.batch<T>([updateStmt, selectStmt]);
  return selectRes.results?.[0] ?? null;
}

/**
 * Runs a pair of independent `db.batch()` statements and returns their result
 * arrays as a strongly typed tuple validated by runtime row guards.
 */
export async function batchPair<A, B>(
  db: D1Database,
  first: D1PreparedStatement,
  second: D1PreparedStatement,
  isA: D1RowGuard<A>,
  isB: D1RowGuard<B>,
): Promise<[A[], B[]]> {
  const [a, b] = await db.batch([first, second]);
  return [(a?.results || []).filter(isA), (b?.results || []).filter(isB)];
}

/**
 * Runs three independent `db.batch()` statements and returns their result
 * arrays as a strongly typed tuple validated by runtime row guards.
 */
export async function batchTriple<A, B, C>(
  db: D1Database,
  first: D1PreparedStatement,
  second: D1PreparedStatement,
  third: D1PreparedStatement,
  isA: D1RowGuard<A>,
  isB: D1RowGuard<B>,
  isC: D1RowGuard<C>,
): Promise<[A[], B[], C[]]> {
  const [a, b, c] = await db.batch([first, second, third]);
  return [
    (a?.results || []).filter(isA),
    (b?.results || []).filter(isB),
    (c?.results || []).filter(isC),
  ];
}
