import type { Database } from 'better-sqlite3'
import { localToday, resolveNextBusinessDayStartDate } from '../../domain/business-day'
import { localCalendarDate, planUpdateOpenStartDate } from '../../domain/business-day-date'
import {
  canApproveRollover,
  CURRENT_SERIAL_SCHEME,
  projectInventory,
  type BusinessDay,
  type InventoryRow,
  type ProjectionMovement,
  type ProjectionProduct,
  type SerialScheme,
  type TxnType
} from '../../domain/transaction'

interface DayRow {
  id: number
  start_date: string
  status: 'open' | 'closed'
  opened_at: string
  closed_at: string | null
  serial_scheme: SerialScheme
  ledger_generation: number
  last_export_generation: number | null
}

function rowToDay(row: DayRow): BusinessDay {
  return {
    id: row.id,
    startDate: row.start_date,
    status: row.status,
    openedAt: row.opened_at,
    closedAt: row.closed_at,
    serialScheme: row.serial_scheme,
    ledgerGeneration: row.ledger_generation,
    lastExportGeneration: row.last_export_generation
  }
}

/**
 * Owns the open Business Day, its Opening Stock, the live Inventory projection (ADR-0005),
 * and Rollover (CONTEXT.md). Exactly one Business Day is open at a time (ADR-0001).
 */
export class BusinessDayRepo {
  constructor(private db: Database) {}

  current(): BusinessDay {
    const row = this.db
      .prepare(`SELECT * FROM business_day WHERE status = 'open' ORDER BY id DESC LIMIT 1`)
      .get() as DayRow | undefined
    if (!row) {
      // Defensive: getDb() bootstraps one, but never hand back nothing.
      this.db.prepare(`INSERT INTO business_day (start_date) VALUES (?)`).run(localToday())
      return this.current()
    }
    return rowToDay(row)
  }

  /** The live Inventory projection for the open Business Day (grams / units). */
  inventory(): InventoryRow[] {
    const day = this.current()

    const products = this.db
      .prepare(
        `SELECT p.id, p.name, p.default_bag_size_g AS dbs, pg.name AS group_name
         FROM product p JOIN product_group pg ON pg.id = p.product_group_id`
      )
      .all() as Array<{
      id: number
      name: string
      dbs: number
      group_name: string
    }>

    const projProducts: ProjectionProduct[] = products.map((p) => ({
      id: p.id,
      name: p.name,
      productGroupName: p.group_name,
      defaultBagSizeG: p.dbs
    }))

    const opening = new Map<number, number>()
    for (const r of this.db
      .prepare(`SELECT product_id, qty FROM opening_stock WHERE business_day_id = ?`)
      .all(day.id) as Array<{ product_id: number; qty: number }>) {
      opening.set(r.product_id, r.qty)
    }

    const movements = this.db
      .prepare(
        `SELECT l.product_id, t.type, l.stock_delta
         FROM txn_line l JOIN txn t ON t.id = l.txn_id
         WHERE t.business_day_id = ? AND t.voided = 0`
      )
      .all(day.id) as Array<{ product_id: number; type: TxnType; stock_delta: number }>

    const projMovements: ProjectionMovement[] = movements.map((m) => ({
      productId: m.product_id,
      type: m.type,
      stockDelta: m.stock_delta
    }))

    return projectInventory(projProducts, opening, projMovements)
  }

  /**
   * Record a successful End of Day Report export against the open Business Day.
   * Stamps the pre-read `exportedGeneration` (when valid and ≤ current ledger_generation)
   * so any write that occurred while building the export keeps Approve Rollover locked.
   */
  recordEodExport(exportedGeneration?: number): BusinessDay {
    const day = this.current()
    const target =
      exportedGeneration != null &&
      Number.isInteger(exportedGeneration) &&
      exportedGeneration >= 0 &&
      exportedGeneration <= day.ledgerGeneration
        ? exportedGeneration
        : day.ledgerGeneration
    this.db
      .prepare(
        `UPDATE business_day
         SET last_export_generation = ?
         WHERE id = ? AND status = 'open'`
      )
      .run(target, day.id)
    return this.current()
  }

  /**
   * Change the open Business Day's startDate when the day has no finished transactions,
   * no Journals (including voided), and no Drafts. Date rules match next-biz-day on
   * Rollover: ≥ local today, and strictly after the previous closed day's startDate
   * when one exists.
   */
  updateOpenStartDate(startDate: string): BusinessDay {
    const day = this.current()
    const finishedTxnCount = (
      this.db.prepare(`SELECT COUNT(*) AS n FROM txn WHERE business_day_id = ?`).get(day.id) as {
        n: number
      }
    ).n
    const draftCount = (
      this.db.prepare(`SELECT COUNT(*) AS n FROM draft WHERE business_day_id = ?`).get(day.id) as {
        n: number
      }
    ).n
    const journalCount = (
      this.db
        .prepare(`SELECT COUNT(*) AS n FROM journal WHERE business_day_id = ?`)
        .get(day.id) as {
        n: number
      }
    ).n
    const previousClosed = this.db
      .prepare(
        `SELECT start_date FROM business_day WHERE status = 'closed' ORDER BY id DESC LIMIT 1`
      )
      .get() as { start_date: string } | undefined

    const next = planUpdateOpenStartDate({
      proposedStartDate: startDate.trim(),
      today: localCalendarDate(),
      previousClosedStartDate: previousClosed?.start_date ?? null,
      finishedTxnCount,
      draftCount,
      journalCount
    })

    if (next !== day.startDate) {
      this.db.prepare(`UPDATE business_day SET start_date = ? WHERE id = ?`).run(next, day.id)
    }
    return this.current()
  }

  /**
   * Approve the Rollover: freeze the live projection as the next day's Opening Stock,
   * wipe the closing day's transactional data, Journals and Drafts, close it, and open the next
   * Business Day with the explicit `nextStartDate` (YYYY-MM-DD) from the UI.
   * Requires a fresh EOD export matching the current ledger generation.
   * Returns the newly opened day.
   */
  approveRollover(nextStartDate: string): BusinessDay {
    const day = this.current()
    if (!canApproveRollover(day)) {
      throw new Error('Export Report after the latest entries before approving Rollover')
    }
    const closing = this.inventory()
    const startDate = resolveNextBusinessDayStartDate(nextStartDate, day.startDate, localToday())

    const tx = this.db.transaction(() => {
      this.db.prepare(`DELETE FROM journal WHERE business_day_id = ?`).run(day.id)
      // Drafts are day-scoped and discarded at Rollover (ADR-0010).
      this.db.prepare(`DELETE FROM draft WHERE business_day_id = ?`).run(day.id)
      this.db
        .prepare(
          `DELETE FROM txn_line WHERE txn_id IN (SELECT id FROM txn WHERE business_day_id = ?)`
        )
        .run(day.id)
      this.db.prepare(`DELETE FROM txn WHERE business_day_id = ?`).run(day.id)
      this.db
        .prepare(
          `UPDATE business_day SET status = 'closed', closed_at = datetime('now') WHERE id = ?`
        )
        .run(day.id)

      const next = this.db
        .prepare(`INSERT INTO business_day (start_date, serial_scheme) VALUES (?, ?)`)
        .run(startDate, CURRENT_SERIAL_SCHEME)
      const nextId = Number(next.lastInsertRowid)

      const insertOpening = this.db.prepare(
        `INSERT INTO opening_stock (business_day_id, product_id, qty) VALUES (?, ?, ?)`
      )
      for (const row of closing) {
        // Carry every product forward as-is, negative included: selling stock that is
        // still to arrive is normal, and the shortfall must survive into the next day
        // (ADR-0005 — Opening Stock is the projection's frozen result).
        insertOpening.run(nextId, row.productId, row.closing)
      }
      return nextId
    })

    tx()
    return this.current()
  }
}
