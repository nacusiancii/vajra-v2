import { useQueryClient } from '@tanstack/vue-query'
import type { Customer, Product } from '@domain/types'
import type { MasterFlushPreview } from '@shared/api'
import { reviewMaster, type Master, type MasterFile } from '@shared/master-import'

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

export function previewMasterFlush(master: Master): Promise<MasterFlushPreview> {
  return window.api.previewMasterFlush(master)
}

export function useMasterFlush(): (reviewed: MasterFlushPreview) => Promise<void> {
  const client = useQueryClient()
  return async (reviewed) => {
    await window.api.flushMaster(reviewed)
    void client.invalidateQueries()
  }
}
