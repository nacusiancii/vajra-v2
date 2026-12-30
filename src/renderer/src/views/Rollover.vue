<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { Check, Download, RefreshCcw } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table'
import { useDraftsQuery, useTransactionsQuery } from '@/queries/transactions'
import { useDayEntriesQuery } from '@/queries/journals'
import {
  lastEodExport,
  useInventoryQuery,
  useBusinessDayQuery,
  useApproveRollover,
  useExportEodReport,
  useUpdateOpenBusinessDayStartDate
} from '@/queries/operations'
import { showToast } from '@/lib/toast'
import { formatDayLong, formatRupees, formatStockQty } from '@/lib/format'
import { userFacingError } from '@/lib/utils'
import { canApproveRollover, summariseDrawer } from '@domain/transaction'
import { hasInventoryActivity } from '@domain/inventory'
import {
  localToday,
  minNextBusinessDayStartDate,
  preselectNextBusinessDayStartDate,
  validateNextBusinessDayStartDate
} from '@domain/business-day'

/**
 * Rollover in three steps, in the order the shopkeeper does them:
 * 1. Export the End of Day Report (repeat after any late entry).
 * 2. Check the day: money, stock (shortfalls in red), Drafts that will be dropped.
 * 3. Start the next Business Day (date preselected; change only when needed).
 */

const router = useRouter()
const { data: day } = useBusinessDayQuery()
const { data: transactions } = useTransactionsQuery()
const {
  data: inventory,
  isLoading: inventoryLoading,
  isError: inventoryError
} = useInventoryQuery()
const { data: drafts } = useDraftsQuery()
const { data: dayEntries, isLoading: dayEntriesLoading } = useDayEntriesQuery()
const approveRollover = useApproveRollover()
const updateOpenStartDate = useUpdateOpenBusinessDayStartDate()
const exportEod = useExportEodReport()

const confirmOpen = ref(false)
const exporting = ref(false)
const nextStartDate = ref('')
const changingNextDate = ref(false)
const editStartDate = ref('')
const editingStartDate = ref(false)
const editDateError = ref<string | null>(null)

const today = localToday()

const txns = computed(() => transactions.value ?? [])
const inv = computed(() => inventory.value ?? [])
const activeInventory = computed(() => inv.value.filter(hasInventoryActivity))
const draftList = computed(() => drafts.value ?? [])
const drawer = computed(() => summariseDrawer(txns.value))
const shortfalls = computed(() => inv.value.filter((r) => r.closing < 0))

const exportFresh = computed(() => (day.value ? canApproveRollover(day.value) : false))
/** Ledger changes (new entries or edits) since the last export; 0 when never exported. */
const changesSinceExport = computed(() => {
  const d = day.value
  if (!d || d.lastExportGeneration === null) return 0
  return d.ledgerGeneration - d.lastExportGeneration
})
const exportedAt = computed(() =>
  lastEodExport.value && exportFresh.value
    ? lastEodExport.value.at.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
    : null
)
const exportedFile = computed(() => {
  const p = lastEodExport.value?.path
  if (!p) return null
  const parts = p.split(/[/\\]/).filter(Boolean)
  return parts.slice(-2).join('/')
})

const dateMin = computed(() =>
  day.value ? minNextBusinessDayStartDate(day.value.startDate, today) : today
)

const dateValidation = computed(() => {
  if (!day.value || !nextStartDate.value) {
    return { ok: false as const, reason: 'Choose the next Business Day date.' }
  }
  return validateNextBusinessDayStartDate(nextStartDate.value, day.value.startDate, today)
})

const canApprove = computed(
  () => exportFresh.value && dateValidation.value.ok && !approveRollover.isPending.value
)

const hasJournal = computed(() => (dayEntries.value ?? []).some((e) => e.kind === 'journal'))

/** The open day's own date may be corrected only before anything is recorded on it. */
const canEditStartDate = computed(
  () => !dayEntriesLoading.value && txns.value.length === 0 && !hasJournal.value
)

watch(
  () => day.value?.startDate,
  (startDate) => {
    if (!startDate) return
    nextStartDate.value = preselectNextBusinessDayStartDate(startDate, today)
    editStartDate.value = startDate
    changingNextDate.value = false
  },
  { immediate: true }
)

function bags(row: { defaultBagSizeG: number }, g: number): string {
  return formatStockQty(g, row.defaultBagSizeG)
}

async function exportReport(): Promise<void> {
  if (!day.value || exporting.value) return
  exporting.value = true
  try {
    const result = await exportEod.mutateAsync({
      day: day.value,
      txns: txns.value,
      inventory: inv.value
    })
    if (result.ok) {
      showToast(`Exported to ${exportedFile.value ?? result.path}`, 'success')
    } else {
      showToast(result.error || 'Export failed', 'error')
    }
  } finally {
    exporting.value = false
  }
}

function saveStartDate(): void {
  editDateError.value = null
  if (draftList.value.length > 0) {
    editDateError.value = 'Clear Drafts before changing the Business Day date'
    return
  }
  updateOpenStartDate.mutate(editStartDate.value, {
    onSuccess: () => {
      editingStartDate.value = false
    },
    onError: (err) => {
      editDateError.value = userFacingError(err, 'Could not update Business Day date')
    }
  })
}

function approve(): void {
  if (!canApprove.value) return
  approveRollover.mutate(nextStartDate.value, {
    onSuccess: () => {
      confirmOpen.value = false
      showToast(`Business Day ${formatDayLong(nextStartDate.value)} is open`, 'success')
      void router.push('/')
    }
  })
}
</script>

<template>
  <div class="mx-auto flex w-full max-w-5xl flex-col gap-5 px-6 py-8" data-testid="rollover-page">
    <!-- Title: which day is being closed -->
    <div class="flex items-start gap-3">
      <RefreshCcw class="mt-1 size-6" />
      <div class="flex-1">
        <h1 class="text-2xl font-semibold tracking-tight">
          Close {{ day ? formatDayLong(day.startDate) : '' }}
        </h1>
        <p class="text-sm text-muted-foreground">
          Export the report, check the day, then start the next Business Day.
          <button
            v-if="canEditStartDate && !editingStartDate"
            type="button"
            class="ml-1 underline underline-offset-2 hover:text-foreground"
            data-testid="edit-bizday-date-toggle"
            @click="editingStartDate = true"
          >
            Wrong date for today?
          </button>
        </p>
        <!-- Empty-day correction: only before anything is recorded on this day -->
        <div
          v-if="canEditStartDate && editingStartDate"
          class="mt-3 flex flex-wrap items-end gap-2"
          data-testid="edit-bizday-date-section"
        >
          <div class="flex flex-col gap-1">
            <Label for="edit-bizday-date" class="text-xs">This Business Day's date</Label>
            <Input
              id="edit-bizday-date"
              v-model="editStartDate"
              type="date"
              class="w-44"
              data-testid="edit-bizday-date-input"
              :disabled="updateOpenStartDate.isPending.value"
            />
          </div>
          <Button
            type="button"
            data-testid="edit-bizday-date-save"
            :disabled="
              updateOpenStartDate.isPending.value ||
              !editStartDate ||
              editStartDate === day?.startDate
            "
            @click="saveStartDate"
          >
            Save date
          </Button>
          <Button type="button" variant="ghost" @click="editingStartDate = false">Cancel</Button>
          <p
            v-if="editDateError"
            class="w-full text-sm text-destructive"
            data-testid="edit-bizday-date-error"
          >
            {{ editDateError }}
          </p>
        </div>
      </div>
    </div>

    <!-- Step 1: Export -->
    <section class="rounded-lg border p-4" data-testid="rollover-step-export">
      <div class="flex flex-wrap items-center gap-4">
        <span
          class="flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold"
          :class="exportFresh ? 'bg-green-600 text-white' : 'bg-muted text-foreground'"
        >
          <Check v-if="exportFresh" class="size-4" />
          <template v-else>1</template>
        </span>
        <div class="min-w-0 flex-1">
          <h2 class="font-semibold">Export the End of Day Report</h2>
          <p
            v-if="exportFresh"
            class="text-sm text-green-700 dark:text-green-400"
            data-testid="rollover-export-status"
          >
            Exported{{ exportedAt ? ` at ${exportedAt}` : '' }} — includes every entry so far{{
              exportedFile ? ` (${exportedFile})` : ''
            }}.
          </p>
          <p
            v-else
            class="text-sm text-amber-700 dark:text-amber-400"
            data-testid="rollover-export-gate-info"
            role="status"
          >
            <template v-if="changesSinceExport > 0">
              {{ changesSinceExport }} {{ changesSinceExport === 1 ? 'change' : 'changes' }} since
              the last export — export again before closing the day.
            </template>
            <template v-else>Not exported yet. You can export as often as you like.</template>
          </p>
        </div>
        <Button
          :variant="exportFresh ? 'outline' : 'default'"
          data-testid="eod-export"
          :disabled="exporting"
          @click="exportReport"
        >
          <Download class="mr-2 size-4" />
          {{ exportFresh ? 'Export again' : 'Export report' }}
        </Button>
      </div>
    </section>

    <!-- Step 2: Check the day -->
    <section class="flex flex-col gap-4 rounded-lg border p-4" data-testid="rollover-step-check">
      <div class="flex items-center gap-4">
        <span
          class="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold"
          >2</span
        >
        <div>
          <h2 class="font-semibold">Check the day</h2>
          <p class="text-sm text-muted-foreground">
            Tally the drawer and the stock against the report. Missed a sale? Enter it, then export
            again.
          </p>
        </div>
      </div>

      <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
          <p
            class="mt-0.5 text-xs text-muted-foreground tabular-nums"
            data-testid="rollover-credit-vouchers"
          >
            {{ drawer.creditVoucherCount }}
            {{ drawer.creditVoucherCount === 1 ? 'voucher' : 'vouchers' }}
          </p>
        </div>
        <div class="rounded-md border p-3">
          <p class="text-xs uppercase text-muted-foreground">Credit Purchases</p>
          <p class="text-xl font-semibold tabular-nums">
            {{ formatRupees(drawer.creditPurchases) }}
          </p>
        </div>
      </div>

      <div
        v-if="shortfalls.length > 0"
        class="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-100"
        data-testid="rollover-shortfalls"
      >
        <p class="font-medium">
          {{ shortfalls.length }}
          {{ shortfalls.length === 1 ? 'product is' : 'products are' }} below zero stock
        </p>
        <p class="mt-1">
          <template v-for="(r, i) in shortfalls" :key="r.productId"
            >{{ i > 0 ? ', ' : '' }}<span class="font-medium">{{ r.productName }}</span>
            {{ bags(r, r.closing) }} bags</template
          >. If sold ahead of stock that is still to arrive, it carries into the next day until the
          Purchase is entered.
        </p>
      </div>

      <div
        v-if="draftList.length > 0"
        class="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-100"
        data-testid="rollover-drafts"
      >
        <p class="font-medium">
          {{ draftList.length }} {{ draftList.length === 1 ? 'Draft' : 'Drafts' }} will be discarded
        </p>
        <p class="mt-1">
          {{ draftList.map((d) => d.counterpartyLabel).join(', ') }} — Drafts are not on the report
          and do not carry over.
          <RouterLink to="/" class="underline underline-offset-2">Finish them on Home</RouterLink>
          first if they are real sales.
        </p>
      </div>

      <div class="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Product</TableHead>
              <TableHead class="text-right">Opening</TableHead>
              <TableHead class="text-right">Purchased</TableHead>
              <TableHead class="text-right">Sold</TableHead>
              <TableHead class="text-right">Transfer</TableHead>
              <TableHead class="text-right">Closing → next day</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-if="inventoryLoading">
              <TableCell :colspan="6" class="py-6 text-center text-muted-foreground">
                Loading…
              </TableCell>
            </TableRow>
            <TableRow v-else-if="inventoryError">
              <TableCell :colspan="6" class="py-6 text-center text-destructive" role="alert">
                Could not load stock.
              </TableCell>
            </TableRow>
            <TableRow v-else-if="inv.length === 0">
              <TableCell :colspan="6" class="py-6 text-center text-muted-foreground">
                No products in the catalog.
              </TableCell>
            </TableRow>
            <TableRow v-else-if="activeInventory.length === 0">
              <TableCell :colspan="6" class="py-6 text-center text-muted-foreground">
                No products with stock or movement today.
              </TableCell>
            </TableRow>
            <template v-else>
              <TableRow
                v-for="row in activeInventory"
                :key="row.productId"
                :class="row.closing < 0 ? 'bg-red-50 dark:bg-red-950/30' : ''"
                data-testid="rollover-stock-row"
              >
                <TableCell>{{ row.productName }}</TableCell>
                <TableCell class="text-right tabular-nums">{{ bags(row, row.opening) }}</TableCell>
                <TableCell class="text-right tabular-nums">{{
                  bags(row, row.purchased)
                }}</TableCell>
                <TableCell class="text-right tabular-nums">{{ bags(row, row.sold) }}</TableCell>
                <TableCell class="text-right tabular-nums">{{
                  bags(row, row.transferIn - row.transferOut)
                }}</TableCell>
                <TableCell
                  class="text-right font-semibold tabular-nums"
                  :class="row.closing < 0 ? 'text-red-700 dark:text-red-400' : ''"
                >
                  {{ bags(row, row.closing) }}
                </TableCell>
              </TableRow>
            </template>
          </TableBody>
        </Table>
      </div>
    </section>

    <!-- Step 3: Start the next day -->
    <section class="rounded-lg border p-4" data-testid="rollover-step-approve">
      <div class="flex flex-wrap items-center gap-4">
        <span
          class="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold"
          >3</span
        >
        <div class="min-w-0 flex-1">
          <h2 class="font-semibold">Start the next Business Day</h2>
          <p v-if="!changingNextDate" class="text-sm text-muted-foreground">
            Opens
            <span class="font-medium text-foreground" data-testid="rollover-next-date-label">{{
              formatDayLong(nextStartDate)
            }}</span>
            with the closing stock above.
            <button
              type="button"
              class="ml-1 underline underline-offset-2 hover:text-foreground"
              data-testid="rollover-next-date-change"
              @click="changingNextDate = true"
            >
              Change
            </button>
          </p>
          <div v-else class="mt-1 flex flex-col gap-1">
            <Label for="next-business-day" class="text-xs">Next Business Day</Label>
            <Input
              id="next-business-day"
              v-model="nextStartDate"
              type="date"
              :min="dateMin"
              data-testid="rollover-next-start-date"
              class="w-44"
            />
            <p
              v-if="nextStartDate && !dateValidation.ok"
              class="text-sm text-destructive"
              data-testid="rollover-next-date-error"
            >
              {{ dateValidation.reason }}
            </p>
          </div>
        </div>
        <Button
          size="lg"
          data-testid="rollover-approve-open"
          :disabled="!canApprove"
          @click="confirmOpen = true"
        >
          Close day &amp; start next
        </Button>
      </div>
    </section>

    <Dialog :open="confirmOpen" @update:open="(v) => (confirmOpen = v)">
      <DialogContent data-testid="rollover-confirm">
        <DialogHeader>
          <DialogTitle>Close {{ day ? formatDayLong(day.startDate) : '' }}?</DialogTitle>
          <DialogDescription as="div" class="flex flex-col gap-2">
            <p>
              Today's entries (including Journals) are in the End of Day Report you exported and
              will be cleared from Vajra.
            </p>
            <ul class="list-disc pl-5">
              <li>
                Next Business Day:
                <span class="font-medium tabular-nums" data-testid="rollover-confirm-next-date">{{
                  formatDayLong(nextStartDate)
                }}</span>
              </li>
              <li v-if="shortfalls.length > 0">
                {{ shortfalls.length }}
                {{ shortfalls.length === 1 ? 'product carries' : 'products carry' }} over below zero
              </li>
              <li v-if="draftList.length > 0">
                {{ draftList.length }} {{ draftList.length === 1 ? 'Draft' : 'Drafts' }} will be
                discarded
              </li>
            </ul>
            <p>This cannot be undone.</p>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" @click="confirmOpen = false">Cancel</Button>
          <Button data-testid="rollover-approve-confirm" :disabled="!canApprove" @click="approve">
            Close day &amp; start next
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
