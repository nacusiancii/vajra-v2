import { displayJournalSerial, type DayEntry } from '@domain/journal'
import {
  displayTxnSerial,
  printedTxnSerial,
  TXN_TYPE_LABELS,
  type SerialScheme
} from '@domain/transaction'
import { formatRupees } from './format'
import { txnCounterparty } from './txn-edit'

export const MONEY_COLUMNS = ['Cash', 'UPI', 'Credit Sale', 'Credit Purchase'] as const

export interface DayListRow {
  entry: DayEntry
  type: string
  serial: string
  parties: { name: string; detail?: string }[]
  amounts: Partial<Record<(typeof MONEY_COLUMNS)[number], number>>
  voided: boolean
  /** True when voided without a replacement (Delete), not superseded by an Edit. */
  deleted: boolean
  successor: string | null
  hasEdits: boolean
}

/** A Journal has no drawer or credit impact. Keep its amounts with the named parties. */
export function dayListRow(entry: DayEntry, serialScheme?: SerialScheme): DayListRow {
  if (entry.kind === 'journal') {
    const j = entry.journal
    const parties: DayListRow['parties'] = []
    if (j.debit) parties.push({ name: j.debit.name, detail: `Dr ${formatRupees(j.debit.amount)}` })
    if (j.credit)
      parties.push({ name: j.credit.name, detail: `Cr ${formatRupees(j.credit.amount)}` })
    return {
      entry,
      type: 'Journal',
      serial: displayJournalSerial(j, serialScheme),
      parties,
      amounts: {},
      voided: j.voided,
      deleted: j.voided && j.successorId === null,
      successor: j.successorSerial,
      hasEdits: j.rev > 0 || j.successorId !== null
    }
  }

  const t = entry.txn
  const mode = t.saleMode === 'credit' ? 'Credit ' : t.saleMode === 'cash' ? 'Cash ' : ''
  const settlement = (t.type === 'RE' || t.type === 'PA') && t.discountAmount > 0
  return {
    entry,
    type: mode + TXN_TYPE_LABELS[t.type],
    serial: displayTxnSerial(t, serialScheme),
    parties: [
      {
        name: txnCounterparty(t),
        detail: settlement ? `Less ${formatRupees(t.discountAmount)}` : undefined
      }
    ],
    amounts: {
      Cash: t.cashIn - t.cashOut,
      UPI: t.upiIn - t.upiOut,
      'Credit Sale': t.type === 'SA' ? t.creditAmount : 0,
      'Credit Purchase': t.type === 'PU' ? t.creditAmount : 0
    },
    voided: t.voided,
    deleted: t.voided && t.successorId === null,
    successor: t.successorId ? printedTxnSerial(t.successorId) : null,
    hasEdits: t.rev > 0 || t.successorId !== null
  }
}

/** Count entries deleted without a replacement (excludes edited rows with a successor). */
export function countDeletedRows(rows: readonly DayListRow[]): number {
  let count = 0
  for (const row of rows) {
    if (row.deleted) count += 1
  }
  return count
}

/** Follow the actual links, since an edit can change the mode and its serial prefix. */
export function relatedRows(rows: DayListRow[], selected: DayListRow): DayListRow[] {
  const entry = selected.entry
  if (entry.kind === 'journal') {
    return rows.filter(
      ({ entry: other }) => other.kind === 'journal' && other.journal.seq === entry.journal.seq
    )
  }

  const next = new Map<string, string>()
  const previous = new Map<string, string>()
  for (const { entry } of rows) {
    if (entry.kind !== 'txn' || !entry.txn.successorId) continue
    next.set(entry.id, entry.txn.successorId)
    previous.set(entry.txn.successorId, entry.id)
  }

  const ids = new Set([entry.id])
  for (const links of [previous, next]) {
    let id = links.get(entry.id)
    while (id && !ids.has(id)) {
      ids.add(id)
      id = links.get(id)
    }
  }
  return rows.filter(({ entry }) => ids.has(entry.id))
}
