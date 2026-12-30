/**
 * Customer-facing Quotation / Credit Voucher face fields (ADR-0003).
 *
 * Operator UI stays English. These helpers apply only to customer-facing
 * artifacts (SlipPreview, CreditVoucherPreview, and print paths that feed them).
 *
 * Customer names render bilingual (`English / Telugu`) and product names render
 * bilingual (`Telugu / English`) when a distinct Telugu translation is present,
 * falling back to English alone when missing or case-insensitively equal (no
 * dangling `/` or blank gap). Place stays Telugu-first with English fallback.
 * Walk-in sales use the English strings stored on the Sale.
 */

/** True when the finished Sale used walk-in (no Customer Master entry). */
export function isWalkinTxn(t: { customerId: number | null }): boolean {
  return t.customerId == null
}

/**
 * Join English and Telugu names in the requested order, trimming both sides,
 * omitting missing halves, and deduplicating case-insensitively (preferring
 * English when equal).
 */
function formatBilingual(
  en: string | null | undefined,
  te: string | null | undefined,
  order: 'en-first' | 'te-first' = 'en-first'
): string {
  const e = en?.trim() || ''
  const t = te?.trim() || ''
  if (!e) return t
  if (!t) return e
  if (e.toLowerCase() === t.toLowerCase()) return e
  return order === 'te-first' ? `${t} / ${e}` : `${e} / ${t}`
}

/**
 * Counterparty name on the customer face.
 * Walk-in → English walk-in label; master → `nameEn / nameTe` when both set
 * and distinct (case-insensitive), else whichever is present.
 */
export function slipFaceCustomerName(input: {
  isWalkin: boolean
  walkinName: string | null | undefined
  /** Customer Master Telugu name (ignored for walk-in). */
  nameTe: string | null | undefined
  /** Customer Master English name. */
  nameEn: string | null | undefined
}): string {
  if (input.isWalkin) {
    const n = input.walkinName?.trim()
    return n || 'Walk in'
  }
  return formatBilingual(input.nameEn, input.nameTe)
}

/**
 * Place on the customer face.
 * Walk-in → English walk-in place; master → placeTe when set, else English place.
 */
export function slipFacePlace(input: {
  isWalkin: boolean
  walkinPlace: string | null | undefined
  /** Customer Master Telugu place (ignored for walk-in). */
  placeTe: string | null | undefined
  /** Customer Master English place (fallback when placeTe empty). */
  placeEn: string | null | undefined
}): string {
  if (input.isWalkin) {
    return input.walkinPlace?.trim() || ''
  }
  const te = input.placeTe?.trim()
  if (te) return te
  return input.placeEn?.trim() || ''
}

/**
 * Product line name on the customer face: `Telugu / English` when nameTe is set
 * and distinct (case-insensitive), else English alone.
 */
export function slipFaceProductName(
  englishName: string,
  nameTe: string | null | undefined
): string {
  return formatBilingual(englishName, nameTe, 'te-first')
}
