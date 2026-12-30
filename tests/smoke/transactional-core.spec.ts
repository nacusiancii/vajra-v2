import { test, expect } from './fixtures'
import { goHome, openManagement, pickCartProduct, pickComboboxOption, seedProduct } from './helpers'

/**
 * One narrative that exercises the whole transactional core end-to-end:
 * catalog a Bulk product, buy stock, sell some, watch the Inventory projection move,
 * then Rollover and confirm the closing stock becomes the next day's Opening Stock.
 *
 * Transaction screens are routes in the single window; finishing one returns to
 * Home so the cashier can start the next action. Ledger checks open Transactions.
 */

test('catalog → purchase → sale → inventory → rollover', async ({ page }) => {
  // A long end-to-end narrative; needs more than the default 30s budget.
  test.setTimeout(90_000)

  await seedProduct(page, { name: 'Toor Dal' })

  // ── Purchase 10 bags @ ₹6000/quintal on credit (stock-in, no drawer impact) ──
  await page.getByTestId('open-credit-purchase').click()
  // Mode is pre-chosen from Home; cart opens with the workspace ready.
  await expect(page.getByTestId('purchase-page')).toHaveAttribute('data-mode', 'credit')
  await expect(page.getByTestId('purchase-mode')).toBeVisible()
  // Supplier CustomerSelect focuses on mount without popping open an unfiltered list.
  await expect(page.getByTestId('purchase-customer')).toBeFocused()
  await expect(page.locator('[data-slot="popover-content"]')).toHaveCount(0)
  // Cart opens with one blank goods row — product combobox stays closed until typed.
  const purchaseProduct = page.getByTestId('cart-product')
  await purchaseProduct.click()
  await expect(page.locator('[data-slot="popover-content"]')).toHaveCount(0)
  await purchaseProduct.fill('Toor')
  await expect(page.locator('[data-slot="popover-content"]')).toHaveCount(1)
  await purchaseProduct.fill('')
  await expect(page.locator('[data-slot="popover-content"]')).toHaveCount(0)
  await pickCartProduct(page, 'Toor Dal')
  // After product pick, qty should be focused so the cashier can type immediately.
  await expect(page.getByTestId('cart-qty')).toBeFocused()
  await page.getByTestId('cart-rate').fill('6000')
  await page.getByTestId('cart-qty').fill('10')
  // Finishing returns Home for the next counter action.
  await page.getByTestId('purchase-finish').click()
  await expect(page.getByTestId('home-page')).toBeVisible()

  // Inventory now shows 10 bags.
  await openManagement(page, 'Inventory')
  await expect(page.getByTestId('inventory-row')).toContainText('Toor Dal')
  await expect(page.getByTestId('inventory-row')).toContainText('10')
  await goHome(page)

  // ── Sale: 2 bags cash to a walk-in (100kg = 1 quintal = ₹6000) ──
  await page.getByTestId('open-cash-sale').click()
  // Mode is pre-chosen from Home; cart opens with the workspace ready.
  await expect(page.getByTestId('sale-page')).toHaveAttribute('data-mode', 'cash')
  await expect(page.getByTestId('sale-mode')).toBeVisible()
  // Cash Sale defaults to Walk-in (name/place optional).
  await expect(page.getByTestId('sale-counterparty-mode')).toContainText('Walk in')
  await page.getByTestId('sale-walkin-name').fill('Counter Customer')
  await page.getByTestId('sale-walkin-place').fill('Guntur')
  // Cart opens with one blank goods row — no Add Line needed to start.
  await pickCartProduct(page, 'Toor Dal')
  // Same product → qty handoff on Sale.
  await expect(page.getByTestId('cart-qty')).toBeFocused()
  await page.getByTestId('cart-rate').fill('6000')
  await page.getByTestId('cart-qty').fill('2')
  await expect(page.getByTestId('sale-total')).toContainText('6,000')
  // No UPI entered → cash auto-derives to the full ₹6,000.
  await expect(page.getByTestId('sale-cash')).toHaveValue('6000')
  await page.getByTestId('sale-finish').click()

  // Slip preview shows the date-free printed serial (ADR-0009 v3).
  await expect(page.getByTestId('slip-preview')).toBeVisible()
  await expect(page.getByTestId('sale-number')).toHaveText('S-1')
  await page.getByTestId('slip-done').click()

  // Done returns Home; open ledger to confirm both transactions and drawer.
  await expect(page.getByTestId('home-page')).toBeVisible()
  await openManagement(page, 'Transactions')
  await expect(page.getByTestId('transactions-page')).toBeVisible()
  const rows = page.getByTestId('txn-row')
  await expect(rows).toHaveCount(2)
  await expect(rows.filter({ hasText: 'Credit Purchase' }).getByRole('cell')).toHaveText([
    'Credit Purchase',
    'CP-1',
    '—',
    '—',
    '—',
    '—',
    '₹30,000.00',
    ''
  ])
  const totals = page.getByTestId('drawer-summary')
  await page.getByRole('combobox', { name: 'Filter by type' }).click()
  await page.getByRole('option', { name: 'Credit Purchase' }).click()
  await expect(rows).toHaveCount(1)
  await expect(totals).toContainText('₹30,000.00')
  await expect(totals).not.toContainText('₹6,000.00')
  await page.getByRole('searchbox', { name: 'Filter by party' }).fill('counter')
  await expect(page.getByText('No entries match these filters.')).toBeVisible()
  await expect(totals.getByText('₹0.00', { exact: true })).toHaveCount(4)
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(rows).toHaveCount(2)
  await expect(totals).toContainText('₹6,000.00')
  await expect(totals).toContainText('₹30,000.00')
  await goHome(page)

  // Inventory projection: 10 − 2 = 8.
  await openManagement(page, 'Inventory')
  await expect(page.getByTestId('inventory-row')).toContainText('8')
  const product = page.getByRole('button', { name: /Toor Dal/ })
  const transactions = page.getByRole('table', { name: 'Transactions for Toor Dal' })
  await expect(product).toHaveAttribute('aria-expanded', 'false')
  await page.getByTestId('inventory-row').click()
  await expect(transactions.getByRole('row', { name: /Purchase/ })).toContainText('+10')
  const sale = transactions.getByRole('row', { name: /Sale/ })
  await expect(sale).toContainText('Counter Customer')
  await expect(sale).toContainText('−2')
  await product.press('Enter')
  await expect(transactions).toBeHidden()
  await goHome(page)

  // Even an unused Product cannot be flushed once the day has transactions.
  await seedProduct(page, { name: 'Rice', group: 'Grain' })
  await openManagement(page, 'Product Master')
  const flush = page.getByRole('button', { name: 'Flush' })
  await expect(flush).toBeDisabled()
  await goHome(page)

  // ── Rollover: export required, then closing 8 becomes next Opening Stock ──
  await openManagement(page, 'Rollover')
  await expect(page.getByTestId('rollover-stock-row')).toHaveCount(1)
  await expect(page.getByTestId('rollover-stock-row')).toContainText('Toor Dal')
  await expect(page.getByTestId('rollover-export-gate-info')).toBeVisible()
  await expect(page.getByTestId('rollover-approve-open')).toBeDisabled()
  // Export records the ledger watermark (download path may be discarded in CI).
  await page.getByTestId('eod-export').click()
  await expect(page.getByTestId('rollover-approve-open')).toBeEnabled({ timeout: 15_000 })
  await expect(page.getByTestId('rollover-export-gate-info')).not.toBeVisible()
  await page.getByTestId('rollover-approve-open').click()
  await page.getByTestId('rollover-approve-confirm').click()
  await expect(page.getByTestId('home-page')).toBeVisible()

  // Rollover leaves a zero Opening Stock row for Rice. Only Toor Dal carries stock.
  await openManagement(page, 'Product Master')
  const dal = page.getByTestId('product-row').filter({ hasText: 'Toor Dal' })
  await dal.getByTestId('delete-product-btn').click()
  await expect(page.getByTestId('delete-product-error')).toContainText('Opening Stock')
  await flush.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Products kept with non-zero Opening Stock · 1')
  await dialog.getByRole('button', { name: 'Delete 1' }).click()
  await expect(page.getByTestId('product-row')).toHaveCount(1)
  await expect(dal).toBeVisible()
  await expect(page.getByTestId('delete-product-error')).toBeHidden()
  await goHome(page)

  // New day: ledger empty, Opening Stock = 8.
  await openManagement(page, 'Inventory')
  await expect(page.getByTestId('inventory-row')).toContainText('8')
  await product.click()
  await expect(page.getByText('No transactions yet for Toor Dal.')).toBeVisible()
  await goHome(page)
  await openManagement(page, 'Transactions')
  await expect(page.getByText('No entries yet today.')).toBeVisible()
})

test('Inventory shows both sides of a corrected Stock Transfer in each product’s bags', async ({
  page
}) => {
  await seedProduct(page, { name: 'Regular' })
  await seedProduct(page, { name: 'Premium', bagSize: '25 kg' })
  await page.getByRole('link', { name: 'Stock Transfer' }).click()
  const source = page.getByTestId('transfer-source')
  const target = page.getByTestId('transfer-target')
  const sourceProduct = source.getByTestId('transfer-product')
  await sourceProduct.click()
  await expect(page.locator('[data-slot="popover-content"]')).toHaveCount(0)
  await pickComboboxOption(page, 'Regular', sourceProduct)
  await source.getByTestId('transfer-qty').fill('3')
  await pickComboboxOption(page, 'Premium', target.getByTestId('transfer-product'))
  await expect(target.getByTestId('transfer-qty')).toHaveValue('6')
  await page.getByTestId('transfer-finish').click()

  await page.getByRole('button', { name: 'Edit Stock Transfer #ST-1' }).click()
  await expect(target.getByTestId('transfer-qty')).toHaveValue('6')
  await target.getByTestId('transfer-qty').fill('5')
  await page.getByTestId('transfer-finish').click()

  await openManagement(page, 'Inventory')
  await page.getByRole('button', { name: /Regular/ }).click()
  await page.getByRole('button', { name: /Premium/ }).click()
  const outgoing = page.getByRole('table', { name: 'Transactions for Regular' })
  const incoming = page.getByRole('table', { name: 'Transactions for Premium' })
  await expect(incoming).toContainText('+5')
  await expect(outgoing.getByRole('row', { name: /Stock Transfer/ })).toHaveCount(1)
  await expect(outgoing).toContainText('To Premium')
  await expect(outgoing).toContainText('−3')
  await expect(incoming.getByRole('row', { name: /Stock Transfer/ })).toHaveCount(1)
  await expect(incoming).toContainText('From Regular')
})
