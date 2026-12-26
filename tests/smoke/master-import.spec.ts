import { existsSync } from 'node:fs'
import ExcelJS from 'exceljs'
import { test, expect } from './fixtures'
import { goHome, openManagement } from './helpers'

test('Import adds new names and applies reviewed edits from an Excel export', async ({
  page,
  electronApp
}, testInfo) => {
  const dialog = page.getByRole('dialog')
  async function upload(rows: (string | number)[][]): Promise<void> {
    const book = new ExcelJS.Workbook()
    book.addWorksheet('Sheet1').addRows(rows)
    await uploadBook(book)
  }
  async function uploadBook(book: ExcelJS.Workbook): Promise<void> {
    await dialog.getByLabel('Excel file').setInputFiles({
      name: 'shop.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from(await book.xlsx.writeBuffer())
    })
  }
  await openManagement(page, 'Product Master')
  const start = page.getByRole('button', { name: 'Import', exact: true })
  await start.click()
  const header = ['Name', 'Product Group', 'Default Bag Size (kg)']
  const dal = ['Toor Dal', 'Dal', 50]
  await upload([header, dal, ['Rice', 'Grain', 40]])
  await expect(dialog.getByText(/Row 3/)).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Import 1' })).toBeDisabled()
  await upload([header, dal, ['Rice', 'Grain', 25]])
  await expect(dialog.getByText(/2 new · 0 to update/)).toBeVisible()
  await expect(dialog.getByText('shop.xlsx')).toBeVisible()
  await dialog.getByRole('button', { name: 'Import 2' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Toor Dal', { exact: true })).toBeVisible()
  await start.click()
  await upload([header, dal])
  await expect(dialog.getByText(/0 new · 0 to update · 1 skipped/)).toBeVisible()
  await upload([header, ['Toor Dal', 'Pulses', 25]])
  await expect(dialog.getByText(/Default Bag Size must stay 50 kg/)).toBeVisible()
  await upload([header, ['Toor Dal', 'Pulses', 50]])
  await dialog.getByRole('button', { name: 'Import 1' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Pulses', { exact: true })).toBeVisible()
  await goHome(page)
  await openManagement(page, 'Customer Master')
  await start.click()
  await upload([
    ['Name', 'Place', 'Phone', 'Telugu Name', 'Telugu Place', 'Remarks'],
    ['Ravi', 'Guntur', '0987654321', 'రవి', 'గుంటూరు', 'Regular']
  ])
  await dialog.getByRole('button', { name: 'Import 1' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Ravi', { exact: true })).toBeVisible()
  await page.getByTestId('customer-search').fill('no matches')
  // Electron opens a native Save As dialog. Supply only its destination.
  const path = testInfo.outputPath('masters.xlsx')
  await electronApp.evaluate(({ session }, destination) => {
    session.defaultSession.once('will-download', (_, item) => item.setSavePath(destination))
  }, path)
  await page.getByRole('button', { name: 'Export' }).click()
  const book = new ExcelJS.Workbook()
  await expect.poll(() => existsSync(path)).toBe(true)
  await book.xlsx.readFile(path)
  expect(book.getWorksheet('Product')!.getCell('C3').value).toBe(50)
  const customers = book.getWorksheet('Customer')!
  expect(customers.getRow(2).values).toEqual([
    undefined,
    'Ravi',
    'Guntur',
    '0987654321',
    'రవి',
    'గుంటూరు',
    'Regular'
  ])
  await page.getByTestId('customer-search').clear()
  await start.click()
  await uploadBook(book)
  await expect(dialog.getByText(/0 new · 0 to update · 1 skipped/)).toBeVisible()
  customers.getCell('B2').value = 'Tenali'
  customers.getCell('F2').value = null
  customers.addRow(['Anil', 'Guntur'])
  await uploadBook(book)
  await expect(dialog.getByText('Place: Guntur → Tenali')).toBeVisible()
  await expect(dialog.getByText('Remarks: Regular → (cleared)')).toBeVisible()
  await dialog.getByRole('button', { name: 'Import 2' }).click()
  await expect(dialog).toBeHidden()
  const ravi = page.getByTestId('customer-row').filter({ hasText: 'Ravi' })
  await expect(ravi).toContainText('Tenali')
  await expect(page.getByText('Anil', { exact: true })).toBeVisible()
  await start.click()
  await upload([
    ['Name', 'Remarks'],
    ['New customer', 'Missing place']
  ])
  await expect(dialog.getByText(/Place is required/)).toBeVisible()
  await upload([
    ['Name', 'Remarks'],
    ['RAVI', 'Weekly'],
    ['Ravi', 'Other']
  ])
  await dialog.getByRole('button', { name: 'Import 1' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByTestId('customer-row')).toHaveCount(2)
  const updated = page.getByTestId('customer-row').filter({ hasText: 'Weekly' })
  await expect(updated).toContainText('Tenali')
  await expect(updated).toContainText('0987654321')

  // A filtered list must still warn about the full Customer Master before deleting.
  await page.getByTestId('customer-search').fill('Anil')
  const flush = page.getByRole('button', { name: 'Flush' })
  await flush.click()
  await expect(dialog).toContainText('permanently deletes 2 customers')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByText('2 customers', { exact: true })).toBeVisible()
  await flush.click()
  await dialog.getByRole('button', { name: 'Delete 2' }).click()
  await expect(page.getByText('No customers yet')).toBeVisible()
  await goHome(page)
  await openManagement(page, 'Product Master')
  await expect(page.getByTestId('product-row')).toHaveCount(2)
})
