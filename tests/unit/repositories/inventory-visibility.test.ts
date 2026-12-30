import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hasInventoryActivity } from '@domain/inventory'

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() }
}))

import { ensureOpenBusinessDay, openAtCurrentVersion } from '../../../src/main/db'
import { BusinessDayRepo } from '../../../src/main/repositories/business-day-repo'
import { TransactionRepo } from '../../../src/main/repositories/transaction-repo'

const tempDirs: string[] = []

function openFreshTestDb(): Database.Database {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vajra-inv-vis-'))
  tempDirs.push(dir)
  const db = openAtCurrentVersion(path.join(dir, 'vajra.db'))
  ensureOpenBusinessDay(db)
  db.exec(`
    INSERT INTO product_group (id, name) VALUES (1, 'Dal');
    INSERT INTO product (id, name, product_group_id, default_bag_size_g)
    VALUES (1, 'Voided Only Dal', 1, 50000), (2, 'Active Dal', 1, 50000);
  `)
  return db
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('BusinessDayRepo.inventory() + hasInventoryActivity', () => {
  it('hides a product whose only transaction was voided while keeping active products', () => {
    const db = openFreshTestDb()
    try {
      const txns = new TransactionRepo(db)
      const days = new BusinessDayRepo(db)

      const voidedSale = txns.createSale({
        mode: 'cash',
        customerId: null,
        walkin: { name: 'Walk in', place: 'Guntur', phone: null },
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

      txns.createPurchase({
        mode: 'cash',
        customerId: null,
        walkin: { name: 'Supplier', place: 'Guntur', phone: null },
        lines: [
          {
            productId: 2,
            isLoose: false,
            bagSizeG: 50_000,
            quintalRate: 500_000,
            perKgRate: null,
            qty: 2,
            loadingCharge: 0
          }
        ],
        additionalCharges: 0,
        cashCollected: 500_000,
        upiCollected: 0,
        remarks: null
      })

      // Before voiding, both products are active.
      expect(
        days
          .inventory()
          .filter(hasInventoryActivity)
          .map((r) => r.productName)
      ).toEqual(['Active Dal', 'Voided Only Dal'])

      // Voiding the sole sale returns Product 1 to all zeros, so it is hidden on Rollover/EOD.
      txns.voidTransaction(voidedSale.id)
      const projected = days.inventory()
      expect(projected.map((r) => r.productName)).toEqual(['Active Dal', 'Voided Only Dal'])
      expect(projected.filter(hasInventoryActivity).map((r) => r.productName)).toEqual([
        'Active Dal'
      ])
    } finally {
      db.close()
    }
  })
})
