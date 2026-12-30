import { computed, nextTick, ref, type Ref, type ComputedRef } from 'vue'
import { printJob, savePdf } from '@/queries/operations'
import { showToast } from './toast'
import { userFacingError } from './utils'

type Stage = 'ready' | 'print' | 'flip' | 'pdf' | 'commit'
type Paper = 'quotation' | 'front' | 'back' | 'voucher'
const labels = {
  quotation: 'Quotation',
  front: 'Credit Voucher front',
  back: 'Credit Voucher back',
  voucher: 'Credit Voucher'
}

export interface SalePrintingOptions {
  saleId: string
  printerName: string
  printerless: boolean
  credit: boolean
  quotation: boolean
  commit: () => Promise<void>
}

/** A queue belongs to one open finish screen. Only remove acknowledged jobs. */
export function useSalePrinting(options: SalePrintingOptions): {
  busy: Ref<boolean>
  error: Ref<string>
  stage: Ref<Stage>
  printing: Ref<Paper | null>
  label: ComputedRef<string>
  run: (skip?: boolean) => Promise<void>
} {
  const busy = ref(false)
  const error = ref('')
  const printing = ref<Paper | null>(null)
  const stage = ref<Stage>('ready')
  const queue: Paper[] = []
  let device = ''
  let canFallback = true
  let pdfCount = 0
  let folder = ''
  let fallbackReason = ''

  function usePdfFallback(): void {
    fallbackReason = device ? 'Selected printer is unavailable.' : 'No printer selected.'
    stage.value = 'pdf'
    queue.length = 0
    if (options.quotation) queue.push('quotation')
    if (options.credit) queue.push('voucher')
  }

  function prepare(): void {
    if (options.printerless) {
      stage.value = 'commit'
      return
    }
    device = options.printerName
    if (!device) return usePdfFallback()
    stage.value = 'print'
    if (options.quotation) queue.push('quotation')
    if (options.credit) queue.push('front', 'back')
  }

  async function run(skip = false): Promise<void> {
    if (busy.value) return
    busy.value = true
    error.value = ''
    try {
      if (skip) {
        queue.length = 0
        stage.value = 'commit'
      }
      if (stage.value === 'ready') prepare()
      if (stage.value === 'flip') stage.value = 'print'
      while (queue.length) {
        const paper = queue[0]
        printing.value = paper
        await nextTick()
        // Quotation (on Credit finish) and voucher back can be unmounted until
        // print time; ensure medium Telugu product names are loaded first.
        if (paper !== 'front') {
          await document.fonts.load('500 16px "Noto Sans Telugu"', 'చేవుత్తరము')
        }
        await document.fonts.ready
        if (stage.value === 'pdf') {
          const result = await savePdf(`${options.saleId}_${paper}.pdf`)
          if (!result.ok) throw new Error(result.error)
          pdfCount++
          folder = result.path.split(/[/\\]/).slice(-2, -1)[0] ?? ''
        } else {
          if (paper === 'voucher') throw new Error('A voucher must be printed one side at a time.')
          // Only a confirmed pre-submission failure can preserve PDF fallback.
          // IPC errors and driver timeouts may have already produced paper.
          const beforeFirstSubmission = canFallback
          canFallback = false
          const result = await printJob(device, paper)
          if (typeof result === 'object') {
            canFallback = beforeFirstSubmission
            throw new Error(result.discoveryError)
          }
          if (result === 'unavailable') {
            if (!beforeFirstSubmission) throw new Error('Selected printer is unavailable.')
            usePdfFallback()
            continue
          }
        }
        queue.shift()
        if (paper === 'front') {
          stage.value = 'flip'
          return
        }
      }
      // A database retry must never send a second copy to the printer.
      stage.value = 'commit'
      await options.commit()
      if (pdfCount) {
        showToast(
          `${fallbackReason} Saved ${pdfCount === 1 ? 'PDF' : '2 PDFs'} to ${folder}.`,
          'error',
          10_000
        )
      }
    } catch (err) {
      const reason = userFacingError(err, 'Please try again.')
      const prefix =
        stage.value === 'commit'
          ? 'Could not finish Sale'
          : stage.value === 'pdf'
            ? 'Could not save PDF'
            : `Could not print ${labels[queue[0]]}`
      error.value = `${prefix}: ${reason}`
    } finally {
      printing.value = null
      busy.value = false
    }
  }

  const label = computed(() => {
    if (busy.value)
      return stage.value === 'commit'
        ? 'Finishing…'
        : stage.value === 'pdf'
          ? 'Saving…'
          : 'Printing…'
    if (error.value) return stage.value === 'commit' ? 'Retry finish' : 'Retry'
    if (stage.value === 'flip') return 'Print back'
    return options.printerless ? 'Done' : 'Print & finish'
  })
  return { stage, error, printing, busy, label, run }
}
