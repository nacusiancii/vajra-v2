import { describe, expect, it } from 'vitest'
import { hasInventoryActivity } from '@domain/inventory'
import {
  projectInventory,
  type InventoryRow,
  type ProjectionMovement,
  type ProjectionProduct
} from '@domain/transaction'

function makeRow(overrides: Partial<InventoryRow> = {}): InventoryRow {
  return {
    productId: 1,
    productName: 'Toor Dal',
    productGroupName: 'Dal',
    defaultBagSizeG: 50_000,
    opening: 0,
    purchased: 0,
    sold: 0,
    transferIn: 0,
    transferOut: 0,
    closing: 0,
    negative: false,
    ...overrides
  }
}

describe('hasInventoryActivity', () => {
  it('hides a product with zero opening stock and no movements', () => {
    expect(hasInventoryActivity(makeRow())).toBe(false)
  })

  it('shows a product with opening stock and no transactions', () => {
    expect(hasInventoryActivity(makeRow({ opening: 100_000, closing: 100_000 }))).toBe(true)
    expect(
      hasInventoryActivity(makeRow({ opening: -50_000, closing: -50_000, negative: true }))
    ).toBe(true)
  })

  it('shows a product purchased and completely sold today (zero closing)', () => {
    expect(hasInventoryActivity(makeRow({ purchased: 100_000, sold: 100_000, closing: 0 }))).toBe(
      true
    )
  })

  it('shows a product with net-zero stock transfers', () => {
    expect(
      hasInventoryActivity(makeRow({ transferIn: 50_000, transferOut: 50_000, closing: 0 }))
    ).toBe(true)
  })

  it('shows a product with negative closing stock', () => {
    expect(hasInventoryActivity(makeRow({ sold: 50_000, closing: -50_000, negative: true }))).toBe(
      true
    )
  })

  it('applies the visibility rule to projected inventory rows', () => {
    const products: ProjectionProduct[] = [
      { id: 1, name: 'Opening Only', productGroupName: 'Dal', defaultBagSizeG: 50_000 },
      { id: 2, name: 'Bought And Sold', productGroupName: 'Dal', defaultBagSizeG: 50_000 },
      { id: 3, name: 'Net Zero Transfer', productGroupName: 'Dal', defaultBagSizeG: 50_000 },
      { id: 4, name: 'Shortfall', productGroupName: 'Dal', defaultBagSizeG: 50_000 },
      { id: 5, name: 'No Live Movements', productGroupName: 'Dal', defaultBagSizeG: 50_000 }
    ]
    const opening = new Map<number, number>([[1, 50_000]])
    const liveMovements: ProjectionMovement[] = [
      { productId: 2, type: 'PU', stockDelta: 100_000 },
      { productId: 2, type: 'SA', stockDelta: -100_000 },
      { productId: 3, type: 'ST', stockDelta: 50_000 },
      { productId: 3, type: 'ST', stockDelta: -50_000 },
      { productId: 4, type: 'SA', stockDelta: -25_000 }
    ]

    const projected = projectInventory(products, opening, liveMovements)
    const visible = projected.filter(hasInventoryActivity).map((r) => r.productName)
    expect(visible).toEqual(['Bought And Sold', 'Net Zero Transfer', 'Opening Only', 'Shortfall'])
  })
})
