<script setup lang="ts">
import { computed } from 'vue'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table'
import { formatBagKg, formatQty, formatStockQty } from '@/lib/format'
import { txnCounterparty } from '@/lib/txn-edit'
import {
  displayTxnSerial,
  TXN_TYPE_LABELS,
  type InventoryRow,
  type SerialScheme,
  type Txn,
  type TxnLine,
  type TxnLineSide
} from '@domain/transaction'

const props = defineProps<{
  row: InventoryRow
  transactions: Txn[]
  serialScheme?: SerialScheme
}>()

function counterpart(txn: Txn, side: TxnLineSide): string {
  if (side === 'single') return txnCounterparty(txn)
  const otherSide = side === 'source' ? 'target' : 'source'
  const products = txn.lines
    .filter((line) => line.side === otherSide)
    .map((line) => line.productName)
  return `${side === 'source' ? 'To' : 'From'} ${products.join(', ')}`
}

function quantity(line: TxnLine): string {
  const qty = formatQty(line.qty)
  return line.bagSizeG == null ? `${qty} kg Loose` : `${qty} × ${formatBagKg(line.bagSizeG)}`
}

const movements = computed(() =>
  props.transactions.flatMap((txn) => {
    if (txn.voided) return []
    const lines = txn.lines.filter((line) => line.productId === props.row.productId)
    if (!lines.length) return []
    // Combine repeated cart lines, keeping both directions of a Stock Transfer visible.
    return Array.from(
      Map.groupBy(lines, (line) => line.side),
      ([side, group]) => ({
        txn,
        side,
        counterpart: counterpart(txn, side),
        quantity: group.map(quantity).join(' + '),
        delta: group.reduce((sum, line) => sum + line.stockDelta, 0)
      })
    )
  })
)
</script>

<template>
  <p v-if="!movements.length" class="py-2 text-muted-foreground">
    No transactions yet for {{ row.productName }}.
  </p>
  <Table v-else class="table-fixed">
    <caption class="sr-only">
      Transactions for
      {{
        row.productName
      }}
    </caption>
    <TableHeader>
      <TableRow class="text-xs hover:bg-transparent">
        <TableHead class="h-8">Transaction</TableHead>
        <TableHead class="h-8">Customer or product</TableHead>
        <TableHead class="h-8 text-right">Quantity</TableHead>
        <TableHead class="h-8 text-right"
          >Change ({{ formatBagKg(row.defaultBagSizeG) }} bags)</TableHead
        >
      </TableRow>
    </TableHeader>
    <TableBody>
      <TableRow v-for="movement in movements" :key="movement.txn.id + movement.side">
        <TableCell class="whitespace-normal">
          <span v-if="movement.txn.saleMode" class="capitalize">{{ movement.txn.saleMode }}</span>
          {{ TXN_TYPE_LABELS[movement.txn.type] }}
          <span class="whitespace-nowrap text-muted-foreground"
            >#{{ displayTxnSerial(movement.txn, props.serialScheme) }}</span
          >
        </TableCell>
        <TableCell class="whitespace-normal break-words">{{ movement.counterpart }}</TableCell>
        <TableCell class="text-right whitespace-normal tabular-nums">{{
          movement.quantity
        }}</TableCell>
        <TableCell
          class="text-right font-semibold tabular-nums"
          :class="
            movement.delta > 0
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-red-700 dark:text-red-400'
          "
        >
          {{ movement.delta > 0 ? '+' : '−'
          }}{{ formatStockQty(Math.abs(movement.delta), row.defaultBagSizeG) }}
        </TableCell>
      </TableRow>
    </TableBody>
  </Table>
</template>
