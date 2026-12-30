import type { Database } from 'better-sqlite3'

/**
 * Schema version, stored in SQLite's `PRAGMA user_version`. Bump when the schema
 * changes, and add the matching step to MIGRATIONS in the same change (ADR-0013).
 */
export const SCHEMA_VERSION = 10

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
export const MIGRATIONS: Record<number, (database: Database) => void> = {
  /**
   * Add per-Business-Day serial_scheme ('v1' | 'v2'; widened to include 'v3' in migration 9).
   * Existing installs keep 'v1' on their open Business Day so new entries and Edit
   * successors never mix schemes within the same day; the next Rollover opens with the current scheme.
   */
  7: (database) => {
    database.exec(`
      ALTER TABLE business_day ADD COLUMN serial_scheme TEXT NOT NULL DEFAULT 'v2' CHECK (serial_scheme IN ('v1', 'v2'));
      UPDATE business_day SET serial_scheme = 'v1';
    `)
  },
  /**
   * Add per-Business-Day idempotency keys (`client_request_id`) on `txn` and
   * `journal` so duplicate create/edit submissions from the same form session
   * return the original committed row instead of inserting a duplicate.
   */
  8: (database) => {
    database.exec(`
      ALTER TABLE txn ADD COLUMN client_request_id TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_txn_day_client_request
        ON txn(business_day_id, client_request_id)
        WHERE client_request_id IS NOT NULL;
      ALTER TABLE journal ADD COLUMN client_request_id TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_day_client_request
        ON journal(business_day_id, client_request_id)
        WHERE client_request_id IS NOT NULL;
    `)
  },
  /**
   * Extend `business_day.serial_scheme` CHECK constraint and default to include `'v3'`
   * (hyphenated serials, ADR-0009). Rebuilds `business_day` (runs with `foreign_keys = OFF`
   * and `PRAGMA foreign_key_check` enforced by `openAtCurrentVersion`) while preserving
   * every existing Business Day's `serial_scheme` (`'v1'` or `'v2'`) untouched so open days
   * never mix schemes mid-day; the next Rollover opens with `'v3'`.
   */
  9: (database) => {
    database.exec(`
      CREATE TABLE business_day_new (
        id                     INTEGER PRIMARY KEY AUTOINCREMENT,
        start_date             TEXT    NOT NULL,
        status                 TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
        opened_at              TEXT    NOT NULL DEFAULT (datetime('now')),
        closed_at              TEXT,
        credit_sale_reserved   INTEGER NOT NULL DEFAULT 0,
        serial_scheme          TEXT    NOT NULL DEFAULT 'v3' CHECK (serial_scheme IN ('v1', 'v2', 'v3')),
        ledger_generation      INTEGER NOT NULL DEFAULT 0,
        last_export_generation INTEGER
      );
      INSERT INTO business_day_new (
        id, start_date, status, opened_at, closed_at,
        credit_sale_reserved, serial_scheme, ledger_generation, last_export_generation
      )
      SELECT
        id, start_date, status, opened_at, closed_at,
        credit_sale_reserved, serial_scheme, ledger_generation, last_export_generation
      FROM business_day;
      DROP TABLE business_day;
      ALTER TABLE business_day_new RENAME TO business_day;
    `)
  }
}

/** Versions in the released range that have no migration step. Must be empty. */
export function missingMigrations(): number[] {
  const missing: number[] = []
  for (let v = OLDEST_RELEASED_SCHEMA; v < SCHEMA_VERSION; v++) {
    if (!MIGRATIONS[v]) missing.push(v)
  }
  return missing
}
