import { computed, nextTick, ref, type Ref, type ComputedRef } from 'vue'
import { listPrinters, printJob, savePdf } from '@/queries/operations'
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
  let pdfCount = 0
  let folder = ''
  let fallbackReason = ''

  async function prepare(): Promise<void> {
    if (options.printerless) {
      stage.value = 'commit'
      return
    }
    device = options.printerName
    const printers = await listPrinters()
    if (options.quotation) queue.push('quotation')
    if (device && printers.some((p) => p.name === device)) {
      stage.value = 'print'
      if (options.credit) queue.push('front', 'back')
    } else {
      fallbackReason = device || !printers.length ? 'No printer available.' : 'No printer selected.'
      stage.value = 'pdf'
      if (options.credit) queue.push('voucher')
    }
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
      if (stage.value === 'ready') {
        await prepare()
      }
      if (stage.value === 'flip') stage.value = 'print'
      while (queue.length) {
        const paper = queue[0]
        printing.value = paper
        await nextTick()
        await document.fonts.ready
        if (stage.value === 'pdf') {
          const result = await savePdf(`${options.saleId}_${paper}.pdf`)
          if (!result.ok) throw new Error(result.error)
          pdfCount++
          folder = result.path.split(/[/\\]/).slice(-2, -1)[0] ?? ''
        } else {
          if (paper === 'voucher') throw new Error('A voucher must be printed one side at a time.')
          await printJob(device, paper)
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
          'error'
        )
      }
    } catch (err) {
      const reason = userFacingError(err, 'Please try again.')
      const prefix =
        stage.value === 'commit'
          ? 'Could not finish Sale'
          : stage.value === 'pdf'
            ? 'Could not save PDF'
            : stage.value === 'ready'
              ? 'Could not check printers'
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
