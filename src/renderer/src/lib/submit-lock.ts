import { computed, ref, type ComputedRef, type Ref } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'

/**
 * Synchronous in-flight + latched-on-success submission lock with a stable
 * per-form-session idempotency key (`clientRequestId`) and a route-leave guard.
 *
 * Closes four duplicate-submit gaps that TanStack Query's `isPending` alone misses:
 * 1. Same-tick double-clicks / key-repeats before Vue flushes `:disabled` to the DOM.
 * 2. Post-success transitions (dialog mount, async `router.push('/')`) where `isPending`
 *    flips back to `false` before the view unmounts.
 * 3. Cross-button races on the same screen (Finish vs Save Draft / Clear Draft).
 * 4. Navigating away (Back / Vajra header link) while a write is in flight or a
 *    post-commit finish dialog is open, which would unmount the observer and drop
 *    callbacks before the cashier sees the finish preview.
 */
export interface SubmitLock {
  readonly submitting: Readonly<Ref<boolean>>
  readonly committed: Readonly<Ref<boolean>>
  readonly locked: ComputedRef<boolean>
  /** Stable idempotency key for this form session (regenerated on `reset()`). */
  readonly clientRequestId: Readonly<Ref<string>>
  /** Synchronously claim the lock; returns false if already submitting or committed. */
  begin(): boolean
  /** Latch permanently after commit succeeds (stays locked until unmount or `reset()`). */
  markCommitted(): void
  /** Release after an error so the cashier can fix the issue and retry. */
  release(): void
  /** Reset lock + allocate a fresh key when a reused route switches to a different target. */
  reset(): void
}

export interface SubmitLockOptions {
  /** Extra reactive condition that blocks route departure (e.g. an open finish dialog). */
  blockLeave?: Readonly<Ref<boolean>>
}

function newRequestId(): string {
  return crypto.randomUUID()
}

export function useSubmitLock(options?: SubmitLockOptions): SubmitLock {
  const submitting = ref(false)
  const committed = ref(false)
  const clientRequestId = ref(newRequestId())
  const locked = computed(() => submitting.value || committed.value)

  onBeforeRouteLeave(() => {
    if (submitting.value || options?.blockLeave?.value) return false
    return true
  })

  function begin(): boolean {
    if (submitting.value || committed.value) return false
    submitting.value = true
    return true
  }

  function markCommitted(): void {
    submitting.value = false
    committed.value = true
  }

  function release(): void {
    submitting.value = false
  }

  function reset(): void {
    submitting.value = false
    committed.value = false
    clientRequestId.value = newRequestId()
  }

  return {
    submitting,
    committed,
    locked,
    clientRequestId,
    begin,
    markCommitted,
    release,
    reset
  }
}
