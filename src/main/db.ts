import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { localToday } from '../domain/business-day'
import { MIGRATIONS, OLDEST_RELEASED_SCHEMA, SCHEMA_VERSION } from './schema-migrations'

let db: Database.Database | null = null

function getDbPath(): string {
  const dir = process.env.VAJRA_USER_DATA || app.getPath('userData')
  return path.join(dir, 'vajra.db')
}

/**
 * Integer ledger schema (paise + grams).
 * Money columns and rates are INTEGER paise; bag sizes and stock are INTEGER grams.
 * Every Product has a Default Bag Size. Loose lines store per_kg_rate (paise/kg);
 * bag lines store bag_size_g + quintal_rate.
 */
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS place (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL UNIQUE COLLATE NOCASE,
    created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS customer (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL UNIQUE COLLATE NOCASE,
    place_id    INTEGER NOT NULL REFERENCES place(id),
    phone       TEXT,
    name_te     TEXT,
    place_te    TEXT,
    remarks     TEXT,
    created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS product_group (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL UNIQUE COLLATE NOCASE,
    created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS product (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    name                 TEXT    NOT NULL UNIQUE COLLATE NOCASE,
    product_group_id     INTEGER NOT NULL REFERENCES product_group(id),
    default_bag_size_g   INTEGER NOT NULL CHECK (default_bag_size_g IN (25000, 30000, 50000)),
    name_te              TEXT,
    remarks              TEXT,
    created_at           TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at           TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS business_day (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    start_date      TEXT    NOT NULL,
    status          TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    opened_at       TEXT    NOT NULL DEFAULT (datetime('now')),
    closed_at       TEXT,
    -- High-water for Credit Sale sequences reserved at voucher print before finish (ADR-0009).
    -- Invoice and voucher share the same transaction ID; this only holds pre-finish reservations.
    credit_sale_reserved INTEGER NOT NULL DEFAULT 0,
    -- Serial numbering scheme for this Business Day (ADR-0009, ADR-0013).
    -- Upgraded open days keep their existing scheme ('v1' or 'v2') until Rollover;
    -- fresh v10 installs and post-Rollover days open 'v3' (hyphenated serials).
    serial_scheme TEXT NOT NULL DEFAULT 'v3' CHECK (serial_scheme IN ('v1', 'v2', 'v3')),
    -- Exportable-record watermark: bumped on every finished txn write and Journal write (create / Edit / Cancel).
    -- last_export_generation is set when EOD export succeeds; Approve requires equality.
    ledger_generation INTEGER NOT NULL DEFAULT 0,
    last_export_generation INTEGER
  );

  CREATE TABLE IF NOT EXISTS journal (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    business_day_id     INTEGER NOT NULL REFERENCES business_day(id),
    seq                 INTEGER NOT NULL,
    rev                 INTEGER NOT NULL DEFAULT 0,
    debit_name          TEXT,
    debit_amount        INTEGER,
    debit_customer_id   INTEGER REFERENCES customer(id) ON DELETE SET NULL,
    credit_name         TEXT,
    credit_amount       INTEGER,
    credit_customer_id  INTEGER REFERENCES customer(id) ON DELETE SET NULL,
    remarks             TEXT,
    voided              INTEGER NOT NULL DEFAULT 0 CHECK (voided IN (0, 1)),
    successor_id        INTEGER REFERENCES journal(id),
    client_request_id   TEXT,
    created_at          TEXT    NOT NULL DEFAULT (datetime('now')),
    CHECK (
      (
        (
          debit_name IS NOT NULL AND length(trim(debit_name)) > 0
          AND debit_amount IS NOT NULL AND debit_amount > 0
        )
        OR
        (
          credit_name IS NOT NULL AND length(trim(credit_name)) > 0
          AND credit_amount IS NOT NULL AND credit_amount > 0
        )
      )
      AND
      ((debit_name IS NULL) = (debit_amount IS NULL))
      AND
      ((credit_name IS NULL) = (credit_amount IS NULL))
      AND
      (debit_customer_id IS NULL OR (debit_name IS NOT NULL AND length(trim(debit_name)) > 0))
      AND
      (credit_customer_id IS NULL OR (credit_name IS NOT NULL AND length(trim(credit_name)) > 0))
    )
  );

  CREATE INDEX IF NOT EXISTS idx_journal_day ON journal(business_day_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_day_seq_rev
    ON journal(business_day_id, seq, rev);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_day_client_request
    ON journal(business_day_id, client_request_id)
    WHERE client_request_id IS NOT NULL;

  CREATE TABLE IF NOT EXISTS opening_stock (
    business_day_id  INTEGER NOT NULL REFERENCES business_day(id),
    product_id       INTEGER NOT NULL REFERENCES product(id),
    -- Grams on hand at Business Day open.
    qty              INTEGER NOT NULL,
    PRIMARY KEY (business_day_id, product_id)
  );

  CREATE TABLE IF NOT EXISTS txn (
    id                  TEXT    PRIMARY KEY,
    business_day_id     INTEGER NOT NULL REFERENCES business_day(id),
    type                TEXT    NOT NULL CHECK (type IN ('SA','PU','RE','PA','EX','IN','ST')),
    -- Base day sequence for (type, sale_mode); Edit successors keep the same seq (ADR-0009).
    seq                 INTEGER NOT NULL,
    -- Edit revision: 0 = first finish; 1+ = void-plus-successor chain (.1, .2 in the ID).
    rev                 INTEGER NOT NULL DEFAULT 0,
    sale_mode           TEXT    CHECK (sale_mode IN ('cash','credit')),
    customer_id         INTEGER REFERENCES customer(id),
    walkin_name         TEXT,
    walkin_place        TEXT,
    walkin_phone        TEXT,
    label               TEXT,
    cash_in             INTEGER NOT NULL DEFAULT 0,
    upi_in              INTEGER NOT NULL DEFAULT 0,
    cash_out            INTEGER NOT NULL DEFAULT 0,
    upi_out             INTEGER NOT NULL DEFAULT 0,
    additional_charges  INTEGER NOT NULL DEFAULT 0,
    loading_charges     INTEGER NOT NULL DEFAULT 0,
    -- 1 when cashier opted into Loading Charge on a Sale (even if computed amount is ₹0).
    -- 0 for Purchases and all other types. Used to rehydrate the cart toggle on Edit.
    loading_applied     INTEGER NOT NULL DEFAULT 0 CHECK (loading_applied IN (0, 1)),
    total               INTEGER NOT NULL DEFAULT 0,
    credit_amount       INTEGER NOT NULL DEFAULT 0,
    -- SA: Sale Discount (rupee reduction of total). RE/PA: Settlement Discount write-off.
    -- 0 for Purchase, Expense, Income, Stock Transfer.
    discount_amount     INTEGER NOT NULL DEFAULT 0,
    remarks             TEXT,
    voided              INTEGER NOT NULL DEFAULT 0,
    successor_id        TEXT    REFERENCES txn(id),
    client_request_id   TEXT,
    created_at          TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS txn_line (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    txn_id        TEXT    NOT NULL REFERENCES txn(id) ON DELETE CASCADE,
    side          TEXT    NOT NULL DEFAULT 'single' CHECK (side IN ('single','source','target')),
    product_id    INTEGER NOT NULL REFERENCES product(id),
    -- 1 = Loose (qty is kg, per_kg_rate set, bag_size_g null); 0 = bag line.
    is_loose      INTEGER NOT NULL DEFAULT 0 CHECK (is_loose IN (0, 1)),
    bag_size_g    INTEGER,
    quintal_rate  INTEGER,
    -- Paise per kg; set only for Loose lines.
    per_kg_rate   INTEGER,
    -- Bag count for bag lines; kilograms for Loose.
    qty           REAL    NOT NULL,
    -- Grams.
    stock_delta   INTEGER NOT NULL,
    line_total    INTEGER NOT NULL DEFAULT 0,
    -- Paise. Sale lines: the Loading Charge promised for this line; the txn's
    -- loading_charges is their sum. 0 on every other line.
    loading_charge INTEGER NOT NULL DEFAULT 0
  );

  CREATE INDEX IF NOT EXISTS idx_txn_day      ON txn(business_day_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_txn_day_client_request
    ON txn(business_day_id, client_request_id)
    WHERE client_request_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_txn_line_txn ON txn_line(txn_id);

  CREATE TABLE IF NOT EXISTS setting (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL
  );

  -- Day-scoped parked carts outside the transactional ledger (ADR-0010).
  -- Payload is JSON cart state; never contributes to Inventory or drawer totals.
  CREATE TABLE IF NOT EXISTS draft (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    business_day_id  INTEGER NOT NULL REFERENCES business_day(id),
    type             TEXT    NOT NULL CHECK (type IN ('SA', 'PU')),
    payload          TEXT    NOT NULL,
    created_at       TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at       TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_draft_day ON draft(business_day_id);
`

/**
 * Delete the DB and its WAL/SHM siblings. Throws on failure — a half-wiped DB
 * must never be silently reopened and stamped with the current version.
 */
function wipeDbFiles(dbPath: string): void {
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(`${dbPath}${suffix}`, { force: true })
  }
}

function userVersion(database: Database.Database): number {
  return database.pragma('user_version', { simple: true }) as number
}

function hasTables(database: Database.Database): boolean {
  const row = database.prepare(`SELECT count(*) AS n FROM sqlite_master`).get() as { n: number }
  return row.n > 0
}

function open(dbPath: string): Database.Database {
  const database = new Database(dbPath)
  database.pragma('journal_mode = WAL')
  database.pragma('foreign_keys = ON')
  return database
}

/**
 * Open the database at SCHEMA_VERSION (ADR-0013).
 *
 * - Fresh (no tables): create the current schema, stamp the version.
 * - Pre-release (tables but user_version 0, or older than OLDEST_RELEASED_SCHEMA):
 *   wipe and recreate. Only alpha builds ever wrote these.
 * - Released (OLDEST_RELEASED_SCHEMA up to SCHEMA_VERSION): migrate step by step.
 *   Never wiped; a missing step fails loudly and leaves the file untouched.
 * - Newer version (file from a newer app): fail loudly. Never wipe newer data.
 */
export function openAtCurrentVersion(dbPath: string): Database.Database {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })

  let database = open(dbPath)
  const found = userVersion(database)

  if ((found === 0 && hasTables(database)) || (found > 0 && found < OLDEST_RELEASED_SCHEMA)) {
    database.close()
    wipeDbFiles(dbPath)
    database = open(dbPath)
  }

  const version = userVersion(database)
  if (version > SCHEMA_VERSION) {
    database.close()
    throw new Error(
      `Database is schema v${version}, newer than this app's v${SCHEMA_VERSION} — update the app`
    )
  }

  if (version === 0) {
    database.transaction(() => {
      database.exec(SCHEMA)
      database.pragma(`user_version = ${SCHEMA_VERSION}`)
    })()
    return database
  }

  for (let v = version; v < SCHEMA_VERSION; v++) {
    const step = MIGRATIONS[v]
    if (!step) {
      database.close()
      throw new Error(`No migration from schema v${v} to v${v + 1} — the shop's data was kept`)
    }
    // Disable foreign keys outside the transaction so table-rebuild migrations follow
    // SQLite's documented 12-step procedure, then enforce integrity via foreign_key_check
    // before committing and re-enabling foreign_keys.
    try {
      database.pragma('foreign_keys = OFF')
      database.transaction(() => {
        step(database)
        const violations = database.pragma('foreign_key_check') as unknown[]
        if (violations.length > 0) {
          throw new Error(
            `Migration v${v} → v${v + 1} violated foreign keys: ${JSON.stringify(violations.slice(0, 5))}`
          )
        }
        database.pragma(`user_version = ${v + 1}`)
      })()
    } catch (err) {
      database.close()
      throw err
    } finally {
      if (database.open) database.pragma('foreign_keys = ON')
    }
  }
  return database
}

export function getDb(): Database.Database {
  if (!db) {
    db = openAtCurrentVersion(getDbPath())
    ensureOpenBusinessDay(db)
  }
  return db
}

/**
 * Vajra always has exactly one open Business Day (ADR-0001). On first launch there is
 * none, so bootstrap one anchored to today with empty Opening Stock. Subsequent days are
 * opened by Rollover approval.
 */
export function ensureOpenBusinessDay(database: Database.Database): void {
  const open = database.prepare(`SELECT id FROM business_day WHERE status = 'open'`).get()
  if (!open) {
    database.prepare(`INSERT INTO business_day (start_date) VALUES (?)`).run(localToday())
  }
}

export function closeDb(): void {
  if (db) {
    db.close()
    db = null
  }
}
