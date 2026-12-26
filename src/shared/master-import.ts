import { CreateCustomerSchema } from '../domain/customer'
import { CreateProductSchema } from '../domain/product'
import {
  isValidBagSizeG,
  type CreateCustomerInput,
  type CreateProductInput,
  type Product,
  type Customer
} from '../domain/types'
import { gToKg } from '../domain/units'

export const columns = {
  Product: ['Name', 'Product Group', 'Default Bag Size (kg)', 'Telugu Name', 'Remarks'],
  Customer: ['Name', 'Place', 'Phone', 'Telugu Name', 'Telugu Place', 'Remarks']
}
export type Master = keyof typeof columns
export type MasterMode = 'Import' | 'Update'
// null means the column was omitted. An empty cell in a supplied column clears the field.
export type MasterRow = { row: number; values: (string | null)[] }
export type MasterFile = { master: Master; mode: MasterMode; rows: MasterRow[] }
type Entry = CreateCustomerInput | CreateProductInput
type ReviewedRow = { id: number | null; input: Entry; changes: string[] }

export function masterValues(entry: Entry): (string | number | null)[] {
  return 'placeName' in entry
    ? [entry.name, entry.placeName, entry.phone, entry.nameTe, entry.placeTe, entry.remarks]
    : [
        entry.name,
        entry.productGroupName,
        gToKg(entry.defaultBagSizeG),
        entry.nameTe,
        entry.remarks
      ]
}

export function reviewMaster(
  { master, mode, rows }: MasterFile,
  existing: (Customer | Product)[]
): {
  ready: ReviewedRow[]
  errors: string[]
  skipped: string[]
} {
  const byName = new Map(existing.map((item) => [item.name.toLowerCase(), item]))
  const seen = new Set<string>()
  const ready: ReviewedRow[] = []
  const errors: string[] = []
  const skipped: string[] = []
  for (const { row, values } of rows) {
    const name = values[0]?.trim() ?? ''
    const key = name.toLowerCase()
    const match = byName.get(key)
    const label = 'Row ' + row + ' · ' + name
    if (seen.has(key) || (match && mode !== 'Update')) {
      skipped.push(label)
      continue
    }
    const before = match ? masterValues(match) : []
    const [, second, third, nameTe, fifth, sixth] = values.map(
      (value, i) => value?.trim() ?? String(before[i] ?? '')
    )
    const result =
      master === 'Product'
        ? CreateProductSchema.safeParse({
            name,
            productGroupName: second,
            defaultBagSizeG: Number(third) * 1000,
            nameTe,
            remarks: fifth
          })
        : CreateCustomerSchema.safeParse({
            name,
            placeName: second,
            phone: third,
            nameTe,
            placeTe: fifth,
            remarks: sixth
          })
    if (!result.success) {
      errors.push(
        'Row ' + row + ' · ' + result.error.issues.map((issue) => issue.message).join(', ')
      )
      continue
    }
    const data = result.data
    let input: Entry
    if ('placeName' in data) input = data
    else if (isValidBagSizeG(data.defaultBagSizeG))
      input = { ...data, defaultBagSizeG: data.defaultBagSizeG }
    else continue

    seen.add(key)
    const changes: string[] = []
    if (match) {
      if ('defaultBagSizeG' in match && Number(third) * 1000 !== match.defaultBagSizeG) {
        errors.push(
          label + ' · Default Bag Size must stay ' + gToKg(match.defaultBagSizeG) + ' kg.'
        )
        continue
      }
      masterValues(input).forEach((value, i) => {
        // Product Group and Place lookups reuse the stored spelling.
        if (i === 1 && String(value).toLowerCase() === String(before[i]).toLowerCase()) return
        if (value !== before[i])
          changes.push(
            columns[master][i] + ': ' + (before[i] ?? '—') + ' → ' + (value ?? '(cleared)')
          )
      })
      if (!changes.length) {
        skipped.push(label + ' · Unchanged')
        continue
      }
    }
    ready.push({ id: match?.id ?? null, input, changes })
  }
  return { ready, errors, skipped }
}
