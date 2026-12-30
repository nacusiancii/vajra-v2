import { test, expect } from './fixtures'
import {
  goHome,
  openManagement,
  pickCartProduct,
  pickComboboxOption,
  seedCustomer,
  seedProduct
} from './helpers'

/**
 * Inline Add Product during Purchase entry (Cash + Credit):
 * - Scoped to Purchase (Sale cart does not expose Add Product).
 * - Cancelling the dialog preserves all unfinished Purchase state.
 * - Creating a Product mid-Purchase populates its Default Bag Size immediately,
 *   auto-selects it (appending a line when existing lines are filled, or filling
 *   the first empty line), hands focus to Qty, preserves supplier/mode/fields,
 *   and updates Inventory on Finish.
 */
test('add new Product inline during Cash and Credit Purchase without losing cart state', async ({
  page
}) => {
  test.setTimeout(90_000)

  await seedProduct(page, { name: 'Urad Dal', bagSize: '50 kg' })
  await seedCustomer(page, { name: 'Lakshmi Traders', place: 'Guntur' })

  // Sale stays unchanged — no inline Add Product button.
  await page.getByTestId('open-cash-sale').click()
  await expect(page.getByTestId('goods-cart')).toBeVisible()
  await expect(page.getByTestId('cart-add-product')).toHaveCount(0)
  await goHome(page)

  // ── Cash Purchase: existing line filled → cancel preserves state → add appends line ──
  await page.getByTestId('open-cash-purchase').click()
  await expect(page.getByTestId('purchase-page')).toHaveAttribute('data-mode', 'cash')

  await pickComboboxOption(page, 'Lakshmi Traders', page.getByTestId('purchase-customer'))
  await pickCartProduct(page, 'Urad Dal')
  const firstLine = page.getByTestId('cart-line').first()
  await firstLine.getByTestId('cart-qty').fill('2')
  await firstLine.getByTestId('cart-rate').fill('4800')
  await page.getByTestId('purchase-additional').fill('100')
  await page.getByTestId('purchase-upi').fill('1000')
  await page.getByTestId('purchase-remarks').fill('Morning truck')

  // Opening and cancelling Add Product preserves all unfinished Purchase state.
  await page.getByTestId('cart-add-product').click()
  const dialog = page.getByTestId('product-dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).not.toBeVisible()

  await expect(page.getByTestId('purchase-page')).toHaveAttribute('data-mode', 'cash')
  await expect(page.getByTestId('purchase-customer')).toHaveValue('Lakshmi Traders')
  await expect(page.getByTestId('cart-line')).toHaveCount(1)
  await expect(firstLine.getByTestId('cart-product')).toHaveValue('Urad Dal')
  await expect(firstLine.getByTestId('cart-qty')).toHaveValue('2')
  await expect(firstLine.getByTestId('cart-rate')).toHaveValue('4800')
  await expect(page.getByTestId('purchase-additional')).toHaveValue('100')
  await expect(page.getByTestId('purchase-upi')).toHaveValue('1000')
  await expect(page.getByTestId('purchase-remarks')).toHaveValue('Morning truck')

  // Create a new Product mid-Purchase — appends a new line since row 1 is already filled.
  await page.getByTestId('cart-add-product').click()
  await expect(dialog).toBeVisible()
  await page.getByTestId('product-name-input').fill('Moong Dal Special')
  await page.getByTestId('product-group-combobox').fill('Dal')
  await page.getByTestId('product-bag-size-select').click()
  await page.getByRole('option', { name: '25 kg' }).click()
  await page.getByTestId('product-submit').click()
  await expect(dialog).not.toBeVisible()

  await expect(page.getByTestId('cart-line')).toHaveCount(2)
  const secondLine = page.getByTestId('cart-line').nth(1)
  await expect(secondLine.getByTestId('cart-product')).toHaveValue('Moong Dal Special')
  await expect(secondLine.getByTestId('cart-bag')).toContainText('25 kg')
  await expect(secondLine.getByTestId('cart-qty')).toBeFocused()

  // Complete row 2 and verify all earlier Cash Purchase state stayed intact.
  await secondLine.getByTestId('cart-qty').fill('4')
  await secondLine.getByTestId('cart-rate').fill('6000')
  await expect(page.getByTestId('purchase-page')).toHaveAttribute('data-mode', 'cash')
  await expect(page.getByTestId('purchase-customer')).toHaveValue('Lakshmi Traders')
  await expect(firstLine.getByTestId('cart-product')).toHaveValue('Urad Dal')
  await expect(firstLine.getByTestId('cart-qty')).toHaveValue('2')
  await expect(firstLine.getByTestId('cart-rate')).toHaveValue('4800')
  await expect(page.getByTestId('purchase-additional')).toHaveValue('100')
  await expect(page.getByTestId('purchase-upi')).toHaveValue('1000')
  await expect(page.getByTestId('purchase-remarks')).toHaveValue('Morning truck')
  // Urad: 2 × 0.5 × 4800 = 4800; Moong: 4 × 0.25 × 6000 = 6000; Additional = 100 → ₹10,900
  await expect(page.getByTestId('purchase-total')).toContainText('10,900')

  await page.getByTestId('purchase-finish').click()
  await expect(page.getByTestId('home-page')).toBeVisible()

  await openManagement(page, 'Inventory')
  await expect(page.getByTestId('inventory-page')).toBeVisible()
  await expect(
    page.getByTestId('inventory-row').filter({ hasText: 'Moong Dal Special' })
  ).toContainText('4')
  await expect(page.getByTestId('inventory-row').filter({ hasText: 'Urad Dal' })).toContainText('2')
  await goHome(page)

  // ── Credit Purchase: blank initial row + walk-in supplier → fills existing empty line ──
  await page.getByTestId('open-credit-purchase').click()
  await expect(page.getByTestId('purchase-page')).toHaveAttribute('data-mode', 'credit')
  await page.getByTestId('purchase-counterparty-mode').click()
  await page.getByRole('option', { name: 'Walk in' }).click()
  await page.getByTestId('purchase-walkin-name').fill('Guntur Mandi')
  await page.getByTestId('purchase-walkin-place').fill('Guntur')

  // Type an unknown product name in the blank row so "No product matches." opens,
  // then click Add Product directly (must remain unobstructed by the popover).
  const creditLine = page.getByTestId('cart-line').first()
  await creditLine.getByTestId('cart-product').fill('Chana Dal Bold')
  await expect(page.getByText('No product matches.')).toBeVisible()

  await page.getByTestId('cart-add-product').click()
  await expect(dialog).toBeVisible()
  await page.getByTestId('product-name-input').fill('Chana Dal Bold')
  await page.getByTestId('product-group-combobox').fill('Dal')
  await page.getByTestId('product-bag-size-select').click()
  await page.getByRole('option', { name: '30 kg' }).click()
  await page.getByTestId('product-submit').click()
  await expect(dialog).not.toBeVisible()

  // Assigned into the existing blank line (no extra row appended).
  await expect(page.getByTestId('cart-line')).toHaveCount(1)
  await expect(creditLine.getByTestId('cart-product')).toHaveValue('Chana Dal Bold')
  await expect(creditLine.getByTestId('cart-bag')).toContainText('30 kg')
  await expect(creditLine.getByTestId('cart-qty')).toBeFocused()
  await expect(page.getByTestId('purchase-page')).toHaveAttribute('data-mode', 'credit')
  await expect(page.getByTestId('purchase-walkin-name')).toHaveValue('Guntur Mandi')
  await expect(page.getByTestId('purchase-walkin-place')).toHaveValue('Guntur')

  await creditLine.getByTestId('cart-qty').fill('5')
  await creditLine.getByTestId('cart-rate').fill('5000')
  // 5 × 0.30 × 5000 = ₹7,500
  await expect(page.getByTestId('purchase-total')).toContainText('7,500')

  await page.getByTestId('purchase-finish').click()
  await expect(page.getByTestId('home-page')).toBeVisible()

  await openManagement(page, 'Inventory')
  await expect(
    page.getByTestId('inventory-row').filter({ hasText: 'Chana Dal Bold' })
  ).toContainText('5')
})
