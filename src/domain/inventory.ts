import type { InventoryRow } from './transaction'

/**
 * Whether a Product has any Opening Stock, Closing Stock, or live stock movement
 * on the current Business Day.
 *
 * Shared by the Rollover stock table and the End of Day Report's Inventory sheet
 * so both hide inactive zero-stock Products identically.
 */
export function hasInventoryActivity(row: InventoryRow): boolean {
  return (
    row.opening !== 0 ||
    row.purchased !== 0 ||
    row.sold !== 0 ||
    row.transferIn !== 0 ||
    row.transferOut !== 0 ||
    row.closing !== 0
  )
}
