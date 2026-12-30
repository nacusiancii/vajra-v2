import { describe, it, expect } from 'vitest'
import {
  dateToDDMMYYYY,
  displayTxnSerial,
  formatTxnId,
  isV1TxnId,
  lineStockDelta,
  printedTxnSerial,
  projectInventory,
  summariseDrawer,
  type ProjectionMovement,
  type ProjectionProduct,
  type Txn
} from '@domain/transaction'

describe('formatTxnId (ADR-0009)', () => {
  it('builds v3 PREFIX-SEQ[.REV]-DDMMYYYY by default for every transaction type and mode', () => {
    const startDate = '2026-12-26'
    expect(formatTxnId({ type: 'SA', mode: 'cash', seq: 9, startDate })).toBe('S-9-26122026')
    expect(formatTxnId({ type: 'SA', mode: 'cash', seq: 9, rev: 1, startDate })).toBe(
      'S-9.1-26122026'
    )
    expect(formatTxnId({ type: 'SA', mode: 'cash', seq: 9, rev: 2, startDate })).toBe(
      'S-9.2-26122026'
    )
    expect(formatTxnId({ type: 'SA', mode: 'credit', seq: 4, startDate })).toBe('CS-4-26122026')
    expect(formatTxnId({ type: 'SA', mode: 'credit', seq: 4, rev: 2, startDate })).toBe(
      'CS-4.2-26122026'
    )
    expect(formatTxnId({ type: 'PU', mode: 'cash', seq: 1, startDate })).toBe('P-1-26122026')
    expect(formatTxnId({ type: 'PU', mode: 'credit', seq: 2, startDate })).toBe('CP-2-26122026')
    expect(formatTxnId({ type: 'RE', seq: 4, startDate })).toBe('R-4-26122026')
    expect(formatTxnId({ type: 'PA', seq: 1, startDate })).toBe('PMT-1-26122026')
    expect(formatTxnId({ type: 'IN', seq: 1, startDate })).toBe('I-1-26122026')
    expect(formatTxnId({ type: 'EX', seq: 1, startDate })).toBe('E-1-26122026')
    expect(formatTxnId({ type: 'ST', seq: 1, startDate })).toBe('ST-1-26122026')
    expect(formatTxnId({ type: 'ST', seq: 1, rev: 1, startDate })).toBe('ST-1.1-26122026')
  })

  it('preserves v2 PREFIXSEQ[.REV]-DDMMYYYY when scheme is v2', () => {
    const startDate = '2026-12-26'
    expect(formatTxnId({ type: 'SA', mode: 'cash', seq: 1, startDate, scheme: 'v2' })).toBe(
      'S1-26122026'
    )
    expect(formatTxnId({ type: 'SA', mode: 'cash', seq: 1, rev: 1, startDate, scheme: 'v2' })).toBe(
      'S1.1-26122026'
    )
    expect(formatTxnId({ type: 'SA', mode: 'credit', seq: 3, startDate, scheme: 'v2' })).toBe(
      'CS3-26122026'
    )
    expect(
      formatTxnId({ type: 'SA', mode: 'credit', seq: 3, rev: 1, startDate, scheme: 'v2' })
    ).toBe('CS3.1-26122026')
    expect(formatTxnId({ type: 'PU', mode: 'cash', seq: 1, startDate, scheme: 'v2' })).toBe(
      'P1-26122026'
    )
    expect(formatTxnId({ type: 'PU', mode: 'credit', seq: 2, startDate, scheme: 'v2' })).toBe(
      'CP2-26122026'
    )
    expect(formatTxnId({ type: 'RE', seq: 4, startDate, scheme: 'v2' })).toBe('R4-26122026')
    expect(formatTxnId({ type: 'PA', seq: 1, startDate, scheme: 'v2' })).toBe('PMT1-26122026')
    expect(formatTxnId({ type: 'IN', seq: 1, startDate, scheme: 'v2' })).toBe('I1-26122026')
    expect(formatTxnId({ type: 'EX', seq: 1, startDate, scheme: 'v2' })).toBe('E1-26122026')
    expect(formatTxnId({ type: 'ST', seq: 1, startDate, scheme: 'v2' })).toBe('ST1-26122026')
  })

  it('preserves legacy v1 TT[-MODE]-SEQ[.REV]-DDMMYYYY when scheme is v1', () => {
    expect(
      formatTxnId({ type: 'SA', mode: 'cash', seq: 20, startDate: '2026-07-18', scheme: 'v1' })
    ).toBe('SA-C-20-18072026')
    expect(
      formatTxnId({
        type: 'SA',
        mode: 'cash',
        seq: 20,
        rev: 1,
        startDate: '2026-07-18',
        scheme: 'v1'
      })
    ).toBe('SA-C-20.1-18072026')
    expect(
      formatTxnId({ type: 'SA', mode: 'credit', seq: 3, startDate: '2026-07-18', scheme: 'v1' })
    ).toBe('SA-R-3-18072026')
    expect(
      formatTxnId({ type: 'PU', mode: 'cash', seq: 1, startDate: '2026-07-18', scheme: 'v1' })
    ).toBe('PU-C-1-18072026')
    expect(
      formatTxnId({ type: 'PU', mode: 'credit', seq: 2, startDate: '2026-07-18', scheme: 'v1' })
    ).toBe('PU-R-2-18072026')
    expect(formatTxnId({ type: 'RE', seq: 4, startDate: '2026-07-18', scheme: 'v1' })).toBe(
      'RE-4-18072026'
    )
    expect(formatTxnId({ type: 'PA', seq: 1, startDate: '2026-07-18', scheme: 'v1' })).toBe(
      'PA-1-18072026'
    )
    expect(formatTxnId({ type: 'EX', seq: 1, startDate: '2026-07-18', scheme: 'v1' })).toBe(
      'EX-1-18072026'
    )
    expect(formatTxnId({ type: 'IN', seq: 1, startDate: '2026-07-18', scheme: 'v1' })).toBe(
      'IN-1-18072026'
    )
    expect(formatTxnId({ type: 'ST', seq: 1, startDate: '2026-01-09', scheme: 'v1' })).toBe(
      'ST-1-09012026'
    )
  })

  it('dateToDDMMYYYY reorders the parts', () => {
    expect(dateToDDMMYYYY('2026-05-31')).toBe('31052026')
  })

  it('isV1TxnId only matches unambiguous legacy v1 prefixes and excludes ST-', () => {
    expect(isV1TxnId('SA-C-1-18072026')).toBe(true)
    expect(isV1TxnId('PU-R-2-18072026')).toBe(true)
    expect(isV1TxnId('RE-4-18072026')).toBe(true)
    expect(isV1TxnId('PA-1-18072026')).toBe(true)
    expect(isV1TxnId('EX-1-18072026')).toBe(true)
    expect(isV1TxnId('IN-1-18072026')).toBe(true)
    // ST-1-DDMMYYYY is shared by v1 and v3 — never misclassify it as unambiguously v1.
    expect(isV1TxnId('ST-1-26122026')).toBe(false)
    expect(isV1TxnId('S-1-26122026')).toBe(false)
    expect(isV1TxnId('CS-1-26122026')).toBe(false)
    expect(isV1TxnId('S1-26122026')).toBe(false)
  })

  it('displayTxnSerial formats v3 hyphenated serials by default and derives cleanly from canonical ids', () => {
    expect(
      displayTxnSerial({ id: 'S-9-26122026', type: 'SA', seq: 9, rev: 0, saleMode: 'cash' })
    ).toBe('S-9')
    expect(
      displayTxnSerial({ id: 'S-9.1-26122026', type: 'SA', seq: 9, rev: 1, saleMode: 'cash' })
    ).toBe('S-9.1')
    expect(
      displayTxnSerial({ id: 'CS-4.2-26122026', type: 'SA', seq: 4, rev: 2, saleMode: 'credit' })
    ).toBe('CS-4.2')
    expect(displayTxnSerial({ type: 'PU', seq: 1, rev: 0, saleMode: 'cash' })).toBe('P-1')
    expect(displayTxnSerial({ type: 'PU', seq: 2, rev: 0, saleMode: 'credit' })).toBe('CP-2')
    expect(displayTxnSerial({ type: 'RE', seq: 4, rev: 0, saleMode: null })).toBe('R-4')
    expect(displayTxnSerial({ type: 'PA', seq: 1, rev: 0, saleMode: null })).toBe('PMT-1')
    expect(displayTxnSerial({ type: 'IN', seq: 1, rev: 0, saleMode: null })).toBe('I-1')
    expect(displayTxnSerial({ type: 'EX', seq: 1, rev: 0, saleMode: null })).toBe('E-1')
    expect(
      displayTxnSerial({ id: 'ST-1-26122026', type: 'ST', seq: 1, rev: 0, saleMode: null })
    ).toBe('ST-1')
  })

  it('displayTxnSerial preserves v2 serials from canonical ids or explicit v2 scheme', () => {
    expect(
      displayTxnSerial({ id: 'S1-26122026', type: 'SA', seq: 1, rev: 0, saleMode: 'cash' })
    ).toBe('S1')
    expect(
      displayTxnSerial({ id: 'S1.1-26122026', type: 'SA', seq: 1, rev: 1, saleMode: 'cash' })
    ).toBe('S1.1')
    expect(
      displayTxnSerial({ id: 'CS3-26122026', type: 'SA', seq: 3, rev: 0, saleMode: 'credit' })
    ).toBe('CS3')
    expect(
      displayTxnSerial({ id: 'ST1-26122026', type: 'ST', seq: 1, rev: 0, saleMode: null })
    ).toBe('ST1')
    expect(displayTxnSerial({ type: 'PU', seq: 1, rev: 0, saleMode: 'cash' }, 'v2')).toBe('P1')
    expect(displayTxnSerial({ type: 'PA', seq: 1, rev: 0, saleMode: null, scheme: 'v2' })).toBe(
      'PMT1'
    )
  })

  it('displayTxnSerial disambiguates ST-1 between v3 and legacy v1 via explicit serialScheme', () => {
    const st = { id: 'ST-1-26122026', type: 'ST' as const, seq: 1, rev: 0, saleMode: null }
    expect(displayTxnSerial(st)).toBe('ST-1')
    expect(displayTxnSerial(st, 'v3')).toBe('ST-1')
    expect(displayTxnSerial({ ...st, serialScheme: 'v3' })).toBe('ST-1')
    expect(displayTxnSerial(st, 'v1')).toBe('1')
    expect(displayTxnSerial({ ...st, serialScheme: 'v1' })).toBe('1')
    expect(
      displayTxnSerial({ id: 'ST-1.1-18072026', type: 'ST', seq: 1, rev: 1, saleMode: null }, 'v1')
    ).toBe('1.1')
    expect(
      displayTxnSerial({ id: 'ST-1.1-26122026', type: 'ST', seq: 1, rev: 1, saleMode: null }, 'v3')
    ).toBe('ST-1.1')
  })

  it('displayTxnSerial preserves v1 format when detected from unambiguous legacy id or explicit scheme', () => {
    expect(
      displayTxnSerial({ id: 'SA-C-20-18072026', type: 'SA', seq: 20, rev: 0, saleMode: 'cash' })
    ).toBe('C-20')
    expect(
      displayTxnSerial({ id: 'SA-C-20.1-18072026', type: 'SA', seq: 20, rev: 1, saleMode: 'cash' })
    ).toBe('C-20.1')
    expect(
      displayTxnSerial({ id: 'SA-R-3-18072026', type: 'SA', seq: 3, rev: 0, saleMode: 'credit' })
    ).toBe('R-3')
    expect(
      displayTxnSerial({ id: 'RE-4-18072026', type: 'RE', seq: 4, rev: 0, saleMode: null })
    ).toBe('4')
    expect(displayTxnSerial({ type: 'RE', seq: 4, rev: 2, saleMode: null, scheme: 'v1' })).toBe(
      '4.2'
    )
  })

  it('printedTxnSerial strips trailing -DDMMYYYY for v3, v2, and v1 ids', () => {
    expect(printedTxnSerial('S-9-26122026')).toBe('S-9')
    expect(printedTxnSerial('S-9.1-26122026')).toBe('S-9.1')
    expect(printedTxnSerial({ id: 'CS-4.2-26122026' })).toBe('CS-4.2')
    expect(printedTxnSerial('PMT-1-26122026')).toBe('PMT-1')
    expect(printedTxnSerial('ST-1-26122026')).toBe('ST-1')
    expect(printedTxnSerial('S1-26122026')).toBe('S1')
    expect(printedTxnSerial('S1.1-26122026')).toBe('S1.1')
    expect(printedTxnSerial({ id: 'CS3-26122026' })).toBe('CS3')
    expect(printedTxnSerial({ id: 'CS3.1-26122026' })).toBe('CS3.1')
    expect(printedTxnSerial('PMT1-26122026')).toBe('PMT1')
    expect(printedTxnSerial('SA-C-1-26122026')).toBe('SA-C-1')
    expect(printedTxnSerial({ id: 'SA-R-3.1-26122026' })).toBe('SA-R-3.1')
    expect(printedTxnSerial('CS-4')).toBe('CS-4')
  })
})

describe('lineStockDelta (grams)', () => {
  it('bag default bag is mass of bags', () => {
    // 2 × 50kg = 100_000 g
    expect(
      lineStockDelta({
        isLoose: false,
        qty: 2,
        bagSizeG: 50_000,
        direction: 1
      })
    ).toBe(100_000)
  })

  it('bag non-default bag moves mass of that bag type', () => {
    expect(
      lineStockDelta({
        isLoose: false,
        qty: 1,
        bagSizeG: 25_000,
        direction: -1
      })
    ).toBe(-25_000)
  })

  it('30kg bag × 5 is exact grams', () => {
    expect(
      lineStockDelta({
        isLoose: false,
        qty: 5,
        bagSizeG: 30_000,
        direction: -1
      })
    ).toBe(-150_000)
  })

  it('loose qty kg becomes grams', () => {
    expect(
      lineStockDelta({
        isLoose: true,
        qty: 2.5,
        bagSizeG: null,
        direction: -1
      })
    ).toBe(-2_500)
    expect(
      lineStockDelta({
        isLoose: true,
        qty: 12,
        bagSizeG: null,
        direction: 1
      })
    ).toBe(12_000)
  })

  it('missing bag sizes falls back to raw qty (edge / incomplete line)', () => {
    expect(
      lineStockDelta({
        isLoose: false,
        qty: 3,
        bagSizeG: null,
        direction: -1
      })
    ).toBe(-3)
  })
})

describe('projectInventory', () => {
  const products: ProjectionProduct[] = [
    { id: 1, name: 'Toor Dal', productGroupName: 'Dal', defaultBagSizeG: 50_000 },
    { id: 2, name: 'Moong', productGroupName: 'Dal', defaultBagSizeG: 50_000 }
  ]

  it('opening + purchased - sold + transfers = closing (grams)', () => {
    // 10 bags of 50kg = 500_000 g opening
    const opening = new Map<number, number>([
      [1, 500_000],
      [2, 100_000]
    ])
    const movements: ProjectionMovement[] = [
      { productId: 1, type: 'PU', stockDelta: 250_000 }, // +5 bags
      { productId: 1, type: 'SA', stockDelta: -100_000 }, // -2 bags
      { productId: 1, type: 'ST', stockDelta: -50_000 }, // -1 bag
      { productId: 2, type: 'SA', stockDelta: -2_500 } // loose 2.5 kg
    ]
    const rows = projectInventory(products, opening, movements)
    const dal = rows.find((r) => r.productId === 1)!
    expect(dal.opening).toBe(500_000)
    expect(dal.purchased).toBe(250_000)
    expect(dal.sold).toBe(100_000)
    expect(dal.transferOut).toBe(50_000)
    expect(dal.closing).toBe(600_000) // 500+250-100-50
    const moong = rows.find((r) => r.productId === 2)!
    expect(moong.closing).toBe(97_500)
  })
})

describe('summariseDrawer (paise)', () => {
  function stub(partial: Partial<Txn> & Pick<Txn, 'type' | 'voided'>): Txn {
    return {
      id: 'x',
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
      createdAt: '',
      lines: [],
      ...partial
    }
  }

  it('sums drawer columns, credit faces, and live credit voucher count in paise', () => {
    const s = summariseDrawer([
      stub({ type: 'SA', saleMode: 'cash', voided: false, cashIn: 50_000, creditAmount: 0 }),
      stub({ type: 'SA', saleMode: 'credit', voided: false, cashIn: 0, creditAmount: 120_000 }),
      stub({ type: 'SA', saleMode: 'credit', voided: false, cashIn: 0, creditAmount: 30_000 }),
      stub({
        type: 'PU',
        saleMode: 'credit',
        voided: false,
        cashOut: 10_000,
        creditAmount: 80_000
      }),
      stub({ type: 'RE', voided: false, cashIn: 5_000 }),
      stub({ type: 'SA', saleMode: 'credit', voided: true, cashIn: 0, creditAmount: 999_999 }),
      stub({ type: 'SA', saleMode: 'cash', voided: true, cashIn: 999_999, creditAmount: 0 })
    ])
    expect(s.cashIn).toBe(55_000)
    expect(s.cashOut).toBe(10_000)
    expect(s.cashNet).toBe(45_000)
    expect(s.creditSales).toBe(150_000)
    expect(s.creditVoucherCount).toBe(2)
    expect(s.creditPurchases).toBe(80_000)
  })
})
