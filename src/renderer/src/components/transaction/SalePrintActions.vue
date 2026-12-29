<script setup lang="ts">
import { Printer } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { useSalePrinting, type SalePrintingOptions } from '@/lib/sale-printing'

const props = defineProps<SalePrintingOptions>()
const emit = defineEmits<{ started: [] }>()
const { stage, error, printing, busy, label, run } = useSalePrinting(props)

function proceed(event: MouseEvent): void {
  if (event.detail > 1) return
  emit('started')
  void run()
}
</script>

<template>
  <div class="flex flex-wrap items-center justify-end gap-2">
    <p v-if="stage === 'flip'" role="status" class="text-sm">
      Turn over the Credit Voucher sideways. Keep the same edge at the top and reinsert it.
    </p>
    <p
      v-if="error"
      role="alert"
      class="w-full break-words text-sm text-destructive"
      :data-testid="credit ? 'credit-finish-pdf-error' : 'slip-pdf-error'"
    >
      {{ error }}
    </p>
    <Button
      v-if="error && stage !== 'commit'"
      variant="outline"
      :disabled="busy"
      data-testid="skip-printing"
      @click="run(true)"
    >
      {{ stage === 'pdf' ? 'Continue without PDF' : 'Continue without printing' }}
    </Button>
    <Button
      @keydown.enter="$event.repeat && $event.preventDefault()"
      :disabled="busy"
      :data-testid="credit ? 'credit-finish-done' : 'slip-done'"
      @click="proceed"
    >
      <Printer class="mr-2 size-4" />
      {{ label }}
    </Button>
  </div>
  <Teleport v-if="printing" to="body">
    <div class="print-root">
      <slot :paper="printing" />
    </div>
  </Teleport>
</template>
