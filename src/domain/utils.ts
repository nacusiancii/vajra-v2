export function isNameTaken(
  name: string,
  existing: Array<{ id: number; name: string }>,
  excludeId?: number
): boolean {
  const lower = name.trim().toLowerCase()
  return existing.some((e) => e.id !== excludeId && e.name.toLowerCase() === lower)
}

/** Trim an optional client idempotency key; blank/missing becomes null. */
export function normalizeClientRequestId(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  return trimmed === '' ? null : trimmed
}
