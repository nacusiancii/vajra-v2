import type { WebContents } from 'electron'
import type { PrintJob, ShopPrinter } from '../shared/api'

export async function listPrinters(contents: WebContents): Promise<ShopPrinter[]> {
  const printers = await contents.getPrintersAsync()
  return printers.map(({ name, displayName }) => ({ name, label: displayName || name }))
}

/** One submission to the selected printer. Never silently switch to the OS default. */
export async function printJob(contents: WebContents, name: string, job: PrintJob): Promise<void> {
  if (!name || !(await listPrinters(contents)).some((p) => p.name === name)) {
    throw new Error('Selected printer is unavailable.')
  }
  if (!['quotation', 'front', 'back', 'test'].includes(job)) throw new Error('Invalid print job')
  await new Promise<void>((resolve, reject) => {
    // Do not replay a job if a driver never responds. The cashier must check
    // the queue before deciding whether to retry an uncertain submission.
    const timeout = setTimeout(
      () => reject(new Error('Printer did not respond. Check the print queue before retrying.')),
      60_000
    )
    try {
      contents.print(
        {
          silent: true,
          deviceName: name,
          printBackground: true,
          pageSize: 'A5',
          landscape: job === 'front' || job === 'back',
          margins: { marginType: 'none' },
          duplexMode: 'simplex',
          copies: 1
        },
        (ok, reason) => {
          clearTimeout(timeout)
          if (ok) resolve()
          else reject(new Error(reason || 'Printer did not accept the job.'))
        }
      )
    } catch (error) {
      clearTimeout(timeout)
      reject(error)
    }
  })
}
