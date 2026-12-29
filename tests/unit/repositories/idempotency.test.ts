/**
 * Hard ledger invariant: duplicate create/edit IPC submissions carrying the same
 * `clientRequestId` return the original row without duplicating ledger/journal
 * entries or double-bumping `ledger_generation`, and finishing a Draft removes it
 * atomically in the same SQLite transaction.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() }
}))

import { ensureOpenBusinessDay, openAtCurrentVersion } from '../../../src/main/db'
import { BusinessDayRepo } from '../../../src/main/repositories/business-day-repo'
import { DraftRepo } from '../../../src/main/repositories/draft-repo'
import { JournalRepo } from '../../../src/main/repositories/journal-repo'
import { SettingsRepo } from '../../../src/main/repositories/settings-repo'
import { TransactionRepo } from '../../../src/main/repositories/transaction-repo'

const tempDirs: string[] = []

function openFreshTestDb(): Database.Database {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vajra-idem-'))
  tempDirs.push(dir)
  const db = openAtCurrentVersion(path.join(dir, 'vajra.db'))
  ensureOpenBusinessDay(db)
  db.exec(`
    INSERT INTO place (id, name) VALUES (1, 'Guntur');
    INSERT INTO customer (id, name, place_id, phone) VALUES (1, 'Ravi Kumar', 1, '9876543210');
    INSERT INTO product_group (id, name) VALUES (1, 'Dal');
    INSERT INTO product (id, name, product_group_id, default_bag_size_g)
    VALUES (1, 'Toor Dal', 1, 50000), (2, 'Toor Dal 25kg', 1, 25000);
  `)
  return db
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('TransactionRepo & JournalRepo idempotency', () => {
  it('deduplicates createSale, createPurchase, createMoneyTxn, createStockTransfer, and createJournal by clientRequestId', () => {
    const db = openFreshTestDb()
    try {
      const txns = new TransactionRepo(db)
      const journals = new JournalRepo(db)
      const days = new BusinessDayRepo(db)

      const saleInput = {
        mode: 'credit' as const,
        customerId: 1,
        walkin: null,
        lines: [
          {
            productId: 1,
            isLoose: false,
            bagSizeG: 50_000,
            quintalRate: 600_000,
            perKgRate: null,
            qty: 2,
            loadingCharge: 0
          }
        ],
        additionalCharges: 0,
        loadingApplied: false,
        discountAmount: 0,
        cashCollected: 0,
        upiCollected: 0,
        reservedSeq: null,
        remarks: null,
        clientRequestId: 'req-sale-1'
      }
      const s1 = txns.createSale(saleInput)
      const genAfterSale = days.current().ledgerGeneration
      const s2 = txns.createSale(saleInput)
      expect(s2.id).toBe(s1.id)
      expect(days.current().ledgerGeneration).toBe(genAfterSale)

      // Replay with the same clientRequestId must succeed even if mutable Customer
      // data (e.g. phone required on Credit Sales) changed after the original commit.
      db.prepare(`UPDATE customer SET phone = NULL WHERE id = 1`).run()
      const s3 = txns.createSale(saleInput)
      expect(s3.id).toBe(s1.id)
      db.prepare(`UPDATE customer SET phone = '9876543210' WHERE id = 1`).run()

      const purchaseInput = {
        mode: 'cash' as const,
        customerId: 1,
        walkin: null,
        lines: [
          {
            productId: 1,
            isLoose: false,
            bagSizeG: 50_000,
            quintalRate: 500_000,
            perKgRate: null,
            qty: 4
          }
        ],
        additionalCharges: 0,
        cashCollected: 1_000_000,
        upiCollected: 0,
        remarks: null,
        clientRequestId: 'req-purchase-1'
      }
      const p1 = txns.createPurchase(purchaseInput)
      const p2 = txns.createPurchase(purchaseInput)
      expect(p2.id).toBe(p1.id)

      const moneyInput = {
        customerId: 1,
        label: null,
        cashCollected: 100_000,
        upiCollected: 0,
        discountAmount: 0,
        remarks: null,
        clientRequestId: 'req-receipt-1'
      }
      const m1 = txns.createMoneyTxn('RE', moneyInput)
      const m2 = txns.createMoneyTxn('RE', moneyInput)
      expect(m2.id).toBe(m1.id)

      const stInput = {
        source: [{ productId: 1, bagSizeG: 50_000, qty: 1 }],
        target: [{ productId: 2, bagSizeG: 25_000, qty: 2 }],
        remarks: null,
        clientRequestId: 'req-st-1'
      }
      const st1 = txns.createStockTransfer(stInput)
      const st2 = txns.createStockTransfer(stInput)
      expect(st2.id).toBe(st1.id)

      expect(txns.list()).toHaveLength(4)

      const journalInput = {
        debit: { name: 'Ravi Kumar', amount: 50_000, customerId: 1 },
        credit: null,
        remarks: null,
        clientRequestId: 'req-journal-1'
      }
      const j1 = journals.create(journalInput)
      const genAfterJournal = days.current().ledgerGeneration
      const j2 = journals.create(journalInput)
      expect(j2.id).toBe(j1.id)
      expect(journals.list()).toHaveLength(1)
      expect(days.current().ledgerGeneration).toBe(genAfterJournal)
    } finally {
      db.close()
    }
  })

  it('deduplicates editSale and editJournal with the same clientRequestId while still blocking edits of voided rows under a new key', () => {
    const db = openFreshTestDb()
    try {
      const txns = new TransactionRepo(db)
      const journals = new JournalRepo(db)

      const baseSale = {
        mode: 'credit' as const,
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
      }
      const original = txns.createSale({ ...baseSale, clientRequestId: 'sale-create' })
      const edit = { editId: original.id, input: { ...baseSale, clientRequestId: 'sale-edit-1' } }
      const preview = txns.previewSale(edit)
      expect(txns.getById(original.id)?.voided).toBe(false)
      expect(txns.list()).toHaveLength(1)
      const edited1 = txns.finishSale(edit, preview.id)
      const edited2 = txns.finishSale(edit, preview.id)
      expect(edited2.id).toBe(edited1.id)
      expect(txns.list()).toHaveLength(2)

      expect(() =>
        txns.editSale(original.id, { ...baseSale, clientRequestId: 'sale-edit-different-key' })
      ).toThrow(/Already-voided/)

      const jOriginal = journals.create({
        debit: { name: 'Ravi Kumar', amount: 10_000, customerId: 1 },
        credit: null,
        remarks: null,
        clientRequestId: 'journal-create'
      })
      const jEdit1 = journals.edit(jOriginal.id, {
        debit: { name: 'Ravi Kumar', amount: 20_000, customerId: 1 },
        credit: null,
        remarks: null,
        clientRequestId: 'journal-edit-1'
      })
      const jEdit2 = journals.edit(jOriginal.id, {
        debit: { name: 'Ravi Kumar', amount: 20_000, customerId: 1 },
        credit: null,
        remarks: null,
        clientRequestId: 'journal-edit-1'
      })
      expect(jEdit2.id).toBe(jEdit1.id)
      expect(journals.list()).toHaveLength(2)

      expect(() =>
        journals.edit(jOriginal.id, {
          debit: { name: 'Ravi Kumar', amount: 30_000, customerId: 1 },
          credit: null,
          remarks: null,
          clientRequestId: 'journal-edit-different-key'
        })
      ).toThrow(/Already-voided/)
    } finally {
      db.close()
    }
  })

  it('consumes a Draft atomically when finishing a Sale and remains idempotent on retry', () => {
    const db = openFreshTestDb()
    try {
      const txns = new TransactionRepo(db)
      const drafts = new DraftRepo(db, new SettingsRepo(db))

      const draft = drafts.saveSale({
        id: null,
        payload: {
          mode: 'credit',
          counterpartyMode: 'customer',
          customerId: 1,
          walkinName: '',
          walkinPlace: '',
          walkinPhone: '',
          lines: [
            {
              productId: 1,
              isLoose: false,
              bagSizeG: 50_000,
              quintalRate: 600_000,
              perKgRate: null,
              qty: 2
            }
          ],
          applyLoading: false,
          additionalCharges: null,
          discountAmount: null,
          upiCollected: null,
          remarks: ''
        }
      })
      expect(drafts.list()).toHaveLength(1)

      const saleInput = {
        mode: 'credit' as const,
        customerId: 1,
        walkin: null,
        lines: [
          {
            productId: 1,
            isLoose: false,
            bagSizeG: 50_000,
            quintalRate: 600_000,
            perKgRate: null,
            qty: 2,
            loadingCharge: 0
          }
        ],
        additionalCharges: 0,
        loadingApplied: false,
        discountAmount: 0,
        cashCollected: 0,
        upiCollected: 0,
        reservedSeq: null,
        remarks: null,
        clientRequestId: 'draft-finish-1',
        draftId: draft.id
      }
      const request = { editId: null, input: saleInput }
      const preview = txns.previewSale(request)
      expect(drafts.list()).toHaveLength(1)
      expect(txns.list()).toHaveLength(0)
      expect(() => txns.finishSale(request, 'wrong-serial')).toThrow(/number changed/)
      expect(drafts.list()).toHaveLength(1)
      expect(txns.list()).toHaveLength(0)
      const first = txns.finishSale(request, preview.id)
      expect(first.id).toBe(preview.id)
      expect(drafts.list()).toHaveLength(0)

      const second = txns.createSale(saleInput)
      expect(second.id).toBe(first.id)
      expect(txns.list()).toHaveLength(1)

      // A second Sale referencing the already-consumed Draft under a new request ID
      // must fail and roll back rather than committing a duplicate Sale.
      expect(() =>
        txns.createSale({ ...saleInput, clientRequestId: 'draft-finish-second-key' })
      ).toThrow(/Draft not found or already finished/)
      expect(txns.list()).toHaveLength(1)

      // A Sale must not be able to consume a Purchase Draft (cross-type mismatch).
      const purchaseDraft = drafts.savePurchase({
        id: null,
        payload: {
          mode: 'cash',
          counterpartyMode: 'customer',
          customerId: 1,
          walkinName: '',
          walkinPlace: '',
          walkinPhone: '',
          lines: [
            {
              productId: 1,
              isLoose: false,
              bagSizeG: 50_000,
              quintalRate: 500_000,
              perKgRate: null,
              qty: 1
            }
          ],
          additionalCharges: null,
          upiCollected: null,
          remarks: ''
        }
      })
      expect(() =>
        txns.createSale({
          ...saleInput,
          clientRequestId: 'cross-type-draft-attempt',
          draftId: purchaseDraft.id
        })
      ).toThrow(/Draft not found or already finished/)
      expect(txns.list()).toHaveLength(1)
      expect(drafts.getById(purchaseDraft.id)).toBeDefined()
    } finally {
      db.close()
    }
  })
})
