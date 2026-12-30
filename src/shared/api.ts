import type { Master, MasterFile } from './master-import'
/**
 * Typed IPC API surface.
 *
 * Every method the renderer can call lives here. The preload exposes this
 * shape; the main process implements it. Both sides import these types.
 */

import type {
  Customer,
  CreateCustomerInput,
  UpdateCustomerInput,
  Product,
  CreateProductInput,
  UpdateProductInput,
  Place,
  ProductGroup,
  DeleteCheck
} from '../domain/types'
import type {
  BusinessDay,
  CreateMoneyTxnInput,
  CreatePurchaseInput,
  CreateSaleInput,
  CreateStockTransferInput,
  InventoryRow,
  Txn
} from '../domain/transaction'
import type { AppSettings } from '../domain/settings'
import type { Draft, DraftType, SavePurchaseDraftInput, SaveSaleDraftInput } from '../domain/draft'
import type { CreateJournalInput, DayEntry, Journal } from '../domain/journal'

export type MoneyTxnType = 'RE' | 'PA' | 'EX' | 'IN'

/** Payload for silent main-process EOD XLSX write. */
export interface ExportEodReportInput {
  /** Workbook bytes from `buildEodReportXlsx`. */
  data: ArrayBuffer
  /** Basename only — `yyyy-mm-dd_HH-mm-ss_eod_report.xlsx`. */
  filename: string
}

/** Result of writing the End of Day Report to disk (main process). */
export type EodExportResult = { ok: true; path: string } | { ok: false; error: string }

/** Result of saving the current print sheet(s) as a PDF (main process, ADR-0012). */
export type SavePdfResult = { ok: true; path: string } | { ok: false; error: string }

export interface MasterFlushPreview {
  master: Master
  dayId: number
  targets: number[]
  keptForStock: number
  keptForDrafts: number
}

export interface SetDeletePasswordInput {
  currentPassword?: string
  newPassword: string
}

export type PrintResult = 'submitted' | 'unavailable' | { discoveryError: string }
export type PrintJob = 'quotation' | 'front' | 'back' | 'test'
export interface ShopPrinter {
  name: string
  label: string
}

export interface SaleRequest {
  input: CreateSaleInput
  editId: string | null
}

export interface VajraApi {
  previewMasterFlush(master: Master): Promise<MasterFlushPreview>
  flushMaster(reviewed: MasterFlushPreview): Promise<void>
  importMaster(file: MasterFile, targets: (number | null)[]): Promise<void>

  // ── Customers ──────────────────────────────────────────────
  listCustomers(): Promise<Customer[]>
  createCustomer(input: CreateCustomerInput): Promise<Customer>
  updateCustomer(id: number, input: UpdateCustomerInput): Promise<Customer>
  deleteCustomer(id: number): Promise<void>
  canDeleteCustomer(id: number): Promise<DeleteCheck>

  // ── Products ───────────────────────────────────────────────
  listProducts(): Promise<Product[]>
  createProduct(input: CreateProductInput): Promise<Product>
  updateProduct(id: number, input: UpdateProductInput): Promise<Product>
  deleteProduct(id: number): Promise<void>
  canDeleteProduct(id: number): Promise<DeleteCheck>

  // ── Lookup values (for combobox autocomplete) ──────────────
  listPlaces(): Promise<Place[]>
  listProductGroups(): Promise<ProductGroup[]>

  // ── Business Day, Inventory, Rollover ──────────────────────
  currentBusinessDay(): Promise<BusinessDay>
  inventory(): Promise<InventoryRow[]>
  /** Capture last_export_generation after a successful End of Day Report export. */
  recordEodExport(exportedGeneration?: number): Promise<BusinessDay>
  /**
   * Change the open Business Day startDate when the day has no finished txns and no Drafts.
   * @param startDate YYYY-MM-DD
   */
  updateOpenBusinessDayStartDate(startDate: string): Promise<BusinessDay>
  /** Approve Rollover and open the next Business Day on `nextStartDate` (YYYY-MM-DD). */
  approveRollover(nextStartDate: string): Promise<BusinessDay>

  // ── Transactions ───────────────────────────────────────────
  listTransactions(): Promise<Txn[]>
  /**
   * Merged txn + Journal view model for Transactions & Records.
   * Must not be passed directly to summariseDrawer or inventory.
   */
  listDayEntries(): Promise<DayEntry[]>
  getTransaction(id: string): Promise<Txn | null>
  previewSale(request: SaleRequest): Promise<Txn>
  finishSale(request: SaleRequest, expectedId: string): Promise<Txn>
  /**
   * Reserve the next Credit Sale sequence for a voucher print before finish.
   * Same sequence becomes the Sale's transaction ID (invoice + voucher share it).
   */
  reserveCreditSaleSeq(): Promise<number>
  createPurchase(input: CreatePurchaseInput): Promise<Txn>
  editPurchase(id: string, input: CreatePurchaseInput): Promise<Txn>
  createStockTransfer(input: CreateStockTransferInput): Promise<Txn>
  editStockTransfer(id: string, input: CreateStockTransferInput): Promise<Txn>
  createMoneyTxn(type: MoneyTxnType, input: CreateMoneyTxnInput): Promise<Txn>
  editMoneyTxn(id: string, type: MoneyTxnType, input: CreateMoneyTxnInput): Promise<Txn>
  /** Void a live transaction without a replacement; requires the Settings delete password. */
  voidTransaction(id: string, password: string): Promise<void>

  // ── Drafts (ADR-0010 — outside the ledger) ─────────────────
  /** List Drafts for the open Business Day; optional type filter (SA / PU). */
  listDrafts(type?: DraftType): Promise<Draft[]>
  getDraft(id: number): Promise<Draft | null>
  saveSaleDraft(input: SaveSaleDraftInput): Promise<Draft>
  savePurchaseDraft(input: SavePurchaseDraftInput): Promise<Draft>
  clearDraft(id: number): Promise<void>

  // ── Journals (ADR-0011 — side-record, outside the ledger) ──
  getJournal(id: number): Promise<Journal | null>
  createJournal(input: CreateJournalInput): Promise<Journal>
  editJournal(id: number, input: CreateJournalInput): Promise<Journal>
  /** Void a live Journal without a replacement; requires the Settings delete password. */
  cancelJournal(id: number, password: string): Promise<void>

  // ── Settings ───────────────────────────────────────────────
  getSettings(): Promise<AppSettings>
  updateSettings(settings: AppSettings): Promise<AppSettings>
  hasDeletePassword(): Promise<boolean>
  setDeletePassword(input: SetDeletePasswordInput): Promise<void>

  // ── End of Day Report (silent main-process write) ──────────
  /** Write a built `.xlsx` buffer under the export folder (no save dialog). */
  exportEodReport(input: ExportEodReportInput): Promise<EodExportResult>

  // ── Printing (ADR-0012) ───────────────────────────────────
  listPrinters(): Promise<ShopPrinter[]>
  printJob(name: string, job: PrintJob): Promise<PrintResult>
  /**
   * Save the window's print layout (`.print-root`) as a PDF in the prints folder
   * and open it. `filename` is a basename such as `S-1-22112026_quotation.pdf`.
   */
  savePdf(filename: string): Promise<SavePdfResult>
}

/**
 * IPC channel names — one per API method.
 * Using a const object keeps channel strings in one place.
 */
export const IPC = {
  previewMasterFlush: 'master:preview-flush',
  flushMaster: 'master:flush',
  importMaster: 'master:import',
  listCustomers: 'customer:list',
  createCustomer: 'customer:create',
  updateCustomer: 'customer:update',
  deleteCustomer: 'customer:delete',
  canDeleteCustomer: 'customer:canDelete',

  listProducts: 'product:list',
  createProduct: 'product:create',
  updateProduct: 'product:update',
  deleteProduct: 'product:delete',
  canDeleteProduct: 'product:canDelete',

  listPlaces: 'place:list',
  listProductGroups: 'productGroup:list',

  currentBusinessDay: 'businessDay:current',
  inventory: 'inventory:get',
  recordEodExport: 'eod:recordExport',
  updateOpenBusinessDayStartDate: 'businessDay:updateOpenStartDate',
  approveRollover: 'rollover:approve',

  listTransactions: 'txn:list',
  listDayEntries: 'day:listEntries',
  getTransaction: 'txn:get',
  previewSale: 'txn:previewSale',
  finishSale: 'txn:finishSale',
  reserveCreditSaleSeq: 'txn:reserveCreditSaleSeq',
  createPurchase: 'txn:createPurchase',
  editPurchase: 'txn:editPurchase',
  createStockTransfer: 'txn:createStockTransfer',
  editStockTransfer: 'txn:editStockTransfer',
  createMoneyTxn: 'txn:createMoney',
  editMoneyTxn: 'txn:editMoney',
  voidTransaction: 'txn:void',

  listDrafts: 'draft:list',
  getDraft: 'draft:get',
  saveSaleDraft: 'draft:saveSale',
  savePurchaseDraft: 'draft:savePurchase',
  clearDraft: 'draft:clear',

  getJournal: 'journal:get',
  createJournal: 'journal:create',
  editJournal: 'journal:edit',
  cancelJournal: 'journal:cancel',

  getSettings: 'settings:get',
  updateSettings: 'settings:update',
  hasDeletePassword: 'settings:hasDeletePassword',
  setDeletePassword: 'settings:setDeletePassword',

  exportEodReport: 'eod:exportReport',

  listPrinters: 'print:list',
  printJob: 'print:job',
  savePdf: 'print:savePdf'
} as const
