import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'
import { goHome, openManagement, seedCustomer } from './helpers'
import ExcelJS from 'exceljs'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Journal is a day-scoped side-record: enter via hash or Home, list on
 * Transactions & Records, void-chain Edit / cancel, export on EOD Report
 * (Journals & Audit sheets), bump ledger_generation to gate Rollover, wipe at
 * Rollover. Financial isolation: drawer, inventory, and Summary must not move.
 */

async function openJournal(page: Page): Promise<void> {
  await page.evaluate(() => {
    location.hash = '/journal'
  })
  await expect(page.getByTestId('journal-page')).toBeVisible()
}

async function recordJournal(page: Page, party: string, amount: string): Promise<void> {
  await openJournal(page)
  await page.getByTestId('journal-debit-name').fill(party)
  await page.getByTestId('journal-debit-amount').fill(amount)
  await page.getByTestId('journal-finish').click()
  await expect(page.getByTestId('home-page')).toBeVisible()
}

async function deleteCustomerFromMaster(page: Page, name: string): Promise<void> {
  await openManagement(page, 'Customer Master')
  const row = page.getByTestId('customer-row').filter({ hasText: name })
  await expect(row).toBeVisible()
  await row.getByTestId('delete-customer-btn').click()
  await expect(page.getByText('0 customers')).toBeVisible()
  await expect(page.getByText('No customers yet')).toBeVisible()
}

function clearEodExports(dir: string): void {
  if (!fs.existsSync(dir)) return
  for (const name of fs.readdirSync(dir)) {
    if (/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_eod_report\.xlsx$/.test(name)) {
      fs.unlinkSync(path.join(dir, name))
    }
  }
}

function findEodXlsx(dir: string): string | null {
  if (!fs.existsSync(dir)) return null
  for (const name of fs.readdirSync(dir)) {
    if (!/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_eod_report\.xlsx$/.test(name)) continue
    const full = path.join(dir, name)
    try {
      if (fs.statSync(full).size > 0) return full
    } catch {
      // File may still be mid-write.
    }
  }
  return null
}

async function exportAndReadWorkbook(page: Page, exportDir: string): Promise<ExcelJS.Workbook> {
  clearEodExports(exportDir)
  await page.getByTestId('eod-export').click()
  await expect(page.getByTestId('rollover-approve-open')).toBeEnabled({ timeout: 15_000 })
  await expect.poll(() => findEodXlsx(exportDir), { timeout: 15_000 }).not.toBeNull()
  const filePath = findEodXlsx(exportDir)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(filePath as string)
  return wb
}

test('records a Journal on Transactions & Records without touching the ledger', async ({
  page
}) => {
  await expect(page.getByTestId('home-page')).toBeVisible()
  await recordJournal(page, 'Ravi', '100')

  await openManagement(page, 'Transactions')
  await expect(page.getByTestId('transactions-page')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Transactions & Records' })).toBeVisible()
  await expect(page.getByText('No entries yet today.')).toHaveCount(0)
  await expect(page.getByTestId('journal-row')).toHaveCount(1)
  await expect(page.getByTestId('txn-row')).toHaveCount(0)

  const row = page.getByTestId('journal-row')
  await expect(row).toContainText('J-1')
  await expect(row).toContainText('Journal')
  await expect(row).toContainText('Ravi')
  await expect(row).toContainText('Dr')
  await expect(row).toContainText('₹100.00')
  await expect(row).toContainText('—')
  await expect(row.getByText('₹0.00')).toHaveCount(0)
  await expect(row.getByTestId('journal-edit')).toBeVisible()
  await expect(row.getByTestId('journal-delete')).toBeVisible()

  const drawer = page.getByTestId('drawer-summary')
  await expect(drawer).toContainText('₹0.00')
  await expect(drawer).not.toContainText('₹100.00')

  await goHome(page)
  await openManagement(page, 'Inventory')
  await expect(page.getByTestId('inventory-page')).toBeVisible()
  await expect(page.getByText('No products in the catalog yet.')).toBeVisible()
  await expect(page.getByTestId('inventory-row')).toHaveCount(0)

  // Journals bump ledger_generation for EOD export, but Master Flush stays enabled before the first transaction.
  await goHome(page)
  await openManagement(page, 'Customer Master')
  await expect(page.getByRole('button', { name: 'Flush' })).toBeEnabled()
})

test('Journal writes lock Rollover until re-exported and appear on EOD Report; void-chain is live-tip only', async ({
  page,
  electronApp
}) => {
  test.setTimeout(60_000)

  const exportDir = (await electronApp.evaluate(() => process.env.VAJRA_EOD_EXPORT_DIR)) as string
  expect(exportDir, 'smoke fixture must set VAJRA_EOD_EXPORT_DIR').toBeTruthy()

  await openManagement(page, 'Rollover')
  await expect(page.getByTestId('rollover-page')).toBeVisible()
  await exportAndReadWorkbook(page, exportDir)

  // Creating a Journal bumps ledger_generation → Rollover Approve locks until re-exported.
  await recordJournal(page, 'Ravi', '100')
  await openManagement(page, 'Rollover')
  await expect(page.getByTestId('rollover-approve-open')).toBeDisabled()

  // Re-export unlocks Rollover and includes the live Journal on the Journals sheet.
  const wbAfterCreate = await exportAndReadWorkbook(page, exportDir)
  const jSheet1 = wbAfterCreate.getWorksheet('Journals')
  expect(jSheet1).toBeDefined()
  expect(jSheet1!.getCell(4, 2).value).toBe('J-1')
  expect(jSheet1!.getCell(4, 3).value).toBe('Ravi')
  expect(jSheet1!.getCell(4, 4).value).toBe(100)
  expect(jSheet1!.getCell(5, 2).value).toBe('Journals total')

  // Editing the Journal locks Rollover again and creates J-1.1.
  await goHome(page)
  await openManagement(page, 'Transactions')
  await page.getByTestId('journal-edit').click()
  await expect(page.getByTestId('journal-page')).toBeVisible()
  await expect(page.getByRole('heading', { name: /Edit Journal/i })).toBeVisible()
  await page.getByTestId('journal-debit-name').fill('Kumar')
  await page.getByTestId('journal-debit-amount').fill('200')
  await page.getByTestId('journal-finish').click()
  await expect(page.getByTestId('home-page')).toBeVisible()

  await openManagement(page, 'Transactions')
  const rows = page.getByTestId('journal-row')
  await expect(rows).toHaveCount(2)
  await expect(page.getByRole('cell', { name: 'J-1.1', exact: true })).toBeVisible()
  await expect(page.getByText('voided → J-1.1')).toBeVisible()
  await expect(page.getByTestId('journal-edit')).toHaveCount(1)
  await expect(page.getByTestId('journal-delete')).toHaveCount(1)

  // The old party search should not hide the correction in the related view.
  await page.getByRole('searchbox', { name: 'Filter by party' }).fill('ravi')
  await expect(rows).toHaveCount(1)
  await rows.click({ button: 'right' })
  await expect(rows).toHaveCount(2)
  await expect(rows.filter({ hasText: 'Kumar' })).toContainText('₹200.00')
  await page.getByRole('button', { name: 'Back to list' }).click()
  await expect(rows).toHaveCount(1)

  await goHome(page)
  await openManagement(page, 'Rollover')
  await expect(page.getByTestId('rollover-approve-open')).toBeDisabled()
  const wbAfterEdit = await exportAndReadWorkbook(page, exportDir)
  const jSheet2 = wbAfterEdit.getWorksheet('Journals')!
  expect(jSheet2.getCell(4, 2).value).toBe('J-1.1')
  expect(jSheet2.getCell(4, 3).value).toBe('Kumar')
  expect(jSheet2.getCell(4, 4).value).toBe(200)
  const audit2 = wbAfterEdit.getWorksheet('Audit')!
  expect(audit2.getCell(2, 2).value).toBe('J-1')
  expect(audit2.getCell(2, 5).value).toBe('J-1.1')

  // Set a delete password in Settings before deleting the live Journal.
  await goHome(page)
  await openManagement(page, 'Settings')
  await expect(page.getByTestId('settings-page')).toBeVisible()
  await page.getByTestId('delete-password-new').fill('shop-pass')
  await page.getByTestId('delete-password-confirm').fill('shop-pass')
  await page.getByTestId('delete-password-save').click()
  await expect(page.getByTestId('delete-password-saved')).toBeVisible()

  // Cancelling the live Journal requires the delete password and locks Rollover again; drawer stays ₹0.00.
  await goHome(page)
  await openManagement(page, 'Transactions')
  await page.getByTestId('journal-delete').click()
  await expect(page.getByTestId('delete-dialog')).toBeVisible()
  await page.getByTestId('delete-password-input').fill('shop-pass')
  await page.getByTestId('delete-confirm').click()
  await expect(page.getByTestId('delete-dialog')).toBeHidden()
  await expect(page.getByTestId('journal-edit')).toHaveCount(0)
  await expect(page.getByTestId('journal-delete')).toHaveCount(0)
  await expect(page.getByText('voided → J-1.1')).toBeVisible()
  await expect(page.getByText('voided', { exact: true })).toBeVisible()
  await expect(page.getByTestId('summary-deleted')).toContainText('1')

  const drawer = page.getByTestId('drawer-summary')
  await expect(drawer).toContainText('₹0.00')
  await expect(drawer).not.toContainText('₹200.00')

  await goHome(page)
  await openManagement(page, 'Rollover')
  await expect(page.getByTestId('rollover-approve-open')).toBeDisabled()
  const wbAfterCancel = await exportAndReadWorkbook(page, exportDir)
  const jSheet3 = wbAfterCancel.getWorksheet('Journals')!
  expect(jSheet3.rowCount).toBe(3)
  const audit3 = wbAfterCancel.getWorksheet('Audit')!
  expect(audit3.getCell(3, 2).value).toBe('J-1.1')
  expect(audit3.getCell(3, 5).value).toBe('cancelled')
})

test('Rollover hides the date editor, names Journals, and wipes them', async ({ page }) => {
  test.setTimeout(60_000)

  await recordJournal(page, 'Ravi', '100')
  await openManagement(page, 'Rollover')
  await expect(page.getByTestId('rollover-page')).toBeVisible()
  await expect(page.getByTestId('edit-bizday-date-section')).toHaveCount(0)

  await page.getByTestId('eod-export').click()
  await expect(page.getByTestId('rollover-approve-open')).toBeEnabled({ timeout: 15_000 })
  await page.getByTestId('rollover-approve-open').click()

  const confirm = page.getByTestId('rollover-confirm')
  await expect(confirm).toBeVisible()
  await expect(confirm).toContainText('Journals')
  await expect(confirm).toContainText('End of Day Report')
  await expect(confirm).not.toContainText('not on this End of Day Report')
  await expect(confirm).not.toContainText('All 0')

  await page.getByTestId('rollover-approve-confirm').click()
  await expect(page.getByTestId('home-page')).toBeVisible()

  await openManagement(page, 'Transactions')
  await expect(page.getByText('No entries yet today.')).toBeVisible()
  await expect(page.getByTestId('journal-row')).toHaveCount(0)
})

test('typing a Customer name without picking does not attach an id', async ({ page }) => {
  await seedCustomer(page, { name: 'Ravi', place: 'Guntur' })
  await openJournal(page)
  // Journal party input stays closed on focus/click until the user types filter text.
  await page.getByTestId('journal-debit-name').click()
  await expect(page.getByTestId('journal-debit-name-option')).toHaveCount(0)
  await page.getByTestId('journal-debit-name').fill('Ravi')
  await expect(page.getByTestId('journal-debit-name-option')).toBeVisible()
  await page.getByTestId('journal-debit-name').press('Enter')
  await expect(page.getByTestId('journal-debit-name-option')).toBeHidden()
  await page.getByTestId('journal-debit-amount').fill('100')
  await page.getByTestId('journal-finish').click()
  await expect(page.getByTestId('home-page')).toBeVisible()

  await deleteCustomerFromMaster(page, 'Ravi')
  await goHome(page)
  await openManagement(page, 'Transactions')
  await expect(page.getByTestId('journal-row')).toContainText('Ravi')
})

test('picking a Customer still allows delete; snapshot name remains', async ({ page }) => {
  await seedCustomer(page, { name: 'Ravi', place: 'Guntur' })
  await openJournal(page)
  await page.getByTestId('journal-debit-name').fill('Ravi')
  const option = page.getByTestId('journal-debit-name-option')
  await expect(option).toBeVisible()
  await option.click()
  await page.getByTestId('journal-debit-amount').fill('100')
  await page.getByTestId('journal-finish').click()
  await expect(page.getByTestId('home-page')).toBeVisible()

  await deleteCustomerFromMaster(page, 'Ravi')
  await goHome(page)
  await openManagement(page, 'Transactions')
  await expect(page.getByTestId('journal-row')).toContainText('Ravi')
  await expect(page.getByTestId('journal-row')).toContainText('Dr')
})

test('editing a picked party off the Customer name still records', async ({ page }) => {
  await seedCustomer(page, { name: 'Ravi', place: 'Guntur' })
  await openJournal(page)
  await page.getByTestId('journal-debit-name').fill('Ravi')
  await expect(page.getByTestId('journal-debit-name-option')).toBeVisible()
  await page.getByTestId('journal-debit-name-option').click()
  await page.getByTestId('journal-debit-name').fill('Ravi Kumar')
  await page.getByTestId('journal-debit-amount').fill('50')
  await page.getByTestId('journal-finish').click()
  await expect(page.getByTestId('home-page')).toBeVisible()

  await openManagement(page, 'Transactions')
  await expect(page.getByTestId('journal-row')).toContainText('Ravi Kumar')
})
