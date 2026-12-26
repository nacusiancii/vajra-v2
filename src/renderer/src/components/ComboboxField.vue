<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { Popover, PopoverContent, PopoverAnchor } from '@/components/ui/popover'
import { Input } from '@/components/ui/input'

const props = defineProps<{
  options: string[]
  placeholder?: string
  testId?: string
}>()

const model = defineModel<string>({ required: true })
const open = ref(false)
/** Local mirror of model so `filtered` updates synchronously inside `onInput`. */
const query = ref(model.value)
let blurTimer: ReturnType<typeof setTimeout> | null = null

watch(model, (value) => {
  if (value !== query.value) query.value = value
})

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return []
  return props.options.filter((o) => o.toLowerCase().includes(q))
})

/** Freeze rendered rows while closing so Reka's close animation fades out the last shown list. */
const renderedOptions = ref<string[]>([])
watch(
  [open, filtered],
  ([isOpen, list]) => {
    if (isOpen) renderedOptions.value = list
  },
  { immediate: true }
)

function cancelBlurTimer(): void {
  if (blurTimer == null) return
  clearTimeout(blurTimer)
  blurTimer = null
}

function onInput(value: string): void {
  cancelBlurTimer()
  query.value = value
  model.value = value
  open.value = value.trim().length > 0 && filtered.value.length > 0
}

function pick(value: string): void {
  cancelBlurTimer()
  query.value = value
  model.value = value
  open.value = false
}

function onBlur(): void {
  cancelBlurTimer()
  // Small delay so click on option registers before popover closes
  blurTimer = setTimeout(() => {
    blurTimer = null
    open.value = false
  }, 150)
}

onUnmounted(() => {
  cancelBlurTimer()
})
</script>

<template>
  <Popover v-model:open="open">
    <PopoverAnchor as-child>
      <Input
        :model-value="query"
        :placeholder="placeholder ?? 'Type or pick...'"
        :data-testid="testId"
        autocomplete="off"
        @update:model-value="onInput($event as string)"
        @blur="onBlur"
      />
    </PopoverAnchor>
    <PopoverContent
      class="w-[--reka-popover-anchor-width] p-1"
      align="start"
      :side-offset="4"
      @open-auto-focus.prevent
    >
      <ul class="max-h-48 overflow-y-auto">
        <li
          v-for="option in renderedOptions"
          :key="option"
          class="cursor-pointer rounded-sm px-2 py-1.5 text-sm hover:bg-accent hover:text-accent-foreground"
          :class="{ 'font-medium': option.toLowerCase() === (model ?? '').toLowerCase() }"
          @mousedown.prevent="pick(option)"
        >
          {{ option }}
        </li>
      </ul>
    </PopoverContent>
  </Popover>
</template>
