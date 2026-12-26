<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { loadMasterData, previewMaster, useMasterImport } from '@/queries/master-import'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog'
import {
  columns,
  masterValues,
  type reviewMaster,
  type Master,
  type MasterMode,
  type MasterRow
} from '@shared/master-import'
import { showToast } from '@/lib/toast'

const { master } = defineProps<{ master: Master }>()
const headers = columns[master]
const commit = useMasterImport()
const mode = ref<MasterMode>('Import')
const open = ref(false)
const busy = ref(false)
const error = ref('')
const filename = ref('')
const rows = shallowRef<MasterRow[]>([])
const preview = shallowRef<ReturnType<typeof reviewMaster>>()
const ready = computed(() => preview.value?.ready ?? [])
const updated = computed(() => ready.value.filter((item) => item.id !== null).length)
const added = computed(() => ready.value.length - updated.value)

async function download(kind: 'template' | 'export'): Promise<void> {
  busy.value = true
  try {
    const { default: Excel } = await import('exceljs')
    const book = new Excel.Workbook()
    function addSheet(name: Master): import('exceljs').Worksheet {
      const sheet = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })
      sheet.columns = columns[name].map((header) => ({
        header,
        width: 26,
        style: { numFmt: header === 'Default Bag Size (kg)' ? 'General' : '@' }
      }))
      sheet.getRow(1).font = { bold: true }
      return sheet
    }
    if (kind === 'template') addSheet(master)
    else {
      const [products, customers] = await loadMasterData()
      addSheet('Product').addRows(products.map(masterValues))
      addSheet('Customer').addRows(customers.map(masterValues))
    }
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([await book.xlsx.writeBuffer()]))
    link.download = kind === 'template' ? master + ' Master.xlsx' : 'Vajra Master Data.xlsx'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 60000)
  } catch {
    showToast('Could not create the Excel workbook.', 'error')
  } finally {
    busy.value = false
  }
}

async function select(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  filename.value = file.name
  input.value = ''
  busy.value = true
  error.value = ''
  preview.value = undefined
  try {
    const { default: Excel } = await import('exceljs')
    const book = new Excel.Workbook()
    await book.xlsx.load(await file.arrayBuffer())
    const sheet = book.getWorksheet(master) ?? book.worksheets[0]
    if (!sheet) throw new Error()
    const header = sheet.getRow(1)
    const actual: string[] = []
    header.eachCell((cell, i) => {
      actual[i - 1] = cell.text.trim().toLowerCase()
    })
    const indices = headers.map((name) => actual.indexOf(name.toLowerCase()) + 1)
    const required = mode.value === 'Update' ? 1 : master === 'Product' ? 3 : 2
    if (
      indices.slice(0, required).includes(0) ||
      actual.some((name) => !headers.some((h) => h.toLowerCase() === name)) ||
      new Set(actual).size !== actual.length
    ) {
      error.value = 'Check the column names in row 1 against the template.'
      return
    }
    const data: MasterRow[] = []
    sheet.eachRow((line, row) => {
      if (row === 1) return
      const values = indices.map((i) => (i ? line.getCell(i).text.trim() : null))
      if (values.some(Boolean)) data.push({ row, values })
    })
    if (!data.length) {
      error.value = 'No entries found below the headings.'
      return
    }
    rows.value = data
    preview.value = await previewMaster({ master, mode: mode.value, rows: data })
  } catch {
    error.value = 'Could not read this file. Choose an Excel workbook (.xlsx).'
  } finally {
    busy.value = false
  }
}
async function save(): Promise<void> {
  busy.value = true
  try {
    await commit(
      { master, mode: mode.value, rows: rows.value },
      ready.value.map((item) => item.id)
    )
    const updates = mode.value === 'Update' ? ' · Updated ' + updated.value : ''
    showToast('Added ' + added.value + updates + ' · Skipped ' + preview.value?.skipped.length)
    open.value = false
  } catch {
    error.value = 'Nothing was saved. Choose the file again to refresh the preview.'
  } finally {
    busy.value = false
  }
}
function begin(action: MasterMode): void {
  mode.value = action
  filename.value = ''
  open.value = true
  preview.value = undefined
  error.value = ''
}
function toggle(value: boolean): void {
  if (!busy.value) open.value = value
}
</script>
<template>
  <Button
    variant="outline"
    :disabled="busy"
    title="Export all Products and Customers to Excel"
    @click="download('export')"
    >Export</Button
  >
  <Button variant="outline" :disabled="busy" @click="begin('Import')">Import</Button>
  <Button variant="outline" :disabled="busy" @click="begin('Update')">Update</Button>
  <Dialog :open="open" @update:open="toggle">
    <DialogContent class="max-h-[95vh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>{{ mode }} {{ master }}s</DialogTitle>
        <DialogDescription>
          Choose an Excel file (.xlsx). Vajra reads the {{ master }} sheet if present, otherwise the
          first sheet.
          <template v-if="mode === 'Update'">
            For existing entries, include Name and the columns to change. Blank cells clear optional
            values. Omitted columns keep their values.
          </template>
          <template v-else>Existing names are skipped.</template>
          Repeated names are skipped.
        </DialogDescription>
      </DialogHeader>
      <div class="rounded-lg bg-muted p-4 text-sm">
        <p>
          {{
            master === 'Product'
              ? 'New Products require Name, Product Group and Default Bag Size (kg). Use 25, 30 or 50.'
              : 'New Customers require Name and Place. Keep Phone formatted as text.'
          }}
        </p>
        <button
          class="mt-2 font-medium underline underline-offset-4"
          :disabled="busy"
          @click="download('template')"
        >
          Download template
        </button>
      </div>
      <label class="flex items-center gap-3 text-sm cursor-pointer focus-within:ring-2"
        ><span class="rounded-md border px-3 py-2 font-medium">Choose file</span
        ><span class="truncate">{{ filename || 'No file chosen' }}</span>
        <input
          type="file"
          accept=".xlsx"
          aria-label="Excel file"
          class="sr-only"
          :disabled="busy"
          @change="select"
        />
      </label>
      <p v-if="error" role="alert" class="text-destructive">{{ error }}</p>
      <template v-if="preview">
        <p class="font-semibold">
          <template v-if="mode === 'Update'">{{ added }} new · {{ updated }} to update</template>
          <template v-else>{{ ready.length }} ready</template> ·
          {{ preview.skipped.length }} skipped · {{ preview.errors.length }} errors
        </p>
        <div class="max-h-56 overflow-auto rounded-md border text-sm">
          <p v-for="message in preview.errors" :key="message" class="p-2 text-destructive">
            {{ message }}
          </p>
          <div
            v-for="{ id, input: item, changes } in ready"
            :key="item.name"
            class="flex justify-between gap-4 border-t p-2 wrap-anywhere"
          >
            <strong
              ><template v-if="mode === 'Update'">{{ id === null ? 'Add' : 'Update' }} · </template
              >{{ item.name }}</strong
            >
            <div v-if="changes.length" class="text-right">
              <p v-for="change in changes" :key="change">{{ change }}</p>
            </div>
            <span v-else>{{
              'placeName' in item
                ? [item.placeName, item.phone].filter(Boolean).join(' · ')
                : item.productGroupName + ' · ' + item.defaultBagSizeG / 1000 + ' kg'
            }}</span>
          </div>
          <p v-for="message in preview.skipped" :key="message" class="p-2 text-muted-foreground">
            Skipped {{ message }}
          </p>
        </div>
      </template>
      <DialogFooter>
        <Button variant="outline" :disabled="busy" @click="open = false">Cancel</Button>
        <Button
          :disabled="busy || !!error || !ready.length || !!preview?.errors.length"
          @click="save"
          >{{
            busy ? 'Working…' : (mode === 'Update' ? 'Save ' : 'Import ') + ready.length
          }}</Button
        >
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
