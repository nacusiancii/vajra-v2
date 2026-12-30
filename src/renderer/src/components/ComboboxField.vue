<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, useId, watch } from 'vue'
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
const highlight = ref(-1)
const inputRef = ref<{ $el?: HTMLElement } | HTMLElement | null>(null)
const listRef = ref<HTMLElement | null>(null)
const listId = useId()
let blurTimer: ReturnType<typeof setTimeout> | null = null

function inputEl(): HTMLInputElement | null {
  const r = inputRef.value
  if (!r) return null
  const node = r instanceof HTMLElement ? r : r.$el
  return node instanceof HTMLInputElement ? node : null
}

function optionDomId(index: number): string {
  return `${listId}-opt-${index}`
}

function exactMatchIndex(list: string[], value: string): number {
  const q = value.trim().toLowerCase()
  if (!q) return -1
  return list.findIndex((o) => o.toLowerCase() === q)
}

function isSelectedOption(option: string): boolean {
  const q = (model.value ?? '').trim().toLowerCase()
  return q.length > 0 && option.toLowerCase() === q
}

watch(model, (value) => {
  if (value !== query.value) {
    query.value = value
    open.value = false
  }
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
    if (!isOpen) return
    if (list.length === 0) {
      open.value = false
      return
    }
    renderedOptions.value = list
    if (highlight.value >= list.length) {
      highlight.value = list.length - 1
    }
  },
  { immediate: true }
)

const activeOptionId = computed(() => {
  if (!open.value || highlight.value < 0) return undefined
  return renderedOptions.value[highlight.value] != null ? optionDomId(highlight.value) : undefined
})

function cancelBlurTimer(): void {
  if (blurTimer == null) return
  clearTimeout(blurTimer)
  blurTimer = null
}

function scrollHighlight(): void {
  const el = listRef.value?.querySelector('[data-highlighted="true"]')
  el?.scrollIntoView({ block: 'nearest' })
}

function isInputTarget(target: EventTarget | null): boolean {
  const el = inputEl()
  return el != null && target instanceof Node && el.contains(target)
}

function onPointerDownOutside(event: CustomEvent<{ originalEvent: PointerEvent }>): void {
  // Keep popover open when clicking the anchor input; dismiss immediately on outside clicks.
  if (isInputTarget(event.detail.originalEvent.target)) event.preventDefault()
}

function onFocusOutside(event: CustomEvent<{ originalEvent: FocusEvent }>): void {
  // Keep popover open while focus stays on the anchor input; dismiss immediately on Tab away.
  if (isInputTarget(event.detail.originalEvent.target)) event.preventDefault()
}

function onInput(value: string): void {
  cancelBlurTimer()
  query.value = value
  model.value = value
  const matches = filtered.value
  open.value = value.trim().length > 0 && matches.length > 0
  if (open.value) {
    highlight.value = exactMatchIndex(matches, value)
    if (highlight.value >= 0) void nextTick(scrollHighlight)
  }
}

function pick(value: string): void {
  cancelBlurTimer()
  query.value = value
  model.value = value
  open.value = false
}

function onFocus(): void {
  cancelBlurTimer()
}

function onBlur(): void {
  cancelBlurTimer()
  // Small delay so click on option registers before popover closes
  blurTimer = setTimeout(() => {
    blurTimer = null
    if (inputEl() === document.activeElement) return
    open.value = false
  }, 150)
}

function onOptionMouseMove(index: number): void {
  if (open.value && highlight.value !== index) highlight.value = index
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return

  if (event.key === 'Escape') {
    if (!open.value) return
    event.preventDefault()
    event.stopPropagation()
    open.value = false
    return
  }

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    const matches = filtered.value
    if (matches.length === 0) return
    event.preventDefault()
    if (!open.value) {
      open.value = true
      const exact = exactMatchIndex(matches, query.value)
      highlight.value = exact >= 0 ? exact : 0
      void nextTick(scrollHighlight)
      return
    }
    const last = matches.length - 1
    if (event.key === 'ArrowDown') {
      highlight.value = Math.min(highlight.value + 1, last)
    } else {
      highlight.value = highlight.value < 0 ? last : Math.max(highlight.value - 1, 0)
    }
    void nextTick(scrollHighlight)
    return
  }

  if (event.key === 'Enter') {
    if (event.repeat) {
      event.preventDefault()
      return
    }
    if (!open.value) return
    event.preventDefault()
    const opt = highlight.value >= 0 ? filtered.value[highlight.value] : undefined
    if (opt != null) {
      pick(opt)
    } else {
      open.value = false
    }
  }
}

onUnmounted(() => {
  cancelBlurTimer()
})
</script>

<template>
  <Popover v-model:open="open">
    <PopoverAnchor as-child>
      <Input
        ref="inputRef"
        :model-value="query"
        :placeholder="placeholder ?? 'Type or pick...'"
        :data-testid="testId"
        role="combobox"
        autocomplete="off"
        aria-autocomplete="list"
        :aria-expanded="open"
        :aria-controls="open ? listId : undefined"
        :aria-activedescendant="activeOptionId"
        @update:model-value="onInput($event as string)"
        @mousedown="cancelBlurTimer"
        @focus="onFocus"
        @blur="onBlur"
        @keydown="onKeydown"
      />
    </PopoverAnchor>
    <PopoverContent
      class="w-[--reka-popover-anchor-width] p-1"
      align="start"
      :side-offset="4"
      @open-auto-focus.prevent
      @close-auto-focus.prevent
      @focus-outside="onFocusOutside"
      @pointer-down-outside="onPointerDownOutside"
    >
      <ul ref="listRef" :id="listId" role="listbox" class="max-h-48 overflow-y-auto">
        <li
          v-for="(option, index) in renderedOptions"
          :id="optionDomId(index)"
          :key="option"
          role="option"
          :aria-selected="isSelectedOption(option)"
          :data-highlighted="index === highlight ? 'true' : undefined"
          class="cursor-pointer rounded-sm px-2 py-1.5 text-sm select-none"
          :class="[
            index === highlight && 'bg-accent text-accent-foreground',
            { 'font-medium': isSelectedOption(option) }
          ]"
          @mousedown.prevent="pick(option)"
          @mousemove="onOptionMouseMove(index)"
        >
          {{ option }}
        </li>
      </ul>
    </PopoverContent>
  </Popover>
</template>
