### Transaction ID strategy — one ID for storage and display

Status: accepted (updated in schema v10 with hyphenated `v3` serials, next-Rollover rollout per ADR-0013, and explicit `serialScheme` disambiguation).

Every finished transactional entity carries **one** identifier: the **transaction ID**. That same string is stored, used as the Successor pointer in a Void chain, kept in PDF filenames (`{txn.id}_quotation.pdf`, `{txn.id}_voucher.pdf`) so files never collide across Business Days, and recorded on the End of Day Report audit sheet. Display lists and printed slips derive a compact, **date-free** serial from it — we never keep a parallel stored "Sale Number" / "Voucher Number" counter.

#### Shape (`v3`, default from schema v10 onward)

Stored ID:

```
PREFIX-SEQ[.REV]-DDMMYYYY
```

Printed & UI display serial (strip trailing `-DDMMYYYY` — the Business Day date is already shown separately):

```
PREFIX-SEQ[.REV]
```

| Transaction type | `PREFIX` | Stored ID examples (`v3`)            | Display / printed serial |
| ---------------- | -------- | ------------------------------------ | ------------------------ |
| Cash Sale        | `S`      | `S-9-26122026`, `S-9.1-26122026`     | `S-9`, `S-9.1`           |
| Credit Sale      | `CS`     | `CS-4-26122026`, `CS-4.2-26122026`   | `CS-4`, `CS-4.2`         |
| Cash Purchase    | `P`      | `P-1-26122026`, `P-1.1-26122026`     | `P-1`, `P-1.1`           |
| Credit Purchase  | `CP`     | `CP-2-26122026`, `CP-2.1-26122026`   | `CP-2`, `CP-2.1`         |
| Receipt          | `R`      | `R-4-26122026`, `R-4.1-26122026`     | `R-4`, `R-4.1`           |
| Payment          | `PMT`    | `PMT-1-26122026`, `PMT-1.1-26122026` | `PMT-1`, `PMT-1.1`       |
| Income           | `I`      | `I-1-26122026`, `I-1.1-26122026`     | `I-1`, `I-1.1`           |
| Expense          | `E`      | `E-1-26122026`, `E-1.1-26122026`     | `E-1`, `E-1.1`           |
| Stock Transfer   | `ST`     | `ST-1-26122026`, `ST-1.1-26122026`   | `ST-1`, `ST-1.1`         |

| Part       | Meaning                                                                                                                                        |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `PREFIX`   | Unambiguous type (+ Cash/Credit mode) prefix from the table above                                                                              |
| `SEQ`      | Per-Business-Day sequence for that type (and Cash/Credit mode for Sales/Purchases), starting at 1                                              |
| `REV`      | Optional edit revision. The first finished row has no `.REV`. Each Edit successor of that sequence keeps the same `SEQ` and uses `.1`, `.2`, … |
| `DDMMYYYY` | Business Day start date (not wall-clock), kept in stored `txn.id` and PDF filenames; omitted from printed Quotation / Credit Voucher serials   |

Cash and Credit sequences for Sales are independent; same for Purchases. Credit Voucher does not allocate a second sequence — a Credit Sale's Quotation and Credit Voucher print the same date-free serial (e.g. `CS-4`, `CS-4.2`).

#### Legacy `v1` and `v2` shapes and next-Rollover rollout (ADR-0013)

- **Schema v7 (`v1`)**: `TT[-MODE]-SEQ[.REV]-DDMMYYYY` (e.g. `SA-C-20-18072026`, `SA-R-3-18072026`, `PU-C-1-18072026`, `RE-4-18072026`, `ST-1-18072026`; display serials `C-20`, `R-3`, `4`, `1`).
- **Schema v8–v9 (`v2`)**: `PREFIXSEQ[.REV]-DDMMYYYY` without a hyphen between prefix and sequence (e.g. `S1-26122026`, `CS3.1-26122026`, `ST1-26122026`; display serials `S1`, `CS3.1`, `ST1`; Journals `J1`, `J1.1`).

To avoid mixing serial schemes inside an already-open Business Day on upgrade:

- `business_day.serial_scheme` (`'v1' | 'v2' | 'v3'`, default `'v3'`) records which scheme governs that Business Day.
- Migration `v7 → v8` sets `serial_scheme = 'v1'` on pre-existing `business_day` rows. Migration `v9 → v10` widens the `business_day.serial_scheme` `CHECK` constraint and default to `'v3'` while keeping every existing Business Day's scheme (`'v1'` or `'v2'`) intact. Both new entries and Edit void-successors on an upgraded open day keep that day's existing scheme.
- When the shop approves Rollover, the new `business_day` row opens with `serial_scheme = 'v3'`, activating hyphenated serials from that Rollover onward. Fresh installs created at schema v10 start on `'v3'` immediately.
- Because `ST-1-DDMMYYYY` is valid in both `v1` (displayed as `1`) and `v3` (displayed as `ST-1`), UI views, domain helpers, and the End of Day Report pass the Business Day's `serialScheme` explicitly (and `TransactionRepo` hydrates `txn.serialScheme` alongside `JournalRepo`'s `journal.serialScheme`). On `v2`/`v3`, both displayed and printed serials derive directly from stored `txn.id` by stripping `-DDMMYYYY`. Fallback `v1` ID detection matches only unambiguous prefixes (`^(?:SA|PU|RE|PA|EX|IN)-`), never `ST-`.

#### Why

- Separating the alphabetic prefix from the sequence with a hyphen (`S-9.1`, `CS-4.2`, `P-1`, `CP-2`, `R-4`, `PMT-1`, `I-1`, `E-1`, `ST-1`, `J-1`) makes serials immediately scannable on printed slips, tables, and Excel reports (especially multi-letter prefixes like `PMT-1`, `CS-4`, `ST-1`, and `I-1` vs `11`).
- Printed Quotations and Credit Vouchers already display the Business Day date separately, so stripping `-DDMMYYYY` from the printed serial keeps slips clean while stored `txn.id` still keeps PDF filenames collision-free across days.
- Edit-as-void-plus-successor (ADR-0007) needs a stable chain key; the ID is already that key.
- Separate Cash/Credit sequences match how the shop reads paper piles.
- Per-Business-Day `serial_scheme` lets released shops adopt `v3` cleanly at their next Rollover without mid-day numbering jumps (ADR-0013).

#### Consequences

- UI and prints derive the displayed/printed serial purely from stored transaction fields / `txn.id` and the Business Day's `serialScheme` — never a separately stored number.
- Implementing Edit revisions and mode-split sequences is one scheme, not two features with two counters.
- Adding a transactional type means picking a new prefix and updating this ADR. Do not add a Journal transaction type. `J-{seq}` / `J-{seq}.{rev}` (`J{seq}` / `J{seq}.{rev}` on legacy `v2` days) is a Journal display serial, out of this catalog (ADR-0011).
- Code and docs that still say "Sale Number" / "Voucher Number" as stored fields are stale and should be updated toward transaction ID.
