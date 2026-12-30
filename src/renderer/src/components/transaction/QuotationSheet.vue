<script setup lang="ts">
import { formatQty, formatRupees, formatSlipDate } from '@/lib/format'
import { QUINTAL_G } from '@domain/units'
import { printedTxnSerial, type Txn } from '@domain/transaction'

/**
 * The Quotation as it lands on paper: the left 10 cm of portrait A5 (ADR-0012).
 * The same component is the on-screen preview and the PDF page, so screen and
 * paper can't drift. Black on white in both themes — it is paper.
 *
 * Customer-face strings arrive already resolved (`English / Telugu` customer
 * names and `Telugu / English` product names, ADR-0003).
 */
const props = withDefaults(
  defineProps<{
    txn: Txn
    companyName?: string
    /** Business Day date as YYYY-MM-DD. */
    date?: string
    customerName?: string
    place?: string
    phone?: string
    /** productId → customer-face product name; falls back to the ledger English name. */
    productFaceNames?: Record<number, string>
  }>(),
  {
    companyName: '',
    date: '',
    customerName: '',
    place: '',
    phone: '',
    productFaceNames: () => ({})
  }
)

function lineProductName(productId: number, englishName: string): string {
  return props.productFaceNames[productId] || englishName
}
</script>

<template>
  <div class="quotation-sheet bg-white p-[5mm] text-[12.5px] leading-snug text-black">
    <div class="flex items-start justify-between gap-2">
      <span>
        S.No
        <span class="font-semibold tabular-nums" data-testid="sale-number">{{
          printedTxnSerial(txn)
        }}</span>
      </span>
      <span class="shrink-0 tabular-nums"
        >తేది <span data-testid="slip-date">{{ formatSlipDate(date) }}</span></span
      >
    </div>
    <div class="my-1.5 text-center">
      <p class="text-[13.5px] font-bold tracking-widest" data-testid="slip-heading">
        {{ txn.saleMode === 'credit' ? 'CREDIT QUOTATION' : 'CASH QUOTATION' }}
      </p>
      <p
        v-if="companyName.trim()"
        class="break-words text-lg font-bold leading-tight"
        data-testid="slip-company"
      >
        {{ companyName.trim() }}
      </p>
    </div>
    <div class="flex justify-between gap-2">
      <span class="shrink-0">కొనుగోలుదారు</span>
      <span class="min-w-0 break-words text-right font-semibold" data-testid="slip-customer">{{
        customerName
      }}</span>
    </div>
    <div class="flex justify-between gap-2">
      <span class="shrink-0">గ్రామం</span>
      <span class="min-w-0 break-words text-right" data-testid="slip-place">{{
        place.trim() || '—'
      }}</span>
    </div>
    <div class="flex justify-between gap-2">
      <span class="shrink-0">ఫోన్ నం.</span>
      <span class="min-w-0 break-words text-right tabular-nums" data-testid="slip-phone">{{
        phone.trim() || '—'
      }}</span>
    </div>

    <div class="my-1.5 border-t border-black" />

    <!-- Bag: bags × quintals per bag × Quintal Rate. Loose: kg × price/kg. -->
    <div
      v-for="line in txn.lines"
      :key="line.id"
      class="flex items-baseline justify-between gap-2 py-0.5"
    >
      <span class="min-w-0 flex-1 break-words" data-testid="slip-line-product">
        <span class="text-[13px] font-medium">{{
          lineProductName(line.productId, line.productName)
        }}</span
        >{{ ' '
        }}<span
          v-if="line.isLoose"
          class="inline-block max-w-full tabular-nums"
          data-testid="slip-line-loose"
          >({{ formatQty(line.qty) }} kg × {{ formatRupees(line.perKgRate ?? 0) }}/kg)</span
        ><span
          v-else-if="line.bagSizeG"
          class="inline-block max-w-full tabular-nums"
          data-testid="slip-line-bag"
          >({{ formatQty(line.qty) }} × {{ formatQty(line.bagSizeG / QUINTAL_G) }} ×
          {{ formatRupees(line.quintalRate ?? 0) }})</span
        >
      </span>
      <span class="shrink-0 text-[13px] font-semibold tabular-nums">{{
        formatRupees(line.lineTotal)
      }}</span>
    </div>

    <div class="my-1.5 border-t border-black" />

    <div v-if="txn.loadingCharges" class="flex justify-between" data-testid="slip-loading">
      <span>Loading</span><span class="tabular-nums">{{ formatRupees(txn.loadingCharges) }}</span>
    </div>
    <div v-if="txn.additionalCharges" class="flex justify-between">
      <span>Additional</span
      ><span class="tabular-nums">{{ formatRupees(txn.additionalCharges) }}</span>
    </div>
    <div v-if="txn.discountAmount" class="flex justify-between" data-testid="slip-discount">
      <span>Discount</span><span class="tabular-nums">−{{ formatRupees(txn.discountAmount) }}</span>
    </div>
    <div class="flex justify-between pt-0.5 text-base font-bold">
      <span>Total</span><span class="tabular-nums">{{ formatRupees(txn.total) }}</span>
    </div>
    <template v-if="txn.saleMode !== 'credit'">
      <div v-if="txn.cashIn" class="flex justify-between">
        <span>Cash</span><span class="tabular-nums">{{ formatRupees(txn.cashIn) }}</span>
      </div>
      <div v-if="txn.upiIn" class="flex justify-between">
        <span>UPI</span><span class="tabular-nums">{{ formatRupees(txn.upiIn) }}</span>
      </div>
    </template>

    <div v-if="txn.remarks" class="mt-2 border-t border-black pt-2" data-testid="slip-remarks">
      <p>Remarks</p>
      <p class="whitespace-pre-wrap">{{ txn.remarks }}</p>
    </div>
  </div>
</template>

<style scoped>
/* Paper size: 10 cm wide × 21 cm tall, upright (ADR-0012). */
.quotation-sheet {
  width: 100mm;
  min-height: 210mm;
  box-sizing: border-box;
}

@media print {
  /* Let @page (portrait A5) own the printed page height so sub-pixel rounding
     on min-height never pushes an accidental blank trailing page. If a long
     cart overflows onto a second sheet, clone the 5mm padding and keep each
     line item together with its formula. */
  .quotation-sheet {
    min-height: 0;
    box-decoration-break: clone;
    -webkit-box-decoration-break: clone;
  }

  .quotation-sheet > div {
    break-inside: avoid;
  }
}
</style>
