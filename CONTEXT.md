### Project Vajra — Glossary

The vocabulary Vajra runs on. Use these words exactly. If a concept you need isn't here, flag the gap — don't invent a synonym.

## Language

### The day

**Business Day**:
The single open window during which Vajra records sales and stock movements. Opened by a Rollover and closed by the next one. Exactly one Business Day is open at any time. The wall clock does not start or end it.
_Avoid_: Day, session, shift, trading day.

**Rollover**:
The iterative process — not a button — that closes the current Business Day and defines the next one. The shopkeeper exports the End of Day Report, reviews it (typically by entering physical counts into their own Excel sheet and comparing), and if any discrepancies are real missed transactions, re-enters those Sales or Purchases through the normal Vajra interface and **restarts** Rollover. The export step may be repeated as many times as needed until the shopkeeper is satisfied. Approving the report finalises it: transactional data is wiped, and the next Business Day begins with Opening Stock equal to the closing stock Vajra computed at approval. Until Rollover is approved, the current Business Day stays open and accepting transactions.
_Avoid_: Day close, EOD process, reset.

**End of Day Report**:
The exported artifact produced at the start of Rollover. Contains all transactional data for the closing Business Day (the day book). Lives as a file on disk outside Vajra's owned data. Vajra never reads it back as data — once exported, it belongs to the shopkeeper.
_Avoid_: Day book (as a separate concept), report, EOD.

**Opening Stock**:
The stock-on-hand for each Product at the moment a Business Day begins. Set during the previous Rollover as part of approving the End of Day Report — it is the closing stock Vajra computed at approval, frozen as the starting point of the next day.
_Avoid_: Starting inventory, initial stock.

**Inventory**:
A _derived view_, not a stored value. The current stock of any Product is computed at read time by replaying the Business Day's transactions (Sales, Purchases, Stock Transfers, with Void successors taken into account) against the day's Opening Stock. Vajra never persists "current stock" as a separate field anywhere — there is no source of truth for inventory other than the transactional ledger. The cashier UI shows a live computed view; the End of Day Report shows the same numbers, produced by the same formulas.
_Avoid_: Stock-on-hand (as a stored value), inventory table, balance.

### Master data (survives Rollover)

**Flush** permanently removes entries from the selected Product Master or Customer Master before the first transaction of a Business Day. It includes entries hidden by filters. It keeps Products with positive or negative Opening Stock and any entries used by saved Drafts.

**Product Master**:
The catalog of things the shop can sell. Survives Rollover unchanged. Each entry is a single SKU identified by its name.

**Customer Master**:
The catalog of known counterparties. Survives Rollover unchanged. A single Customer entry serves both directions — the same record is referenced when the counterparty buys (Sale, Receipt) and when they supply (Purchase, Payment). No separate Supplier Master exists.

Each Customer has: a unique **name** (English, required), a **place** (English, required, autocompletes from values already in the DB), an optional **phone**, optional **Telugu translations** for name and place, and an optional **remarks** (single free-text field, overwritable — a sticky note for the shopkeeper, not a log). Creating a new Customer with a name that already exists is blocked; creating one whose name is _similar to_ an existing entry surfaces those matches and offers to reuse them, but the cashier can still proceed if they confirm.

UX-only flags about a Customer — e.g., "has ever supplied" used to bias Purchase-screen search — live outside the Customer Master so the master stays a pure identity record.
_Avoid_: Supplier Master, Vendor, Party.

**Walk-in Customer**:
A counter customer not held in the Customer Master. A Cash Sale (or Purchase) to a walk-in may capture **name**, **place**, and optionally **phone** directly on the transaction — these values live with the Sale/Purchase itself, not as a new Customer Master entry. Name and place are **optional**; when left blank, Vajra stores the placeholder **"Walk in"** for each missing field so lists, drafts, and slips always have a non-empty label. Place is still useful when captured because it carries business meaning to the shopkeeper when they review the End of Day Report, even though Vajra itself does not classify or interpret it. A Cash Sale opens with **Walk-in selected by default** — the cashier switches to a Customer Master entry only when needed. Credit Sales reject walk-ins; they require a Customer Master entry.
_Avoid_: Anonymous customer, guest customer.

### Products

**Product**:
A single SKU identified by its name. Belongs to exactly one Product Group. Every Product is a Bulk Product — sold by bag (with Bag Type chosen at sale/purchase time) or Loose (by kg). Has an optional **remarks** field (single free-text, overwritable). Default Bag Size is immutable after creation.
_Avoid_: SKU (as a separate concept), item, Packaged Product.

**Product Group**:
A category that groups related Products, e.g., "Toor Dal" groups "Toor Dal Premium" and "Toor Dal Regular." Used for browsing and reporting, not for pricing or stock.
_Avoid_: Category, family.

**Bulk Product**:
A Product sold by the bag or Loose. On a bag line the bag size is chosen at sale/purchase time and the price is set from a Quintal Rate. Stock is counted in units of the Product's Default Bag Size, and may be fractional (e.g., 1.5 bags) when non-default Bag Types or Loose quantities have been sold. There is no separate Packaged Product type — every Product is bulk.
_Avoid_: Loose product (as a product type), open product, Packaged Product.

**Default Bag Size**:
The Bag Type a Product's stock is measured against. Selling a non-default Bag Type decrements stock fractionally — selling a 25 kg bag from a Product whose Default Bag Size is 50 kg subtracts 0.5 from stock. Every Product has a Default Bag Size.

**Bag Type**:
A standard pack weight used for pricing-by-weight on bag cart lines. v2 ships with 25 kg, 30 kg, and 50 kg. Additional Bag Types may be addable through an interface.
_Avoid_: Pack size, sack size.

**Quintal Rate**:
The per-quintal (100 kg) price entered by the cashier at sale/purchase time for a bag line. Drives the line's total before Loading Charges.
_Avoid_: Rate, kg rate, price-per-kg (for bag lines — Loose uses per-kg rate).

**Loose**:
A cart-line option on Sales and Purchases as an alternative to picking a Bag Type. Quantity is entered in kg (1–50 inclusive, decimals allowed). Rate is price per kg (rupees in the UI, integer paise per kg in the ledger). Line total = kg × price-per-kg. Stock delta = entered kg × 1000 grams. A Loose line has no Bag Type. On Loading Charge (Sales only), the whole Loose quantity is one parcel charged by its total kg.
_Avoid_: open sale, by-weight line (as a synonym), unpackaged.

**Loading Charge**:
An opt-in surcharge applied at the cart level on Sales only. Computed from configurable weight breakpoints: a list of { upToKg → charge } plus a charge for anything above the last breakpoint. Default: ≤ 10 kg → ₹0, ≤ 30 kg → ₹7, above → ₹8. Applies **per bag** (each bag of a bag line is charged by its bag weight) and **per Loose line** (the whole loose quantity is one parcel charged by its total kg). Not applied to Purchases. Each Sale line keeps its own share, and the Sale's Loading Charge is their sum. On a finished transaction the stored Loading Charge is the promised amount printed on the invoice — never recomputed from settings; settings breakpoints only drive suggestions for new carts and Edit successors.
_Avoid_: Hamali, handling fee.

### Stock movements

**Purchase**:
A transactional entry for stock arriving at the shop. Always either fully Cash or fully Credit — never partial — started from the first screen's **Cash Purchase** / **Credit Purchase** entry points with the mode pre-chosen, still toggleable during the cart (like a Sale). Cash mode pays the supplier now (cash and/or UPI at finish). Credit mode records goods received with nothing paid today; the face lands in **Credit received** for the day book. The cashier records bag lines (Quintal Rate) and/or Loose lines (per-kg rate) plus any Additional Charges, and stock for the affected Products is bumped immediately. Like Sales, Purchases are wiped at Rollover — only their stock impact survives, carried forward as the next day's Opening Stock. Cost is never stored on the Product Master.
_Avoid_: Stock-in, GRN.

**Additional Charges**:
Extra costs or charges recorded against a Purchase or Sale beyond the pre-defined ones. Cashier-entered, per transaction. A single amount — no label, no breakdown.
_Avoid_: Other charges, expenses, sundry.

### Sales and payment

**Sale**:
A single counter transaction. Always either fully Cash or fully Credit — never partial. Cash mode collects cash and/or UPI at finish. Credit mode collects nothing today; a Credit Voucher is signed by the customer in exchange for goods, and the Sale total (after any **Discount**) lands in **Credit Sales Total** for the day book. A new Sale starts from one of the first screen's entry points — **Cash Sale** or **Credit Sale** — so the mode is already chosen when the cart opens (the separate pick-Cash-or-Credit gate is deprecated), and the cashier may still toggle the mode any time during the cart. Every Sale produces a Quotation on finish; a Credit Sale additionally produces a Credit Voucher. An optional cart-level **Discount** (display name exactly "Discount") may reduce the Sale total on both Cash and Credit Sales — a simple rupee amount off the total, not a percent and not Settlement Discount.
_Avoid_: Bill, transaction (as a synonym for Sale).

**Discount** (on Sale):
A cashier-entered rupee amount that reduces the Sale total on Cash and Credit Sales. Display name is **Discount**. It is not Settlement Discount, not a percent, and does not introduce a separate face/realized split on the Sale — the Sale total is simply lower by this amount. Loading Charges and Additional Charges still apply as today; Discount reduces the final total the customer owes / pays.
_Avoid_: Less (on Sale), Settlement Discount (on Sale), face value (for Sale Discount), rebate %.

**Draft**:
An unfinished Sale or Purchase the cashier has explicitly parked mid-entry so they can leave the cart, do other work, and resume later. Only Sales and Purchases are draftable. Only an explicit Save creates a Draft; resuming a Draft replaces any open unfinished cart without saving it. Saving requires a counterparty — a Customer Master entry, or Walk-in mode where that Sale or Purchase allows walk-ins (walk-in name and place are optional; blank fields store as **"Walk in"**). A Draft does not affect Inventory, does not receive a transaction ID, and is discarded at Rollover. Clearing a Draft is free deletion, not a Void.
_Avoid_: held cart, parked bill, incomplete transaction, temporary sale.

**Quotation**:
The paper artifact produced when a Sale finishes — the shopkeeper's own word, printed as the title "CASH QUOTATION" or "CREDIT QUOTATION" (matching the Sale mode) with the shop's **Company Name** (from Settings) directly underneath. The Quotation occupies the left 10 cm of an upright A5 page, leaving 4.8 cm blank on the right (ADR-0012). **Two copies by default** (business + customer); the cashier may opt out of the extra copy during the Sale. Carries the **Business Day** date, bilingual **English / Telugu** customer names and **Telugu / English** product names when Telugu translations are set (ADR-0003), **place** and **phone** from Customer Master or walk-in capture, line items, totals (including any Discount), payment captured (cash and UPI on Cash Sales), optional **remarks**, and the Sale's **date-free printed serial** derived from its **transaction ID** (e.g. `S-1`, `CS-1`, `CS-1.1` — without the `-DDMMYYYY` suffix, since the date is already printed on the sheet; PDF filenames retain the full transaction ID — see ADR-0009). Bag lines print as `bags × quintals per bag × Quintal Rate` (e.g. `10 × 0.25 × ₹4,000`); Loose lines as `kg × price/kg`. Reprintable from the cashier UI until the next transaction starts; not reprintable thereafter.
_Avoid_: Sale Invoice (former glossary name — code identifiers may still say invoice), Bill, slip, receipt (collides with the Receipt entity).

**Credit Voucher**:
The paper artifact a Credit Sale produces _in addition to_ the Quotation, in lieu of cash. Prints the **same date-free serial** as that Credit Sale's Quotation (e.g. `CS-1`, `CS-1.1`, derived from one shared transaction ID — not a second voucher-only number, and without `-DDMMYYYY`). The customer signs the voucher; the **shopkeeper keeps it** (it joins the shop's paper credit book). Printed once and never reprinted — the signature is what makes it valid, so a reprint is meaningless. Collecting the signature is the shopkeeper's paper-side responsibility — Vajra does not ask for a signed-voucher confirmation at finish. A Credit Sale also requires a phone number on the chosen Customer — if the Customer Master entry has none, the cashier is forced to add it before finishing.

The voucher must last — it is the shop's proof of credit — so it prints on durable paper from a normal printer, never thermal (ADR-0012). Print both sides on one **landscape A5** sheet at actual size, turning it over sideways by hand between passes. The solid horizontal cut line on each side marks the finished 21 cm × 10 cm Credit Voucher. Trim off the bottom 4.8 cm after printing both sides. Titled **చేవుత్తరము** (chevuttaramu), as on the pad:

- **Front** — modelled on the shop's pre-printed credit pad. A tear-off **stub** on the left (date-free serial, bilingual customer name, place, Business Day date, amount, and a blank "paid on" date) and the voucher proper: Company Name (from Settings, under `వ్రాయించుకున్నవారు`), Date (Business Day), Place (Customer's place), Mobile (Customer's phone), date-free serial, bilingual Customer name (`English / Telugu` when Telugu is set, ADR-0003), total Amount (after Discount) in figures **and in words**, the **interest clause** (default ₹2 per ₹100 per month, set in Settings), a UPI QR code built from the shop's UPI ID in Settings — **with no amount**, because interest accrues until repayment and the customer enters what is owed when paying — and the signature line.
- **Back** — the perforation is printed here too, and the back of the stub stays blank so it tears off clean; the details sit behind the voucher proper only. Chosen Products as line items with bilingual `Telugu / English` names (ADR-0003): bag lines in the form `quantity × ratio × price = line total` (bags × bag-kg/100 × Quintal Rate); Loose lines as `kg × price/kg = line total`; plus Loading Charges, Additional Charges, and Discount as their own lines when present, then the Total.
  _Avoid_: IOU, credit note, due slip; separate Voucher Number.

**Receipt**:
Money a customer brings in _after_ a Credit Sale was finished — possibly that same day, possibly weeks later. The cashier enters **Cash**, **UPI**, and an optional **Settlement Discount** (rupees) independently against a Customer. Pure write-off (discount only, no cash or UPI) is allowed; all three zero is not. Drawer impact is cash/UPI in only — never **Credit received**. Receipts do _not_ reference a specific Voucher ID because they may be paying against a voucher issued in a past Business Day, which Vajra no longer holds; matching is the shopkeeper's paper-side job. Receipts can be partial or full. Like all other transactional entries, Receipts are wiped at Rollover.
_Avoid_: Repayment, settlement, credit-in.

**Payment**:
Money paid _out_ to a Customer — the shop settling a past Credit Purchase, or any other counterparty-bound outflow. The mirror of Receipt: Cash, UPI, and optional Settlement Discount (rupees) entered independently; pure write-off allowed. Drawer impact is cash/UPI out only. References a Customer and optionally a Voucher ID. Payments are not validated against any past Credit Purchase inside Vajra; reconciliation is on paper.
_Avoid_: Payout, supplier payment, settlement, refund.

**Settlement Discount**:
A rupee write-off recorded on a Receipt or Payment only — never on Sale, Purchase, Expense, or Income. Distinct from Sale **Discount**. Cashier-entered as an amount (not a percent). Realized money moved is cash + UPI; face is cash + UPI + Settlement Discount (derived when a view needs it); discount percent is derived from face when needed for reports. Pure write-off (Settlement Discount with zero cash and UPI) is valid.
_Avoid_: Discount % (as the stored entry), rebate, credit note; using "Discount" alone when Settlement Discount is meant.

### Day-book credit (drawer summary)

**Credit Sales Total**:
The total of goods sold on credit today — sum of Credit Sale totals only (after each Sale's Discount; cash Sales are excluded). Customers owe us this amount. Not money in the drawer, and not the same as Receipts (cash/UPI actually collected from customers). Displayed as "Credit Sales" in the UI — the shorter label is used because the rupee amount is always shown directly beneath it.
_Avoid_: Credit issued (superseded name), Credit sales revenue, Total sales.

**Credit Purchases Total**:
The total of goods bought on credit today — sum of Credit Purchase amounts only (cash Purchases are excluded). We owe suppliers this amount. Not money in the drawer, and not the same as Payments (cash/UPI actually paid to suppliers). Displayed as "Credit Purchases" in the UI, for the same reason.
_Avoid_: Credit received (superseded name), Credit purchases paid, Total purchases.

### Other money movements

**Expense**:
A cash or UPI outflow with no counterparty record — rent, electricity, wages, tea. Carries a free-form label so the shopkeeper can categorise on the End of Day Report. Touches no stock. No Settlement Discount.
_Avoid_: Misc payment, other expense.

**Income**:
A cash or UPI inflow with no counterparty record — commissions and similar one-off money in. The mirror of Expense. Touches no stock. No Settlement Discount.
_Avoid_: Other income, misc income.

### Editing and audit

**Edit** (UX term):
The cashier-facing action for correcting a finished transaction or Journal within the current Business Day. Internally, an Edit is never a mutation — it is implemented as a Void of the original row plus the creation of a successor, linked by a Successor reference. The cashier sees one button labelled "Edit"; under the hood the chain grows. Journals use the same word and the same Void+Successor internals — Journal correction is not an in-place rewrite.
_Avoid_: Mutation, in-place update.

**Void**:
A flag on a finished transaction or Journal marking it as no longer live. The row stays in place — its values are never changed — and no longer contributes to the Inventory projection, Credit Voucher count, or live totals. An **Edit** voids the original row with a Successor (the replacement entry). **Delete** voids a live transaction or Journal without a successor, gated by a delete password configured in Settings (ADR-0007 amendment, ADR-0002). Already-voided rows cannot themselves be edited or deleted again; only the live tip of a chain is mutable.
_Avoid_: Hard deletion, in-place removal.

**Successor**:
The non-voided transaction that supersedes a voided one. A chain may grow arbitrarily long if the same logical entry is corrected multiple times in a day; only the most recent (un-voided) member of a chain affects Inventory and live totals. The full chain is preserved in the End of Day Report's audit sheet.

### Printing

**Print & finish**:
With Printerless Mode off, Vajra sends the Quotation copies to the printer selected in Settings. On a Credit Sale the Quotation is optional. Vajra then prints the Credit Voucher front and waits for the cashier to turn over the sheet and press **Print back**. If a job fails, **Retry** repeats only that job and **Continue without printing** skips the remaining papers for this Sale. The Sale stays unfinished until the jobs succeed or the cashier continues.

**Printerless Mode**:
A settings-level toggle for hand-copying. Vajra shows the papers with their serial, skips both printer and PDF output, and records the Sale when the cashier presses **Done**.

**Print to PDF**:
Automatic fallback if no printer is selected or the selected printer is missing before printing starts. Vajra saves the Quotation copies and, on a Credit Sale, the Credit Voucher as a separate two-page file (front, back) in Documents/VajraPrints. A toast explains why. Like the End of Day Report, the PDFs are files outside Vajra's owned data (ADR-0012).

### Identifiers

**Transaction ID**:
The single identifier for a finished transactional row (Sale, Purchase, Receipt, Payment, Expense, Income, Stock Transfer). There is no separate user-visible number field — UI, Quotations, Credit Vouchers, PDF filenames, and Void chains all derive from or store this ID (ADR-0009). In the `v3` scheme, stored IDs take `PREFIX-SEQ[.REV]-DDMMYYYY` (`S` Cash Sale, `CS` Credit Sale, `P` Cash Purchase, `CP` Credit Purchase, `R` Receipt, `PMT` Payment, `I` Income, `E` Expense, `ST` Stock Transfer) so PDF filenames stay unique across Business Days, while UI lists and printed slips show the date-free serial (`S-9`, `S-9.1`, `CS-4.2`, …). Edit successors keep the same sequence and append `.1`, `.2`, … Cash and Credit Sales (and Purchases) use **separate sequences**. A Credit Sale's Quotation and Credit Voucher share the same ID. Upgraded installs keep their currently open Business Day's scheme (`v1` or `v2`) and switch to `v3` at the next Rollover (ADR-0013).
_Avoid_: Sale Number / Voucher Number as a second stored field; dual counters for display vs storage.

### Stock-only movements

**Stock Transfer**:
A rebranding or repackaging operation that moves stock from one Product to another without any money changing hands. Declared in two sides: the source Products and quantities removed, and the target Products and quantities added. Example: 6 × 50 kg bags of "Toor Dal Regular" become 12 × 25 kg bags of "Toor Dal Premium." Vajra will show the kg totals on each side so the operator can see any yield difference. Like other transactional entries, Stock Transfers are wiped at Rollover; only their net stock impact survives.
_Avoid_: Rebranding, repack, conversion.

### Day-scoped notes (not the ledger)

**Journal**:
A day-scoped note with an optional **debit** party+amount and an optional **credit** party+amount (at least one side required). Amounts need not match. No cash/UPI split. Does **not** affect Inventory, drawer, Credit Sales Total, or Credit Purchases Total. No **transaction ID** (displayed with day-local serial `J-1`, `J-1.1`, … on `v3` and legacy `v1` Business Days; `J1`, `J1.1` on upgraded `v2` open days until Rollover). Not a Sale/Purchase/Receipt/Payment/Expense/Income/Stock Transfer. Exported on its own **Journals** sheet (live rows) and **Audit** sheet (voided/cancelled rows) of the End of Day Report; Journal writes bump the export watermark so Rollover requires a fresh export before wiping them. Each party is a free-text **snapshot**, or filled by optionally picking an existing **Customer** (not required, not auto-created, not Walk-in). Optional Customer id only when picked. Customer delete does not fail because of Journals. Wiped at Rollover. **Edit** is Void+Successor. **Delete** voids without a successor and requires the delete password configured in Settings, matching transactional Delete (ADR-0007 amendment). Not draftable. The on-screen field label is **Party**; that is a Journal form label, not a glossary synonym for Customer.
_Avoid_: treating Journal as a transactional type; Party as a glossary synonym for Customer; stuffing into Expense/Income; a `JO` transaction ID; requiring a Customer; in-place Edit.

## Flagged ambiguities

**"Payment"**: The entity (cash/UPI out to a Customer) collides with the everyday meaning of "payment captured at the finish of a Cash Sale." When unambiguous in context, use Payment for the entity; for the cash/UPI a customer hands over during Sale finish, say _cash collected_ and _UPI collected_, not "payment."

**"Credit Sales Total" / "Credit Purchases Total"**: These are totals of today's credit-mode transactions only (Credit Sales after Discount) — they exclude cash Sales/Purchases, and they are never the same figure as Receipts (cash collected) or Payments (cash paid out). A Credit Sale's total lands in Credit Sales Total the day it's made; the cash that eventually settles it lands in Receipts, possibly on a different day entirely — the two numbers are unrelated in any given day's drawer.

**"Discount" vs "Settlement Discount"**: On a Sale the label is **Discount** (simple total reduction). On a Receipt or Payment the concept is **Settlement Discount** (write-off with face/realized semantics). Do not mix the terms.

## Example dialogue

> **Cashier:** "Customer's waiting — can I just start ringing up?"
>
> **Shopkeeper:** "Did we Rollover yesterday's day?"
>
> **Cashier:** "I don't think so. The app's showing yesterday's date at the top."
>
> **Shopkeeper:** "Then there's no open Business Day yet. We have to close yesterday first — export the End of Day Report, I'll tally the stock, sign off, and set today's Opening Stock. Then you can sell."
>
> **Cashier:** "Won't we lose yesterday's transactions?"
>
> **Shopkeeper:** "They go into the End of Day Report file. After that Vajra forgets them. That's the point — we keep the day's book on paper and in that file, not inside the app."
