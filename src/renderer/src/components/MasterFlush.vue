<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import type { MasterFlushPreview } from '@shared/api'
import type { Master } from '@shared/master-import'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog'
import { showToast } from '@/lib/toast'
import { userFacingError } from '@/lib/utils'
import { previewMasterFlush, useMasterFlush } from '@/queries/master-import'
import { useTransactionsQuery } from '@/queries/transactions'

const { master } = defineProps<{ master: Master }>()
const emit = defineEmits<{ flushed: [] }>()
const { data: transactions } = useTransactionsQuery()
const flush = useMasterFlush()
const busy = ref(false)
const preview = shallowRef<MasterFlushPreview>()
const count = computed(() => preview.value?.targets.length ?? 0)
const deletionLabel = computed(
  () => `${count.value} ${master.toLowerCase()}${count.value === 1 ? '' : 's'}`
)
const available = computed(
  () => transactions.value !== undefined && transactions.value.length === 0
)

async function review(): Promise<void> {
  busy.value = true
  try {
    preview.value = await previewMasterFlush(master)
  } catch (error) {
    showToast(userFacingError(error, 'Could not check the master data.'), 'error')
  } finally {
    busy.value = false
  }
}

async function confirm(): Promise<void> {
  if (!preview.value || !count.value || busy.value) return
  busy.value = true
  try {
    await flush(preview.value)
    emit('flushed')
    showToast(`Deleted ${deletionLabel.value}.`)
  } catch (error) {
    showToast(userFacingError(error, 'Could not flush the master data.'), 'error')
  } finally {
    busy.value = false
    preview.value = undefined
  }
}

function close(): void {
  if (!busy.value) preview.value = undefined
}
</script>

<template>
  <span
    :title="
      available
        ? undefined
        : 'Flush is only available before the first transaction of the Business Day.'
    "
  >
    <Button
      variant="outline"
      class="text-destructive"
      :disabled="!available || busy"
      @click="review"
    >
      Flush
    </Button>
  </span>
  <Dialog :open="!!preview" @update:open="close">
    <DialogContent v-if="preview">
      <DialogHeader>
        <DialogTitle>Flush {{ master }} Master?</DialogTitle>
        <DialogDescription>
          <template v-if="count">
            This permanently deletes {{ deletionLabel }} from the entire {{ master }} Master,
            including entries hidden by filters.
          </template>
          <template v-else>There are no {{ master.toLowerCase() }}s to delete.</template>
        </DialogDescription>
      </DialogHeader>
      <div
        v-if="master === 'Product' || preview.keptForDrafts"
        class="rounded-lg bg-muted p-4 text-sm"
      >
        <p v-if="master === 'Product'">
          Products kept with non-zero Opening Stock · {{ preview.keptForStock }}
        </p>
        <p v-if="preview.keptForDrafts">
          Entries kept for saved Drafts · {{ preview.keptForDrafts }}
        </p>
      </div>
      <DialogFooter>
        <Button variant="outline" :disabled="busy" @click="close">{{
          count ? 'Cancel' : 'Done'
        }}</Button>
        <Button v-if="count" variant="destructive" :disabled="busy || !available" @click="confirm">
          Delete {{ count }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
