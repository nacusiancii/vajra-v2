<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowRight, RefreshCcw, RotateCcw } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import EntityCombobox, { type ComboboxOption } from '@/components/EntityCombobox.vue'
import NumericField from '@/components/NumericField.vue'
import { useProductsQuery } from '@/queries/products'
import {
  fetchTransaction,
  useCreateStockTransfer,
  useEditStockTransfer
} from '@/queries/transactions'
import {
  lineMassGrams,
  suggestedTransferTargetQty,
  validateTransferLeg,
  type LineProductLookup
} from '@domain/transaction-rules'
import { formatBagKg, formatKgFromG } from '@/lib/format'
import { useSubmitLock } from '@/lib/submit-lock'
import { userFacingError } from '@/lib/utils'
import type { CreateStockTransferInput, TransferLegInput } from '@domain/transaction'

interface LegRow {
  productId: number | null
  bagSizeG: number | null
  qty: number | null
}

const emptyLeg = (): LegRow => ({ productId: null, bagSizeG: null, qty: null })

const route = useRoute()
const router = useRouter()
const editId = computed(() => (typeof route.query.edit === 'string' ? route.query.edit : null))

const { data: products } = useProductsQuery()
const createTransfer = useCreateStockTransfer()
const editTransfer = useEditStockTransfer()

/** One source product out, one target product in. */
const source = ref<LegRow>(emptyLeg())
const target = ref<LegRow>(emptyLeg())
const remarks = ref('')
const error = ref<string | null>(null)
const editLoading = ref(false)
const editRefused = ref(false)
const submitLock = useSubmitLock()
const finishDisabled = computed(
  () => submitLock.locked.value || editLoading.value || editRefused.value
)
/** True after a manual target-qty edit; blocks auto-fill until target product changes. */
const targetQtyDirty = ref(false)
const targetQtySuggested = ref(false)

const productList = computed(() => products.value ?? [])
const productMap = computed(() => new Map(productList.value.map((p) => [p.id, p])))
const productOptions = computed<ComboboxOption[]>(() =>
  productList.value.map((p) => ({
    value: p.id,
    label: p.name,
    hint: formatBagKg(p.defaultBagSizeG)
  }))
)

const productLookup = computed(() => {
  const map = new Map<number, LineProductLookup>()
  for (const p of productList.value) map.set(p.id, { defaultBagSizeG: p.defaultBagSizeG })
  return map
})

function rowMassG(leg: LegRow): number {
  if (!leg.qty || !leg.bagSizeG) return 0
  return lineMassGrams({ isLoose: false, qty: leg.qty, bagSizeG: leg.bagSizeG })
}

const sourceMassG = computed(() => rowMassG(source.value))
const targetMassG = computed(() => rowMassG(target.value))

/** Suggested target bags from current source mass, if computable. */
const suggestedTargetQty = computed(() => {
  const p =
    target.value.productId == null ? undefined : productMap.value.get(target.value.productId)
  if (!p) return null
  return suggestedTransferTargetQty(sourceMassG.value, p.defaultBagSizeG)
})

/** Show re-suggest when a suggestion exists and target qty is not already that value. */
const canResuggestTargetQty = computed(() => {
  const suggested = suggestedTargetQty.value
  if (suggested == null) return false
  return target.value.qty !== suggested
})

function markTargetQtyManual(): void {
  targetQtyDirty.value = true
  targetQtySuggested.value = false
}

function resumeTargetQtySuggestion(): void {
  targetQtyDirty.value = false
  applySuggestedTargetQty()
}

function onProduct(leg: LegRow, value: number | null, side: 'source' | 'target'): void {
  leg.productId = value
  const p = value == null ? undefined : productMap.value.get(value)
  // Stock Transfers always move Default-Bag-Size bags — no per-leg bag choice.
  leg.bagSizeG = p?.defaultBagSizeG ?? null
  if (side === 'target') resumeTargetQtySuggestion()
}

function onQtyCommit(leg: LegRow, value: number | null, side: 'source' | 'target'): void {
  leg.qty = value
  if (side === 'target') markTargetQtyManual()
}

/**
 * Fill target qty as sourceKg ÷ target Default Bag Size.
 * No-op when the cashier has overridden qty or kg is not computable.
 */
function applySuggestedTargetQty(): void {
  if (targetQtyDirty.value) {
    targetQtySuggested.value = false
    return
  }
  const suggested = suggestedTargetQty.value
  if (suggested == null) {
    targetQtySuggested.value = false
    return
  }
  target.value.qty = suggested
  targetQtySuggested.value = true
}

function toLegInput(leg: LegRow): TransferLegInput | null {
  if (leg.productId == null) return null
  return { productId: leg.productId, bagSizeG: leg.bagSizeG, qty: leg.qty ?? 0 }
}

function buildInput(): CreateStockTransferInput {
  const src = toLegInput(source.value)
  const tgt = toLegInput(target.value)
  return {
    source: src ? [src] : [],
    target: tgt ? [tgt] : [],
    remarks: remarks.value.trim() || null,
    clientRequestId: submitLock.clientRequestId.value
  }
}

function finish(): void {
  if (finishDisabled.value) return
  error.value = null
  const input = buildInput()
  if (input.source.length === 0 || input.target.length === 0) {
    error.value = 'A Stock Transfer needs a source and a target product'
    return
  }
  for (const leg of [...input.source, ...input.target]) {
    const reason = validateTransferLeg(leg, productLookup.value.get(leg.productId))
    if (reason) {
      error.value = reason
      return
    }
  }
  if (!submitLock.begin()) return
  const onSuccess = (): void => {
    submitLock.markCommitted()
    void router.push('/')
  }
  const onError = (err: Error): void => {
    submitLock.release()
    error.value = userFacingError(err, 'Could not record Stock Transfer')
  }
  if (editId.value) editTransfer.mutate({ id: editId.value, input }, { onSuccess, onError })
  else createTransfer.mutate(input, { onSuccess, onError })
}

watch(sourceMassG, () => applySuggestedTargetQty())

watch(
  editId,
  async () => {
    submitLock.reset()
    editRefused.value = false
    error.value = null
    if (!editId.value) return
    editLoading.value = true
    try {
      const txn = await fetchTransaction(editId.value)
      if (!txn || txn.type !== 'ST') {
        editRefused.value = true
        error.value = 'This Stock Transfer cannot be edited.'
        return
      }
      // Preserve saved target qty: mark dirty before source write so the watcher cannot overwrite.
      markTargetQtyManual()
      const first = (side: 'source' | 'target'): LegRow => {
        const line = txn.lines.find((l) => l.side === side)
        return line
          ? { productId: line.productId, bagSizeG: line.bagSizeG, qty: line.qty }
          : emptyLeg()
      }
      source.value = first('source')
      target.value = first('target')
      remarks.value = txn.remarks ?? ''
      if (txn.voided) {
        editRefused.value = true
        error.value = 'Already-voided Stock Transfers cannot be edited.'
      }
    } finally {
      editLoading.value = false
    }
  },
  { immediate: true }
)
</script>

<template>
  <div
    class="mx-auto flex w-full max-w-4xl flex-col gap-6 px-6 py-8"
    data-testid="stock-transfer-page"
  >
    <div class="flex items-center gap-3">
      <RefreshCcw class="size-6" />
      <h1 class="text-2xl font-semibold tracking-tight">
        {{ editId ? 'Edit Stock Transfer' : 'New Stock Transfer' }}
      </h1>
    </div>

    <div class="grid gap-6 md:grid-cols-2">
      <div
        v-for="side in [
          { key: 'source' as const, label: 'From (removed)', leg: source, massG: sourceMassG },
          { key: 'target' as const, label: 'To (added)', leg: target, massG: targetMassG }
        ]"
        :key="side.key"
        class="space-y-3 rounded-md border p-4"
        :data-testid="`transfer-${side.key}`"
      >
        <div class="flex items-center justify-between">
          <h2 class="font-semibold">{{ side.label }}</h2>
          <span class="text-sm text-muted-foreground tabular-nums">{{
            formatKgFromG(side.massG)
          }}</span>
        </div>
        <div class="flex flex-wrap items-center gap-2" data-testid="transfer-leg">
          <div class="min-w-[12rem] flex-1">
            <EntityCombobox
              :model-value="side.leg.productId"
              :options="productOptions"
              placeholder="Product"
              search-placeholder="Type a product name…"
              empty-text="No product matches."
              test-id="transfer-product"
              @update:model-value="onProduct(side.leg, $event, side.key)"
            />
          </div>
          <span
            v-if="side.leg.bagSizeG"
            class="w-16 shrink-0 text-center text-sm text-muted-foreground"
            data-testid="transfer-bag"
          >
            {{ formatBagKg(side.leg.bagSizeG) }}
          </span>
          <NumericField
            mode="qty"
            class="w-28 shrink-0"
            :model-value="side.leg.qty"
            placeholder="Qty"
            test-id="transfer-qty"
            @update:model-value="onQtyCommit(side.leg, $event, side.key)"
          />
          <span
            class="w-24 shrink-0 text-right text-sm text-muted-foreground tabular-nums"
            data-testid="transfer-leg-kg"
          >
            {{ rowMassG(side.leg) > 0 ? formatKgFromG(rowMassG(side.leg)) : '' }}
          </span>
        </div>
      </div>
    </div>

    <div class="flex flex-col items-center gap-1 text-sm text-muted-foreground">
      <div class="flex items-center justify-center gap-2">
        <span class="tabular-nums">{{ formatKgFromG(sourceMassG) }}</span>
        <ArrowRight class="size-4" />
        <span class="tabular-nums">{{ formatKgFromG(targetMassG) }}</span>
        <span
          v-if="sourceMassG !== targetMassG && (sourceMassG || targetMassG)"
          class="text-amber-600"
        >
          (yield difference {{ formatKgFromG(targetMassG - sourceMassG) }})
        </span>
        <TooltipProvider v-if="canResuggestTargetQty" :delay-duration="300">
          <Tooltip>
            <TooltipTrigger as-child>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                class="size-8 shrink-0"
                data-testid="transfer-resuggest"
                aria-label="Re-suggest target quantity from source kg"
                @click="resumeTargetQtySuggestion"
              >
                <RotateCcw class="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Re-suggest target qty from source kg</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
      <p v-if="targetQtySuggested" class="text-xs" data-testid="transfer-qty-suggested">
        Target qty suggested from source kg — edit to set a yield difference.
      </p>
    </div>

    <div class="grid gap-2">
      <Label for="transfer-remarks">Remarks</Label>
      <Input
        id="transfer-remarks"
        v-model="remarks"
        placeholder="Optional"
        data-testid="transfer-remarks"
      />
    </div>

    <div class="flex items-center justify-between border-t pt-4">
      <p v-if="error" class="text-sm text-destructive" data-testid="transfer-error">{{ error }}</p>
      <span v-else></span>
      <Button
        type="button"
        size="lg"
        data-testid="transfer-finish"
        :disabled="finishDisabled"
        @click="finish"
      >
        Record Transfer
      </Button>
    </div>
  </div>
</template>
