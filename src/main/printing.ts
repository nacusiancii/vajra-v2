import type { WebContents } from 'electron'
import type { PrintJob, PrintResult, ShopPrinter } from '../shared/api'

export async function listPrinters(contents: WebContents): Promise<ShopPrinter[]> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  const discovery = contents.getPrintersAsync()
  const stalled = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => reject(new Error('Printer discovery timed out.')), 10_000)
  })
  const printers = await Promise.race([discovery, stalled]).finally(() => clearTimeout(timeout))
  return printers.map(({ name, displayName }) => ({ name, label: displayName || name }))
}

/** One submission to the selected printer. Never silently switch to the OS default. */
export async function printJob(
  contents: WebContents,
  name: string,
  job: PrintJob
): Promise<PrintResult> {
  if (!name) return 'unavailable'
  try {
    if (!(await listPrinters(contents)).some((p) => p.name === name)) return 'unavailable'
  } catch (error) {
    // Discovery failures are known to precede submission. A driver failure is ambiguous.
    return { discoveryError: error instanceof Error ? error.message : 'Could not check printers.' }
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
  return 'submitted'
}
