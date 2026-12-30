import { test, expect } from './fixtures'

test.describe('Product Master', () => {
  test('page loads with empty state', async ({ page }) => {
    await page.getByTestId('management-links').getByText('Product Master').click()
    await expect(page.getByTestId('product-master-page')).toBeVisible()
    await expect(page.getByText('0 products')).toBeVisible()
    await expect(page.getByText('No products yet')).toBeVisible()
  })

  test('add a product via dialog', async ({ page }) => {
    await page.getByTestId('management-links').getByText('Product Master').click()
    await page.getByTestId('add-product-btn').click()
    await expect(page.getByTestId('product-dialog')).toBeVisible()

    await page.getByTestId('product-name-input').fill('Toor Dal Premium')
    await page.getByTestId('product-group-combobox').fill('Toor Dal')

    await page.getByTestId('product-bag-size-select').click()
    await page.getByRole('option', { name: '50 kg' }).click()

    await page.getByTestId('product-submit').click()
    await expect(page.getByTestId('product-dialog')).not.toBeVisible()
    await expect(page.getByText('1 product')).toBeVisible()
    await expect(page.getByText('Toor Dal Premium')).toBeVisible()
  })

  test('edit a product — bag size shown as read-only', async ({ page }) => {
    await page.getByTestId('management-links').getByText('Product Master').click()

    // Create
    await page.getByTestId('add-product-btn').click()
    await page.getByTestId('product-name-input').fill('Chana Dal Regular')
    await page.getByTestId('product-group-combobox').fill('Chana Dal')
    await page.getByTestId('product-bag-size-select').click()
    await page.getByRole('option', { name: '25 kg' }).click()
    await page.getByTestId('product-submit').click()
    await expect(page.getByTestId('product-dialog')).not.toBeVisible()

    // Edit
    await page.getByTestId('edit-product-btn').click()
    await expect(page.getByTestId('product-dialog')).toBeVisible()
    await expect(page.getByText('(cannot be changed)').first()).toBeVisible()
    await page.getByTestId('product-name-input').fill('Chana Dal Premium')
    await page.getByTestId('product-submit').click()
    await expect(page.getByTestId('product-dialog')).not.toBeVisible()
    await expect(page.getByText('Chana Dal Premium')).toBeVisible()
  })

  test('delete a product', async ({ page }) => {
    await page.getByTestId('management-links').getByText('Product Master').click()

    // Create
    await page.getByTestId('add-product-btn').click()
    await page.getByTestId('product-name-input').fill('To Delete Product')
    await page.getByTestId('product-group-combobox').fill('Test')
    await page.getByTestId('product-bag-size-select').click()
    await page.getByRole('option', { name: '30 kg' }).click()
    await page.getByTestId('product-submit').click()
    await expect(page.getByText('1 product')).toBeVisible()

    // Delete
    await page.getByTestId('delete-product-btn').click()
    await expect(page.getByText('0 products')).toBeVisible()
  })

  test('Product Group combobox supports keyboard navigation without closing or submitting the dialog', async ({
    page
  }) => {
    await page.getByTestId('management-links').getByText('Product Master').click()

    // Seed three products with distinct groups sharing "Dal" so suggestions have multiple rows.
    for (const [name, group] of [
      ['Chana Regular', 'Chana Dal'],
      ['Moong Regular', 'Moong Dal'],
      ['Toor Regular', 'Toor Dal']
    ]) {
      await page.getByTestId('add-product-btn').click()
      await expect(page.getByTestId('product-dialog')).toBeVisible()
      await page.getByTestId('product-name-input').fill(name)
      await page.getByTestId('product-group-combobox').fill(group)
      await page.getByTestId('product-bag-size-select').click()
      await page.getByRole('option', { name: '50 kg' }).click()
      await page.getByTestId('product-submit').click()
      await expect(page.getByTestId('product-dialog')).not.toBeVisible()
    }

    // Open Add Product and prefill Name + Bag Size so an accidental Enter submit would close the dialog.
    await page.getByTestId('add-product-btn').click()
    const dialog = page.getByTestId('product-dialog')
    await expect(dialog).toBeVisible()
    await page.getByTestId('product-name-input').fill('Moong Premium')
    const bagSizeTrigger = page.getByTestId('product-bag-size-select')
    await bagSizeTrigger.click()
    await page.getByRole('option', { name: '25 kg' }).click()
    // Wait for Reka Select's close-auto-focus to return to the trigger before focusing the combobox.
    await expect(bagSizeTrigger).toBeFocused()

    const groupInput = page.getByTestId('product-group-combobox')
    const listbox = page.getByRole('listbox')
    const options = listbox.getByRole('option')

    // Typing a substring query opens suggestions without auto-highlighting a different option,
    // so Enter dismisses the list and preserves the free-text value instead of overwriting it.
    await groupInput.fill('Dal')
    await expect(groupInput).toHaveAttribute('aria-expanded', 'true')
    await expect(options).toHaveCount(3)
    await expect(listbox.locator('[data-highlighted="true"]')).toHaveCount(0)

    await groupInput.press('Enter')
    await expect(listbox).toHaveCount(0)
    await expect(dialog).toBeVisible()
    await expect(groupInput).toHaveValue('Dal')

    // ArrowDown reopens suggestions for the existing non-empty query with the first option highlighted.
    await groupInput.press('ArrowDown')
    await expect(listbox).toBeVisible()
    await expect(options.nth(0)).toHaveAttribute('data-highlighted', 'true')

    // Escape dismisses suggestions without closing the dialog or clearing the typed query.
    await groupInput.press('Escape')
    await expect(listbox).toHaveCount(0)
    await expect(groupInput).toHaveAttribute('aria-expanded', 'false')
    await expect(dialog).toBeVisible()
    await expect(groupInput).toHaveValue('Dal')

    // Reopen via ArrowDown, then verify ArrowDown / ArrowUp and mouse hover move the highlight cleanly.
    await groupInput.press('ArrowDown')
    await expect(listbox).toBeVisible()
    await expect(options.nth(0)).toHaveAttribute('data-highlighted', 'true')
    await groupInput.press('ArrowDown')
    await expect(options.nth(1)).toHaveAttribute('data-highlighted', 'true')
    await groupInput.press('ArrowDown')
    await expect(options.nth(2)).toHaveAttribute('data-highlighted', 'true')
    await groupInput.press('ArrowUp')
    await expect(options.nth(1)).toHaveAttribute('data-highlighted', 'true')
    await options.nth(2).hover()
    await expect(options.nth(2)).toHaveAttribute('data-highlighted', 'true')
    await groupInput.press('ArrowUp')
    await expect(options.nth(1)).toHaveAttribute('data-highlighted', 'true')

    // Enter selects the highlighted option and closes suggestions without submitting the form.
    await groupInput.press('Enter')
    await expect(listbox).toHaveCount(0)
    await expect(dialog).toBeVisible()
    await expect(groupInput).toHaveValue('Moong Dal')

    // Pressing Enter again with no open suggestion list submits the form normally.
    await groupInput.press('Enter')
    await expect(dialog).not.toBeVisible()
    await expect(page.getByText('4 products')).toBeVisible()
    await expect(
      page.getByRole('row', { name: /Moong Premium/ }).getByText('Moong Dal')
    ).toBeVisible()

    // Typing a brand-new group name (no matching options) keeps suggestions closed and submits on Enter.
    await page.getByTestId('add-product-btn').click()
    await expect(dialog).toBeVisible()
    await page.getByTestId('product-name-input').fill('Turmeric Powder')
    await bagSizeTrigger.click()
    await page.getByRole('option', { name: '25 kg' }).click()
    await expect(bagSizeTrigger).toBeFocused()
    await groupInput.fill('Spices')
    await expect(listbox).toHaveCount(0)
    await expect(groupInput).toHaveAttribute('aria-expanded', 'false')
    await groupInput.press('Enter')
    await expect(dialog).not.toBeVisible()
    await expect(page.getByText('5 products')).toBeVisible()
    await expect(
      page.getByRole('row', { name: /Turmeric Powder/ }).getByText('Spices')
    ).toBeVisible()
  })
})
