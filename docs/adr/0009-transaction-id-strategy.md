### Transaction ID strategy — one ID for storage and display

Status: accepted (updated in schema v8 with compact `v2` prefixes, next-Rollover rollout per ADR-0013, and date-free printed serials).

Every finished transactional entity carries **one** identifier: the **transaction ID**. That same string is stored, used as the Successor pointer in a Void chain, kept in PDF filenames (`{txn.id}_quotation.pdf`, `{txn.id}_voucher.pdf`) so files never collide across Business Days, and recorded on the End of Day Report audit sheet. Display lists and printed slips derive a compact, **date-free** serial from it — we never keep a parallel stored "Sale Number" / "Voucher Number" counter.

#### Shape (`v2`, default from schema v8 onward)

Stored ID:

```
PREFIXSEQ[.REV]-DDMMYYYY
```

Printed & UI display serial (strip trailing `-DDMMYYYY` — the Business Day date is already shown separately):

```
PREFIXSEQ[.REV]
```

| Transaction type | `PREFIX` | Stored ID examples (`v2`)          | Display / printed serial |
| ---------------- | -------- | ---------------------------------- | ------------------------ |
| Cash Sale        | `S`      | `S1-26122026`, `S1.1-26122026`     | `S1`, `S1.1`             |
| Credit Sale      | `CS`     | `CS3-26122026`, `CS3.1-26122026`   | `CS3`, `CS3.1`           |
| Cash Purchase    | `P`      | `P1-26122026`, `P1.1-26122026`     | `P1`, `P1.1`             |
| Credit Purchase  | `CP`     | `CP2-26122026`, `CP2.1-26122026`   | `CP2`, `CP2.1`           |
| Receipt          | `R`      | `R4-26122026`, `R4.1-26122026`     | `R4`, `R4.1`             |
| Payment          | `PMT`    | `PMT1-26122026`, `PMT1.1-26122026` | `PMT1`, `PMT1.1`         |
| Income           | `I`      | `I1-26122026`, `I1.1-26122026`     | `I1`, `I1.1`             |
| Expense          | `E`      | `E1-26122026`, `E1.1-26122026`     | `E1`, `E1.1`             |
| Stock Transfer   | `ST`     | `ST1-26122026`, `ST1.1-26122026`   | `ST1`, `ST1.1`           |

| Part       | Meaning                                                                                                                                        |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `PREFIX`   | Unambiguous type (+ Cash/Credit mode) prefix from the table above                                                                              |
| `SEQ`      | Per-Business-Day sequence for that type (and Cash/Credit mode for Sales/Purchases), starting at 1                                              |
| `REV`      | Optional edit revision. The first finished row has no `.REV`. Each Edit successor of that sequence keeps the same `SEQ` and uses `.1`, `.2`, … |
| `DDMMYYYY` | Business Day start date (not wall-clock), kept in stored `txn.id` and PDF filenames; omitted from printed Quotation / Credit Voucher serials   |

Cash and Credit sequences for Sales are independent; same for Purchases. Credit Voucher does not allocate a second sequence — a Credit Sale's Quotation and Credit Voucher print the same date-free serial (e.g. `CS3`, `CS3.1`).

#### Legacy `v1` shape and next-Rollover rollout (ADR-0013)

Schema v7 shipped with the `v1` shape: `TT[-MODE]-SEQ[.REV]-DDMMYYYY` (e.g. `SA-C-20-18072026`, `SA-R-3-18072026`, `PU-C-1-18072026`, `RE-4-18072026`, display serials `C-20`, `R-3`, `4`).

To avoid mixing `v1` and `v2` serials inside an already-open Business Day on upgrade:

- `business_day.serial_scheme` (`'v1' | 'v2'`, default `'v2'`) records which scheme governs that Business Day.
- Migration `v7 → v8` sets `serial_scheme = 'v1'` on all pre-existing `business_day` rows. Both new entries and Edit void-successors on that open day remain `v1`.
- When the shop approves Rollover, the new `business_day` row opens with `serial_scheme = 'v2'`, activating the new prefixes from that Rollover onward. Fresh installs created at schema v8 start on `'v2'` immediately.
- Legacy `v1` transaction IDs always start with `^(?:SA|PU|RE|PA|EX|IN|ST)-`, disjoint from `v2` prefixes, so display helpers can format both schemes cleanly without extra stored columns on `txn`.

#### Why

- Every transaction type gets a distinct, scannable prefix (`S1`, `CS1`, `P1`, `CP1`, `R1`, `PMT1`, `I1`, `E1`, `ST1`) instead of bare digits or colliding `C-`/`R-` fragments.
- Printed Quotations and Credit Vouchers already display the Business Day date separately, so stripping `-DDMMYYYY` from the printed serial keeps slips clean while stored `txn.id` still keeps PDF filenames collision-free across days.
- Edit-as-void-plus-successor (ADR-0007) needs a stable chain key; the ID is already that key.
- Separate Cash/Credit sequences match how the shop reads paper piles.
- Per-Business-Day `serial_scheme` lets released shops adopt `v2` cleanly at their next Rollover without mid-day numbering jumps (ADR-0013).

#### Consequences

- UI and prints derive the displayed/printed serial purely from stored transaction fields / `txn.id` — never a separately stored number.
- Implementing Edit revisions and mode-split sequences is one scheme, not two features with two counters.
- Adding a transactional type means picking a new prefix and updating this ADR. Do not add a Journal transaction type. `J{seq}` / `J{seq}.{rev}` (`J-{seq}` / `J-{seq}.{rev}` on legacy `v1` days) is a Journal display serial, out of this catalog (ADR-0011).
- Code and docs that still say "Sale Number" / "Voucher Number" as stored fields are stale and should be updated toward transaction ID.
