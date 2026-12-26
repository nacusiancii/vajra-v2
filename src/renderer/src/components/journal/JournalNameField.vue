<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { Input } from '@/components/ui/input'
import { useCustomersQuery } from '@/queries/customers'
import { journalNameMatchesCustomer } from '@domain/journal'

/**
 * Free-text party plus optional Customer Master id.
 * `customerId` is set only when the cashier explicitly activates a suggestion
 * (click or keyboard-confirm that item). Typed Enter, blur, or submit without
 * that activate leaves it null even if the string equals a Customer name.
 */
export interface JournalNameValue {
  name: string
  customerId: number | null
}

interface JournalNameSuggestion {
  id: number
  name: string
  place?: string
}

const props = defineProps<{
  id?: string
  placeholder?: string
  testId?: string
  autofocus?: boolean
}>()

const model = defineModel<JournalNameValue>({ required: true })

const { data: customers } = useCustomersQuery()
const open = ref(false)
const focused = ref(false)
/** Local mirror of model.name so filtering & showListIfAny see edits synchronously. */
const query = ref(model.value.name)
/** Only show suggestions after the cashier edits the input (never mount the full unfiltered list). */
const edited = ref(false)
/** After an explicit pick, keep the list closed until the next type. */
const suppressOpen = ref(false)
const highlighted = ref(-1)
const listId = useId()

watch(
  () => model.value.name,
  (name) => {
    if (name !== query.value) {
      query.value = name
      edited.value = false
    }
  }
)

const suggestions = computed<JournalNameSuggestion[]>(() =>
  (customers.value ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    place: c.placeName.trim() ? c.placeName : undefined
  }))
)

const filtering = computed(() => query.value.trim().length > 0 && edited.value)

const filtered = computed(() => {
  if (!filtering.value) return []
  const q = query.value.trim().toLowerCase()
  return suggestions.value.filter((s) => s.name.toLowerCase().includes(q))
})

/** Freeze rendered rows while closing so Reka's close animation fades out the last shown list. */
const renderedSuggestions = ref<JournalNameSuggestion[]>([])
watch(
  [open, filtered],
  ([isOpen, list]) => {
    if (!isOpen) {
      highlighted.value = -1
      return
    }
    renderedSuggestions.value = list
    if (highlighted.value >= list.length) highlighted.value = list.length - 1
  },
  { immediate: true }
)

const optionTestId = computed(() => (props.testId ? `${props.testId}-option` : undefined))

const activeOptionId = computed(() => {
  if (!open.value) return undefined
  const item = renderedSuggestions.value[highlighted.value]
  return item ? optionDomId(item.id) : undefined
})

function optionDomId(id: number): string {
  return `${listId}-opt-${id}`
}

function showListIfAny(): void {
  if (suppressOpen.value || !filtering.value) {
    open.value = false
    return
  }
  open.value = filtered.value.length > 0
}

function onInput(raw: string): void {
  suppressOpen.value = false
  query.value = raw
  edited.value = true
  const current = model.value
  let customerId = current.customerId
  if (customerId != null) {
    const selected = (customers.value ?? []).find((c) => c.id === customerId)
    if (selected && !journalNameMatchesCustomer(raw, selected.name)) {
      customerId = null
    }
  }
  model.value = { name: raw, customerId }
  highlighted.value = -1
  showListIfAny()
}

function onOptionMouseEnter(index: number): void {
  if (open.value) highlighted.value = index
}

function activate(suggestion: JournalNameSuggestion): void {
  query.value = suggestion.name
  model.value = { name: suggestion.name, customerId: suggestion.id }
  edited.value = false
  suppressOpen.value = true
  open.value = false
  highlighted.value = -1
}

function onFocus(): void {
  focused.value = true
  showListIfAny()
}

function onBlur(): void {
  focused.value = false
  edited.value = false
  suppressOpen.value = false
  open.value = false
  highlighted.value = -1
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return

  if (event.key === 'Escape') {
    if (!open.value) return
    event.preventDefault()
    open.value = false
    highlighted.value = -1
    return
  }

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (filtered.value.length === 0) return
    event.preventDefault()
    suppressOpen.value = false
    open.value = true
    if (event.key === 'ArrowDown') {
      highlighted.value = (highlighted.value + 1) % filtered.value.length
    } else if (highlighted.value <= 0) {
      highlighted.value = filtered.value.length - 1
    } else {
      highlighted.value -= 1
    }
    return
  }

  if (event.key !== 'Enter' || !open.value) return

  const item = highlighted.value >= 0 ? filtered.value[highlighted.value] : undefined
  if (item) {
    event.preventDefault()
    activate(item)
    return
  }
  event.preventDefault()
  open.value = false
}

watch(suggestions, () => {
  if (!focused.value) return
  showListIfAny()
})
</script>

<template>
  <Popover v-model:open="open">
    <PopoverAnchor as-child>
      <Input
        :id="id"
        :model-value="query"
        :placeholder="placeholder ?? 'Party'"
        :data-testid="testId"
        :autofocus="autofocus"
        role="combobox"
        :aria-expanded="open"
        aria-autocomplete="list"
        :aria-controls="listId"
        :aria-activedescendant="activeOptionId"
        autocomplete="off"
        @update:model-value="onInput(String($event))"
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
    >
      <ul :id="listId" role="listbox" class="max-h-48 overflow-y-auto">
        <li
          v-for="(suggestion, index) in renderedSuggestions"
          :id="optionDomId(suggestion.id)"
          :key="suggestion.id"
          role="option"
          :aria-selected="model.customerId === suggestion.id"
          class="flex cursor-pointer items-center rounded-sm px-2 py-1.5 text-sm"
          :class="
            index === highlighted
              ? 'bg-accent text-accent-foreground'
              : 'hover:bg-accent hover:text-accent-foreground'
          "
          :data-testid="optionTestId"
          @mousedown.prevent="activate(suggestion)"
          @mouseenter="onOptionMouseEnter(index)"
        >
          <span class="truncate">{{ suggestion.name }}</span>
          <span v-if="suggestion.place" class="ml-auto pl-2 text-xs text-muted-foreground">
            {{ suggestion.place }}
          </span>
        </li>
      </ul>
    </PopoverContent>
  </Popover>
</template>
