/**
 * Thin typed wrappers over D1 prepared statements. Values are always bound to `?` placeholders —
 * never interpolate them into the SQL string.
 */

/** Values that can be bound to a placeholder. SQLite has no boolean type: store 0/1 integers. */
export type SqlValue = string | number | null;

/** All rows returned by a parameterized query. */
export async function queryAll<Row = Record<string, unknown>>(
  db: D1Database,
  sql: string,
  params: readonly SqlValue[] = [],
): Promise<Row[]> {
  const { results } = await db
    .prepare(sql)
    .bind(...params)
    .all<Row>();
  return results;
}

/** The first row returned by a parameterized query, or `null`. */
export async function queryFirst<Row = Record<string, unknown>>(
  db: D1Database,
  sql: string,
  params: readonly SqlValue[] = [],
): Promise<Row | null> {
  return db
    .prepare(sql)
    .bind(...params)
    .first<Row>();
}

/** Runs a parameterized statement that returns no rows (INSERT, UPDATE, ...). */
export async function run(
  db: D1Database,
  sql: string,
  params: readonly SqlValue[] = [],
): Promise<D1Result> {
  return db
    .prepare(sql)
    .bind(...params)
    .run();
}
