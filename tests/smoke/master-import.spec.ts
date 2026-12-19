import ExcelJS from 'exceljs'
import { test, expect } from './fixtures'
import { goHome, openManagement } from './helpers'

test('review Excel rows, correct a bag size, and skip existing names', async ({ page }) => {
  const dialog = page.getByRole('dialog')
  async function upload(rows: (string | number)[][]): Promise<void> {
    const book = new ExcelJS.Workbook()
    book.addWorksheet('Sheet1').addRows(rows)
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
  await expect(dialog.getByText(/2 ready/)).toBeVisible()
  await expect(dialog.getByText('shop.xlsx')).toBeVisible()
  await dialog.getByRole('button', { name: 'Import 2' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Toor Dal', { exact: true })).toBeVisible()
  await start.click()
  await upload([header, dal])
  await expect(dialog.getByText(/0 ready · 1 skipped/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await goHome(page)
  await openManagement(page, 'Customer Master')
  await start.click()
  await upload([
    ['Name', 'Place', 'Phone'],
    ['Ravi', 'Guntur', '0987654321']
  ])
  await dialog.getByRole('button', { name: 'Import 1' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Ravi', { exact: true })).toBeVisible()
})
