<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Banknote, FileSignature, Save, Trash2, Truck } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle
} from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import GoodsCart from '@/components/transaction/GoodsCart.vue'
import { emptyCartLine, type CartLine } from '@/components/transaction/cart-line'
import CustomerSelect from '@/components/customer/CustomerSelect.vue'
import ProductDialog from '@/components/product/ProductDialog.vue'
import { useCreateProduct, useProductsQuery } from '@/queries/products'
import { useSettingsQuery } from '@/queries/operations'
import {
  fetchDraft,
  fetchTransaction,
  useClearDraft,
  useCreatePurchase,
  useEditPurchase,
  useSavePurchaseDraft
} from '@/queries/transactions'
import {
  grandTotal,
  lineTotal,
  validatePurchase,
  type LineProductLookup
} from '@domain/transaction-rules'
import { validatePurchaseDraftCounterparty, type PurchaseDraftPayload } from '@domain/draft'
import NumericField from '@/components/NumericField.vue'
import { formatRupees } from '@/lib/format'
import { formatMoneyDomain } from '@/lib/numeric-field'
import { useSubmitLock } from '@/lib/submit-lock'
import { userFacingError } from '@/lib/utils'
import { normalizeWalkin, type CreatePurchaseInput, type SaleMode } from '@domain/transaction'
import type { CreateProductInput } from '@domain/types'

const route = useRoute()
const router = useRouter()
const editId = computed(() => (typeof route.query.edit === 'string' ? route.query.edit : null))
const resumeDraftQuery = computed(() =>
  typeof route.query.draft === 'string' ? Number(route.query.draft) : null
)

/** Mode from first-screen entry point (`?mode=cash|credit`). Edit/Draft hydrate override. */
function modeFromQuery(): SaleMode | null {
  const m = route.query.mode
  if (m === 'cash' || m === 'credit') return m
  return null
}

const { data: products } = useProductsQuery()
const { data: settings } = useSettingsQuery()
const createProduct = useCreateProduct()
const createPurchase = useCreatePurchase()
const editPurchase = useEditPurchase()
const savePurchaseDraft = useSavePurchaseDraft()
const clearDraftMut = useClearDraft()

/** When set, this cart is a parked Draft (resume or after Save). Not used on Edit Purchase. */
const activeDraftId = ref<number | null>(null)
/** Id already applied into the cart — prevents query re-fires from wiping dirty edits. */
const draftHydratedId = ref<number | null>(null)

const counterpartyMode = ref<'customer' | 'walkin'>('customer')
const customerId = ref<number | null>(null)
const walkinName = ref('')
const walkinPlace = ref('')
const walkinPhone = ref('')

// Cash or Credit is pre-chosen on the first screen (query `mode`) or hydrated from
// Edit / Draft. The in-cart toggle can still flip it. null only while Edit/Draft load.
const mode = ref<SaleMode | null>(
  editId.value || resumeDraftQuery.value != null ? null : (modeFromQuery() ?? 'cash')
)
// New cart: one blank goods row so the cashier can type immediately (no Add Line).
// Edit / Draft start empty and hydrate; do not reseed if the blank is removed.
const lines = ref<CartLine[]>(
  editId.value || resumeDraftQuery.value != null ? [] : [emptyCartLine()]
)
const goodsCart = ref<InstanceType<typeof GoodsCart> | null>(null)
const additionalCharges = ref<number | null>(null)
const upiCollected = ref<number | null>(null)
const remarks = ref('')
const error = ref<string | null>(null)
const editLoading = ref(false)
const editRefused = ref(false)
const submitLock = useSubmitLock()
const actionsDisabled = computed(
  () => submitLock.locked.value || editLoading.value || editRefused.value
)

const productDialogOpen = ref(false)
const productDialogError = ref<string | null>(null)
/** Synchronous double-submit guard (TanStack Query's isPending flips asynchronously). */
let creatingProduct = false
/** Row index whose Qty input takes focus once ProductDialog finishes closing. */
let pendingFocusQtyIndex: number | null = null

function openAddProduct(): void {
  if (actionsDisabled.value) return
  pendingFocusQtyIndex = null
  productDialogError.value = null
  productDialogOpen.value = true
}

function onProductDialogOpenChange(open: boolean): void {
  productDialogOpen.value = open
  if (!open) productDialogError.value = null
}

function onProductCreate(input: CreateProductInput): void {
  if (creatingProduct || !productDialogOpen.value) return
  creatingProduct = true
  productDialogError.value = null
  createProduct.mutate(input, {
    onSuccess: (created) => {
      const index = goodsCart.value?.selectCreatedProduct(created) ?? null
      if (productDialogOpen.value) {
        pendingFocusQtyIndex = index
        productDialogOpen.value = false
      } else if (index != null) {
        goodsCart.value?.focusQty(index)
      }
    },
    onError: (err) => {
      const msg = userFacingError(err, 'Could not add Product')
      if (productDialogOpen.value) {
        productDialogError.value = msg
      } else {
        error.value = msg
      }
    },
    onSettled: () => {
      creatingProduct = false
    }
  })
}

function onProductDialogCloseAutoFocus(event: Event): void {
  if (pendingFocusQtyIndex == null) return
  const index = pendingFocusQtyIndex
  pendingFocusQtyIndex = null
  event.preventDefault()
  goodsCart.value?.focusQty(index)
}

// Customer Master pick → first product line only when that line is still empty.
watch(customerId, (id) => {
  if (id != null) goodsCart.value?.ensureLineAndFocusProduct()
})

const productList = computed(() => products.value ?? [])
const bagTypes = computed(() => settings.value?.bagTypes ?? [25_000, 30_000, 50_000])

const isCredit = computed(() => mode.value === 'credit')

const shellTint = computed(() => {
  if (mode.value === 'cash') return 'bg-emerald-50/60 dark:bg-emerald-950/20'
  if (mode.value === 'credit') return 'bg-amber-50/60 dark:bg-amber-950/20'
  return ''
})

const cardAccent = computed(() =>
  isCredit.value
    ? 'border-amber-200 dark:border-amber-900'
    : 'border-emerald-200 dark:border-emerald-900'
)

const finishTint = computed(() =>
  isCredit.value
    ? 'bg-amber-600 text-white hover:bg-amber-700'
    : 'bg-emerald-600 text-white hover:bg-emerald-700'
)

function segmentClass(m: SaleMode): string {
  const base =
    'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors'
  if (mode.value !== m) return `${base} text-muted-foreground hover:text-foreground`
  return m === 'cash' ? `${base} bg-emerald-600 text-white` : `${base} bg-amber-600 text-white`
}

const productLookup = computed(() => {
  const map = new Map<number, LineProductLookup>()
  for (const p of productList.value) map.set(p.id, { defaultBagSizeG: p.defaultBagSizeG })
  return map
})

const total = computed(() => {
  const lineTotals = lines.value.map((l) => {
    if (!l.productId || !l.qty) return 0
    return lineTotal({
      isLoose: l.isLoose,
      qty: l.qty,
      bagSizeG: l.bagSizeG,
      quintalRate: l.quintalRate,
      perKgRate: l.perKgRate
    })
  })
  return grandTotal(lineTotals, 0, additionalCharges.value ?? 0)
})

// Cashier types UPI paid; cash paid is the remainder of the total.
const cashDue = computed(() => Math.max(total.value - (upiCollected.value ?? 0), 0))

function buildInput(m: SaleMode): CreatePurchaseInput {
  return {
    mode: m,
    customerId: counterpartyMode.value === 'customer' ? customerId.value : null,
    walkin:
      counterpartyMode.value === 'walkin'
        ? normalizeWalkin({
            name: walkinName.value,
            place: walkinPlace.value,
            phone: walkinPhone.value.trim() || null
          })
        : null,
    lines: lines.value
      .filter((l) => l.productId != null)
      .map((l) => ({
        productId: l.productId as number,
        isLoose: l.isLoose,
        bagSizeG: l.bagSizeG,
        quintalRate: l.quintalRate,
        perKgRate: l.perKgRate,
        qty: l.qty ?? 0
      })),
    additionalCharges: additionalCharges.value ?? 0,
    cashCollected: m === 'cash' ? cashDue.value : 0,
    upiCollected: m === 'cash' ? (upiCollected.value ?? 0) : 0,
    remarks: remarks.value.trim() || null,
    clientRequestId: submitLock.clientRequestId.value,
    draftId: editId.value ? null : activeDraftId.value
  }
}

function buildDraftPayload(m: SaleMode): PurchaseDraftPayload {
  return {
    mode: m,
    counterpartyMode: counterpartyMode.value,
    customerId: counterpartyMode.value === 'customer' ? customerId.value : null,
    walkinName: walkinName.value,
    walkinPlace: walkinPlace.value,
    walkinPhone: walkinPhone.value,
    lines: lines.value.map((l) => ({
      productId: l.productId,
      isLoose: l.isLoose,
      bagSizeG: l.bagSizeG,
      quintalRate: l.quintalRate,
      perKgRate: l.perKgRate,
      qty: l.qty
    })),
    additionalCharges: additionalCharges.value,
    upiCollected: upiCollected.value,
    remarks: remarks.value
  }
}

function applyDraftPayload(payload: PurchaseDraftPayload): void {
  mode.value = payload.mode
  counterpartyMode.value = payload.counterpartyMode
  customerId.value = payload.customerId
  walkinName.value = payload.walkinName
  walkinPlace.value = payload.walkinPlace
  walkinPhone.value = payload.walkinPhone
  lines.value = payload.lines.map((l) => ({ ...l }))
  additionalCharges.value = payload.additionalCharges
  upiCollected.value = payload.upiCollected
  remarks.value = payload.remarks
}

function saveDraft(): void {
  const m = mode.value
  if (!m || editId.value || actionsDisabled.value) return
  error.value = null
  const payload = buildDraftPayload(m)
  const reason = validatePurchaseDraftCounterparty(payload)
  if (reason) {
    error.value = reason
    return
  }
  if (!submitLock.begin()) return
  savePurchaseDraft.mutate(
    { id: activeDraftId.value, payload },
    {
      onSuccess: () => {
        submitLock.markCommitted()
        // Parked — leave the cart so the cashier can start other counter work from Home.
        void router.push('/')
      },
      onError: (err) => {
        submitLock.release()
        error.value = userFacingError(err, 'Could not save Draft')
      }
    }
  )
}

function clearActiveDraft(): void {
  if (actionsDisabled.value) return
  error.value = null
  const id = activeDraftId.value
  if (id == null) return
  if (!submitLock.begin()) return
  clearDraftMut.mutate(id, {
    onSuccess: () => {
      submitLock.markCommitted()
      activeDraftId.value = null
      draftHydratedId.value = null
      void router.push('/')
    },
    onError: (err) => {
      submitLock.release()
      error.value = userFacingError(err, 'Could not clear Draft')
    }
  })
}

/** After a successful Purchase (Draft already dropped atomically in SQLite), return Home. */
function onPurchaseCommitted(): void {
  submitLock.markCommitted()
  activeDraftId.value = null
  draftHydratedId.value = null
  void router.push('/')
}

function finish(): void {
  const m = mode.value
  if (!m || actionsDisabled.value) return
  error.value = null
  const input = buildInput(m)
  const reason = validatePurchase(input.lines, productLookup.value)
  if (reason) {
    error.value = reason
    return
  }
  if (!submitLock.begin()) return
  const onError = (err: Error): void => {
    submitLock.release()
    error.value = userFacingError(err, 'Could not record Purchase')
  }
  if (editId.value) {
    editPurchase.mutate({ id: editId.value, input }, { onSuccess: onPurchaseCommitted, onError })
  } else {
    createPurchase.mutate(input, { onSuccess: onPurchaseCommitted, onError })
  }
}

// Prefill when editing an existing Purchase.
watch(
  editId,
  async () => {
    if (!editId.value || lines.value.length > 0 || editRefused.value || editLoading.value) return
    editLoading.value = true
    try {
      const txn = await fetchTransaction(editId.value)
      if (!txn || txn.type !== 'PU') {
        editRefused.value = true
        error.value = 'This Purchase cannot be edited.'
        return
      }
      mode.value = txn.saleMode ?? 'cash'
      counterpartyMode.value =
        txn.customerId != null ? 'customer' : txn.walkinName ? 'walkin' : 'customer'
      customerId.value = txn.customerId
      walkinName.value = txn.walkinName ?? ''
      walkinPlace.value = txn.walkinPlace ?? ''
      walkinPhone.value = txn.walkinPhone ?? ''
      additionalCharges.value = txn.additionalCharges || null
      upiCollected.value = txn.upiOut || null
      remarks.value = txn.remarks ?? ''
      lines.value = txn.lines.map((l) => ({
        productId: l.productId,
        isLoose: l.isLoose,
        bagSizeG: l.bagSizeG,
        quintalRate: l.quintalRate,
        perKgRate: l.perKgRate,
        qty: l.qty
      }))
      if (txn.voided) {
        editRefused.value = true
        error.value = 'Already-voided Purchases cannot be edited.'
      }
    } finally {
      editLoading.value = false
    }
  },
  { immediate: true }
)

// Resume a Purchase Draft — replaces any open cart without auto-save or a conflict dialog.
watch(
  resumeDraftQuery,
  async (id) => {
    if (editId.value || id == null || Number.isNaN(id) || draftHydratedId.value === id) return
    const draft = await fetchDraft(id)
    if (!draft || draft.type !== 'PU') {
      error.value = 'Draft not found'
      return
    }
    applyDraftPayload(draft.payload)
    submitLock.reset()
    activeDraftId.value = draft.id
    draftHydratedId.value = draft.id
    error.value = null
  },
  { immediate: true }
)
</script>

<template>
  <div
    class="min-h-full transition-colors"
    :class="shellTint"
    :data-mode="mode ?? 'unset'"
    data-testid="purchase-page"
  >
    <div class="mx-auto flex w-full max-w-4xl flex-col gap-6 px-6 py-8">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-3">
          <Truck class="size-6" />
          <h1 class="text-2xl font-semibold tracking-tight">
            {{
              editId ? 'Edit Purchase' : activeDraftId != null ? 'Purchase Draft' : 'New Purchase'
            }}
          </h1>
        </div>

        <!-- Mode pre-chosen from Home; stays flippable mid-cart -->
        <div
          v-if="mode"
          class="inline-flex items-center rounded-lg border bg-background p-1"
          role="group"
          aria-label="Purchase mode"
          data-testid="purchase-mode"
        >
          <button
            type="button"
            :class="segmentClass('cash')"
            data-testid="purchase-mode-cash"
            @click="mode = 'cash'"
          >
            <Banknote class="size-4" />
            Cash
          </button>
          <button
            type="button"
            :class="segmentClass('credit')"
            data-testid="purchase-mode-credit"
            @click="mode = 'credit'"
          >
            <FileSignature class="size-4" />
            Credit
          </button>
        </div>
      </div>

      <p v-if="!mode && error" class="text-sm text-destructive" data-testid="purchase-error">
        {{ error }}
      </p>

      <!-- The workspace: three cards that adapt to the chosen mode -->
      <template v-if="mode">
        <Card :class="cardAccent" data-testid="purchase-supplier-card">
          <CardHeader>
            <CardTitle>Supplier</CardTitle>
            <CardDescription>
              A Customer Master entry, or a walk-in supplier captured on the Purchase itself.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div class="space-y-4">
              <!-- Row 1: mode selector alone so Place/Phone never orphan it mid-row -->
              <div class="grid gap-2">
                <Label>Supplier</Label>
                <Select v-model="counterpartyMode">
                  <SelectTrigger class="w-[180px]" data-testid="purchase-counterparty-mode">
                    <SelectValue />
                  </SelectTrigger>
                  <!-- Don't restore focus to this trigger — the supplier/walk-in field auto-focuses. -->
                  <SelectContent @close-auto-focus.prevent>
                    <SelectItem value="customer">Customer Master</SelectItem>
                    <SelectItem value="walkin">Walk in</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <!-- Row 2: master picker or walk-in fields -->
              <CustomerSelect
                v-if="counterpartyMode === 'customer'"
                v-model="customerId"
                :auto-focus="true"
                test-id="purchase-customer"
                label="Select supplier"
              />

              <div v-else class="flex flex-wrap items-end gap-4">
                <div class="grid gap-2">
                  <Label>Name</Label>
                  <Input
                    v-model="walkinName"
                    placeholder="Optional"
                    autofocus
                    data-testid="purchase-walkin-name"
                  />
                </div>
                <div class="grid gap-2">
                  <Label>Place</Label>
                  <Input
                    v-model="walkinPlace"
                    placeholder="Optional"
                    data-testid="purchase-walkin-place"
                  />
                </div>
                <div class="grid gap-2">
                  <Label>Phone</Label>
                  <Input v-model="walkinPhone" placeholder="Optional" />
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card :class="cardAccent" data-testid="purchase-goods-card">
          <CardHeader>
            <CardTitle>Goods</CardTitle>
          </CardHeader>
          <CardContent>
            <GoodsCart
              ref="goodsCart"
              v-model="lines"
              :products="productList"
              :bag-types="bagTypes"
              allow-add-product
              :add-product-disabled="actionsDisabled"
              @add-product="openAddProduct"
            />
          </CardContent>
        </Card>

        <Card :class="cardAccent" data-testid="purchase-settle-card">
          <CardHeader>
            <CardTitle>Settle</CardTitle>
            <CardDescription>
              {{
                isCredit
                  ? 'Nothing is paid today — goods received on credit; settle later via a Payment.'
                  : 'The cashier types UPI; cash covers the rest of the total.'
              }}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div class="grid gap-4 sm:grid-cols-2">
              <div class="grid max-w-xs gap-2">
                <Label>Additional Charges</Label>
                <NumericField
                  mode="money"
                  :model-value="additionalCharges"
                  placeholder="0"
                  test-id="purchase-additional"
                  @update:model-value="additionalCharges = $event"
                />
              </div>

              <div v-if="!isCredit" class="grid grid-cols-2 gap-2">
                <div class="grid gap-2">
                  <Label>UPI</Label>
                  <NumericField
                    mode="money"
                    :model-value="upiCollected"
                    placeholder="0"
                    test-id="purchase-upi"
                    @update:model-value="upiCollected = $event"
                  />
                </div>
                <div class="grid gap-2">
                  <Label>Cash (auto)</Label>
                  <Input
                    :model-value="formatMoneyDomain(cashDue)"
                    type="text"
                    disabled
                    class="tabular-nums"
                    data-testid="purchase-cash"
                  />
                </div>
              </div>
            </div>

            <div class="mt-4 grid gap-2">
              <Label for="purchase-remarks">Remarks</Label>
              <Input
                id="purchase-remarks"
                v-model="remarks"
                placeholder="Optional"
                data-testid="purchase-remarks"
              />
            </div>
          </CardContent>
          <CardFooter class="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <div>
              <p class="text-sm text-muted-foreground">Total cost</p>
              <p class="text-2xl font-semibold tabular-nums" data-testid="purchase-total">
                {{ formatRupees(total) }}
              </p>
            </div>
            <div class="flex flex-wrap items-center justify-end gap-3">
              <p v-if="error" class="text-sm text-destructive" data-testid="purchase-error">
                {{ error }}
              </p>
              <template v-if="!editId">
                <Button
                  variant="outline"
                  type="button"
                  data-testid="purchase-save-draft"
                  :disabled="actionsDisabled"
                  @click="saveDraft"
                >
                  <Save class="mr-2 size-4" />
                  {{ activeDraftId != null ? 'Update Draft' : 'Save Draft' }}
                </Button>
                <Button
                  v-if="activeDraftId != null"
                  variant="outline"
                  type="button"
                  data-testid="purchase-clear-draft"
                  :disabled="actionsDisabled"
                  @click="clearActiveDraft"
                >
                  <Trash2 class="mr-2 size-4" />
                  Clear Draft
                </Button>
              </template>
              <Button
                type="button"
                size="lg"
                :class="finishTint"
                data-testid="purchase-finish"
                :disabled="actionsDisabled"
                @click="finish"
              >
                {{ isCredit ? 'Record — Credit' : 'Record — Cash' }}
              </Button>
            </div>
          </CardFooter>
        </Card>
      </template>

      <ProductDialog
        :open="productDialogOpen"
        :product="null"
        :error="productDialogError"
        @update:open="onProductDialogOpenChange"
        @create="onProductCreate"
        @close-auto-focus="onProductDialogCloseAutoFocus"
      />
    </div>
  </div>
</template>
