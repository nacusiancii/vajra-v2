<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import type { ShopPrinter } from '@shared/api'
import { listPrinters, printJob } from '@/queries/operations'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { userFacingError } from '@/lib/utils'
import { showToast } from '@/lib/toast'

const name = defineModel<string>({ required: true })
const printers = ref<ShopPrinter[]>([])
const loading = ref(false)
const testing = defineModel<boolean>('testing', { required: true })
// Keep the printable sheet mounted while Electron discovers and submits to the printer.
onBeforeRouteLeave(() => !testing.value)
const error = ref('')
const available = computed(() => printers.value.some((p) => p.name === name.value))

async function refresh(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    printers.value = await listPrinters()
  } catch (err) {
    error.value = userFacingError(err, 'Could not list printers.')
  } finally {
    loading.value = false
  }
}

async function testPage(): Promise<void> {
  if (testing.value || !available.value) return
  testing.value = true
  error.value = ''
  try {
    await nextTick()
    // Hidden print-only text does not trigger unicode-range font downloads on screen.
    await document.fonts.load('400 16px "Noto Sans Telugu"', 'చేవుత్తరము')
    await document.fonts.ready
    const result = await printJob(name.value, 'test')
    if (typeof result === 'object') throw new Error(result.discoveryError)
    if (result === 'unavailable') {
      error.value = 'Printer unavailable. Refresh the list and choose a printer.'
      return
    }
    showToast('Test page sent to printer.')
  } catch (err) {
    error.value = userFacingError(err, 'Could not print test page.')
  } finally {
    testing.value = false
  }
}
onMounted(refresh)
</script>

<template>
  <div class="space-y-2">
    <Label for="shop-printer">Printer</Label>
    <div class="flex flex-wrap gap-2">
      <select
        id="shop-printer"
        v-model="name"
        class="min-w-0 flex-1 rounded-md border bg-background px-3 text-sm"
        :disabled="loading || testing"
        @change="error = ''"
      >
        <option value="">{{ loading ? 'Checking printers…' : 'Select a printer' }}</option>
        <option v-if="name && !available" :value="name">
          {{ name }}{{ loading ? ' (checking…)' : ' (unavailable)' }}
        </option>
        <option v-for="printer in printers" :key="printer.name" :value="printer.name">
          {{ printer.label }}
        </option>
      </select>
      <Button variant="outline" :disabled="loading || testing" @click="refresh">Refresh</Button>
      <Button variant="outline" :disabled="loading || testing || !available" @click="testPage">{{
        testing ? 'Printing…' : 'Print test page'
      }}</Button>
    </div>
    <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
    <p class="text-sm text-muted-foreground">
      Use A5 paper. If no printer is selected or the selected printer is missing, Vajra saves PDFs
      in Documents/VajraPrints.
    </p>
    <Teleport v-if="testing" to="body">
      <div class="print-root">
        <div class="p-[10mm] text-black">
          <h1 class="text-xl font-bold">Vajra · A5 test page</h1>
          <p>{{ name }}</p>
          <p>Credit Voucher · చేవుత్తరము · ₹1,234.50</p>
          <div class="mt-[10mm] w-[100mm] border-t border-black">
            This line should measure 10 cm.
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
