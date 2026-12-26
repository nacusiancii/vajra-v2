import type { Database } from 'better-sqlite3'
import type { Master } from '../../shared/master-import'
import type { MasterFlushPreview } from '../../shared/api'
import type { BusinessDayRepo } from './business-day-repo'
import type { DraftRepo } from './draft-repo'

export class MasterFlushRepo {
  constructor(
    private db: Database,
    private businessDay: BusinessDayRepo,
    private drafts: DraftRepo
  ) {}

  preview(master: Master): MasterFlushPreview {
    if (master !== 'Product' && master !== 'Customer') throw new Error('Unknown master')
    const day = this.businessDay.current()
    if (this.db.prepare('SELECT 1 FROM txn WHERE business_day_id = ? LIMIT 1').get(day.id)) {
      throw new Error('Flush is only available before the first transaction of the Business Day.')
    }

    // Drafts live outside the ledger and store references in their cart payloads.
    const inDraft = new Set<number>()
    for (const { payload } of this.drafts.list()) {
      if (master === 'Product') {
        for (const line of payload.lines) {
          if (line.productId != null) inDraft.add(line.productId)
        }
      } else if (payload.counterpartyMode === 'customer' && payload.customerId != null) {
        inDraft.add(payload.customerId)
      }
    }

    const rows =
      master === 'Product'
        ? this.db
            .prepare(
              `SELECT p.id, s.qty FROM product p
               LEFT JOIN opening_stock s ON s.product_id = p.id AND s.business_day_id = ?
               ORDER BY p.id`
            )
            .all(day.id)
        : this.db.prepare('SELECT id FROM customer ORDER BY id').all()

    const targets: number[] = []
    let keptForStock = 0
    let keptForDrafts = 0
    for (const { id, qty } of rows as { id: number; qty?: number | null }[]) {
      if (qty != null && qty !== 0) keptForStock++
      else if (inDraft.has(id)) keptForDrafts++
      else targets.push(id)
    }
    return { master, dayId: day.id, targets, keptForStock, keptForDrafts }
  }

  flush(reviewed: MasterFlushPreview): void {
    this.db.transaction(() => {
      const { master, dayId, targets } = this.preview(reviewed.master)
      if (
        dayId !== reviewed.dayId ||
        targets.length !== reviewed.targets.length ||
        targets.some((id, i) => id !== reviewed.targets[i])
      ) {
        throw new Error('Master data changed. Review the entries again before flushing.')
      }

      // Bind the entire set once per statement, even for catalogs above SQLite's parameter limit.
      const ids = JSON.stringify(targets)
      if (master === 'Product') {
        // Closed days can still hold Opening Stock rows for a Product now at zero.
        this.db
          .prepare('DELETE FROM opening_stock WHERE product_id IN (SELECT value FROM json_each(?))')
          .run(ids)
        this.db.prepare('DELETE FROM product WHERE id IN (SELECT value FROM json_each(?))').run(ids)
      } else {
        this.db
          .prepare('DELETE FROM customer WHERE id IN (SELECT value FROM json_each(?))')
          .run(ids)
      }
    })()
  }
}
