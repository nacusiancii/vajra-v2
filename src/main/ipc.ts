import { reviewMaster, type MasterFile } from '../shared/master-import'
import { ipcMain } from 'electron'
import { listPrinters, printJob } from './printing'
import { savePdf } from './print-pdf'
import { mergeDayList } from '../domain/journal'
import { IPC, type ExportEodReportInput } from '../shared/api'
import { getDb } from './db'
import { writeEodReportFile } from './eod-export'
import { CustomerRepo } from './repositories/customer-repo'
import { ProductRepo } from './repositories/product-repo'
import { TransactionRepo } from './repositories/transaction-repo'
import { BusinessDayRepo } from './repositories/business-day-repo'
import { SettingsRepo } from './repositories/settings-repo'
import { DraftRepo } from './repositories/draft-repo'
import { MasterFlushRepo } from './repositories/master-flush-repo'
import { JournalRepo } from './repositories/journal-repo'

export function registerIpcHandlers(): void {
  const db = getDb()
  const customers = new CustomerRepo(db, {
    hasCustomerReferences: (id) => customerHasReferences(db, id),
    hasProductReferences: () => false
  })
  const products = new ProductRepo(db, {
    hasCustomerReferences: () => false,
    hasProductReferences: (id) => productHasReferences(db, id)
  })
  const transactions = new TransactionRepo(db)
  const businessDay = new BusinessDayRepo(db)
  const settings = new SettingsRepo(db)
  const drafts = new DraftRepo(db, settings)
  const journals = new JournalRepo(db)
  const masterFlush = new MasterFlushRepo(db, businessDay, drafts)

  ipcMain.handle(IPC.previewMasterFlush, (_event, master) => masterFlush.preview(master))
  ipcMain.handle(IPC.flushMaster, (_event, reviewed) => masterFlush.flush(reviewed))
  ipcMain.handle(IPC.importMaster, (_event, file: MasterFile, targets: (number | null)[]) =>
    db.transaction(() => {
      const { master } = file
      if (master !== 'Product' && master !== 'Customer') throw new Error('Unknown master')
      const { ready, errors } = reviewMaster(
        file,
        master === 'Product' ? products.list() : customers.list()
      )
      if (
        errors.length ||
        ready.length !== targets.length ||
        ready.some(({ id }, i) => id !== targets[i])
      )
        throw new Error('Review the file again before importing.')
      for (const { id, input } of ready) {
        if ('placeName' in input) {
          if (id === null) customers.create(input)
          else customers.update(id, input)
        } else if (id === null) products.create(input)
        else products.update(id, input)
      }
    })()
  )

  // ── Customers ──────────────────────────────────────────────
  ipcMain.handle(IPC.listCustomers, () => customers.list())
  ipcMain.handle(IPC.createCustomer, (_e, input) => customers.create(input))
  ipcMain.handle(IPC.updateCustomer, (_e, id, input) => customers.update(id, input))
  ipcMain.handle(IPC.deleteCustomer, (_e, id) => customers.delete(id))
  ipcMain.handle(IPC.canDeleteCustomer, (_e, id) => customers.canDelete(id))

  // ── Products ───────────────────────────────────────────────
  ipcMain.handle(IPC.listProducts, () => products.list())
  ipcMain.handle(IPC.createProduct, (_e, input) => products.create(input))
  ipcMain.handle(IPC.updateProduct, (_e, id, input) => products.update(id, input))
  ipcMain.handle(IPC.deleteProduct, (_e, id) => products.delete(id))
  ipcMain.handle(IPC.canDeleteProduct, (_e, id) => products.canDelete(id))

  // ── Lookups ────────────────────────────────────────────────
  ipcMain.handle(IPC.listPlaces, () => customers.listPlaces())
  ipcMain.handle(IPC.listProductGroups, () => products.listProductGroups())

  // ── Business Day, Inventory, Rollover ──────────────────────
  ipcMain.handle(IPC.currentBusinessDay, () => businessDay.current())
  ipcMain.handle(IPC.inventory, () => businessDay.inventory())
  ipcMain.handle(IPC.recordEodExport, (_e, exportedGeneration?: number) =>
    businessDay.recordEodExport(exportedGeneration)
  )
  ipcMain.handle(IPC.updateOpenBusinessDayStartDate, (_e, startDate: string) =>
    businessDay.updateOpenStartDate(startDate)
  )
  ipcMain.handle(IPC.approveRollover, (_e, nextStartDate: string) =>
    businessDay.approveRollover(nextStartDate)
  )

  // ── Transactions ───────────────────────────────────────────
  ipcMain.handle(IPC.listTransactions, () => transactions.list())
  ipcMain.handle(IPC.listDayEntries, () => mergeDayList(transactions.list(), journals.list()))
  ipcMain.handle(IPC.getTransaction, (_e, id) => transactions.getById(id) ?? null)
  ipcMain.handle(IPC.previewSale, (_e, request) => transactions.previewSale(request))
  ipcMain.handle(IPC.finishSale, (_e, request, expectedId) =>
    transactions.finishSale(request, expectedId)
  )
  ipcMain.handle(IPC.reserveCreditSaleSeq, () => transactions.reserveCreditSaleSeq())
  ipcMain.handle(IPC.createPurchase, (_e, input) => transactions.createPurchase(input))
  ipcMain.handle(IPC.editPurchase, (_e, id, input) => transactions.editPurchase(id, input))
  ipcMain.handle(IPC.createStockTransfer, (_e, input) => transactions.createStockTransfer(input))
  ipcMain.handle(IPC.editStockTransfer, (_e, id, input) =>
    transactions.editStockTransfer(id, input)
  )
  ipcMain.handle(IPC.createMoneyTxn, (_e, type, input) => transactions.createMoneyTxn(type, input))
  ipcMain.handle(IPC.editMoneyTxn, (_e, id, type, input) =>
    transactions.editMoneyTxn(id, type, input)
  )
  ipcMain.handle(IPC.voidTransaction, (_e, id: string, password: string) => {
    settings.requireDeletePassword(password)
    transactions.voidTransaction(id)
  })

  // ── Drafts ─────────────────────────────────────────────────
  ipcMain.handle(IPC.listDrafts, (_e, type) => drafts.list(type))
  ipcMain.handle(IPC.getDraft, (_e, id) => drafts.getById(id) ?? null)
  ipcMain.handle(IPC.saveSaleDraft, (_e, input) => drafts.saveSale(input))
  ipcMain.handle(IPC.savePurchaseDraft, (_e, input) => drafts.savePurchase(input))
  ipcMain.handle(IPC.clearDraft, (_e, id) => drafts.clear(id))

  // ── Journals (side-record — not a TxnType) ─────────────────
  ipcMain.handle(IPC.getJournal, (_e, id: number) => journals.get(id))
  ipcMain.handle(IPC.createJournal, (_e, input) => journals.create(input))
  ipcMain.handle(IPC.editJournal, (_e, id: number, input) => journals.edit(id, input))
  ipcMain.handle(IPC.cancelJournal, (_e, id: number, password: string) => {
    settings.requireDeletePassword(password)
    journals.cancel(id)
  })

  // ── Settings ───────────────────────────────────────────────
  ipcMain.handle(IPC.getSettings, () => settings.get())
  ipcMain.handle(IPC.updateSettings, (_e, next) => settings.update(next))
  ipcMain.handle(IPC.hasDeletePassword, () => settings.hasDeletePassword())
  ipcMain.handle(IPC.setDeletePassword, (_e, input) => settings.setDeletePassword(input))

  // ── End of Day Report (silent write to fixed folder) ───────
  ipcMain.handle(IPC.exportEodReport, (_e, input: ExportEodReportInput) => {
    const data = input?.data
    const filename = input?.filename
    if (!data || typeof filename !== 'string') {
      return { ok: false as const, error: 'Missing export data' }
    }
    return writeEodReportFile(new Uint8Array(data), filename)
  })

  // Printing the sender window's print layout (ADR-0012).
  ipcMain.handle(IPC.listPrinters, (e) => listPrinters(e.sender))
  ipcMain.handle(IPC.printJob, (e, name, job) => printJob(e.sender, name, job))
  ipcMain.handle(IPC.savePdf, (e, filename: string) => savePdf(e.sender, filename))
}

/**
 * A Customer is referenced once any transaction points at it (voided included —
 * voided rows stay until Rollover and still hold the FK).
 */
function customerHasReferences(db: ReturnType<typeof getDb>, id: number): boolean {
  const row = db.prepare(`SELECT 1 FROM txn WHERE customer_id = ? LIMIT 1`).get(id)
  return row !== undefined
}

/**
 * A Product is referenced once any transaction line points at it (voided included —
 * voided rows stay until Rollover and still hold the FK).
 */
function productHasReferences(db: ReturnType<typeof getDb>, id: number): boolean {
  const row = db.prepare(`SELECT 1 FROM txn_line WHERE product_id = ? LIMIT 1`).get(id)
  return row !== undefined
}
