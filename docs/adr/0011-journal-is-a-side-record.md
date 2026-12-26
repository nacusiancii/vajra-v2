### Journal is a day-scoped side-record, not a transactional type

Status: accepted (updated when the End of Day Report added the Journals sheet).

Cashiers need a **Journal**: a note for the open Business Day with an optional **debit** party+amount and an optional **credit** party+amount (at least one side required). Amounts need not match. There is no cash/UPI split. The note must not move Inventory, drawer, Credit Sales Total, or Credit Purchases Total.

A Journal lives in its own SQLite table, scoped to the open Business Day, separate from the transactional ledger (`txn` / `txn_line`). It is **not** a `TxnType` and does not receive a `JO` transaction-ID code (ADR-0009). Display serial is `J{seq}` / `J{seq}.{rev}` on `v2` Business Days (`J-{seq}` / `J-{seq}.{rev}` on legacy `v1` days until Rollover) — a Journal serial, not a transaction ID. Storage and successor pointers use the integer primary key.

**Edit** is Void+Successor on the Journal table (same cashier word as ADR-0007, same chain mechanics: live tip only; already-voided rows cannot be edited). **Cancel** (Delete) voids the live tip without a successor. That exception is Journal-only because Journals are notes, not projection inputs; transactional rows still never void without a successor (ADR-0007 is not relaxed).

Approving Rollover wipes Journals with the day's transactional data (ADR-0001). They do not survive into the next Business Day. Journals are exported on their own `Journals` sheet (live rows) and `Audit` sheet (voided/cancelled rows) in the End of Day Report (ADR-0006), never as columns on `Sales & Purchases` or `Receipts & Payments`. Because Journals are now part of the End of Day Report and wiped at Rollover, every Journal write (`create`, `edit`, `cancel`) bumps `business_day.ledger_generation` so Approve Rollover stays gated until a fresh export includes the latest Journal state.

Each party is a free-text name snapshot. Optionally picking an existing Customer stores a nullable FK as picker convenience — never required, never auto-created, never Walk-in, never inferred from a string match. Customer delete is not blocked by Journals (`customerHasReferences` stays `txn`-only). Journals do not feed credit totals. Debit and Credit subtotals on the `Journals` sheet are informational sums of each column and need not balance.

The cashier list page title is **Transactions & Records**. The `txn` table and `TxnType` are not renamed. Journals are not draftable (ADR-0010) and do not print (ADR-0008).

We chose a side-record over a `JO` `TxnType` so two parties and two unmatched amounts are first-class without stuffing a note into Expense/Income, the drawer schema, or the sales/money sheets. Financial isolation is the design: Inventory, `summariseDrawer`, `Summary` sheet, and print stay byte-identical whether or not Journals exist.

#### Consequences

- Do not add `'JO'` to `TxnType` / `txn.type` CHECK / `formatTxnId`.
- Journal writes (`create`, `edit`, `cancel`) bump `business_day.ledger_generation` atomically so Rollover cannot wipe unexported Journals.
- Journal Cancel does not introduce void-without-successor for Sale/Purchase/Receipt/Payment/Expense/Income/Stock Transfer.
- Hybrid Customer FKs are `ON DELETE SET NULL` and out of `customerHasReferences`.
- Empty-day startDate is blocked when any Journal row exists, including voided.
