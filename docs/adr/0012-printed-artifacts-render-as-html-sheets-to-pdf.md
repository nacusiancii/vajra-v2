### Direct A5 printing with automatic PDF fallback

Status: accepted. Amended for the shop’s single-sided A5 printer.

The Quotation and the Credit Voucher use the same Vue components for the on-screen preview and the finished paper. CSS `@page` rules set the paper size. Only the `.print-root` element mounted for the print call reaches the page, one child per copy or voucher side.

The Quotation occupies the left 100 mm of a 148 mm × 210 mm portrait A5 page. The right 48 mm stays blank. The Credit Voucher is proof of credit and must last, so it uses durable paper. The shop chose a single-sided A5 printer, replacing our earlier assumption of automatic duplex printing. Each side occupies the top 100 mm of a **210 mm × 148 mm landscape A5 page**. Print page 1 at actual size, turn the sheet over sideways keeping the same top edge, then print page 2 on the reverse at actual size. The stub is on the left of the front and the right of the back, where it stays blank. Both sides show the dashed stub perforation and a solid horizontal cut line. After both passes, trim off the bottom 48 mm to leave a 210 mm × 100 mm voucher.

The shop chooses a printer by its system device name in Settings. The main process uses Electron’s `webContents.print` with silent, single-sided A5 jobs. Submit the selected Quotation copies together, then the voucher front, then wait for the cashier to reload the sheet and press **Print back**. A driver acknowledgement indicates job submission. The cashier checks the physical paper.

**PDF fallback** applies before the first job if the selected printer is missing or no printer was selected. Vajra shows an error toast after saving the PDFs. The main process calls `printToPDF`, writes the file to `VajraPrints` in the user's Documents folder as the OS reports it (`app.getPath('documents')`, so a OneDrive-redirected or localised Documents folder works; overridable with `VAJRA_PRINT_DIR`), and opens it in the system viewer. Like the End of Day Report (ADR-0001), the PDF lives outside Vajra's owned data; Vajra never reads it back.

We chose HTML over a printer command language (ESC/POS, raw text) because the papers are layout-heavy (a pre-printed-pad lookalike, Telugu, a QR code, a two-sided voucher), Electron already ships a renderer with good Telugu shaping, and PDF works with no printer at all.

#### Consequences

- Telugu is shaped by Chromium with the bundled Noto Sans Telugu font, not by the printer (amends ADR-0003).
- **Restores ADR-0008’s commit order.** The single counter locks the cart. A short SQLite savepoint previews the exact Sale or Edit and rolls back before printing. The final write checks the printed serial and consumes a resumed Draft atomically. No database lock spans a printer call or manual flip.
- If printing fails, the Sale remains open. **Retry** repeats only the failed job. **Continue without printing** skips the rest. A failed PDF save has equivalent controls. A failed ledger write retries only the write. The queue lives on the finish screen for this session. It does not create a saved Draft.
- **Printerless Mode** is off by default. When on, the cashier copies the papers by hand and commits with **Done**. No printer job or PDF is generated.
- A Credit Sale's Quotation (print or not, one or two copies) defaults from Settings; the cashier can still change it on the finish screen.
- The Credit Voucher and Quotation are separate PDFs so a Quotation never lands on the back of a voucher.
- The voucher's UPI QR is generated in the app from the UPI ID in Settings (the `qrcode` library, drawn as inline SVG so it is ready when the page is captured). No uploaded image.
- A voucher back renders at larger, more readable sizes for typical carts and steps down typography on denser carts so up to ~16–18 bilingual product lines (wrapping long `Telugu / English` names without truncation) fit within the 100 mm sheet height; a longer cart is clipped. Issue #19 (max line items) is where that limit belongs. A Quotation holds about 11–14 typical/long bilingual lines (and ~20+ with short names where calculations sit inline) per upright sheet and continues cleanly onto a second sheet (`box-decoration-break: clone`, `break-inside: avoid`) when longer.
- Paper sizes live in two CSS rules (`@page` `148mm 210mm` for Quotation, `@page voucher` `210mm 148mm` for Credit Voucher). During print (`@media print`), `.quotation-sheet` drops its on-screen `min-height: 210mm` so Chromium sub-pixel rounding never spills an accidental blank page after a copy.
