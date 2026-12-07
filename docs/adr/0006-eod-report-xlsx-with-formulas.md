### End of Day Report is a multi-sheet XLSX (ExcelJS)

The End of Day Report exports as a multi-sheet `.xlsx` file written with **ExcelJS**. HTML is no longer the shopkeeper-facing export path.

**v1 formula vs static cells.** Cheap same-sheet formulas ship where the layout is stable and the shopkeeper benefits immediately: on **Summary**, Cash net is `=B6-B7` (Cash in − Cash out) and UPI net is `=B9-B10` (UPI in − UPI out); on **Inventory**, each product Diff is `=G{r}-H{r}` (Closing − Physical), with Physical left empty for reconciliation input. Everything else is a **static value** written from Vajra's projection library (`summariseDrawer` for drawer in/out and credit totals; Inventory Opening/Purchased/Sold/Transfer/Closing from `InventoryRow`). The paper sheets add per-group subtotal `SUM`s (same sheet). Closing stock is not re-derived from the paper sheets, and cross-sheet `SUM`s stay future work.

We chose multi-sheet XLSX because the EOD report is the shopkeeper's reconciliation tool, not a presentation artifact. They open the file in Excel or LibreOffice, enter physical counts, and keep the file outside Vajra. Vajra never reads the export back.

#### Sheets (shipped)

The first two sheets copy the shop's own paper day book (the shopkeeper's hand-drawn layout, Dec 2026). They replaced the earlier Transactions, Line Items and Money sheets, which were shaped for developers rather than for the counter.

1. **Sales & Purchases** — title row `Sales & Purchases — Date: dd-mm-yyyy`, header on row 3. Live Sales and Purchases only, grouped in paper order: Credit Sale, Cash Sale, Cash Purchase, Credit Purchase. Columns: Sale type, Sl.No (`displayTxnSerial`), Party name, Place, Ph.No, Product, Qty, Bag size, Rate, Amount, Loading, Discount, Additional charges, Total, Cash, UPI, Remarks. Each order is **one row per product**, then **one Total row** carrying only the order-level columns (Discount, Additional charges, Total, Cash, UPI, Remarks). Every rupee sits on exactly one row, so each group ends with a subtotal row of live `SUM` formulas that never double-count. **Loading** is stored per Sale, not per line; the export splits it onto product rows with the Loading Charge rule (a per-line sum) when the split reproduces the stored amount, and otherwise puts the whole amount on the Total row. Place and phone come from the Customer Master (or the walk-in fields on the transaction). Stock Transfers are not listed; their net effect is on Inventory.
2. **Receipts & Payments** — same title/header layout. Live Receipts, Income, Expenses, Payments, grouped in that order. Columns: Type, Customer name, Place, Ph.No, Label, Cash, UPI, Less (Settlement Discount), Total (incl. less), Remarks. Subtotal row of `SUM`s per group.
3. **Inventory** — Group, Product, Opening, Purchased, Sold, Transfer (in−out), Closing, Physical (empty for shopkeeper), Diff (`=Closing−Physical`). Default-bag units, documented in a header note. Closing may be negative (ADR-0005).
4. **Summary** — Business Day startDate and drawer rows: Cash in/out/net, UPI in/out/net, Credit Sales, Credit Purchases. Nets are same-sheet formulas (`=B6-B7`, `=B9-B10`).
5. **Audit** — Voided transactions: id, display serial/type, total, successorId.

Every sheet prints landscape, one page wide.

#### Future (not shipped)

- Live cross-sheet formulas (e.g. Summary nets from the paper sheets; inventory closing from line movements).
- Stock Transfers decomposed into synthetic Sale+Purchase pairs on Inventory (today Transfer is a single net column).
- Per-line Loading Charges in the ledger (explicitly cut — the report derives the split from the Loading Charge rule).
- Journal sheet (committed follow-up, not issue #164): a new sheet for Journal notes. Do not add Journal columns to the paper sheets (ADR-0011).

#### Consequences

- Sheet names are a fixed schema pinned by unit tests (`tests/unit/shared/eod-xlsx.test.ts`). Renaming breaks consumers and tests.
- Money stays integer **paise** in the domain; Excel cells show rupees with number format `0.00`. No float money in the domain layer.
- Filename: `{yyyy-mm-dd_HH-mm-ss}_eod_report.xlsx` using **local wall clock of export** (not Business Day startDate). MIME is the standard Office Open XML spreadsheet type. (Supersedes the earlier `vajra-eod-YYYY-MM-DD.xlsx` name.)
- Pure builder returns an `ArrayBuffer` (`buildEodReportXlsx`); the renderer builds the workbook and the **main process** writes it under `VajraExports` in the user's Documents folder (`app.getPath('documents')`, or `VAJRA_EOD_EXPORT_DIR`) with no save dialog — success/failure is reported via toast.
- Approving Rollover overwrites any intermediate exports in spirit — only the final post-approval file the shopkeeper keeps is canonical.
- Telugu rendering applies to _slips_, not to this report — the report is shopkeeper-facing and stays English (ASCII-safe in Excel; ADR-0003).
