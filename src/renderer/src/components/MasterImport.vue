<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { previewMaster, useMasterImport } from '@/queries/master-import'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog'
import { columns, reviewMaster, type Master, type MasterRow } from '@shared/master-import'
import { showToast } from '@/lib/toast'

const { master } = defineProps<{ master: Master }>()
const headers = columns[master]
const commit = useMasterImport()
const open = ref(false)
const busy = ref(false)
const error = ref('')
const filename = ref('')
const rows = shallowRef<MasterRow[]>([])
const preview = shallowRef<ReturnType<typeof reviewMaster>>()
const ready = computed(() =>
  preview.value ? [...preview.value.products, ...preview.value.customers] : []
)

async function template(): Promise<void> {
  const { default: Excel } = await import('exceljs')
  const book = new Excel.Workbook()
  const sheet = book.addWorksheet(master)
  sheet.columns = headers.map((header) => ({ header, width: 26, style: { numFmt: '@' } }))
  sheet.getRow(1).font = { bold: true }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([await book.xlsx.writeBuffer()]))
  link.download = master + ' Master.xlsx'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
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
    const sheet = book.worksheets[0]
    if (!sheet) throw new Error()
    const header = sheet.getRow(1)
    const actual: string[] = []
    header.eachCell((cell, i) => {
      actual[i - 1] = cell.text.trim().toLowerCase()
    })
    const indices = headers.map((name) => actual.indexOf(name.toLowerCase()) + 1)
    if (
      indices.slice(0, master === 'Product' ? 3 : 2).includes(0) ||
      actual.some((name) => !headers.some((h) => h.toLowerCase() === name)) ||
      new Set(actual).size !== actual.length
    ) {
      error.value = 'Check the column names in row 1 against the template.'
      return
    }
    const data: MasterRow[] = []
    sheet.eachRow((line, row) => {
      if (row === 1) return
      const values = indices.map((i) => (i ? line.getCell(i).text.trim() : ''))
      if (values.some(Boolean)) data.push({ row, values })
    })
    if (!data.length) {
      error.value = 'No entries found below the headings.'
      return
    }
    rows.value = data
    preview.value = await previewMaster(master, data)
  } catch {
    error.value = 'Could not read this file. Choose an Excel workbook (.xlsx).'
  } finally {
    busy.value = false
  }
}
async function save(): Promise<void> {
  busy.value = true
  try {
    await commit(master, rows.value, ready.value.length)
    showToast('Added ' + ready.value.length + ' · Skipped ' + preview.value?.skipped.length)
    open.value = false
  } catch {
    error.value = 'Nothing was added. Choose the file again to refresh the preview.'
  } finally {
    busy.value = false
  }
}
function begin(): void {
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
  <Button variant="outline" @click="begin">Import</Button>
  <Dialog :open="open" @update:open="toggle">
    <DialogContent class="sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>Import {{ master }}s</DialogTitle>
        <DialogDescription
          >Choose an Excel file (.xlsx). Only the first sheet is read. Existing names and repeated
          names are skipped.</DialogDescription
        >
      </DialogHeader>
      <div class="rounded-lg bg-muted p-4 text-sm">
        <p>
          {{
            master === 'Product'
              ? 'Required: Name, Product Group and Default Bag Size (kg). Use 25, 30 or 50.'
              : 'Required: Name and Place. Keep Phone formatted as text.'
          }}
        </p>
        <button class="mt-2 font-medium underline underline-offset-4" @click="template">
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
          {{ ready.length }} ready · {{ preview.skipped.length }} skipped ·
          {{ preview.errors.length }} errors
        </p>
        <div class="max-h-56 overflow-auto rounded-md border text-sm">
          <p v-for="message in preview.errors" :key="message" class="p-2 text-destructive">
            {{ message }}
          </p>
          <p v-for="message in preview.skipped" :key="message" class="p-2 text-muted-foreground">
            Skipped {{ message }}
          </p>
          <div
            v-for="item in ready"
            :key="item.name"
            class="flex justify-between gap-4 border-t p-2"
          >
            <strong>{{ item.name }}</strong>
            <span>{{
              'placeName' in item
                ? [item.placeName, item.phone].filter(Boolean).join(' · ')
                : item.productGroupName + ' · ' + item.defaultBagSizeG / 1000 + ' kg'
            }}</span>
          </div>
        </div>
      </template>
      <DialogFooter>
        <Button variant="outline" :disabled="busy" @click="open = false">Cancel</Button>
        <Button
          :disabled="busy || !!error || !ready.length || !!preview?.errors.length"
          @click="save"
          >{{ busy ? 'Working…' : 'Import ' + ready.length }}</Button
        >
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
