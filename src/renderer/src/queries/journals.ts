import {
  useQuery,
  useMutation,
  useQueryClient,
  type UseMutationReturnType,
  type UseQueryReturnType
} from '@tanstack/vue-query'
import type { CreateJournalInput, DayEntry, Journal } from '@domain/journal'

const KEYS = {
  dayEntries: ['dayEntries'] as const,
  businessDay: ['businessDay'] as const
}

/** One-shot read for edit prefill. */
export function fetchJournal(id: number): Promise<Journal | null> {
  return window.api.getJournal(id)
}

export function useDayEntriesQuery(): UseQueryReturnType<DayEntry[], Error> {
  return useQuery({
    queryKey: KEYS.dayEntries,
    queryFn: () => window.api.listDayEntries()
  })
}

/**
 * Journal writes stay off inventory/drawer, but invalidate the day-list and the
 * Business Day export gate (`ledgerGeneration`) so Rollover updates immediately.
 */
function invalidateAfterJournalWrite(qc: ReturnType<typeof useQueryClient>): void {
  void qc.invalidateQueries({ queryKey: KEYS.dayEntries })
  void qc.invalidateQueries({ queryKey: KEYS.businessDay })
}

export function useCreateJournal(): UseMutationReturnType<
  Journal,
  Error,
  CreateJournalInput,
  unknown
> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: CreateJournalInput) => window.api.createJournal(input),
    onSuccess: () => invalidateAfterJournalWrite(qc)
  })
}

export function useEditJournal(): UseMutationReturnType<
  Journal,
  Error,
  { id: number; input: CreateJournalInput },
  unknown
> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: number; input: CreateJournalInput }) =>
      window.api.editJournal(id, input),
    onSuccess: () => invalidateAfterJournalWrite(qc)
  })
}

export function useCancelJournal(): UseMutationReturnType<
  void,
  Error,
  { id: number; password: string },
  unknown
> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, password }: { id: number; password: string }) =>
      window.api.cancelJournal(id, password),
    onSuccess: () => invalidateAfterJournalWrite(qc)
  })
}
