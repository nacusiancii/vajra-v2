/**
 * Hard invariant (ADR-0013): upgrading the app never wipes a released database.
 * A schema bump must ship with its migration; this fails CI before a release does.
 *
 * Also exercises the real SQLite v7 → v10 and v9 → v10 migrations end-to-end:
 * existing open Business Days keep their current scheme ('v1' or 'v2') for creates
 * & edits, then Rollover activates hyphenated 'v3' serials.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() }
}))

import { addDays, localToday } from '../../../src/domain/business-day'
import { displayJournalSerial } from '../../../src/domain/journal'
import { dateToDDMMYYYY, displayTxnSerial, printedTxnSerial } from '../../../src/domain/transaction'
import { ensureOpenBusinessDay, openAtCurrentVersion } from '../../../src/main/db'
import { BusinessDayRepo } from '../../../src/main/repositories/business-day-repo'
import { JournalRepo } from '../../../src/main/repositories/journal-repo'
import { TransactionRepo } from '../../../src/main/repositories/transaction-repo'
import {
  OLDEST_RELEASED_SCHEMA,
  SCHEMA_VERSION,
  missingMigrations
} from '../../../src/main/schema-migrations'

/** Verbatim schema v7 DDL (pre-serial_scheme) as shipped in v1.0.0–v1.7.0. */
const V7_SCHEMA = `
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
    credit_sale_reserved INTEGER NOT NULL DEFAULT 0,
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
  CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_day_seq_rev ON journal(business_day_id, seq, rev);
  CREATE TABLE IF NOT EXISTS opening_stock (
    business_day_id  INTEGER NOT NULL REFERENCES business_day(id),
    product_id       INTEGER NOT NULL REFERENCES product(id),
    qty              INTEGER NOT NULL,
    PRIMARY KEY (business_day_id, product_id)
  );
  CREATE TABLE IF NOT EXISTS txn (
    id                  TEXT    PRIMARY KEY,
    business_day_id     INTEGER NOT NULL REFERENCES business_day(id),
    type                TEXT    NOT NULL CHECK (type IN ('SA','PU','RE','PA','EX','IN','ST')),
    seq                 INTEGER NOT NULL,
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
    loading_applied     INTEGER NOT NULL DEFAULT 0 CHECK (loading_applied IN (0, 1)),
    total               INTEGER NOT NULL DEFAULT 0,
    credit_amount       INTEGER NOT NULL DEFAULT 0,
    discount_amount     INTEGER NOT NULL DEFAULT 0,
    remarks             TEXT,
    voided              INTEGER NOT NULL DEFAULT 0,
    successor_id        TEXT    REFERENCES txn(id),
    created_at          TEXT    NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS txn_line (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    txn_id        TEXT    NOT NULL REFERENCES txn(id) ON DELETE CASCADE,
    side          TEXT    NOT NULL DEFAULT 'single' CHECK (side IN ('single','source','target')),
    product_id    INTEGER NOT NULL REFERENCES product(id),
    is_loose      INTEGER NOT NULL DEFAULT 0 CHECK (is_loose IN (0, 1)),
    bag_size_g    INTEGER,
    quintal_rate  INTEGER,
    per_kg_rate   INTEGER,
    qty           REAL    NOT NULL,
    stock_delta   INTEGER NOT NULL,
    line_total    INTEGER NOT NULL DEFAULT 0,
    loading_charge INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_txn_day      ON txn(business_day_id);
  CREATE INDEX IF NOT EXISTS idx_txn_line_txn ON txn_line(txn_id);
  CREATE TABLE IF NOT EXISTS setting (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL
  );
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

const tempDirs: string[] = []

function makeTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vajra-migration-'))
  tempDirs.push(dir)
  return path.join(dir, 'vajra.db')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('schema migrations', () => {
  it('has a migration for every step since the first release', () => {
    expect(missingMigrations()).toEqual([])
  })

  it('keeps the released floor at v1.0.0’s schema (moving it up would wipe shops)', () => {
    expect(OLDEST_RELEASED_SCHEMA).toBe(7)
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(OLDEST_RELEASED_SCHEMA)
  })

  it('migrates v7 to current preserving v1 on the open day and activating v3 at next Rollover', () => {
    const dbPath = makeTempDbPath()
    const v7DayDate = '2026-07-18'
    const v7DateSuffix = dateToDDMMYYYY(v7DayDate)

    // 1. Seed a real v7 database with an open Business Day, masters, a v1 Sale, and a Journal.
    const seed = new Database(dbPath)
    seed.pragma('foreign_keys = ON')
    seed.exec(V7_SCHEMA)
    seed.pragma('user_version = 7')
    seed.prepare(`INSERT INTO place (id, name) VALUES (1, 'Guntur')`).run()
    seed
      .prepare(
        `INSERT INTO customer (id, name, place_id, phone) VALUES (1, 'Ravi', 1, '9876543210')`
      )
      .run()
    seed.prepare(`INSERT INTO product_group (id, name) VALUES (1, 'Dal')`).run()
    seed
      .prepare(
        `INSERT INTO product (id, name, product_group_id, default_bag_size_g) VALUES (1, 'Toor Dal', 1, 50000)`
      )
      .run()
    seed
      .prepare(
        `INSERT INTO product (id, name, product_group_id, default_bag_size_g) VALUES (2, 'Moong Dal', 1, 25000)`
      )
      .run()
    seed
      .prepare(`INSERT INTO business_day (id, start_date, status) VALUES (1, ?, 'open')`)
      .run(v7DayDate)
    const legacySaleId = `SA-C-1-${v7DateSuffix}`
    seed
      .prepare(
        `INSERT INTO txn (id, business_day_id, type, seq, rev, sale_mode, walkin_name, walkin_place, cash_in, total)
         VALUES (?, 1, 'SA', 1, 0, 'cash', 'Walk in', 'Walk in', 300000, 300000)`
      )
      .run(legacySaleId)
    seed
      .prepare(
        `INSERT INTO txn_line (txn_id, side, product_id, is_loose, bag_size_g, quintal_rate, qty, stock_delta, line_total)
         VALUES (?, 'single', 1, 0, 50000, 600000, 1, -50000, 300000)`
      )
      .run(legacySaleId)
    seed
      .prepare(
        `INSERT INTO journal (business_day_id, seq, rev, debit_name, debit_amount)
         VALUES (1, 1, 0, 'Ravi', 10000)`
      )
      .run()
    seed.close()

    // 2. Open with current migrations — existing data preserved and open day stays on 'v1'.
    // Close and reopen once to verify app restarts before Rollover are idempotent and stay 'v1'.
    const firstOpen = openAtCurrentVersion(dbPath)
    expect(firstOpen.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    firstOpen.close()

    const db = openAtCurrentVersion(dbPath)
    try {
      expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)

      const dayRepo = new BusinessDayRepo(db)
      const txnRepo = new TransactionRepo(db)
      const journalRepo = new JournalRepo(db)

      const migratedDay = dayRepo.current()
      expect(migratedDay.startDate).toBe(v7DayDate)
      expect(migratedDay.serialScheme).toBe('v1')

      // Legacy sale still present and formats as v1.
      const existingSale = txnRepo.getById(legacySaleId)!
      expect(existingSale).toBeDefined()
      expect(displayTxnSerial(existingSale)).toBe('C-1')
      expect(printedTxnSerial(existingSale)).toBe('SA-C-1')

      // Creating a new sale on the migrated open day stays v1.
      const newV1Sale = txnRepo.createSale({
        mode: 'cash',
        customerId: null,
        walkin: { name: 'Walk in', place: 'Walk in', phone: null },
        lines: [
          {
            productId: 1,
            isLoose: false,
            bagSizeG: 50_000,
            quintalRate: 600_000,
            perKgRate: null,
            qty: 1,
            loadingCharge: 0
          }
        ],
        additionalCharges: 0,
        loadingApplied: false,
        discountAmount: 0,
        cashCollected: 300_000,
        upiCollected: 0,
        reservedSeq: null,
        remarks: null
      })
      expect(newV1Sale.id).toBe(`SA-C-2-${v7DateSuffix}`)
      expect(displayTxnSerial(newV1Sale)).toBe('C-2')

      // Editing the legacy sale on the migrated open day keeps v1 (never mixes v1 and v2).
      const editedV1Sale = txnRepo.editSale(legacySaleId, {
        mode: 'cash',
        customerId: null,
        walkin: { name: 'Walk in', place: 'Walk in', phone: null },
        lines: [
          {
            productId: 1,
            isLoose: false,
            bagSizeG: 50_000,
            quintalRate: 620_000,
            perKgRate: null,
            qty: 1,
            loadingCharge: 0
          }
        ],
        additionalCharges: 0,
        loadingApplied: false,
        discountAmount: 0,
        cashCollected: 310_000,
        upiCollected: 0,
        reservedSeq: null,
        remarks: null
      })
      expect(editedV1Sale.id).toBe(`SA-C-1.1-${v7DateSuffix}`)
      expect(displayTxnSerial(editedV1Sale)).toBe('C-1.1')

      // Stock Transfer on the migrated v1 open day uses ST-1-DDMMYYYY and displays as '1'
      // via hydrated serialScheme (not misclassified as v3 'ST-1').
      const v1Transfer = txnRepo.createStockTransfer({
        source: [{ productId: 1, bagSizeG: 50_000, qty: 1 }],
        target: [{ productId: 2, bagSizeG: 25_000, qty: 2 }],
        remarks: null
      })
      expect(v1Transfer.id).toBe(`ST-1-${v7DateSuffix}`)
      expect(v1Transfer.serialScheme).toBe('v1')
      expect(displayTxnSerial(v1Transfer)).toBe('1')

      // Existing & edited journals on the migrated open day stay v1 ('J-1' / 'J-1.1').
      const v1Journals = journalRepo.list()
      expect(v1Journals).toHaveLength(1)
      expect(v1Journals[0].serialScheme).toBe('v1')
      expect(displayJournalSerial(v1Journals[0])).toBe('J-1')

      const editedV1Journal = journalRepo.edit(v1Journals[0].id, {
        debit: { name: 'Ravi', amount: 20_000, customerId: null },
        credit: null,
        remarks: null
      })
      expect(editedV1Journal.serialScheme).toBe('v1')
      expect(displayJournalSerial(editedV1Journal)).toBe('J-1.1')
      const voidedV1Journal = journalRepo.get(v1Journals[0].id)!
      expect(voidedV1Journal.successorSerial).toBe('J-1.1')

      // 3. Export EOD + Approve Rollover → next Business Day opens with 'v3'.
      dayRepo.recordEodExport()
      const today = localToday()
      const nextDate = today > v7DayDate ? today : addDays(v7DayDate, 1)
      const nextSuffix = dateToDDMMYYYY(nextDate)

      const rolledDay = dayRepo.approveRollover(nextDate)
      expect(rolledDay.startDate).toBe(nextDate)
      expect(rolledDay.serialScheme).toBe('v3')

      // Every transaction type & Journal on the post-Rollover day uses v3 hyphenated serials.
      const cashSale = txnRepo.createSale({
        mode: 'cash',
        customerId: null,
        walkin: { name: 'Walk in', place: 'Walk in', phone: null },
        lines: [
          {
            productId: 1,
            isLoose: false,
            bagSizeG: 50_000,
            quintalRate: 600_000,
            perKgRate: null,
            qty: 1,
            loadingCharge: 0
          }
        ],
        additionalCharges: 0,
        loadingApplied: false,
        discountAmount: 0,
        cashCollected: 300_000,
        upiCollected: 0,
        reservedSeq: null,
        remarks: null
      })
      expect(cashSale.id).toBe(`S-1-${nextSuffix}`)
      expect(cashSale.serialScheme).toBe('v3')
      expect(displayTxnSerial(cashSale)).toBe('S-1')
      expect(printedTxnSerial(cashSale)).toBe('S-1')

      const editedCashSale = txnRepo.editSale(cashSale.id, {
        mode: 'cash',
        customerId: null,
        walkin: { name: 'Walk in', place: 'Walk in', phone: null },
        lines: [
          {
            productId: 1,
            isLoose: false,
            bagSizeG: 50_000,
            quintalRate: 610_000,
            perKgRate: null,
            qty: 1,
            loadingCharge: 0
          }
        ],
        additionalCharges: 0,
        loadingApplied: false,
        discountAmount: 0,
        cashCollected: 305_000,
        upiCollected: 0,
        reservedSeq: null,
        remarks: null
      })
      expect(editedCashSale.id).toBe(`S-1.1-${nextSuffix}`)
      expect(displayTxnSerial(editedCashSale)).toBe('S-1.1')
      expect(printedTxnSerial(editedCashSale)).toBe('S-1.1')

      const creditSale = txnRepo.createSale({
        mode: 'credit',
        customerId: 1,
        walkin: null,
        lines: [
          {
            productId: 1,
            isLoose: false,
            bagSizeG: 50_000,
            quintalRate: 600_000,
            perKgRate: null,
            qty: 1,
            loadingCharge: 0
          }
        ],
        additionalCharges: 0,
        loadingApplied: false,
        discountAmount: 0,
        cashCollected: 0,
        upiCollected: 0,
        reservedSeq: null,
        remarks: null
      })
      expect(creditSale.id).toBe(`CS-1-${nextSuffix}`)
      expect(displayTxnSerial(creditSale)).toBe('CS-1')
      expect(printedTxnSerial(creditSale)).toBe('CS-1')

      const cashPurchase = txnRepo.createPurchase({
        mode: 'cash',
        customerId: 1,
        walkin: null,
        lines: [
          {
            productId: 1,
            isLoose: false,
            bagSizeG: 50_000,
            quintalRate: 500_000,
            perKgRate: null,
            qty: 2
          }
        ],
        additionalCharges: 0,
        cashCollected: 500_000,
        upiCollected: 0,
        remarks: null
      })
      expect(cashPurchase.id).toBe(`P-1-${nextSuffix}`)
      expect(displayTxnSerial(cashPurchase)).toBe('P-1')

      const creditPurchase = txnRepo.createPurchase({
        mode: 'credit',
        customerId: 1,
        walkin: null,
        lines: [
          {
            productId: 1,
            isLoose: false,
            bagSizeG: 50_000,
            quintalRate: 500_000,
            perKgRate: null,
            qty: 2
          }
        ],
        additionalCharges: 0,
        cashCollected: 0,
        upiCollected: 0,
        remarks: null
      })
      expect(creditPurchase.id).toBe(`CP-1-${nextSuffix}`)
      expect(displayTxnSerial(creditPurchase)).toBe('CP-1')

      const receipt = txnRepo.createMoneyTxn('RE', {
        customerId: 1,
        label: null,
        cashCollected: 50_000,
        upiCollected: 0,
        discountAmount: 0,
        remarks: null
      })
      expect(receipt.id).toBe(`R-1-${nextSuffix}`)
      expect(displayTxnSerial(receipt)).toBe('R-1')

      const payment = txnRepo.createMoneyTxn('PA', {
        customerId: 1,
        label: null,
        cashCollected: 50_000,
        upiCollected: 0,
        discountAmount: 0,
        remarks: null
      })
      expect(payment.id).toBe(`PMT-1-${nextSuffix}`)
      expect(displayTxnSerial(payment)).toBe('PMT-1')

      const income = txnRepo.createMoneyTxn('IN', {
        customerId: null,
        label: 'Commission',
        cashCollected: 10_000,
        upiCollected: 0,
        discountAmount: 0,
        remarks: null
      })
      expect(income.id).toBe(`I-1-${nextSuffix}`)
      expect(displayTxnSerial(income)).toBe('I-1')

      const expense = txnRepo.createMoneyTxn('EX', {
        customerId: null,
        label: 'Tea',
        cashCollected: 5_000,
        upiCollected: 0,
        discountAmount: 0,
        remarks: null
      })
      expect(expense.id).toBe(`E-1-${nextSuffix}`)
      expect(displayTxnSerial(expense)).toBe('E-1')

      const stockTransfer = txnRepo.createStockTransfer({
        source: [{ productId: 1, bagSizeG: 50_000, qty: 1 }],
        target: [{ productId: 2, bagSizeG: 25_000, qty: 2 }],
        remarks: null
      })
      expect(stockTransfer.id).toBe(`ST-1-${nextSuffix}`)
      expect(stockTransfer.serialScheme).toBe('v3')
      expect(displayTxnSerial(stockTransfer)).toBe('ST-1')
      expect(displayTxnSerial(stockTransfer, rolledDay.serialScheme)).toBe('ST-1')

      const v3Journal = journalRepo.create({
        debit: { name: 'Ravi', amount: 10_000, customerId: 1 },
        credit: null,
        remarks: null,
        clientRequestId: 'migrated-journal-idem'
      })
      // Migration v8 → v9 adds SQLite UNIQUE indexes on client_request_id for both tables.
      expect(() =>
        db
          .prepare(
            `INSERT INTO journal (business_day_id, seq, rev, debit_name, debit_amount, client_request_id)
             VALUES (?, 999, 0, 'Dup', 100, 'migrated-journal-idem')`
          )
          .run(dayRepo.current().id)
      ).toThrow(/UNIQUE constraint failed/)
      txnRepo.createMoneyTxn('EX', {
        customerId: null,
        label: 'MigCheck',
        cashCollected: 100,
        upiCollected: 0,
        discountAmount: 0,
        remarks: null,
        clientRequestId: 'migrated-txn-idem'
      })
      expect(() =>
        db
          .prepare(
            `INSERT INTO txn (id, business_day_id, type, seq, rev, total, client_request_id)
             VALUES ('E-999-dup', ?, 'EX', 999, 0, 100, 'migrated-txn-idem')`
          )
          .run(dayRepo.current().id)
      ).toThrow(/UNIQUE constraint failed/)
      expect(v3Journal.serialScheme).toBe('v3')
      expect(displayJournalSerial(v3Journal)).toBe('J-1')
      const editedV3Journal = journalRepo.edit(v3Journal.id, {
        debit: { name: 'Ravi', amount: 15_000, customerId: 1 },
        credit: null,
        remarks: null
      })
      expect(displayJournalSerial(editedV3Journal)).toBe('J-1.1')
      expect(journalRepo.get(v3Journal.id)?.successorSerial).toBe('J-1.1')
    } finally {
      db.close()
    }
  })

  it('migrates v9 to v10 updating business_day CHECK constraint, preserving open v2 day, and activating v3 at Rollover', () => {
    const dbPath = makeTempDbPath()
    const v9DayDate = '2026-12-26'
    const v9DateSuffix = dateToDDMMYYYY(v9DayDate)

    // 1. Seed a real v9 database (with closed v1 day + open v2 day + referencing txn, journal, opening_stock, draft).
    const seed = new Database(dbPath)
    seed.pragma('foreign_keys = ON')
    seed.exec(V7_SCHEMA)
    seed.exec(`
      ALTER TABLE business_day ADD COLUMN serial_scheme TEXT NOT NULL DEFAULT 'v2' CHECK (serial_scheme IN ('v1', 'v2'));
      ALTER TABLE txn ADD COLUMN client_request_id TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_txn_day_client_request
        ON txn(business_day_id, client_request_id) WHERE client_request_id IS NOT NULL;
      ALTER TABLE journal ADD COLUMN client_request_id TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_day_client_request
        ON journal(business_day_id, client_request_id) WHERE client_request_id IS NOT NULL;
    `)
    seed.pragma('user_version = 9')

    seed.prepare(`INSERT INTO place (id, name) VALUES (1, 'Guntur')`).run()
    seed
      .prepare(
        `INSERT INTO customer (id, name, place_id, phone) VALUES (1, 'Ravi', 1, '9876543210')`
      )
      .run()
    seed.prepare(`INSERT INTO product_group (id, name) VALUES (1, 'Dal')`).run()
    seed
      .prepare(
        `INSERT INTO product (id, name, product_group_id, default_bag_size_g)
         VALUES (1, 'Toor Dal', 1, 50000), (2, 'Moong Dal', 1, 25000)`
      )
      .run()
    // Closed historical v1 day + open v2 day
    seed
      .prepare(
        `INSERT INTO business_day (id, start_date, status, closed_at, serial_scheme)
         VALUES (1, '2026-12-25', 'closed', datetime('now'), 'v1')`
      )
      .run()
    seed
      .prepare(
        `INSERT INTO business_day (id, start_date, status, credit_sale_reserved, serial_scheme, ledger_generation, last_export_generation)
         VALUES (2, ?, 'open', 3, 'v2', 2, 2)`
      )
      .run(v9DayDate)
    seed
      .prepare(`INSERT INTO opening_stock (business_day_id, product_id, qty) VALUES (2, 1, 500000)`)
      .run()
    const v2SaleId = `S1-${v9DateSuffix}`
    seed
      .prepare(
        `INSERT INTO txn (id, business_day_id, type, seq, rev, sale_mode, walkin_name, walkin_place, cash_in, total)
         VALUES (?, 2, 'SA', 1, 0, 'cash', 'Walk in', 'Walk in', 300000, 300000)`
      )
      .run(v2SaleId)
    seed
      .prepare(
        `INSERT INTO txn_line (txn_id, side, product_id, is_loose, bag_size_g, quintal_rate, qty, stock_delta, line_total)
         VALUES (?, 'single', 1, 0, 50000, 600000, 1, -50000, 300000)`
      )
      .run(v2SaleId)
    seed
      .prepare(
        `INSERT INTO journal (business_day_id, seq, rev, debit_name, debit_amount)
         VALUES (2, 1, 0, 'Ravi', 10000)`
      )
      .run()
    seed.prepare(`INSERT INTO draft (business_day_id, type, payload) VALUES (2, 'SA', '{}')`).run()
    seed.close()

    // 2. Open at current version (twice to confirm idempotency and FK integrity).
    const firstOpen = openAtCurrentVersion(dbPath)
    expect(firstOpen.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
    expect(firstOpen.pragma('foreign_keys', { simple: true })).toBe(1)
    expect(firstOpen.pragma('foreign_key_check')).toEqual([])
    firstOpen.close()

    const db = openAtCurrentVersion(dbPath)
    try {
      expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION)
      expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
      expect(db.pragma('foreign_key_check')).toEqual([])

      // Closed historical day and open v2 day kept their serial_scheme and rows intact.
      const days = db
        .prepare(`SELECT id, status, serial_scheme FROM business_day ORDER BY id`)
        .all() as Array<{ id: number; status: string; serial_scheme: string }>
      expect(days).toEqual([
        { id: 1, status: 'closed', serial_scheme: 'v1' },
        { id: 2, status: 'open', serial_scheme: 'v2' }
      ])

      // CHECK constraint rejects unknown schemes while allowing v1/v2/v3.
      expect(() =>
        db
          .prepare(
            `INSERT INTO business_day (start_date, status, serial_scheme) VALUES ('2026-12-27', 'closed', 'v4')`
          )
          .run()
      ).toThrow(/CHECK constraint failed/)

      const dayRepo = new BusinessDayRepo(db)
      const txnRepo = new TransactionRepo(db)
      const journalRepo = new JournalRepo(db)

      const migratedDay = dayRepo.current()
      expect(migratedDay.id).toBe(2)
      expect(migratedDay.serialScheme).toBe('v2')
      expect(migratedDay.ledgerGeneration).toBe(2)
      expect(migratedDay.lastExportGeneration).toBe(2)
      expect(
        (
          db.prepare(`SELECT credit_sale_reserved FROM business_day WHERE id = 2`).get() as {
            credit_sale_reserved: number
          }
        ).credit_sale_reserved
      ).toBe(3)
      expect(
        (
          db
            .prepare(`SELECT qty FROM opening_stock WHERE business_day_id = 2 AND product_id = 1`)
            .get() as { qty: number }
        ).qty
      ).toBe(500_000)
      expect(
        (
          db.prepare(`SELECT COUNT(*) AS n FROM draft WHERE business_day_id = 2`).get() as {
            n: number
          }
        ).n
      ).toBe(1)

      // Existing v2 sale, new create, and Edit void-successor stay on v2.
      const existing = txnRepo.getById(v2SaleId)!
      expect(existing.serialScheme).toBe('v2')
      expect(displayTxnSerial(existing, migratedDay.serialScheme)).toBe('S1')

      const editedV2 = txnRepo.editSale(v2SaleId, {
        mode: 'cash',
        customerId: null,
        walkin: { name: 'Walk in', place: 'Walk in', phone: null },
        lines: [
          {
            productId: 1,
            isLoose: false,
            bagSizeG: 50_000,
            quintalRate: 620_000,
            perKgRate: null,
            qty: 1,
            loadingCharge: 0
          }
        ],
        additionalCharges: 0,
        loadingApplied: false,
        discountAmount: 0,
        cashCollected: 310_000,
        upiCollected: 0,
        reservedSeq: null,
        remarks: null
      })
      expect(editedV2.id).toBe(`S1.1-${v9DateSuffix}`)
      expect(displayTxnSerial(editedV2, migratedDay.serialScheme)).toBe('S1.1')

      const v2Transfer = txnRepo.createStockTransfer({
        source: [{ productId: 1, bagSizeG: 50_000, qty: 1 }],
        target: [{ productId: 2, bagSizeG: 25_000, qty: 2 }],
        remarks: null
      })
      expect(v2Transfer.id).toBe(`ST1-${v9DateSuffix}`)
      expect(displayTxnSerial(v2Transfer, migratedDay.serialScheme)).toBe('ST1')

      const v2Journals = journalRepo.list()
      expect(v2Journals).toHaveLength(1)
      expect(v2Journals[0].serialScheme).toBe('v2')
      expect(displayJournalSerial(v2Journals[0])).toBe('J1')
      const editedV2Journal = journalRepo.edit(v2Journals[0].id, {
        debit: { name: 'Ravi', amount: 20_000, customerId: null },
        credit: null,
        remarks: null
      })
      expect(displayJournalSerial(editedV2Journal)).toBe('J1.1')
      expect(journalRepo.get(v2Journals[0].id)?.successorSerial).toBe('J1.1')

      // 3. Approve Rollover → next Business Day opens with 'v3' and hyphenated serials.
      dayRepo.recordEodExport()
      const today = localToday()
      const nextDate = today > v9DayDate ? today : addDays(v9DayDate, 1)
      const nextSuffix = dateToDDMMYYYY(nextDate)

      const rolledDay = dayRepo.approveRollover(nextDate)
      expect(rolledDay.id).toBeGreaterThan(2)
      expect(rolledDay.serialScheme).toBe('v3')

      const v3Sale = txnRepo.createSale({
        mode: 'credit',
        customerId: 1,
        walkin: null,
        lines: [
          {
            productId: 1,
            isLoose: false,
            bagSizeG: 50_000,
            quintalRate: 600_000,
            perKgRate: null,
            qty: 1,
            loadingCharge: 0
          }
        ],
        additionalCharges: 0,
        loadingApplied: false,
        discountAmount: 0,
        cashCollected: 0,
        upiCollected: 0,
        reservedSeq: null,
        remarks: null
      })
      expect(v3Sale.id).toBe(`CS-1-${nextSuffix}`)
      expect(displayTxnSerial(v3Sale, rolledDay.serialScheme)).toBe('CS-1')
      expect(printedTxnSerial(v3Sale)).toBe('CS-1')

      const v3Transfer = txnRepo.createStockTransfer({
        source: [{ productId: 1, bagSizeG: 50_000, qty: 1 }],
        target: [{ productId: 2, bagSizeG: 25_000, qty: 2 }],
        remarks: null
      })
      expect(v3Transfer.id).toBe(`ST-1-${nextSuffix}`)
      expect(displayTxnSerial(v3Transfer, rolledDay.serialScheme)).toBe('ST-1')

      const v3Journal = journalRepo.create({
        debit: { name: 'Ravi', amount: 10_000, customerId: 1 },
        credit: null,
        remarks: null
      })
      expect(v3Journal.serialScheme).toBe('v3')
      expect(displayJournalSerial(v3Journal)).toBe('J-1')
    } finally {
      db.close()
    }
  })

  it('fresh v10 install opens its first Business Day with localToday() and serial_scheme v3', () => {
    const dbPath = makeTempDbPath()
    const db = openAtCurrentVersion(dbPath)
    try {
      ensureOpenBusinessDay(db)
      const day = new BusinessDayRepo(db).current()
      expect(day.startDate).toBe(localToday())
      expect(day.serialScheme).toBe('v3')
    } finally {
      db.close()
    }
  })
})
