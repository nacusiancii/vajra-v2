/**
 * Pure End of Day Report builder — multi-sheet `.xlsx` via ExcelJS (ADR-0006).
 *
 * Sheet order (fixed schema pinned by unit tests):
 * 1. **Sales & Purchases** — paper day book grouped Credit Sale, Cash Sale, Cash
 *    Purchase, Credit Purchase. One row per product; then one Total row per order
 *    carrying order-level columns (Discount, Additional charges, Total, Cash, UPI,
 *    Remarks). Every rupee sits on exactly one row so column SUMs never double-count.
 * 2. **Receipts & Payments** — grouped Receipt, Income, Expense, Payment.
 * 3. **Journals** — live day-scoped Journal notes (ADR-0011) with live Debit/Credit SUMs.
 * 4. **Stock Transfers** — live Stock Transfers, one row per source/target leg.
 * 5. **Inventory** — active products (all-zero rows excluded), Diff = Closing − Physical.
 * 6. **Summary** — Type × (Cash, UPI, Credit) matrix with signed inflows/outflows and
 *    live Net SUM formulas.
 * 7. **Audit** — voided transactions and voided/cancelled Journals with successor links.
 *
 * Every tabular sheet starts with `Date` (`dd-mm-yyyy`) in Column A so rows across
 * sheets can be combined easily. Inputs stay in domain units (money = integer paise;
 * stock = grams). Cells show rupees (`0.00` / `+0.00;-0.00;0.00`) and default-bag
 * units (Inventory).
 */

import ExcelJS from 'exceljs'
import {
  displayTxnSerial,
  TXN_TYPE_LABELS,
  type BusinessDay,
  type InventoryRow,
  type Txn,
  type TxnLine
} from '@domain/transaction'
import { displayJournalSerial, type Journal } from '@domain/journal'
import type { Customer } from '@domain/types'
import { gToKg, paiseToRupees, stockGToDefaultBags } from '@domain/units'

/** Fixed sheet names, in workbook order — pinned by unit tests. */
export const EOD_SHEET_NAMES = [
  'Sales & Purchases',
  'Receipts & Payments',
  'Journals',
  'Stock Transfers',
  'Inventory',
  'Summary',
  'Audit'
] as const
export type EodSheetName = (typeof EOD_SHEET_NAMES)[number]

/** Lookups and side-records the End of Day Report needs beyond the transactional ledger. */
export interface EodReportContext {
  /** Customer Master — place and phone for customer-bound rows. */
  customers?: Customer[]
  /** Day-scoped Journals for the open Business Day (ADR-0011). */
  journals?: Journal[]
}

const MONEY_FMT = '0.00'
const SIGNED_MONEY_FMT = '+0.00;-0.00;0.00'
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

function signedMoneyCell(cell: ExcelJS.Cell, paise: number, sign: 1 | -1): void {
  // Avoid -0 when paise is 0.
  cell.value = paise === 0 ? 0 : sign * rupees(paise)
  cell.numFmt = SIGNED_MONEY_FMT
  cell.alignment = { horizontal: 'right' }
}

function qtyCell(cell: ExcelJS.Cell, qty: number): void {
  cell.value = qty
  cell.numFmt = QTY_FMT
  cell.alignment = { horizontal: 'right' }
}

/**
 * Summary matrix layout (columns A..D). Row numbers are part of the formula
 * contract pinned by unit tests — do not renumber without updating tests + ADR.
 *
 *   5  Type       | Cash           | UPI            | Credit
 *   6  Sales      | +cashIn        | +upiIn         | +creditAmount
 *   7  Purchases  | -cashOut       | -upiOut        | -creditAmount
 *   8  Receipts   | +cashIn        | +upiIn         | (blank)
 *   9  Payments   | -cashOut       | -upiOut        | (blank)
 *  10  Income     | +cashIn        | +upiIn         | (blank)
 *  11  Expenses   | -cashOut       | -upiOut        | (blank)
 *  12  Net        | =SUM(B6:B11)   | =SUM(C6:C11)   | =SUM(D6:D11)
 */
export const SUMMARY_HEADERS = ['Type', 'Cash', 'UPI', 'Credit'] as const
export const SUMMARY_HEADER_ROW = 5
export const SUMMARY_FIRST_DATA_ROW = 6
export const SUMMARY_LAST_DATA_ROW = 11
export const SUMMARY_NET_ROW = 12

interface SummaryBucket {
  cash: number
  upi: number
  credit: number
}

function buildSummarySheet(wb: ExcelJS.Workbook, day: BusinessDay, txns: Txn[]): void {
  const ws = wb.addWorksheet('Summary')
  const cols = SUMMARY_HEADERS.length

  ws.getCell('A1').value = 'Vajra — End of Day Report'
  ws.getCell('A1').font = { bold: true, size: 14 }
  ws.mergeCells(1, 1, 1, cols)

  ws.getCell('A2').value = 'Business Day'
  ws.getCell('B2').value = day.startDate
  ws.getCell('A3').value = 'Generated'
  ws.getCell('B3').value =
    'For reconciliation — inflows positive, outflows negative; Net row cells are Excel SUM formulas on this sheet.'

  const headerRow = ws.getRow(SUMMARY_HEADER_ROW)
  SUMMARY_HEADERS.forEach((h, i) => {
    headerRow.getCell(i + 1).value = h
  })
  styleHeaderRow(headerRow, cols)

  const buckets: Record<'SA' | 'PU' | 'RE' | 'PA' | 'IN' | 'EX', SummaryBucket> = {
    SA: { cash: 0, upi: 0, credit: 0 },
    PU: { cash: 0, upi: 0, credit: 0 },
    RE: { cash: 0, upi: 0, credit: 0 },
    PA: { cash: 0, upi: 0, credit: 0 },
    IN: { cash: 0, upi: 0, credit: 0 },
    EX: { cash: 0, upi: 0, credit: 0 }
  }
  for (const t of txns) {
    if (t.voided) continue
    if (t.type === 'SA') {
      buckets.SA.cash += t.cashIn
      buckets.SA.upi += t.upiIn
      buckets.SA.credit += t.creditAmount
    } else if (t.type === 'PU') {
      buckets.PU.cash += t.cashOut
      buckets.PU.upi += t.upiOut
      buckets.PU.credit += t.creditAmount
    } else if (t.type === 'RE') {
      buckets.RE.cash += t.cashIn
      buckets.RE.upi += t.upiIn
    } else if (t.type === 'PA') {
      buckets.PA.cash += t.cashOut
      buckets.PA.upi += t.upiOut
    } else if (t.type === 'IN') {
      buckets.IN.cash += t.cashIn
      buckets.IN.upi += t.upiIn
    } else if (t.type === 'EX') {
      buckets.EX.cash += t.cashOut
      buckets.EX.upi += t.upiOut
    }
  }

  const matrixRows: Array<{
    label: string
    bucket: SummaryBucket
    sign: 1 | -1
    hasCredit: boolean
  }> = [
    { label: 'Sales', bucket: buckets.SA, sign: 1, hasCredit: true },
    { label: 'Purchases', bucket: buckets.PU, sign: -1, hasCredit: true },
    { label: 'Receipts', bucket: buckets.RE, sign: 1, hasCredit: false },
    { label: 'Payments', bucket: buckets.PA, sign: -1, hasCredit: false },
    { label: 'Income', bucket: buckets.IN, sign: 1, hasCredit: false },
    { label: 'Expenses', bucket: buckets.EX, sign: -1, hasCredit: false }
  ]

  matrixRows.forEach((spec, idx) => {
    const r = SUMMARY_FIRST_DATA_ROW + idx
    const row = ws.getRow(r)
    row.getCell(1).value = spec.label
    signedMoneyCell(row.getCell(2), spec.bucket.cash, spec.sign)
    signedMoneyCell(row.getCell(3), spec.bucket.upi, spec.sign)
    if (spec.hasCredit) {
      signedMoneyCell(row.getCell(4), spec.bucket.credit, spec.sign)
    } else {
      row.getCell(4).value = null
    }
    applyLightBorders(row, cols)
  })

  const netRow = ws.getRow(SUMMARY_NET_ROW)
  netRow.getCell(1).value = 'Net'
  for (const colIdx of [2, 3, 4]) {
    const letter = ws.getColumn(colIdx).letter
    const cell = netRow.getCell(colIdx)
    cell.value = {
      formula: `SUM(${letter}${SUMMARY_FIRST_DATA_ROW}:${letter}${SUMMARY_LAST_DATA_ROW})`
    }
    cell.numFmt = SIGNED_MONEY_FMT
    cell.alignment = { horizontal: 'right' }
  }
  netRow.font = { bold: true }
  fillRow(netRow, cols, SUBTOTAL_FILL)
  applyLightBorders(netRow, cols)

  setColWidths(ws, [18, 16, 16, 16])
}

/** Column contract (pinned by unit tests), A..J. */
export const INVENTORY_HEADERS = [
  'Date',
  'Group',
  'Product',
  'Opening',
  'Purchased',
  'Sold',
  'Transfer',
  'Closing',
  'Physical',
  'Diff'
] as const

function hasInventoryActivity(row: InventoryRow): boolean {
  return (
    row.opening !== 0 ||
    row.purchased !== 0 ||
    row.sold !== 0 ||
    row.transferIn !== 0 ||
    row.transferOut !== 0 ||
    row.closing !== 0
  )
}

function buildInventorySheet(
  wb: ExcelJS.Workbook,
  day: BusinessDay,
  inventory: InventoryRow[]
): void {
  const ws = wb.addWorksheet('Inventory')
  const cols = INVENTORY_HEADERS.length
  const dateStr = paperDate(day.startDate)
  // Row 1: unit note (not frozen as the only header — freeze includes data header at row 2)
  ws.getCell('A1').value =
    'Quantities are default-bag units (grams ÷ product Default Bag Size), same as the cashier Inventory view. Physical is blank for the shopkeeper to fill during reconciliation.'
  ws.getCell('A1').font = { italic: true, color: { argb: 'FF666666' }, size: 10 }
  ws.mergeCells(1, 1, 1, cols)

  const headerRowIdx = 2
  const headerRow = ws.getRow(headerRowIdx)
  INVENTORY_HEADERS.forEach((h, i) => {
    headerRow.getCell(i + 1).value = h
  })
  styleHeaderRow(headerRow, cols)
  ws.views = [{ state: 'frozen', ySplit: headerRowIdx }]

  const activeInventory = inventory.filter(hasInventoryActivity)
  activeInventory.forEach((row, i) => {
    const r = headerRowIdx + 1 + i
    const excelRow = ws.getRow(r)
    excelRow.getCell(1).value = dateStr
    excelRow.getCell(2).value = row.productGroupName
    excelRow.getCell(3).value = row.productName
    qtyCell(excelRow.getCell(4), bagQty(row.opening, row.defaultBagSizeG))
    qtyCell(excelRow.getCell(5), bagQty(row.purchased, row.defaultBagSizeG))
    qtyCell(excelRow.getCell(6), bagQty(row.sold, row.defaultBagSizeG))
    qtyCell(excelRow.getCell(7), bagQty(row.transferIn - row.transferOut, row.defaultBagSizeG))
    qtyCell(excelRow.getCell(8), bagQty(row.closing, row.defaultBagSizeG))
    // Physical — empty for shopkeeper
    excelRow.getCell(9).value = null
    excelRow.getCell(9).numFmt = QTY_FMT
    excelRow.getCell(9).alignment = { horizontal: 'right' }
    // Diff = Closing − Physical (updates when Physical is filled)
    excelRow.getCell(10).value = { formula: `H${r}-I${r}` }
    excelRow.getCell(10).numFmt = QTY_FMT
    excelRow.getCell(10).alignment = { horizontal: 'right' }
    applyLightBorders(excelRow, cols)
  })

  setColWidths(ws, [12, 16, 22, 12, 12, 12, 12, 12, 12, 12])
}

/** Column contract (pinned by unit tests), A..E. */
export const AUDIT_HEADERS = ['Date', 'id', 'display serial/type', 'total', 'successorId'] as const

function buildAuditSheet(
  wb: ExcelJS.Workbook,
  day: BusinessDay,
  txns: Txn[],
  journals: Journal[]
): void {
  const ws = wb.addWorksheet('Audit')
  const cols = AUDIT_HEADERS.length
  const dateStr = paperDate(day.startDate)
  const voidedTxns = txns.filter((t) => t.voided)
  const voidedJournals = journals
    .filter((j) => j.voided)
    .sort((a, b) => a.seq - b.seq || a.rev - b.rev)

  const headerRow = ws.getRow(1)
  AUDIT_HEADERS.forEach((h, i) => {
    headerRow.getCell(i + 1).value = h
  })
  styleHeaderRow(headerRow, cols)
  ws.views = [{ state: 'frozen', ySplit: 1 }]

  let r = 2
  for (const t of voidedTxns) {
    const excelRow = ws.getRow(r++)
    excelRow.getCell(1).value = dateStr
    excelRow.getCell(2).value = t.id
    excelRow.getCell(3).value = `${TXN_TYPE_LABELS[t.type]} #${displayTxnSerial(t)}`
    moneyCell(excelRow.getCell(4), t.total)
    excelRow.getCell(5).value = t.successorId ?? 'deleted'
    applyLightBorders(excelRow, cols)
  }

  for (const j of voidedJournals) {
    const serial = displayJournalSerial(j)
    const excelRow = ws.getRow(r++)
    excelRow.getCell(1).value = dateStr
    excelRow.getCell(2).value = serial
    excelRow.getCell(3).value = `Journal ${serial}`
    // Journals carry unmatched debit/credit legs rather than a single money total.
    excelRow.getCell(4).value = null
    excelRow.getCell(5).value = j.successorSerial ?? 'cancelled'
    applyLightBorders(excelRow, cols)
  }

  setColWidths(ws, [12, 28, 22, 12, 28])
}

/** Paper group order on Sales & Purchases (label shown in Sale type column). */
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
 * Column contract (pinned by unit tests), A..R:
 * Date, Sale type, Sl.No, Party name, Place, Ph.No, Product, Qty, Bag size, Rate,
 * Amount, Loading, Discount, Additional charges, Total, Cash, UPI, Remarks.
 */
export const SALES_PURCHASES_HEADERS = [
  'Date',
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
/** Header row index on all paper/tabular day-book sheets (title on row 1). */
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
  customers: Map<number, Customer>
): void {
  const ws = wb.addWorksheet('Sales & Purchases')
  const cols = SALES_PURCHASES_HEADERS.length
  const dateStr = paperDate(day.startDate)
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
      const common = (row: ExcelJS.Row): void => {
        row.getCell(SP.Date).value = dateStr
        row.getCell(SP['Sale type']).value = group.label
        row.getCell(SP['Sl.No']).value = serial
        row.getCell(SP['Party name']).value = party.name
        row.getCell(SP.Place).value = party.place
        row.getCell(SP['Ph.No']).value = party.phone
      }
      for (const line of t.lines) {
        const row = ws.getRow(r++)
        common(row)
        row.getCell(SP.Product).value = line.productName
        lineQtyCells(row, line)
        // Loading is saved per line at Sale time; Purchases never have it.
        if (line.loadingCharge > 0) moneyCell(row.getCell(SP.Loading), line.loadingCharge)
        applyLightBorders(row, cols)
      }
      // Order Total row: the columns that only make sense for the whole order.
      const row = ws.getRow(r++)
      common(row)
      row.getCell(SP.Product).value = 'Total'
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

  setColWidths(ws, [12, 16, 8, 20, 14, 13, 20, 6, 9, 10, 11, 9, 9, 18, 11, 11, 10, 20])
}

/** Column contract (pinned by unit tests), A..L. */
export const RECEIPTS_PAYMENTS_HEADERS = [
  'Date',
  'Type',
  'Sl.No',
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
const RP = Object.fromEntries(RECEIPTS_PAYMENTS_HEADERS.map((h, i) => [h, i + 1])) as Record<
  (typeof RECEIPTS_PAYMENTS_HEADERS)[number],
  number
>

function buildReceiptsPaymentsSheet(
  wb: ExcelJS.Workbook,
  day: BusinessDay,
  txns: Txn[],
  customers: Map<number, Customer>
): void {
  const ws = wb.addWorksheet('Receipts & Payments')
  const cols = RECEIPTS_PAYMENTS_HEADERS.length
  const dateStr = paperDate(day.startDate)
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
      row.getCell(RP.Date).value = dateStr
      row.getCell(RP.Type).value = TXN_TYPE_LABELS[type]
      row.getCell(RP['Sl.No']).value = displayTxnSerial(t)
      row.getCell(RP['Customer name']).value = party.name
      row.getCell(RP.Place).value = party.place
      row.getCell(RP['Ph.No']).value = party.phone
      row.getCell(RP.Label).value = t.label ?? ''
      moneyCell(row.getCell(RP.Cash), cash)
      moneyCell(row.getCell(RP.UPI), upi)
      moneyCell(row.getCell(RP.Less), t.discountAmount)
      moneyCell(row.getCell(RP['Total (incl. less)']), cash + upi + t.discountAmount)
      row.getCell(RP.Remarks).value = t.remarks ?? ''
      applyLightBorders(row, cols)
    }
    writeSubtotal(
      ws,
      r,
      TXN_TYPE_LABELS[type],
      RP.Type,
      [RP.Cash, RP.UPI, RP.Less, RP['Total (incl. less)']],
      first,
      r - 1,
      cols
    )
    r += 2
  }

  setColWidths(ws, [12, 12, 8, 22, 14, 13, 18, 11, 11, 10, 16, 24])
}

/** Column contract (pinned by unit tests), A..G. */
export const JOURNALS_HEADERS = [
  'Date',
  'Sl.No',
  'Debit Party',
  'Debit Amount',
  'Credit Party',
  'Credit Amount',
  'Remarks'
] as const
const J = Object.fromEntries(JOURNALS_HEADERS.map((h, i) => [h, i + 1])) as Record<
  (typeof JOURNALS_HEADERS)[number],
  number
>

function buildJournalsSheet(wb: ExcelJS.Workbook, day: BusinessDay, journals: Journal[]): void {
  const ws = wb.addWorksheet('Journals')
  const cols = JOURNALS_HEADERS.length
  const dateStr = paperDate(day.startDate)
  writeTitle(ws, 'Journals', day, cols)
  writeHeader(ws, PAPER_HEADER_ROW, [...JOURNALS_HEADERS])

  const live = journals.filter((j) => !j.voided).sort((a, b) => a.seq - b.seq || a.rev - b.rev)
  if (live.length > 0) {
    let r = PAPER_HEADER_ROW + 1
    const first = r
    for (const j of live) {
      const row = ws.getRow(r++)
      row.getCell(J.Date).value = dateStr
      row.getCell(J['Sl.No']).value = displayJournalSerial(j)
      row.getCell(J['Debit Party']).value = j.debit?.name ?? ''
      if (j.debit != null) moneyCell(row.getCell(J['Debit Amount']), j.debit.amount)
      row.getCell(J['Credit Party']).value = j.credit?.name ?? ''
      if (j.credit != null) moneyCell(row.getCell(J['Credit Amount']), j.credit.amount)
      row.getCell(J.Remarks).value = j.remarks ?? ''
      applyLightBorders(row, cols)
    }
    writeSubtotal(
      ws,
      r,
      'Journals',
      J['Sl.No'],
      [J['Debit Amount'], J['Credit Amount']],
      first,
      r - 1,
      cols
    )
  }

  setColWidths(ws, [12, 14, 22, 14, 22, 14, 24])
}

/** Column contract (pinned by unit tests), A..H. */
export const STOCK_TRANSFERS_HEADERS = [
  'Date',
  'Sl.No',
  'Side',
  'Product',
  'Qty',
  'Bag size',
  'Weight (kg)',
  'Remarks'
] as const
const ST = Object.fromEntries(STOCK_TRANSFERS_HEADERS.map((h, i) => [h, i + 1])) as Record<
  (typeof STOCK_TRANSFERS_HEADERS)[number],
  number
>

function buildStockTransfersSheet(wb: ExcelJS.Workbook, day: BusinessDay, txns: Txn[]): void {
  const ws = wb.addWorksheet('Stock Transfers')
  const cols = STOCK_TRANSFERS_HEADERS.length
  const dateStr = paperDate(day.startDate)
  writeTitle(ws, 'Stock Transfers', day, cols)
  writeHeader(ws, PAPER_HEADER_ROW, [...STOCK_TRANSFERS_HEADERS])

  const live = liveOf(txns, 'ST')
  let r = PAPER_HEADER_ROW + 1
  for (const t of live) {
    const serial = displayTxnSerial(t)
    const legs = [
      ...t.lines.filter((l) => l.side === 'source'),
      ...t.lines.filter((l) => l.side !== 'source')
    ]
    for (const line of legs) {
      const row = ws.getRow(r++)
      row.getCell(ST.Date).value = dateStr
      row.getCell(ST['Sl.No']).value = serial
      row.getCell(ST.Side).value = line.side === 'source' ? 'Source' : 'Target'
      row.getCell(ST.Product).value = line.productName
      row.getCell(ST.Qty).value = line.qty
      row.getCell(ST.Qty).alignment = { horizontal: 'right' }
      if (line.bagSizeG != null) {
        row.getCell(ST['Bag size']).value = `${gToKg(line.bagSizeG)} kg`
        row.getCell(ST['Bag size']).alignment = { horizontal: 'right' }
      } else if (line.isLoose) {
        row.getCell(ST['Bag size']).value = 'Loose'
      }
      qtyCell(row.getCell(ST['Weight (kg)']), gToKg(Math.abs(line.stockDelta)))
      row.getCell(ST.Remarks).value = t.remarks ?? ''
      applyLightBorders(row, cols)
    }
  }

  setColWidths(ws, [12, 10, 10, 22, 8, 10, 13, 24])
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
  const journals = context.journals ?? []
  buildSalesPurchasesSheet(wb, day, txns, customers)
  buildReceiptsPaymentsSheet(wb, day, txns, customers)
  buildJournalsSheet(wb, day, journals)
  buildStockTransfersSheet(wb, day, txns)
  buildInventorySheet(wb, day, inventory)
  buildSummarySheet(wb, day, txns)
  buildAuditSheet(wb, day, txns, journals)
  for (const ws of wb.worksheets) fitToPageWidth(ws)

  const raw = await wb.xlsx.writeBuffer()
  // ExcelJS may return ArrayBuffer (browser) or Node Buffer; always copy to a
  // plain ArrayBuffer so BlobPart / load typings stay clean across targets.
  const src = raw instanceof Uint8Array ? raw : new Uint8Array(raw as ArrayBuffer)
  const copy = new ArrayBuffer(src.byteLength)
  new Uint8Array(copy).set(src)
  return copy
}
