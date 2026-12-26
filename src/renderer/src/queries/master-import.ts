import { useQueryClient } from '@tanstack/vue-query'
import type { Customer, Product } from '@domain/types'
import { reviewMaster, type MasterFile } from '@shared/master-import'

export function loadMasterData(): Promise<[Product[], Customer[]]> {
  return Promise.all([window.api.listProducts(), window.api.listCustomers()])
}

export async function previewMaster(file: MasterFile): Promise<ReturnType<typeof reviewMaster>> {
  return reviewMaster(
    file,
    file.master === 'Product' ? await window.api.listProducts() : await window.api.listCustomers()
  )
}

export function useMasterImport(): (file: MasterFile, targets: (number | null)[]) => Promise<void> {
  const client = useQueryClient()
  return async (file, targets) => {
    await window.api.importMaster(file, targets)
    void client.invalidateQueries()
  }
}
