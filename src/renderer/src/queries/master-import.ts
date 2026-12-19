import { useQueryClient } from '@tanstack/vue-query'
import { reviewMaster, type Master, type MasterRow } from '@shared/master-import'
export async function previewMaster(
  master: Master,
  rows: MasterRow[]
): Promise<ReturnType<typeof reviewMaster>> {
  return reviewMaster(
    master,
    rows,
    master === 'Product' ? await window.api.listProducts() : await window.api.listCustomers()
  )
}
export function useMasterImport(): (
  master: Master,
  rows: MasterRow[],
  count: number
) => Promise<void> {
  const client = useQueryClient()
  return async (master, rows, count) => {
    await window.api.importMaster(master, rows, count)
    void client.invalidateQueries()
  }
}
