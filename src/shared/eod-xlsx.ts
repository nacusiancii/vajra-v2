/**
 * Pure End of Day Report builder — multi-sheet `.xlsx` via ExcelJS (ADR-0006).
 *
 * The first two sheets follow the shop's own paper day book:
 * - **Sales & Purchases** — grouped Credit Sale, Cash Sale, Cash Purchase, Credit
 *   Purchase. One row per product; then one Total row per order that carries the
 *   order-level columns (Discount, Additional charges, Total, Cash, UPI, Remarks).
 *   Every rupee sits on exactly one row, so a column SUM never double-counts.
 *   Loading goes on the product rows when the per-bag rule reproduces the stored
 *   total; otherwise the whole amount sits on the order's Total row.
 * - **Receipts & Payments** — grouped Receipt, Income, Expense, Payment.
 * Each group ends with a subtotal row of live `SUM` formulas.
 *
 * Inputs stay in domain units (money = integer paise; stock = grams). Cells show
 * rupees (`0.00`) and default-bag units (Inventory).
 *
 * Other live formulas: Summary Cash net / UPI net; Inventory Diff = Closing − Physical.
 */

import ExcelJS from 'exceljs'
import {
  displayTxnSerial,
  summariseDrawer,
  TXN_TYPE_LABELS,
  type BusinessDay,
  type InventoryRow,
  type Txn,
  type TxnLine
} from '@domain/transaction'
import type { Customer } from '@domain/types'
import type { LoadingChargeRules } from '@domain/settings'
import { computeLoadingCharge } from '@domain/transaction-rules'
import { gToKg, paiseToRupees, stockGToDefaultBags } from '@domain/units'

/** Fixed sheet names, in workbook order — pinned by unit tests. */
export const EOD_SHEET_NAMES = [
  'Sales & Purchases',
  'Receipts & Payments',
  'Inventory',
  'Summary',
  'Audit'
] as const
export type EodSheetName = (typeof EOD_SHEET_NAMES)[number]

/** Lookups the paper sheets need beyond the ledger itself. */
export interface EodReportContext {
  /** Customer Master — place and phone for customer-bound rows. */
  customers?: Customer[]
  /** Loading Charge rules — to put Loading on each product row. */
  loadingRules?: LoadingChargeRules
}

const MONEY_FMT = '0.00'
const QTY_FMT = '0.00'

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF5F5F5' }
}
const HEADER_FONT: Partial<ExcelJS.Font> = { bold: true }
const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFDDDDDD' } },
  left: { style: 'thin', color: { argb: 'FFDDDDDD' } },
  bottom: { style: 'thin', color: { argb: 'FFDDDDDD' } },
  right: { style: 'thin', color: { argb: 'FFDDDDDD' } }
}

/** MIME type for `.xlsx` downloads. */
export const EOD_XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** Paise → rupees number for Excel (domain stays integer paise). */
function rupees(paise: number): number {
  return paiseToRupees(paise)
}

/**
 * Grams → default-bag-equivalent quantity (matches formatStockQty / cashier UI).
 * Documented on the Inventory sheet header row.
 */
function bagQty(qtyG: number, defaultBagSizeG: number): number {
  if (!defaultBagSizeG) return qtyG
  return stockGToDefaultBags(qtyG, defaultBagSizeG)
}

function styleHeaderRow(row: ExcelJS.Row, colCount: number): void {
  row.font = HEADER_FONT
  for (let c = 1; c <= colCount; c++) {
    const cell = row.getCell(c)
    cell.fill = HEADER_FILL
    cell.border = THIN_BORDER
  }
}

function applyLightBorders(row: ExcelJS.Row, colCount: number): void {
  for (let c = 1; c <= colCount; c++) {
    row.getCell(c).border = THIN_BORDER
  }
}

function setColWidths(ws: ExcelJS.Worksheet, widths: number[]): void {
  widths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w
  })
}

function moneyCell(cell: ExcelJS.Cell, paise: number): void {
  cell.value = rupees(paise)
  cell.numFmt = MONEY_FMT
  cell.alignment = { horizontal: 'right' }
}

function qtyCell(cell: ExcelJS.Cell, bags: number): void {
  cell.value = bags
  cell.numFmt = QTY_FMT
  cell.alignment = { horizontal: 'right' }
}

/**
 * Summary drawer layout (column B amounts). Row numbers are part of the formula
 * contract pinned by unit tests — do not renumber without updating tests + ADR.
 *
 *   6 Cash in (static)    7 Cash out (static)    8 Cash net (=B6-B7)
 *   9 UPI in (static)    10 UPI out (static)    11 UPI net (=B9-B10)
 *  12 Credit Sales (static)  13 Credit Purchases (static)
 */
const SUMMARY_HEADER_ROW = 5
const SUMMARY_CASH_IN_ROW = 6
const SUMMARY_CASH_OUT_ROW = 7
const SUMMARY_CASH_NET_ROW = 8
const SUMMARY_UPI_IN_ROW = 9
const SUMMARY_UPI_OUT_ROW = 10
const SUMMARY_UPI_NET_ROW = 11
const SUMMARY_CREDIT_SALES_ROW = 12
const SUMMARY_CREDIT_PURCHASES_ROW = 13

function buildSummarySheet(wb: ExcelJS.Workbook, day: BusinessDay, txns: Txn[]): void {
  const ws = wb.addWorksheet('Summary')
  const drawer = summariseDrawer(txns)

  ws.getCell('A1').value = 'Vajra — End of Day Report'
  ws.getCell('A1').font = { bold: true, size: 14 }
  ws.mergeCells('A1:B1')

  ws.getCell('A2').value = 'Business Day'
  ws.getCell('B2').value = day.startDate
  ws.getCell('A3').value = 'Generated'
  ws.getCell('B3').value =
    'For reconciliation — in/out and credit totals from Vajra; Cash net and UPI net are Excel formulas on this sheet.'

  ws.getCell(SUMMARY_HEADER_ROW, 1).value = 'Item'
  ws.getCell(SUMMARY_HEADER_ROW, 2).value = 'Amount (₹)'
  styleHeaderRow(ws.getRow(SUMMARY_HEADER_ROW), 2)

  const staticRows: [number, string, number][] = [
    [SUMMARY_CASH_IN_ROW, 'Cash in', drawer.cashIn],
    [SUMMARY_CASH_OUT_ROW, 'Cash out', drawer.cashOut],
    [SUMMARY_UPI_IN_ROW, 'UPI in', drawer.upiIn],
    [SUMMARY_UPI_OUT_ROW, 'UPI out', drawer.upiOut],
    [SUMMARY_CREDIT_SALES_ROW, 'Credit Sales', drawer.creditSales],
    [SUMMARY_CREDIT_PURCHASES_ROW, 'Credit Purchases', drawer.creditPurchases]
  ]
  for (const [r, label, paise] of staticRows) {
    ws.getCell(r, 1).value = label
    moneyCell(ws.getCell(r, 2), paise)
    applyLightBorders(ws.getRow(r), 2)
  }

  // Same-sheet nets — update when shopkeeper edits in/out cells in Excel.
  ws.getCell(SUMMARY_CASH_NET_ROW, 1).value = 'Cash net'
  const cashNetCell = ws.getCell(SUMMARY_CASH_NET_ROW, 2)
  cashNetCell.value = {
    formula: `B${SUMMARY_CASH_IN_ROW}-B${SUMMARY_CASH_OUT_ROW}`
  }
  cashNetCell.numFmt = MONEY_FMT
  cashNetCell.alignment = { horizontal: 'right' }
  applyLightBorders(ws.getRow(SUMMARY_CASH_NET_ROW), 2)

  ws.getCell(SUMMARY_UPI_NET_ROW, 1).value = 'UPI net'
  const upiNetCell = ws.getCell(SUMMARY_UPI_NET_ROW, 2)
  upiNetCell.value = {
    formula: `B${SUMMARY_UPI_IN_ROW}-B${SUMMARY_UPI_OUT_ROW}`
  }
  upiNetCell.numFmt = MONEY_FMT
  upiNetCell.alignment = { horizontal: 'right' }
  applyLightBorders(ws.getRow(SUMMARY_UPI_NET_ROW), 2)

  setColWidths(ws, [22, 16])
}

function buildInventorySheet(wb: ExcelJS.Workbook, inventory: InventoryRow[]): void {
  const ws = wb.addWorksheet('Inventory')
  // Row 1: unit note (not frozen as the only header — freeze includes data header at row 2)
  ws.getCell('A1').value =
    'Quantities are default-bag units (grams ÷ product Default Bag Size), same as the cashier Inventory view. Physical is blank for the shopkeeper to fill during reconciliation.'
  ws.getCell('A1').font = { italic: true, color: { argb: 'FF666666' }, size: 10 }
  ws.mergeCells('A1:I1')

  const headers = [
    'Group',
    'Product',
    'Opening',
    'Purchased',
    'Sold',
    'Transfer',
    'Closing',
    'Physical',
    'Diff'
  ]
  const headerRowIdx = 2
  const headerRow = ws.getRow(headerRowIdx)
  headers.forEach((h, i) => {
    headerRow.getCell(i + 1).value = h
  })
  styleHeaderRow(headerRow, headers.length)
  ws.views = [{ state: 'frozen', ySplit: headerRowIdx }]

  inventory.forEach((row, i) => {
    const r = headerRowIdx + 1 + i
    const excelRow = ws.getRow(r)
    excelRow.getCell(1).value = row.productGroupName
    excelRow.getCell(2).value = row.productName
    qtyCell(excelRow.getCell(3), bagQty(row.opening, row.defaultBagSizeG))
    qtyCell(excelRow.getCell(4), bagQty(row.purchased, row.defaultBagSizeG))
    qtyCell(excelRow.getCell(5), bagQty(row.sold, row.defaultBagSizeG))
    qtyCell(excelRow.getCell(6), bagQty(row.transferIn - row.transferOut, row.defaultBagSizeG))
    qtyCell(excelRow.getCell(7), bagQty(row.closing, row.defaultBagSizeG))
    // Physical — empty for shopkeeper
    excelRow.getCell(8).value = null
    excelRow.getCell(8).numFmt = QTY_FMT
    excelRow.getCell(8).alignment = { horizontal: 'right' }
    // Diff = Closing − Physical (updates when Physical is filled)
    excelRow.getCell(9).value = { formula: `G${r}-H${r}` }
    excelRow.getCell(9).numFmt = QTY_FMT
    excelRow.getCell(9).alignment = { horizontal: 'right' }
    applyLightBorders(excelRow, headers.length)
  })

  setColWidths(ws, [16, 22, 12, 12, 12, 12, 12, 12, 12])
}

function buildAuditSheet(wb: ExcelJS.Workbook, txns: Txn[]): void {
  const ws = wb.addWorksheet('Audit')
  const voided = txns.filter((t) => t.voided)

  const headers = ['id', 'display serial/type', 'total', 'successorId']
  const headerRow = ws.getRow(1)
  headers.forEach((h, i) => {
    headerRow.getCell(i + 1).value = h
  })
  styleHeaderRow(headerRow, headers.length)
  ws.views = [{ state: 'frozen', ySplit: 1 }]

  voided.forEach((t, i) => {
    const r = i + 2
    const excelRow = ws.getRow(r)
    excelRow.getCell(1).value = t.id
    excelRow.getCell(2).value = `${TXN_TYPE_LABELS[t.type]} #${displayTxnSerial(t)}`
    moneyCell(excelRow.getCell(3), t.total)
    excelRow.getCell(4).value = t.successorId ?? ''
    applyLightBorders(excelRow, headers.length)
  })

  setColWidths(ws, [28, 22, 12, 28])
}

/** Paper group order on Sales & Purchases (label shown in the first column). */
const GOODS_GROUPS: { label: string; type: 'SA' | 'PU'; mode: 'cash' | 'credit' }[] = [
  { label: 'Credit Sale', type: 'SA', mode: 'credit' },
  { label: 'Cash Sale', type: 'SA', mode: 'cash' },
  { label: 'Cash Purchase', type: 'PU', mode: 'cash' },
  { label: 'Credit Purchase', type: 'PU', mode: 'credit' }
]

/** Paper group order on Receipts & Payments. */
const MONEY_GROUPS: Txn['type'][] = ['RE', 'IN', 'EX', 'PA']

const TOTAL_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFFAFAFA' }
}
const SUBTOTAL_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFEFEFEF' }
}

/** Business Day as the shop writes it: dd-mm-yyyy. */
function paperDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate)
  return m ? `${m[3]}-${m[2]}-${m[1]}` : isoDate
}

/** Live rows of one type (and mode), in serial order. */
function liveOf(txns: Txn[], type: Txn['type'], mode?: 'cash' | 'credit'): Txn[] {
  return txns
    .filter((t) => !t.voided && t.type === type && (mode == null || t.saleMode === mode))
    .sort((a, b) => a.seq - b.seq || a.rev - b.rev)
}

interface Party {
  name: string
  place: string
  phone: string
}

function partyOf(t: Txn, customers: Map<number, Customer>): Party {
  const c = t.customerId != null ? customers.get(t.customerId) : undefined
  return {
    name: t.customerName ?? t.walkinName ?? '',
    place: c?.placeName ?? t.walkinPlace ?? '',
    phone: c?.phone ?? t.walkinPhone ?? ''
  }
}

/**
 * Loading per product line, or null when it cannot be split honestly.
 * Loading is stored per Sale only; the per-bag rule (computeLoadingCharge) is a
 * sum over lines, so each line's share is that rule applied to the line alone.
 * If the split does not add up to the stored amount (rules changed since the
 * Sale), the caller puts the whole amount on the order's Total row instead.
 */
function loadingPerLine(t: Txn, rules: LoadingChargeRules | undefined): number[] | null {
  if (!rules || t.type !== 'SA' || t.loadingCharges <= 0) return null
  const shares = t.lines.map((l) =>
    computeLoadingCharge([{ isLoose: l.isLoose, bagSizeG: l.bagSizeG, qty: l.qty }], rules)
  )
  return shares.reduce((a, b) => a + b, 0) === t.loadingCharges ? shares : null
}

function writeTitle(ws: ExcelJS.Worksheet, title: string, day: BusinessDay, cols: number): void {
  ws.getCell(1, 1).value = `${title} — Date: ${paperDate(day.startDate)}`
  ws.getCell(1, 1).font = { bold: true, size: 13 }
  ws.mergeCells(1, 1, 1, cols)
}

function writeHeader(ws: ExcelJS.Worksheet, rowIdx: number, headers: string[]): void {
  const row = ws.getRow(rowIdx)
  headers.forEach((h, i) => {
    row.getCell(i + 1).value = h
  })
  styleHeaderRow(row, headers.length)
  ws.views = [{ state: 'frozen', ySplit: rowIdx }]
}

function fillRow(row: ExcelJS.Row, cols: number, fill: ExcelJS.Fill): void {
  for (let c = 1; c <= cols; c++) row.getCell(c).fill = fill
}

/** Subtotal row: live SUM over [first, last] for each money column. */
function writeSubtotal(
  ws: ExcelJS.Worksheet,
  rowIdx: number,
  label: string,
  labelCol: number,
  sumCols: number[],
  first: number,
  last: number,
  cols: number
): void {
  const row = ws.getRow(rowIdx)
  row.getCell(labelCol).value = `${label} total`
  for (const c of sumCols) {
    const letter = ws.getColumn(c).letter
    const cell = row.getCell(c)
    cell.value = { formula: `SUM(${letter}${first}:${letter}${last})` }
    cell.numFmt = MONEY_FMT
    cell.alignment = { horizontal: 'right' }
  }
  row.font = { bold: true }
  fillRow(row, cols, SUBTOTAL_FILL)
  applyLightBorders(row, cols)
}

/** Print each sheet landscape, one page wide. */
function fitToPageWidth(ws: ExcelJS.Worksheet): void {
  ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
}

/**
 * Column contract (pinned by unit tests), A..Q:
 * Sale type, Sl.No, Party name, Place, Ph.No, Product, Qty, Bag size, Rate, Amount,
 * Loading, Discount, Additional charges, Total, Cash, UPI, Remarks.
 */
export const SALES_PURCHASES_HEADERS = [
  'Sale type',
  'Sl.No',
  'Party name',
  'Place',
  'Ph.No',
  'Product',
  'Qty',
  'Bag size',
  'Rate',
  'Amount',
  'Loading',
  'Discount',
  'Additional charges',
  'Total',
  'Cash',
  'UPI',
  'Remarks'
] as const
const SP = Object.fromEntries(SALES_PURCHASES_HEADERS.map((h, i) => [h, i + 1])) as Record<
  (typeof SALES_PURCHASES_HEADERS)[number],
  number
>
/** Header row index on both paper sheets (title on row 1). */
export const PAPER_HEADER_ROW = 3

function lineQtyCells(row: ExcelJS.Row, line: TxnLine): void {
  // Bags (or loose kg) as written on paper: 2, not 2.00.
  row.getCell(SP.Qty).value = line.qty
  row.getCell(SP.Qty).alignment = { horizontal: 'right' }
  if (line.isLoose) {
    row.getCell(SP['Bag size']).value = 'Loose'
    moneyCell(row.getCell(SP.Rate), line.perKgRate ?? 0)
  } else if (line.bagSizeG != null) {
    row.getCell(SP['Bag size']).value = `${gToKg(line.bagSizeG)} kg`
    row.getCell(SP['Bag size']).alignment = { horizontal: 'right' }
    moneyCell(row.getCell(SP.Rate), line.quintalRate ?? 0)
  }
  moneyCell(row.getCell(SP.Amount), line.lineTotal)
}

function buildSalesPurchasesSheet(
  wb: ExcelJS.Workbook,
  day: BusinessDay,
  txns: Txn[],
  customers: Map<number, Customer>,
  rules: LoadingChargeRules | undefined
): void {
  const ws = wb.addWorksheet('Sales & Purchases')
  const cols = SALES_PURCHASES_HEADERS.length
  writeTitle(ws, 'Sales & Purchases', day, cols)
  writeHeader(ws, PAPER_HEADER_ROW, [...SALES_PURCHASES_HEADERS])

  let r = PAPER_HEADER_ROW + 1
  for (const group of GOODS_GROUPS) {
    const orders = liveOf(txns, group.type, group.mode)
    if (orders.length === 0) continue
    const first = r
    for (const t of orders) {
      const party = partyOf(t, customers)
      const serial = displayTxnSerial(t)
      const loading = loadingPerLine(t, rules)
      const common = (row: ExcelJS.Row): void => {
        row.getCell(SP['Sale type']).value = group.label
        row.getCell(SP['Sl.No']).value = serial
        row.getCell(SP['Party name']).value = party.name
        row.getCell(SP.Place).value = party.place
        row.getCell(SP['Ph.No']).value = party.phone
      }
      t.lines.forEach((line, i) => {
        const row = ws.getRow(r++)
        common(row)
        row.getCell(SP.Product).value = line.productName
        lineQtyCells(row, line)
        if (loading) moneyCell(row.getCell(SP.Loading), loading[i])
        applyLightBorders(row, cols)
      })
      // Order Total row: the columns that only make sense for the whole order.
      const row = ws.getRow(r++)
      common(row)
      row.getCell(SP.Product).value = 'Total'
      if (!loading && t.loadingCharges > 0) moneyCell(row.getCell(SP.Loading), t.loadingCharges)
      if (t.type === 'SA') moneyCell(row.getCell(SP.Discount), t.discountAmount)
      moneyCell(row.getCell(SP['Additional charges']), t.additionalCharges)
      moneyCell(row.getCell(SP.Total), t.total)
      moneyCell(row.getCell(SP.Cash), t.type === 'SA' ? t.cashIn : t.cashOut)
      moneyCell(row.getCell(SP.UPI), t.type === 'SA' ? t.upiIn : t.upiOut)
      row.getCell(SP.Remarks).value = t.remarks ?? ''
      row.font = { bold: true }
      fillRow(row, cols, TOTAL_FILL)
      applyLightBorders(row, cols)
    }
    const sumCols = [
      SP.Amount,
      SP.Loading,
      SP.Discount,
      SP['Additional charges'],
      SP.Total,
      SP.Cash,
      SP.UPI
    ]
    writeSubtotal(ws, r, group.label, SP['Sale type'], sumCols, first, r - 1, cols)
    r += 2 // blank row between groups, like the paper
  }

  setColWidths(ws, [16, 8, 20, 14, 13, 20, 6, 9, 10, 11, 9, 9, 18, 11, 11, 10, 20])
}

/** Column contract (pinned by unit tests), A..J. */
export const RECEIPTS_PAYMENTS_HEADERS = [
  'Type',
  'Customer name',
  'Place',
  'Ph.No',
  'Label',
  'Cash',
  'UPI',
  'Less',
  'Total (incl. less)',
  'Remarks'
] as const

function buildReceiptsPaymentsSheet(
  wb: ExcelJS.Workbook,
  day: BusinessDay,
  txns: Txn[],
  customers: Map<number, Customer>
): void {
  const ws = wb.addWorksheet('Receipts & Payments')
  const cols = RECEIPTS_PAYMENTS_HEADERS.length
  writeTitle(ws, 'Receipts & Payments', day, cols)
  writeHeader(ws, PAPER_HEADER_ROW, [...RECEIPTS_PAYMENTS_HEADERS])

  let r = PAPER_HEADER_ROW + 1
  for (const type of MONEY_GROUPS) {
    const rows = liveOf(txns, type)
    if (rows.length === 0) continue
    const first = r
    for (const t of rows) {
      const party = partyOf(t, customers)
      const cash = t.cashIn + t.cashOut
      const upi = t.upiIn + t.upiOut
      const row = ws.getRow(r++)
      row.getCell(1).value = TXN_TYPE_LABELS[type]
      row.getCell(2).value = party.name
      row.getCell(3).value = party.place
      row.getCell(4).value = party.phone
      row.getCell(5).value = t.label ?? ''
      moneyCell(row.getCell(6), cash)
      moneyCell(row.getCell(7), upi)
      moneyCell(row.getCell(8), t.discountAmount)
      moneyCell(row.getCell(9), cash + upi + t.discountAmount)
      row.getCell(10).value = t.remarks ?? ''
      applyLightBorders(row, cols)
    }
    writeSubtotal(ws, r, TXN_TYPE_LABELS[type], 1, [6, 7, 8, 9], first, r - 1, cols)
    r += 2
  }

  setColWidths(ws, [12, 22, 14, 13, 18, 11, 11, 10, 16, 24])
}

/**
 * Build the End of Day Report workbook and return its binary bytes as a plain
 * ArrayBuffer (stable for Blob downloads and ExcelJS re-load in tests).
 * Pure: no DOM, no download side effects.
 */
export async function buildEodReportXlsx(
  day: BusinessDay,
  txns: Txn[],
  inventory: InventoryRow[],
  context: EodReportContext = {}
): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Vajra'
  wb.created = new Date()

  const customers = new Map((context.customers ?? []).map((c) => [c.id, c]))
  buildSalesPurchasesSheet(wb, day, txns, customers, context.loadingRules)
  buildReceiptsPaymentsSheet(wb, day, txns, customers)
  buildInventorySheet(wb, inventory)
  buildSummarySheet(wb, day, txns)
  buildAuditSheet(wb, txns)
  for (const ws of wb.worksheets) fitToPageWidth(ws)

  const raw = await wb.xlsx.writeBuffer()
  // ExcelJS may return ArrayBuffer (browser) or Node Buffer; always copy to a
  // plain ArrayBuffer so BlobPart / load typings stay clean across targets.
  const src = raw instanceof Uint8Array ? raw : new Uint8Array(raw as ArrayBuffer)
  const copy = new ArrayBuffer(src.byteLength)
  new Uint8Array(copy).set(src)
  return copy
}
