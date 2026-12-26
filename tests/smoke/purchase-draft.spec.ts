import { test, expect } from './fixtures'
import { dismissAutoPicker, goHome, openManagement, seedProduct } from './helpers'

/**
 * High-value Purchase Draft path: park unfinished Purchase, other work, resume, finish.
 * Inventory must not increase while drafted; Finish commits a normal Purchase and drops the Draft.
 */

test('park Purchase Draft → other work → resume → finish; inventory waits for Finish', async ({
  page
}) => {
  test.setTimeout(90_000)

  await seedProduct(page, { name: 'Urad Dal' })

  // Inventory starts at 0 for this product (catalog products show with Opening Stock).
  await openManagement(page, 'Inventory')
  await expect(page.getByTestId('inventory-page')).toBeVisible()
  const uradRow = page.getByTestId('inventory-row').filter({ hasText: 'Urad Dal' })
  await expect(uradRow).toBeVisible()
  await expect(uradRow).toContainText('0')
  await goHome(page)

  // Start a Cash Purchase for a walk-in supplier, park mid-entry.
  await page.getByTestId('open-cash-purchase').click()
  await dismissAutoPicker(page)
  await expect(page.getByTestId('purchase-save-draft')).toBeVisible()
  await page.getByTestId('purchase-counterparty-mode').click()
  await page.getByRole('option', { name: 'Walk in' }).click()
  await page.getByTestId('purchase-walkin-name').fill('Parked Supplier')
  await page.getByTestId('purchase-walkin-place').fill('Ongole')
  // Cart opens with one blank goods row — no Add Line needed to start.
  await page.getByTestId('cart-product').click()
  await page.getByRole('option', { name: 'Urad Dal' }).click()
  await page.getByTestId('cart-rate').fill('4800')
  await page.getByTestId('cart-qty').fill('2')
  await expect(page.getByTestId('purchase-total')).toContainText('4,800')

  // Save parks the cart and returns Home.
  await page.getByTestId('purchase-save-draft').click()
  await expect(page.getByTestId('home-page')).toBeVisible()
  await expect(page.getByTestId('home-drafts')).toBeVisible()
  await expect(page.getByTestId('home-drafts')).toContainText('Parked Supplier')
  await expect(page.getByTestId('home-drafts')).toContainText('Purchase')
  await expect(page.getByTestId('recent-transactions')).not.toContainText('Parked Supplier')

  // Inventory still 0 while drafted (no stock increase until Finish).
  await openManagement(page, 'Inventory')
  await expect(page.getByTestId('inventory-row').filter({ hasText: 'Urad Dal' })).toContainText('0')
  await goHome(page)

  // There are no finished transactions, but flushing must leave this Draft usable.
  await openManagement(page, 'Product Master')
  await page.getByRole('button', { name: 'Flush' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Entries kept for saved Drafts · 1')
  await dialog.getByRole('button', { name: 'Done' }).click()
  await goHome(page)

  // Resume from Home — cart restores parked state.
  const resume = page.locator('[data-testid^="draft-resume-"]').first()
  await resume.click()
  await expect(page.getByTestId('purchase-page')).toBeVisible()
  await expect(page.getByTestId('purchase-walkin-name')).toHaveValue('Parked Supplier')
  await expect(page.getByTestId('purchase-walkin-place')).toHaveValue('Ongole')
  await expect(page.getByTestId('purchase-total')).toContainText('4,800')

  // Finish → normal Purchase; Draft gone; Inventory gains 2 bags.
  await page.getByTestId('purchase-finish').click()
  await expect(page.getByTestId('home-page')).toBeVisible()
  await expect(page.getByTestId('recent-transactions')).toContainText('Parked Supplier')
  await expect(page.getByTestId('home-drafts')).toHaveCount(0)

  await openManagement(page, 'Inventory')
  await expect(page.getByTestId('inventory-row').filter({ hasText: 'Urad Dal' })).toContainText('2')
})

test('Save Purchase Draft blocked without counterparty', async ({ page }) => {
  test.setTimeout(60_000)

  await seedProduct(page, { name: 'Urad Dal' })
  await page.getByTestId('open-cash-purchase').click()
  await dismissAutoPicker(page)
  await expect(page.getByTestId('purchase-save-draft')).toBeVisible()
  await page.getByTestId('purchase-save-draft').click()
  await expect(page.getByTestId('purchase-error')).toBeVisible()
  await expect(page.getByTestId('purchase-error')).toContainText(/Customer Master|walk-in/i)
  await goHome(page)
  await expect(page.getByTestId('home-drafts')).toHaveCount(0)
})
