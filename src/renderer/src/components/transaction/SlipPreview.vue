<script setup lang="ts">
import { computed } from 'vue'
import SalePrintActions from './SalePrintActions.vue'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription
} from '@/components/ui/dialog'
import type { Txn } from '@domain/transaction'
import QuotationSheet from './QuotationSheet.vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    txn: Txn | null
    /** When true the slip would be hand-copied (Printerless Mode, ADR-0008). */
    printerless: boolean
    printerName: string
    commit: () => Promise<void>
    companyName?: string
    /** Business Day date as YYYY-MM-DD. */
    date?: string
    /**
     * Customer-facing counterparty name (ADR-0003): bilingual `English / Telugu`
     * when Telugu is set, else English; walk-in English as stored on the Sale.
     */
    customerName?: string
    /**
     * Customer-facing place (ADR-0003): Telugu when set, else English;
     * walk-in English place as stored.
     */
    place?: string
    /** Counterparty phone when known. Blank when absent (same as Credit Voucher). */
    phone?: string
    /**
     * productId → customer-face product name (bilingual `English / Telugu` when
     * Telugu is set, else English). Lines fall back to ledger English productName
     * when an id is absent.
     */
    productFaceNames?: Record<number, string>
    /** Extra customer copy of the Quotation (ADR-0008). Default on → two copies. */
    printCustomerCopy?: boolean
  }>(),
  {
    companyName: '',
    date: '',
    customerName: '',
    place: '',
    phone: '',
    productFaceNames: () => ({}),
    printCustomerCopy: true
  }
)

/** Business + customer when opted in; business only when the cashier opts out. */
const copyCount = computed(() => (props.printCustomerCopy ? 2 : 1))
const copyLabel = computed(() =>
  props.printCustomerCopy ? '2 copies (business + customer)' : '1 copy (business only)'
)

defineEmits<{ 'update:open': [value: boolean] }>()
</script>

<template>
  <Dialog :open="open" @update:open="$emit('update:open', $event)">
    <DialogContent
      :show-close-button="false"
      class="sm:max-w-md"
      data-testid="slip-preview"
      @escape-key-down.prevent
      @pointer-down-outside.prevent
      @interact-outside.prevent
    >
      <DialogHeader>
        <DialogTitle>
          {{ printerless ? 'Write a manual copy' : 'Cash Sale ready' }}
        </DialogTitle>
        <DialogDescription>
          <span v-if="printerless" class="block"
            >Printerless Mode — copy these details by hand.</span
          >
          <span class="block" data-testid="slip-copy-count">{{ copyLabel }}</span>
        </DialogDescription>
      </DialogHeader>

      <div v-if="txn" class="max-h-[60vh] overflow-auto rounded-md border">
        <QuotationSheet
          class="mx-auto"
          data-testid="sale-invoice"
          :txn="txn"
          :company-name="companyName"
          :date="date"
          :customer-name="customerName"
          :place="place"
          :phone="phone"
          :product-face-names="productFaceNames"
        />
      </div>

      <DialogFooter>
        <SalePrintActions
          v-if="txn"
          :sale-id="txn.id"
          :printer-name="printerName"
          :printerless="printerless"
          :commit="commit"
          :credit="false"
          quotation
        >
          <QuotationSheet
            v-for="n in copyCount"
            :key="n"
            :txn="txn"
            :company-name="companyName"
            :date="date"
            :customer-name="customerName"
            :place="place"
            :phone="phone"
            :product-face-names="productFaceNames"
          />
        </SalePrintActions>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
