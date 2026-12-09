import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { eodReportFilename } from '@shared/eod-filename'
import {
  buildEodReportXlsx,
  EOD_SHEET_NAMES,
  PAPER_HEADER_ROW,
  RECEIPTS_PAYMENTS_HEADERS,
  SALES_PURCHASES_HEADERS,
  type EodSheetName
} from '@shared/eod-xlsx'
import type { BusinessDay, InventoryRow, Txn, TxnLine } from '@domain/transaction'
import type { Customer } from '@domain/types'

function stubLine(partial: Partial<TxnLine> & Pick<TxnLine, 'id' | 'productName'>): TxnLine {
  return {
    productId: 1,
    side: 'single',
    isLoose: false,
    bagSizeG: 50_000,
    quintalRate: 1_000_000,
    perKgRate: null,
    qty: 1,
    stockDelta: -50_000,
    lineTotal: 50_000,
    loadingCharge: 0,
    ...partial
  }
}

function stubTxn(partial: Partial<Txn> & Pick<Txn, 'type' | 'voided' | 'id'>): Txn {
  return {
    seq: 1,
    rev: 0,
    saleMode: null,
    customerId: null,
    customerName: null,
    walkinName: null,
    walkinPlace: null,
    walkinPhone: null,
    label: null,
    cashIn: 0,
    upiIn: 0,
    cashOut: 0,
    upiOut: 0,
    additionalCharges: 0,
    loadingCharges: 0,
    loadingApplied: false,
    total: 0,
    creditAmount: 0,
    discountAmount: 0,
    remarks: null,
    successorId: null,
    createdAt: '2026-05-23T10:00:00.000Z',
    lines: [],
    ...partial
  }
}

const day: BusinessDay = {
  id: 1,
  startDate: '2026-05-23',
  status: 'open',
  openedAt: '2026-05-23T06:00:00.000Z',
  closedAt: null,
  ledgerGeneration: 0,
  lastExportGeneration: null
}

/**
 * Fixture day book: SA cash (goods + loading), SA credit (goods + discount), PU,
 * RE, PA, IN, EX, voided SA + voided RE.
 * Line Items: live SA/PU goods + synthetics; Money: live RE/PA/IN/EX only.
 */
const txns: Txn[] = [
  stubTxn({
    id: 'SA-C-1-23052026',
    type: 'SA',
    voided: false,
    seq: 1,
    saleMode: 'cash',
    walkinName: 'Walk-in buyer',
    walkinPlace: 'Tenali',
    cashIn: 50_000,
    total: 50_000,
    loadingCharges: 1_000,
    loadingApplied: true,
    discountAmount: 0,
    lines: [
      stubLine({
        id: 101,
        productName: 'Toor Dal Premium',
        qty: 1,
        bagSizeG: 50_000,
        quintalRate: 980_000,
        lineTotal: 49_000,
        stockDelta: -50_000,
        loadingCharge: 1_000
      })
    ]
  }),
  stubTxn({
    id: 'SA-R-2-23052026',
    type: 'SA',
    voided: false,
    seq: 2,
    saleMode: 'credit',
    customerId: 7,
    customerName: 'Ravi Traders',
    creditAmount: 120_000,
    total: 120_000,
    discountAmount: 500,
    lines: [
      stubLine({
        id: 201,
        productName: 'Moong Dal',
        productId: 2,
        qty: 2,
        bagSizeG: 50_000,
        quintalRate: 1_205_000,
        lineTotal: 120_500,
        stockDelta: -100_000
      })
    ]
  }),
  stubTxn({
    id: 'PU-C-1-23052026',
    type: 'PU',
    voided: false,
    seq: 1,
    saleMode: 'cash',
    customerName: 'Supplier Co',
    cashOut: 10_000,
    total: 10_000,
    lines: [
      stubLine({
        id: 301,
        productName: 'Toor Dal Premium',
        qty: 1,
        bagSizeG: 50_000,
        quintalRate: 200_000,
        lineTotal: 10_000,
        stockDelta: 50_000
      })
    ]
  }),
  stubTxn({
    id: 'RE-1-23052026',
    type: 'RE',
    voided: false,
    seq: 1,
    customerId: 7,
    customerName: 'Ravi Traders',
    cashIn: 5_000,
    upiIn: 2_000,
    discountAmount: 100,
    total: 7_000,
    createdAt: '2026-05-23T10:15:00.000Z',
    remarks: 'partial settle'
  }),
  stubTxn({
    id: 'PA-1-23052026',
    type: 'PA',
    voided: false,
    seq: 1,
    customerName: 'Supplier Co',
    cashOut: 3_000,
    upiOut: 1_000,
    discountAmount: 50,
    total: 4_000,
    createdAt: '2026-05-23T11:00:00.000Z'
  }),
  stubTxn({
    id: 'IN-1-23052026',
    type: 'IN',
    voided: false,
    seq: 1,
    label: 'Commission',
    cashIn: 500,
    total: 500,
    createdAt: '2026-05-23T12:00:00.000Z'
  }),
  stubTxn({
    id: 'EX-1-23052026',
    type: 'EX',
    voided: false,
    seq: 1,
    label: 'Tea',
    cashOut: 200,
    total: 200,
    createdAt: '2026-05-23T13:00:00.000Z',
    remarks: 'staff tea'
  }),
  stubTxn({
    id: 'RE-2-23052026',
    type: 'RE',
    voided: true,
    seq: 2,
    customerName: 'Voided receipt party',
    cashIn: 88_000,
    total: 88_000,
    successorId: 'RE-2.1-23052026'
  }),
  stubTxn({
    id: 'SA-C-3-23052026',
    type: 'SA',
    voided: true,
    seq: 3,
    saleMode: 'cash',
    customerName: 'Voided party',
    cashIn: 999_999,
    creditAmount: 999_999,
    total: 99_900,
    successorId: 'SA-C-3.1-23052026',
    loadingCharges: 500,
    loadingApplied: true,
    lines: [stubLine({ id: 999, productName: 'Void product', lineTotal: 99_400 })]
  })
]

const inventory: InventoryRow[] = [
  {
    productId: 1,
    productName: 'Toor Dal Premium',
    productGroupName: 'Toor Dal',
    defaultBagSizeG: 50_000,
    opening: 500_000,
    purchased: 250_000,
    sold: 100_000,
    transferIn: 0,
    transferOut: 50_000,
    closing: 600_000,
    negative: false
  }
]

const ravi: Customer = {
  id: 7,
  name: 'Ravi Traders',
  placeId: 1,
  placeName: 'Guntur',
  phone: '9876543210',
  nameTe: null,
  placeTe: null,
  remarks: null,
  createdAt: '',
  updatedAt: ''
}

async function loadWorkbook(list: Txn[] = txns): Promise<ExcelJS.Workbook> {
  const buf = await buildEodReportXlsx(day, list, inventory, { customers: [ravi] })
  const wb = new ExcelJS.Workbook()
  // ExcelJS typings declare a Buffer that extends ArrayBuffer — cast is safe.
  await wb.xlsx.load(buf as unknown as ExcelJS.Buffer)
  return wb
}

function sheet(wb: ExcelJS.Workbook, name: EodSheetName): ExcelJS.Worksheet {
  const ws = wb.getWorksheet(name)
  expect(ws, `sheet ${name}`).toBeDefined()
  return ws!
}

/** Find a label in column A and return column B's raw cell value on that row. */
function summaryCellValue(ws: ExcelJS.Worksheet, label: string): ExcelJS.CellValue {
  for (let r = 1; r <= (ws.rowCount || 20); r++) {
    if (ws.getCell(r, 1).value === label) {
      return ws.getCell(r, 2).value
    }
  }
  throw new Error(`Summary label not found: ${label}`)
}

/** Find a label in column A and return the numeric value of column B on that row. */
function summaryAmount(ws: ExcelJS.Worksheet, label: string): number {
  const v = summaryCellValue(ws, label)
  expect(typeof v).toBe('number')
  return v as number
}

/** ExcelJS may return formula as string or `{ formula }` after round-trip. */
function cellFormula(value: ExcelJS.CellValue): string {
  if (value != null && typeof value === 'object' && 'formula' in value) {
    return String((value as { formula: string }).formula)
  }
  throw new Error(`Expected formula cell, got: ${JSON.stringify(value)}`)
}

describe('eodReportFilename', () => {
  it('uses local wall-clock yyyy-mm-dd_HH-mm-ss_eod_report.xlsx', () => {
    // Fixed local components via Date ctor (year, monthIndex, day, h, m, s)
    const when = new Date(2026, 4, 23, 14, 7, 9) // 2026-05-23 14:07:09 local
    expect(eodReportFilename(when)).toBe('2026-05-23_14-07-09_eod_report.xlsx')
  })
})

/** Rows below the header as text; numbers as the sheet's `0.00` money format shows them. */
function rowsText(ws: ExcelJS.Worksheet, cols: number): string[][] {
  const out: string[][] = []
  for (let r = PAPER_HEADER_ROW + 1; r <= ws.rowCount; r++) {
    const row: string[] = []
    for (let c = 1; c <= cols; c++) {
      const v = ws.getCell(r, c).value
      row.push(typeof v === 'number' ? v.toFixed(2) : ws.getCell(r, c).text)
    }
    out.push(row)
  }
  return out
}

describe('buildEodReportXlsx', () => {
  it('emits the paper sheets first, then Inventory, Summary and Audit', async () => {
    const wb = await loadWorkbook()
    expect(wb.worksheets.map((w) => w.name)).toEqual([...EOD_SHEET_NAMES])
  })

  it('Sales & Purchases: paper columns, groups in paper order, Total row per order, no voided', async () => {
    const wb = await loadWorkbook()
    const ws = sheet(wb, 'Sales & Purchases')
    expect(ws.getCell(1, 1).text).toContain('Date: 23-05-2026')
    const header = SALES_PURCHASES_HEADERS.map((_, i) => ws.getCell(PAPER_HEADER_ROW, i + 1).text)
    expect(header).toEqual([...SALES_PURCHASES_HEADERS])

    const col = (h: (typeof SALES_PURCHASES_HEADERS)[number]): number =>
      SALES_PURCHASES_HEADERS.indexOf(h)
    const rows = rowsText(ws, SALES_PURCHASES_HEADERS.length).filter((r) => r.some(Boolean))
    // Credit Sale (product, Total, subtotal), Cash Sale (…), Cash Purchase (…)
    expect(rows.map((r) => [r[col('Sale type')], r[col('Product')]])).toEqual([
      ['Credit Sale', 'Moong Dal'],
      ['Credit Sale', 'Total'],
      ['Credit Sale total', ''],
      ['Cash Sale', 'Toor Dal Premium'],
      ['Cash Sale', 'Total'],
      ['Cash Sale total', ''],
      ['Cash Purchase', 'Toor Dal Premium'],
      ['Cash Purchase', 'Total'],
      ['Cash Purchase total', '']
    ])
    expect(rows.some((r) => r[col('Product')] === 'Void product')).toBe(false)

    // Place / phone: Customer Master for Ravi, walk-in fields for the cash sale.
    expect(rows[0][col('Place')]).toBe('Guntur')
    expect(rows[0][col('Ph.No')]).toBe('9876543210')
    expect(rows[3][col('Place')]).toBe('Tenali')

    // Product row carries line columns only; the Total row carries order columns only.
    expect(rows[0][col('Amount')]).toBe('1205.00')
    expect(rows[0][col('Total')]).toBe('')
    expect(rows[1][col('Amount')]).toBe('')
    expect(rows[1][col('Discount')]).toBe('5.00')
    expect(rows[1][col('Total')]).toBe('1200.00')
    // Cash sale: Loading sits on the product row it was saved on, not on the Total row.
    expect(rows[3][col('Loading')]).toBe('10.00')
    expect(rows[4][col('Loading')]).toBe('')
    expect(rows[4][col('Cash')]).toBe('500.00')
    // Purchase pays out: Cash column shows cash paid.
    expect(rows[7][col('Cash')]).toBe('100.00')
  })

  it('Sales & Purchases: group subtotals are live SUMs over the group rows', async () => {
    const wb = await loadWorkbook()
    const ws = sheet(wb, 'Sales & Purchases')
    // Credit Sale: product row 4, Total row 5, subtotal row 6.
    const totalCol = ws.getColumn(SALES_PURCHASES_HEADERS.indexOf('Total') + 1).letter
    expect(ws.getCell(6, 1).text).toBe('Credit Sale total')
    expect(cellFormula(ws.getCell(`${totalCol}6`).value)).toBe(`SUM(${totalCol}4:${totalCol}5)`)
  })

  it('Sales & Purchases: each product row shows the Loading saved on that line', async () => {
    const sale = stubTxn({
      id: 'SA-C-9-23052026',
      type: 'SA',
      voided: false,
      seq: 9,
      saleMode: 'cash',
      walkinName: 'Split buyer',
      loadingApplied: true,
      loadingCharges: 3_400,
      total: 100_000,
      cashIn: 100_000,
      lines: [
        stubLine({
          id: 1,
          productName: 'Toor Dal',
          qty: 2,
          bagSizeG: 50_000,
          loadingCharge: 2_400
        }),
        stubLine({
          id: 2,
          productName: 'Moong Dal',
          qty: 1,
          bagSizeG: 25_000,
          loadingCharge: 1_000
        })
      ]
    })
    const wb = await loadWorkbook([sale])
    const ws = sheet(wb, 'Sales & Purchases')
    const loading = SALES_PURCHASES_HEADERS.indexOf('Loading')
    const rows = rowsText(ws, SALES_PURCHASES_HEADERS.length)
    expect(rows.slice(0, 3).map((r) => r[loading])).toEqual(['24.00', '10.00', ''])
  })

  it('Receipts & Payments: groups Receipt, Income, Expense, Payment with Less and Total (incl. less)', async () => {
    const wb = await loadWorkbook()
    const ws = sheet(wb, 'Receipts & Payments')
    const header = RECEIPTS_PAYMENTS_HEADERS.map((_, i) => ws.getCell(PAPER_HEADER_ROW, i + 1).text)
    expect(header).toEqual([...RECEIPTS_PAYMENTS_HEADERS])

    const rows = rowsText(ws, RECEIPTS_PAYMENTS_HEADERS.length).filter((r) => r.some(Boolean))
    expect(rows.map((r) => r[0])).toEqual([
      'Receipt',
      'Receipt total',
      'Income',
      'Income total',
      'Expense',
      'Expense total',
      'Payment',
      'Payment total'
    ])
    // Receipt: Ravi from Customer Master; ₹50 cash + ₹20 UPI + ₹1 less = ₹71 face.
    expect(rows[0].slice(1, 10)).toEqual([
      'Ravi Traders',
      'Guntur',
      '9876543210',
      '',
      '50.00',
      '20.00',
      '1.00',
      '71.00',
      'partial settle'
    ])
    // Expense: free-form label, cash out shown as Cash.
    expect(rows[4][4]).toBe('Tea')
    expect(rows[4][5]).toBe('2.00')
    // Voided receipt excluded.
    expect(rows.some((r) => r[1] === 'Voided receipt party')).toBe(false)
    expect(cellFormula(ws.getCell(5, 9).value)).toBe('SUM(I4:I4)')
  })

  it('Summary has static in/out and formula nets; credit sales (rupees)', async () => {
    const wb = await loadWorkbook()
    const ws = sheet(wb, 'Summary')
    expect(ws.getCell('B2').value).toBe('2026-05-23')
    expect(summaryAmount(ws, 'Cash in')).toBe(555)
    expect(summaryAmount(ws, 'Cash out')).toBe(132)
    expect(cellFormula(summaryCellValue(ws, 'Cash net'))).toBe('B6-B7')
    expect(cellFormula(summaryCellValue(ws, 'UPI net'))).toBe('B9-B10')
    expect(summaryAmount(ws, 'Credit Sales')).toBe(1200)
  })

  it('Inventory has empty Physical and Diff formula per product row', async () => {
    const wb = await loadWorkbook()
    const ws = sheet(wb, 'Inventory')
    expect(ws.getCell(3, 2).value).toBe('Toor Dal Premium')
    expect(ws.getCell(3, 7).value).toBe(12)
    expect(ws.getCell(3, 8).value).toBeNull()
    expect(cellFormula(ws.getCell(3, 9).value)).toBe('G3-H3')
  })

  it('Audit lists voided rows with their successor', async () => {
    const wb = await loadWorkbook()
    const ws = sheet(wb, 'Audit')
    expect(ws.getCell(2, 1).value).toBe('RE-2-23052026')
    expect(ws.getCell(2, 4).value).toBe('RE-2.1-23052026')
    expect(ws.getCell(3, 1).value).toBe('SA-C-3-23052026')
  })
})
