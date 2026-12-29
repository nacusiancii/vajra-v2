<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import SalePrintActions from './SalePrintActions.vue'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter
} from '@/components/ui/dialog'
import { Checkbox } from '@/components/ui/checkbox'
import { Badge } from '@/components/ui/badge'
import { printedTxnSerial, type Txn } from '@domain/transaction'
import CreditVoucherPreview, { type VoucherLine } from './CreditVoucherPreview.vue'
import CreditVoucherSheet from './CreditVoucherSheet.vue'
import QuotationSheet from './QuotationSheet.vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    txn: Txn | null
    /** When true the slip would be hand-copied (Printerless Mode, ADR-0008). */
    printerless: boolean
    printerName: string
    commit: () => Promise<void>
    companyName: string
    /** Business Day date as YYYY-MM-DD (voucher face). */
    date: string
    /**
     * Customer-facing counterparty name (ADR-0003): bilingual `English / Telugu`
     * when Telugu is set, else English; walk-in English as stored on the Sale.
     */
    customerName?: string
    /** Customer-facing place (ADR-0003) — Telugu when set, else English. */
    place?: string
    phone?: string
    /**
     * productId → customer-face product name (bilingual `English / Telugu` when
     * Telugu is set, else English).
     */
    productFaceNames?: Record<number, string>
    /**
     * Print the Sale Invoice. Default on — invoice is helper paper; voucher always prints.
     */
    printInvoice?: boolean
    /**
     * Second invoice copy (business + customer). Default off on Credit finish (design #132).
     */
    printTwoCopies?: boolean
    /** Shop UPI ID for the voucher QR (Settings); no QR when blank. */
    upiId?: string
    /** Voucher interest clause: paise per ₹100 per month (Settings). */
    interestPaisePer100?: number
  }>(),
  {
    customerName: '',
    place: '',
    phone: '',
    productFaceNames: () => ({}),
    printInvoice: true,
    printTwoCopies: false,
    upiId: '',
    interestPaisePer100: 200
  }
)

const emit = defineEmits<{
  'update:open': [value: boolean]
  'update:printInvoice': [value: boolean]
  'update:printTwoCopies': [value: boolean]
}>()

const showVoucherBack = ref(false)

const started = ref(false)
watch(
  () => props.open,
  () => {
    showVoucherBack.value = false
    started.value = false
  }
)

const quotationCopies = computed(() => (props.printTwoCopies ? 2 : 1))
const printedId = computed(() => (props.txn ? printedTxnSerial(props.txn) : null))

/** What Done will print, in one line. */
const printSummary = computed(() => {
  if (!props.printInvoice) return 'Prints: voucher only'
  return `Prints: voucher + Quotation (${props.printTwoCopies ? '2 copies' : '1 copy'})`
})

function lineProductName(productId: number, englishName: string): string {
  return props.productFaceNames[productId] || englishName
}

/** Voucher lines from the Sale preview (same cart as the invoice). */
const voucherLines = computed<VoucherLine[]>(() => {
  const t = props.txn
  if (!t) return []
  return t.lines.map((l) => ({
    productName: lineProductName(l.productId, l.productName),
    isLoose: l.isLoose,
    qty: l.qty,
    bagSizeG: l.bagSizeG,
    quintalRate: l.quintalRate,
    perKgRate: l.perKgRate,
    lineTotal: l.lineTotal
  }))
})

function setPrintInvoice(v: boolean | 'indeterminate'): void {
  const on = v === true
  emit('update:printInvoice', on)
  if (!on) emit('update:printTwoCopies', false)
}

function setPrintTwoCopies(v: boolean | 'indeterminate'): void {
  if (!props.printInvoice) return
  emit('update:printTwoCopies', v === true)
}
</script>

<template>
  <Dialog :open="open" @update:open="$emit('update:open', $event)">
    <DialogContent
      :show-close-button="false"
      class="flex max-h-[92vh] w-full flex-col gap-0 overflow-hidden sm:max-w-[60rem]"
      data-testid="credit-finish-panel"
      @escape-key-down.prevent
      @pointer-down-outside.prevent
      @interact-outside.prevent
    >
      <DialogHeader class="shrink-0 text-left">
        <div class="flex flex-wrap items-center gap-2">
          <DialogTitle class="text-xl">Credit Sale ready</DialogTitle>
          <Badge
            v-if="txn"
            variant="outline"
            class="border-amber-400 font-mono tabular-nums text-amber-800 dark:text-amber-200"
            data-testid="credit-finish-sale-id"
          >
            {{ printedId }}
          </Badge>
        </div>
      </DialogHeader>

      <!-- The Credit Voucher is the paper that matters: show it at full size. -->
      <div v-if="txn" class="mt-4 min-h-0 flex-1 overflow-y-auto">
        <CreditVoucherPreview
          v-model:show-back="showVoucherBack"
          collapsible-back
          :transaction-id="printedId"
          :company-name="companyName"
          :date="date"
          :customer-name="customerName"
          :place="place"
          :phone="phone"
          :lines="voucherLines"
          :loading-charges="txn.loadingCharges"
          :additional-charges="txn.additionalCharges"
          :discount-amount="txn.discountAmount"
          :total="txn.total"
          :upi-id="upiId"
          :interest-paise-per100="interestPaisePer100"
        />
      </div>

      <DialogFooter class="mt-4 shrink-0 items-center gap-3 sm:justify-between">
        <!-- Print queue: the voucher always prints; the Quotation is the cashier's choice. -->
        <div
          v-if="!printerless && !started"
          class="flex flex-wrap items-center gap-x-5 gap-y-2"
          data-testid="credit-finish-print-queue"
        >
          <label class="flex cursor-pointer items-center gap-2">
            <Checkbox
              :model-value="printInvoice"
              data-testid="credit-finish-print-invoice"
              @update:model-value="setPrintInvoice"
            />
            <span class="text-sm font-medium">Print Quotation</span>
          </label>
          <label
            class="flex items-center gap-2"
            :class="printInvoice ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'"
          >
            <Checkbox
              :model-value="printTwoCopies"
              :disabled="!printInvoice"
              data-testid="credit-finish-two-copies"
              @update:model-value="setPrintTwoCopies"
            />
            <span class="text-sm font-medium">Two copies</span>
          </label>
          <span class="text-xs text-muted-foreground" data-testid="slip-copy-count">
            {{ printSummary }}
          </span>
        </div>
        <span v-else />
        <SalePrintActions
          v-if="txn"
          :sale-id="txn.id"
          :printer-name="printerName"
          :printerless="printerless"
          :commit="commit"
          credit
          :quotation="printInvoice"
          @started="started = true"
          v-slot="{ paper }"
        >
          <template v-if="paper === 'quotation'">
            <QuotationSheet
              v-for="n in quotationCopies"
              :key="n"
              :txn="txn"
              :company-name="companyName"
              :date="date"
              :customer-name="customerName"
              :place="place"
              :phone="phone"
              :product-face-names="productFaceNames"
            />
          </template>
          <template v-else>
            <CreditVoucherSheet
              v-for="side in paper === 'voucher' ? (['front', 'back'] as const) : [paper]"
              :key="side"
              :side="side"
              :transaction-id="printedId"
              :company-name="companyName"
              :date="date"
              :customer-name="customerName"
              :place="place"
              :phone="phone"
              :lines="voucherLines"
              :loading-charges="txn.loadingCharges"
              :additional-charges="txn.additionalCharges"
              :discount-amount="txn.discountAmount"
              :total="txn.total"
              :upi-id="upiId"
              :interest-paise-per100="interestPaisePer100"
            />
          </template>
        </SalePrintActions>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
