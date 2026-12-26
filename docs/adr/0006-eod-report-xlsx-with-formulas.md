### End of Day Report is a multi-sheet XLSX (ExcelJS)

The End of Day Report exports as a multi-sheet `.xlsx` file written with **ExcelJS**. HTML is no longer the shopkeeper-facing export path.

**v1 formula vs static cells.** Cheap same-sheet formulas ship where the layout is stable and the shopkeeper benefits immediately: on **Summary**, the `Net` row computes `=SUM(B6:B11)` (Cash net), `=SUM(C6:C11)` (UPI net), and `=SUM(D6:D11)` (Credit net) from the signed per-type rows above it; on **Inventory**, each product `Diff` is `=H{r}-I{r}` (Closing − Physical), with Physical left empty for reconciliation input. The paper sheets (`Sales & Purchases`, `Receipts & Payments`) and `Journals` add subtotal rows of live same-sheet `SUM` formulas. Everything else is a **static value** written from Vajra's domain/projection data. Closing stock is not re-derived from the paper sheets, and cross-sheet `SUM`s stay future work.

We chose multi-sheet XLSX because the EOD report is the shopkeeper's reconciliation tool, not a presentation artifact. They open the file in Excel or LibreOffice, enter physical counts, and keep the file outside Vajra. Vajra never reads the export back.

Every tabular sheet begins with `Date` (`dd-mm-yyyy`) in Column A on all data rows (blank on subtotal rows) so rows from multiple days or sheets can be combined cleanly.

#### Sheets (shipped)

The first two sheets copy the shop's own paper day book (the shopkeeper's hand-drawn layout, Dec 2026). They are followed by separate sheets for Journals and Stock Transfers, then Inventory, Summary, and Audit.

1. **Sales & Purchases** — title row `Sales & Purchases — Date: dd-mm-yyyy`, header on row 3. Live Sales and Purchases only, grouped in paper order: Credit Sale, Cash Sale, Cash Purchase, Credit Purchase. Columns: `Date`, `Sale type`, `Sl.No` (`displayTxnSerial`), `Party name`, `Place`, `Ph.No`, `Product`, `Qty`, `Bag size`, `Rate`, `Amount`, `Loading`, `Discount`, `Additional charges`, `Total`, `Cash`, `UPI`, `Remarks`. Each order is **one row per product**, then **one Total row** carrying only the order-level columns (Discount, Additional charges, Total, Cash, UPI, Remarks). `Date` is populated on every product row and order Total row, and left blank on group subtotal rows. Every rupee sits on exactly one row, so each group ends with a subtotal row of live `SUM` formulas that never double-count. **Loading** sits on the product rows: each Sale line saves its own promised Loading Charge at finish (the Sale's Loading is their sum), and the export prints it as saved. Place and phone come from the Customer Master (or the walk-in fields on the transaction).
2. **Receipts & Payments** — same title/header layout. Live Receipts, Income, Expenses, Payments, grouped in that order. Columns: `Date`, `Type`, `Sl.No` (`displayTxnSerial`), `Customer name`, `Place`, `Ph.No`, `Label`, `Cash`, `UPI`, `Less` (Settlement Discount), `Total (incl. less)`, `Remarks`. Subtotal row of `SUM`s per group (`Date` blank on subtotal rows).
3. **Journals** — same title/header layout (`Journals — Date: dd-mm-yyyy`). Live (non-voided) day-scoped Journals (ADR-0011), sorted by `seq, rev`. Columns: `Date`, `Sl.No` (`displayJournalSerial`), `Debit Party`, `Debit Amount`, `Credit Party`, `Credit Amount`, `Remarks`. When at least one live Journal exists, ends with a `Journals total` subtotal row of live `SUM` formulas on `Debit Amount` and `Credit Amount`. Journals stay off `Sales & Purchases`, `Receipts & Payments`, `Inventory`, and `Summary`.
4. **Stock Transfers** — same title/header layout (`Stock Transfers — Date: dd-mm-yyyy`). Live (non-voided) Stock Transfers (`ST`), sorted by `seq, rev`, one row per leg (`Source` then `Target`). Columns: `Date`, `Sl.No` (`displayTxnSerial`), `Side`, `Product`, `Qty`, `Bag size`, `Weight (kg)`, `Remarks`.
5. **Inventory** — `Date`, `Group`, `Product`, `Opening`, `Purchased`, `Sold`, `Transfer` (in−out), `Closing`, `Physical` (empty for shopkeeper), `Diff` (`=H{r}-I{r}`, Closing − Physical). Default-bag units, documented in a header note. Closing may be negative (ADR-0005). Products with all-zero activity (`opening`, `purchased`, `sold`, `transferIn`, `transferOut`, `closing` all zero) are excluded from this sheet (though `BusinessDayRepo.inventory()` and Rollover carry-over remain unfiltered).
6. **Summary** — Business Day `startDate` and a Type × Channel matrix (`Type`, `Cash`, `UPI`, `Credit`) over live transactions only: `Sales` (`+Cash`, `+UPI`, `+Credit`), `Purchases` (`-Cash`, `-UPI`, `-Credit`), `Receipts` (`+Cash`, `+UPI`), `Payments` (`-Cash`, `-UPI`), `Income` (`+Cash`, `+UPI`), `Expenses` (`-Cash`, `-UPI`), followed by a bold `Net` row with live Excel formulas (`=SUM(B6:B11)`, `=SUM(C6:C11)`, `=SUM(D6:D11)`). Formatted with `+0.00;-0.00;0.00` so inflows show `+` and outflows show `-`, matching `summariseDrawer` for Cash net, UPI net, and `creditSales - creditPurchases`.
7. **Audit** — Voided transactions and voided/cancelled Journals: `Date`, `id`, `display serial/type`, `total` (blank for Journals), `successorId` (or `deleted` for a deleted transaction, `cancelled` for a cancelled Journal).

Every sheet prints landscape, one page wide.

#### Future (not shipped)

- Live cross-sheet formulas (e.g. Summary nets from the paper sheets; inventory closing from line movements).
- Stock Transfers decomposed into synthetic Sale+Purchase pairs on Inventory (today Transfer is a single net column).

#### Consequences

- Sheet names are a fixed schema pinned by unit tests (`tests/unit/shared/eod-xlsx.test.ts`). Renaming breaks consumers and tests.
- Money stays integer **paise** in the domain; Excel cells show rupees with number format `0.00` (or `+0.00;-0.00;0.00` on Summary). No float money in the domain layer.
- Filename: `{yyyy-mm-dd_HH-mm-ss}_eod_report.xlsx` using **local wall clock of export** (not Business Day startDate). MIME is the standard Office Open XML spreadsheet type. (Supersedes the earlier `vajra-eod-YYYY-MM-DD.xlsx` name.)
- Pure builder returns an `ArrayBuffer` (`buildEodReportXlsx`); the renderer builds the workbook and the **main process** writes it under `VajraExports` in the user's Documents folder (`app.getPath('documents')`, or `VAJRA_EOD_EXPORT_DIR`) with no save dialog — success/failure is reported via toast.
- Approving Rollover overwrites any intermediate exports in spirit — only the final post-approval file the shopkeeper keeps is canonical.
- Telugu rendering applies to _slips_, not to this report — the report is shopkeeper-facing and stays English (ASCII-safe in Excel; ADR-0003).
