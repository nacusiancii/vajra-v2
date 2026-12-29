import {
  useQuery,
  useMutation,
  useQueryClient,
  type UseMutationReturnType,
  type UseQueryReturnType
} from '@tanstack/vue-query'
import type { BusinessDay, InventoryRow, Txn } from '@domain/transaction'
import { journalsFromDayEntries, txnsFromDayEntries } from '@domain/journal'
import type { AppSettings } from '@domain/settings'
import type {
  EodExportResult,
  PrintJob,
  PrintResult,
  SavePdfResult,
  ShopPrinter,
  SetDeletePasswordInput
} from '@shared/api'
import { eodReportFilename } from '@shared/eod-filename'
import { buildEodReportXlsx } from '@shared/eod-xlsx'
import { ref, readonly } from 'vue'

/**
 * The last successful End of Day Report export in this app session (file + time),
 * so Rollover can say "Exported at 20:49". Not persisted: after a restart the
 * export gate still knows whether the export is current, just not when it ran.
 */
const lastEodExportState = ref<{ path: string; at: Date } | null>(null)
export const lastEodExport = readonly(lastEodExportState)

const KEYS = {
  inventory: ['inventory'] as const,
  businessDay: ['businessDay'] as const,
  settings: ['settings'] as const,
  deletePassword: ['deletePassword'] as const,
  transactions: ['transactions'] as const,
  dayEntries: ['dayEntries'] as const,
  drafts: ['drafts'] as const
}

export function useInventoryQuery(): UseQueryReturnType<InventoryRow[], Error> {
  return useQuery({ queryKey: KEYS.inventory, queryFn: () => window.api.inventory() })
}

export function useBusinessDayQuery(): UseQueryReturnType<BusinessDay, Error> {
  return useQuery({ queryKey: KEYS.businessDay, queryFn: () => window.api.currentBusinessDay() })
}

/** Change open Business Day startDate (empty day only — no finished txns, no Drafts). */
export function useUpdateOpenBusinessDayStartDate(): UseMutationReturnType<
  BusinessDay,
  Error,
  string,
  unknown
> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (startDate: string) => window.api.updateOpenBusinessDayStartDate(startDate),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: KEYS.businessDay })
    }
  })
}

export function useApproveRollover(): UseMutationReturnType<BusinessDay, Error, string, unknown> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (nextStartDate: string) => window.api.approveRollover(nextStartDate),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: KEYS.businessDay })
      void qc.invalidateQueries({ queryKey: KEYS.inventory })
      void qc.invalidateQueries({ queryKey: KEYS.transactions })
      void qc.invalidateQueries({ queryKey: KEYS.dayEntries })
      void qc.invalidateQueries({ queryKey: KEYS.drafts })
    }
  })
}

export interface ExportEodReportInput {
  day?: BusinessDay
  txns?: Txn[]
  inventory?: InventoryRow[]
  now?: Date
}

/**
 * End of Day Report export (ADR-0006).
 * Captures the open Business Day watermark first, fetches fresh transactions,
 * Journals, Inventory, and Customers, builds the multi-sheet workbook in the
 * renderer, asks main to write it under the silent export folder (no save dialog),
 * then stamps the pre-read watermark so Approve Rollover only unlocks if nothing
 * changed during the export. Invalidates the Business Day query on success.
 *
 * Resolves to `{ ok: false, error }` instead of throwing so the counter UI can
 * show one toast for both build and write failures.
 */
export function useExportEodReport(): UseMutationReturnType<
  EodExportResult,
  Error,
  ExportEodReportInput,
  unknown
> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ now = new Date() }: ExportEodReportInput): Promise<EodExportResult> => {
      try {
        // Capture ledgerGeneration before reading rows so a concurrent write can never be marked exported.
        const freshDay = await window.api.currentBusinessDay()
        const [freshInventory, customers, dayEntries] = await Promise.all([
          window.api.inventory(),
          window.api.listCustomers(),
          window.api.listDayEntries()
        ])
        const freshTxns = txnsFromDayEntries(dayEntries)
        const journals = journalsFromDayEntries(dayEntries)
        const buffer = await buildEodReportXlsx(freshDay, freshTxns, freshInventory, {
          customers,
          journals
        })
        const filename = eodReportFilename(now)
        const result = await window.api.exportEodReport({ data: buffer, filename })
        if (result.ok) {
          await window.api.recordEodExport(freshDay.ledgerGeneration)
          lastEodExportState.value = { path: result.path, at: now }
        }
        return result
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not build export'
        return { ok: false, error: message }
      }
    },
    onSuccess: async (result) => {
      if (result.ok) await qc.invalidateQueries({ queryKey: KEYS.businessDay })
    }
  })
}

export function useSettingsQuery(): UseQueryReturnType<AppSettings, Error> {
  return useQuery({ queryKey: KEYS.settings, queryFn: () => window.api.getSettings() })
}

export function useUpdateSettings(): UseMutationReturnType<
  AppSettings,
  Error,
  AppSettings,
  unknown
> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (settings: AppSettings) => window.api.updateSettings(settings),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEYS.settings })
  })
}

export function useHasDeletePasswordQuery(): UseQueryReturnType<boolean, Error> {
  return useQuery({
    queryKey: KEYS.deletePassword,
    queryFn: () => window.api.hasDeletePassword()
  })
}

export function useSetDeletePassword(): UseMutationReturnType<
  void,
  Error,
  SetDeletePasswordInput,
  unknown
> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: SetDeletePasswordInput) => window.api.setDeletePassword(input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEYS.deletePassword })
  })
}

export function listPrinters(): Promise<ShopPrinter[]> {
  return window.api.listPrinters()
}

export function printJob(name: string, job: PrintJob): Promise<PrintResult> {
  return window.api.printJob(name, job)
}

export function savePdf(filename: string): Promise<SavePdfResult> {
  return window.api.savePdf(filename)
}
