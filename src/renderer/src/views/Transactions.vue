<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowLeft, History, Pencil, Search, Trash2, X } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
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
import { dayListRow, MONEY_COLUMNS, relatedRows, type DayListRow } from '@/lib/day-list'
import { useCancelJournal, useDayEntriesQuery } from '@/queries/journals'
import { formatRupees } from '@/lib/format'
import { txnEditPath } from '@/lib/txn-edit'
import { userFacingError } from '@/lib/utils'
import { summariseDrawer, type Txn } from '@domain/transaction'
import { txnsFromDayEntries, type Journal } from '@domain/journal'

const router = useRouter()
const { data: entries, isLoading } = useDayEntriesQuery()
const cancelJournal = useCancelJournal()
const rows = computed(() => (entries.value ?? []).map(dayListRow))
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

function clearFilters(): void {
  type.value = 'all'
  party.value = ''
}

function showRelated(row: DayListRow): void {
  if (row.hasEdits && !related.value) related.value = row
}

const pendingDelete = ref<Journal | null>(null)
const deleteError = ref<string | null>(null)

function editTxn(t: Txn): void {
  void router.push(txnEditPath(t))
}

function editJournal(j: Journal): void {
  void router.push({ path: '/journal', query: { edit: String(j.id) } })
}

function requestDelete(j: Journal): void {
  deleteError.value = null
  pendingDelete.value = j
}

function closeDelete(): void {
  pendingDelete.value = null
  deleteError.value = null
}

function confirmDelete(): void {
  const j = pendingDelete.value
  if (!j) return
  cancelJournal.mutate(j.id, {
    onSuccess: () => closeDelete(),
    onError: (err) => {
      deleteError.value = userFacingError(err, 'Could not delete Journal')
    }
  })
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
        Totals include only live transactions shown below.
      </p>
    </div>

    <!-- Drawer summary -->
    <div class="grid gap-3 sm:grid-cols-2 md:grid-cols-4" data-testid="drawer-summary">
      <div class="rounded-md border p-3">
        <p class="text-xs uppercase text-muted-foreground">Cash net</p>
        <p class="text-xl font-semibold tabular-nums">{{ formatRupees(drawer.cashNet) }}</p>
      </div>
      <div class="rounded-md border p-3">
        <p class="text-xs uppercase text-muted-foreground">UPI net</p>
        <p class="text-xl font-semibold tabular-nums">{{ formatRupees(drawer.upiNet) }}</p>
      </div>
      <div class="rounded-md border p-3">
        <p class="text-xs uppercase text-muted-foreground">Credit Sales</p>
        <p class="text-xl font-semibold tabular-nums">{{ formatRupees(drawer.creditSales) }}</p>
      </div>
      <div class="rounded-md border p-3">
        <p class="text-xs uppercase text-muted-foreground">Credit Purchases</p>
        <p class="text-xl font-semibold tabular-nums">{{ formatRupees(drawer.creditPurchases) }}</p>
      </div>
    </div>

    <div class="space-y-3">
      <div class="flex flex-wrap items-center gap-3">
        <template v-if="related">
          <Button variant="outline" @click="related = null"> <ArrowLeft /> Back to list </Button>
          <span class="text-sm font-medium">
            Related transactions · {{ related.type }} {{ related.serial }}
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
                  :aria-label="`Show related transactions for ${row.type} ${row.serial}`"
                  title="Show related transactions (right-click row)"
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
                  <Button
                    v-if="row.entry.kind === 'txn'"
                    variant="ghost"
                    size="icon-sm"
                    data-testid="txn-edit"
                    :aria-label="`Edit ${row.type} ${row.serial}`"
                    @click="editTxn(row.entry.txn)"
                  >
                    <Pencil />
                  </Button>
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
                      @click="requestDelete(row.entry.journal)"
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
      <DialogContent data-testid="journal-delete-dialog">
        <DialogHeader>
          <DialogTitle>Delete Journal?</DialogTitle>
          <DialogDescription>
            This voids the Journal without a replacement. It stays on today's list until Rollover.
          </DialogDescription>
        </DialogHeader>
        <p v-if="deleteError" class="text-sm text-destructive">{{ deleteError }}</p>
        <DialogFooter>
          <Button variant="outline" @click="closeDelete">Cancel</Button>
          <Button
            data-testid="journal-delete-confirm"
            :disabled="cancelJournal.isPending.value"
            @click="confirmDelete"
          >
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
