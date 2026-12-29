### Printed artifacts render as HTML sheets; PDF output

Status: accepted. Amended for the shop’s single-sided A5 printer.

The Quotation and the Credit Voucher use the same Vue components for the on-screen preview and the finished paper. CSS `@page` rules set the paper size. Only the `.print-root` element mounted for the print call reaches the page, one child per copy or voucher side.

The Quotation is 100 mm × 210 mm upright. The Credit Voucher is proof of credit and must last, so it uses durable paper. The shop chose a single-sided A5 printer, replacing our earlier assumption of automatic duplex printing. Each side occupies the top 100 mm of a **210 mm × 148 mm landscape A5 page**. Print page 1 at actual size, turn the sheet over sideways keeping the same top edge, then print page 2 on the reverse at actual size. The stub is on the left of the front and the right of the back, where it stays blank. Both sides show the dashed stub perforation and a solid horizontal cut line. After both passes, trim off the bottom 48 mm to leave a 210 mm × 100 mm voucher.

**Printing currently saves a PDF.** The main process calls `printToPDF`, writes the file to `VajraPrints` in the user's Documents folder as the OS reports it (`app.getPath('documents')`, so a OneDrive-redirected or localised Documents folder works; overridable with `VAJRA_PRINT_DIR`), and opens it in the system viewer. Like the End of Day Report (ADR-0001), the PDF lives outside Vajra's owned data; Vajra never reads it back.

We chose HTML over a printer command language (ESC/POS, raw text) because the papers are layout-heavy (a pre-printed-pad lookalike, Telugu, a QR code, a two-sided voucher), Electron already ships a renderer with good Telugu shaping, and PDF works with no printer at all. Switching to a real printer later is a different sink for the same page, not a rewrite.

#### Consequences

- Telugu is shaped by Chromium with the bundled Noto Sans Telugu font, not by the printer (amends ADR-0003).
- **Departs from ADR-0008 for now:** ADR-0008 commits a Sale only after the printer driver acknowledges the job. A PDF has no driver, so today the Sale commits at finish and the PDFs are saved when the cashier presses "Print & finish"; a failed save offers "Continue without PDF". When direct printing is implemented, the silent-print path (`webContents.print` to the printer chosen in Settings) should restore ADR-0008's commit-after-acknowledgement order and its "printer not responding" prompt.
- Printerless Mode is a real toggle again, **off by default**. The finish screen's "Print & finish" saves the PDFs, then returns Home; with Printerless Mode on it shows the papers for hand-copying and saves nothing. The setting was renamed (`printerlessMode` → `printerless`) so the value the old lock forced into every saved row is ignored.
- A Credit Sale's Quotation (print or not, one or two copies) defaults from Settings; the cashier can still change it on the finish screen.
- The Credit Voucher and Quotation are separate PDFs so the cashier can print the two voucher sides on the same sheet before printing any Quotation copies.
- The voucher's UPI QR is generated in the app from the UPI ID in Settings (the `qrcode` library, drawn as inline SVG so it is ready when the page is captured). No uploaded image.
- A voucher back holds about 9–18 bilingual product lines depending on name length (wrapping long `English / Telugu` names without truncation) before it overflows the 100 mm sheet height; a longer cart is clipped. Issue #19 (max line items) is where that limit belongs. A Quotation holds about 12–17 lines per upright sheet and continues cleanly onto a second sheet (`box-decoration-break: clone`, `break-inside: avoid`) when longer.
- Paper sizes live in two CSS rules (`@page` `100mm 210mm` for Quotation, `@page voucher` `210mm 148mm` for Credit Voucher). During print (`@media print`), `.quotation-sheet` drops its on-screen `min-height: 210mm` so Chromium sub-pixel rounding never spills an accidental blank page after a copy.
