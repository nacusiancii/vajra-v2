import type { Database } from 'better-sqlite3'

/**
 * Schema version, stored in SQLite's `PRAGMA user_version`. Bump when the schema
 * changes, and add the matching step to MIGRATIONS in the same change (ADR-0013).
 */
export const SCHEMA_VERSION = 7

/**
 * The schema shipped in v1.0.0, the first public release. A database at this
 * version or newer holds a shop's real data: it is migrated, never wiped.
 * Older databases only ever came from pre-release builds and are wiped.
 */
export const OLDEST_RELEASED_SCHEMA = 7

/**
 * Stepwise migrations: MIGRATIONS[n] upgrades a database from version n to n+1.
 * Every version from OLDEST_RELEASED_SCHEMA up to SCHEMA_VERSION - 1 needs a step;
 * a unit test enforces it so a bump without a migration fails CI, not the shop.
 */
export const MIGRATIONS: Record<number, (database: Database) => void> = {}

/** Versions in the released range that have no migration step. Must be empty. */
export function missingMigrations(): number[] {
  const missing: number[] = []
  for (let v = OLDEST_RELEASED_SCHEMA; v < SCHEMA_VERSION; v++) {
    if (!MIGRATIONS[v]) missing.push(v)
  }
  return missing
}
