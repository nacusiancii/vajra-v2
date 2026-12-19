import { CreateCustomerSchema } from '../domain/customer'
import { CreateProductSchema } from '../domain/product'
import { isValidBagSizeG, type CreateCustomerInput, type CreateProductInput } from '../domain/types'

export const columns = {
  Product: ['Name', 'Product Group', 'Default Bag Size (kg)', 'Telugu Name', 'Remarks'],
  Customer: ['Name', 'Place', 'Phone', 'Telugu Name', 'Telugu Place', 'Remarks']
}
export type Master = keyof typeof columns
export type MasterRow = { row: number; values: string[] }

export function reviewMaster(
  master: Master,
  rows: MasterRow[],
  existing: { name: string }[]
): {
  products: CreateProductInput[]
  customers: CreateCustomerInput[]
  errors: string[]
  skipped: string[]
} {
  const names = new Set(existing.map((item) => item.name.toLowerCase()))
  const products: CreateProductInput[] = []
  const customers: CreateCustomerInput[] = []
  const errors: string[] = []
  const skipped: string[] = []
  for (const { row, values } of rows) {
    const [name = '', second = '', third = '', nameTe = '', fifth = '', sixth = ''] = values.map(
      (value) => value.trim()
    )
    if (names.has(name.toLowerCase())) {
      skipped.push('Row ' + row + ' · ' + name)
      continue
    }
    const grams = Number(third) * 1000
    const result =
      master === 'Product'
        ? CreateProductSchema.safeParse({
            name,
            productGroupName: second,
            defaultBagSizeG: grams,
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
    if ('placeName' in data) customers.push(data)
    else if (isValidBagSizeG(data.defaultBagSizeG))
      products.push({ ...data, defaultBagSizeG: data.defaultBagSizeG })
    names.add(name.toLowerCase())
  }
  return { products, customers, errors, skipped }
}
