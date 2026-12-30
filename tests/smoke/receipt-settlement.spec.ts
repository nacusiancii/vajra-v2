import { test, expect } from './fixtures'
import { openManagement, pickComboboxOption, seedCustomer } from './helpers'

/**
 * Receipt settlement model: cashier enters Cash, UPI, and discount ₹.
 * Covers create (with discount) and edit round-trip of the discount amount.
 */

test('receipt cash + UPI + discount stores and edits round-trip', async ({ page }) => {
  test.setTimeout(60_000)

  await seedCustomer(page, { name: 'Lakshmi Traders', place: 'Guntur' })

  // ── Create Receipt: ₹700 cash + ₹200 UPI + ₹100 discount ──
  await page.getByTestId('secondary-actions').getByRole('link', { name: 'Receipt' }).click()
  await expect(page.getByTestId('money-page')).toBeVisible()
  // Customer input focuses on open without rendering the full unfiltered customer list.
  const customerInput = page.getByTestId('money-customer')
  await expect(customerInput).toBeFocused()
  await expect(page.locator('[data-slot="popover-content"]')).toHaveCount(0)

  await pickComboboxOption(page, 'Lakshmi Traders', customerInput)

  await page.getByTestId('money-cash').fill('700')
  await page.getByTestId('money-upi').fill('200')
  await page.getByTestId('money-discount').fill('100')
  // Realized cash+UPI, then face (realized + less) as the total.
  await expect(page.getByTestId('money-summary')).toContainText('Received')
  await expect(page.getByTestId('money-summary')).toContainText('900')
  await expect(page.getByTestId('money-summary')).toContainText('Total Incl. less')
  await expect(page.getByTestId('money-summary')).toContainText('1,000')

  await page.getByTestId('money-finish').click()
  await expect(page.getByTestId('home-page')).toBeVisible()
  // Home recent list shows realized total (cash+UPI), not face.
  await expect(page.getByTestId('recent-transactions')).toContainText('Receipt')
  await expect(page.getByTestId('recent-transactions')).toContainText('900')

  // ── Edit: discount must load (not reset to 0) and re-save ──
  await openManagement(page, 'Transactions')
  await expect(page.getByTestId('transactions-page')).toBeVisible()
  await expect(page.getByTestId('txn-row').getByRole('cell')).toHaveText([
    'Receipt',
    'R-1',
    'Lakshmi Traders Less ₹100.00',
    '₹700.00',
    '₹200.00',
    '—',
    '—',
    ''
  ])
  await page.getByTestId('txn-edit').click()
  await expect(page.getByTestId('money-page')).toBeVisible()
  await expect(page.getByTestId('money-cash')).toHaveValue('700')
  await expect(page.getByTestId('money-upi')).toHaveValue('200')
  await expect(page.getByTestId('money-discount')).toHaveValue('100')

  await page.getByTestId('money-discount').fill('150')
  await page.getByTestId('money-finish').click()
  await expect(page.getByTestId('home-page')).toBeVisible()

  // Expense 1 shares the receipt's base serial but is outside its edit history.
  await page.getByTestId('secondary-actions').getByRole('link', { name: 'Expense' }).click()
  await page.getByTestId('money-label').fill('Tea')
  await page.getByTestId('money-amount').fill('50')
  await page.getByTestId('money-finish').click()
  await openManagement(page, 'Transactions')
  await expect(page.getByTestId('txn-row').filter({ hasText: 'Tea' })).toContainText('-₹50.00')
  const totals = page.getByTestId('drawer-summary')
  await expect(totals).toContainText('₹650.00')
  const party = page.getByRole('searchbox', { name: 'Filter by party' })
  await party.fill('Tea')
  await expect(totals).toContainText('-₹50.00')
  await expect(totals).not.toContainText('₹200.00')
  await party.clear()

  // Re-open the live receipt from its history and confirm the discount stuck.
  await page.getByRole('button', { name: 'Show edit history for Receipt R-1.1' }).click()
  await expect(page.getByTestId('txn-row')).toHaveCount(2)
  await expect(page.getByText('Less ₹100.00')).toBeVisible()
  await expect(page.getByText('Less ₹150.00')).toBeVisible()
  await expect(totals).toContainText('₹700.00')
  await expect(totals).toContainText('₹200.00')
  await page.getByTestId('txn-edit').click()
  await expect(page.getByTestId('money-page')).toBeVisible()
  await expect(page.getByTestId('money-cash')).toHaveValue('700')
  await expect(page.getByTestId('money-upi')).toHaveValue('200')
  await expect(page.getByTestId('money-discount')).toHaveValue('150')
})

test('receipt rejects all-zero entry', async ({ page }) => {
  await seedCustomer(page, { name: 'Zero Check', place: 'Tenali' })

  await page.getByTestId('secondary-actions').getByRole('link', { name: 'Receipt' }).click()
  await pickComboboxOption(page, 'Zero Check', page.getByTestId('money-customer'))

  // Leave cash / UPI / discount empty and try to finish.
  await page.getByTestId('money-finish').click()
  await expect(page.getByTestId('money-error')).toBeVisible()
  await expect(page.getByTestId('money-error')).toContainText(/cash, UPI, or a discount/i)
  await expect(page.getByTestId('money-page')).toBeVisible()
})
