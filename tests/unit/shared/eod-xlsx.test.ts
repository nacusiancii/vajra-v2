import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { eodReportFilename } from '@shared/eod-filename'
import {
  AUDIT_HEADERS,
  buildEodReportXlsx,
  EOD_SHEET_NAMES,
  INVENTORY_HEADERS,
  JOURNALS_HEADERS,
  PAPER_HEADER_ROW,
  RECEIPTS_PAYMENTS_HEADERS,
  SALES_PURCHASES_HEADERS,
  STOCK_TRANSFERS_HEADERS,
  SUMMARY_FIRST_DATA_ROW,
  SUMMARY_HEADER_ROW,
  SUMMARY_HEADERS,
  SUMMARY_LAST_DATA_ROW,
  SUMMARY_NET_ROW,
  type EodSheetName
} from '@shared/eod-xlsx'
import {
  summariseDrawer,
  type BusinessDay,
  type InventoryRow,
  type Txn,
  type TxnLine
} from '@domain/transaction'
import type { Journal } from '@domain/journal'
import type { Customer } from '@domain/types'
import { paiseToRupees } from '@domain/units'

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

function stubJournal(partial: Partial<Journal> & Pick<Journal, 'id' | 'seq'>): Journal {
  return {
    rev: 0,
    debit: null,
    credit: null,
    remarks: null,
    voided: false,
    successorId: null,
    successorSerial: null,
    createdAt: '2026-05-23T10:00:00.000Z',
    ...partial
  }
}

const day: BusinessDay = {
  id: 1,
  startDate: '2026-05-23',
  status: 'open',
  openedAt: '2026-05-23T06:00:00.000Z',
  closedAt: null,
  serialScheme: 'v1',
  ledgerGeneration: 0,
  lastExportGeneration: null
}

/**
 * Fixture day book: SA cash (goods + loading), SA credit (goods + discount),
 * PU cash, PU credit, RE, PA, IN, EX, ST (live + voided), voided SA + voided RE.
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
    cashIn: 40_000,
    upiIn: 10_000,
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
    id: 'PU-R-1-23052026',
    type: 'PU',
    voided: false,
    seq: 1,
    saleMode: 'credit',
    customerName: 'Mill Direct',
    creditAmount: 80_000,
    total: 80_000,
    lines: [
      stubLine({
        id: 302,
        productName: 'Moong Dal',
        productId: 2,
        qty: 2,
        bagSizeG: 50_000,
        quintalRate: 800_000,
        lineTotal: 80_000,
        stockDelta: 100_000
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
    id: 'ST-2-23052026',
    type: 'ST',
    voided: false,
    seq: 2,
    remarks: 'rebagging',
    lines: [
      stubLine({
        id: 401,
        side: 'target',
        productName: 'Toor Dal 25kg',
        productId: 3,
        qty: 4,
        bagSizeG: 25_000,
        quintalRate: null,
        stockDelta: 100_000,
        lineTotal: 0
      }),
      stubLine({
        id: 402,
        side: 'source',
        productName: 'Toor Dal Premium',
        productId: 1,
        qty: 2,
        bagSizeG: 50_000,
        quintalRate: null,
        stockDelta: -100_000,
        lineTotal: 0
      })
    ]
  }),
  stubTxn({
    id: 'ST-1-23052026',
    type: 'ST',
    voided: true,
    seq: 1,
    successorId: 'ST-1.1-23052026',
    lines: [
      stubLine({
        id: 403,
        side: 'source',
        productName: 'Void Transfer Product',
        qty: 1,
        bagSizeG: 50_000,
        quintalRate: null,
        stockDelta: -50_000,
        lineTotal: 0
      })
    ]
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

const journals: Journal[] = [
  stubJournal({
    id: 3,
    seq: 2,
    rev: 0,
    debit: { name: 'Suresh', amount: 25_000, customerId: null },
    credit: { name: 'Ramesh', amount: 15_000, customerId: null },
    remarks: 'rate adjustment'
  }),
  stubJournal({
    id: 1,
    seq: 1,
    rev: 0,
    debit: { name: 'Old Party', amount: 10_000, customerId: null },
    voided: true,
    successorId: 2,
    successorSerial: 'J-1.1'
  }),
  stubJournal({
    id: 2,
    seq: 1,
    rev: 1,
    debit: { name: 'Ravi Traders', amount: 30_000, customerId: 7 },
    credit: null,
    remarks: 'debit only'
  }),
  stubJournal({
    id: 4,
    seq: 3,
    rev: 0,
    credit: { name: 'Cancelled Party', amount: 5_000, customerId: null },
    voided: true,
    successorId: null,
    successorSerial: null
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
  },
  {
    productId: 2,
    productName: 'Idle Zero Product',
    productGroupName: 'Moong Dal',
    defaultBagSizeG: 50_000,
    opening: 0,
    purchased: 0,
    sold: 0,
    transferIn: 0,
    transferOut: 0,
    closing: 0,
    negative: false
  },
  {
    productId: 3,
    productName: 'Sold Out Today',
    productGroupName: 'Chana Dal',
    defaultBagSizeG: 50_000,
    opening: 100_000,
    purchased: 0,
    sold: 100_000,
    transferIn: 0,
    transferOut: 0,
    closing: 0,
    negative: false
  },
  {
    productId: 4,
    productName: 'Shortfall Product',
    productGroupName: 'Urad Dal',
    defaultBagSizeG: 50_000,
    opening: 0,
    purchased: 0,
    sold: 50_000,
    transferIn: 0,
    transferOut: 0,
    closing: -50_000,
    negative: true
  },
  {
    productId: 5,
    productName: 'Net Zero Transfer',
    productGroupName: 'Urad Dal',
    defaultBagSizeG: 50_000,
    opening: 0,
    purchased: 0,
    sold: 0,
    transferIn: 50_000,
    transferOut: 50_000,
    closing: 0,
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

async function loadWorkbook(
  list: Txn[] = txns,
  journalList: Journal[] = journals,
  inv: InventoryRow[] = inventory,
  targetDay: BusinessDay = day
): Promise<ExcelJS.Workbook> {
  const buf = await buildEodReportXlsx(targetDay, list, inv, {
    customers: [ravi],
    journals: journalList
  })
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

/** Rows below the header as text; numbers as fixed 2-decimal strings. */
function rowsText(
  ws: ExcelJS.Worksheet,
  cols: number,
  startRow = PAPER_HEADER_ROW + 1
): string[][] {
  const out: string[][] = []
  for (let r = startRow; r <= ws.rowCount; r++) {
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
  it('emits all 7 sheets in the pinned workbook order', async () => {
    const wb = await loadWorkbook()
    expect(wb.worksheets.map((w) => w.name)).toEqual([...EOD_SHEET_NAMES])
    expect(EOD_SHEET_NAMES).toEqual([
      'Sales & Purchases',
      'Receipts & Payments',
      'Journals',
      'Stock Transfers',
      'Inventory',
      'Summary',
      'Audit'
    ])
  })

  it('Sales & Purchases: Date first column, paper groups, Total row per order, no voided', async () => {
    const wb = await loadWorkbook()
    const ws = sheet(wb, 'Sales & Purchases')
    expect(ws.getCell(1, 1).text).toContain('Date: 23-05-2026')
    const header = SALES_PURCHASES_HEADERS.map((_, i) => ws.getCell(PAPER_HEADER_ROW, i + 1).text)
    expect(header).toEqual([...SALES_PURCHASES_HEADERS])
    expect(header[0]).toBe('Date')

    const col = (h: (typeof SALES_PURCHASES_HEADERS)[number]): number =>
      SALES_PURCHASES_HEADERS.indexOf(h)
    const rows = rowsText(ws, SALES_PURCHASES_HEADERS.length).filter((r) => r.some(Boolean))

    // Credit Sale, Cash Sale, Cash Purchase, Credit Purchase — Date on line & Total rows, blank on subtotals.
    expect(rows.map((r) => [r[col('Date')], r[col('Sale type')], r[col('Product')]])).toEqual([
      ['23-05-2026', 'Credit Sale', 'Moong Dal'],
      ['23-05-2026', 'Credit Sale', 'Total'],
      ['', 'Credit Sale total', ''],
      ['23-05-2026', 'Cash Sale', 'Toor Dal Premium'],
      ['23-05-2026', 'Cash Sale', 'Total'],
      ['', 'Cash Sale total', ''],
      ['23-05-2026', 'Cash Purchase', 'Toor Dal Premium'],
      ['23-05-2026', 'Cash Purchase', 'Total'],
      ['', 'Cash Purchase total', ''],
      ['23-05-2026', 'Credit Purchase', 'Moong Dal'],
      ['23-05-2026', 'Credit Purchase', 'Total'],
      ['', 'Credit Purchase total', '']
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
    expect(rows[4][col('Cash')]).toBe('400.00')
    expect(rows[4][col('UPI')]).toBe('100.00')
    // Purchase pays out: Cash column shows cash paid.
    expect(rows[7][col('Cash')]).toBe('100.00')
  })

  it('Sales & Purchases: group subtotals are live SUMs over shifted columns with Date blank', async () => {
    const wb = await loadWorkbook()
    const ws = sheet(wb, 'Sales & Purchases')
    // Credit Sale: product row 4, Total row 5, subtotal row 6.
    const totalCol = ws.getColumn(SALES_PURCHASES_HEADERS.indexOf('Total') + 1).letter
    expect(totalCol).toBe('O')
    expect(ws.getCell(6, 1).value).toBeNull()
    expect(ws.getCell(6, 2).text).toBe('Credit Sale total')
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
    const wb = await loadWorkbook([sale], [])
    const ws = sheet(wb, 'Sales & Purchases')
    const loading = SALES_PURCHASES_HEADERS.indexOf('Loading')
    const rows = rowsText(ws, SALES_PURCHASES_HEADERS.length)
    expect(rows.slice(0, 3).map((r) => r[loading])).toEqual(['24.00', '10.00', ''])
  })

  it('Receipts & Payments: Date first column, Sl.No, groups, Less and Total (incl. less)', async () => {
    const wb = await loadWorkbook()
    const ws = sheet(wb, 'Receipts & Payments')
    const header = RECEIPTS_PAYMENTS_HEADERS.map((_, i) => ws.getCell(PAPER_HEADER_ROW, i + 1).text)
    expect(header).toEqual([...RECEIPTS_PAYMENTS_HEADERS])
    expect(header[0]).toBe('Date')
    expect(header[2]).toBe('Sl.No')

    const col = (h: (typeof RECEIPTS_PAYMENTS_HEADERS)[number]): number =>
      RECEIPTS_PAYMENTS_HEADERS.indexOf(h)
    const rows = rowsText(ws, RECEIPTS_PAYMENTS_HEADERS.length).filter((r) => r.some(Boolean))
    expect(rows.map((r) => [r[col('Date')], r[col('Type')], r[col('Sl.No')]])).toEqual([
      ['23-05-2026', 'Receipt', '1'],
      ['', 'Receipt total', ''],
      ['23-05-2026', 'Income', '1'],
      ['', 'Income total', ''],
      ['23-05-2026', 'Expense', '1'],
      ['', 'Expense total', ''],
      ['23-05-2026', 'Payment', '1'],
      ['', 'Payment total', '']
    ])
    // Receipt: Ravi from Customer Master; ₹50 cash + ₹20 UPI + ₹1 less = ₹71 face.
    expect(rows[0].slice(3, 12)).toEqual([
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
    expect(rows[4][col('Label')]).toBe('Tea')
    expect(rows[4][col('Cash')]).toBe('2.00')
    // Voided receipt excluded.
    expect(rows.some((r) => r[col('Customer name')] === 'Voided receipt party')).toBe(false)
    // Total (incl. less) is column K (11); row 4 is Receipt data, row 5 is subtotal.
    expect(ws.getCell(5, 1).value).toBeNull()
    expect(cellFormula(ws.getCell(5, 11).value)).toBe('SUM(K4:K4)')
  })

  it('Journals: Date first column, live Journals sorted by seq/rev, voided excluded, live SUM subtotal', async () => {
    const wb = await loadWorkbook()
    const ws = sheet(wb, 'Journals')
    expect(ws.getCell(1, 1).text).toBe('Journals — Date: 23-05-2026')
    const header = JOURNALS_HEADERS.map((_, i) => ws.getCell(PAPER_HEADER_ROW, i + 1).text)
    expect(header).toEqual([...JOURNALS_HEADERS])

    const rows = rowsText(ws, JOURNALS_HEADERS.length).filter((r) => r.some(Boolean))
    // J-1.1 (seq 1, rev 1) first, then J-2 (seq 2, rev 0), then Journals total.
    expect(rows.slice(0, 2)).toEqual([
      ['23-05-2026', 'J-1.1', 'Ravi Traders', '300.00', '', '', 'debit only'],
      ['23-05-2026', 'J-2', 'Suresh', '250.00', 'Ramesh', '150.00', 'rate adjustment']
    ])
    // Voided / cancelled journals excluded.
    expect(rows.some((r) => r[2] === 'Old Party' || r[4] === 'Cancelled Party')).toBe(false)

    // Subtotal row 6: Date blank, label in col 2, SUM on D (Debit Amount) and F (Credit Amount).
    expect(ws.getCell(6, 1).value).toBeNull()
    expect(ws.getCell(6, 2).text).toBe('Journals total')
    expect(cellFormula(ws.getCell('D6').value)).toBe('SUM(D4:D5)')
    expect(cellFormula(ws.getCell('F6').value)).toBe('SUM(F4:F5)')
  })

  it('Journals: emits header without subtotal row when no live Journals exist', async () => {
    const wb = await loadWorkbook(txns, [journals[1], journals[3]])
    const ws = sheet(wb, 'Journals')
    expect(ws.rowCount).toBe(PAPER_HEADER_ROW)
  })

  it('Stock Transfers: Date first column, live ST legs (Source then Target), voided excluded', async () => {
    const wb = await loadWorkbook()
    const ws = sheet(wb, 'Stock Transfers')
    expect(ws.getCell(1, 1).text).toBe('Stock Transfers — Date: 23-05-2026')
    const header = STOCK_TRANSFERS_HEADERS.map((_, i) => ws.getCell(PAPER_HEADER_ROW, i + 1).text)
    expect(header).toEqual([...STOCK_TRANSFERS_HEADERS])

    const rows = rowsText(ws, STOCK_TRANSFERS_HEADERS.length).filter((r) => r.some(Boolean))
    // Source leg ordered before Target leg even when fixture lines were target-first.
    expect(rows).toEqual([
      ['23-05-2026', '2', 'Source', 'Toor Dal Premium', '2.00', '50 kg', '100.00', 'rebagging'],
      ['23-05-2026', '2', 'Target', 'Toor Dal 25kg', '4.00', '25 kg', '100.00', 'rebagging']
    ])
    // Voided ST excluded.
    expect(rows.some((r) => r[3] === 'Void Transfer Product')).toBe(false)
  })

  it('Inventory: Date first column, Diff = H-I, excludes all-zero rows while keeping edge cases', async () => {
    const wb = await loadWorkbook()
    const ws = sheet(wb, 'Inventory')
    const header = INVENTORY_HEADERS.map((_, i) => ws.getCell(2, i + 1).text)
    expect(header).toEqual([...INVENTORY_HEADERS])

    const products: string[] = []
    for (let r = 3; r <= ws.rowCount; r++) {
      expect(ws.getCell(r, 1).value).toBe('23-05-2026')
      products.push(ws.getCell(r, 3).text)
      expect(ws.getCell(r, 9).value).toBeNull()
      expect(cellFormula(ws.getCell(r, 10).value)).toBe(`H${r}-I${r}`)
    }

    // All-zero 'Idle Zero Product' excluded; zero-closing active rows and negative closing kept.
    expect(products).toEqual([
      'Toor Dal Premium',
      'Sold Out Today',
      'Shortfall Product',
      'Net Zero Transfer'
    ])
    expect(ws.getCell(3, 8).value).toBe(12)
  })

  it('Summary: Type × (Cash, UPI, Credit) signed matrix with SUM Net formulas matching summariseDrawer', async () => {
    const wb = await loadWorkbook()
    const ws = sheet(wb, 'Summary')
    expect(ws.getCell('B2').value).toBe('2026-05-23')
    expect(SUMMARY_HEADERS.map((_, i) => ws.getCell(SUMMARY_HEADER_ROW, i + 1).text)).toEqual([
      ...SUMMARY_HEADERS
    ])

    const matrix = [
      { row: 6, type: 'Sales', cash: 400, upi: 100, credit: 1200 },
      { row: 7, type: 'Purchases', cash: -100, upi: 0, credit: -800 },
      { row: 8, type: 'Receipts', cash: 50, upi: 20, credit: null },
      { row: 9, type: 'Payments', cash: -30, upi: -10, credit: null },
      { row: 10, type: 'Income', cash: 5, upi: 0, credit: null },
      { row: 11, type: 'Expenses', cash: -2, upi: 0, credit: null }
    ]

    for (const expected of matrix) {
      expect(ws.getCell(expected.row, 1).value).toBe(expected.type)
      const cashVal = ws.getCell(expected.row, 2).value
      const upiVal = ws.getCell(expected.row, 3).value
      const creditVal = ws.getCell(expected.row, 4).value
      expect(cashVal).toBe(expected.cash)
      expect(upiVal).toBe(expected.upi)
      expect(creditVal).toBe(expected.credit)
      expect(ws.getCell(expected.row, 2).numFmt).toBe('+0.00;-0.00;0.00')
      expect(ws.getCell(expected.row, 3).numFmt).toBe('+0.00;-0.00;0.00')
      if (expected.credit !== null) {
        expect(ws.getCell(expected.row, 4).numFmt).toBe('+0.00;-0.00;0.00')
      }
    }

    // Net row formulas
    expect(ws.getCell(SUMMARY_NET_ROW, 1).value).toBe('Net')
    expect(cellFormula(ws.getCell(SUMMARY_NET_ROW, 2).value)).toBe(
      `SUM(B${SUMMARY_FIRST_DATA_ROW}:B${SUMMARY_LAST_DATA_ROW})`
    )
    expect(cellFormula(ws.getCell(SUMMARY_NET_ROW, 3).value)).toBe(
      `SUM(C${SUMMARY_FIRST_DATA_ROW}:C${SUMMARY_LAST_DATA_ROW})`
    )
    expect(cellFormula(ws.getCell(SUMMARY_NET_ROW, 4).value)).toBe(
      `SUM(D${SUMMARY_FIRST_DATA_ROW}:D${SUMMARY_LAST_DATA_ROW})`
    )

    // Verify mathematical equivalence with summariseDrawer (Journals have zero effect).
    const drawer = summariseDrawer(txns)
    const sumCol = (colIdx: number): number => {
      let total = 0
      for (let r = SUMMARY_FIRST_DATA_ROW; r <= SUMMARY_LAST_DATA_ROW; r++) {
        const v = ws.getCell(r, colIdx).value
        if (typeof v === 'number') total += v
      }
      return Number(total.toFixed(2))
    }
    expect(sumCol(2)).toBe(paiseToRupees(drawer.cashNet))
    expect(sumCol(3)).toBe(paiseToRupees(drawer.upiNet))
    expect(sumCol(4)).toBe(paiseToRupees(drawer.creditSales - drawer.creditPurchases))
  })

  it('Audit: Date first column, lists voided transactions and voided/cancelled Journals', async () => {
    const wb = await loadWorkbook()
    const ws = sheet(wb, 'Audit')
    expect(AUDIT_HEADERS.map((_, i) => ws.getCell(1, i + 1).text)).toEqual([...AUDIT_HEADERS])

    // Voided txns: ST-1, RE-2, SA-C-3
    expect(ws.getCell(2, 1).value).toBe('23-05-2026')
    expect(ws.getCell(2, 2).value).toBe('ST-1-23052026')
    expect(ws.getCell(2, 3).value).toBe('Stock Transfer #1')
    expect(ws.getCell(2, 5).value).toBe('ST-1.1-23052026')

    expect(ws.getCell(3, 1).value).toBe('23-05-2026')
    expect(ws.getCell(3, 2).value).toBe('RE-2-23052026')
    expect(ws.getCell(3, 4).value).toBe(880)
    expect(ws.getCell(3, 5).value).toBe('RE-2.1-23052026')

    expect(ws.getCell(4, 1).value).toBe('23-05-2026')
    expect(ws.getCell(4, 2).value).toBe('SA-C-3-23052026')

    // Voided/cancelled Journals: J-1 (edited -> J-1.1) and J-3 (cancelled)
    expect(ws.getCell(5, 1).value).toBe('23-05-2026')
    expect(ws.getCell(5, 2).value).toBe('J-1')
    expect(ws.getCell(5, 3).value).toBe('Journal J-1')
    expect(ws.getCell(5, 4).value).toBeNull()
    expect(ws.getCell(5, 5).value).toBe('J-1.1')

    expect(ws.getCell(6, 1).value).toBe('23-05-2026')
    expect(ws.getCell(6, 2).value).toBe('J-3')
    expect(ws.getCell(6, 3).value).toBe('Journal J-3')
    expect(ws.getCell(6, 4).value).toBeNull()
    expect(ws.getCell(6, 5).value).toBe('cancelled')
  })

  it('Audit: marks a deleted transaction (voided without successor) as deleted', async () => {
    const v3Day: BusinessDay = { ...day, serialScheme: 'v3' }
    const deletedSale = stubTxn({
      id: 'CS-5-23052026',
      type: 'SA',
      saleMode: 'credit',
      voided: true,
      successorId: null,
      seq: 5,
      total: 42_000,
      creditAmount: 42_000
    })
    const wb = await loadWorkbook([deletedSale], [], [], v3Day)
    const audit = sheet(wb, 'Audit')
    expect(audit.getCell(2, 2).value).toBe('CS-5-23052026')
    expect(audit.getCell(2, 3).value).toBe('Sale #CS-5')
    expect(audit.getCell(2, 4).value).toBe(420)
    expect(audit.getCell(2, 5).value).toBe('deleted')
    expect(sheet(wb, 'Sales & Purchases').rowCount).toBe(PAPER_HEADER_ROW)
  })

  it('v3 Business Day formats hyphenated serials across every sheet including ST-1 without v1 ambiguity', async () => {
    const v3Day: BusinessDay = { ...day, serialScheme: 'v3' }
    const v3Txns: Txn[] = [
      stubTxn({
        id: 'CS-4.2-23052026',
        type: 'SA',
        voided: false,
        seq: 4,
        rev: 2,
        saleMode: 'credit',
        customerId: 7,
        customerName: 'Ravi Traders',
        creditAmount: 120_000,
        total: 120_000,
        lines: [stubLine({ id: 1, productName: 'Moong Dal', lineTotal: 120_000 })]
      }),
      stubTxn({
        id: 'S-9.1-23052026',
        type: 'SA',
        voided: false,
        seq: 9,
        rev: 1,
        saleMode: 'cash',
        walkinName: 'Walk in',
        cashIn: 50_000,
        total: 50_000,
        lines: [stubLine({ id: 2, productName: 'Toor Dal', lineTotal: 50_000 })]
      }),
      stubTxn({
        id: 'P-1-23052026',
        type: 'PU',
        voided: false,
        seq: 1,
        saleMode: 'cash',
        customerName: 'Supplier Co',
        cashOut: 10_000,
        total: 10_000,
        lines: [stubLine({ id: 3, productName: 'Toor Dal', lineTotal: 10_000, stockDelta: 50_000 })]
      }),
      stubTxn({
        id: 'CP-2-23052026',
        type: 'PU',
        voided: false,
        seq: 2,
        saleMode: 'credit',
        customerName: 'Mill Direct',
        creditAmount: 80_000,
        total: 80_000,
        lines: [
          stubLine({ id: 4, productName: 'Moong Dal', lineTotal: 80_000, stockDelta: 50_000 })
        ]
      }),
      stubTxn({
        id: 'R-4-23052026',
        type: 'RE',
        voided: false,
        seq: 4,
        customerId: 7,
        customerName: 'Ravi Traders',
        cashIn: 5_000,
        total: 5_000
      }),
      stubTxn({
        id: 'I-1-23052026',
        type: 'IN',
        voided: false,
        seq: 1,
        label: 'Commission',
        cashIn: 500,
        total: 500
      }),
      stubTxn({
        id: 'E-1-23052026',
        type: 'EX',
        voided: false,
        seq: 1,
        label: 'Tea',
        cashOut: 200,
        total: 200
      }),
      stubTxn({
        id: 'PMT-1-23052026',
        type: 'PA',
        voided: false,
        seq: 1,
        customerName: 'Supplier Co',
        cashOut: 3_000,
        total: 3_000
      }),
      stubTxn({
        id: 'ST-1-23052026',
        type: 'ST',
        voided: true,
        seq: 1,
        successorId: 'ST-1.1-23052026',
        lines: [
          stubLine({
            id: 5,
            side: 'source',
            productName: 'Toor Dal',
            qty: 1,
            bagSizeG: 50_000,
            stockDelta: -50_000,
            lineTotal: 0
          })
        ]
      }),
      stubTxn({
        id: 'ST-1.1-23052026',
        type: 'ST',
        voided: false,
        seq: 1,
        rev: 1,
        remarks: 'rebag',
        lines: [
          stubLine({
            id: 6,
            side: 'source',
            productName: 'Toor Dal',
            qty: 2,
            bagSizeG: 50_000,
            stockDelta: -100_000,
            lineTotal: 0
          }),
          stubLine({
            id: 7,
            side: 'target',
            productName: 'Toor Dal 25kg',
            qty: 4,
            bagSizeG: 25_000,
            stockDelta: 100_000,
            lineTotal: 0
          })
        ]
      })
    ]
    const v3Journals: Journal[] = [
      stubJournal({
        id: 1,
        seq: 1,
        rev: 0,
        serialScheme: 'v3',
        debit: { name: 'Ravi', amount: 10_000, customerId: null },
        voided: true,
        successorId: 2,
        successorSerial: 'J-1.1'
      }),
      stubJournal({
        id: 2,
        seq: 1,
        rev: 1,
        serialScheme: 'v3',
        debit: { name: 'Ravi', amount: 20_000, customerId: null }
      })
    ]

    const wb = await loadWorkbook(v3Txns, v3Journals, [], v3Day)

    const sp = sheet(wb, 'Sales & Purchases')
    const spCol = (h: (typeof SALES_PURCHASES_HEADERS)[number]): number =>
      SALES_PURCHASES_HEADERS.indexOf(h)
    const spSlNos = rowsText(sp, SALES_PURCHASES_HEADERS.length)
      .filter((r) => r[spCol('Date')] !== '')
      .map((r) => r[spCol('Sl.No')])
    expect(spSlNos).toEqual(['CS-4.2', 'CS-4.2', 'S-9.1', 'S-9.1', 'P-1', 'P-1', 'CP-2', 'CP-2'])

    const rp = sheet(wb, 'Receipts & Payments')
    const rpCol = (h: (typeof RECEIPTS_PAYMENTS_HEADERS)[number]): number =>
      RECEIPTS_PAYMENTS_HEADERS.indexOf(h)
    const rpSlNos = rowsText(rp, RECEIPTS_PAYMENTS_HEADERS.length)
      .filter((r) => r[rpCol('Date')] !== '')
      .map((r) => r[rpCol('Sl.No')])
    expect(rpSlNos).toEqual(['R-4', 'I-1', 'E-1', 'PMT-1'])

    const jWs = sheet(wb, 'Journals')
    expect(jWs.getCell(4, 2).value).toBe('J-1.1')

    // Stock Transfers sheet must show 'ST-1.1' (not legacy v1 '1.1').
    const stWs = sheet(wb, 'Stock Transfers')
    expect(stWs.getCell(4, 2).value).toBe('ST-1.1')
    expect(stWs.getCell(5, 2).value).toBe('ST-1.1')

    // Audit sheet: full canonical id, display label with hyphenated serial, and canonical successorId.
    const audit = sheet(wb, 'Audit')
    expect(audit.getCell(2, 2).value).toBe('ST-1-23052026')
    expect(audit.getCell(2, 3).value).toBe('Stock Transfer #ST-1')
    expect(audit.getCell(2, 5).value).toBe('ST-1.1-23052026')
    expect(audit.getCell(3, 2).value).toBe('J-1')
    expect(audit.getCell(3, 3).value).toBe('Journal J-1')
    expect(audit.getCell(3, 5).value).toBe('J-1.1')
  })

  it('v2 Business Day preserves unhyphenated serials across sheets', async () => {
    const v2Day: BusinessDay = { ...day, serialScheme: 'v2' }
    const v2Txns: Txn[] = [
      stubTxn({
        id: 'S1-23052026',
        type: 'SA',
        voided: false,
        seq: 1,
        saleMode: 'cash',
        walkinName: 'Walk in',
        cashIn: 50_000,
        total: 50_000,
        lines: [stubLine({ id: 1, productName: 'Toor Dal', lineTotal: 50_000 })]
      }),
      stubTxn({
        id: 'ST1-23052026',
        type: 'ST',
        voided: false,
        seq: 1,
        lines: [
          stubLine({
            id: 2,
            side: 'source',
            productName: 'Toor Dal',
            qty: 1,
            bagSizeG: 50_000,
            stockDelta: -50_000,
            lineTotal: 0
          })
        ]
      })
    ]
    const v2Journals: Journal[] = [
      stubJournal({
        id: 1,
        seq: 1,
        rev: 0,
        serialScheme: 'v2',
        debit: { name: 'Ravi', amount: 10_000, customerId: null }
      })
    ]
    const wb = await loadWorkbook(v2Txns, v2Journals, [], v2Day)
    expect(sheet(wb, 'Sales & Purchases').getCell(4, 3).value).toBe('S1')
    expect(sheet(wb, 'Stock Transfers').getCell(4, 2).value).toBe('ST1')
    expect(sheet(wb, 'Journals').getCell(4, 2).value).toBe('J1')
  })

  it('handles an empty day cleanly across all 7 sheets with no stray subtotals', async () => {
    const wb = await loadWorkbook([], [], [])
    expect(wb.worksheets.map((w) => w.name)).toEqual([...EOD_SHEET_NAMES])
    expect(sheet(wb, 'Sales & Purchases').rowCount).toBe(PAPER_HEADER_ROW)
    expect(sheet(wb, 'Receipts & Payments').rowCount).toBe(PAPER_HEADER_ROW)
    expect(sheet(wb, 'Journals').rowCount).toBe(PAPER_HEADER_ROW)
    expect(sheet(wb, 'Stock Transfers').rowCount).toBe(PAPER_HEADER_ROW)
    expect(sheet(wb, 'Inventory').rowCount).toBe(2)
    expect(sheet(wb, 'Audit').rowCount).toBe(1)

    const summary = sheet(wb, 'Summary')
    for (let r = SUMMARY_FIRST_DATA_ROW; r <= SUMMARY_LAST_DATA_ROW; r++) {
      expect(summary.getCell(r, 2).value).toBe(0)
      expect(summary.getCell(r, 3).value).toBe(0)
      if (r <= 7) expect(summary.getCell(r, 4).value).toBe(0)
      else expect(summary.getCell(r, 4).value).toBeNull()
    }
    expect(cellFormula(summary.getCell(SUMMARY_NET_ROW, 2).value)).toBe('SUM(B6:B11)')
    expect(cellFormula(summary.getCell(SUMMARY_NET_ROW, 3).value)).toBe('SUM(C6:C11)')
    expect(cellFormula(summary.getCell(SUMMARY_NET_ROW, 4).value)).toBe('SUM(D6:D11)')
  })

  it('handles loose Sale lines and multi-leg Stock Transfers under shifted Date-first columns', async () => {
    const looseSale = stubTxn({
      id: 'SA-C-4-23052026',
      type: 'SA',
      voided: false,
      seq: 4,
      saleMode: 'cash',
      walkinName: 'Loose Buyer',
      cashIn: 25_000,
      total: 25_000,
      lines: [
        stubLine({
          id: 501,
          productName: 'Toor Dal Loose',
          isLoose: true,
          bagSizeG: null,
          quintalRate: null,
          perKgRate: 10_000,
          qty: 2.5,
          stockDelta: -2_500,
          lineTotal: 25_000
        })
      ]
    })
    const multiLegTransfer = stubTxn({
      id: 'ST-3-23052026',
      type: 'ST',
      voided: false,
      seq: 3,
      remarks: 'blend',
      lines: [
        stubLine({
          id: 601,
          side: 'source',
          productName: 'Dal A',
          qty: 1,
          bagSizeG: 50_000,
          quintalRate: null,
          stockDelta: -50_000,
          lineTotal: 0
        }),
        stubLine({
          id: 602,
          side: 'source',
          productName: 'Dal B',
          qty: 1,
          bagSizeG: 30_000,
          quintalRate: null,
          stockDelta: -30_000,
          lineTotal: 0
        }),
        stubLine({
          id: 603,
          side: 'target',
          productName: 'Dal Blend 25kg',
          qty: 3,
          bagSizeG: 25_000,
          quintalRate: null,
          stockDelta: 75_000,
          lineTotal: 0
        })
      ]
    })

    const wb = await loadWorkbook([looseSale, multiLegTransfer], [], [])
    const sp = sheet(wb, 'Sales & Purchases')
    const spRows = rowsText(sp, SALES_PURCHASES_HEADERS.length).filter((r) => r.some(Boolean))
    const spCol = (h: (typeof SALES_PURCHASES_HEADERS)[number]): number =>
      SALES_PURCHASES_HEADERS.indexOf(h)
    expect(spRows[0][spCol('Date')]).toBe('23-05-2026')
    expect(spRows[0][spCol('Bag size')]).toBe('Loose')
    expect(spRows[0][spCol('Qty')]).toBe('2.50')
    expect(spRows[0][spCol('Rate')]).toBe('100.00')
    expect(spRows[0][spCol('Amount')]).toBe('250.00')

    const st = sheet(wb, 'Stock Transfers')
    const stRows = rowsText(st, STOCK_TRANSFERS_HEADERS.length).filter((r) => r.some(Boolean))
    expect(stRows).toEqual([
      ['23-05-2026', '3', 'Source', 'Dal A', '1.00', '50 kg', '50.00', 'blend'],
      ['23-05-2026', '3', 'Source', 'Dal B', '1.00', '30 kg', '30.00', 'blend'],
      ['23-05-2026', '3', 'Target', 'Dal Blend 25kg', '3.00', '25 kg', '75.00', 'blend']
    ])
  })
})
