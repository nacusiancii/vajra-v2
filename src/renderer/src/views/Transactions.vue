<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowLeft, History, Pencil, Search, Trash2, X } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import {
  countDeletedRows,
  dayListRow,
  MONEY_COLUMNS,
  relatedRows,
  type DayListRow
} from '@/lib/day-list'
import { useCancelJournal, useDayEntriesQuery } from '@/queries/journals'
import { useVoidTransaction } from '@/queries/transactions'
import { useBusinessDayQuery, useHasDeletePasswordQuery } from '@/queries/operations'
import { formatRupees } from '@/lib/format'
import { txnEditPath } from '@/lib/txn-edit'
import { userFacingError } from '@/lib/utils'
import { summariseDrawer, type Txn } from '@domain/transaction'
import { txnsFromDayEntries, type Journal } from '@domain/journal'

const router = useRouter()
const { data: entries, isLoading } = useDayEntriesQuery()
const { data: day } = useBusinessDayQuery()
const hasDeletePasswordQuery = useHasDeletePasswordQuery()
const cancelJournal = useCancelJournal()
const voidTransaction = useVoidTransaction()

const rows = computed(() =>
  (entries.value ?? []).map((entry) => dayListRow(entry, day.value?.serialScheme))
)
const types = computed(() => [...new Set(rows.value.map((row) => row.type))].sort())
const type = ref('all')
const party = ref('')
const related = ref<DayListRow | null>(null)

const visibleRows = computed(() => {
  // An edit can change the party or type. Show every version, then restore the filters.
  if (related.value) return relatedRows(rows.value, related.value)
  const search = party.value.trim().toLowerCase()
  return rows.value.filter(
    (row) =>
      (type.value === 'all' || row.type === type.value) &&
      (!search || row.parties.some(({ name }) => name.toLowerCase().includes(search)))
  )
})

const drawer = computed(() =>
  summariseDrawer(txnsFromDayEntries(visibleRows.value.map((row) => row.entry)))
)
const deletedCount = computed(() => countDeletedRows(visibleRows.value))

function clearFilters(): void {
  type.value = 'all'
  party.value = ''
}

function showRelated(row: DayListRow): void {
  if (row.hasEdits && !related.value) related.value = row
}

const pendingDelete = ref<DayListRow | null>(null)
const deletePassword = ref('')
const deleteError = ref<string | null>(null)

const deletePending = computed(
  () => voidTransaction.isPending.value || cancelJournal.isPending.value
)

const deleteDescription = computed(() => {
  const row = pendingDelete.value
  if (!row) return ''
  if (row.entry.kind === 'journal') {
    return "This voids the Journal without a replacement. It stays on today's list as voided until Rollover."
  }
  const t = row.entry.txn
  if (t.type === 'SA' && t.saleMode === 'credit') {
    return "This voids the Credit Sale without a replacement and reverses its stock impact. Make sure the signed Credit Voucher has been recovered or marked void. It stays on today's list as voided until Rollover."
  }
  return "This voids the transaction without a replacement and reverses its drawer and stock impact. It stays on today's list as voided until Rollover."
})

function editTxn(t: Txn): void {
  void router.push(txnEditPath(t))
}

function editJournal(j: Journal): void {
  void router.push({ path: '/journal', query: { edit: String(j.id) } })
}

function requestDelete(row: DayListRow): void {
  deletePassword.value = ''
  deleteError.value = null
  pendingDelete.value = row
}

function closeDelete(): void {
  pendingDelete.value = null
  deletePassword.value = ''
  deleteError.value = null
}

function openSettingsForPassword(): void {
  closeDelete()
  void router.push('/settings')
}

function confirmDelete(): void {
  const row = pendingDelete.value
  if (!row || deletePending.value) return
  if (!deletePassword.value) {
    deleteError.value = 'Enter the delete password.'
    return
  }
  deleteError.value = null
  const password = deletePassword.value
  if (row.entry.kind === 'journal') {
    cancelJournal.mutate(
      { id: row.entry.journal.id, password },
      {
        onSuccess: () => {
          if (pendingDelete.value === row) closeDelete()
        },
        onError: (err) => {
          if (pendingDelete.value === row) {
            deleteError.value = userFacingError(err, 'Could not delete Journal')
          }
        }
      }
    )
    return
  }
  voidTransaction.mutate(
    { id: row.entry.txn.id, password },
    {
      onSuccess: () => {
        if (pendingDelete.value === row) closeDelete()
      },
      onError: (err) => {
        if (pendingDelete.value === row) {
          deleteError.value = userFacingError(err, 'Could not delete transaction')
        }
      }
    }
  )
}
</script>

<template>
  <div
    class="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-8"
    data-testid="transactions-page"
  >
    <div>
      <h1 class="text-2xl font-semibold tracking-tight">Transactions &amp; Records</h1>
      <p class="text-sm text-muted-foreground">
        Counts and totals reflect the entries shown below; Credit Vouchers and net totals exclude
        voided entries.
      </p>
    </div>

    <!-- Drawer summary: Credit Vouchers, Deleted, then the four net totals -->
    <div
      class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6"
      data-testid="drawer-summary"
    >
      <div class="rounded-md border px-3 py-2.5" data-testid="summary-credit-vouchers">
        <p class="truncate text-[11px] uppercase tracking-wide text-muted-foreground">
          Credit Vouchers
        </p>
        <p class="mt-0.5 text-lg font-semibold tabular-nums">{{ drawer.creditVoucherCount }}</p>
      </div>
      <div class="rounded-md border px-3 py-2.5" data-testid="summary-deleted">
        <p class="truncate text-[11px] uppercase tracking-wide text-muted-foreground">Deleted</p>
        <p class="mt-0.5 text-lg font-semibold tabular-nums">{{ deletedCount }}</p>
      </div>
      <div class="rounded-md border px-3 py-2.5">
        <p class="truncate text-[11px] uppercase tracking-wide text-muted-foreground">Cash net</p>
        <p class="mt-0.5 text-lg font-semibold tabular-nums" :title="formatRupees(drawer.cashNet)">
          {{ formatRupees(drawer.cashNet) }}
        </p>
      </div>
      <div class="rounded-md border px-3 py-2.5">
        <p class="truncate text-[11px] uppercase tracking-wide text-muted-foreground">UPI net</p>
        <p class="mt-0.5 text-lg font-semibold tabular-nums" :title="formatRupees(drawer.upiNet)">
          {{ formatRupees(drawer.upiNet) }}
        </p>
      </div>
      <div class="rounded-md border px-3 py-2.5">
        <p class="truncate text-[11px] uppercase tracking-wide text-muted-foreground">
          Credit Sales
        </p>
        <p
          class="mt-0.5 text-lg font-semibold tabular-nums"
          :title="formatRupees(drawer.creditSales)"
        >
          {{ formatRupees(drawer.creditSales) }}
        </p>
      </div>
      <div class="rounded-md border px-3 py-2.5">
        <p class="truncate text-[11px] uppercase tracking-wide text-muted-foreground">
          Credit Purchases
        </p>
        <p
          class="mt-0.5 text-lg font-semibold tabular-nums"
          :title="formatRupees(drawer.creditPurchases)"
        >
          {{ formatRupees(drawer.creditPurchases) }}
        </p>
      </div>
    </div>

    <div class="space-y-3">
      <div class="flex flex-wrap items-center gap-3">
        <template v-if="related">
          <Button variant="outline" @click="related = null"> <ArrowLeft /> Back to list </Button>
          <span class="text-sm font-medium">
            Edit history · {{ related.type }} {{ related.serial }}
          </span>
        </template>
        <template v-else>
          <Select v-model="type">
            <SelectTrigger aria-label="Filter by type" class="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              <SelectItem v-for="label in types" :key="label" :value="label">{{
                label
              }}</SelectItem>
            </SelectContent>
          </Select>
          <div class="relative w-72">
            <Search
              class="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground"
            />
            <Input
              v-model="party"
              type="search"
              class="pl-9"
              aria-label="Filter by party"
              placeholder="Search by party"
            />
          </div>
          <Button v-if="type !== 'all' || party" variant="ghost" size="sm" @click="clearFilters">
            <X /> Clear filters
          </Button>
        </template>
        <span
          v-if="!isLoading"
          class="ml-auto text-sm text-muted-foreground tabular-nums"
          role="status"
        >
          {{ visibleRows.length }} of {{ rows.length }}
          {{ rows.length === 1 ? 'entry' : 'entries' }}
        </span>
      </div>

      <div class="rounded-md border">
        <Table>
          <TableHeader class="bg-muted/50">
            <TableRow>
              <TableHead class="pl-4">Type</TableHead>
              <TableHead>S.No</TableHead>
              <TableHead>Party</TableHead>
              <TableHead v-for="column in MONEY_COLUMNS" :key="column" class="text-right">{{
                column
              }}</TableHead>
              <TableHead class="w-24 pr-4 text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-if="isLoading || !visibleRows.length">
              <TableCell :colspan="8" class="py-8 text-center text-muted-foreground">
                <template v-if="isLoading">Loading...</template>
                <template v-else-if="!rows.length">No entries yet today.</template>
                <template v-else>No entries match these filters.</template>
              </TableCell>
            </TableRow>
            <TableRow
              v-for="row in visibleRows"
              :key="row.entry.id"
              :data-testid="row.entry.kind === 'txn' ? 'txn-row' : 'journal-row'"
              :class="{ 'text-muted-foreground': row.voided }"
              @contextmenu.prevent="showRelated(row)"
            >
              <TableCell class="pl-4 font-medium">
                {{ row.type }}
                <div v-if="row.voided">
                  <Badge variant="secondary">{{
                    row.successor ? `voided → ${row.successor}` : 'voided'
                  }}</Badge>
                </div>
              </TableCell>
              <TableCell class="tabular-nums" :aria-label="row.serial">
                <span :data-testid="row.entry.kind === 'txn' ? 'txn-serial' : undefined">{{
                  row.serial
                }}</span>
                <Button
                  v-if="row.hasEdits && !related"
                  variant="ghost"
                  size="icon-sm"
                  class="ml-1 align-middle text-muted-foreground"
                  :aria-label="`Show edit history for ${row.type} ${row.serial}`"
                  title="Show edit history (right-click row)"
                  @click="showRelated(row)"
                >
                  <History />
                </Button>
              </TableCell>
              <TableCell class="max-w-60 whitespace-normal wrap-anywhere">
                <div v-for="(person, index) in row.parties" :key="index">
                  {{ person.name }}
                  <span
                    v-if="person.detail"
                    :class="{ 'line-through': row.voided }"
                    class="block text-xs whitespace-nowrap text-muted-foreground"
                    >{{ person.detail }}</span
                  >
                </div>
              </TableCell>
              <TableCell
                v-for="column in MONEY_COLUMNS"
                :key="column"
                class="text-right tabular-nums"
                :class="{ 'line-through': row.voided && row.amounts[column] }"
              >
                <template v-if="row.amounts[column]">{{
                  formatRupees(row.amounts[column])
                }}</template>
                <span v-else class="text-muted-foreground/60">—</span>
              </TableCell>
              <TableCell class="pr-2 text-right">
                <template v-if="!row.voided">
                  <span v-if="row.entry.kind === 'txn'" class="inline-flex">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      data-testid="txn-edit"
                      :aria-label="`Edit ${row.type} ${row.serial}`"
                      @click="editTxn(row.entry.txn)"
                    >
                      <Pencil />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      data-testid="txn-delete"
                      :aria-label="`Delete ${row.type} ${row.serial}`"
                      @click="requestDelete(row)"
                    >
                      <Trash2 />
                    </Button>
                  </span>
                  <span v-else class="inline-flex">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      data-testid="journal-edit"
                      :aria-label="`Edit Journal ${row.serial}`"
                      @click="editJournal(row.entry.journal)"
                    >
                      <Pencil />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      data-testid="journal-delete"
                      :aria-label="`Delete Journal ${row.serial}`"
                      @click="requestDelete(row)"
                    >
                      <Trash2 />
                    </Button>
                  </span>
                </template>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>
    </div>

    <Dialog
      :open="pendingDelete != null"
      @update:open="
        (v) => {
          if (!v) closeDelete()
        }
      "
    >
      <DialogContent data-testid="delete-dialog">
        <DialogHeader>
          <DialogTitle v-if="pendingDelete">
            Delete {{ pendingDelete.type }} {{ pendingDelete.serial }}?
          </DialogTitle>
          <DialogDescription>{{ deleteDescription }}</DialogDescription>
        </DialogHeader>

        <p v-if="hasDeletePasswordQuery.isLoading.value" class="text-sm text-muted-foreground">
          Checking delete password...
        </p>
        <template v-else-if="hasDeletePasswordQuery.isError.value">
          <p class="text-sm text-destructive" data-testid="delete-error">
            Could not check delete password status.
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" @click="closeDelete">Cancel</Button>
          </DialogFooter>
        </template>
        <template v-else-if="hasDeletePasswordQuery.data.value === false">
          <p class="text-sm text-destructive" data-testid="delete-password-missing">
            Set a delete password in Settings before deleting entries.
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" @click="closeDelete">Cancel</Button>
            <Button
              type="button"
              data-testid="delete-open-settings"
              @click="openSettingsForPassword"
            >
              Open Settings
            </Button>
          </DialogFooter>
        </template>
        <form v-else class="space-y-3" @submit.prevent="confirmDelete">
          <div class="grid gap-1.5">
            <Label for="delete-password-input">Delete password</Label>
            <Input
              id="delete-password-input"
              v-model="deletePassword"
              type="password"
              autocomplete="off"
              autofocus
              placeholder="Enter delete password"
              data-testid="delete-password-input"
            />
          </div>
          <p v-if="deleteError" class="text-sm text-destructive" data-testid="delete-error">
            {{ deleteError }}
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" @click="closeDelete">Cancel</Button>
            <Button
              type="submit"
              variant="destructive"
              data-testid="delete-confirm"
              :disabled="deletePending || !deletePassword"
            >
              Delete
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>
</template>
