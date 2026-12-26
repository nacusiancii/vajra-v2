import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { test, expect } from './fixtures'
import {
  assertPdfGeometry,
  findPrintedPdf,
  goHome,
  openManagement,
  pickCartProduct,
  seedCustomer,
  seedProduct
} from './helpers'

/**
 * ADR-0003 / ADR-0012: customer-facing Quotation and Credit Voucher show
 * bilingual `English / Telugu` for customer and product names when translations
 * exist (English alone when missing — no dangling slash or blank gap), Telugu-
 * first place, Company Name, Mobile No (master & walk-in), the Business Day
 * date (not wall-clock), and 10 cm × 21 cm PDF geometry.
 */

const CUSTOMER_EN = 'Ravi Kumar'
const CUSTOMER_TE = 'రవి కుమార్'
const CUSTOMER_BILINGUAL = `${CUSTOMER_EN} / ${CUSTOMER_TE}`
const PLACE_EN = 'Guntur'
const PLACE_TE = 'గుంటూరు'
const PRODUCT_EN = 'Toor Dal Premium'
const PRODUCT_TE = 'కందిపప్పు ప్రీమియం'
const PRODUCT_BILINGUAL = `${PRODUCT_EN} / ${PRODUCT_TE}`
const PRODUCT2_EN = 'Idli Ravva 5kg'
const PRODUCT2_TE = 'ఇడ్లీ రవ్వ 5 కేజీ'
const PRODUCT2_BILINGUAL = `${PRODUCT2_EN} / ${PRODUCT2_TE}`

const NO_TE_CUSTOMER = 'Lakshmi Devi'
const NO_TE_PLACE = 'Vijayawada'
const NO_TE_PRODUCT = 'Urad Dal'

/** Future calendar date (today + offsetDays) as { iso: YYYY-MM-DD, slip: DD/MM/YYYY }. */
function futureCalendarDate(offsetDays: number): { iso: string; slip: string } {
  const d = new Date()
  d.setDate(d.getDate() + offsetDays)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return { iso: `${y}-${m}-${day}`, slip: `${day}/${m}/${y}` }
}

/** Assert `child` sits strictly inside `container`'s visible box (not clipped by overflow: hidden). */
async function expectInsideBounds(container: Locator, child: Locator): Promise<void> {
  const [cBox, elBox] = await Promise.all([container.boundingBox(), child.boundingBox()])
  expect(cBox).not.toBeNull()
  expect(elBox).not.toBeNull()
  if (!cBox || !elBox) return
  expect(elBox.x).toBeGreaterThanOrEqual(cBox.x - 1)
  expect(elBox.y).toBeGreaterThanOrEqual(cBox.y - 1)
  expect(elBox.x + elBox.width).toBeLessThanOrEqual(cBox.x + cBox.width + 1)
  expect(elBox.y + elBox.height).toBeLessThanOrEqual(cBox.y + cBox.height + 1)
}

/** Change the empty open Business Day's startDate via Rollover UI and return Home. */
async function setEmptyBusinessDayDate(page: Page, isoDate: string): Promise<void> {
  await openManagement(page, 'Rollover')
  await page.getByTestId('edit-bizday-date-toggle').click()
  await page.getByTestId('edit-bizday-date-input').fill(isoDate)
  await page.getByTestId('edit-bizday-date-save').click()
  await expect(page.getByTestId('edit-bizday-date-section')).toHaveCount(0)
  await goHome(page)
}

test('cash sale invoice shows bilingual customer and product names, mobile, company, business date, and 10×21 cm PDF', async ({
  page,
  electronApp
}) => {
  test.setTimeout(60_000)

  // Move the empty open Business Day off wall-clock today to prove printed date = Business Day.
  const bizDay = futureCalendarDate(5)
  await setEmptyBusinessDayDate(page, bizDay.iso)

  // The shop name heads the Quotation right underneath QUOTATION.
  await page.getByRole('link', { name: /Settings/ }).click()
  await page.getByTestId('company-name-input').fill('Sri Venkateswara Traders')
  await page.getByTestId('settings-save').click()
  await expect(page.getByTestId('settings-saved')).toBeVisible()
  await goHome(page)

  await seedProduct(page, { name: PRODUCT_EN, nameTe: PRODUCT_TE })
  await seedCustomer(page, {
    name: CUSTOMER_EN,
    place: PLACE_EN,
    phone: '9876543210',
    nameTe: CUSTOMER_TE,
    placeTe: PLACE_TE
  })

  await page.getByTestId('open-cash-sale').click()
  await expect(page.getByTestId('sale-page')).toHaveAttribute('data-mode', 'cash')

  // Switch from default walk-in to Customer Master with Telugu.
  await page.getByTestId('sale-counterparty-mode').click()
  await page.getByRole('option', { name: 'Customer Master' }).click()
  await expect(page.getByTestId('sale-customer')).toBeFocused()
  await expect(page.locator('[data-slot="popover-content"]')).toHaveCount(0)
  await page.getByPlaceholder(/Type a customer name/).fill('Ravi')
  await page.getByRole('option', { name: new RegExp(CUSTOMER_EN) }).click()

  await expect(page.getByTestId('cart-line')).toHaveCount(1)
  // Operator catalog stays English; product combobox stays closed until typed.
  await expect(page.getByTestId('cart-product')).toBeFocused()
  await expect(page.locator('[data-slot="popover-content"]')).toHaveCount(0)
  await pickCartProduct(page, PRODUCT_EN)
  await page.getByTestId('cart-rate').fill('6000')
  await page.getByTestId('cart-qty').fill('2')

  await page.getByTestId('sale-finish').click()
  await expect(page.getByTestId('slip-preview')).toBeVisible()
  await expect(page.getByTestId('sale-invoice')).toBeVisible()

  await expect(page.getByTestId('slip-company')).toHaveText('Sri Venkateswara Traders')
  await expect(page.getByTestId('slip-date')).toHaveText(bizDay.slip)
  await expect(page.getByTestId('slip-customer')).toHaveText(CUSTOMER_BILINGUAL)
  await expect(page.getByTestId('slip-place')).toHaveText(PLACE_TE)
  await expect(page.getByTestId('slip-phone')).toHaveText('9876543210')
  await expect(page.getByTestId('slip-line-product')).toContainText(PRODUCT_BILINGUAL)
  await expect(page.getByTestId('slip-place')).not.toHaveText(PLACE_EN)

  // ADR-0012: Print & finish saves one 10 × 21 cm upright page per copy (two by default).
  // Printed serial is date-free (`S1`); saved PDF filename retains stored txn.id (`S1-DDMMYYYY_quotation.pdf`).
  await expect(page.getByTestId('sale-number')).toHaveText('S1')
  const printedSerial = await page.getByTestId('sale-number').innerText()
  await page.getByTestId('slip-done').click()
  await expect(page.getByTestId('home-page')).toBeVisible()
  await expect(page.getByTestId('toast')).toContainText('Saved PDF to')
  const printDir = (await electronApp.evaluate(() => process.env.VAJRA_PRINT_DIR)) as string
  const quotationPdf = findPrintedPdf(printDir, '_quotation.pdf')
  expect(path.basename(quotationPdf)).toMatch(
    new RegExp(`^${printedSerial}-\\d{8}_quotation\\.pdf$`)
  )
  assertPdfGeometry(quotationPdf, 2, 'upright')
})

test('walk-in cash sale invoice shows walk-in mobile, company name, and bilingual product lines without blank overflow pages', async ({
  page,
  electronApp
}) => {
  test.setTimeout(60_000)

  await page.getByRole('link', { name: /Settings/ }).click()
  await page.getByTestId('company-name-input').fill('S.A.E')
  await page.getByTestId('settings-save').click()
  await expect(page.getByTestId('settings-saved')).toBeVisible()
  await goHome(page)

  await seedProduct(page, { name: PRODUCT_EN, nameTe: PRODUCT_TE })
  await seedProduct(page, { name: PRODUCT2_EN, nameTe: PRODUCT2_TE })

  await page.getByTestId('open-cash-sale').click()
  await expect(page.getByTestId('sale-page')).toHaveAttribute('data-mode', 'cash')

  // Walk-in is selected by default on Cash Sale.
  await page.getByTestId('sale-walkin-name').fill('Counter Buyer')
  await page.getByTestId('sale-walkin-place').fill('Tenali')
  await page.getByTestId('sale-walkin-phone').fill('9988776655')

  // Fill 10 bilingual lines to confirm 10 × 21 cm upright PDF stays 1 page per copy (2 total).
  for (let i = 0; i < 10; i++) {
    if (i > 0) await page.getByTestId('cart-add-line').click()
    const row = page.getByTestId('cart-line').nth(i)
    await pickCartProduct(
      page,
      i % 2 === 0 ? PRODUCT_EN : PRODUCT2_EN,
      row.getByTestId('cart-product')
    )
    await row.getByTestId('cart-rate').fill(i % 2 === 0 ? '6000' : '4000')
    await row.getByTestId('cart-qty').fill('1')
  }

  await page.getByTestId('sale-finish').click()
  await expect(page.getByTestId('slip-preview')).toBeVisible()

  await expect(page.getByTestId('slip-company')).toHaveText('S.A.E')
  await expect(page.getByTestId('slip-customer')).toHaveText('Counter Buyer')
  await expect(page.getByTestId('slip-place')).toHaveText('Tenali')
  await expect(page.getByTestId('slip-phone')).toHaveText('9988776655')
  await expect(page.getByTestId('slip-line-product')).toHaveCount(10)
  await expect(page.getByTestId('slip-line-product').nth(0)).toContainText(PRODUCT_BILINGUAL)
  await expect(page.getByTestId('slip-line-product').nth(1)).toContainText(PRODUCT2_BILINGUAL)

  await page.getByTestId('slip-done').click()
  await expect(page.getByTestId('home-page')).toBeVisible()
  const printDir = (await electronApp.evaluate(() => process.env.VAJRA_PRINT_DIR)) as string
  assertPdfGeometry(findPrintedPdf(printDir, '_quotation.pdf'), 2, 'upright')
})

test('credit sale voucher and quotation show bilingual names, company, business date, and 10×21 cm PDFs', async ({
  page,
  electronApp
}) => {
  test.setTimeout(60_000)

  const bizDay = futureCalendarDate(7)
  await setEmptyBusinessDayDate(page, bizDay.iso)

  await page.getByRole('link', { name: /Settings/ }).click()
  await page.getByTestId('company-name-input').fill('Sri Venkateswara Traders')
  await page.getByTestId('upi-id-input').fill('svtraders@ybl')
  await page.getByTestId('settings-save').click()
  await expect(page.getByTestId('settings-saved')).toBeVisible()
  await goHome(page)

  await seedProduct(page, { name: PRODUCT_EN, nameTe: PRODUCT_TE })
  await seedProduct(page, { name: PRODUCT2_EN, nameTe: PRODUCT2_TE })
  await seedCustomer(page, {
    name: CUSTOMER_EN,
    place: PLACE_EN,
    phone: '9876543210',
    nameTe: CUSTOMER_TE,
    placeTe: PLACE_TE
  })

  await page.getByTestId('open-credit-sale').click()
  await expect(page.getByTestId('sale-page')).toHaveAttribute('data-mode', 'credit')
  await page.getByPlaceholder(/Type a customer name/).fill('Ravi')
  await page.getByRole('option', { name: new RegExp(CUSTOMER_EN) }).click()

  await expect(page.getByTestId('cart-line')).toHaveCount(1)
  await expect(page.getByTestId('cart-product')).toBeFocused()
  await pickCartProduct(page, PRODUCT_EN)
  await page.getByTestId('cart-rate').fill('6000')
  await page.getByTestId('cart-qty').fill('2')

  await page.getByTestId('cart-add-line').click()
  const secondRow = page.getByTestId('cart-line').nth(1)
  await expect(secondRow.getByTestId('cart-product')).toBeFocused()
  await pickCartProduct(page, PRODUCT2_EN, secondRow.getByTestId('cart-product'))
  await secondRow.getByTestId('cart-rate').fill('4000')
  await secondRow.getByTestId('cart-qty').fill('3')

  await page.getByTestId('sale-finish').click()
  await expect(page.getByTestId('credit-finish-panel')).toBeVisible()

  const frontSheet = page.getByTestId('voucher-front')
  await expect(frontSheet).toBeVisible()
  await expect(page.getByTestId('voucher-company')).toHaveText('Sri Venkateswara Traders')
  await expect(page.getByTestId('voucher-customer')).toHaveText(CUSTOMER_BILINGUAL)
  await expect(page.getByTestId('voucher-place')).toHaveText(PLACE_TE)
  await expect(page.getByTestId('voucher-phone')).toHaveText('9876543210')
  await expect(page.getByTestId('voucher-date')).toHaveText(bizDay.slip)
  await expect(page.getByTestId('voucher-stub-date')).toHaveText(bizDay.slip)
  // Front stub, QR code, and signature line must all fit inside the 100 mm sheet without clipping.
  await expectInsideBounds(frontSheet, page.getByTestId('voucher-stub').locator('p').last())
  await expectInsideBounds(frontSheet, page.getByTestId('voucher-qr'))
  await expectInsideBounds(frontSheet, page.getByTestId('voucher-signature'))

  await page.getByTestId('voucher-show-back').click()
  const backSheet = page.getByTestId('voucher-back')
  await expect(backSheet).toBeVisible()
  await expect(page.getByTestId('voucher-back-date')).toHaveText(bizDay.slip)
  const lines = page.getByTestId('voucher-line')
  await expect(lines).toHaveCount(2)
  await expect(lines.nth(0)).toContainText(PRODUCT_BILINGUAL)
  await expect(lines.nth(1)).toContainText(PRODUCT2_BILINGUAL)
  // Bilingual product names must wrap cleanly (no ellipsis) and total stays inside the 100 mm sheet.
  const overflowStyle = await lines
    .nth(0)
    .locator('span')
    .first()
    .evaluate((el) => getComputedStyle(el).textOverflow)
  expect(overflowStyle).not.toBe('ellipsis')
  await expectInsideBounds(backSheet, page.getByTestId('voucher-total'))

  await page.getByTestId('credit-finish-done').click()
  await expect(page.getByTestId('home-page')).toBeVisible()

  const printDir = (await electronApp.evaluate(() => process.env.VAJRA_PRINT_DIR)) as string
  // Voucher: 2 landscape 210 × 100 mm pages; Quotation: 1 upright 100 × 210 mm page (default).
  assertPdfGeometry(findPrintedPdf(printDir, '_voucher.pdf'), 2, 'landscape')
  assertPdfGeometry(findPrintedPdf(printDir, '_quotation.pdf'), 1, 'upright')
})

test('masters without Telugu show English alone with no dangling slash', async ({ page }) => {
  test.setTimeout(60_000)

  await page.getByRole('link', { name: /Settings/ }).click()
  await page.getByTestId('company-name-input').fill('Sri Venkateswara Traders')
  await page.getByTestId('settings-save').click()
  await expect(page.getByTestId('settings-saved')).toBeVisible()
  await goHome(page)

  // No Telugu translations on product or customer.
  await seedProduct(page, { name: NO_TE_PRODUCT })
  await seedCustomer(page, {
    name: NO_TE_CUSTOMER,
    place: NO_TE_PLACE,
    phone: '9123456780'
  })

  await page.getByTestId('open-credit-sale').click()
  await expect(page.getByTestId('sale-page')).toHaveAttribute('data-mode', 'credit')
  await page.getByPlaceholder(/Type a customer name/).fill('Lakshmi')
  await page.getByRole('option', { name: new RegExp(NO_TE_CUSTOMER) }).click()

  await expect(page.getByTestId('cart-line')).toHaveCount(1)
  await expect(page.getByTestId('cart-product')).toBeFocused()
  await pickCartProduct(page, NO_TE_PRODUCT)
  await page.getByTestId('cart-rate').fill('5000')
  await page.getByTestId('cart-qty').fill('1')

  await page.getByTestId('sale-finish').click()
  await expect(page.getByTestId('credit-finish-panel')).toBeVisible()

  // English fallback — never blank / dashed gap or dangling slash for missing Telugu.
  await expect(page.getByTestId('voucher-customer')).toHaveText(NO_TE_CUSTOMER)
  await expect(page.getByTestId('voucher-place')).toHaveText(NO_TE_PLACE)

  await page.getByTestId('voucher-show-back').click()
  await expect(page.getByTestId('voucher-line')).toContainText(NO_TE_PRODUCT)
  await expect(page.getByTestId('voucher-line')).not.toContainText('/')

  await page.getByTestId('credit-finish-done').click()
  await expect(page.getByTestId('home-page')).toBeVisible()
})
