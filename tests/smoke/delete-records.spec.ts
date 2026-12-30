import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'
import { goHome, openManagement, pickCartProduct, seedCustomer, seedProduct } from './helpers'

/**
 * Password-gated Delete on Transactions & Records + Credit Vouchers & Deleted counts:
 * - Deleting is blocked until a delete password is set in Settings.
 * - Updating the delete password requires the current password.
 * - Deleting a Credit Sale requires the password, voids it without a replacement,
 *   decrements Credit Vouchers, increments Deleted, reverses stock & totals, and
 *   invalidates Rollover's EOD export watermark.
 * - Editing a Credit Sale excludes the voided original from both Credit Vouchers and Deleted.
 */

async function finishCreditSale(page: Page, customer: string, qty: string): Promise<void> {
  await page.getByTestId('open-credit-sale').click()
  await expect(page.getByTestId('sale-page')).toHaveAttribute('data-mode', 'credit')
  await page.getByPlaceholder(/Type a customer name/).fill(customer)
  await page.getByRole('option', { name: new RegExp(customer) }).click()
  await pickCartProduct(page, 'Toor Dal')
  await page.getByTestId('cart-rate').fill('6000')
  await page.getByTestId('cart-qty').fill(qty)
  await page.getByTestId('sale-finish').click()
  await expect(page.getByTestId('credit-finish-panel')).toBeVisible()
  await page.getByTestId('credit-finish-done').click()
  await expect(page.getByTestId('home-page')).toBeVisible()
}

test('password-gated transaction delete updates voucher/deleted counts, inventory, and rollover', async ({
  page
}) => {
  test.setTimeout(90_000)

  await seedProduct(page, { name: 'Toor Dal' })
  await seedCustomer(page, { name: 'Ravi Kumar', place: 'Guntur', phone: '9876543210' })

  // Purchase 10 bags on credit so stock starts positive.
  await page.getByTestId('open-credit-purchase').click()
  await page.getByPlaceholder(/Type a customer name/).fill('Ravi')
  await page.getByRole('option', { name: /Ravi Kumar/ }).click()
  await pickCartProduct(page, 'Toor Dal')
  await page.getByTestId('cart-rate').fill('5000')
  await page.getByTestId('cart-qty').fill('10')
  await page.getByTestId('purchase-finish').click()
  await expect(page.getByTestId('home-page')).toBeVisible()

  // Two Credit Sales (2 bags = ₹6,000, and 1 bag = ₹3,000) + one Cash Sale (1 bag = ₹3,000).
  await finishCreditSale(page, 'Ravi', '2')
  await finishCreditSale(page, 'Ravi', '1')

  await page.getByTestId('open-cash-sale').click()
  await pickCartProduct(page, 'Toor Dal')
  await page.getByTestId('cart-rate').fill('6000')
  await page.getByTestId('cart-qty').fill('1')
  await page.getByTestId('sale-finish').click()
  await expect(page.getByTestId('slip-preview')).toBeVisible()
  await page.getByTestId('slip-done').click()
  await expect(page.getByTestId('home-page')).toBeVisible()

  // Export EOD once so we can confirm deleting locks Rollover again.
  await openManagement(page, 'Rollover')
  await expect(page.getByTestId('rollover-credit-vouchers')).toHaveText('2 vouchers')
  await page.getByTestId('eod-export').click()
  await expect(page.getByTestId('rollover-approve-open')).toBeEnabled({ timeout: 15_000 })
  await goHome(page)

  // Transactions & Records: 2 Credit Vouchers, 0 Deleted, ₹9,000 Credit Sales.
  await openManagement(page, 'Transactions')
  await expect(page.getByTestId('summary-credit-vouchers')).toContainText('2')
  await expect(page.getByTestId('summary-deleted')).toContainText('0')
  await expect(page.getByTestId('drawer-summary')).toContainText('₹9,000.00')

  // Attempting to delete before setting a password directs the user to Settings.
  const cs1Row = page.getByTestId('txn-row').filter({ hasText: 'CS-1' })
  await cs1Row.getByTestId('txn-delete').click()
  await expect(page.getByTestId('delete-dialog')).toBeVisible()
  await expect(page.getByTestId('delete-password-missing')).toBeVisible()
  await page.getByTestId('delete-open-settings').click()
  await expect(page.getByTestId('settings-page')).toBeVisible()

  // Set delete password, then change it (wrong current password must be rejected).
  await page.getByTestId('delete-password-new').fill('initial-secret')
  await page.getByTestId('delete-password-confirm').fill('initial-secret')
  await page.getByTestId('delete-password-save').click()
  await expect(page.getByTestId('delete-password-saved')).toBeVisible()

  await page.getByTestId('delete-password-current').fill('wrong-current')
  await page.getByTestId('delete-password-new').fill('updated-secret')
  await page.getByTestId('delete-password-confirm').fill('updated-secret')
  await page.getByTestId('delete-password-save').click()
  await expect(page.getByTestId('delete-password-error')).toContainText('incorrect')

  await page.getByTestId('delete-password-current').fill('initial-secret')
  await page.getByTestId('delete-password-save').click()
  await expect(page.getByTestId('delete-password-saved')).toBeVisible()

  // Back to Transactions & Records: wrong password keeps CS-1 live; right password voids it.
  await goHome(page)
  await openManagement(page, 'Transactions')
  await cs1Row.getByTestId('txn-delete').click()
  await expect(page.getByTestId('delete-dialog')).toContainText('Credit Voucher')
  await page.getByTestId('delete-password-input').fill('wrong-pass')
  await page.getByTestId('delete-confirm').click()
  await expect(page.getByTestId('delete-error')).toContainText('Incorrect delete password')
  await expect(page.getByTestId('summary-credit-vouchers')).toContainText('2')
  await expect(page.getByTestId('summary-deleted')).toContainText('0')

  await page.getByTestId('delete-password-input').fill('updated-secret')
  await page.getByTestId('delete-confirm').click()
  await expect(page.getByTestId('delete-dialog')).toBeHidden()

  // CS-1 is now voided (no edit/delete buttons), Credit Vouchers = 1, Deleted = 1, Credit Sales = ₹3,000.
  await expect(cs1Row).toContainText('voided')
  await expect(cs1Row.getByTestId('txn-edit')).toHaveCount(0)
  await expect(cs1Row.getByTestId('txn-delete')).toHaveCount(0)
  await expect(page.getByTestId('summary-credit-vouchers')).toContainText('1')
  await expect(page.getByTestId('summary-deleted')).toContainText('1')
  await expect(page.getByTestId('drawer-summary')).toContainText('₹3,000.00')

  // Editing CS-2 → CS-2.1 voids CS-2 with a successor: Credit Vouchers stays 1, Deleted stays 1.
  const cs2Row = page.getByTestId('txn-row').filter({ hasText: 'CS-2' })
  await cs2Row.getByTestId('txn-edit').click()
  await expect(page.getByTestId('sale-page')).toBeVisible()
  await page.getByTestId('cart-qty').fill('3')
  await page.getByTestId('sale-finish').click()
  await expect(page.getByTestId('credit-finish-panel')).toBeVisible()
  await page.getByTestId('credit-finish-done').click()
  await expect(page.getByTestId('home-page')).toBeVisible()

  await openManagement(page, 'Transactions')
  await expect(page.getByTestId('summary-credit-vouchers')).toContainText('1')
  await expect(page.getByTestId('summary-deleted')).toContainText('1')
  await expect(page.getByTestId('drawer-summary')).toContainText('₹9,000.00')

  // Inventory reflects reversed CS-1 (2 bags back) and edited CS-2.1 (3 bags): 10 - 3 - 1 = 6 bags.
  await goHome(page)
  await openManagement(page, 'Inventory')
  await expect(page.getByTestId('inventory-row')).toContainText('6')

  // Rollover requires re-export after deletion/edit and shows 1 voucher.
  await goHome(page)
  await openManagement(page, 'Rollover')
  await expect(page.getByTestId('rollover-approve-open')).toBeDisabled()
  await expect(page.getByTestId('rollover-credit-vouchers')).toHaveText('1 voucher')
})
